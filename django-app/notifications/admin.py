from django.contrib import admin

from .models import Notification, NotificationPreference


# ---------------------------------------------------------------------------
# Notification — registro de eventos, no se edita a mano
# ---------------------------------------------------------------------------

@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    """Los avisos enviados, en solo lectura.

    Una notificacion es el registro de algo que paso, asi que no se crea ni se
    edita a mano: se escribe desde `notifications.utils.notify`.
    """

    list_display = ('created_at', 'recipient', 'actor', 'notification_type', 'alert', 'is_read')
    list_filter = ('notification_type', 'alert', 'is_read', 'created_at')
    search_fields = ('recipient__username', 'actor__username', 'message')
    readonly_fields = (
        'recipient', 'actor', 'notification_type', 'message',
        'entity_type', 'entity_id', 'metadata', 'alert',
        'is_read', 'read_at', 'created_at',
    )
    ordering = ('-created_at',)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


# ---------------------------------------------------------------------------
# NotificationPreference — configuración de usuario, editable normalmente
# ---------------------------------------------------------------------------

@admin.register(NotificationPreference)
class NotificationPreferenceAdmin(admin.ModelAdmin):
    """Que tipos de aviso genera alerta visible para cada persona.

    Esta si se edita: es configuracion del usuario, no un registro. La ausencia
    de fila significa que recibe todas las alertas.
    """

    list_display = ('user', 'notification_type', 'alerts_enabled')
    list_filter = ('notification_type', 'alerts_enabled')
    search_fields = ('user__username',)
    ordering = ('user', 'notification_type')
