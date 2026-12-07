from django.apps import AppConfig


class AuditConfig(AppConfig):
    # Tipo de clave primaria por defecto para todos los modelos de esta app
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'audit'
    verbose_name = 'Auditoría'
