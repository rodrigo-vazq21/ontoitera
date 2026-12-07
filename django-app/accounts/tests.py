import importlib
import json
import re
import threading
import time
from datetime import timedelta
from io import BytesIO
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.contrib.auth.models import User
from django.apps import apps
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from django.utils import timezone

from audit.models import AuditLog
from notifications.models import Notification
from notifications.utils import notify
from projects.models import Project
from . import email_sender
from .email_content import (
    email_change_email,
    notification_email,
    password_reset_email,
    verification_email,
)
from .email_sender import SmtpEmailSender
from .models import EmailChange, EmailVerification, PasswordReset, UserPreference
from PIL import Image


TEST_SMTP_SETTINGS = {
    "SMTP_HOST": "smtp.test",
    "SMTP_PORT": 587,
    "SMTP_USE_TLS": True,
    "SMTP_USERNAME": "test@example.com",
    "SMTP_PASSWORD": "test-secret",
    "SMTP_FROM_EMAIL": "test@example.com",
    "SMTP_FROM_NAME": "OntoItera Test",
}


class EmailTransportTests(TestCase):
    @override_settings(
        **TEST_SMTP_SETTINGS,
        EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
        SMTP_TIMEOUT_SECONDS=7,
    )
    def test_smtp_has_a_time_limit(self):
        with mock.patch("accounts.email_sender.get_connection") as get_connection:
            SmtpEmailSender().send("ana@example.com", *verification_email("123456", 10))

        self.assertEqual(get_connection.call_args.kwargs["timeout"], 7)


@override_settings(**TEST_SMTP_SETTINGS)
class EmailOutsideTransactionTests(TransactionTestCase):
    """El correo no se manda con una transacción abierta.

    Con `TransactionTestCase`: un `TestCase` está siempre dentro de una.
    """

    def _post(self, name, **payload):
        return self.client.post(
            reverse(name), data=json.dumps(payload), content_type="application/json",
        )

    def test_register_and_resend(self):
        seen = []

        class Sender:
            def send(self, *args):
                seen.append(connection.in_atomic_block)

        with mock.patch("accounts.views.get_email_sender", return_value=Sender()):
            self._post(
                "accounts-register", username="carla", password="x", password_confirm="x",
                email="carla@example.com",
            )
            EmailVerification.objects.update(
                resend_available_at=timezone.now() - timedelta(seconds=1),
            )
            self._post("accounts-resend-email-verification", username="carla")

        self.assertEqual(seen, [False, False])

    @override_settings(EMAIL_BACKGROUND=True)
    def test_a_notification_does_not_wait_for_its_email(self):
        user = User.objects.create_user("ana", password="x", email="ana@example.com")
        UserPreference.objects.create(user=user, email_notifications_enabled=True)
        release, sent = threading.Event(), []

        class SlowSender:
            def send(self, to, *content):
                release.wait(10)
                sent.append(to)

        with mock.patch("notifications.utils.get_email_sender", return_value=SlowSender()):
            notify(user, Notification.Type.SYSTEM, "Aviso")
            self.assertEqual(sent, [])
            release.set()
            # El hilo es uno solo: cuando corre esta, la anterior ya terminó.
            email_sender._executor.submit(lambda: None).result(10)

        self.assertEqual(sent, ["ana@example.com"])


class EmailContentTests(TestCase):
    """El texto plano se lee bien: no se saca del HTML."""

    def test_paragraphs_are_separated(self):
        text = verification_email("562446", 10).text

        self.assertIn("es:\n\n562446\n\nVence en 10 minutos.", text)

    def test_quotes_and_ampersands_are_escaped_only_in_html(self):
        content = notification_email('Beto te sumó al proyecto "Pizza & vino".')

        self.assertIn('"Pizza & vino"', content.text)
        self.assertNotIn("&quot;", content.text)
        self.assertIn("&quot;Pizza &amp; vino&quot;", content.html)

    def test_line_breaks_of_a_message_are_kept(self):
        content = notification_email("Primera línea.\nSegunda línea.")

        self.assertIn("Primera línea.\nSegunda línea.", content.text)
        self.assertIn("Primera línea.<br>Segunda línea.", content.html)

    def test_they_are_written_in_the_language_of_the_recipient(self):
        for build in (
            lambda language: verification_email("1", 10, language),
            lambda language: password_reset_email("1", 20, language),
            lambda language: email_change_email("1", 10, language),
            lambda language: notification_email("Aviso", language),
        ):
            spanish, english = build("es"), build("en")
            self.assertNotEqual(spanish.subject, english.subject)
            self.assertNotEqual(spanish.text, english.text)

        # El aviso se guarda ya redactado: cambia solo lo que lo rodea.
        self.assertIn("Aviso", notification_email("Aviso", "en").text)

    @override_settings(**TEST_SMTP_SETTINGS)
    def test_the_message_carries_both_versions(self):
        content = password_reset_email("123456", 20)

        SmtpEmailSender().send("ana@example.com", *content)

        sent = mail.outbox[0]
        self.assertEqual(sent.subject, content.subject)
        self.assertEqual(sent.body, content.text)
        self.assertEqual(sent.alternatives[0].content, content.html)


class UniqueEmailTests(TestCase):
    """No puede haber dos cuentas con el mismo email."""

    def setUp(self):
        User.objects.create_user("ana", password="x", email="ana@example.com")

    def _register(self, **overrides):
        return self.client.post(
            reverse("accounts-register"),
            data=json.dumps({
                "username": "benito", "password": "x", "password_confirm": "x",
                "email": "Ana@Example.com", **overrides,
            }),
            content_type="application/json",
        )

    def test_the_database_rejects_it_in_any_case(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create_user("benito", email="ANA@example.com")

    def test_empty_emails_can_repeat(self):
        User.objects.create_user("benito")
        User.objects.create_user("carla")

        self.assertEqual(User.objects.filter(email="").count(), 2)

    def test_register_tells_which_data_is_taken(self):
        response = self._register()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"], "Ese email ya esta registrado")

        response = self._register(username="ana", email="otro@example.com")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"], "Ese usuario ya existe")

    def test_the_admin_panel_explains_it(self):
        User.objects.create_superuser("admin", password="x")
        other = User.objects.create_user("benito", password="x", email="benito@example.com")
        self.client.login(username="admin", password="x")
        url = reverse("admin:auth_user_change", args=[other.pk])

        def save(email):
            return self.client.post(url, {
                "username": "benito", "email": email, "is_active": "on",
                "date_joined_0": "2026-01-01", "date_joined_1": "00:00:00",
            })

        response = save("ANA@example.com")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Ese email ya está registrado en otra cuenta.")

        # Guardar sin cambiarlo no choca consigo mismo.
        self.assertEqual(save("benito@example.com").status_code, 302)

    def test_the_migration_lists_the_repeated_emails(self):
        migration = importlib.import_module("accounts.migrations.0011_unique_email")
        with connection.schema_editor() as schema_editor:
            migration.check_repeated_emails(apps, schema_editor)

            schema_editor.execute("DROP INDEX auth_user_email_ci_unique")
            User.objects.create_user("benito", email="ANA@example.com")
            with self.assertRaisesMessage(RuntimeError, "ana@example.com"):
                migration.check_repeated_emails(apps, schema_editor)


@override_settings(**TEST_SMTP_SETTINGS)
class RegisterViewTests(TestCase):
    def _code_from_last_email(self):
        return re.search(r"(?<!\d)(\d{6})(?!\d)", mail.outbox[-1].body).group(1)

    def _verify(self, username="carla", code=None):
        return self.client.post(
            reverse("accounts-verify-email"),
            data=json.dumps({"username": username, "code": code or self._code_from_last_email()}),
            content_type="application/json",
        )

    def test_register_accepts_trivial_password_under_tests(self):
        """Bajo la suite de tests los validadores estan desactivados
        (ver RUNNING_TESTS en settings), asi que no hace falta inventar
        contrasenas que cumplan todas las reglas."""
        response = self.client.post(
            reverse("accounts-register"),
            data=json.dumps({
                "username": "carla",
                "password": "x",
                "password_confirm": "x",
                "email": "carla@example.com",
                "full_name": "Carla Perez",
            }),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 202)
        payload = json.loads(response.content)
        self.assertTrue(payload["verification_required"])
        self.assertEqual(payload["username"], "carla")
        user = User.objects.get(username="carla")
        self.assertFalse(user.is_active)
        self.assertEqual(len(mail.outbox), 1)

        verified = self._verify()
        self.assertEqual(verified.status_code, 200)
        self.assertTrue(verified.json()["authenticated"])
        user.refresh_from_db()
        self.assertTrue(user.is_active)
        self.assertFalse(EmailVerification.objects.filter(user=user).exists())

    def test_register_audits_the_account_and_sends_the_welcome_notification(self):
        """Las dos cosas pasan en el mismo punto y un merge ya se comió una.

        Auditoría y notificación son independientes entre sí, así que sin este
        test perder una de las dos no rompe nada visible.
        """
        self.client.post(
            reverse("accounts-register"),
            data=json.dumps({
                "username": "carla",
                "password": "x",
                "password_confirm": "x",
                "email": "carla@example.com",
                "full_name": "Carla Perez",
            }),
            content_type="application/json",
        )

        user = User.objects.get(username="carla")
        self.assertFalse(AuditLog.objects.filter(user=user).exists())
        self.assertFalse(Notification.objects.filter(recipient=user).exists())

        self._verify()

        self.assertTrue(
            AuditLog.objects.filter(user=user, action=AuditLog.Action.CREATE).exists()
        )
        self.assertTrue(
            Notification.objects.filter(
                recipient=user, notification_type=Notification.Type.SYSTEM
            ).exists()
        )

    def test_register_still_rejects_mismatched_passwords(self):
        # Desactivar los validadores no debe aflojar el resto de las reglas.
        response = self.client.post(
            reverse("accounts-register"),
            data=json.dumps({
                "username": "carla",
                "password": "x",
                "password_confirm": "y",
                "email": "carla@example.com",
                "full_name": "",
            }),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(User.objects.filter(username="carla").exists())

    def _register_with(self, **overrides):
        """Registra a carla con datos válidos salvo los que se reemplazan."""
        payload = {
            "username": "carla",
            "password": "x",
            "password_confirm": "x",
            "email": "carla@example.com",
            "full_name": "Carla Perez",
            **overrides,
        }
        return self.client.post(
            reverse("accounts-register"),
            data=json.dumps(payload),
            content_type="application/json",
        )

    def assertRejectedAsTooLong(self, response):
        """Sin el control de largo, PostgreSQL corta el INSERT y el pedido
        termina en 500. Cada campo va en su propio test porque ese error aborta
        la transacción del test y arrastraría a los casos siguientes."""
        self.assertEqual(response.status_code, 400)
        self.assertIn("puede tener hasta", json.loads(response.content)["error"])
        self.assertFalse(User.objects.exists())

    def test_register_rejects_username_too_long(self):
        self.assertRejectedAsTooLong(self._register_with(username="u" * 151))

    def test_register_rejects_email_too_long(self):
        self.assertRejectedAsTooLong(self._register_with(email="c" * 250 + "@example.com"))

    def test_register_rejects_single_word_full_name_too_long(self):
        # Una sola palabra va entera al nombre.
        self.assertRejectedAsTooLong(self._register_with(full_name="C" * 151))

    def test_register_rejects_full_name_with_last_name_too_long(self):
        # Con espacio, todo lo que sigue a la primera palabra va al apellido.
        self.assertRejectedAsTooLong(self._register_with(full_name="Carla " + "P" * 151))

    @override_settings(AUTH_PASSWORD_VALIDATORS=[
        {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    ])
    def test_register_rejects_a_password_too_similar_to_the_username(self):
        """La cuenta todavía no existe al validar: sin pasarle sus datos, el
        validador de similitud no tenía con qué comparar y la aceptaba."""
        response = self._register_with(
            username="mariaperez", password="mariaperez1", password_confirm="mariaperez1",
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(User.objects.exists())

    def test_register_rejects_invalid_email(self):
        response = self._register_with(email="no-es-un-email")

        self.assertEqual(response.status_code, 400)
        self.assertFalse(User.objects.exists())

    def test_wrong_verification_code_is_rejected_and_counted(self):
        self._register_with()
        sent = self._code_from_last_email()
        wrong = "000000" if sent != "000000" else "111111"

        response = self._verify(code=wrong)

        self.assertEqual(response.status_code, 400)
        verification = EmailVerification.objects.get()
        self.assertEqual(verification.failed_attempts, 1)
        self.assertFalse(verification.user.is_active)

    def test_expired_verification_code_is_rejected(self):
        self._register_with()
        EmailVerification.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

        response = self._verify()

        self.assertEqual(response.status_code, 400)
        self.assertIn("vencio", response.json()["error"])

    def test_resend_is_throttled_and_then_replaces_the_code(self):
        self._register_with()
        first_hash = EmailVerification.objects.get().code_hash
        throttled = self.client.post(
            reverse("accounts-resend-email-verification"),
            data=json.dumps({"username": "carla"}),
            content_type="application/json",
        )
        self.assertEqual(throttled.status_code, 429)

        EmailVerification.objects.update(resend_available_at=timezone.now() - timedelta(seconds=1))
        resent = self.client.post(
            reverse("accounts-resend-email-verification"),
            data=json.dumps({"username": "carla"}),
            content_type="application/json",
        )

        self.assertEqual(resent.status_code, 200)
        self.assertEqual(len(mail.outbox), 2)
        self.assertNotEqual(EmailVerification.objects.get().code_hash, first_hash)

    @mock.patch("accounts.views.get_email_sender")
    def test_a_registration_without_its_email_is_undone(self, get_email_sender):
        get_email_sender.return_value.send.side_effect = OSError("SMTP caído")

        response = self._register_with()

        self.assertEqual(response.status_code, 503)
        self.assertFalse(User.objects.exists())

        # Nada queda ocupado: se puede reintentar con los mismos datos.
        get_email_sender.return_value.send.side_effect = None
        self.assertEqual(self._register_with().status_code, 202)

    def test_a_failed_resend_keeps_the_previous_code(self):
        self._register_with()
        sent = self._code_from_last_email()
        EmailVerification.objects.update(resend_available_at=timezone.now() - timedelta(seconds=1))

        def resend():
            return self.client.post(
                reverse("accounts-resend-email-verification"),
                data=json.dumps({"username": "carla"}),
                content_type="application/json",
            )

        with mock.patch("accounts.views.get_email_sender") as get_email_sender:
            get_email_sender.return_value.send.side_effect = OSError("SMTP caído")
            self.assertEqual(resend().status_code, 503)
            # Sin esperar el minuto: el que falló no cuenta.
            self.assertEqual(resend().status_code, 503)

        self.assertEqual(self._verify(code=sent).status_code, 200)

    def _expire_code(self):
        EmailVerification.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

    def test_an_expired_registration_is_replaced(self):
        for overrides in (
            {"email": "otra@example.com"},
            {"username": "otra"},
            {"email": "CARLA@example.com"},
        ):
            with self.subTest(**overrides):
                User.objects.all().delete()
                self._register_with()
                previous = User.objects.get().pk
                self._expire_code()

                self.assertEqual(self._register_with(**overrides).status_code, 202)

                self.assertNotEqual(User.objects.get().pk, previous)

    def test_a_registration_is_not_replaced_before_its_code_expires(self):
        self._register_with()

        response = self._register_with(email="otra@example.com")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"], "Ese usuario ya existe")
        response = self._register_with(username="otra")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"], "Ese email ya esta registrado")

        # El código del primero sigue sirviendo.
        self.assertEqual(self._verify().status_code, 200)

    def test_an_account_in_use_is_never_replaced(self):
        for name, fields in (
            ("activa", {"is_active": True}),
            ("ya entró alguna vez", {"last_login": timezone.now()}),
            ("del panel", {"is_staff": True}),
        ):
            with self.subTest(name):
                User.objects.all().delete()
                self._register_with()
                self._expire_code()
                User.objects.update(**fields)

                self.assertEqual(self._register_with().status_code, 409)

        # Desactivada desde el panel: no tiene un código pendiente.
        User.objects.all().delete()
        User.objects.create_user("carla", password="x", email="carla@example.com", is_active=False)
        self.assertEqual(self._register_with().status_code, 409)

    def test_an_expired_account_with_projects_is_not_replaced(self):
        self._register_with()
        self._expire_code()
        Project.objects.create(name="P", owner=User.objects.get())

        self.assertEqual(self._register_with().status_code, 409)
        self.assertEqual(User.objects.count(), 1)

    def test_a_rejected_registration_does_not_delete_the_expired_one(self):
        self._register_with()
        self._expire_code()
        User.objects.create_user("benito", password="x", email="benito@example.com")

        # El usuario se podría reemplazar, pero el email es de otra cuenta.
        self.assertEqual(self._register_with(email="benito@example.com").status_code, 409)
        self.assertTrue(User.objects.filter(username="carla").exists())

    def _login(self, password="x"):
        return self.client.post(
            reverse("accounts-login"),
            data=json.dumps({"username": "carla", "password": password}),
            content_type="application/json",
        )

    def test_login_tells_that_the_account_is_not_verified(self):
        self._register_with()

        response = self._login()
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "email_not_verified")

        # Sin la contraseña no se sabe que existe.
        self.assertEqual(self._login("otra").status_code, 401)

    def test_login_tells_that_the_account_is_disabled(self):
        User.objects.create_user("carla", password="x", is_active=False)

        response = self._login()
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "account_disabled")

    def test_register_uses_and_keeps_the_interface_language(self):
        response = self._register_with(language="en")

        self.assertEqual(response.status_code, 202)
        self.assertEqual(mail.outbox[-1].subject, "Verify your email for OntoItera")
        self.assertEqual(UserPreference.objects.get().language, "en")

    def test_register_ignores_an_unknown_language(self):
        response = self._register_with(language="pt")

        self.assertEqual(response.status_code, 202)
        self.assertEqual(mail.outbox[-1].subject, "Verificá tu email de OntoItera")
        self.assertFalse(UserPreference.objects.exists())

    def test_register_requires_a_unique_email(self):
        User.objects.create_user(username="existing", email="carla@example.com")

        response = self._register_with()

        self.assertEqual(response.status_code, 409)


@override_settings(
    **TEST_SMTP_SETTINGS,
    PASSWORD_RESET_MIN_RESPONSE_SECONDS=0,
)
class PasswordResetViewTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="carla",
            password="clavevieja",
            email="carla@example.com",
        )

    def _request(self, email="carla@example.com"):
        return self.client.post(
            reverse("accounts-forgot-password"),
            data=json.dumps({"email": email}),
            content_type="application/json",
        )

    def _code_from_last_email(self):
        return re.search(r"(?<!\d)(\d{6})(?!\d)", mail.outbox[-1].body).group(1)

    def _reset(self, code=None, **overrides):
        payload = {
            "email": "carla@example.com",
            "code": code or self._code_from_last_email(),
            "newPassword": "clavenueva123",
            **overrides,
        }
        return self.client.post(
            reverse("accounts-reset-password"),
            data=json.dumps(payload),
            content_type="application/json",
        )

    def test_request_sends_a_code_for_an_active_account(self):
        response = self._request()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["carla@example.com"])
        self.assertEqual(mail.outbox[0].subject, "Recuperá tu contraseña de OntoItera")
        self.assertIn("20 minutos", mail.outbox[0].body)
        self.assertEqual(mail.outbox[0].alternatives[0].mimetype, "text/html")
        reset = PasswordReset.objects.get(user=self.user)
        self.assertNotIn(self._code_from_last_email(), reset.code_hash)
        self.assertEqual(reset.sent_count, 1)

    def test_request_is_written_in_the_language_of_the_account(self):
        UserPreference.objects.create(user=self.user, language="en")

        self._request()

        self.assertEqual(mail.outbox[0].subject, "Recover your OntoItera password")
        self.assertIn("20 minutes", mail.outbox[0].body)

    def test_request_does_not_reveal_an_unknown_email(self):
        existing = self._request()
        mail.outbox.clear()
        unknown = self._request("nadie@example.com")

        self.assertEqual(unknown.status_code, existing.status_code)
        self.assertEqual(unknown.json(), existing.json())
        self.assertEqual(len(mail.outbox), 0)

    def test_request_does_not_send_for_inactive_or_superuser_accounts(self):
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        root = User.objects.create_superuser(
            username="root", password="x", email="root@example.com"
        )

        inactive = self._request()
        superuser = self._request(root.email)

        self.assertEqual(inactive.status_code, 200)
        self.assertEqual(superuser.status_code, 200)
        self.assertEqual(len(mail.outbox), 0)
        self.assertFalse(PasswordReset.objects.exists())

    def test_resend_cooldown_does_not_reveal_the_account(self):
        first = self._request()
        first_hash = PasswordReset.objects.get(user=self.user).code_hash
        second = self._request()

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(first.json(), second.json())
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(PasswordReset.objects.get(user=self.user).code_hash, first_hash)

    def test_request_after_cooldown_replaces_the_code(self):
        self._request()
        reset = PasswordReset.objects.get(user=self.user)
        first_hash = reset.code_hash
        reset.resend_available_at = timezone.now() - timedelta(seconds=1)
        reset.save(update_fields=["resend_available_at"])

        response = self._request()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(mail.outbox), 2)
        reset.refresh_from_db()
        self.assertNotEqual(reset.code_hash, first_hash)
        self.assertEqual(reset.sent_count, 2)

    def test_all_code_rejections_use_the_same_message_and_failures_persist(self):
        self._request()
        sent = self._code_from_last_email()
        wrong = "000000" if sent != "000000" else "111111"

        wrong_response = self._reset(wrong)
        unknown_response = self._reset(wrong, email="nadie@example.com")
        reset = PasswordReset.objects.get(user=self.user)
        reset.expires_at = timezone.now() - timedelta(seconds=1)
        reset.save(update_fields=["expires_at"])
        expired_response = self._reset(sent)

        reset.expires_at = timezone.now() + timedelta(minutes=20)
        reset.save(update_fields=["expires_at"])
        for _attempt in range(4):
            self.assertEqual(self._reset(wrong).status_code, 400)
        sixth_response = self._reset(wrong)

        messages = {
            wrong_response.json()["error"],
            unknown_response.json()["error"],
            expired_response.json()["error"],
            sixth_response.json()["error"],
        }
        self.assertEqual(messages, {"Codigo incorrecto o vencido."})
        self.assertEqual(PasswordReset.objects.get(user=self.user).failed_attempts, 5)

    def test_expired_code_is_rejected_without_changing_password(self):
        self._request()
        PasswordReset.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

        response = self._reset()

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavevieja"))

    def test_correct_code_changes_password_and_cannot_be_reused(self):
        self._request()
        code = self._code_from_last_email()

        changed = self._reset(code)
        repeated = self._reset(code)

        self.assertEqual(changed.status_code, 200)
        self.assertEqual(repeated.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavenueva123"))
        reset = PasswordReset.objects.get(user=self.user)
        self.assertEqual(reset.code_hash, "")
        self.assertEqual(reset.sent_count, 1)
        self.assertTrue(
            AuditLog.objects.filter(
                user=self.user,
                action=AuditLog.Action.UPDATE,
                metadata__via="email",
            ).exists()
        )

    def test_success_closes_all_open_sessions(self):
        first = Client()
        second = Client()
        self.assertTrue(first.login(username="carla", password="clavevieja"))
        self.assertTrue(second.login(username="carla", password="clavevieja"))
        self._request()

        response = self._reset()

        self.assertEqual(response.status_code, 200)
        self.assertFalse(first.get(reverse("accounts-session")).json()["authenticated"])
        self.assertFalse(second.get(reverse("accounts-session")).json()["authenticated"])

    def test_maximum_five_emails_per_24_hours(self):
        for expected in range(1, 6):
            response = self._request()
            self.assertEqual(response.status_code, 200)
            reset = PasswordReset.objects.get(user=self.user)
            self.assertEqual(reset.sent_count, expected)
            reset.resend_available_at = timezone.now() - timedelta(seconds=1)
            reset.save(update_fields=["resend_available_at"])

        sixth = self._request()

        self.assertEqual(sixth.status_code, 200)
        self.assertEqual(len(mail.outbox), 5)
        self.assertEqual(PasswordReset.objects.get(user=self.user).sent_count, 5)

    @override_settings(PASSWORD_RESET_MIN_RESPONSE_SECONDS=0.05)
    def test_existing_and_unknown_email_both_wait_for_the_response_floor(self):
        started = time.monotonic()
        self._request()
        existing_elapsed = time.monotonic() - started
        started = time.monotonic()
        self._request("nadie@example.com")
        unknown_elapsed = time.monotonic() - started

        self.assertGreaterEqual(existing_elapsed, 0.045)
        self.assertGreaterEqual(unknown_elapsed, 0.045)

    def test_rate_limit_applies_per_ip(self):
        for index in range(10):
            response = self._request(f"nadie{index}@example.com")
            self.assertEqual(response.status_code, 200)

        blocked = self._request("otro@example.com")

        self.assertEqual(blocked.status_code, 429)

    @override_settings(AUTH_PASSWORD_VALIDATORS=[
        {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 12}},
    ])
    def test_new_password_must_pass_the_configured_validators(self):
        self._request()

        response = self._reset(newPassword="corta")

        self.assertEqual(response.status_code, 400)
        self.assertIn("at least 12", response.json()["error"])
        self.assertTrue(PasswordReset.objects.filter(user=self.user).exists())

    @override_settings(
        SMTP_HOST="",
        SMTP_PORT=0,
        SMTP_USERNAME="",
        SMTP_PASSWORD="",
        SMTP_FROM_EMAIL="",
        SMTP_FROM_NAME="",
    )
    def test_full_local_flow_uses_log_sender(self):
        with self.assertLogs("accounts.email", level="INFO") as captured:
            requested = self._request()
        code = re.search(r"(?<!\d)(\d{6})(?!\d)", "\n".join(captured.output)).group(1)

        changed = self._reset(code)

        self.assertEqual(requested.status_code, 200)
        self.assertEqual(changed.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavenueva123"))


class SearchUsersViewTests(TestCase):
    """Endpoint usado por el frontend para elegir a quien agregar a un proyecto."""

    def setUp(self):
        self.client = Client()
        self.user = User.objects.create_user(
            username="carla", password="secreta123", email="carla@ejemplo.com"
        )
        self.beto = User.objects.create_user(
            username="beto", password="x", first_name="Beto", last_name="Suarez",
            email="beto@ejemplo.com",
        )
        # Email deliberadamente sin la cadena "benito", para comprobar que la
        # búsqueda también contempla el username.
        User.objects.create_user(username="benito", password="x", email="tercero@otro.com")
        self.url = reverse("accounts-user-search")

    def _search(self, term):
        response = self.client.get(self.url, {"search": term})
        return response, json.loads(response.content)

    def test_requires_authentication(self):
        response = self.client.get(self.url, {"search": "be"})
        self.assertEqual(response.status_code, 401)

    def test_finds_users_by_username(self):
        self.client.force_login(self.user)
        _response, payload = self._search("benito")
        self.assertEqual([u["username"] for u in payload["users"]], ["benito"])

    def test_finds_users_by_real_name(self):
        self.client.force_login(self.user)
        response, payload = self._search("suarez")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([u["email"] for u in payload["users"]], ["beto@ejemplo.com"])
        self.assertEqual(payload["users"][0]["full_name"], "Beto Suarez")

    def test_empty_search_returns_previous_collaborators(self):
        # Sin texto no se expone el padrón: se sugieren personas con las que ya
        # se compartió un proyecto. El usuario conectado no se sugiere a sí mismo.
        from projects import utils as project_service

        project = project_service.create_project(name="Compartido", owner=self.user)
        project_service.add_member(project, self.beto, role_codes=["data_science"])
        self.client.force_login(self.user)
        _response, payload = self._search("")

        self.assertEqual([u["username"] for u in payload["users"]], ["beto"])

    def test_empty_search_is_empty_without_previous_collaborators(self):
        self.client.force_login(self.user)
        _response, payload = self._search("")

        self.assertEqual(payload["users"], [])

    def test_finds_users_by_email(self):
        self.client.force_login(self.user)
        _response, payload = self._search("otro.com")

        self.assertEqual([u["email"] for u in payload["users"]], ["tercero@otro.com"])

    def test_exposes_username_as_a_display_fallback(self):
        self.client.force_login(self.user)
        _response, payload = self._search("beto")

        self.assertEqual(
            set(payload["users"][0]),
            {"id", "username", "full_name", "email", "profile_image_url"},
        )
        self.assertEqual(payload["users"][0]["username"], "beto")

    def test_user_without_name_or_email_keeps_username(self):
        User.objects.create_user(username="sin-datos", password="x")
        self.client.force_login(self.user)

        _response, payload = self._search("sin-datos")

        self.assertEqual(payload["users"][0]["full_name"], "")
        self.assertEqual(payload["users"][0]["email"], "")
        self.assertEqual(payload["users"][0]["username"], "sin-datos")

    def test_includes_the_profile_image_url(self):
        UserPreference.objects.create(
            user=self.beto,
            profile_image_data=b"webp-content",
            profile_image_content_type="image/webp",
        )
        self.client.force_login(self.user)

        _response, payload = self._search("beto")

        self.assertIn("user_id=", payload["users"][0]["profile_image_url"])

    def test_inactive_users_are_excluded(self):
        User.objects.create_user(
            username="bajaslogica", password="x", email="baja@ejemplo.com", is_active=False
        )
        self.client.force_login(self.user)
        _response, payload = self._search("baja@ejemplo.com")

        self.assertEqual(payload["users"], [])

    def test_superusers_are_excluded(self):
        # Administran el sistema y no participan de proyectos, asi que no se
        # ofrecen como candidatos.
        User.objects.create_superuser(username="root", password="x", email="root@ejemplo.com")
        self.client.force_login(self.user)

        _response, by_term = self._search("root")
        _response, everyone = self._search("")

        self.assertEqual(by_term["users"], [])
        self.assertNotIn("root", {u["username"] for u in everyone["users"]})


class UpdateProfileViewTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.user = User.objects.create_user(
            username="carla", password="x", first_name="Carla", last_name="Diaz",
            email="carla@ejemplo.com",
        )
        self.url = reverse("accounts-profile")

    def _patch(self, payload):
        return self.client.patch(
            self.url, data=json.dumps(payload), content_type="application/json"
        )

    def test_requires_authentication(self):
        self.assertEqual(self._patch({"full_name": "X"}).status_code, 401)

    def test_updates_the_name(self):
        self.client.force_login(self.user)
        response = self._patch({"full_name": "Carla Perez", "email": "carla@ejemplo.com"})

        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.first_name, "Carla")
        self.assertEqual(self.user.last_name, "Perez")
        self.assertEqual(self.user.email, "carla@ejemplo.com")
        # El payload devuelve el usuario ya actualizado.
        payload = json.loads(response.content)
        self.assertEqual(payload["user"]["full_name"], "Carla Perez")

    def test_another_email_has_to_be_confirmed_first(self):
        self.client.force_login(self.user)
        response = self._patch({"full_name": "Otra", "email": "nuevo@ejemplo.com"})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "email_change_required")
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "carla@ejemplo.com")
        self.assertEqual(self.user.first_name, "Carla")

    def test_the_email_can_change_its_case(self):
        self.client.force_login(self.user)

        self.assertEqual(self._patch({"email": "Carla@Ejemplo.com"}).status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "Carla@Ejemplo.com")

    def test_the_email_cannot_be_emptied(self):
        self.client.force_login(self.user)

        for email in ("", "   "):
            with self.subTest(email=email):
                response = self._patch({"full_name": "Otra", "email": email})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["error"], "El email es obligatorio")
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "carla@ejemplo.com")
        self.assertEqual(self.user.first_name, "Carla")

    def test_an_account_without_email_can_change_its_name(self):
        User.objects.update(email="")
        self.client.force_login(self.user)

        response = self._patch({"full_name": "Otra", "email": ""})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["full_name"], "Otra")

    def test_rejects_invalid_email(self):
        self.client.force_login(self.user)
        response = self._patch({"email": "no-es-un-email"})

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "carla@ejemplo.com")

    def test_rejects_full_name_too_long(self):
        self.client.force_login(self.user)
        response = self._patch({"full_name": "Carla " + "P" * 151})

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.get_full_name(), "Carla Diaz")

    def test_rejects_email_too_long(self):
        self.client.force_login(self.user)
        response = self._patch({"email": "c" * 250 + "@ejemplo.com"})

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "carla@ejemplo.com")

    def test_does_not_change_username(self):
        self.client.force_login(self.user)
        self._patch({"username": "otro", "full_name": "Carla Perez"})

        self.user.refresh_from_db()
        self.assertEqual(self.user.username, "carla")

    def test_updates_and_returns_interface_language(self):
        self.client.force_login(self.user)
        response = self._patch({"language": "en"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["user"]["language"], "en")
        self.assertEqual(
            UserPreference.objects.get(user=self.user).language,
            UserPreference.ENGLISH,
        )

    def test_rejects_unknown_interface_language(self):
        self.client.force_login(self.user)
        response = self._patch({"language": "pt"})

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserPreference.objects.filter(user=self.user).exists())

    def test_session_defaults_to_spanish_without_preferences(self):
        self.client.force_login(self.user)
        payload = json.loads(self.client.get(reverse("accounts-session")).content)

        self.assertEqual(payload["user"]["language"], "es")
        self.assertEqual(payload["user"]["text_size"], "medium")
        self.assertEqual(payload["user"]["theme"], "system")
        self.assertFalse(payload["user"]["email_notifications_enabled"])

    def test_updates_and_returns_email_notification_preference(self):
        self.client.force_login(self.user)
        response = self._patch({"email_notifications_enabled": True})

        self.assertEqual(response.status_code, 200)
        self.assertTrue(
            json.loads(response.content)["user"]["email_notifications_enabled"]
        )
        self.assertTrue(
            UserPreference.objects.get(user=self.user).email_notifications_enabled
        )

    def test_rejects_non_boolean_email_notification_preference(self):
        self.client.force_login(self.user)
        response = self._patch({"email_notifications_enabled": "true"})

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserPreference.objects.filter(user=self.user).exists())

    def test_updates_and_returns_text_size(self):
        self.client.force_login(self.user)
        response = self._patch({"text_size": "large"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["user"]["text_size"], "large")
        self.assertEqual(
            UserPreference.objects.get(user=self.user).text_size,
            UserPreference.LARGE,
        )

    def test_rejects_unknown_text_size(self):
        self.client.force_login(self.user)
        response = self._patch({"text_size": "gigantic"})

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserPreference.objects.filter(user=self.user).exists())

    def test_updates_and_returns_theme(self):
        self.client.force_login(self.user)
        response = self._patch({"theme": "dark"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.content)["user"]["theme"], "dark")
        self.assertEqual(
            UserPreference.objects.get(user=self.user).theme,
            UserPreference.DARK,
        )

    def test_rejects_unknown_theme(self):
        self.client.force_login(self.user)
        response = self._patch({"theme": "sepia"})

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserPreference.objects.filter(user=self.user).exists())


@override_settings(**TEST_SMTP_SETTINGS)
class EmailChangeViewTests(TestCase):
    """El email nuevo se confirma con un código; mientras tanto vale el anterior."""

    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user("carla", password="x", email="carla@example.com")
        self.client.force_login(self.user)

    def _request(self, email="nueva@example.com", **overrides):
        return self.client.post(
            reverse("accounts-email-change"),
            data=json.dumps({"email": email, "current_password": "x", **overrides}),
            content_type="application/json",
        )

    def _confirm(self, code=None):
        return self.client.post(
            reverse("accounts-email-change-confirm"),
            data=json.dumps({"code": code or self._sent_code()}),
            content_type="application/json",
        )

    def _cancel(self):
        return self.client.delete(reverse("accounts-email-change"))

    def _sent_code(self):
        return re.search(r"\b\d{6}\b", mail.outbox[-1].body).group()

    def _wrong_code(self):
        return "000000" if self._sent_code() != "000000" else "000001"

    def _email(self):
        self.user.refresh_from_db()
        return self.user.email

    def _allow_resend(self):
        EmailChange.objects.update(resend_available_at=timezone.now() - timedelta(seconds=1))

    def test_requires_authentication(self):
        self.client.logout()

        self.assertEqual(self._request().status_code, 401)
        self.assertEqual(self._confirm("123456").status_code, 401)
        self.assertEqual(self._cancel().status_code, 401)

    def test_the_previous_email_stands_until_the_code_is_confirmed(self):
        response = self._request()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["pending_email"], "nueva@example.com")
        self.assertEqual(mail.outbox[-1].to, ["nueva@example.com"])
        self.assertEqual(mail.outbox[-1].subject, "Confirmá tu nuevo email de OntoItera")
        self.assertNotIn(self._sent_code(), EmailChange.objects.get().code_hash)
        self.assertEqual(self._email(), "carla@example.com")

        response = self._confirm()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["email"], "nueva@example.com")
        self.assertEqual(response.json()["user"]["pending_email"], "")
        self.assertEqual(self._email(), "nueva@example.com")
        entry = AuditLog.objects.get(action=AuditLog.Action.UPDATE)
        self.assertEqual(entry.metadata["previous_email"], "carla@example.com")
        self.assertEqual(entry.metadata["email"], "nueva@example.com")

        # El código no vuelve a servir.
        self.assertEqual(self._confirm().status_code, 404)

    def test_needs_the_current_password(self):
        for password, error in (
            ("", "La contrasena actual es obligatoria"),
            (None, "La contrasena actual es obligatoria"),
            (["x"], "La contrasena actual es obligatoria"),
            ("otra", "La contrasena actual es incorrecta"),
        ):
            with self.subTest(password=password):
                response = self._request(current_password=password)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["error"], error)
        self.assertEqual(mail.outbox, [])
        self.assertEqual(EmailChange.pending_for(self.user), "")

    def test_only_resending_the_code_skips_the_password(self):
        self._request("una@example.com")
        self._allow_resend()

        self.assertEqual(
            self._request("otra@example.com", current_password="").status_code, 400,
        )
        self.assertEqual(
            self._request("una@example.com", current_password="").status_code, 200,
        )

        # Cancelado, ya no es un reenvío.
        self._cancel()
        self._allow_resend()
        self.assertEqual(
            self._request("una@example.com", current_password="").status_code, 400,
        )

    def test_an_account_without_email_adds_one(self):
        User.objects.update(email="")

        self._request()
        self.assertEqual(self._confirm().status_code, 200)
        self.assertEqual(self._email(), "nueva@example.com")

    def test_rejects_an_email_that_cannot_be_used(self):
        User.objects.create_user("benito", password="x", email="benito@example.com")

        for email, status, error in (
            ("", 400, "El email es obligatorio"),
            ("no-es-un-email", 400, "El email no es valido"),
            ("a" * 250 + "@x.com", 400, "El email puede tener hasta 254 caracteres"),
            ("CARLA@example.com", 400, "Ese ya es el email de la cuenta"),
            ("BENITO@example.com", 409, "Ese email ya esta registrado"),
        ):
            with self.subTest(email=email[:20]):
                response = self._request(email)
                self.assertEqual(response.status_code, status)
                self.assertEqual(response.json()["error"], error)
        self.assertEqual(mail.outbox, [])

    def test_an_expired_registration_does_not_hold_the_email(self):
        pending = User.objects.create_user("benito", email="nueva@example.com", is_active=False)
        verification = EmailVerification.objects.create(
            user=pending,
            code_hash="x",
            expires_at=timezone.now() + timedelta(minutes=5),
            resend_available_at=timezone.now(),
        )
        self.assertEqual(self._request().status_code, 409)

        verification.expires_at = timezone.now()
        verification.save()
        self.assertEqual(self._request().status_code, 200)
        self.assertEqual(self._confirm().status_code, 200)

    def test_an_email_taken_in_the_meantime_is_not_assigned(self):
        self._request()
        User.objects.create_user("benito", password="x", email="Nueva@example.com")

        response = self._confirm()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"], "Ese email ya esta registrado")
        self.assertEqual(self._email(), "carla@example.com")

    def test_an_expired_code_is_rejected(self):
        self._request()
        EmailChange.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

        self.assertEqual(self._confirm().status_code, 400)
        self.assertEqual(self._email(), "carla@example.com")

    def test_attempts_are_limited(self):
        self._request()
        for _ in range(5):
            self.assertEqual(self._confirm(self._wrong_code()).status_code, 400)

        # Ni el correcto: hay que pedir otro.
        self.assertEqual(self._confirm().status_code, 429)
        self._allow_resend()
        self._request()
        self.assertEqual(self._confirm().status_code, 200)

    def test_a_code_does_not_work_for_another_email(self):
        self._request("una@example.com")
        code = self._sent_code()
        self._allow_resend()
        # Que el segundo código no salga igual por casualidad.
        with mock.patch("accounts.views._new_code", return_value="000001" if code == "000000" else "000000"):
            self._request("otra@example.com")

        self.assertEqual(self._confirm(code).status_code, 400)
        self.assertEqual(self._confirm().status_code, 200)
        self.assertEqual(self._email(), "otra@example.com")

    def test_sends_are_limited(self):
        self._request()
        response = self._request()
        self.assertEqual(response.status_code, 429)
        self.assertRegex(response.json()["error"], r"^Espera \d+ segundos antes")

        for _ in range(4):
            self._allow_resend()
            self.assertEqual(self._request().status_code, 200)
        self._allow_resend()
        self.assertEqual(self._request().status_code, 429)

        # Cancelar no los repone. Al otro día, sí.
        self._cancel()
        self.assertEqual(self._request().status_code, 429)
        EmailChange.objects.update(sent_window_started_at=timezone.now() - timedelta(hours=25))
        cache.clear()
        self.assertEqual(self._request().status_code, 200)

    def test_cancelling_voids_the_code(self):
        self._request()

        response = self._cancel()

        self.assertEqual(response.json()["user"]["pending_email"], "")
        self.assertEqual(self._confirm().status_code, 404)
        self.assertEqual(self._email(), "carla@example.com")

    def test_a_failed_send_leaves_things_as_they_were(self):
        with mock.patch("accounts.views.get_email_sender") as get_email_sender:
            get_email_sender.return_value.send.side_effect = OSError("SMTP caído")
            self.assertEqual(self._request("una@example.com").status_code, 503)
            self.assertEqual(EmailChange.pending_for(self.user), "")

        # No cuenta: se puede pedir enseguida.
        self._request("una@example.com")
        code = self._sent_code()
        self._allow_resend()
        with mock.patch("accounts.views.get_email_sender") as get_email_sender:
            get_email_sender.return_value.send.side_effect = OSError("SMTP caído")
            self.assertEqual(self._request("otra@example.com").status_code, 503)

        self.assertEqual(EmailChange.pending_for(self.user), "una@example.com")
        self.assertEqual(self._confirm(code).status_code, 200)

    def test_the_code_is_sent_in_the_language_of_the_account(self):
        UserPreference.objects.create(user=self.user, language="en")

        self._request()

        self.assertEqual(mail.outbox[-1].subject, "Confirm your new email for OntoItera")

    def test_requests_are_limited_by_ip(self):
        for _ in range(10):
            self._request("no-es-un-email")

        self.assertEqual(self._request().status_code, 429)


class ProfileImageViewTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="carla", password="x")
        self.client.force_login(self.user)
        self.url = reverse("accounts-profile-image")

    def _image(self, name="avatar.png", color="red"):
        content = BytesIO()
        Image.new("RGB", (32, 32), color=color).save(content, format="PNG")
        return SimpleUploadedFile(name, content.getvalue(), content_type="image/png")

    def test_uploads_and_returns_a_normalized_profile_image(self):
        response = self.client.post(self.url, {"image": self._image()})

        self.assertEqual(response.status_code, 200)
        preference = UserPreference.objects.get(user=self.user)
        self.assertTrue(preference.profile_image_data)
        self.assertEqual(preference.profile_image_content_type, "image/webp")
        image_url = json.loads(response.content)["user"]["profile_image_url"]
        self.assertIn(reverse("accounts-profile-image-content"), image_url)
        self.assertTrue(image_url.startswith("/"))

        image_response = self.client.get(reverse("accounts-profile-image-content"))
        self.assertEqual(image_response.status_code, 200)
        self.assertEqual(image_response["Content-Type"], "image/webp")
        self.assertEqual(image_response.content, bytes(preference.profile_image_data))

    def test_replacing_an_image_removes_the_previous_file(self):
        self.client.post(self.url, {"image": self._image()})
        preference = UserPreference.objects.get(user=self.user)
        previous_data = bytes(preference.profile_image_data)

        response = self.client.post(self.url, {"image": self._image(color="blue")})

        self.assertEqual(response.status_code, 200)
        preference.refresh_from_db()
        self.assertNotEqual(bytes(preference.profile_image_data), previous_data)

    def test_deletes_the_profile_image(self):
        self.client.post(self.url, {"image": self._image()})

        response = self.client.delete(self.url)

        self.assertEqual(response.status_code, 200)
        preference = UserPreference.objects.get(user=self.user)
        preference.refresh_from_db()
        self.assertIsNone(preference.profile_image_data)
        self.assertEqual(preference.profile_image_content_type, "")
        self.assertIsNone(json.loads(response.content)["user"]["profile_image_url"])
        self.assertEqual(
            self.client.get(reverse("accounts-profile-image-content")).status_code,
            404,
        )

    def test_rejects_a_non_image_file(self):
        upload = SimpleUploadedFile("avatar.txt", b"not an image", content_type="text/plain")
        response = self.client.post(self.url, {"image": upload})

        self.assertEqual(response.status_code, 400)
        self.assertFalse(UserPreference.objects.get(user=self.user).profile_image_data)

    def test_image_content_requires_authentication(self):
        self.client.logout()
        response = self.client.get(reverse("accounts-profile-image-content"))
        self.assertEqual(response.status_code, 401)

    def test_authenticated_user_can_read_another_users_profile_image(self):
        other = User.objects.create_user(username="beto", password="x")
        preference = UserPreference.objects.create(
            user=other,
            profile_image_data=b"other-webp-content",
            profile_image_content_type="image/webp",
        )

        response = self.client.get(
            reverse("accounts-profile-image-content"),
            {"user_id": other.id},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, bytes(preference.profile_image_data))


class ChangePasswordViewTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.user = User.objects.create_user(username="carla", password="clavevieja")
        self.url = reverse("accounts-password")

    def _post(self, payload):
        return self.client.post(
            self.url, data=json.dumps(payload), content_type="application/json"
        )

    def test_requires_authentication(self):
        self.assertEqual(self._post({}).status_code, 401)

    def test_changes_password_and_keeps_session(self):
        self.client.force_login(self.user)
        response = self._post({
            "current_password": "clavevieja",
            "new_password": "clavenueva123",
            "new_password_confirm": "clavenueva123",
        })

        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavenueva123"))
        # La sesion sigue viva (no se deslogueo al cambiar la clave).
        self.assertEqual(self.client.get(reverse("accounts-session")).status_code, 200)
        self.assertTrue(json.loads(self.client.get(reverse("accounts-session")).content)["authenticated"])

    def test_wrong_current_password_is_rejected(self):
        self.client.force_login(self.user)
        response = self._post({
            "current_password": "incorrecta",
            "new_password": "clavenueva123",
            "new_password_confirm": "clavenueva123",
        })

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavevieja"))

    def test_mismatched_new_passwords_are_rejected(self):
        self.client.force_login(self.user)
        response = self._post({
            "current_password": "clavevieja",
            "new_password": "clavenueva123",
            "new_password_confirm": "otracosa",
        })

        self.assertEqual(response.status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("clavevieja"))


class SuperuserAccessTests(TestCase):
    """Un superusuario administra el sistema desde el panel y no usa la aplicación."""

    def setUp(self):
        self.client = Client()
        self.root = User.objects.create_superuser(
            username="root", password="clave-root", email="root@ejemplo.com"
        )

    def _session(self):
        return json.loads(self.client.get(reverse("accounts-session")).content)

    def test_login_in_the_application_is_refused(self):
        response = self.client.post(
            reverse("accounts-login"),
            data=json.dumps({"username": "root", "password": "clave-root"}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertIn("/admin/", json.loads(response.content)["error"])
        self.assertFalse(self._session()["authenticated"])
        failed = AuditLog.objects.get(action=AuditLog.Action.LOGIN_FAILED)
        self.assertEqual(failed.metadata["reason"], "superuser")

    def test_the_admin_session_does_not_open_the_application(self):
        # El panel y la aplicacion comparten la cookie de sesion.
        self.client.force_login(self.root)

        self.assertFalse(self._session()["authenticated"])
        self.assertEqual(self.client.get(reverse("project-list")).status_code, 401)

    def test_the_admin_panel_stays_open(self):
        self.client.force_login(self.root)
        self.client.get(reverse("accounts-session"))

        response = self.client.get("/admin/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Administración de OntoItera")

    def test_a_regular_account_still_gets_in(self):
        User.objects.create_user(username="carla", password="clave-carla")

        response = self.client.post(
            reverse("accounts-login"),
            data=json.dumps({"username": "carla", "password": "clave-carla"}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self._session()["user"]["username"], "carla")
