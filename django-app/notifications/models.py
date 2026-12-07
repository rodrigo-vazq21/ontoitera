from django.conf import settings
from django.db import models

from core.entity_types import EntityType


class Notification(models.Model):
    """Un aviso dirigido a una persona.

    Se guarda siempre: la preferencia del destinatario no decide si la
    notificación existe sino cómo se le muestra. Eso es `alert`, que se resuelve
    una sola vez al crearla y queda fijo — cambiar la preferencia después no
    reescribe lo que ya pasó.

    La referencia a la entidad es genérica (`entity_type` + `entity_id`) para
    que el frontend decida a qué pantalla llevar sin que el backend conozca
    rutas de frontend.
    """

    class Type(models.TextChoices):
        SYSTEM = "SYSTEM", "Mensajes de sistema"
        NEW_MESSAGE = "NEW_MESSAGE", "Mensaje nuevo"
        NEW_CONTACT = "NEW_CONTACT", "Contacto nuevo"
        ADDED_TO_PROJECT = "ADDED_TO_PROJECT", "Agregado a un proyecto"
        PROJECT_INVITATION = "PROJECT_INVITATION", "Invitación a un proyecto"
        DELETED_FROM_PROJECT = "DELETED_FROM_PROJECT", "Eliminado de un proyecto"
        ROLES_PROJECT_CHANGE = "ROLES_PROJECT_CHANGE", "Cambio de roles en un proyecto"
        VERSIONS_APPROVER_CHANGE = (
            "VERSIONS_APPROVER_CHANGE",
            "Cambio en la aprobación de versiones en un proyecto",
        )
        VERSION_FINISH_REQUESTED = (
            "VERSION_FINISH_REQUESTED",
            "Cierre de versión esperando aprobación",
        )

    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notifications",
        verbose_name="destinatario",
    )
    # Usuario que origina la notificación; NULL para eventos del sistema
    # (ej. un proceso de enriquecimiento con IA que termina en segundo plano)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="triggered_notifications",
        verbose_name="usuario que origina la notificación",
    )

    notification_type = models.CharField(
        max_length=50,
        choices=Type.choices,
        verbose_name="tipo",
    )
    message = models.TextField(verbose_name="mensaje")

    # Referencia genérica a la entidad relacionada, para que el frontend
    # decida a qué pantalla redirigir sin que el backend conozca rutas
    # de frontend (mismo patrón que AuditLog.entity_type/entity_id).
    entity_type = models.CharField(
        max_length=100, blank=True, choices=EntityType.choices, verbose_name="tipo de entidad",
    )
    entity_id = models.CharField(max_length=100, blank=True, verbose_name="ID de entidad")
    metadata = models.JSONField(null=True, blank=True, verbose_name="metadatos")

    alert = models.BooleanField(default=True, verbose_name="genera alerta visible")

    is_read = models.BooleanField(default=False, verbose_name="leída")
    read_at = models.DateTimeField(null=True, blank=True, verbose_name="fecha de lectura")
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="fecha de creación")

    class Meta:
        db_table = "notifications"
        ordering = ["-created_at"]
        verbose_name = "Notificación"
        verbose_name_plural = "Notificaciones"
        indexes = [
            # Listado cronológico de notificaciones de un usuario
            models.Index(fields=["recipient", "created_at"], name="notif_recipient_ts_idx"),
            # Conteo/filtro de no leídas
            models.Index(fields=["recipient", "is_read"], name="notif_recipient_read_idx"),
        ]

    def __str__(self):
        state = "leída" if self.is_read else "no leída"
        return f"{self.notification_type} -> {self.recipient} ({state})"


class NotificationPreference(models.Model):
    """Si un tipo de notificación le genera alerta visible a alguien.

    La ausencia de fila para un par (usuario, tipo) significa alerta activada,
    así que un usuario que nunca configuró nada no tiene ninguna fila y recibe
    todas las alertas.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notification_preferences",
        verbose_name="usuario",
    )
    notification_type = models.CharField(
        max_length=50,
        choices=Notification.Type.choices,
        verbose_name="tipo",
    )
    alerts_enabled = models.BooleanField(default=True, verbose_name="alertas activadas")

    class Meta:
        db_table = "notification_preferences"
        verbose_name = "Preferencia de notificación"
        verbose_name_plural = "Preferencias de notificación"
        unique_together = ("user", "notification_type")

    def __str__(self):
        state = "activas" if self.alerts_enabled else "silenciadas"
        return f"{self.user} — {self.notification_type} ({state})"
