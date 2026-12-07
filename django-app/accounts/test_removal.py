"""Dar de baja y eliminar por completo una cuenta (`accounts.removal`)."""

from unittest import mock

from django.contrib.auth.models import User
from django.contrib.messages import get_messages
from django.test import TestCase
from django.urls import reverse

from django.db import IntegrityError, transaction

from audit.models import AuditLog, ProjectHistory
from audit.serializers import display_name
from audit.utils import log_login, log_login_failed, record_project_history
from core.entity_types import EntityType
from notifications.models import Notification
from notifications.utils import notify
from projects import utils as projects
from projects.models import Project, ProjectInvitation, ProjectMember
from versioning import utils as versioning
from versioning.models import ProjectCommit, ProjectEditingLock

from . import removal
from .models import EmailChange, UserPreference


class Scenario(TestCase):
    """Carla trabaja en su proyecto y en el de Beto; Dora y Eva, en otros."""

    def setUp(self):
        self.admin = User.objects.create_superuser("admin", password="x")
        self.carla = User.objects.create_user(
            "carla", password="x", email="carla@example.com", first_name="Carla",
        )
        self.beto = User.objects.create_user("beto", password="x", email="beto@example.com")
        self.dora = User.objects.create_user("dora", password="x", email="dora@example.com")
        self.eva = User.objects.create_user("eva", password="x", email="eva@example.com")

        self.own = projects.create_project(name="De Carla", owner=self.carla)
        projects.add_member(self.own, self.dora, role_codes=["ontology_expert"])

        self.shared = projects.create_project(name="De Beto", owner=self.beto)
        projects.add_member(self.shared, self.carla, role_codes=["ontology_expert"])
        projects.add_member(self.shared, self.dora, role_codes=["data_science"])
        self.commit = versioning.create_commit(
            versioning.get_open_version(self.shared), self.carla, commit_hash="c1",
        )

        # La quitaron de este hace tiempo: queda el historial que la nombra.
        self.left = projects.create_project(name="De Eva", owner=self.eva)
        record_project_history(
            self.left, ProjectHistory.EventType.MEMBER_REMOVED, "Eva quitó a Carla",
            user=self.eva, metadata={"removed_user_id": self.carla.pk},
        )
        self.unrelated = projects.create_project(name="Ajeno", owner=self.eva)

        UserPreference.objects.create(user=self.carla, language="en")
        ProjectEditingLock.objects.create(project=self.shared, user=self.carla)

    def _project_names(self):
        return set(Project.objects.values_list("name", flat=True))


class RetireAccountTests(Scenario):
    def _retire(self):
        with self.captureOnCommitCallbacks(execute=True):
            return removal.retire_account(self.carla, admin=self.admin)

    def test_own_projects_go_and_the_rest_keep_her_work(self):
        deleted = self._retire()

        self.assertEqual(deleted, ["De Carla"])
        self.assertEqual(self._project_names(), {"De Beto", "De Eva", "Ajeno"})
        self.assertFalse(ProjectMember.objects.filter(user=self.carla).exists())
        self.assertEqual(ProjectCommit.objects.get(pk=self.commit.pk).commit_user, self.carla)
        removed = ProjectHistory.objects.get(
            project=self.shared, event_type=ProjectHistory.EventType.MEMBER_REMOVED,
        )
        self.assertIn('"Carla"', removed.message)
        self.assertEqual(removed.metadata["removed_user"], "Carla - carla@example.com")
        self.assertFalse(ProjectEditingLock.objects.exists())

    def test_her_unsaved_work_is_discarded_once_it_is_done(self):
        with mock.patch("versioning.editing.forget_project") as forget:
            with self.captureOnCommitCallbacks(execute=True):
                removal.retire_account(self.carla, admin=self.admin)
                # Sin confirmar todavía: el lock sigue y no se descartó nada.
                forget.assert_not_called()
                self.assertTrue(ProjectEditingLock.objects.filter(user=self.carla).exists())

            forget.assert_called_once_with(self.shared.pk)
        self.assertFalse(ProjectEditingLock.objects.exists())

    def test_the_account_keeps_its_name_and_email_but_not_its_access(self):
        self._retire()

        self.carla.refresh_from_db()
        self.assertEqual(self.carla.username, f"eliminado-{self.carla.pk}")
        self.assertEqual(self.carla.get_full_name(), "Carla")
        self.assertEqual(self.carla.email, "carla@example.com")
        self.assertFalse(self.carla.is_active)
        self.assertFalse(self.carla.has_usable_password())
        self.assertFalse(UserPreference.objects.filter(user=self.carla).exists())
        self.assertFalse(self.client.login(username="carla", password="x"))
        self.assertEqual(display_name(self.carla), "Carla (Usuario eliminado)")

        # Nadie más se registra con su email. Su usuario anterior sí queda libre.
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user("otra", email="CARLA@example.com")
        User.objects.create_user("carla", email="otra@example.com")

    def test_those_who_lose_a_project_are_told_without_naming_her(self):
        self._retire()

        notice = Notification.objects.get(recipient=self.dora)
        self.assertEqual(notice.notification_type, Notification.Type.DELETED_FROM_PROJECT)
        self.assertEqual(
            notice.message, 'El proyecto "De Carla" fue eliminado por un administrador del sistema.',
        )
        self.assertIsNone(notice.actor)
        self.assertEqual(notice.entity_id, "")

    def test_the_admin_is_recorded(self):
        self._retire()

        entry = AuditLog.objects.get(action=AuditLog.Action.DELETE)
        self.assertEqual(entry.user, self.admin)
        self.assertEqual(entry.metadata["previous_username"], "carla")
        self.assertEqual(entry.metadata["deleted_projects"], ["De Carla"])

    def test_her_work_still_shows_her_name(self):
        record_project_history(
            self.shared, ProjectHistory.EventType.OTHER, "Carla hizo algo", user=self.carla,
        )

        self._retire()
        self.client.force_login(self.beto)

        response = self.client.get(f"/api/audit/projects/{self.shared.pk}/history/")

        users = {entry["user_display"] for entry in response.json()["results"]}
        self.assertIn("Carla (Usuario eliminado)", users)

    def test_a_chosen_username_does_not_collide(self):
        User.objects.create_user(f"eliminado-{self.carla.pk}")

        self._retire()

        self.carla.refresh_from_db()
        self.assertEqual(self.carla.username, f"eliminado-{self.carla.pk}-2")


class EraseAccountTests(Scenario):
    def _erase(self):
        with self.captureOnCommitCallbacks(execute=True):
            return removal.erase_account(self.carla, admin=self.admin)

    def test_every_project_with_a_trace_goes(self):
        deleted = self._erase()

        self.assertEqual(sorted(deleted), ["De Beto", "De Carla", "De Eva"])
        self.assertEqual(self._project_names(), {"Ajeno"})
        self.assertFalse(User.objects.filter(username="carla").exists())

    def test_her_trail_goes_with_her(self):
        log_login(self.carla)
        log_login_failed("carla")
        log_login_failed("otra")
        notify(self.beto, Notification.Type.SYSTEM, "Carla hizo algo", actor=self.carla)
        notify(
            self.eva, Notification.Type.SYSTEM, "Del ajeno",
            entity_type=EntityType.PROJECT, entity_id=self.unrelated.pk,
        )
        notify(
            self.eva, Notification.Type.SYSTEM, "De Beto",
            entity_type=EntityType.PROJECT, entity_id=self.shared.pk,
        )

        self._erase()

        self.assertEqual(
            list(AuditLog.objects.order_by("pk").values_list("description", flat=True)),
            [
                'Intento de inicio de sesión fallido para el usuario "otra".',
                'Se eliminó por completo la cuenta "carla" y 3 proyecto(s).',
            ],
        )
        self.assertFalse(Notification.objects.filter(message="Carla hizo algo").exists())
        self.assertFalse(Notification.objects.filter(message="De Beto").exists())
        self.assertTrue(Notification.objects.filter(message="Del ajeno").exists())

    def test_those_who_lose_a_project_are_told(self):
        self._erase()

        told = set(
            Notification.objects.filter(notification_type=Notification.Type.DELETED_FROM_PROJECT)
            .values_list("recipient__username", "message")
        )
        self.assertEqual(told, {
            ("dora", 'El proyecto "De Carla" fue eliminado por un administrador del sistema.'),
            ("beto", 'El proyecto "De Beto" fue eliminado por un administrador del sistema.'),
            ("dora", 'El proyecto "De Beto" fue eliminado por un administrador del sistema.'),
            ("eva", 'El proyecto "De Eva" fue eliminado por un administrador del sistema.'),
        })

    def test_a_pending_invitation_alone_does_not_take_the_project(self):
        ProjectInvitation.objects.create(
            project=self.unrelated, user=self.carla, invited_by=self.eva, role_codes=[],
        )

        self._erase()

        self.assertIn("Ajeno", self._project_names())


class DeletedProjectTests(Scenario):
    def test_the_gateway_lets_go_of_a_deleted_project(self):
        with mock.patch("ontoitera.owl_gateway.forget_project") as forget:
            with self.captureOnCommitCallbacks(execute=True):
                projects.delete_project(self.unrelated.pk)

        forget.assert_called_once_with(self.unrelated.pk)

    def test_a_folder_that_cannot_be_removed_does_not_stop_what_follows(self):
        """La carpeta se borra ya confirmado: si falla, siguen los demás pasos
        de después del commit, como soltar el modo edición de otro proyecto."""
        after = mock.Mock()
        with mock.patch("projects.utils.remove_tree", side_effect=OSError("en uso")), \
                self.assertLogs("django.test", "ERROR"):
            with self.captureOnCommitCallbacks(execute=True):
                projects.delete_project(self.unrelated.pk)
                transaction.on_commit(after)

        after.assert_called_once()


class RetiredNamesTests(TestCase):
    def test_nobody_registers_with_a_retired_username(self):
        for username in ("eliminado-3", "Eliminado-x"):
            response = self.client.post(
                reverse("accounts-register"),
                data={
                    "username": username, "password": "x", "password_confirm": "x",
                    "email": f"{username}@example.com",
                },
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 409, username)
            self.assertEqual(response.json()["error"], "Ese nombre de usuario no esta disponible")

    def test_an_inactive_account_is_not_shown_as_retired(self):
        """Desactivada desde el panel no es dada de baja."""
        user = User.objects.create_user("ana", first_name="Ana", is_active=False)

        self.assertEqual(display_name(user), "Ana")

    def test_a_retired_account_without_name(self):
        user = User.objects.create_user("eliminado-9", is_active=False)

        self.assertEqual(display_name(user), "Usuario eliminado")


class EveryUserFieldTests(TestCase):
    def test_each_field_pointing_to_an_account_is_classified(self):
        """Un modelo nuevo con un campo hacia la cuenta obliga a decidir si marca
        un proyecto: si no, eliminar por completo dejaría su rastro o fallaría."""
        known = {(label, field) for label, field, _path in removal.PROJECT_TRACES}
        known |= set(removal.NOT_PROJECT_TRACES)

        self.assertEqual(removal.user_foreign_keys(), known)


class AdminActionTests(Scenario):
    def setUp(self):
        super().setUp()
        self.client.force_login(self.admin)
        self.url = reverse("admin:auth_user_changelist")

    def _act(self, action, *users, authorized=None):
        """Pide la acción. Con `authorized`, la confirma con esos proyectos."""
        data = {"action": action, "_selected_action": [user.pk for user in users]}
        if authorized is not None:
            data["post"] = "yes"
            data["authorized_project"] = list(authorized)
        return self.client.post(self.url, data)

    def _confirm(self, action, *users):
        """Pide la acción y la confirma tal como se mostró."""
        shown = self._act(action, *users)
        return self._act(action, *users, authorized=shown.context["authorized"])

    def test_the_django_delete_is_not_offered(self):
        response = self.client.get(self.url)
        self.assertNotContains(response, 'value="delete_selected"')
        self.assertContains(response, 'value="retire_accounts"')
        self.assertContains(response, 'value="erase_accounts"')

        change = reverse("admin:auth_user_change", args=[self.carla.pk])
        self.assertNotContains(self.client.get(change), "deletelink")
        delete = reverse("admin:auth_user_delete", args=[self.carla.pk])
        self.assertEqual(self.client.get(delete).status_code, 403)

    def test_retiring_lists_the_projects_before_doing_it(self):
        response = self._act("retire_accounts", self.carla)

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "De Carla")
        self.assertContains(response, "Lo pierden: dora.")
        self.assertContains(response, "De Beto")
        self.assertTrue(User.objects.get(pk=self.carla.pk).is_active)

        with self.captureOnCommitCallbacks(execute=True):
            done = self._act(
                "retire_accounts", self.carla, authorized=response.context["authorized"],
            )

        self.assertFalse(User.objects.get(pk=self.carla.pk).is_active)
        # Con el usuario de antes, no con el `eliminado-<id>` que le queda.
        self.assertIn(
            "Se dio de baja: carla. Se eliminaron 1 proyecto(s).",
            [str(message) for message in get_messages(done.wsgi_request)],
        )

    def test_erasing_lists_every_project_and_who_is_editing(self):
        ProjectEditingLock.objects.update(user=self.dora)

        response = self._act("erase_accounts", self.carla)

        for name in ("De Carla", "De Beto", "De Eva"):
            self.assertContains(response, name)
        self.assertNotContains(response, "Ajeno")
        self.assertContains(response, "Lo está editando dora")

        with self.captureOnCommitCallbacks(execute=True):
            self._act("erase_accounts", self.carla, authorized=response.context["authorized"])

        self.assertFalse(User.objects.filter(pk=self.carla.pk).exists())

    def test_a_project_joined_after_the_confirmation_is_not_erased(self):
        shown = self._act("erase_accounts", self.carla)
        projects.add_member(self.unrelated, self.carla, role_codes=["data_science"])

        with self.captureOnCommitCallbacks(execute=True):
            response = self._act("erase_accounts", self.carla, authorized=shown.context["authorized"])

        self.assertTrue(User.objects.filter(pk=self.carla.pk).exists())
        self.assertEqual(self._project_names(), {"De Carla", "De Beto", "De Eva", "Ajeno"})
        # Vuelve a preguntar, ahora con el proyecto nuevo.
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "cambiaron los proyectos que se eliminan")
        self.assertContains(response, "Ajeno")

        with self.captureOnCommitCallbacks(execute=True):
            self._act("erase_accounts", self.carla, authorized=response.context["authorized"])

        self.assertFalse(User.objects.filter(pk=self.carla.pk).exists())
        self.assertEqual(self._project_names(), set())

    def test_a_project_created_after_the_confirmation_stops_the_retirement(self):
        shown = self._act("retire_accounts", self.carla)
        projects.create_project(name="Nuevo", owner=self.carla)

        response = self._act("retire_accounts", self.carla, authorized=shown.context["authorized"])

        self.assertTrue(User.objects.get(pk=self.carla.pk).is_active)
        self.assertIn("Nuevo", self._project_names())
        self.assertContains(response, "Nuevo")

    def test_a_project_gone_after_the_confirmation_does_not_stop_it(self):
        shown = self._act("retire_accounts", self.carla)
        with self.captureOnCommitCallbacks(execute=True):
            projects.delete_project(self.own.pk)

        with self.captureOnCommitCallbacks(execute=True):
            self._act("retire_accounts", self.carla, authorized=shown.context["authorized"])

        self.assertFalse(User.objects.get(pk=self.carla.pk).is_active)

    def test_own_and_superuser_accounts_are_refused(self):
        other_admin = User.objects.create_superuser("otro", password="x")

        for user in (self.admin, other_admin):
            response = self._act("erase_accounts", user, authorized=[])
            self.assertEqual(response.status_code, 302)
        self.assertTrue(User.objects.filter(pk=other_admin.pk).exists())

    def test_a_failure_changes_nothing(self):
        with mock.patch("accounts.removal.close_user_sessions", side_effect=RuntimeError):
            self._confirm("erase_accounts", self.carla)

        self.assertTrue(User.objects.filter(pk=self.carla.pk).exists())
        self.assertIn("De Beto", self._project_names())
        self.assertFalse(EmailChange.objects.exists())

    def test_a_failure_keeps_what_she_was_editing(self):
        """Carla edita "De Beto" sin guardar. Si la baja falla después de
        sacarla, vuelve a ser parte del proyecto y tiene que volver también lo
        que no guardó: ni el gateway ni el árbol lo pueden devolver."""
        with mock.patch("versioning.editing.forget_project") as forget, \
                mock.patch("versioning.repository.exists", return_value=True), \
                mock.patch("versioning.repository.discard_worktree") as discard, \
                mock.patch("accounts.removal.close_user_sessions", side_effect=RuntimeError):
            with self.captureOnCommitCallbacks(execute=True):
                self._confirm("retire_accounts", self.carla)

        forget.assert_not_called()
        discard.assert_not_called()
        self.assertEqual(ProjectEditingLock.objects.get(project=self.shared).user, self.carla)
        self.assertFalse(ProjectEditingLock.objects.get(project=self.shared).revocation_pending)
        self.assertTrue(ProjectMember.objects.filter(project=self.shared, user=self.carla).exists())

    def test_she_leaves_a_project_that_goes_later_in_the_same_batch(self):
        """Carla edita el proyecto de Zoe y se dan de baja juntas. Carla sale
        primero y el proyecto se borra después con Zoe: al confirmar ya no hay
        nada que soltar."""
        zoe = User.objects.create_user("zoe", password="x")
        theirs = projects.create_project(name="De Zoe", owner=zoe)
        projects.add_member(theirs, self.carla, role_codes=["ontology_expert"])
        ProjectEditingLock.objects.create(project=theirs, user=self.carla)

        with self.assertNoLogs("django.test", "ERROR"):
            with self.captureOnCommitCallbacks(execute=True):
                self._confirm("retire_accounts", self.carla, zoe)

        self.assertFalse(User.objects.get(pk=zoe.pk).is_active)
        self.assertNotIn("De Zoe", self._project_names())
        self.assertFalse(ProjectEditingLock.objects.exists())
