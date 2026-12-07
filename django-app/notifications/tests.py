import json
from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.urls import reverse

from accounts.models import UserPreference
from .models import Notification
from .utils import notify


class DeleteNotificationTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.user = User.objects.create_user(username="carla", password="x")
        self.other = User.objects.create_user(username="beto", password="x")
        self.notification = notify(
            recipient=self.user,
            notification_type=Notification.Type.SYSTEM,
            message="Hola",
        )

    def _delete(self, notification_id):
        return self.client.delete(reverse("notifications-delete", args=[notification_id]))

    def test_requires_authentication(self):
        self.assertEqual(self._delete(self.notification.id).status_code, 401)

    def test_owner_can_delete_own_notification(self):
        self.client.force_login(self.user)
        response = self._delete(self.notification.id)

        self.assertEqual(response.status_code, 200)
        self.assertFalse(Notification.objects.filter(pk=self.notification.id).exists())

    def test_cannot_delete_someone_elses_notification(self):
        # Otro usuario no puede borrar una notificacion que no es suya.
        self.client.force_login(self.other)
        response = self._delete(self.notification.id)

        self.assertEqual(response.status_code, 404)
        self.assertTrue(Notification.objects.filter(pk=self.notification.id).exists())

    def test_deleting_unread_notification_updates_the_count(self):
        self.client.force_login(self.user)
        self._delete(self.notification.id)

        payload = json.loads(self.client.get(reverse("notifications-list")).content)
        self.assertEqual(payload["unread_count"], 0)
        self.assertEqual(payload["results"], [])


class NotificationEmailTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="carla",
            password="x",
            email="carla@ejemplo.com",
        )

    @patch("notifications.utils.get_email_sender")
    def test_email_is_opt_in(self, get_email_sender):
        with self.captureOnCommitCallbacks(execute=True) as callbacks:
            notification = notify(
                self.user,
                Notification.Type.SYSTEM,
                "Aviso de prueba",
            )

        self.assertEqual(callbacks, [])
        get_email_sender.assert_not_called()
        self.assertTrue(Notification.objects.filter(pk=notification.pk).exists())

    @patch("notifications.utils.get_email_sender")
    def test_enabled_preference_sends_email_after_commit(self, get_email_sender):
        UserPreference.objects.create(
            user=self.user,
            email_notifications_enabled=True,
        )

        with self.captureOnCommitCallbacks(execute=True) as callbacks:
            notification = notify(
                self.user,
                Notification.Type.SYSTEM,
                "La ontología está lista.",
            )

        self.assertEqual(len(callbacks), 1)
        get_email_sender.return_value.send.assert_called_once()
        to, subject, html, text = get_email_sender.return_value.send.call_args.args
        self.assertEqual(to, "carla@ejemplo.com")
        self.assertEqual(subject, "Nueva notificación de OntoItera")
        self.assertIn("La ontología está lista.", html)
        self.assertIn("La ontología está lista.", text)
        self.assertTrue(Notification.objects.filter(pk=notification.pk).exists())

    @patch("notifications.utils.get_email_sender")
    def test_email_is_written_in_the_language_of_the_recipient(self, get_email_sender):
        UserPreference.objects.create(
            user=self.user,
            email_notifications_enabled=True,
            language="en",
        )

        with self.captureOnCommitCallbacks(execute=True):
            notify(self.user, Notification.Type.SYSTEM, "La ontología está lista.")

        _to, subject, _html, text = get_email_sender.return_value.send.call_args.args
        self.assertEqual(subject, "New notification from OntoItera")
        self.assertIn("La ontología está lista.", text)

    @patch("notifications.utils.get_email_sender")
    def test_html_escapes_notification_message(self, get_email_sender):
        UserPreference.objects.create(
            user=self.user,
            email_notifications_enabled=True,
        )

        with self.captureOnCommitCallbacks(execute=True):
            notify(self.user, Notification.Type.SYSTEM, "<script>alert(1)</script>")

        html = get_email_sender.return_value.send.call_args.args[2]
        self.assertNotIn("<script>", html)
        self.assertIn("&lt;script&gt;", html)

    @patch("notifications.utils.get_email_sender")
    def test_smtp_failure_does_not_remove_internal_notification(self, get_email_sender):
        UserPreference.objects.create(
            user=self.user,
            email_notifications_enabled=True,
        )
        get_email_sender.return_value.send.side_effect = OSError("SMTP caído")

        with self.captureOnCommitCallbacks(execute=True):
            notification = notify(
                self.user,
                Notification.Type.SYSTEM,
                "El aviso queda en la aplicación.",
            )

        self.assertTrue(Notification.objects.filter(pk=notification.pk).exists())

    @patch("notifications.utils.get_email_sender")
    def test_inactive_account_keeps_the_notification_without_email(self, get_email_sender):
        UserPreference.objects.create(
            user=self.user,
            email_notifications_enabled=True,
        )
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])

        with self.captureOnCommitCallbacks(execute=True) as callbacks:
            notification = notify(self.user, Notification.Type.SYSTEM, "Aviso de prueba")

        self.assertEqual(callbacks, [])
        get_email_sender.assert_not_called()
        self.assertTrue(Notification.objects.filter(pk=notification.pk).exists())

    @patch("accounts.views.get_email_sender")
    def test_verification_email_still_reaches_an_inactive_account(self, get_email_sender):
        self.client.post(
            reverse("accounts-register"),
            data=json.dumps({
                "username": "nueva",
                "password": "Clave-larga-2026",
                "password_confirm": "Clave-larga-2026",
                "email": "nueva@ejemplo.com",
                "full_name": "Persona Nueva",
            }),
            content_type="application/json",
        )

        self.assertFalse(User.objects.get(username="nueva").is_active)
        get_email_sender.return_value.send.assert_called_once()
        self.assertEqual(
            get_email_sender.return_value.send.call_args.args[0], "nueva@ejemplo.com",
        )
