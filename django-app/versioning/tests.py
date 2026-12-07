import json
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.contrib.admin.sites import AdminSite
from django.contrib.auth.models import AnonymousUser, User
from django.core.exceptions import ValidationError
from django.db import IntegrityError
from django.test import RequestFactory, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from audit.models import ProjectCommitChange, ProjectHistory
from core.fsutils import remove_tree

from projects import utils as projsvc
from projects.admin import ProjectAdmin
from projects.models import Project, ProjectMember

from . import audit_diff
from . import editing
from . import repository
from . import utils as svc
from . import views
from .models import (
    ProjectCommit,
    ProjectEditingLock,
    ProjectVersion,
)



def finish_version(version, approver):
    """Cierra una versión: solicitar y aprobar son dos acciones distintas."""
    svc.request_finish_version(version.id, requested_by=approver)
    return svc.approve_version_finish(version.id, approved_by=approver)


class ProjectVersionServiceTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="patata", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        # El owner es administrador del proyecto (MANAGE_VERSIONS), pero no
        # necesariamente version approver: son cosas distintas.
        self.approver = User.objects.create_user(username="ana", password="x")
        projsvc.add_member(self.project, self.approver, versions_approver=True)

    def test_project_starts_on_v0(self):
        """Crear el proyecto abre la v0: nunca hay un proyecto sin versión."""
        version = svc.get_open_version(self.project)
        self.assertEqual(ProjectVersion.objects.count(), 1)
        self.assertEqual(version.number, 0)
        self.assertEqual(version.label, "v0")
        self.assertFalse(version.is_finished)

    def test_list_versions(self):
        v0 = svc.get_open_version(self.project)
        finish_version(v0, self.approver)
        self.assertEqual(svc.list_versions(self.project).count(), 2)

    def test_update_version(self):
        version = svc.get_open_version(self.project)
        updated = svc.update_version(version.id, version_description="nueva desc")
        self.assertEqual(updated.version_description, "nueva desc")

    def test_delete_version(self):
        version = svc.get_open_version(self.project)
        svc.delete_version(version.id)
        self.assertEqual(ProjectVersion.objects.count(), 0)

    def test_cannot_create_version_while_one_is_open(self):
        """Regla de negocio central: no se puede abrir una versión nueva
        mientras la última no esté finalizada."""
        with self.assertRaises(ValidationError):
            svc.create_version(self.project)
        self.assertEqual(ProjectVersion.objects.count(), 1)

    def test_finishing_a_version_opens_the_next_one(self):
        """Al cerrar vN se abre v(N+1) sola: el proyecto nunca queda sin
        versión abierta, así el próximo guardado siempre tiene dónde colgarse."""
        v0 = svc.get_open_version(self.project)
        finish_version(v0, self.approver)

        v1 = svc.get_open_version(self.project)
        self.assertEqual(ProjectVersion.objects.count(), 2)
        self.assertEqual(v1.number, 1)
        self.assertEqual(v1.label, "v1")
        self.assertFalse(v1.is_finished)

    def test_version_numbers_are_consecutive(self):
        for expected in (0, 1, 2):
            version = svc.get_open_version(self.project)
            self.assertEqual(version.number, expected)
            finish_version(version, self.approver)

    def test_get_last_version(self):
        v0 = svc.get_open_version(self.project)
        finish_version(v0, self.approver)
        v1 = svc.get_open_version(self.project)
        self.assertEqual(svc.get_last_version(self.project), v1)

    def test_require_open_version_raises_when_pending(self):
        """Con un cierre esperando aprobación la versión sigue abierta, pero
        no se puede trabajar sobre ella."""
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        svc.request_finish_version(version.id, requested_by=requester)

        self.assertTrue(svc.get_open_version(self.project).is_pending_approval)

    # --- Solicitud / aprobación / rechazo de finalización ---

    def test_request_by_non_approver_leaves_version_pending(self):
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)  # no es versions_approver

        pending = svc.request_finish_version(version.id, requested_by=requester)

        self.assertFalse(pending.is_finished)
        self.assertTrue(pending.is_pending_approval)
        self.assertEqual(pending.finish_request_user, requester)
        # La solicitud pendiente no abre la versión siguiente todavía.
        self.assertEqual(ProjectVersion.objects.count(), 1)

    def test_an_approver_still_has_to_approve_its_own_request(self):
        """Cerrar nunca ocurre de un solo click, ni siquiera para quien aprueba."""
        version = svc.get_open_version(self.project)

        pending = svc.request_finish_version(version.id, requested_by=self.approver)

        self.assertFalse(pending.is_finished)
        self.assertTrue(pending.is_pending_approval)
        self.assertEqual(pending.finish_request_user, self.approver)

    def test_approve_pending_request(self):
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        svc.request_finish_version(version.id, requested_by=requester)

        approved = svc.approve_version_finish(version.id, approved_by=self.approver)

        self.assertTrue(approved.is_finished)
        # Se conserva quién hizo el pedido original.
        self.assertEqual(approved.finish_request_user, requester)
        # Y recién ahora se abre la siguiente.
        self.assertEqual(svc.get_open_version(self.project).number, 1)

    def test_reject_pending_request_does_not_delete_version(self):
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        svc.request_finish_version(version.id, requested_by=requester)

        rejected = svc.reject_version_finish(version.id)

        self.assertEqual(ProjectVersion.objects.count(), 1)
        self.assertFalse(rejected.is_finished)
        self.assertFalse(rejected.is_pending_approval)
        self.assertIsNone(rejected.finish_request_user)
        self.assertTrue(rejected.is_editable)

    def test_cannot_approve_or_reject_without_pending_request(self):
        version = svc.get_open_version(self.project)
        with self.assertRaises(ValidationError):
            svc.approve_version_finish(version.id, approved_by=self.approver)
        with self.assertRaises(ValidationError):
            svc.reject_version_finish(version.id)

    def test_cannot_request_finish_twice(self):
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        svc.request_finish_version(version.id, requested_by=requester)

        with self.assertRaises(ValidationError):
            svc.request_finish_version(version.id, requested_by=requester)

    def test_cannot_update_a_finished_version(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.approver)
        with self.assertRaises(ValidationError):
            svc.update_version(version.id, version_description="tarde")

    def test_cannot_update_a_pending_version(self):
        version = svc.get_open_version(self.project)
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        svc.request_finish_version(version.id, requested_by=requester)

        with self.assertRaises(ValidationError):
            svc.update_version(version.id, version_description="tarde")

    # --- Exclusión mutua con el modo edición ---

    def test_cannot_finish_while_somebody_is_editing(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)

        version = svc.get_open_version(self.project)
        with self.assertRaises(ValidationError):
            svc.request_finish_version(version.id, requested_by=self.approver)

    def test_can_finish_once_the_editor_releases(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)
        editing.release(self.project, editor)

        version = svc.get_open_version(self.project)
        finished = finish_version(version, self.approver)
        self.assertTrue(finished.is_finished)

    def test_a_stale_editing_lock_does_not_block_finishing(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        lock = editing.acquire(self.project, editor)[0]
        ProjectEditingLock.objects.filter(pk=lock.pk).update(
            last_heartbeat=timezone.now() - timedelta(hours=1)
        )

        version = svc.get_open_version(self.project)
        finished = finish_version(version, self.approver)
        self.assertTrue(finished.is_finished)

    def test_cannot_edit_while_a_finish_is_pending(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)

        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=requester)

        with self.assertRaises(editing.EditingUnavailable):
            editing.acquire(self.project, editor)

    def test_the_refusal_names_who_edits_by_their_full_name(self):
        """Como el resto de la aplicación: el nombre completo, y el de usuario
        solo si no cargó uno."""
        editor = User.objects.create_user(
            username="edu", password="x", first_name="Eduardo", last_name="Ríos",
        )
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        nameless = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, nameless, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)

        with self.assertRaises(editing.EditingUnavailable) as raised:
            editing.acquire(self.project, nameless)
        self.assertIn("Eduardo Ríos está editando", str(raised.exception))

        editing.release(self.project, editor)
        editing.acquire(self.project, nameless)
        with self.assertRaises(editing.EditingUnavailable) as raised:
            editing.acquire(self.project, editor)
        self.assertIn("juan está editando", str(raised.exception))

    def test_editing_is_available_again_after_rejecting(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)

        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=requester)
        svc.reject_version_finish(version.id)

        lock, took_over = editing.acquire(self.project, editor)
        self.assertEqual(lock.user, editor)
        self.assertFalse(took_over)

    def test_the_editor_can_request_finish_and_releases_the_lock(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)

        version = svc.get_open_version(self.project)
        with patch("editor.utils.ask_unsaved_changes", return_value=False):
            version = svc.request_finish_version(version.id, requested_by=editor)

        self.assertTrue(version.is_pending_approval)
        self.assertFalse(
            ProjectEditingLock.objects.filter(project=self.project).exists()
        )

    def test_the_editor_cannot_request_finish_with_unsaved_changes(self):
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)

        version = svc.get_open_version(self.project)
        with patch("editor.utils.ask_unsaved_changes", return_value=True):
            with self.assertRaises(ValidationError):
                svc.request_finish_version(version.id, requested_by=editor)

        version.refresh_from_db()
        self.assertFalse(version.is_pending_approval)
        lock = ProjectEditingLock.objects.get(project=self.project)
        self.assertEqual(lock.user, editor)

    def test_without_an_answer_from_the_gateway_nothing_is_discarded(self):
        """Si no se puede saber si hay cambios sin guardar, no se da por hecho
        que no los hay: soltar el lock los descartaría sin aviso."""
        editor = User.objects.create_user(username="edu", password="x")
        projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        editing.acquire(self.project, editor)

        version = svc.get_open_version(self.project)
        with patch("editor.utils.ask_unsaved_changes", side_effect=RuntimeError("py4j")), \
                patch("versioning.utils.forget_project") as forget:
            with self.assertRaises(ValidationError) as caught:
                svc.request_finish_version(version.id, requested_by=editor)

        self.assertEqual(caught.exception.code, "unsaved_changes_unknown")
        forget.assert_not_called()
        version.refresh_from_db()
        self.assertFalse(version.is_pending_approval)
        lock = ProjectEditingLock.objects.get(project=self.project)
        self.assertEqual(lock.user, editor)

    # --- Perder el permiso de edición suelta el lock ---

    def test_losing_the_editing_role_revokes_the_lock(self):
        editor = User.objects.create_user(username="edu", password="x")
        member = projsvc.add_member(
            self.project, editor, role_codes=["ontology_expert"]
        )
        editing.acquire(self.project, editor)

        with self.captureOnCommitCallbacks(execute=True):
            projsvc.set_member_roles(member.id, ["data_science"])

        self.assertFalse(
            ProjectEditingLock.objects.filter(project=self.project).exists()
        )
        other = User.objects.create_user(username="otra", password="x")
        projsvc.add_member(self.project, other, role_codes=["ontology_expert"])
        lock, took_over = editing.acquire(self.project, other)
        self.assertEqual(lock.user, other)
        self.assertFalse(took_over)

    def test_changing_roles_keeps_the_lock_if_still_allowed_to_edit(self):
        editor = User.objects.create_user(username="edu", password="x")
        member = projsvc.add_member(
            self.project, editor, role_codes=["ontology_expert"]
        )
        editing.acquire(self.project, editor)

        projsvc.set_member_roles(member.id, ["ontology_expert", "data_science"])

        lock = ProjectEditingLock.objects.get(project=self.project)
        self.assertEqual(lock.user, editor)

    def test_restored_editor_acquires_new_lock_before_delayed_revoke(self):
        editor = User.objects.create_user(username="edu", password="x")
        member = projsvc.add_member(self.project, editor, role_codes=["ontology_expert"])
        old_lock, _ = editing.acquire(self.project, editor)

        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            projsvc.set_member_roles(member.id, ["data_science"])

        with self.assertRaises(editing.EditingUnavailable):
            editing.require_holder(self.project, editor)
        projsvc.set_member_roles(member.id, ["ontology_expert"])
        with patch("versioning.editing._discard_pending_changes") as discard:
            new_lock, _ = editing.acquire(self.project, editor)
            self.assertNotEqual(new_lock.pk, old_lock.pk)
            discard.assert_called_once_with(self.project)
            discard.reset_mock()
            for callback in callbacks:
                callback()
            discard.assert_not_called()

        self.assertEqual(editing.require_holder(self.project, editor).pk, new_lock.pk)

    def test_removing_the_editor_from_the_project_revokes_the_lock(self):
        editor = User.objects.create_user(username="edu", password="x")
        member = projsvc.add_member(
            self.project, editor, role_codes=["ontology_expert"]
        )
        editing.acquire(self.project, editor)

        with self.captureOnCommitCallbacks(execute=True):
            projsvc.remove_member(member.id)

        self.assertFalse(
            ProjectEditingLock.objects.filter(project=self.project).exists()
        )


class ProjectCommitAndMetricServiceTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="carla", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        self.approver = User.objects.create_user(username="beto", password="x")
        projsvc.add_member(self.project, self.approver, versions_approver=True)
        self.version = svc.get_open_version(self.project)

    def test_create_commit(self):
        commit = svc.create_commit(
            self.version, self.owner, commit_hash="abc123", commit_description="init"
        )
        self.assertEqual(ProjectCommit.objects.count(), 1)
        self.assertEqual(commit.project_version, self.version)

    def test_commits_are_numbered_within_their_version(self):
        first = svc.create_commit(self.version, self.owner, commit_hash="abc123")
        second = svc.create_commit(self.version, self.owner, commit_hash="def456")

        self.assertEqual((first.sequence, first.label), (1, "v0.1"))
        self.assertEqual((second.sequence, second.label), (2, "v0.2"))

    def test_commit_numbering_restarts_on_the_next_version(self):
        svc.create_commit(self.version, self.owner, commit_hash="abc123")
        finish_version(self.version, self.approver)

        v1 = svc.get_open_version(self.project)
        commit = svc.create_commit(v1, self.owner, commit_hash="ghi789")

        self.assertEqual((commit.sequence, commit.label), (1, "v1.1"))

    def test_next_commit_label_peeks_without_consuming(self):
        self.assertEqual(svc.next_commit_label(self.version), (1, "v0.1"))
        # Consultarlo no reserva nada: sigue devolviendo lo mismo.
        self.assertEqual(svc.next_commit_label(self.version), (1, "v0.1"))

        svc.create_commit(self.version, self.owner, commit_hash="abc123")
        self.assertEqual(svc.next_commit_label(self.version), (2, "v0.2"))

    def test_list_commits(self):
        svc.create_commit(self.version, self.owner, commit_hash="abc123")
        svc.create_commit(self.version, self.owner, commit_hash="def456")
        self.assertEqual(svc.list_commits(self.version).count(), 2)

    def test_deleting_version_cascades_to_commits(self):
        svc.create_commit(self.version, self.owner, commit_hash="abc123")

        svc.delete_version(self.version.id)

        self.assertEqual(ProjectCommit.objects.count(), 0)

    def test_cannot_commit_on_finished_version(self):
        finished = svc.request_finish_version(self.version.id, requested_by=self.approver)

        with self.assertRaises(ValidationError):
            svc.create_commit(finished, self.owner, commit_hash="abc123")

    def test_cannot_commit_on_pending_version(self):
        requester = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, requester)
        pending = svc.request_finish_version(self.version.id, requested_by=requester)

        with self.assertRaises(ValidationError):
            svc.create_commit(pending, self.owner, commit_hash="abc123")


# ---------------------------------------------------------------------------
# Tests de la capa HTTP (views.py)
# ---------------------------------------------------------------------------
# Todo lo de arriba prueba la capa de servicio (utils.py) directamente. Acá
# se prueban las views: status codes, permisos (401/403), 404, validaciones
# de body (400) y la forma de la respuesta JSON. Se llama a las funciones de
# `views` directo con un `RequestFactory`, igual que en
# `projects.tests.ProjectViewTests`.


class ProjectVersionViewTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.approver = User.objects.create_user(username="dani", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        projsvc.add_member(self.project, self.approver, versions_approver=True)

    # --- list_versions ---

    def test_list_versions_requires_authentication(self):
        request = self.factory.get(f"/projects/{self.project.id}/versions/")
        request.user = AnonymousUser()

        response = views.list_versions(request, self.project.id)

        self.assertEqual(response.status_code, 401)

    def test_list_versions_project_not_found(self):
        request = self.factory.get("/projects/9999/versions/")
        request.user = self.owner

        response = views.list_versions(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_list_versions_requires_membership(self):
        request = self.factory.get(f"/projects/{self.project.id}/versions/")
        request.user = self.other

        response = views.list_versions(request, self.project.id)

        self.assertEqual(response.status_code, 403)

    def test_list_versions_returns_project_versions(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/projects/{self.project.id}/versions/")
        request.user = self.owner

        response = views.list_versions(request, self.project.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(len(payload["versions"]), 1)
        self.assertEqual(payload["versions"][0]["id"], version.id)

    def test_list_versions_rejects_non_get(self):
        request = self.factory.post(f"/projects/{self.project.id}/versions/")
        request.user = self.owner

        response = views.list_versions(request, self.project.id)

        self.assertEqual(response.status_code, 405)

    # Ya no hay view de create_version: las versiones las abre el sistema (v0
    # al crear el proyecto, v(N+1) al aprobar un cierre). Ver
    # ProjectVersionServiceTests para la cobertura de ese ciclo.

    # --- get_version ---

    def test_get_version_requires_authentication(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/")
        request.user = AnonymousUser()

        response = views.get_version(request, version.id)

        self.assertEqual(response.status_code, 401)

    def test_get_version_not_found(self):
        request = self.factory.get("/versions/9999/")
        request.user = self.owner

        response = views.get_version(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_get_version_requires_membership(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/")
        request.user = self.other

        response = views.get_version(request, version.id)

        self.assertEqual(response.status_code, 403)

    def test_get_version_success(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/")
        request.user = self.owner

        response = views.get_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(payload["id"], version.id)
        self.assertEqual(payload["project_id"], self.project.id)

    # --- update_version ---

    def test_update_version_requires_authentication(self):
        version = svc.get_open_version(self.project)
        request = self.factory.patch(f"/versions/{version.id}/update/")
        request.user = AnonymousUser()

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 401)

    def test_update_version_not_found(self):
        request = self.factory.patch("/versions/9999/update/")
        request.user = self.owner

        response = views.update_version(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_update_version_requires_manage_versions_permission(self):
        version = svc.get_open_version(self.project)
        request = self.factory.patch(
            f"/versions/{version.id}/update/",
            data=json.dumps({"version_description": "x"}),
            content_type="application/json",
        )
        request.user = self.other

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 403)

    def test_update_version_rejects_invalid_json_body(self):
        version = svc.get_open_version(self.project)
        request = self.factory.patch(
            f"/versions/{version.id}/update/",
            data="no es json",
            content_type="application/json",
        )
        request.user = self.owner

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 400)

    def test_update_version_ignores_fields_outside_allowlist(self):
        """No se puede tocar `finish_date` (ni ningún otro campo que no sea
        version_description) mandándolo en el body."""
        version = svc.get_open_version(self.project)
        request = self.factory.patch(
            f"/versions/{version.id}/update/",
            data=json.dumps({
                "version_description": "nueva",
                "finish_date": "2020-01-01T00:00:00Z",
            }),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        version.refresh_from_db()
        self.assertEqual(version.version_description, "nueva")
        self.assertIsNone(version.finish_date)

    def test_update_version_fails_on_finished_version(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.approver)
        request = self.factory.patch(
            f"/versions/{version.id}/update/",
            data=json.dumps({"version_description": "tarde"}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 400)

    def test_update_version_rejects_non_patch(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/update/")
        request.user = self.owner

        response = views.update_version(request, version.id)

        self.assertEqual(response.status_code, 405)

    # --- justificación al solicitar o aprobar ---

    def _post_json(self, path, user, body):
        request = self.factory.post(
            path, data=json.dumps(body), content_type="application/json"
        )
        request.user = user
        return request

    def test_request_finish_records_the_justification(self):
        version = svc.get_open_version(self.project)
        request = self._post_json(
            f"/versions/{version.id}/request-finish/",
            self.owner,
            {"justification": "  Se cumplió el alcance  "},
        )

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_REQUESTED
        )
        self.assertEqual(entry.justification, "Se cumplió el alcance")

    def test_request_finish_without_justification_still_works(self):
        version = svc.get_open_version(self.project)
        request = self._post_json(
            f"/versions/{version.id}/request-finish/", self.owner, {}
        )

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_REQUESTED
        )
        self.assertEqual(entry.justification, "")

    def test_justifying_a_request_requires_the_justify_permission(self):
        """El aprobador de este proyecto no tiene roles: puede pedir, no
        justificar. Y el rechazo llega antes de pedir el cierre."""
        version = svc.get_open_version(self.project)
        request = self._post_json(
            f"/versions/{version.id}/request-finish/",
            self.approver,
            {"justification": "sin permiso"},
        )

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 403)
        version.refresh_from_db()
        self.assertFalse(version.is_pending_approval)

    def test_approve_finish_records_the_justification(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.owner)
        member = projsvc.get_project_member(self.project, self.approver)
        projsvc.set_member_roles(member.id, ["administrator"])
        request = self._post_json(
            f"/versions/{version.id}/approve-finish/",
            self.approver,
            {"justification": "Revisado en la reunión"},
        )

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 200)
        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_APPROVED
        )
        self.assertEqual(entry.justification, "Revisado en la reunión")

    def test_reject_finish_records_the_justification(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.owner)
        member = projsvc.get_project_member(self.project, self.approver)
        projsvc.set_member_roles(member.id, ["administrator"])
        request = self._post_json(
            f"/versions/{version.id}/reject-finish/",
            self.approver,
            {"justification": "Falta revisar las propiedades"},
        )

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 200)
        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_REJECTED
        )
        self.assertEqual(entry.justification, "Falta revisar las propiedades")

    def test_justifying_a_rejection_requires_the_justify_permission(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.owner)
        request = self._post_json(
            f"/versions/{version.id}/reject-finish/",
            self.approver,
            {"justification": "sin permiso"},
        )

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 403)
        version.refresh_from_db()
        self.assertTrue(version.is_pending_approval)

    # --- request_finish_version ---

    def test_request_finish_requires_authentication(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = AnonymousUser()

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 401)

    def test_request_finish_not_found(self):
        request = self.factory.post("/versions/9999/request-finish/")
        request.user = self.owner

        response = views.request_finish_version(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_request_finish_requires_membership(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = self.other

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 403)

    def test_request_finish_by_non_approver_leaves_pending(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = member_user

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertFalse(payload["is_finished"])
        self.assertTrue(payload["is_pending_approval"])

    def _request_finish_as(self, user):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = user
        return views.request_finish_version(request, version.id)

    def _approvers_except(self, user):
        return set(
            ProjectMember.objects.filter(project=self.project, versions_approver=True)
            .exclude(user=user)
            .values_list("user_id", flat=True)
        )

    def test_request_finish_notifies_everyone_who_can_approve(self):
        """Sin el aviso, el cierre esperaba a que un aprobador pasara por la
        auditoría, y mientras tanto nadie podía editar."""
        from notifications.models import Notification

        other_user = User.objects.create_user(username="eli", password="x")
        projsvc.add_member(self.project, other_user, versions_approver=True)
        juan = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, juan)

        self.assertEqual(self._request_finish_as(juan).status_code, 200)

        notices = Notification.objects.filter(
            notification_type=Notification.Type.VERSION_FINISH_REQUESTED,
        )
        self.assertEqual({notice.recipient_id for notice in notices}, self._approvers_except(juan))
        self.assertIn(self.approver.id, {notice.recipient_id for notice in notices})
        self.assertNotIn(juan.id, {notice.recipient_id for notice in notices})
        notice = notices.get(recipient=self.approver)
        self.assertIn("v0", notice.message)
        self.assertEqual(notice.actor, juan)

    def test_the_approver_who_asks_is_not_notified(self):
        from notifications.models import Notification

        other_user = User.objects.create_user(username="eli", password="x")
        projsvc.add_member(self.project, other_user, versions_approver=True)

        self._request_finish_as(self.approver)

        recipients = set(
            Notification.objects.filter(
                notification_type=Notification.Type.VERSION_FINISH_REQUESTED,
            ).values_list("recipient_id", flat=True)
        )
        self.assertNotIn(self.approver.id, recipients)
        self.assertIn(other_user.id, recipients)

    def test_request_finish_by_approver_only_leaves_it_pending(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = self.approver

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertFalse(payload["is_finished"])
        self.assertTrue(payload["is_pending_approval"])

    def test_request_finish_fails_when_already_pending(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        svc.request_finish_version(version.id, requested_by=member_user)

        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = member_user

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 400)

    def test_request_finish_rejects_non_post(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/request-finish/")
        request.user = self.owner

        response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 405)

    # --- approve_version_finish ---

    def test_approve_finish_requires_authentication(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/approve-finish/")
        request.user = AnonymousUser()

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 401)

    def test_approve_finish_not_found(self):
        request = self.factory.post("/versions/9999/approve-finish/")
        request.user = self.approver

        response = views.approve_version_finish(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_approve_finish_requires_versions_approver(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        svc.request_finish_version(version.id, requested_by=member_user)

        request = self.factory.post(f"/versions/{version.id}/approve-finish/")
        request.user = member_user  # no es approver, aunque haya hecho el pedido

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 403)

    def test_approve_finish_fails_without_pending_request(self):
        """409 y no 400: no es un pedido mal formado, es que la solicitud ya no
        está pendiente (o nunca lo estuvo)."""
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/approve-finish/")
        request.user = self.approver

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 409)

    def test_approve_finish_success(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        svc.request_finish_version(version.id, requested_by=member_user)

        request = self.factory.post(f"/versions/{version.id}/approve-finish/")
        request.user = self.approver

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertTrue(payload["is_finished"])
        self.assertEqual(payload["finish_request_user_id"], member_user.id)

    def test_approve_finish_rejects_non_post(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/approve-finish/")
        request.user = self.approver

        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 405)

    # --- reject_version_finish ---

    def test_reject_finish_requires_authentication(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/reject-finish/")
        request.user = AnonymousUser()

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 401)

    def test_reject_finish_not_found(self):
        request = self.factory.post("/versions/9999/reject-finish/")
        request.user = self.approver

        response = views.reject_version_finish(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_reject_finish_requires_versions_approver(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        svc.request_finish_version(version.id, requested_by=member_user)

        request = self.factory.post(f"/versions/{version.id}/reject-finish/")
        request.user = member_user

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 403)

    def test_reject_finish_fails_without_pending_request(self):
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/reject-finish/")
        request.user = self.approver

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 409)

    def test_conflict_message_says_the_version_was_already_closed(self):
        """El segundo en llegar tiene que entender qué pasó, no solo que falló."""
        version = svc.get_open_version(self.project)
        finish_version(version, self.approver)

        request = self.factory.post(f"/versions/{version.id}/reject-finish/")
        request.user = self.approver
        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 409)
        self.assertIn("ya fue cerrada", json.loads(response.content)["error"][0])

    def test_conflict_message_when_the_request_was_rejected(self):
        version = svc.get_open_version(self.project)
        member = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member)
        svc.request_finish_version(version.id, requested_by=member)
        svc.reject_version_finish(version.id)

        request = self.factory.post(f"/versions/{version.id}/approve-finish/")
        request.user = self.approver
        response = views.approve_version_finish(request, version.id)

        self.assertEqual(response.status_code, 409)
        self.assertIn("rechazado", json.loads(response.content)["error"][0])

    def test_reject_finish_success_does_not_delete_version(self):
        version = svc.get_open_version(self.project)
        member_user = User.objects.create_user(username="juan", password="x")
        projsvc.add_member(self.project, member_user)
        svc.request_finish_version(version.id, requested_by=member_user)

        request = self.factory.post(f"/versions/{version.id}/reject-finish/")
        request.user = self.approver

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertFalse(payload["is_finished"])
        self.assertFalse(payload["is_pending_approval"])
        self.assertIsNone(payload["finish_request_user_id"])
        self.assertEqual(ProjectVersion.objects.count(), 1)

    def test_reject_finish_rejects_non_post(self):
        version = svc.get_open_version(self.project)
        request = self.factory.get(f"/versions/{version.id}/reject-finish/")
        request.user = self.approver

        response = views.reject_version_finish(request, version.id)

        self.assertEqual(response.status_code, 405)

    # Tampoco hay view de delete_version: una versión cerrada tiene un tag
    # anotado en el repositorio, y borrar la fila lo dejaría huérfano.


class ProjectCommitViewTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.member = User.objects.create_user(username="juan", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        projsvc.add_member(self.project, self.member)
        self.version = svc.get_open_version(self.project)

    # --- list_commits ---

    def test_list_commits_requires_authentication(self):
        request = self.factory.get(f"/versions/{self.version.id}/commits/")
        request.user = AnonymousUser()

        response = views.list_commits(request, self.version.id)

        self.assertEqual(response.status_code, 401)

    def test_list_commits_version_not_found(self):
        request = self.factory.get("/versions/9999/commits/")
        request.user = self.owner

        response = views.list_commits(request, 9999)

        self.assertEqual(response.status_code, 404)

    def test_list_commits_requires_membership(self):
        request = self.factory.get(f"/versions/{self.version.id}/commits/")
        request.user = self.other

        response = views.list_commits(request, self.version.id)

        self.assertEqual(response.status_code, 403)

    def test_list_commits_success(self):
        svc.create_commit(self.version, self.owner, commit_hash="abc123")
        request = self.factory.get(f"/versions/{self.version.id}/commits/")
        request.user = self.member

        response = views.list_commits(request, self.version.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(len(payload["commits"]), 1)
        self.assertEqual(payload["commits"][0]["commit_hash"], "abc123")

    # No hay views de create_commit ni delete_commit. Los commits los crea el
    # editor al guardar una ontología (único momento en que existe un commit
    # real de git), y el hash no puede venir del cliente. Borrarlos tampoco
    # tiene sentido: la fila registra un objeto que existe en el repositorio.


# ---------------------------------------------------------------------------
# Integración con git
# ---------------------------------------------------------------------------
# Todo lo de arriba corre en TestCase, donde las callbacks de
# `transaction.on_commit` no se ejecutan: el repositorio nunca llega a crearse
# y la capa git queda esquivada. Acá se usa TransactionTestCase justamente para
# que sí corran, contra repositorios reales en un directorio temporal.


class GitIntegrationTests(TransactionTestCase):
    def setUp(self):
        # TransactionTestCase trunca las tablas entre tests, y eso se lleva
        # puestos los roles que siembra post_migrate. Hay que resembrarlos o
        # create_project no encuentra el rol de administrador.
        projsvc.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-tests-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(
            username="rita", password="x", first_name="Rita", last_name="Ruiz"
        )
        self.project = projsvc.create_project(name="Con git", owner=self.owner)

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    def _write_ontology(self, content, name="ontologia_a.owl"):
        path = repository.repo_path(self.project) / name
        path.write_text(content, encoding="utf-8")
        return name

    def test_creating_a_project_initializes_its_repository(self):
        self.assertTrue(repository.exists(self.project))
        with repository.open_repo(self.project) as repo:
            self.assertEqual(repo.active_branch.name, repository.DEFAULT_BRANCH)
            self.assertEqual(len(list(repo.iter_commits())), 1)
        self.assertFalse(repository.is_dirty(self.project))

    def test_a_repository_that_cannot_be_created_does_not_fail_the_project(self):
        """El repo se arma al confirmar y `ensure_repo` lo rearma en el primer
        commit, así que un fallo de git no tiene por qué ser un 500 del alta."""
        with patch("versioning.repository.ensure_repo", side_effect=OSError("disco lleno")), \
                self.assertLogs("django.db.backends.base", level="ERROR"):
            project = projsvc.create_project(name="Sin repo", owner=self.owner)

        self.assertTrue(Project.objects.filter(pk=project.pk).exists())
        self.assertFalse(repository.exists(project))
        repository.ensure_repo(project)
        self.assertTrue(repository.exists(project))

    def test_record_ontology_commit_writes_git_and_database(self):
        name = self._write_ontology("<rdf>uno</rdf>")

        commit = svc.record_ontology_commit(
            self.project, self.owner, f"Importar {name}", [name], ontology_file=name
        )

        self.assertEqual(commit.label, "v0.1")
        self.assertEqual(commit.sequence, 1)
        self.assertEqual(commit.ontology_file, name)
        self.assertFalse(repository.is_dirty(self.project))

        with repository.open_repo(self.project) as repo:
            # El hash guardado en la base es el del commit real.
            self.assertEqual(repo.head.commit.hexsha, commit.commit_hash)
            # Y la etiqueta existe también como tag del repositorio.
            self.assertEqual(repo.tags["v0.1"].commit.hexsha, commit.commit_hash)
            # El autor es el usuario, no la aplicación.
            self.assertEqual(repo.head.commit.author.name, "Rita Ruiz")
            self.assertIn("Ontoitera-Label: v0.1", repo.head.commit.message)

    def test_saving_without_changes_does_not_consume_a_number(self):
        name = self._write_ontology("<rdf>uno</rdf>")
        svc.record_ontology_commit(self.project, self.owner, "Importar", [name])

        again = svc.record_ontology_commit(
            self.project, self.owner, "Guardar sin cambios", [name]
        )

        self.assertIsNone(again)
        self.assertEqual(ProjectCommit.objects.count(), 1)
        self.assertEqual(svc.next_commit_label(svc.get_open_version(self.project))[1],
                         "v0.2")

    def test_commit_numbering_follows_the_version(self):
        name = self._write_ontology("<rdf>uno</rdf>")
        svc.record_ontology_commit(self.project, self.owner, "Importar", [name])

        version = svc.get_open_version(self.project)
        projsvc.update_member(
            projsvc.get_project_member(self.project, self.owner).id,
            versions_approver=True,
        )
        finish_version(version, self.owner)

        self._write_ontology("<rdf>dos</rdf>", name)
        commit = svc.record_ontology_commit(
            self.project, self.owner, "Guardar", [name]
        )

        self.assertEqual(commit.label, "v1.1")

    def test_finishing_a_version_creates_an_annotated_tag(self):
        projsvc.update_member(
            projsvc.get_project_member(self.project, self.owner).id,
            versions_approver=True,
        )
        version = svc.get_open_version(self.project)

        finish_version(version, self.owner)

        with repository.open_repo(self.project) as repo:
            tag = repo.tags["v0"]
            self.assertIsNotNone(tag.tag, "el tag de cierre tiene que ser anotado")
            self.assertEqual(tag.tag.tagger.name, "Rita Ruiz")

    def test_cannot_finish_a_version_with_unsaved_changes(self):
        projsvc.update_member(
            projsvc.get_project_member(self.project, self.owner).id,
            versions_approver=True,
        )
        self._write_ontology("<rdf>sin guardar</rdf>")
        version = svc.get_open_version(self.project)

        with self.assertRaises(ValidationError):
            svc.request_finish_version(version.id, requested_by=self.owner)

    def test_taking_over_a_stale_lock_discards_unsaved_changes(self):
        name = self._write_ontology("<rdf>uno</rdf>")
        svc.record_ontology_commit(self.project, self.owner, "Importar", [name])

        beto = User.objects.create_user(username="beto", password="x")
        projsvc.add_member(self.project, beto, role_codes=["ontology_expert"])

        editing.acquire(self.project, self.owner)
        self._write_ontology("<rdf>trabajo sin guardar</rdf>", name)
        self.assertTrue(repository.is_dirty(self.project))

        lock = editing.get_lock(self.project)
        ProjectEditingLock.objects.filter(pk=lock.pk).update(
            last_heartbeat=timezone.now() - timedelta(hours=1)
        )

        _, took_over = editing.acquire(self.project, beto)

        self.assertTrue(took_over)
        self.assertFalse(repository.is_dirty(self.project))
        path = repository.repo_path(self.project) / name
        self.assertEqual(path.read_text(encoding="utf-8"), "<rdf>uno</rdf>")

    def test_discarding_also_drops_the_copy_in_the_gateway(self):
        """El trabajo sin guardar vive en la JVM, no en el árbol de trabajo.

        Desde que la edición no se vuelca al archivo, resetear el árbol no
        descarta nada por sí solo: si el gateway sigue sirviendo la ontología
        editada, el próximo editor hereda cambios que el sistema ya dio por
        perdidos. Y como solo compara rutas, tampoco se entera de que el
        archivo cambió por debajo.
        """
        beto = User.objects.create_user(username="beto", password="x")
        projsvc.add_member(self.project, beto, role_codes=["ontology_expert"])

        editing.acquire(self.project, self.owner)
        lock = editing.get_lock(self.project)
        ProjectEditingLock.objects.filter(pk=lock.pk).update(
            last_heartbeat=timezone.now() - timedelta(hours=1)
        )

        with patch("versioning.editing.forget_project", autospec=True) as forget:
            editing.acquire(self.project, beto)

        forget.assert_called_once_with(self.project.pk)

    def test_leaving_the_editing_mode_drops_the_copy_in_the_gateway(self):
        editing.acquire(self.project, self.owner)

        with patch("versioning.editing.forget_project", autospec=True) as forget:
            editing.release(self.project, self.owner)

        forget.assert_called_once_with(self.project.pk)

    def test_deleting_a_project_removes_its_repository(self):
        path = repository.repo_path(self.project)
        self.assertTrue(path.exists())

        projsvc.delete_project(self.project.id)

        self.assertFalse(path.exists())

    def test_a_project_created_from_the_admin_is_usable(self):
        """El alta desde el admin de Django no pasa por create_project.

        Sin la v0 y el repositorio, el primer guardado de ese proyecto fallaría
        con "El proyecto no tiene una versión abierta".
        """
        boss = User.objects.create_user(username="tito", password="x")
        project = Project(name="Desde admin", owner=boss)
        request = RequestFactory().post("/admin/projects/project/add/")
        request.user = boss

        ProjectAdmin(Project, AdminSite()).save_model(
            request, project, form=None, change=False
        )

        self.assertEqual(svc.get_open_version(project).number, 0)
        self.assertTrue(repository.exists(project))

        # Y efectivamente se puede trabajar sobre él.
        path = repository.repo_path(project) / "ontologia.owl"
        path.write_text("<rdf/>", encoding="utf-8")
        commit = svc.record_ontology_commit(
            project, boss, "Importar", ["ontologia.owl"]
        )
        self.assertEqual(commit.label, "v0.1")

    def test_a_failed_insert_undoes_the_git_commit(self):
        """Si la fila no se puede escribir, el commit de git no queda dando
        vueltas: repositorio y base cuentan siempre lo mismo."""
        name = self._write_ontology("<rdf>uno</rdf>")
        svc.record_ontology_commit(self.project, self.owner, "Importar", [name])

        with repository.open_repo(self.project) as repo:
            head_before = repo.head.commit.hexsha
            count_before = len(list(repo.iter_commits()))

        self._write_ontology("<rdf>dos</rdf>", name)

        with patch.object(svc, "create_commit", side_effect=IntegrityError("boom")):
            with self.assertRaises(IntegrityError):
                svc.record_ontology_commit(
                    self.project, self.owner, "Guardar", [name]
                )

        with repository.open_repo(self.project) as repo:
            self.assertEqual(repo.head.commit.hexsha, head_before)
            self.assertEqual(len(list(repo.iter_commits())), count_before)
            self.assertNotIn("v0.2", [tag.name for tag in repo.tags])

        # El número no se consumió: el próximo intento vuelve a ser v0.2.
        self.assertEqual(
            ProjectCommit.objects.filter(project_version__project=self.project).count(),
            1,
        )
        self.assertEqual(
            svc.next_commit_label(svc.get_open_version(self.project))[1], "v0.2"
        )

        # Y el trabajo sigue en el árbol, listo para reintentar: se usa
        # reset --soft justamente para no perderlo.
        self.assertTrue(repository.is_dirty(self.project))
        content = (repository.repo_path(self.project) / name).read_text(
            encoding="utf-8"
        )
        self.assertEqual(content, "<rdf>dos</rdf>")

    def test_a_failed_close_removes_the_version_tag(self):
        projsvc.update_member(
            projsvc.get_project_member(self.project, self.owner).id,
            versions_approver=True,
        )
        version = svc.get_open_version(self.project)

        # Falla al abrir la versión siguiente, ya con el tag creado.
        svc.request_finish_version(version.id, requested_by=self.owner)
        with patch.object(svc, "create_version", side_effect=IntegrityError("boom")):
            with self.assertRaises(IntegrityError):
                svc.approve_version_finish(version.id, approved_by=self.owner)

        with repository.open_repo(self.project) as repo:
            self.assertNotIn("v0", [tag.name for tag in repo.tags])


class EditingLockViewTests(TestCase):
    """Endpoints del modo edición de la ontología.

    El descarte de cambios al tomar un lock vencido no se prueba acá: necesita
    un repositorio git de verdad y vive en GitIntegrationTests.
    """

    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.editor = User.objects.create_user(username="edu", password="x")
        # Segundo usuario con permiso de edición: el owner no sirve para eso.
        # El rol administrator no incluye MANAGE_ONTOLOGY (administrar el
        # proyecto y editar la ontología son cosas distintas a propósito).
        self.rival = User.objects.create_user(username="eva", password="x")
        self.viewer = User.objects.create_user(username="vera", password="x")
        self.outsider = User.objects.create_user(username="beto", password="x")

        self.project = projsvc.create_project(name="P1", owner=self.owner)
        projsvc.add_member(self.project, self.editor, role_codes=["ontology_expert"])
        projsvc.add_member(self.project, self.rival, role_codes=["ontology_expert"])
        projsvc.add_member(self.project, self.viewer)

    def _post(self, user, view):
        request = self.factory.post(f"/projects/{self.project.id}/editing/")
        request.user = user
        return view(request, self.project.id)

    # --- status ---

    def test_status_requires_membership(self):
        request = self.factory.get(f"/projects/{self.project.id}/editing/")
        request.user = self.outsider

        response = views.editing_status(request, self.project.id)

        self.assertEqual(response.status_code, 403)

    def test_status_is_visible_to_any_member(self):
        """Quien no puede editar igual necesita saber si alguien está editando."""
        request = self.factory.get(f"/projects/{self.project.id}/editing/")
        request.user = self.viewer

        response = views.editing_status(request, self.project.id)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertFalse(payload["locked"])
        self.assertTrue(payload["can_acquire"])
        self.assertFalse(payload["can_edit"])

    def test_status_says_whether_the_user_can_edit_now(self):
        request = self.factory.get(f"/projects/{self.project.id}/editing/")
        request.user = self.editor
        self.assertTrue(
            json.loads(views.editing_status(request, self.project.id).content)["can_edit"]
        )

        member = projsvc.get_project_member(self.project, self.editor)
        projsvc.set_member_roles(member.id, ["data_science"])

        self.assertFalse(
            json.loads(views.editing_status(request, self.project.id).content)["can_edit"]
        )

    def test_request_finish_with_unsaved_changes_returns_its_code(self):
        self._post(self.editor, views.acquire_editing)
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = self.editor

        with patch("editor.utils.ask_unsaved_changes", return_value=True):
            response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(json.loads(response.content)["code"], "unsaved_changes")

    def test_request_finish_without_an_answer_from_the_gateway_returns_its_code(self):
        self._post(self.editor, views.acquire_editing)
        version = svc.get_open_version(self.project)
        request = self.factory.post(f"/versions/{version.id}/request-finish/")
        request.user = self.editor

        with patch("editor.utils.ask_unsaved_changes", side_effect=RuntimeError("py4j")):
            response = views.request_finish_version(request, version.id)

        self.assertEqual(response.status_code, 400)
        payload = json.loads(response.content)
        self.assertEqual(payload["code"], "unsaved_changes_unknown")
        self.assertIn(
            "No se pudo verificar si existen cambios sin guardar", payload["error"][0])

    # --- acquire ---

    def test_acquire_requires_manage_ontology(self):
        response = self._post(self.viewer, views.acquire_editing)
        self.assertEqual(response.status_code, 403)

    def test_acquire_success(self):
        response = self._post(self.editor, views.acquire_editing)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertTrue(payload["locked"])
        self.assertTrue(payload["locked_by_me"])
        self.assertEqual(payload["locked_by"], "edu")
        self.assertFalse(payload["took_over"])

    def test_acquire_is_reentrant_for_the_same_user(self):
        """Recargar el editor no tiene por qué fallar."""
        self._post(self.editor, views.acquire_editing)
        response = self._post(self.editor, views.acquire_editing)

        self.assertEqual(response.status_code, 200)
        self.assertFalse(json.loads(response.content)["took_over"])

    def test_acquire_conflicts_when_another_user_holds_it(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.rival, views.acquire_editing)

        self.assertEqual(response.status_code, 409)
        self.assertIn("edu", json.loads(response.content)["error"])

    def test_acquire_takes_over_a_stale_lock(self):
        self._post(self.editor, views.acquire_editing)
        ProjectEditingLock.objects.filter(project=self.project).update(
            last_heartbeat=timezone.now() - timedelta(hours=1)
        )

        response = self._post(self.rival, views.acquire_editing)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertTrue(payload["took_over"])
        self.assertEqual(payload["locked_by"], "eva")
        self.assertEqual(ProjectEditingLock.objects.count(), 1)

    def test_the_holder_can_still_be_told_they_may_acquire(self):
        """`acquire` es reentrante, así que el estado no puede decir que no.

        Una pantalla que perdió de vista que el lock era suyo —una recarga, un
        heartbeat que falló— vuelve a preguntar el estado y decide con
        `can_acquire`. Diciendo False sobre el lock propio, el botón de Editar
        quedaba deshabilitado y no había forma de recuperarlo: la persona veía
        que "edu está editando" siendo ella misma.
        """
        self._post(self.editor, views.acquire_editing)

        request = self.factory.get(f"/projects/{self.project.id}/editing/")
        request.user = self.editor
        payload = json.loads(views.editing_status(request, self.project.id).content)

        self.assertTrue(payload["locked"])
        self.assertTrue(payload["locked_by_me"])
        self.assertTrue(payload["can_acquire"])

    def test_someone_else_is_still_told_they_may_not(self):
        self._post(self.editor, views.acquire_editing)

        request = self.factory.get(f"/projects/{self.project.id}/editing/")
        request.user = self.rival
        payload = json.loads(views.editing_status(request, self.project.id).content)

        self.assertTrue(payload["locked"])
        self.assertFalse(payload["locked_by_me"])
        self.assertFalse(payload["can_acquire"])

    def test_the_holder_can_reacquire_their_own_live_lock(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.editor, views.acquire_editing)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(ProjectEditingLock.objects.count(), 1)

    def test_cannot_acquire_while_a_version_finish_is_pending(self):
        version = svc.get_open_version(self.project)
        svc.request_finish_version(version.id, requested_by=self.viewer)

        response = self._post(self.editor, views.acquire_editing)

        self.assertEqual(response.status_code, 409)
        self.assertIn("aprobación", json.loads(response.content)["error"])

    # --- heartbeat ---

    def test_heartbeat_renews_the_lock(self):
        self._post(self.editor, views.acquire_editing)
        ProjectEditingLock.objects.filter(project=self.project).update(
            last_heartbeat=timezone.now() - timedelta(minutes=5)
        )

        response = self._post(self.editor, views.editing_heartbeat)

        self.assertEqual(response.status_code, 200)
        lock = ProjectEditingLock.objects.get(project=self.project)
        self.assertLess(timezone.now() - lock.last_heartbeat, timedelta(seconds=30))

    def test_heartbeat_fails_if_not_the_holder(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.rival, views.editing_heartbeat)

        self.assertEqual(response.status_code, 409)

    def test_heartbeat_fails_after_expiring(self):
        self._post(self.editor, views.acquire_editing)
        ProjectEditingLock.objects.filter(project=self.project).update(
            last_heartbeat=timezone.now() - timedelta(hours=1)
        )

        response = self._post(self.editor, views.editing_heartbeat)

        self.assertEqual(response.status_code, 409)

    # --- release ---

    def test_release_frees_the_project(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.editor, views.release_editing)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertTrue(payload["released"])
        self.assertFalse(payload["locked"])
        self.assertEqual(ProjectEditingLock.objects.count(), 0)

    def test_release_without_a_lock_is_harmless(self):
        response = self._post(self.editor, views.release_editing)

        self.assertEqual(response.status_code, 200)
        self.assertFalse(json.loads(response.content)["released"])

    def test_cannot_release_somebody_elses_lock(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.rival, views.release_editing)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(ProjectEditingLock.objects.count(), 1)

    # --- la página se va: cerrar suelta el modo, recargar no ---

    def _lock(self):
        return ProjectEditingLock.objects.get(project=self.project)

    def _after_the_grace(self):
        later = timezone.now() + editing.LEAVING_GRACE + timedelta(seconds=1)
        return patch("django.utils.timezone.now", return_value=later)

    def test_leaving_lets_the_lock_expire_soon(self):
        self._post(self.editor, views.acquire_editing)

        response = self._post(self.editor, views.announce_editing_leaving)

        self.assertTrue(json.loads(response.content)["announced"])
        self.assertFalse(self._lock().is_stale)
        with self._after_the_grace():
            self.assertTrue(self._lock().is_stale)

    def test_a_reload_gets_the_whole_term_back(self):
        """Recargar avisa lo mismo que cerrar: la diferencia es que vuelve."""
        self._post(self.editor, views.acquire_editing)
        self._post(self.editor, views.announce_editing_leaving)

        self._post(self.editor, views.editing_heartbeat)

        with self._after_the_grace():
            self.assertFalse(self._lock().is_stale)

    def test_leaving_discards_nothing(self):
        self._post(self.editor, views.acquire_editing)

        with patch("versioning.editing.forget_project", autospec=True) as forget:
            self._post(self.editor, views.announce_editing_leaving)

        forget.assert_not_called()
        self.assertEqual(ProjectEditingLock.objects.count(), 1)

    def test_leaving_does_not_touch_somebody_elses_lock(self):
        self._post(self.editor, views.acquire_editing)
        before = self._lock().last_heartbeat

        response = self._post(self.rival, views.announce_editing_leaving)

        self.assertFalse(json.loads(response.content)["announced"])
        self.assertEqual(self._lock().last_heartbeat, before)

    def test_leaving_never_extends_the_term(self):
        self._post(self.editor, views.acquire_editing)
        almost_expired = timezone.now() - settings.EDITING_LOCK_TTL + timedelta(seconds=5)
        ProjectEditingLock.objects.update(last_heartbeat=almost_expired)

        self._post(self.editor, views.announce_editing_leaving)

        self.assertEqual(self._lock().last_heartbeat, almost_expired)

    def test_whoever_left_can_retake_it_without_losing_the_work(self):
        self._post(self.editor, views.acquire_editing)
        self._post(self.editor, views.announce_editing_leaving)

        with self._after_the_grace(), patch(
            "versioning.editing.forget_project", autospec=True
        ) as forget:
            response = self._post(self.editor, views.acquire_editing)

        self.assertFalse(json.loads(response.content)["took_over"])
        forget.assert_not_called()

    def test_releasing_unblocks_closing_the_version(self):
        self._post(self.editor, views.acquire_editing)
        version = svc.get_open_version(self.project)

        with self.assertRaises(ValidationError):
            svc.request_finish_version(version.id, requested_by=self.viewer)

        self._post(self.editor, views.release_editing)
        pending = svc.request_finish_version(version.id, requested_by=self.viewer)
        self.assertTrue(pending.is_pending_approval)

    # --- carga de una ontología ---

    def test_everyone_sees_the_ontology_being_loaded(self):
        """La importación avisa a todo el proyecto, y deja de avisar al terminar."""
        self._post(self.editor, views.acquire_editing)

        with editing.announce_loading(self.project, "go-basic.owl"):
            loading = editing.describe(self.project, self.viewer)["loading"]
        after = editing.describe(self.project, self.viewer)["loading"]

        self.assertEqual(loading["file"], "go-basic.owl")
        self.assertIsNone(after)

    def test_a_failed_load_stops_announcing_it(self):
        self._post(self.editor, views.acquire_editing)

        with self.assertRaises(RuntimeError):
            with editing.announce_loading(self.project, "go-basic.owl"):
                raise RuntimeError("el gateway rechazó el archivo")

        self.assertIsNone(editing.describe(self.project, self.viewer)["loading"])

    def test_a_heartbeat_does_not_erase_the_announced_load(self):
        # El heartbeat lee el lock y lo vuelve a guardar: si guardara la fila
        # entera, el aviso desaparecería mientras la carga sigue.
        self._post(self.editor, views.acquire_editing)

        with editing.announce_loading(self.project, "go-basic.owl"):
            self._post(self.editor, views.editing_heartbeat)
            loading = editing.describe(self.project, self.viewer)["loading"]

        self.assertEqual(loading["file"], "go-basic.owl")

    def test_a_load_older_than_any_request_is_not_shown(self):
        """La marca que dejó un proceso muerto a mitad de la carga."""
        self._post(self.editor, views.acquire_editing)
        ProjectEditingLock.objects.filter(project=self.project).update(
            loading_file="go-basic.owl",
            loading_since=timezone.now() - editing.LOADING_MAX_AGE - timedelta(seconds=1),
        )

        self.assertIsNone(editing.describe(self.project, self.viewer)["loading"])


class VersionCycleAuditTests(TestCase):
    """El ciclo de cierre deja rastro de quién pidió, aprobó y rechazó."""

    def setUp(self):
        projsvc.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username="owner", password="x")
        self.approver = User.objects.create_user(username="ana", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        projsvc.add_member(self.project, self.approver, versions_approver=True)
        self.version = svc.get_open_version(self.project)

    def _post(self, action, version=None, user=None):
        self.client.force_login(user or self.approver)
        return self.client.post(
            f"/api/versioning/versions/{(version or self.version).id}/{action}/"
        )

    def test_requesting_the_finish_records_it(self):
        self._post("request-finish", user=self.owner)

        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_REQUESTED
        )
        self.assertEqual(entry.user, self.owner)
        self.assertEqual(entry.target_type, "ProjectVersion")

    def test_requesting_as_approver_does_not_close_the_version(self):
        """Solicitar y cerrar son dos acciones, incluso para quien aprueba."""
        self._post("request-finish", user=self.approver)

        self.assertTrue(
            ProjectHistory.objects.filter(
                event_type=ProjectHistory.EventType.VERSION_FINISH_REQUESTED
            ).exists()
        )
        self.assertFalse(
            ProjectHistory.objects.filter(
                event_type=ProjectHistory.EventType.VERSION_FINISH_APPROVED
            ).exists()
        )
        self.version.refresh_from_db()
        self.assertFalse(self.version.is_finished)

    def test_approving_persists_the_approver(self):
        self._post("request-finish", user=self.owner)

        response = self._post("approve-finish")

        self.version.refresh_from_db()
        self.assertEqual(self.version.finish_approver, self.approver)
        self.assertEqual(response.json()["finish_approver"], "ana")

    def test_rejecting_records_who_had_requested_it(self):
        """Rechazar borra finish_request_user: sin el registro, no queda rastro."""
        self._post("request-finish", user=self.owner)

        self._post("reject-finish")

        self.version.refresh_from_db()
        self.assertIsNone(self.version.finish_request_user)
        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.VERSION_FINISH_REJECTED
        )
        self.assertEqual(entry.user, self.approver)
        self.assertEqual(entry.metadata["requested_by"], "owner")


class RevertToCommitTests(TransactionTestCase):
    """Restaurar un estado anterior de la ontología.

    Lo que se cuida es que restaurar no pueda destruir nada sin querer: ni el
    trabajo de quien está editando, ni la historia del repositorio, ni la verdad
    de la auditoría. Es una operación que pisa el archivo para todos.
    """

    def setUp(self):
        projsvc.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-revert-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(username="rita", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.project = projsvc.create_project(name="Con git", owner=self.owner)

        # Dos guardados: el primero es el estado al que se querrá volver.
        self.first = self._save("<rdf>uno</rdf>", "Primero")
        self.second = self._save("<rdf>dos</rdf>", "Segundo")

        self.lock = ProjectEditingLock.objects.create(
            project=self.project, user=self.owner
        )

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    NAME = "ontologia_a.owl"

    def _save(self, content, subject):
        (repository.repo_path(self.project) / self.NAME).write_text(
            content, encoding="utf-8"
        )
        return svc.record_ontology_commit(
            self.project, self.owner, subject, [self.NAME], ontology_file=self.NAME
        )

    def _content(self):
        return (repository.repo_path(self.project) / self.NAME).read_text(
            encoding="utf-8"
        )

    def _diff(self):
        """Un diff cualquiera del gateway, con las dos direcciones."""
        return {
            "added_total": 1,
            "removed_total": 1,
            "added": [{"typeId": "SubClassOf", "editor": "manchester",
                       "manchester": "A SubClassOf B", "fields": {},
                       "subject": "http://e.org#A", "subjectKind": ""}],
            "removed": [{"typeId": "Declaration", "editor": "manchester",
                         "manchester": "Class: C", "fields": {},
                         "subject": "http://e.org#C", "subjectKind": "OntologyClass"}],
            "truncated": False,
        }

    def _revert(self, **kwargs):
        with patch("editor.utils.ask_unsaved_changes", return_value=False), \
                patch("editor.utils.diff_files", return_value=self._diff()), \
                patch("ontoitera.owl_gateway.forget_project", return_value=True):
            return svc.revert_to_commit(
                self.project, self.owner, self.first, **kwargs
            )

    def test_restoring_brings_the_old_content_back_as_a_new_commit(self):
        commit, _ = self._revert()

        self.assertEqual(self._content(), "<rdf>uno</rdf>")
        # No devuelve a v0.1: crea v0.3 con el contenido de v0.1.
        self.assertEqual(commit.label, "v0.3")
        self.assertEqual(commit.ontology_file, self.NAME)
        self.assertFalse(repository.is_dirty(self.project))

    def test_restoring_does_not_rewrite_history(self):
        self._revert()

        with repository.open_repo(self.project) as repo:
            hashes = [c.hexsha for c in repo.iter_commits()]
            # Los dos guardados anteriores siguen ahí, y sus tags también.
            self.assertIn(self.first.commit_hash, hashes)
            self.assertIn(self.second.commit_hash, hashes)
            self.assertEqual(repo.tags["v0.1"].commit.hexsha, self.first.commit_hash)

    def test_the_diff_becomes_the_audited_changes(self):
        commit, _ = self._revert()

        history = ProjectHistory.objects.get(project_commit=commit)
        changes = history.changes.all()
        # La IRI y el tipo salen del gateway: el Manchester va con nombres
        # visibles, asi que ya no sirve para identificar la entidad.
        deleted = changes.get(change_type="DELETED")
        self.assertEqual(deleted.entity_name, "http://e.org#C")
        self.assertEqual(deleted.entity_type, "OntologyClass")

        types = {c.change_type for c in changes}
        # Una restauración no pasa por los endpoints de edición, así que sin el
        # diff la auditoría no tendría nada que contar.
        self.assertEqual(types, {"ADDED", "DELETED"})

    def test_a_restore_keeps_the_prefixes_of_the_restored_save(self):
        """El contenido restaurado es el de ese guardado, y sus prefijos también:
        salen de su entrada, sin leer el archivo."""
        document = {"prefixes": {"e:": "http://e.org#"}, "ontology_iri": "http://e.org"}
        ProjectHistory.objects.filter(project_commit=self.first).update(
            metadata={"document": document},
        )

        commit, _ = self._revert()

        history = ProjectHistory.objects.get(project_commit=commit)
        self.assertEqual(history.metadata["document"], document)

    def test_a_restore_is_audited_as_a_restore(self):
        """En el historial tiene que verse que ese punto no es trabajo nuevo."""
        commit, _ = self._revert()

        history = ProjectHistory.objects.get(project_commit=commit)
        self.assertEqual(history.event_type, "ONTOLOGY_REVERTED")

    def test_the_gateway_is_dropped_so_it_stops_serving_the_old_state(self):
        with patch("editor.utils.ask_unsaved_changes", return_value=False), \
                patch("editor.utils.diff_files", return_value=self._diff()), \
                patch("ontoitera.owl_gateway.forget_project") as forget:
            svc.revert_to_commit(self.project, self.owner, self.first)

        # Sin esto el gateway sigue con la versión vieja en memoria: solo compara
        # rutas, y la ruta no cambió.
        forget.assert_called_once_with(self.project.pk)

    def test_restoring_needs_the_editing_mode(self):
        self.lock.delete()

        with self.assertRaises(ValidationError):
            self._revert()

        # Y el archivo quedó intacto.
        self.assertEqual(self._content(), "<rdf>dos</rdf>")

    def test_restoring_over_someone_elses_lock_is_refused(self):
        self.lock.user = self.other
        self.lock.save()

        with self.assertRaises(ValidationError):
            self._revert()

        self.assertEqual(self._content(), "<rdf>dos</rdf>")

    def test_restoring_with_unsaved_work_is_refused(self):
        with patch("editor.utils.ask_unsaved_changes", return_value=True), \
                patch("editor.utils.diff_files", return_value=self._diff()):
            with self.assertRaises(ValidationError):
                svc.revert_to_commit(self.project, self.owner, self.first)

        self.assertEqual(self._content(), "<rdf>dos</rdf>")

    def test_without_an_answer_from_the_gateway_nothing_is_restored(self):
        """Si no se puede saber si hay cambios sin guardar, no se da por hecho
        que no los hay: restaurar los descartaría sin aviso."""
        with patch("editor.utils.ask_unsaved_changes", side_effect=RuntimeError("py4j")), \
                patch("editor.utils.diff_files", return_value=self._diff()), \
                patch("ontoitera.owl_gateway.forget_project") as forget:
            with self.assertRaises(ValidationError) as caught:
                svc.revert_to_commit(self.project, self.owner, self.first)

        self.assertEqual(caught.exception.code, "unsaved_changes_unknown")
        forget.assert_not_called()
        self.assertEqual(self._content(), "<rdf>dos</rdf>")

    def test_previewing_does_not_touch_the_working_tree(self):
        with patch("editor.utils.diff_files", return_value=self._diff()):
            paths, diff = svc.preview_revert(self.project, self.first)

        self.assertEqual(paths, [self.NAME])
        self.assertEqual(diff["added_total"], 1)
        # Se calculó con `git show`: el archivo sigue siendo el actual.
        self.assertEqual(self._content(), "<rdf>dos</rdf>")
        self.assertFalse(repository.is_dirty(self.project))

    def test_the_diff_compares_the_file_with_itself(self):
        """Contra su propia version anterior, no contra la ontologia cargada.

        Un proyecto puede tener varias ontologias y la que se restaura no tiene
        por que ser la abierta: comparando contra la cargada, restaurar go-basic
        estando parado en pizza decia que entraban 537.674 axiomas y salian 939,
        cuando lo unico que cambia es go-basic respecto de si mismo.
        """
        with patch("editor.utils.diff_files", return_value=self._diff()) as diff_files:
            svc.preview_revert(self.project, self.first)

        current_path, target_path = diff_files.call_args.args[1:3]
        self.assertTrue(str(current_path).endswith(self.NAME), current_path)
        # El destino es un temporal con el contenido de ese punto.
        self.assertNotEqual(str(current_path), str(target_path))

    def test_resolving_the_files_does_not_need_the_gateway(self):
        """Abrir el diálogo tiene que ser inmediato.

        El diff carga la otra ontología entera y sobre una grande son segundos,
        así que resolver qué archivos entran va por separado.
        """
        with patch("editor.utils.diff_files") as diff_files:
            paths, diff = svc.preview_revert(
                self.project, self.first, with_diff=False
            )

        diff_files.assert_not_called()
        self.assertEqual(paths, [self.NAME])
        self.assertIsNone(diff)

    def test_restoring_the_current_state_creates_no_commit(self):
        commit, _ = self._revert()
        self.assertIsNotNone(commit)

        # Volver otra vez al mismo punto no tiene nada que commitear.
        again, _ = self._revert()
        self.assertIsNone(again)


class RevertViewTests(TestCase):
    """Los endpoints de restauración: quién puede pedirla y qué se le contesta."""

    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.outsider = User.objects.create_user(username="beto", password="x")
        # Miembro del proyecto, pero sin el permiso de restaurar.
        self.viewer = User.objects.create_user(username="juan", password="x")
        self.project = projsvc.create_project(name="P1", owner=self.owner)
        projsvc.add_member(self.project, self.viewer)
        self.version = svc.get_open_version(self.project)
        self.commit = svc.create_commit(
            self.version, self.owner, commit_hash="abc123", ontology_file="a.owl"
        )

    def _get(self, user, commit_id=None):
        request = self.factory.get("/commits/x/revert/preview/")
        request.user = user
        return views.preview_revert(request, commit_id or self.commit.id)

    def test_previewing_requires_authentication(self):
        request = self.factory.get("/commits/x/revert/preview/")
        request.user = AnonymousUser()

        self.assertEqual(views.preview_revert(request, self.commit.id).status_code, 401)

    def test_an_unknown_commit_is_not_found(self):
        self.assertEqual(self._get(self.owner, 9999).status_code, 404)

    def test_someone_outside_the_project_cannot_preview(self):
        self.assertEqual(self._get(self.outsider).status_code, 403)

    def test_a_member_without_the_permission_cannot_preview(self):
        # Restaurar pisa el trabajo de todos: ser miembro no alcanza.
        self.assertEqual(self._get(self.viewer).status_code, 403)

    def test_the_owner_can_preview(self):
        with patch("versioning.utils.preview_revert", return_value=(["a.owl"], {})):
            response = self._get(self.owner)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["paths"], ["a.owl"])

    def test_a_gateway_outage_says_so_instead_of_failing_blindly(self):
        # El diff lo calcula el gateway Java: si no está levantado hay que
        # decirlo, no devolver un 500 pelado.
        with patch(
            "versioning.utils.preview_revert", side_effect=RuntimeError("sin conexion")
        ):
            response = self._get(self.owner)

        self.assertEqual(response.status_code, 503)
        error = json.loads(response.content)["error"]
        self.assertIn("administrador", error)
        # El detalle de la excepción va al registro del servidor, no a la pantalla.
        self.assertNotIn("sin conexion", error)

    def test_a_refused_revert_answers_with_the_reason(self):
        request = self.factory.post(
            "/commits/x/revert/", data="{}", content_type="application/json"
        )
        request.user = self.owner

        with patch(
            "versioning.utils.revert_to_commit",
            side_effect=svc.RevertRefused("Hay cambios sin guardar."),
        ):
            response = views.revert_to_commit(request, self.commit.id)

        # 409 y no 500: el estado del proyecto no da, y el mensaje lo explica.
        self.assertEqual(response.status_code, 409)
        self.assertIn("sin guardar", json.loads(response.content)["error"][0])

    def test_a_refused_revert_carries_its_code(self):
        request = self.factory.post(
            "/commits/x/revert/", data="{}", content_type="application/json"
        )
        request.user = self.owner

        with patch(
            "versioning.utils.revert_to_commit",
            side_effect=svc.RevertRefused(
                "No se pudo verificar si existen cambios sin guardar. Vuelva a intentar.",
                code="unsaved_changes_unknown",
            ),
        ):
            response = views.revert_to_commit(request, self.commit.id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(json.loads(response.content)["code"], "unsaved_changes_unknown")

    def test_a_body_that_is_not_json_is_a_400(self):
        request = self.factory.post(
            "/commits/x/revert/", data='{"scope": ', content_type="application/json"
        )
        request.user = self.owner

        response = views.revert_to_commit(request, self.commit.id)

        self.assertEqual(response.status_code, 400)


class AuditDiffTests(TransactionTestCase):
    """Componer el diff desde la auditoría en vez de abrir las dos ontologías.

    Lo que se cuida es que el atajo no se tome cuando no corresponde: la
    auditoría es un registro derivado, y componer sobre un rango que no cubre
    entera daría un diff más chico de lo real sin fallar. Por eso cada test que
    espera el camino rápido rompe el lento a propósito, y viceversa.
    """

    NAME = "ontologia_a.owl"

    def setUp(self):
        projsvc.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-audit-diff-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(username="rita", password="x")
        self.project = projsvc.create_project(name="Con auditoria", owner=self.owner)

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    @staticmethod
    def _class_change(change_type, iri):
        """Una fila de auditoría como la que deja crear o borrar una clase."""
        return {
            'change_type': change_type,
            'entity_type': 'OntologyClass',
            'entity_name': iri,
            'value': {
                'type': 'Declaration',
                'editor': 'structured',
                'manchester': f'Class: <{iri}>',
                'fields': {'entity': iri},
            },
            'canonical_axiom': f'Declaration(Class(<{iri}>))',
        }

    def _save(self, content, subject, changes=(), name=None):
        filename = name or self.NAME
        (repository.repo_path(self.project) / filename).write_text(
            content, encoding="utf-8"
        )
        return svc.record_ontology_commit(
            self.project, self.owner, subject, [filename],
            ontology_file=filename, changes=changes,
        )

    def _preview(self, commit):
        """La vista previa, con el camino lento roto a propósito.

        Si el gateway se llegara a usar, el test falla en vez de pasar por el
        camino equivocado sin que se note.
        """
        with patch(
            "editor.utils.diff_files",
            side_effect=AssertionError("no debería abrir las ontologías"),
        ):
            _, diff = svc.preview_revert(self.project, commit, "file")
        return diff

    @staticmethod
    def _rename_change(old_iri, new_iri):
        """Una fila de auditoria como la que deja un renombre.

        Sin `canonical_axiom` a proposito: no describe un axioma sino una
        substitucion sobre todos los que mencionan la entidad.
        """
        return {
            'change_type': ProjectCommitChange.ChangeType.RENAMED,
            'entity_type': '',
            'entity_name': new_iri,
            'value': {
                'type': 'Rename', 'editor': 'rename',
                'old_iri': old_iri, 'new_iri': new_iri,
            },
            'canonical_axiom': '',
        }

    @staticmethod
    def _subclass_change(change_type, sub, sup):
        """Una fila como la que deja agregar o quitar un SubClassOf."""
        return {
            'change_type': change_type,
            'entity_type': 'OntologyClass',
            'entity_name': sub,
            'value': {
                'type': 'SubClassOf', 'editor': 'manchester',
                'manchester': '<' + sub + '> SubClassOf <' + sup + '>',
            },
            'canonical_axiom': 'SubClassOf(<' + sub + '> <' + sup + '>)',
        }

    # --- renombres ---

    PIZZA = "http://e.org#Pizza"
    PIZZETTA = "http://e.org#Pizzeta"
    FOOD = "http://e.org#Comida"

    def test_the_composed_diff_keeps_subject_relation_and_object_renamed(self):
        """El `sro` de cada fila llega a la restauración, con los renombres aplicados."""
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA),
        ])
        inheritance = self._subclass_change(
            ProjectCommitChange.ChangeType.ADDED, self.PIZZA, self.FOOD)
        inheritance['value']['sro'] = {
            'subject': {'kind': 'entity', 'iri': self.PIZZA, 'entityKind': 'class'},
            'relation': {'kind': 'keyword', 'key': 'subClassOf'},
            'objects': [{'kind': 'expression', 'exprType': 'ObjectUnionOf',
                         'text': f'<{self.PIZZA}> or <{self.FOOD}>'}],
            'negated': False,
        }
        self._save("<rdf>dos</rdf>", "Segundo", [inheritance])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])

        diff = self._preview(first)

        # Para volver, la herencia se va, y se va con el nombre que tiene ahora.
        (row,) = diff['removed']
        parts = row['sro']
        self.assertEqual(parts['subject']['iri'], self.PIZZETTA)
        self.assertEqual(parts['objects'][0]['text'], f'<{self.PIZZETTA}> or <{self.FOOD}>')

    def test_a_rename_is_undone_by_renaming_back(self):
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA),
        ])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])

        diff = self._preview(first)

        # Ningun axioma se mueve: lo que hay que deshacer es la substitucion.
        self.assertEqual(diff['added_total'], 0)
        self.assertEqual(diff['removed_total'], 0)
        self.assertEqual(
            diff['renames'],
            [{'old_iri': self.PIZZETTA, 'new_iri': self.PIZZA}],
        )

    def test_a_chain_of_renames_collapses(self):
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA),
        ])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._rename_change(self.PIZZETTA, self.FOOD)])

        diff = self._preview(first)

        # Pizzeta nunca fue un estado al que alguien pueda volver.
        self.assertEqual(
            diff['renames'],
            [{'old_iri': self.FOOD, 'new_iri': self.PIZZA}],
        )

    def test_renaming_and_coming_back_leaves_nothing(self):
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA),
        ])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._rename_change(self.PIZZETTA, self.PIZZA)])

        diff = self._preview(first)

        self.assertEqual(diff['renames'], [])
        self.assertEqual(diff['added_total'], 0)
        self.assertEqual(diff['removed_total'], 0)

    def test_an_axiom_added_before_a_rename_cancels_after_it(self):
        # Entro hablando de Pizza, se renombro, y salio hablando de Pizzeta. Es
        # el mismo axioma: tiene que anularse. Sin reescribir lo acumulado,
        # figuraria como dos cambios distintos.
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.FOOD),
        ])
        self._save("<rdf>dos</rdf>", "Segundo", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.ADDED, self.PIZZA, self.FOOD),
        ])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])
        self._save("<rdf>cuatro</rdf>", "Cuarto", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.DELETED, self.PIZZETTA, self.FOOD),
        ])

        diff = self._preview(first)

        self.assertEqual(diff['added_total'], 0, diff['added'])
        self.assertEqual(diff['removed_total'], 0, diff['removed'])

    def test_an_axiom_deleted_after_a_rename_comes_back_with_the_new_name(self):
        # Para volver hay que agregarlo como esta escrito hoy -con Pizzeta- y
        # recien despues renombrar. El orden es parte del contrato.
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.ADDED, self.PIZZA, self.FOOD),
        ])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])
        self._save("<rdf>tres</rdf>", "Tercero", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.DELETED, self.PIZZETTA, self.FOOD),
        ])

        diff = self._preview(first)

        self.assertEqual(diff['added_total'], 1)
        self.assertIn(self.PIZZETTA, diff['added'][0]['canonical'])
        self.assertEqual(
            diff['renames'],
            [{'old_iri': self.PIZZETTA, 'new_iri': self.PIZZA}],
        )

    def test_an_axiom_added_before_a_rename_is_reported_with_the_new_name(self):
        # Se agrego hablando de Pizza y despues se renombro: para quitarlo hay
        # que nombrarlo como esta escrito ahora, no como se guardo.
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.FOOD),
        ])
        self._save("<rdf>dos</rdf>", "Segundo", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.ADDED, self.PIZZA, self.FOOD),
        ])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._rename_change(self.PIZZA, self.PIZZETTA)])

        diff = self._preview(first)

        self.assertEqual(diff['removed_total'], 1, diff['removed'])
        row = diff['removed'][0]
        self.assertIn(self.PIZZETTA, row['canonical'])
        self.assertNotIn(self.PIZZA + '>', row['canonical'])

    def test_a_rename_row_without_both_ends_falls_back_to_the_slow_path(self):
        first = self._save("<rdf>uno</rdf>", "Primero", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA),
        ])
        broken = self._rename_change(self.PIZZA, self.PIZZETTA)
        broken['value'] = {'type': 'Rename', 'editor': 'rename'}
        self._save("<rdf>dos</rdf>", "Segundo", [broken])

        # Sin los dos extremos no se puede aplicar la substitucion, asi que se
        # cae al camino lento en vez de componer mal.
        self.assertIsNone(
            audit_diff.diff_from_audit(self.project, first, self.NAME),
        )

    def test_the_diff_is_composed_without_opening_any_ontology(self):
        first = self._save(
            "<rdf>uno</rdf>", "Primero",
            [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                "http://e.org#Pizza")],
        )
        self._save(
            "<rdf>dos</rdf>", "Segundo",
            [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                "http://e.org#Postre")],
        )

        diff = self._preview(first)

        self.assertEqual(diff["source"], "audit")
        # Volver al primero saca lo que se agregó después.
        self.assertEqual(diff["removed_total"], 1)
        self.assertEqual(diff["added_total"], 0)
        self.assertEqual(diff["removed"][0]["subject"], "http://e.org#Postre")
        # Y sigue siendo legible: el Manchester se guardó con la fila.
        self.assertEqual(diff["removed"][0]["manchester"], "Class: <http://e.org#Postre>")

    def test_what_was_added_and_later_removed_does_not_appear(self):
        """Cancelar a través de commits, igual que el diario dentro de uno.

        La clase entró en un guardado y salió en el siguiente, así que a la
        altura de HEAD no está. Volver atrás no tiene que mencionarla.
        """
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                       "http://e.org#Temporal")])
        self._save("<rdf>tres</rdf>", "Tercero",
                   [self._class_change(ProjectCommitChange.ChangeType.DELETED,
                                       "http://e.org#Temporal")])

        diff = self._preview(first)

        self.assertEqual(diff["added_total"], 0)
        self.assertEqual(diff["removed_total"], 0)

    def test_what_was_removed_comes_back(self):
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        self._save("<rdf>dos</rdf>", "Segundo",
                   [self._class_change(ProjectCommitChange.ChangeType.DELETED,
                                       "http://e.org#Pizza")])

        diff = self._preview(first)

        self.assertEqual(diff["added_total"], 1)
        self.assertEqual(diff["added"][0]["subject"], "http://e.org#Pizza")

    def test_a_commit_of_another_file_does_not_count(self):
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        self._save("<rdf>otra</rdf>", "En otra ontologia",
                   [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                       "http://e.org#Ajena")],
                   name="ontologia_b.owl")

        diff = self._preview(first)

        # El archivo que se restaura quedó como estaba.
        self.assertEqual(diff["added_total"], 0)
        self.assertEqual(diff["removed_total"], 0)

    def test_a_commit_without_audit_falls_back_to_the_gateway(self):
        """La red de seguridad: sin filas no se sabe qué pasó, y no se adivina."""
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        # Un commit sobre el mismo archivo que no dejó rastro.
        self._save("<rdf>dos</rdf>", "Sin auditoria")

        with patch("editor.utils.diff_files", return_value={
            "added_total": 0, "removed_total": 0,
            "added": [], "removed": [], "truncated": False,
        }) as gateway:
            svc.preview_revert(self.project, first, "file")

        self.assertTrue(gateway.called)

    def test_the_whole_diff_comes_back_without_being_cut(self):
        """Nadie puede aprobar una restauracion de la que solo ve una parte.

        El detalle esta completo; lo que se pagina es como se muestra.
        """
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        self._save(
            "<rdf>dos</rdf>", "Segundo",
            [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                f"http://e.org#Clase{n}") for n in range(120)],
        )

        with patch("editor.utils.diff_files",
                   side_effect=AssertionError("no debería abrir las ontologías")):
            _, diff = svc.preview_revert(self.project, first, "file")

        self.assertEqual(diff["removed_total"], 120)
        self.assertEqual(len(diff["removed"]), 120)

    def test_a_page_carries_the_real_totals(self):
        """Lo que se acota es cuanto viaja, no lo que va a pasar."""
        first, _ = self._two_commits(7)

        _, diff = svc.preview_revert(self.project, first, "file")
        page = svc.paginate_diff(diff, offset=2, limit=3)

        # La pagina trae 3, pero el total sigue siendo el real.
        self.assertEqual(len(page["removed"]), 3)
        self.assertEqual(page["removed_total"], 7)
        self.assertEqual(page["removed_matched"], 7)
        self.assertEqual(page["offset"], 2)

    def test_the_page_keeps_the_header(self):
        """Un estado que solo difiere en la cabecera tiene algo que restaurar."""
        prefix = {'kind': 'prefix', 'before': ': http://e.org/b#', 'after': ': http://e.org/a#'}
        diff = {'added_total': 0, 'removed_total': 0, 'added': [], 'removed': [],
                'renames': [], 'header': [prefix]}

        page = svc.paginate_diff(diff)

        self.assertEqual(page['header'], [prefix])

    def test_the_last_page_does_not_wrap_around(self):
        first, _ = self._two_commits(7)

        _, diff = svc.preview_revert(self.project, first, "file")
        page = svc.paginate_diff(diff, offset=5, limit=3)

        self.assertEqual(len(page["removed"]), 2)

    def test_searching_finds_an_axiom_without_hiding_what_will_happen(self):
        """Buscar acota lo que se muestra; el total sigue diciendo la verdad."""
        first, _ = self._two_commits(7)

        _, diff = svc.preview_revert(self.project, first, "file")
        page = svc.paginate_diff(diff, query="Clase3")

        self.assertEqual(page["removed_matched"], 1)
        self.assertIn("Clase3", page["removed"][0]["subject"])
        # Buscar no cambia cuantos axiomas se van a mover.
        self.assertEqual(page["removed_total"], 7)

    def test_the_search_ignores_capitalisation_and_looks_at_the_iri(self):
        first, _ = self._two_commits(3)

        _, diff = svc.preview_revert(self.project, first, "file")

        self.assertEqual(svc.paginate_diff(diff, query="clase1")["removed_matched"], 1)
        self.assertEqual(svc.paginate_diff(diff, query="e.org")["removed_matched"], 3)
        self.assertEqual(svc.paginate_diff(diff, query="noexiste")["removed_matched"], 0)

    def test_a_chain_inside_one_commit_is_composed_in_order(self):
        """`a → b` y `b → c` en el mismo guardado no se aplican como un lote.

        Juntos, el axioma que hablaba de `a` terminaría hablando de `b`.
        """
        first = self._save("<rdf>uno</rdf>", "Primero", [])
        self._save("<rdf>dos</rdf>", "Segundo", [
            self._subclass_change(ProjectCommitChange.ChangeType.ADDED, self.PIZZA, self.FOOD),
        ])
        self._save("<rdf>tres</rdf>", "Tercero", [
            self._rename_change(self.PIZZA, self.PIZZETTA),
            self._rename_change(self.PIZZETTA, "http://e.org#Fugazza"),
        ])

        diff = self._preview(first)

        (row,) = diff['removed']
        self.assertEqual(
            row['canonical'], 'SubClassOf(<http://e.org#Fugazza> <http://e.org#Comida>)')
        self.assertEqual(
            diff['renames'], [{'old_iri': 'http://e.org#Fugazza', 'new_iri': self.PIZZA}])

    def test_an_iri_with_a_space_is_renamed_too(self):
        """Una IRI con espacios no es válida, pero la OWL API la acepta y hay archivos que la traen."""
        first = self._save("<rdf>uno</rdf>", "Primero", [])
        self._save("<rdf>dos</rdf>", "Segundo", [
            self._subclass_change(
                ProjectCommitChange.ChangeType.ADDED, "http://e.org#Pizza linda", self.FOOD),
        ])
        self._save("<rdf>tres</rdf>", "Tercero", [
            self._rename_change("http://e.org#Pizza linda", "http://e.org#Pizza fea"),
        ])

        diff = self._preview(first)

        (row,) = diff['removed']
        self.assertEqual(
            row['canonical'], 'SubClassOf(<http://e.org#Pizza fea> <http://e.org#Comida>)')

    def test_undoing_a_large_namespace_change_is_composed_in_one_pass(self):
        """Deshacer un cambio de espacio de nombres de miles de entidades.

        De a un renombre por vez, cada uno reescribía todo lo acumulado y
        buscaba su cadena recorriendo las anteriores.
        """
        import time

        count = 3000
        first = self._save("<rdf>uno</rdf>", "Primero", [])
        self._save("<rdf>dos</rdf>", "Segundo", [
            self._class_change(ProjectCommitChange.ChangeType.ADDED, f"http://e.org/a#C{n}")
            for n in range(count)
        ])
        self._save("<rdf>tres</rdf>", "Tercero", [
            self._rename_change(f"http://e.org/a#C{n}", f"http://e.org/b#C{n}")
            for n in range(count)
        ])

        start = time.perf_counter()
        diff = self._preview(first)
        seconds = time.perf_counter() - start

        self.assertEqual(diff['removed_total'], count)
        self.assertEqual(
            {row['canonical'] for row in diff['removed']},
            {f'Declaration(Class(<http://e.org/b#C{n}>))' for n in range(count)},
        )
        self.assertEqual(len(diff['renames']), count)
        self.assertLess(seconds, 10)

    def test_the_renames_are_paginated_and_summarised_by_namespace(self):
        """Una mudanza de espacio va en una línea; los demás, paginados y filtrables."""
        move = [
            {'old_iri': f'http://e.org/b#C{n}', 'new_iri': f'http://e.org/a#C{n}'}
            for n in range(120)
        ]
        loose = [
            {'old_iri': 'http://e.org/a#Pizzeta', 'new_iri': 'http://e.org/a#Pizza'},
            {'old_iri': 'http://e.org/a#Postre2', 'new_iri': 'http://e.org/a#Postre'},
        ]
        diff = {'added_total': 0, 'removed_total': 0, 'added': [], 'removed': [],
                'renames': move + loose, 'header': []}

        page = svc.paginate_diff(diff, limit=1)

        self.assertEqual(page['renames_total'], 122)
        self.assertEqual(page['rename_groups'], [{
            'old_namespace': 'http://e.org/b#', 'new_namespace': 'http://e.org/a#',
            'count': 120,
        }])
        # Lo agrupado no se repite suelto.
        self.assertEqual(page['renames_matched'], 2)
        self.assertEqual(page['renames'], loose[:1])
        self.assertEqual(svc.paginate_diff(diff, limit=1, offset=1)['renames'], loose[1:])

        filtered = svc.paginate_diff(diff, query='postre')
        self.assertEqual(filtered['renames'], loose[1:])
        # Buscar no cambia cuántas entidades se renombran.
        self.assertEqual(filtered['renames_total'], 122)

    def test_the_next_page_does_not_compute_the_diff_again(self):
        """El diff se calcula una vez y las páginas salen de la caché."""
        first, _ = self._two_commits(7)
        request = RequestFactory().get(
            "/commits/x/revert/preview/", {"offset": "0", "limit": "3"})
        request.user = self.owner
        next_request = RequestFactory().get(
            "/commits/x/revert/preview/", {"offset": "3", "limit": "3"})
        next_request.user = self.owner
        caches = {
            'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'},
            'diffs': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
                      'LOCATION': 'revert-diff-test'},
        }

        with override_settings(CACHES=caches), \
                patch("versioning.utils.preview_revert", wraps=svc.preview_revert) as compute:
            first_response = json.loads(views.preview_revert(request, first.id).content)
            second_response = json.loads(views.preview_revert(next_request, first.id).content)

        self.assertEqual(compute.call_count, 1)
        self.assertEqual(len(first_response['diff']['removed']), 3)
        self.assertEqual(second_response['diff']['offset'], 3)
        self.assertNotEqual(first_response['diff']['removed'], second_response['diff']['removed'])

    def test_a_broken_cache_does_not_stop_the_preview(self):
        """La caché es un atajo: si falla, el diff se calcula igual."""
        first, _ = self._two_commits(2)

        with patch("django.core.cache.backends.dummy.DummyCache.get",
                   side_effect=OSError("disco lleno")), \
                patch("django.core.cache.backends.dummy.DummyCache.set",
                      side_effect=OSError("disco lleno")):
            _, diff = svc.cached_revert_diff(self.project, first)

        self.assertEqual(diff['removed_total'], 2)

    def test_a_new_save_invalidates_the_cached_diff(self):
        """Con otro HEAD el diff es otro: no se sirve el de antes."""
        first, _ = self._two_commits(2)
        caches = {
            'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'},
            'diffs': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
                      'LOCATION': 'revert-diff-test-head'},
        }

        with override_settings(CACHES=caches):
            _, before = svc.cached_revert_diff(self.project, first)
            self._save("<rdf>tres</rdf>", "Tercero", [
                self._class_change(ProjectCommitChange.ChangeType.ADDED, "http://e.org#Otra"),
            ])
            _, after = svc.cached_revert_diff(self.project, first)

        self.assertEqual(before['removed_total'], 2)
        self.assertEqual(after['removed_total'], 3)

    def _two_commits(self, count):
        """Un commit al que volver, y otro que agrega `count` clases."""
        first = self._save("<rdf>uno</rdf>", "Primero",
                           [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                               "http://e.org#Pizza")])
        second = self._save(
            "<rdf>dos</rdf>", "Segundo",
            [self._class_change(ProjectCommitChange.ChangeType.ADDED,
                                f"http://e.org#Clase{n}") for n in range(count)],
        )
        return first, second
