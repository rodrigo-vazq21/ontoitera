import importlib
import json
import threading
from unittest import mock

from django.apps import apps
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.db import connection
from django.test import Client, RequestFactory, TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext

from audit.models import AuditLog, ProjectHistory
from audit.utils import record_project_history
from notifications.models import Notification

from . import utils as svc
from . import views
from accounts.models import PreferenceGraphView, PreferenceProjectDisplay, UserPreference

from .models import (
    CompetencyQuestion, GraphView, Project, ProjectInvitation, ProjectMember,
    ProjectOntologyFile, Role,
)


class ProjectServiceTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="carla", password="x")

    def test_create_project(self):
        project = svc.create_project(name="Ontologia Medica", owner=self.owner)
        self.assertEqual(Project.objects.count(), 1)
        self.assertEqual(project.owner, self.owner)
        self.assertEqual(project.name, "Ontologia Medica")

    def test_create_project_starts_with_open_version_zero(self):
        project = svc.create_project(name="Ontologia Medica", owner=self.owner)

        versions = list(project.versions.all())
        self.assertEqual(len(versions), 1)
        self.assertEqual(versions[0].version_description, "Versión inicial")
        self.assertTrue(versions[0].is_editable)
        self.assertFalse(versions[0].is_finished)

    def test_create_project_assigns_admin_role_to_owner(self):
        project = svc.create_project(name="Proyecto con permisos", owner=self.owner)
        member = ProjectMember.objects.get(project=project, user=self.owner)
        role_codes = set(member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"administrator"})

    def test_default_roles_have_expected_permissions(self):
        admin_role = Role.objects.get(code="administrator")
        ontology_role = Role.objects.get(code="ontology_expert")
        self.assertTrue(admin_role.permissions.filter(code="MANAGE_PROJECT").exists())
        self.assertTrue(admin_role.permissions.filter(code="MANAGE_PARTICIPANTS").exists())
        self.assertTrue(ontology_role.permissions.filter(code="MANAGE_ONTOLOGY").exists())

    def test_reverting_the_ontology_is_for_admins_and_ontology_engineers(self):
        """Restaurar un estado pisa el trabajo de todos: no lo hace cualquiera.

        Es un permiso propio y no `MANAGE_ONTOLOGY` porque el administrador tiene
        que poder deshacer sin ser quien edita.
        """
        for code in ("administrator", "ontology_expert"):
            self.assertTrue(
                Role.objects.get(code=code)
                .permissions.filter(code="REVERT_ONTOLOGY")
                .exists(),
                f"{code} deberia poder restaurar",
            )

        for code in ("data_science",):
            self.assertFalse(
                Role.objects.get(code=code)
                .permissions.filter(code="REVERT_ONTOLOGY")
                .exists(),
                f"{code} no deberia poder restaurar",
            )

    def test_the_domain_expert_role_no_longer_exists(self):
        self.assertFalse(Role.objects.filter(code="domain_expert").exists())

    def test_the_migration_removes_the_domain_expert_role(self):
        migration = importlib.import_module(
            "projects.migrations.0009_remove_domain_expert_role"
        )
        owner = User.objects.create_user(username="mig-carla", password="x")
        dev = User.objects.create_user(username="mig-beto", password="x")
        invited = User.objects.create_user(username="mig-dora", password="x")
        replied = User.objects.create_user(username="mig-eva", password="x")
        project = svc.create_project(name="P1", owner=owner)
        Role.objects.create(code="domain_expert", name="Especialista del Dominio")
        member = svc.add_member(project, dev, role_codes=["domain_expert", "data_science"])
        pending = ProjectInvitation.objects.create(
            project=project, user=invited, invited_by=owner,
            role_codes=["domain_expert", "ontology_expert"],
        )
        answered = ProjectInvitation.objects.create(
            project=project, user=replied, invited_by=owner,
            role_codes=["domain_expert"], status=ProjectInvitation.Status.DECLINED,
        )

        with connection.schema_editor() as schema_editor:
            migration.remove_domain_expert(apps, schema_editor)

        self.assertFalse(Role.objects.filter(code="domain_expert").exists())
        self.assertEqual(list(member.roles.values_list("code", flat=True)), ["data_science"])
        pending.refresh_from_db()
        self.assertEqual(pending.role_codes, ["ontology_expert"])
        answered.refresh_from_db()
        self.assertEqual(answered.role_codes, ["domain_expert"])

    def test_default_roles_are_seeded_with_a_description(self):
        # La descripción es dato del backend: el frontend la muestra tal cual.
        for role in Role.objects.all():
            self.assertTrue(role.description.strip(), f"Rol sin descripción: {role.code}")

    def test_sync_keeps_custom_roles_but_refreshes_default_ones(self):
        from .roles_and_permissions import ROLES

        # Un rol creado por un admin (code fuera de ROLES) no debe borrarse.
        Role.objects.create(code="revisor", name="Revisor", description="Rol propio")
        # Un rol "de fábrica" editado a mano se vuelve a sincronizar desde el código.
        admin_role = Role.objects.get(code="administrator")
        admin_role.name = "Otro nombre"
        admin_role.description = "editada"
        admin_role.save()

        svc.sync_roles_and_permissions()

        # El rol propio sobrevive.
        self.assertTrue(Role.objects.filter(code="revisor").exists())
        # El rol por defecto vuelve a los valores del código.
        expected = {code: (name, desc) for code, name, desc in ROLES}
        admin_role.refresh_from_db()
        self.assertEqual(admin_role.name, expected["administrator"][0])
        self.assertEqual(admin_role.description, expected["administrator"][1])

    def test_role_payload_includes_description(self):
        self.client.force_login(self.owner)
        response = self.client.get("/api/projects/roles/")
        self.assertEqual(response.status_code, 200)
        roles = {r["code"]: r for r in json.loads(response.content)["roles"]}
        self.assertIn("description", roles["administrator"])
        self.assertTrue(roles["administrator"]["description"].strip())

    def test_get_project(self):
        created = svc.create_project(name="P1", owner=self.owner)
        fetched = svc.get_project(created.id)
        self.assertEqual(created.id, fetched.id)

    def test_project_payload_includes_member_profile_image(self):
        project = svc.create_project(name="P1", owner=self.owner)
        UserPreference.objects.create(
            user=self.owner,
            profile_image_data=b"webp-content",
            profile_image_content_type="image/webp",
        )
        self.client.force_login(self.owner)

        response = self.client.get(f"/api/projects/{project.id}/")
        member = json.loads(response.content)["members"][0]

        self.assertEqual(response.status_code, 200)
        self.assertIn(f"user_id={self.owner.id}", member["profile_image_url"])

    def test_get_project_not_found_raises(self):
        with self.assertRaises(Project.DoesNotExist):
            svc.get_project(999)

    def test_list_projects_filtered_by_owner(self):
        other = User.objects.create_user(username="beto", password="x")
        svc.create_project(name="De carla", owner=self.owner)
        svc.create_project(name="De beto", owner=other)

        self.assertEqual(svc.list_projects().count(), 2)
        self.assertEqual(svc.list_projects(owner=self.owner).count(), 1)
        self.assertEqual(svc.list_projects(owner=self.owner).first().name, "De carla")

    def test_update_project(self):
        project = svc.create_project(name="P1", owner=self.owner, description="v1")
        updated = svc.update_project(project.id, description="v2")
        self.assertEqual(updated.description, "v2")
        # Confirmamos que quedó persistido, no solo en memoria.
        self.assertEqual(svc.get_project(project.id).description, "v2")

    def test_delete_project(self):
        project = svc.create_project(name="P1", owner=self.owner)
        svc.delete_project(project.id)
        self.assertEqual(Project.objects.count(), 0)


class ProjectMemberServiceTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="carla", password="x")
        self.dev = User.objects.create_user(username="beto", password="x")
        self.project = svc.create_project(name="P1", owner=self.owner)

    def test_add_member_with_multiple_roles(self):
        member = svc.add_member(
            self.project, self.dev, role_codes=["ontology_expert", "data_science"]
        )
        # El owner ya tiene su propia membership (creada por create_project),
        # así que solo verificamos la del dev que acabamos de agregar.
        self.assertTrue(ProjectMember.objects.filter(project=self.project, user=self.dev).exists())
        role_codes = set(member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"ontology_expert", "data_science"})

    def test_add_member_without_roles(self):
        member = svc.add_member(self.project, self.dev)
        self.assertEqual(member.roles.count(), 0)

    def test_set_member_roles_replaces_existing(self):
        member = svc.add_member(self.project, self.dev, role_codes=["data_science"])
        svc.set_member_roles(member.id, ["administrator"])
        role_codes = set(member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"administrator"})

    def test_set_member_roles_cannot_remove_admin_from_owner(self):
        owner_member = ProjectMember.objects.get(project=self.project, user=self.owner)
        with self.assertRaises(ValidationError):
            svc.set_member_roles(owner_member.id, ["data_science"])
        # Los roles del owner quedan intactos.
        role_codes = set(owner_member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"administrator"})

    def test_set_member_roles_owner_can_gain_roles_keeping_admin(self):
        owner_member = ProjectMember.objects.get(project=self.project, user=self.owner)
        svc.set_member_roles(owner_member.id, ["administrator", "data_science"])
        role_codes = set(owner_member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"administrator", "data_science"})

    def test_ensure_owner_is_admin_member_creates_missing_membership(self):
        # Proyecto creado sin pasar por svc.create_project (como hace el admin de Django).
        project = Project.objects.create(name="Sin membresia", owner=self.owner)
        svc.ensure_owner_is_admin_member(project)
        member = ProjectMember.objects.get(project=project, user=self.owner)
        self.assertEqual(set(member.roles.values_list("code", flat=True)), {"administrator"})

    def test_admin_creation_assigns_owner_as_admin_member(self):
        from django.contrib.admin.sites import AdminSite

        from .admin import ProjectAdmin

        project = Project(name="Desde admin", owner=self.owner)
        project_admin = ProjectAdmin(Project, AdminSite())
        project_admin.save_model(request=None, obj=project, form=None, change=False)

        member = ProjectMember.objects.get(project=project, user=self.owner)
        self.assertEqual(set(member.roles.values_list("code", flat=True)), {"administrator"})

    def test_update_member_versions_approver(self):
        member = svc.add_member(self.project, self.dev)
        updated = svc.update_member(member.id, versions_approver=True)
        self.assertTrue(updated.versions_approver)

    def test_list_members(self):
        svc.add_member(self.project, self.dev)
        # El owner ya cuenta como miembro (lo agrega create_project),
        # más el dev que acabamos de sumar.
        self.assertEqual(svc.list_members(self.project).count(), 2)

    def test_remove_member(self):
        member = svc.add_member(self.project, self.dev)
        svc.remove_member(member.id)
        # Queda el owner (creado automáticamente por create_project);
        # solo el dev fue removido.
        self.assertFalse(ProjectMember.objects.filter(project=self.project, user=self.dev).exists())
        self.assertTrue(ProjectMember.objects.filter(project=self.project, user=self.owner).exists())

    def test_duplicate_member_not_allowed(self):
        # unique_together = ("project", "user") en ProjectMember
        svc.add_member(self.project, self.dev)
        with self.assertRaises(ValidationError):
            svc.add_member(self.project, self.dev)


class ProjectViewTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.project = svc.create_project(name="Proyecto Vista", owner=self.owner)

    def test_create_project_view_returns_201(self):
        request = self.factory.post(
            "/projects/",
            data=json.dumps({"name": "Nuevo proyecto", "description": "desc"}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.create_project(request)

        self.assertEqual(response.status_code, 201)
        payload = json.loads(response.content)
        self.assertEqual(payload["name"], "Nuevo proyecto")
        project = Project.objects.get(name="Nuevo proyecto")
        self.assertEqual(project.versions.count(), 1)
        self.assertEqual(project.versions.get().version_description, "Versión inicial")

    def test_list_projects_owner_view_returns_owner_projects(self):
        request = self.factory.get("/projects/owner")
        request.user = self.owner

        response = views.list_projects_owner(request)

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(payload["projects"][0]["name"], "Proyecto Vista")

    def test_get_project_view_requires_membership(self):
        request = self.factory.get(f"/projects/{self.project.id}/")
        request.user = self.other

        response = views.get_project(request, self.project.id)

        self.assertEqual(response.status_code, 403)
        payload = json.loads(response.content)
        self.assertEqual(payload["error"], "No tenes permiso sobre este proyecto")

    def test_list_members_view_requires_membership(self):
        """Los participantes traen nombre y foto: desde afuera no se ven."""
        request = self.factory.get(f"/projects/{self.project.id}/members/")
        request.user = self.other

        response = views.list_members(request, self.project.id)

        self.assertEqual(response.status_code, 403)

    def test_get_project_does_not_query_once_per_member(self):
        """Los roles salen de lo ya precargado, no de una consulta por miembro."""
        for index in range(5):
            user = User.objects.create_user(username=f"m{index}", password="x")
            svc.add_member(self.project, user, role_codes=["data_science"])
        request = self.factory.get(f"/projects/{self.project.id}/")
        request.user = self.owner

        # Proyecto (con su dueño), los prefetch de miembros, usuarios,
        # preferencias y roles, y el chequeo de membresía: fijo, sin importar
        # cuántos miembros haya.
        with self.assertNumQueries(6):
            response = views.get_project(request, self.project.id)

        self.assertEqual(response.status_code, 200)

    def test_update_project_view_requires_manage_project_permission(self):
        request = self.factory.patch(
            f"/projects/{self.project.id}/",
            data=json.dumps({"description": "actualizado"}),
            content_type="application/json",
        )
        request.user = self.other

        response = views.update_project(request, self.project.id)

        self.assertEqual(response.status_code, 403)
        payload = json.loads(response.content)
        self.assertEqual(payload["error"], "No tenes permiso sobre este proyecto")

    def test_set_member_roles_view_rejects_removing_admin_from_owner(self):
        owner_member = ProjectMember.objects.get(project=self.project, user=self.owner)
        request = self.factory.patch(
            f"/members/{owner_member.id}/roles/",
            data=json.dumps({"role_codes": ["data_science"]}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_roles(request, owner_member.id)

        self.assertEqual(response.status_code, 400)
        role_codes = set(owner_member.roles.values_list("code", flat=True))
        self.assertEqual(role_codes, {"administrator"})

    def test_add_member_view_requires_manage_participants_permission(self):
        request = self.factory.post(
            f"/projects/{self.project.id}/members",
            data=json.dumps({"user_id": self.other.id}),
            content_type="application/json",
        )
        request.user = self.other

        response = views.add_member(request, self.project.id)

        self.assertEqual(response.status_code, 403)
        payload = json.loads(response.content)
        self.assertEqual(payload["error"], "No tenes permiso sobre este proyecto")

    def test_add_member_view_rejects_a_superuser(self):
        root = User.objects.create_superuser(username="root", password="x")
        request = self.factory.post(
            f"/projects/{self.project.id}/members",
            data=json.dumps({"user_id": root.id}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.add_member(request, self.project.id)

        self.assertEqual(response.status_code, 400)
        self.assertFalse(ProjectMember.objects.filter(project=self.project, user=root).exists())

    def test_set_member_versions_approver_view_updates_flag(self):
        member = svc.add_member(self.project, self.other, versions_approver=False)
        request = self.factory.patch(
            f"/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": True}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_versions_approver(request, member.id)

        self.assertEqual(response.status_code, 200)
        self.assertTrue(json.loads(response.content)["versions_approver"])
        member.refresh_from_db()
        self.assertTrue(member.versions_approver)

    def test_set_member_versions_approver_view_requires_manage_participants(self):
        # El propio miembro, sin permiso de gestion, no puede cambiar su flag.
        member = svc.add_member(self.project, self.other)
        request = self.factory.patch(
            f"/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": True}),
            content_type="application/json",
        )
        request.user = self.other

        response = views.set_member_versions_approver(request, member.id)

        self.assertEqual(response.status_code, 403)
        member.refresh_from_db()
        self.assertFalse(member.versions_approver)

    def test_set_member_versions_approver_view_rejects_non_boolean(self):
        member = svc.add_member(self.project, self.other)
        request = self.factory.patch(
            f"/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": "si"}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_versions_approver(request, member.id)

        self.assertEqual(response.status_code, 400)


class DeleteProjectViewTests(TestCase):
    """Un proyecto solo lo elimina su dueño, y solo si no quedan participantes."""

    def setUp(self):
        self.client = Client()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.dev = User.objects.create_user(username="beto", password="x")
        self.project = svc.create_project(name="Proyecto Baja", owner=self.owner)

    def _delete(self, user):
        self.client.force_login(user)
        return self.client.delete(f"/api/projects/{self.project.id}/delete/")

    def test_owner_can_delete_empty_project(self):
        response = self._delete(self.owner)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Project.objects.filter(pk=self.project.id).exists())

    def test_non_owner_cannot_delete(self):
        # Aun con permiso MANAGE_PROJECT (rol administrator), si no es el dueño
        # no puede eliminar el proyecto.
        svc.add_member(self.project, self.dev, role_codes=["administrator"])

        response = self._delete(self.dev)
        self.assertEqual(response.status_code, 403)
        self.assertTrue(Project.objects.filter(pk=self.project.id).exists())

    def test_cannot_delete_with_participants(self):
        svc.add_member(self.project, self.dev, role_codes=["data_science"])

        response = self._delete(self.owner)
        self.assertEqual(response.status_code, 400)
        self.assertTrue(Project.objects.filter(pk=self.project.id).exists())

    def test_can_delete_after_removing_participants(self):
        member = svc.add_member(self.project, self.dev)
        # Bloqueado mientras el dev sigue siendo miembro.
        self.assertEqual(self._delete(self.owner).status_code, 400)

        svc.remove_member(member.id)
        # Ya sin participantes, el dueño puede eliminarlo.
        self.assertEqual(self._delete(self.owner).status_code, 200)
        self.assertFalse(Project.objects.filter(pk=self.project.id).exists())


class CreateProjectWithMembersTests(TestCase):
    """Alta desde la pantalla dedicada: proyecto y participantes en un solo POST."""

    def setUp(self):
        self.client = Client()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.dev = User.objects.create_user(username="beto", password="x")
        self.analyst = User.objects.create_user(username="ana", password="x")
        self.client.force_login(self.owner)

    def _create(self, payload):
        return self.client.post(
            "/api/projects/create/",
            data=json.dumps(payload),
            content_type="application/json",
        )

    def test_creates_project_with_members_and_roles(self):
        response = self._create({
            "name": "Ontologia Liceos",
            "description": "desc",
            "members": [
                {"user_id": self.dev.id, "role_codes": ["ontology_expert"], "versions_approver": True},
                {"user_id": self.analyst.id, "role_codes": [], "versions_approver": False},
            ],
        })

        self.assertEqual(response.status_code, 201)
        payload = json.loads(response.content)

        by_username = {m["username"]: m for m in payload["members"]}
        # El owner entra siempre como administrador, ademas de los dos sumados.
        self.assertEqual(set(by_username), {"carla", "beto", "ana"})
        self.assertEqual(by_username["carla"]["roles"], ["administrator"])
        self.assertEqual(by_username["beto"]["roles"], ["ontology_expert"])
        self.assertTrue(by_username["beto"]["versions_approver"])
        self.assertEqual(by_username["ana"]["roles"], [])

    def test_members_are_notified(self):
        self._create({
            "name": "P1",
            "members": [{"user_id": self.dev.id, "role_codes": [], "versions_approver": False}],
        })

        notification = Notification.objects.get(recipient=self.dev)
        self.assertEqual(notification.notification_type, Notification.Type.ADDED_TO_PROJECT)
        self.assertEqual(notification.actor, self.owner)
        # El creador no se auto-notifica.
        self.assertFalse(Notification.objects.filter(recipient=self.owner).exists())

    def test_invalid_role_aborts_the_whole_creation(self):
        response = self._create({
            "name": "No deberia existir",
            "members": [{"user_id": self.dev.id, "role_codes": ["rol_inventado"]}],
        })

        self.assertEqual(response.status_code, 400)
        # Nada a medio crear: ni el proyecto ni la membresia.
        self.assertFalse(Project.objects.filter(name="No deberia existir").exists())
        self.assertFalse(ProjectMember.objects.filter(user=self.dev).exists())

    def test_unknown_user_aborts_the_whole_creation(self):
        response = self._create({
            "name": "No deberia existir",
            "members": [{"user_id": 99999, "role_codes": []}],
        })

        self.assertEqual(response.status_code, 404)
        self.assertFalse(Project.objects.filter(name="No deberia existir").exists())

    def test_a_superuser_in_the_list_aborts_the_whole_creation(self):
        root = User.objects.create_superuser(username="root", password="x")

        response = self._create({
            "name": "No deberia existir",
            "members": [
                {"user_id": self.dev.id, "role_codes": []},
                {"user_id": root.id, "role_codes": []},
            ],
        })

        self.assertEqual(response.status_code, 400)
        self.assertFalse(Project.objects.filter(name="No deberia existir").exists())
        self.assertFalse(ProjectMember.objects.filter(user=self.dev).exists())

    def test_duplicated_participant_is_rejected(self):
        response = self._create({
            "name": "No deberia existir",
            "members": [
                {"user_id": self.dev.id, "role_codes": []},
                {"user_id": self.dev.id, "role_codes": ["data_science"]},
            ],
        })

        self.assertEqual(response.status_code, 400)
        self.assertFalse(Project.objects.filter(name="No deberia existir").exists())

    def test_owner_in_the_list_chooses_their_own_roles(self):
        # Quien crea elige sus roles en la misma pantalla: se le suman al de
        # administrador, sin agregarlo dos veces (unique_together).
        response = self._create({
            "name": "Con el owner en la lista",
            "members": [{
                "user_id": self.owner.id,
                "role_codes": ["ontology_expert"],
                "versions_approver": True,
            }],
        })

        self.assertEqual(response.status_code, 201)
        payload = json.loads(response.content)
        self.assertEqual([m["username"] for m in payload["members"]], ["carla"])
        self.assertEqual(set(payload["members"][0]["roles"]), {"administrator", "ontology_expert"})
        self.assertTrue(payload["members"][0]["versions_approver"])
        # Elegir sus roles no es que lo sumen: no se notifica a sí mismo.
        self.assertFalse(Notification.objects.filter(recipient=self.owner).exists())

    def test_owner_keeps_admin_even_if_the_list_leaves_it_out(self):
        response = self._create({
            "name": "Sin administrador en la lista",
            "members": [{"user_id": self.owner.id, "role_codes": ["data_science"]}],
        })

        self.assertEqual(response.status_code, 201)
        payload = json.loads(response.content)
        self.assertEqual(set(payload["members"][0]["roles"]), {"administrator", "data_science"})
        self.assertFalse(payload["members"][0]["versions_approver"])

    def test_owner_with_an_invalid_role_aborts_the_creation(self):
        response = self._create({
            "name": "No deberia existir",
            "members": [{"user_id": self.owner.id, "role_codes": ["rol_inventado"]}],
        })

        self.assertEqual(response.status_code, 400)
        self.assertFalse(Project.objects.filter(name="No deberia existir").exists())

    def test_creating_without_members_still_works(self):
        response = self._create({"name": "Proyecto solo", "description": ""})

        self.assertEqual(response.status_code, 201)
        payload = json.loads(response.content)
        self.assertEqual([m["username"] for m in payload["members"]], ["carla"])


class ProjectFrontendFlowTests(TestCase):
    """Recorre las mismas URLs que consume el frontend, en el mismo orden:
    crear proyecto -> listar -> agregar miembro -> cambiar roles -> quitar.

    Sirve de contrato: si cambia una ruta o la forma de un payload, el
    frontend se rompe y este test lo detecta antes."""

    def setUp(self):
        self.client = Client()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.dev = User.objects.create_user(username="beto", password="x")
        self.client.force_login(self.owner)

    def _post(self, url, payload):
        return self.client.post(url, data=json.dumps(payload), content_type="application/json")

    def test_full_project_flow(self):
        # 1) Crear proyecto
        response = self._post("/api/projects/create/", {"name": "Ontologia Liceos", "description": "desc"})
        self.assertEqual(response.status_code, 201)
        project = json.loads(response.content)
        project_id = project["id"]
        # El owner ya viene como miembro administrador en el payload de creacion.
        self.assertEqual([m["username"] for m in project["members"]], ["carla"])
        self.assertEqual(project["members"][0]["roles"], ["administrator"])

        # 2) Listar los proyectos donde participo (lo que carga el dashboard)
        response = self.client.get("/api/projects/member-of/")
        self.assertEqual(response.status_code, 200)
        projects = json.loads(response.content)["projects"]
        self.assertEqual(len(projects), 1)
        self.assertEqual(projects[0]["name"], "Ontologia Liceos")
        # Los miembros viajan en el listado para dibujar el stack de la tarjeta.
        self.assertIn("members", projects[0])

        # 3) Roles disponibles, con sus permisos (el frontend deriva de aca que puede hacer)
        response = self.client.get("/api/projects/roles/")
        self.assertEqual(response.status_code, 200)
        roles = {r["code"]: r["permissions"] for r in json.loads(response.content)["roles"]}
        self.assertIn("MANAGE_PARTICIPANTS", roles["administrator"])

        # 4) Agregar un miembro con rol
        response = self._post(
            f"/api/projects/{project_id}/members/add/",
            {"user_id": self.dev.id, "role_codes": ["data_science"], "versions_approver": True},
        )
        self.assertEqual(response.status_code, 201)
        member = json.loads(response.content)
        self.assertEqual(member["roles"], ["data_science"])
        self.assertTrue(member["versions_approver"])

        # 5) Cambiar sus roles
        response = self.client.patch(
            f"/api/projects/members/{member['id']}/roles/",
            data=json.dumps({"role_codes": ["ontology_expert"]}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["roles"], ["ontology_expert"])

        # 6) Cambiar si puede aprobar versiones (lo dejo en False)
        response = self.client.patch(
            f"/api/projects/members/{member['id']}/versions-approver/",
            data=json.dumps({"versions_approver": False}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(json.loads(response.content)["versions_approver"])

        # 7) Editar el proyecto
        response = self.client.patch(
            f"/api/projects/{project_id}/update/",
            data=json.dumps({"name": "Ontologia Liceos v2"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["name"], "Ontologia Liceos v2")

        # 8) Quitar al miembro
        response = self.client.delete(f"/api/projects/members/{member['id']}/remove/")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(ProjectMember.objects.filter(user=self.dev).exists())

        # 9) Eliminar el proyecto
        response = self.client.delete(f"/api/projects/{project_id}/delete/")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Project.objects.filter(pk=project_id).exists())


class ProjectNotificationTests(TestCase):
    """Las vistas de miembros disparan notificaciones a los afectados."""

    def setUp(self):
        self.factory = RequestFactory()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.dev = User.objects.create_user(username="beto", password="x")
        self.project = svc.create_project(name="Proyecto Notif", owner=self.owner)

    def test_add_member_view_notifies_added_user(self):
        request = self.factory.post(
            f"/projects/{self.project.id}/members",
            data=json.dumps({"user_id": self.dev.id, "role_codes": ["data_science"]}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.add_member(request, self.project.id)
        self.assertEqual(response.status_code, 201)

        notif = Notification.objects.get(recipient=self.dev)
        self.assertEqual(notif.notification_type, Notification.Type.ADDED_TO_PROJECT)
        self.assertEqual(notif.actor, self.owner)
        self.assertEqual(notif.entity_type, "PROJECT")
        self.assertEqual(notif.entity_id, str(self.project.id))

    def test_remove_member_keeps_who_was_removed_in_the_history(self):
        self.dev.first_name = "Beto"
        self.dev.email = "beto@example.com"
        self.dev.save()
        member = svc.add_member(self.project, self.dev)
        request = self.factory.delete(f"/members/{member.id}/")
        request.user = self.owner

        views.remove_member(request, member.id)

        entry = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.MEMBER_REMOVED)
        self.assertEqual(entry.metadata["removed_user"], "Beto - beto@example.com")
        self.assertEqual(entry.metadata["removed_user_id"], self.dev.id)

    def test_remove_member_view_notifies_removed_user(self):
        member = svc.add_member(self.project, self.dev)
        request = self.factory.delete(f"/members/{member.id}/")
        request.user = self.owner

        response = views.remove_member(request, member.id)
        self.assertEqual(response.status_code, 200)

        notif = Notification.objects.get(recipient=self.dev)
        self.assertEqual(notif.notification_type, Notification.Type.DELETED_FROM_PROJECT)
        self.assertEqual(notif.actor, self.owner)

    def test_set_member_roles_view_notifies_member_with_roles_metadata(self):
        member = svc.add_member(self.project, self.dev, role_codes=["ontology_expert"])
        request = self.factory.patch(
            f"/members/{member.id}/roles/",
            data=json.dumps({"role_codes": ["data_science"]}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_roles(request, member.id)
        self.assertEqual(response.status_code, 200)

        notif = Notification.objects.get(recipient=self.dev)
        self.assertEqual(notif.notification_type, Notification.Type.ROLES_PROJECT_CHANGE)
        self.assertEqual(notif.metadata, {"roles": ["data_science"]})

    def test_self_action_does_not_notify(self):
        # El owner modifica sus propios roles: actor == destinatario -> sin notificación.
        owner_member = ProjectMember.objects.get(project=self.project, user=self.owner)
        request = self.factory.patch(
            f"/members/{owner_member.id}/roles/",
            data=json.dumps({"role_codes": ["administrator", "data_science"]}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_roles(request, owner_member.id)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Notification.objects.filter(recipient=self.owner).exists())

    def test_set_member_versions_approver_view_notifies_member(self):
        member = svc.add_member(self.project, self.dev, versions_approver=False)
        request = self.factory.patch(
            f"/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": True}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_versions_approver(request, member.id)
        self.assertEqual(response.status_code, 200)

        notif = Notification.objects.get(recipient=self.dev)
        self.assertEqual(notif.notification_type, Notification.Type.VERSIONS_APPROVER_CHANGE)
        self.assertEqual(notif.actor, self.owner)
        self.assertEqual(notif.metadata, {"versions_approver": True})

    def test_set_member_versions_approver_view_does_not_notify_when_unchanged(self):
        # Reenviar el mismo valor no debe generar notificación.
        member = svc.add_member(self.project, self.dev, versions_approver=True)
        request = self.factory.patch(
            f"/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": True}),
            content_type="application/json",
        )
        request.user = self.owner

        response = views.set_member_versions_approver(request, member.id)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(
            Notification.objects.filter(
                recipient=self.dev,
                notification_type=Notification.Type.VERSIONS_APPROVER_CHANGE,
            ).exists()
        )


class ProjectAuditGapTests(TestCase):
    """Los dos eventos de proyecto que antes no dejaban rastro."""

    def setUp(self):
        svc.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username="owner", password="x")
        self.member = User.objects.create_user(username="ana", password="x")
        self.project = svc.create_project(name="P1", owner=self.owner)
        self.client.force_login(self.owner)

    def test_deleting_a_project_leaves_a_trace_that_survives_it(self):
        """ProjectHistory se cascadea con el proyecto, así que va a AuditLog."""
        project_id = self.project.id

        response = self.client.delete(f"/api/projects/{project_id}/delete/")

        self.assertEqual(response.status_code, 200)
        self.assertFalse(Project.objects.filter(pk=project_id).exists())
        entry = AuditLog.objects.get(action=AuditLog.Action.DELETE)
        self.assertEqual(entry.metadata["project_id"], project_id)
        self.assertEqual(entry.user, self.owner)

    def test_changing_the_versions_approver_is_recorded(self):
        member = svc.add_member(self.project, self.member)

        self.client.patch(
            f"/api/projects/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": True}),
            content_type="application/json",
        )

        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.APPROVER_CHANGED
        )
        self.assertEqual(entry.metadata, {"previous": False, "new": True})
        self.assertEqual(entry.target_id, str(member.id))

    def test_resending_the_same_value_records_nothing(self):
        member = svc.add_member(self.project, self.member)

        self.client.patch(
            f"/api/projects/members/{member.id}/versions-approver/",
            data=json.dumps({"versions_approver": False}),
            content_type="application/json",
        )

        self.assertFalse(
            ProjectHistory.objects.filter(
                event_type=ProjectHistory.EventType.APPROVER_CHANGED
            ).exists()
        )


class DisplayPreferenceTests(TestCase):
    """Con qué nombre ve cada usuario las entidades de un proyecto.

    Lo que importa acá es que sea de quien mira y no del proyecto: dos personas
    trabajando sobre la misma ontología pueden querer verla en idiomas
    distintos, y una no le puede cambiar la vista a la otra.
    """

    def setUp(self):
        self.ana = User.objects.create_user(username="ana", password="x")
        self.beto = User.objects.create_user(username="beto", password="x")
        self.stranger = User.objects.create_user(username="ajena", password="x")

        self.project = svc.create_project(name="Ontologia", owner=self.ana)
        svc.add_member(project=self.project, user=self.beto)

        self.url = f"/api/projects/{self.project.id}/display-preference/"
        self.client = Client()

    def _put(self, body):
        return self.client.put(self.url, data=json.dumps(body), content_type="application/json")

    @staticmethod
    def _by_label(*languages):
        return {
            "mode": "annotation",
            "annotations": [{"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": list(languages)}],
        }

    def test_defaults_to_the_short_name_when_never_chosen(self):
        """Sin fila, el final de la IRI: es lo único que tiene toda entidad."""
        self.client.force_login(self.ana)

        response = self.client.get(self.url).json()

        self.assertEqual(response["mode"], "short")
        # Las de fábrica, para cuando elija nombrar por anotación: las de Protégé.
        self.assertEqual(
            [row["iri"] for row in response["annotations"]],
            [PreferenceProjectDisplay.RDFS_LABEL, PreferenceProjectDisplay.SKOS_PREF_LABEL],
        )

    def test_stores_and_returns_the_chosen_rendering(self):
        self.client.force_login(self.ana)

        self.assertEqual(self._put(self._by_label("pt", "", "en")).status_code, 200)

        self.assertEqual(self.client.get(self.url).json(), self._by_label("pt", "", "en"))

    def test_normalizes_what_protege_users_write(self):
        """`!` es "sin idioma" en Protégé; los repetidos se quedan con el primero.

        Las mayúsculas se guardan como se escribieron —`es-ES`, como en
        Protégé—, pero no distinguen: `es-es` repite a `es-ES`.
        """
        self.client.force_login(self.ana)

        self._put({
            "mode": "annotation",
            "annotations": [
                {"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": ["es-ES", "!", "es-es"]},
                {"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": ["en"]},
            ],
        })

        self.assertEqual(self.client.get(self.url).json(), self._by_label("es-ES", ""))

    def test_the_factory_order_of_languages_is_protege_s(self):
        """Quien nunca eligió arranca con el orden de Protégé en las dos propiedades."""
        self.client.force_login(self.ana)

        response = self.client.get(self.url).json()

        for row in response["annotations"]:
            self.assertEqual(row["languages"], ["es", "es-ES", "", "en"])

    def test_choosing_again_replaces_instead_of_duplicating(self):
        """Es una preferencia, no un historial: hay una fila por usuario y proyecto."""
        self.client.force_login(self.ana)

        self._put(self._by_label("pt"))
        self._put({"mode": "prefixed"})

        self.assertEqual(self.client.get(self.url).json()["mode"], "prefixed")
        self.assertEqual(
            PreferenceProjectDisplay.objects.filter(
                user=self.ana, project=self.project
            ).count(),
            1,
        )

    def test_one_member_does_not_change_what_another_sees(self):
        """El caso que motiva el modelo: quien traduce ve su idioma, el resto no."""
        self.client.force_login(self.ana)
        self._put(self._by_label("pt"))

        self.client.force_login(self.beto)

        self.assertEqual(self.client.get(self.url).json()["mode"], "short")

    def test_rejects_what_cannot_reach_the_gateway(self):
        """Todo esto viaja hasta una consulta sobre la ontología: se valida la forma."""
        self.client.force_login(self.ana)

        rdfs = PreferenceProjectDisplay.RDFS_LABEL
        junk_values = [
            {"mode": "auto"},
            {"mode": ""},
            {"mode": "annotation", "annotations": "rdfs:label"},
            {"mode": "annotation", "annotations": [{"iri": "no es una iri"}]},
            {"mode": "annotation", "annotations": [{"iri": rdfs, "languages": ["es/../etc"]}]},
            {"mode": "annotation", "annotations": [{"iri": rdfs, "languages": ["x" * 33]}]},
            {"mode": "annotation", "annotations": [{"iri": rdfs, "languages": "es"}]},
            {"mode": "annotation", "annotations": [{"iri": rdfs}] * 21},
        ]
        for junk in junk_values:
            with self.subTest(body=junk):
                self.assertEqual(self._put(junk).status_code, 400)

        self.assertEqual(self.client.get(self.url).json()["mode"], "short")

    def test_a_non_member_cannot_read_or_write(self):
        self.client.force_login(self.stranger)

        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.assertEqual(self._put(self._by_label("pt")).status_code, 403)

    def test_requires_a_session(self):
        self.assertEqual(self.client.get(self.url).status_code, 401)

    def test_rendering_for_is_what_the_editor_asks(self):
        """El editor lee la preferencia por acá en cada carga de sección."""
        PreferenceProjectDisplay.objects.create(
            user=self.ana,
            project=self.project,
            render_mode="annotation",
            annotations=self._by_label("pt")["annotations"],
        )

        self.assertEqual(
            PreferenceProjectDisplay.rendering_for(self.ana, self.project.id),
            self._by_label("pt"),
        )
        self.assertEqual(
            PreferenceProjectDisplay.rendering_for(self.beto, self.project.id)["mode"], "short"
        )


class DisplayPreferenceMigrationTests(TestCase):
    """La conversión de las preferencias de antes: nadie ve otra cosa que lo que eligió."""

    class _Row:
        def __init__(self, label_mode):
            self.label_mode = label_mode
            self.render_mode = None
            self.annotations = None

        def save(self, update_fields):
            pass

    def _convert(self, *modes):
        import importlib

        migration = importlib.import_module("accounts.migrations.0004_render_like_protege")
        rows = [self._Row(mode) for mode in modes]

        class _Apps:
            @staticmethod
            def get_model(app, model):
                class _Model:
                    class objects:
                        @staticmethod
                        def all():
                            return rows
                return _Model

        migration.from_label_mode(_Apps, None)
        return rows

    def test_each_old_mode_becomes_what_it_showed(self):
        auto, iri, portuguese = self._convert("auto", "iri", "pt")

        # Cualquier etiqueta: la lista vacía es cualquier idioma.
        self.assertEqual(auto.render_mode, "annotation")
        self.assertEqual(auto.annotations[0]["iri"], PreferenceProjectDisplay.RDFS_LABEL)
        self.assertEqual(auto.annotations[0]["languages"], [])
        # El final de la IRI. Los idiomas no se usan en ese modo, y quedan con
        # el orden de Protégé por si después se cambia.
        self.assertEqual(iri.render_mode, "short")
        self.assertEqual(iri.annotations[0]["languages"], ["es", "es-ES", "", "en"])
        # La etiqueta en ese idioma, y si no hay, el prefLabel en el mismo.
        self.assertEqual(portuguese.render_mode, "annotation")
        self.assertEqual([row["languages"] for row in portuguese.annotations], [["pt"], ["pt"]])


class GraphViewTests(TestCase):
    """Vistas de grafo guardadas: publicas para el equipo, privadas para uno.

    Lo que se cuida es que una privada no se filtre nunca, y que la
    predeterminada sea de cada uno: elegir por donde entro yo no cambia por
    donde entra el resto.
    """

    def setUp(self):
        svc.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username="rita", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.outsider = User.objects.create_user(username="ajeno", password="x")

        self.project = svc.create_project(name="Con grafo", owner=self.owner)
        svc.add_member(self.project, self.other, role_codes=["ontology_expert"])
        # Las vistas son de una ontología del proyecto, y no de un nombre suelto.
        for filename in ("pizza.owl", "go-basic.owl"):
            ProjectOntologyFile.objects.create(project=self.project, filename=filename)

    def _save(self, user, **kwargs):
        data = {
            "name": "Vista",
            "ontology_file": "pizza.owl",
            "nodes": ["http://e.org#Pizza"],
        }
        data.update(kwargs)
        return svc.save_graph_view(self.project, user, **data)

    # --- visibilidad ---

    def test_a_public_view_is_seen_by_the_whole_project(self):
        self._save(self.owner, name="Comunes", is_public=True)

        visible = svc.visible_graph_views(self.project, self.other)

        self.assertEqual([v.name for v in visible], ["Comunes"])

    def test_a_private_view_is_seen_only_by_whoever_made_it(self):
        self._save(self.owner, name="Mia", is_public=False)

        self.assertEqual(svc.visible_graph_views(self.project, self.owner).count(), 1)
        self.assertEqual(svc.visible_graph_views(self.project, self.other).count(), 0)

    def test_a_private_view_of_another_person_is_indistinguishable_from_one_that_does_not_exist(self):
        """Confirmar que existe una vista ajena ya cuenta algo de ella."""
        mia = self._save(self.owner, name="Mia", is_public=False)

        self.assertIsNone(svc.get_graph_view(mia.id, self.other))
        self.assertIsNone(svc.get_graph_view(99999, self.other))

    def test_the_endpoint_does_not_leak_a_private_view(self):
        self._save(self.owner, name="Mia", is_public=False)
        self._save(self.owner, name="De todos", is_public=True)

        self.client.force_login(self.other)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        names = [v["name"] for v in response.json()["views"]]
        self.assertEqual(names, ["De todos"])

    def test_someone_outside_the_project_sees_nothing(self):
        self._save(self.owner, name="De todos", is_public=True)

        self.client.force_login(self.outsider)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        self.assertEqual(response.status_code, 403)

    # --- predeterminada, que es de cada uno ---

    def _default_of(self, user, ontology_file="pizza.owl"):
        """La vista que esa persona abre al entrar a esa ontologia, o None."""
        preference = PreferenceGraphView.objects.filter(
            user=user, project=self.project, ontology__filename=ontology_file,
        ).first()
        return None if preference is None else preference.view

    def test_marking_one_as_default_replaces_the_previous(self):
        """Reemplazar la anterior y no fallar: es lo que la persona quiso decir."""
        self._save(self.owner, name="Primera", is_default=True)
        second = self._save(self.owner, name="Segunda", is_default=True)

        self.assertEqual(self._default_of(self.owner), second)

    def test_each_person_has_their_own_default(self):
        """Elegir por donde entro yo no cambia por donde entra el resto."""
        mia = self._save(self.owner, name="Primera", is_default=True)
        theirs = self._save(self.other, name="Segunda", is_default=True)

        self.assertEqual(self._default_of(self.owner), mia)
        self.assertEqual(self._default_of(self.other), theirs)

    def test_someone_who_never_chose_one_has_none(self):
        self._save(self.owner, name="Primera", is_default=True)

        self.assertIsNone(self._default_of(self.other))

    def test_each_ontology_has_its_own_default(self):
        """Un recorte de pizza.owl no significa nada sobre go-basic."""
        pizza = self._save(self.owner, name="De pizza", is_default=True)
        go = self._save(
            self.owner, name="De go", ontology_file="go-basic.owl", is_default=True,
        )

        self.assertEqual(self._default_of(self.owner), pizza)
        self.assertEqual(self._default_of(self.owner, "go-basic.owl"), go)

    def test_a_private_view_can_be_your_own_default(self):
        """Que yo entre por la mia no le abre nada a nadie."""
        mia = self._save(self.owner, name="Mia", is_public=False, is_default=True)

        self.assertEqual(self._default_of(self.owner), mia)

    def test_deleting_a_view_takes_its_preference_with_it(self):
        view = self._save(self.owner, name="Mia", is_default=True)

        svc.delete_graph_view(view.id, self.owner)

        self.assertIsNone(self._default_of(self.owner))

    # --- contenido ---

    def test_a_view_without_nodes_is_refused(self):
        with self.assertRaises(ValidationError):
            self._save(self.owner, nodes=[])

    def test_two_public_views_cannot_share_a_name_in_the_same_ontology(self):
        """Dos "Vista principal" en el mismo selector no se distinguen."""
        self._save(self.owner, name="Principal")

        with self.assertRaises(ValidationError):
            self._save(self.other, name="Principal")

    def test_two_private_views_can_share_a_name(self):
        """Cada uno ve solo las suyas, asi que no hay con que confundirlas."""
        self._save(self.owner, name="Mi vista", is_public=False)
        self._save(self.other, name="Mi vista", is_public=False)

        self.assertEqual(GraphView.objects.filter(name="Mi vista").count(), 2)

    def test_saving_over_an_existing_view_does_not_create_another(self):
        view = self._save(self.owner, name="Principal")

        svc.save_graph_view(
            self.project, self.other,
            name="Principal",
            ontology_file="pizza.owl",
            nodes=["http://e.org#Otra"],
            view_id=view.id,
        )

        view.refresh_from_db()
        self.assertEqual(GraphView.objects.count(), 1)
        self.assertEqual(view.nodes, ["http://e.org#Otra"])

    # --- cambiar las marcas sin rearmar la vista ---

    def test_a_view_changes_hands_without_touching_its_content(self):
        """Cambiar de idea sobre con quien se comparte no obliga a rearmarla."""
        view = self._save(self.owner, name="Mia", is_public=False)

        svc.update_graph_view(view.id, self.owner, is_public=True)

        view.refresh_from_db()
        self.assertTrue(view.is_public)
        self.assertEqual(view.nodes, ["http://e.org#Pizza"])

    def test_only_whoever_made_a_view_changes_who_sees_it(self):
        """Hacerla privada es quedarsela, asi que no lo decide cualquiera."""
        view = self._save(self.owner, name="De todos")

        with self.assertRaises(ValidationError):
            svc.update_graph_view(view.id, self.other, is_public=False)

        view.refresh_from_db()
        self.assertTrue(view.is_public)

    def test_choosing_a_default_leaves_everyone_else_where_they_were(self):
        """Es una preferencia, asi que la mueve cada uno para si mismo."""
        view = self._save(self.owner, name="De todos")

        svc.update_graph_view(view.id, self.other, is_default=True)

        self.assertEqual(self._default_of(self.other), view)
        self.assertIsNone(self._default_of(self.owner))

    def test_moving_your_default_replaces_the_previous_one(self):
        self._save(self.owner, name="Primera", is_default=True)
        second = self._save(self.owner, name="Segunda")

        svc.update_graph_view(second.id, self.owner, is_default=True)

        self.assertEqual(self._default_of(self.owner), second)

    def test_unmarking_leaves_you_without_one(self):
        view = self._save(self.owner, name="Mia", is_default=True)

        svc.update_graph_view(view.id, self.owner, is_default=False)

        self.assertIsNone(self._default_of(self.owner))

    def test_making_a_view_private_keeps_it_as_your_own_default(self):
        """Que sea privada y que sea la mia son cosas distintas."""
        view = self._save(self.owner, name="De todos", is_default=True)

        svc.update_graph_view(view.id, self.owner, is_public=False)

        view.refresh_from_db()
        self.assertFalse(view.is_public)
        self.assertEqual(self._default_of(self.owner), view)

    def test_sharing_a_view_whose_name_is_already_taken_is_refused(self):
        """Al hacerse publica entra a competir por el nombre con las demas.

        Mientras es privada convive con una publica que se llame igual: son
        listas separadas. Compartirla la pasa a la otra lista, y ahi si choca.
        """
        mia = self._save(self.owner, name="Principal", is_public=False)
        self._save(self.other, name="Principal", is_public=True)

        with self.assertRaises(ValidationError):
            svc.update_graph_view(mia.id, self.owner, is_public=True)

    def test_the_endpoint_changes_only_what_it_was_asked_to(self):
        view = self._save(self.owner, name="De todos")

        self.client.force_login(self.other)
        response = self.client.patch(
            f"/api/projects/graph-views/{view.id}/update/",
            data=json.dumps({"is_default": True}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["is_default"])
        self.assertTrue(body["is_public"])
        self.assertFalse(body["is_mine"])

    def test_the_same_view_travels_marked_only_for_whoever_chose_it(self):
        """`is_default` es de quien pregunta, no de la vista."""
        view = self._save(self.owner, name="De todos", is_default=True)

        self.client.force_login(self.other)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        self.assertFalse(response.json()["views"][0]["is_default"])

        self.client.force_login(self.owner)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        self.assertTrue(response.json()["views"][0]["is_default"])
        self.assertEqual(response.json()["views"][0]["id"], view.id)

    def test_the_endpoint_does_not_admit_a_private_view_of_another_person(self):
        view = self._save(self.owner, name="Mia", is_public=False)

        self.client.force_login(self.other)
        response = self.client.patch(
            f"/api/projects/graph-views/{view.id}/update/",
            data=json.dumps({"is_default": True}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 404)

    # --- el recorte, cuando la ontologia cambio ---

    def test_refreshing_the_cut_leaves_the_name_and_the_marks_alone(self):
        """Al dejarla al dia solo cambian los nodos.

        La vista se abre, falta un nodo porque la ontologia cambio, y se
        guardan los que quedaron. Nadie pidio renombrarla ni dejar de
        compartirla, asi que nada de eso se mueve.
        """
        view = self._save(
            self.owner,
            name="De todos",
            nodes=["http://e.org#Pizza", "http://e.org#Borrada"],
            is_public=True,
            is_default=True,
        )

        svc.update_graph_view(view.id, self.owner, nodes=["http://e.org#Pizza"])

        view.refresh_from_db()
        self.assertEqual(view.nodes, ["http://e.org#Pizza"])
        self.assertEqual(view.name, "De todos")
        self.assertTrue(view.is_public)
        self.assertEqual(self._default_of(self.owner), view)

    def test_a_view_cannot_be_left_without_any_node(self):
        """Una vista vacia no se abre en nada: mejor que quede como estaba."""
        view = self._save(self.owner, name="Mia")

        with self.assertRaises(ValidationError):
            svc.update_graph_view(view.id, self.owner, nodes=[])

    def test_anyone_in_the_project_refreshes_a_public_view(self):
        """Una publica es de todos, y el nodo le falta a todos por igual."""
        view = self._save(
            self.owner,
            name="De todos",
            nodes=["http://e.org#Pizza", "http://e.org#Borrada"],
        )

        self.client.force_login(self.other)
        response = self.client.patch(
            f"/api/projects/graph-views/{view.id}/update/",
            data=json.dumps({"nodes": ["http://e.org#Pizza"]}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["nodes"], ["http://e.org#Pizza"])

    # --- borrado ---

    def test_a_public_view_is_not_deleted_by_just_anyone(self):
        """Compartida es para usarla, no para deshacerla.

        Llegar a un recorte util es trabajo, y no puede evaporarse porque
        alguien del proyecto se confundio de boton.
        """
        view = self._save(self.owner, name="De todos")

        with self.assertRaises(ValidationError):
            svc.delete_graph_view(view.id, self.other)

        self.assertTrue(GraphView.objects.filter(pk=view.id).exists())

    def test_whoever_made_a_public_view_deletes_it(self):
        view = self._save(self.owner, name="De todos")

        self.assertTrue(svc.delete_graph_view(view.id, self.owner))

    def test_whoever_manages_the_project_deletes_a_public_view_of_another(self):
        """Ordenar lo que es de todos es parte de administrar el proyecto."""
        view = self._save(self.other, name="De todos")

        # `self.owner` creo el proyecto, asi que es su administrador.
        self.assertTrue(svc.delete_graph_view(view.id, self.owner))

    def test_the_endpoint_answers_403_and_says_why(self):
        """No es 404: la vista se ve, lo que falta es el permiso."""
        view = self._save(self.owner, name="De todos")

        self.client.force_login(self.other)
        response = self.client.delete(f"/api/projects/graph-views/{view.id}/")

        self.assertEqual(response.status_code, 403)
        self.assertIn("solo la borra", response.json()["error"][0])

    def test_a_view_travels_saying_whether_it_can_be_deleted(self):
        """Para no ofrecer un boton que el backend va a rechazar."""
        self._save(self.owner, name="De todos")

        self.client.force_login(self.other)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        self.assertFalse(response.json()["views"][0]["can_delete"])

        self.client.force_login(self.owner)
        response = self.client.get(f"/api/projects/{self.project.id}/graph-views/")

        self.assertTrue(response.json()["views"][0]["can_delete"])

    def test_a_private_view_is_not_deleted_by_someone_else(self):
        view = self._save(self.owner, name="Mia", is_public=False)

        self.assertFalse(svc.delete_graph_view(view.id, self.other))
        self.assertTrue(GraphView.objects.filter(pk=view.id).exists())


class GraphViewNameTests(TestCase):
    """El nombre de una vista es unico dentro de su lista.

    El selector lista las vistas del .owl abierto, separadas en publicas y
    privadas. Cada una de esas listas es donde el nombre tiene que ser unico.
    """

    def setUp(self):
        svc.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username="rita", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.project = svc.create_project(name="Con grafo", owner=self.owner)
        svc.add_member(self.project, self.other, role_codes=["ontology_expert"])
        # Las vistas son de una ontología del proyecto, y no de un nombre suelto.
        for filename in ("pizza.owl", "go-basic.owl"):
            ProjectOntologyFile.objects.create(project=self.project, filename=filename)

    def _save(self, user, **kwargs):
        data = {
            "name": "Principal",
            "ontology_file": "pizza.owl",
            "nodes": ["http://e.org#Pizza"],
        }
        data.update(kwargs)
        return svc.save_graph_view(self.project, user, **data)

    def test_the_same_name_is_free_on_another_ontology(self):
        """Nunca se ven juntas: el selector lista las del .owl abierto."""
        self._save(self.owner)

        other_view = self._save(self.other, ontology_file="go-basic.owl")

        self.assertEqual(other_view.name, "Principal")
        self.assertEqual(GraphView.objects.filter(name="Principal").count(), 2)

    def test_the_message_says_what_the_problem_is(self):
        """"Constraint ... is violated" no le dice nada a nadie.

        Y no dice contra cual choco: que la otra sea publica o privada es un
        detalle de por que choco, no algo que quien elige un nombre necesite.
        """
        self._save(self.owner)

        with self.assertRaises(ValidationError) as raised:
            self._save(self.other)

        self.assertIn("Ya existe una vista con ese nombre", raised.exception.messages[0])

    def test_a_private_view_can_take_the_name_of_a_public_one(self):
        """Son dos listas distintas y el selector las muestra separadas."""
        self._save(self.owner, name="Compartida", is_public=True)

        mia = self._save(self.other, name="Compartida", is_public=False)

        self.assertFalse(mia.is_public)
        self.assertEqual(GraphView.objects.filter(name="Compartida").count(), 2)

    def test_two_people_can_each_have_their_own_private_view_with_one_name(self):
        """Cada uno ve solo la suya, asi que no hay con que confundirla.

        Bloquearlo seria ademas contarle a uno que el otro tiene una vista.
        """
        self._save(self.owner, name="La mia", is_public=False)
        self._save(self.other, name="La mia", is_public=False)

        self.assertEqual(GraphView.objects.filter(name="La mia").count(), 2)

    def test_the_endpoint_refuses_a_taken_name_instead_of_overwriting(self):
        """Guardar no puede pisar el trabajo de otro sin decir nada.

        Es el camino que recorre el diálogo de guardar, que manda siempre una
        vista nueva: el aviso tiene que llegarle con el motivo, porque lo
        muestra tal cual y con el diálogo abierto para poder elegir otro
        nombre.
        """
        self._save(self.owner, name="Compartida", is_public=True)

        self.client.force_login(self.other)
        response = self.client.post(
            f"/api/projects/{self.project.id}/graph-views/save/",
            data=json.dumps({
                "name": "Compartida",
                "ontology_file": "pizza.owl",
                "nodes": ["http://e.org#Otra"],
                "is_public": True,
            }),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("Ya existe una vista con ese nombre", response.json()["error"][0])
        # Y la que estaba sigue como estaba.
        self.assertEqual(GraphView.objects.filter(name="Compartida").count(), 1)
        self.assertEqual(
            GraphView.objects.get(name="Compartida").nodes, ["http://e.org#Pizza"]
        )

    def test_saving_over_a_view_keeps_its_own_name(self):
        """Pisar la propia no puede chocar consigo misma."""
        view = self._save(self.owner)

        svc.save_graph_view(
            self.project, self.owner,
            name="Principal",
            ontology_file="pizza.owl",
            nodes=["http://e.org#Otra"],
            view_id=view.id,
        )

        view.refresh_from_db()
        self.assertEqual(view.nodes, ["http://e.org#Otra"])


class CompetencyQuestionTests(TestCase):
    """Preguntas de competencia: las ve el equipo y las cargan tres roles."""

    def setUp(self):
        self.client = Client()
        self.owner = User.objects.create_user(username="carla", password="x")
        self.engineer = User.objects.create_user(username="beto", password="x")
        self.scientist = User.objects.create_user(username="ana", password="x")
        self.reader = User.objects.create_user(username="dora", password="x")
        self.outsider = User.objects.create_user(username="eva", password="x")
        self.project = svc.create_project(name="P1", owner=self.owner)
        svc.add_member(self.project, self.engineer, role_codes=["ontology_expert"])
        svc.add_member(self.project, self.scientist, role_codes=["data_science"])
        svc.add_member(self.project, self.reader)
        self.base = f"/api/projects/{self.project.id}/competency-questions/"

    def _create(self, user, questions):
        self.client.force_login(user)
        return self.client.post(
            f"{self.base}create/",
            data=json.dumps({"questions": questions}),
            content_type="application/json",
        )

    def _texts(self):
        return list(
            CompetencyQuestion.objects.filter(project=self.project).values_list("text", flat=True)
        )

    def test_several_are_added_at_once_and_listed_in_order(self):
        response = self._create(self.owner, ["¿Qué pizzas hay?", "  ¿Qué lleva una Margherita? ", "¿Cuáles son picantes?"])

        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(response.json()["questions"]), 3)
        self.assertEqual(
            self._texts(),
            ["¿Qué pizzas hay?", "¿Qué lleva una Margherita?", "¿Cuáles son picantes?"],
        )

        # Las que se agregan después van al final.
        self._create(self.owner, ["¿Hay pizzas sin queso?"])
        listed = self.client.get(self.base).json()["questions"]
        self.assertEqual([q["position"] for q in listed], [0, 1, 2, 3])
        self.assertEqual(listed[-1]["text"], "¿Hay pizzas sin queso?")
        self.assertEqual(listed[-1]["created_by"], "carla")

    def test_the_three_roles_can_manage_them(self):
        for user in (self.owner, self.engineer, self.scientist):
            response = self._create(user, [f"Pregunta de {user.username}"])
            self.assertEqual(response.status_code, 201, user.username)

    def test_a_member_without_those_roles_reads_but_does_not_write(self):
        self._create(self.owner, ["¿Qué pizzas hay?"])
        question = CompetencyQuestion.objects.get()

        self.client.force_login(self.reader)
        self.assertEqual(self.client.get(self.base).status_code, 200)
        self.assertEqual(self._create(self.reader, ["Otra"]).status_code, 403)
        self.client.force_login(self.reader)
        response = self.client.delete(f"{self.base}{question.id}/")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self._texts(), ["¿Qué pizzas hay?"])

    def test_someone_outside_the_project_sees_nothing(self):
        self.client.force_login(self.outsider)
        self.assertEqual(self.client.get(self.base).status_code, 403)

    def test_one_bad_question_adds_none(self):
        for questions in (["Buena", "   "], ["Buena", "x" * 1001], []):
            response = self._create(self.owner, questions)
            self.assertEqual(response.status_code, 400, questions)
        self.assertEqual(self._texts(), [])

    def test_a_repeated_question_is_rejected(self):
        self._create(self.owner, ["¿Qué pizzas hay?"])

        # Contra las que ya están, sin mirar mayúsculas ni espacios de más.
        response = self._create(self.owner, ["Nueva", "¿qué  PIZZAS hay?"])
        self.assertEqual(response.status_code, 400)
        self.assertIn("ya está en la lista", response.json()["error"])
        # Y dentro del mismo pedido.
        self.assertEqual(self._create(self.owner, ["A", "a"]).status_code, 400)
        self.assertEqual(self._texts(), ["¿Qué pizzas hay?"])

    def test_edit_and_delete(self):
        self._create(self.owner, ["¿Qué pizzas hay?", "¿Cuáles son picantes?"])
        first, second = CompetencyQuestion.objects.order_by("position")

        self.client.force_login(self.engineer)
        response = self.client.patch(
            f"{self.base}{first.id}/",
            data=json.dumps({"text": "¿Qué pizzas tiene el menú?"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["text"], "¿Qué pizzas tiene el menú?")
        self.assertEqual(response.json()["updated_by"], "beto")

        # No puede quedar igual a otra.
        response = self.client.patch(
            f"{self.base}{first.id}/",
            data=json.dumps({"text": "¿cuáles son picantes?"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)

        self.assertEqual(self.client.delete(f"{self.base}{second.id}/").status_code, 200)
        self.assertEqual(self._texts(), ["¿Qué pizzas tiene el menú?"])

    def test_an_edit_over_a_question_someone_else_changed_is_a_conflict(self):
        """Dos personas editan a la vez: la segunda no pisa a la primera sin aviso."""
        self._create(self.owner, ["¿Qué pizzas hay?"])
        question = CompetencyQuestion.objects.get()

        def edit(user, text):
            self.client.force_login(user)
            return self.client.patch(
                f"{self.base}{question.id}/",
                data=json.dumps({"text": text, "previous_text": "¿Qué pizzas hay?"}),
                content_type="application/json",
            )

        self.assertEqual(edit(self.owner, "¿Qué pizzas tiene el menú?").status_code, 200)
        conflict = edit(self.engineer, "¿Qué pizzas se venden?")

        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json()["code"], "question_changed")
        self.assertEqual(self._texts(), ["¿Qué pizzas tiene el menú?"])

    def test_a_question_of_another_project_is_not_found(self):
        other = svc.create_project(name="P2", owner=self.owner)
        self._create(self.owner, ["¿Qué pizzas hay?"])
        question = CompetencyQuestion.objects.get()

        self.client.force_login(self.owner)
        response = self.client.delete(f"/api/projects/{other.id}/competency-questions/{question.id}/")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self._texts(), ["¿Qué pizzas hay?"])


class ProjectPulseTests(TestCase):
    """El pulso: lo que la pantalla abierta consulta seguido para enterarse de
    lo que hacen los demás.

    Lo que importa es que sea barato y que no dependa del gateway: se consulta
    cada pocos segundos desde cada pestaña, y un gateway ocupado o caído no
    puede dejar al pulso esperando.
    """

    def setUp(self):
        self.ana = User.objects.create_user(username="ana", password="x")
        self.beto = User.objects.create_user(
            username="beto", password="x", first_name="Beto", last_name="Rey",
        )
        self.stranger = User.objects.create_user(username="ajena", password="x")

        self.project = svc.create_project(name="Ontologia", owner=self.ana)
        svc.add_member(project=self.project, user=self.beto)
        self.pizza = ProjectOntologyFile.objects.create(project=self.project, filename="pizza.owl")

        self.url = f"/api/projects/{self.project.id}/pulse/"
        self.client = Client()

    def test_only_members_get_it(self):
        self.client.force_login(self.stranger)
        self.assertEqual(self.client.get(self.url).status_code, 403)

        self.client.logout()
        self.assertEqual(self.client.get(self.url).status_code, 401)

        self.assertEqual(self.client.get("/api/projects/999999/pulse/").status_code, 401)
        self.client.force_login(self.ana)
        self.assertEqual(self.client.get("/api/projects/999999/pulse/").status_code, 404)

    def test_answers_with_the_gateway_down(self):
        """La suite corre sin gateway: el resto del pulso tiene que llegar igual."""
        entry = record_project_history(
            self.project, ProjectHistory.EventType.OTHER, "Algo pasó.", user=self.ana,
        )
        self.client.force_login(self.ana)

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200)
        pulse = response.json()
        self.assertIsNone(pulse["ontology"]["token"])
        self.assertTrue(pulse["ontology"]["gateway_down"])
        self.assertFalse(pulse["lock"]["locked"])
        self.assertEqual(pulse["version"]["label"], "v0")
        self.assertFalse(pulse["version"]["finish_pending"])
        self.assertEqual(pulse["history"]["last_id"], entry.id)

    def test_reads_the_revision_without_taking_the_project(self):
        """Ni crea la ontología en el gateway ni cuenta como uso: `forProject` no."""
        from unittest import mock

        self.client.force_login(self.ana)

        with mock.patch("ontoitera.owl_gateway.get_registry") as registry:
            registry.return_value.peekRevision.return_value = "k3x:4"
            registry.return_value.peekReasonerStamp.return_value = 2
            pulse = self.client.get(self.url).json()

        self.assertEqual(pulse["ontology"]["token"], "k3x:4")
        self.assertEqual(pulse["ontology"]["reasoner"], 2)
        self.assertFalse(pulse["ontology"]["gateway_down"])
        registry.return_value.peekRevision.assert_called_once_with(self.project.id)
        registry.return_value.forProject.assert_not_called()

    def test_tells_who_has_editing_mode(self):
        from versioning.models import ProjectEditingLock

        ProjectEditingLock.objects.create(project=self.project, user=self.beto)

        self.client.force_login(self.ana)
        lock = self.client.get(self.url).json()["lock"]
        self.assertTrue(lock["locked"])
        self.assertFalse(lock["locked_by_me"])
        self.assertEqual(lock["locked_by"], "beto")
        self.assertEqual(lock["locked_by_name"], "Beto Rey")
        self.assertFalse(lock["can_acquire"])

        self.client.force_login(self.beto)
        self.assertTrue(self.client.get(self.url).json()["lock"]["locked_by_me"])

    def test_new_history_moves_the_last_id(self):
        self.client.force_login(self.ana)
        # Un proyecto sin historial todavía no tiene último id.
        self.assertIsNone(self.client.get(self.url).json()["history"]["last_id"])

        entry = record_project_history(
            self.project, ProjectHistory.EventType.OTHER, "Algo pasó.", user=self.beto,
        )

        self.assertEqual(self.client.get(self.url).json()["history"]["last_id"], entry.id)

    def test_a_new_measurement_moves_the_quality_id(self):
        """Se mueve recién con la medición guardada, no con el guardado."""
        from quality import recording
        from versioning import utils as version_service

        self.client.force_login(self.ana)
        self.assertIsNone(self.client.get(self.url).json()["quality"]["last_id"])

        commit = version_service.create_commit(
            version_service.get_last_version(self.project), self.ana,
            commit_hash="a" * 40, ontology_file="pizza.owl",
        )
        first = recording.record_failed(commit=commit, error="Gateway no disponible")
        self.assertEqual(self.client.get(self.url).json()["quality"]["last_id"], first.id)

        # Medir otra vez la misma versión reemplaza la fila: el id cambia igual.
        second = recording.record_failed(commit=commit, error="Otra vez")
        self.assertNotEqual(second.id, first.id)
        self.assertEqual(self.client.get(self.url).json()["quality"]["last_id"], second.id)

    def test_competency_questions_move_their_token(self):
        """No dejan entrada en el historial: la huella mira las filas."""
        self.client.force_login(self.ana)

        def token():
            return self.client.get(self.url).json()["questions"]["token"]

        empty = token()
        svc.create_competency_questions(self.project, self.ana, ["¿Qué pizzas hay?"])
        created = token()
        self.assertNotEqual(created, empty)

        question = CompetencyQuestion.objects.get(project=self.project)
        svc.update_competency_question(question, self.beto, "¿Qué pizzas tiene el menú?")
        edited = token()
        self.assertNotEqual(edited, created)

        question.delete()
        self.assertEqual(token(), empty)

    def test_graph_views_move_their_token(self):
        self.client.force_login(self.ana)

        def token():
            return self.client.get(self.url).json()["graph_views"]["token"]

        empty = token()
        view = svc.save_graph_view(
            self.project, self.ana, name="Pizzas", ontology_file="pizza.owl", nodes=["a"],
        )
        saved = token()
        self.assertNotEqual(saved, empty)

        svc.update_graph_view(view.id, self.ana, nodes=["a", "b"])
        self.assertNotEqual(token(), saved)

        svc.delete_graph_view(view.id, self.ana)
        self.assertEqual(token(), empty)

    def test_unchanged_pulse_is_a_304(self):
        self.client.force_login(self.ana)
        first = self.client.get(self.url)
        etag = first["ETag"]
        self.assertIn("no-cache", first["Cache-Control"])

        self.assertEqual(self.client.get(self.url, HTTP_IF_NONE_MATCH=etag).status_code, 304)
        # GZipMiddleware lo vuelve débil al comprimir.
        self.assertEqual(
            self.client.get(self.url, HTTP_IF_NONE_MATCH=f"W/{etag}").status_code, 304,
        )

        record_project_history(self.project, ProjectHistory.EventType.OTHER, "Algo pasó.")
        self.assertEqual(self.client.get(self.url, HTTP_IF_NONE_MATCH=etag).status_code, 200)


    def test_pending_invitations_move_their_token(self):
        self.client.force_login(self.ana)

        def token():
            return self.client.get(self.url).json()["invitations"]["token"]

        def invite():
            return self.client.post(
                f"/api/projects/{self.project.id}/invitations/",
                data=json.dumps({"user_id": self.stranger.id}),
                content_type="application/json",
            ).json()["id"]

        nobody = token()

        cancelled = invite()
        self.assertNotEqual(token(), nobody, "invitaron a alguien")
        self.client.delete(f"/api/projects/invitations/{cancelled}/cancel/")
        self.assertEqual(token(), nobody, "cancelaron la única que había")

        for answer in ("decline", "accept"):
            pending = invite()
            self.assertNotEqual(token(), nobody)
            self.client.force_login(self.stranger)
            self.client.post(f"/api/projects/invitations/{pending}/{answer}/")
            self.client.force_login(self.ana)
            self.assertEqual(token(), nobody, f"respondieron: {answer}")


class AccountPulseTests(TestCase):
    """El pulso de la cuenta: lo que cambia para quien mira fuera de un proyecto.

    La huella de los proyectos tiene que moverse con todo lo que muestra la
    lista —si no, alguien la ve vieja hasta recargar— y con nada de lo que no
    es suyo.
    """

    url = "/api/projects/pulse/"

    def setUp(self):
        self.ana = User.objects.create_user(username="ana", password="x")
        self.beto = User.objects.create_user(username="beto", password="x")
        self.carla = User.objects.create_user(username="carla", password="x")
        self.project = svc.create_project(name="Ontologia", owner=self.ana)
        self.client = Client()
        self.client.force_login(self.beto)

    def _token(self):
        return self.client.get(self.url).json()["projects"]["token"]

    def test_needs_a_session(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.url).status_code, 401)

    def test_moves_with_everything_the_list_shows(self):
        without_projects = self._token()

        member = svc.add_member(project=self.project, user=self.beto)
        added = self._token()
        self.assertNotEqual(added, without_projects, "lo sumaron a un proyecto")

        svc.update_project(self.project.id, name="Pizza")
        renamed = self._token()
        self.assertNotEqual(renamed, added, "cambió el nombre")

        svc.set_member_roles(member.id, ["ontology_expert"])
        with_roles = self._token()
        self.assertNotEqual(with_roles, renamed, "le cambiaron los roles")

        svc.add_member(project=self.project, user=self.carla)
        with_other = self._token()
        self.assertNotEqual(with_other, with_roles, "se sumó otra persona")

        svc.remove_member(member.id)
        self.assertEqual(self._token(), without_projects, "lo sacaron: vuelve a no tener nada")

    def test_a_deleted_project_moves_it(self):
        svc.add_member(project=self.project, user=self.beto)
        before = self._token()

        svc.delete_project(self.project.id)

        self.assertNotEqual(self._token(), before)

    def test_projects_of_others_do_not_move_it(self):
        svc.add_member(project=self.project, user=self.beto)
        before = self._token()

        foreign_project = svc.create_project(name="Ajeno", owner=self.carla)
        svc.update_project(foreign_project.id, name="Otro nombre")

        self.assertEqual(self._token(), before)

    def test_tells_the_newest_notice_and_the_unread(self):
        from notifications.utils import mark_as_read, notify

        empty = self.client.get(self.url).json()["notifications"]
        self.assertEqual(empty, {"latest_id": None, "unread": 0})

        notice = notify(self.beto, Notification.Type.ADDED_TO_PROJECT, "Te sumaron.")
        self.assertEqual(
            self.client.get(self.url).json()["notifications"],
            {"latest_id": notice.id, "unread": 1},
        )

        mark_as_read(notice.id, self.beto)
        self.assertEqual(self.client.get(self.url).json()["notifications"]["unread"], 0)

    def test_unchanged_pulse_is_a_304(self):
        etag = self.client.get(self.url)["ETag"]
        self.assertEqual(self.client.get(self.url, HTTP_IF_NONE_MATCH=etag).status_code, 304)


class ProjectInvitationTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="owner", password="x")
        self.invited = User.objects.create_user(username="invited", password="x")
        self.project = svc.create_project(name="Invitaciones", owner=self.owner)
        self.client.force_login(self.owner)

    def _invite(self):
        return self.client.post(
            f"/api/projects/{self.project.id}/invitations/",
            data=json.dumps({
                "user_id": self.invited.id,
                "role_codes": ["ontology_expert"],
                "versions_approver": True,
            }),
            content_type="application/json",
        )

    def test_inviting_does_not_add_the_member_until_acceptance(self):
        response = self._invite()

        self.assertEqual(response.status_code, 201)
        self.assertFalse(
            ProjectMember.objects.filter(project=self.project, user=self.invited).exists()
        )
        notice = Notification.objects.get(recipient=self.invited)
        self.assertEqual(notice.notification_type, Notification.Type.PROJECT_INVITATION)
        self.assertEqual(notice.metadata["invitation_id"], response.json()["id"])

    def test_manager_can_list_pending_invitations(self):
        invitation_id = self._invite().json()["id"]

        response = self.client.get(f"/api/projects/{self.project.id}/invitations/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["invitations"], [{
            "id": invitation_id,
            "project_id": self.project.id,
            "project_name": self.project.name,
            "user_id": self.invited.id,
            "username": self.invited.username,
            "full_name": "",
            "profile_image_url": None,
            "role_codes": ["ontology_expert"],
            "versions_approver": True,
            "status": "pending",
        }])

    def test_manager_can_cancel_a_pending_invitation(self):
        invitation_id = self._invite().json()["id"]

        response = self.client.delete(
            f"/api/projects/invitations/{invitation_id}/cancel/",
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(ProjectInvitation.objects.filter(pk=invitation_id).exists())
        self.assertFalse(Notification.objects.filter(recipient=self.invited).exists())

    def test_cancelling_lets_the_person_be_invited_again(self):
        cancelled_id = self._invite().json()["id"]
        self.client.delete(f"/api/projects/invitations/{cancelled_id}/cancel/")

        self.assertEqual(self._invite().status_code, 201)

        self.client.force_login(self.invited)
        accepted = self.client.post(f"/api/projects/invitations/{cancelled_id}/accept/")
        self.assertEqual(accepted.status_code, 404)

    def test_an_accepted_invitation_cannot_be_cancelled(self):
        invitation_id = self._invite().json()["id"]
        self.client.force_login(self.invited)
        self.client.post(f"/api/projects/invitations/{invitation_id}/accept/")
        self.client.force_login(self.owner)

        response = self.client.delete(
            f"/api/projects/invitations/{invitation_id}/cancel/",
        )

        self.assertEqual(response.status_code, 404)
        self.assertTrue(
            ProjectMember.objects.filter(project=self.project, user=self.invited).exists()
        )

    def test_member_without_permission_cannot_list_invitations(self):
        self._invite()
        reader = User.objects.create_user(username="reader", password="x")
        svc.add_member(project=self.project, user=reader)
        self.client.force_login(reader)

        response = self.client.get(f"/api/projects/{self.project.id}/invitations/")

        self.assertEqual(response.status_code, 403)

    def test_listing_costs_the_same_with_more_invitations(self):
        url = f"/api/projects/{self.project.id}/invitations/"
        self._invite()
        with CaptureQueriesContext(connection) as one:
            self.client.get(url)

        for index in range(5):
            ProjectInvitation.objects.create(
                project=self.project,
                user=User.objects.create_user(username=f"guest{index}", password="x"),
                invited_by=self.owner,
            )
        with CaptureQueriesContext(connection) as many:
            response = self.client.get(url)

        self.assertEqual(len(response.json()["invitations"]), 6)
        self.assertEqual(len(many), len(one))

    def test_user_without_permission_cannot_cancel_an_invitation(self):
        invitation_id = self._invite().json()["id"]
        outsider = User.objects.create_user(username="outsider", password="x")
        self.client.force_login(outsider)

        response = self.client.delete(
            f"/api/projects/invitations/{invitation_id}/cancel/",
        )

        self.assertEqual(response.status_code, 403)
        self.assertTrue(ProjectInvitation.objects.filter(pk=invitation_id).exists())

    def test_accepting_creates_the_membership_with_the_invited_roles(self):
        invitation_id = self._invite().json()["id"]
        self.client.force_login(self.invited)

        response = self.client.post(
            f"/api/projects/invitations/{invitation_id}/accept/",
            data=json.dumps({}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        member = ProjectMember.objects.get(project=self.project, user=self.invited)
        self.assertEqual(set(member.roles.values_list("code", flat=True)), {"ontology_expert"})
        self.assertTrue(member.versions_approver)
        self.assertFalse(Notification.objects.filter(recipient=self.invited).exists())

    def test_declining_does_not_create_a_membership(self):
        invitation_id = self._invite().json()["id"]
        self.client.force_login(self.invited)

        response = self.client.post(
            f"/api/projects/invitations/{invitation_id}/decline/",
            data=json.dumps({}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(
            ProjectMember.objects.filter(project=self.project, user=self.invited).exists()
        )

    def test_non_owner_can_leave_without_manage_participants(self):
        member = svc.add_member(self.project, self.invited)
        self.client.force_login(self.invited)

        response = self.client.delete(f"/api/projects/members/{member.id}/remove/")

        self.assertEqual(response.status_code, 200)
        self.assertFalse(ProjectMember.objects.filter(pk=member.id).exists())

    def test_owner_cannot_leave(self):
        member = ProjectMember.objects.get(project=self.project, user=self.owner)

        response = self.client.delete(f"/api/projects/members/{member.id}/remove/")

        self.assertEqual(response.status_code, 400)
        self.assertTrue(ProjectMember.objects.filter(pk=member.id).exists())


class InvitationRaceTests(TransactionTestCase):
    """Aceptar y cancelar la misma invitación a la vez.

    Con `TransactionTestCase` y un hilo, que usa otra conexión: en un `TestCase`
    todo va en una transacción y el bloqueo no se ve.
    """

    def setUp(self):
        # TransactionTestCase trunca las tablas, también los roles sembrados.
        svc.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username="owner", password="x")
        self.invited = User.objects.create_user(username="invited", password="x")
        self.project = svc.create_project(name="Invitaciones", owner=self.owner)
        self.manager, self.guest = Client(), Client()
        self.manager.force_login(self.owner)
        self.guest.force_login(self.invited)
        invitation = self.manager.post(
            f"/api/projects/{self.project.id}/invitations/",
            data=json.dumps({"user_id": self.invited.id, "role_codes": ["ontology_expert"]}),
            content_type="application/json",
        ).json()
        self.url = f"/api/projects/invitations/{invitation['id']}/"

    def _is_member(self):
        return ProjectMember.objects.filter(project=self.project, user=self.invited).exists()

    def _in_parallel(self, request):
        """Lanza el pedido en otra conexión y le da tiempo a llegar al bloqueo."""
        statuses = []

        def run():
            try:
                statuses.append(request().status_code)
            finally:
                connection.close()

        thread = threading.Thread(target=run)
        thread.start()
        thread.join(0.5)
        self.assertEqual(statuses, [], "no esperó a que terminara el otro")
        return thread, statuses

    def test_accepting_while_it_is_cancelled_finds_it_gone(self):
        check_permission = views._require_project_permission
        parallel = []

        def accept_meanwhile(request, project, code):
            if request.method == "DELETE" and not parallel:
                parallel.append(self._in_parallel(lambda: self.guest.post(f"{self.url}accept/")))
            return check_permission(request, project, code)

        with mock.patch("projects.views._require_project_permission", accept_meanwhile):
            cancelled = self.manager.delete(f"{self.url}cancel/")
        thread, statuses = parallel[0]
        thread.join(10)

        self.assertEqual(cancelled.status_code, 200)
        self.assertEqual(statuses, [404])
        self.assertFalse(self._is_member())

    def test_cancelling_while_it_is_accepted_finds_it_answered(self):
        add_member = svc.add_member
        parallel = []

        def cancel_meanwhile(*args, **kwargs):
            parallel.append(self._in_parallel(lambda: self.manager.delete(f"{self.url}cancel/")))
            return add_member(*args, **kwargs)

        with mock.patch("projects.views.svc.add_member", cancel_meanwhile):
            accepted = self.guest.post(f"{self.url}accept/")
        thread, statuses = parallel[0]
        thread.join(10)

        self.assertEqual(accepted.status_code, 200)
        self.assertEqual(statuses, [404])
        self.assertTrue(self._is_member())
