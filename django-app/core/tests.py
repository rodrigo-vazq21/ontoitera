from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command as django_call_command
from django.core.management.base import CommandError
from django.db import InterfaceError, OperationalError
from django.test import Client, TestCase
from django.urls import reverse

from core.management.commands.seed_test_data import SEED_COMMANDS
from core.middleware import UNAVAILABLE_MESSAGE


def call_command(*args, **kwargs):
    """`call_command` con la salida a un buffer, para no ensuciar los tests."""
    kwargs.setdefault("stdout", StringIO())
    kwargs.setdefault("stderr", StringIO())
    return django_call_command(*args, **kwargs)


class CreateTestUsersCommandTests(TestCase):
    def test_creates_twenty_test_users_with_default_password(self):
        call_command("create_test_users")

        User = get_user_model()
        users = User.objects.order_by("username")

        # Solo los de prueba: el superusuario se cuenta aparte, en su test.
        self.assertEqual(users.filter(username__startswith="user").count(), 20)
        self.assertTrue(users.filter(username="user1").exists())
        self.assertTrue(users.filter(username="user2").exists())

        juan = users.get(username="user1")
        self.assertEqual(juan.first_name, "Juan")
        self.assertEqual(juan.last_name, "Pérez")
        self.assertEqual(juan.email, "juan.perez@test.com")
        self.assertTrue(juan.check_password("123"))

    def test_running_it_twice_does_not_duplicate(self):
        """Las siembras se corren sobre bases nuevas y sobre bases con datos."""
        call_command("create_test_users")
        call_command("create_test_users")

        # Los 20 de prueba más el superusuario.
        self.assertEqual(get_user_model().objects.count(), 21)

    def test_creates_a_django_superuser(self):
        """Sin esto hay que correr `createsuperuser` a mano, y ese pide datos
        por consola: la siembra la corre `reset-db.bat` sin nadie mirando."""
        call_command("create_test_users")

        admin = get_user_model().objects.get(username="admin")

        self.assertTrue(admin.is_staff)
        self.assertTrue(admin.is_superuser)
        self.assertTrue(admin.check_password("123"))

    def test_promotes_an_existing_admin_that_was_not_a_superuser(self):
        """Si "admin" quedó de antes como usuario común, hay que arreglarlo.

        Con `get_or_create` a secas la siembra diría que está y el panel lo
        seguiría rechazando.
        """
        get_user_model().objects.create_user(username="admin", password="otra")

        call_command("create_test_users")

        admin = get_user_model().objects.get(username="admin")
        self.assertTrue(admin.is_staff)
        self.assertTrue(admin.is_superuser)
        self.assertTrue(admin.check_password("123"))


class SeedTestDataCommandTests(TestCase):
    def test_runs_every_seed_command(self):
        call_command("seed_test_data")

        self.assertEqual(get_user_model().objects.count(), 21)

    def test_only_runs_a_single_seed(self):
        call_command("seed_test_data", only="create_test_users")

        self.assertEqual(get_user_model().objects.count(), 21)

    def test_only_rejects_a_command_outside_the_list(self):
        with self.assertRaises(CommandError):
            call_command("seed_test_data", only="no_existe")

        self.assertEqual(get_user_model().objects.count(), 0)

    def test_every_listed_seed_command_exists(self):
        """Un nombre mal escrito en SEED_COMMANDS solo se notaria al resetear."""
        for name in SEED_COMMANDS:
            with self.subTest(command=name):
                call_command(name)


class DatabaseUnavailableMiddlewareTests(TestCase):
    """Con la base caída la API lo explica, en vez de dar una página de error."""

    def setUp(self):
        self.client = Client(raise_request_exception=False)
        self.user = get_user_model().objects.create_user(username="ana", password="x")

    def assertExplained(self, response):
        self.assertEqual(response.status_code, 503)
        self.assertEqual(
            response.json(),
            {"error": UNAVAILABLE_MESSAGE, "code": "database_unavailable"},
        )

    def test_a_session_that_cannot_be_read_is_explained(self):
        # Pasa antes de la vista, y es lo primero que falla en casi todo pedido.
        with patch("django.contrib.auth.get_user", side_effect=OperationalError("boom")):
            with self.assertLogs("core.middleware", "WARNING"):
                response = self.client.get(reverse("accounts-csrf"))

        self.assertExplained(response)

    def test_a_database_that_falls_during_a_view_is_explained(self):
        self.client.force_login(self.user)

        for error in (OperationalError, InterfaceError):
            with self.subTest(error=error.__name__):
                with patch("accounts.views.get_token", side_effect=error("boom")):
                    with self.assertLogs("core.middleware", "WARNING"):
                        response = self.client.get(reverse("accounts-csrf"))

                self.assertExplained(response)

    def test_the_technical_detail_goes_to_the_log_and_not_to_the_screen(self):
        detail = "connection to server at 10.0.0.5 failed"

        with patch("django.contrib.auth.get_user", side_effect=OperationalError(detail)):
            with self.assertLogs("core.middleware", "WARNING") as logs:
                response = self.client.get(reverse("accounts-csrf"))

        self.assertNotIn(detail, response.content.decode())
        self.assertIn(detail, logs.output[0])

    def test_any_other_error_keeps_being_a_500(self):
        with patch("accounts.views.get_token", side_effect=ValueError("boom")):
            response = self.client.get(reverse("accounts-csrf"))

        self.assertEqual(response.status_code, 500)

    def test_the_admin_keeps_its_own_error_pages(self):
        self.client.force_login(self.user)

        with patch("django.contrib.auth.get_user", side_effect=OperationalError("boom")):
            response = self.client.get("/admin/")

        self.assertEqual(response.status_code, 500)
