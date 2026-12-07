from django.apps import AppConfig
from django.db.models.signals import post_migrate


def _on_post_migrate(sender, **kwargs):
    """Siembra los roles y permisos después de cada migración.

    Enganchado acá y no en un comando aparte para que una base recién migrada
    quede usable sin pasos adicionales: sin roles, nadie puede hacer nada.

    Args:
        sender: la app que terminó de migrar.
        **kwargs: lo que manda la señal, sin uso.
    """
    # Import local (no a nivel de módulo) para evitar tocar modelos
    # antes de que Django termine de cargar todas las apps.
    from .utils import sync_roles_and_permissions
    sync_roles_and_permissions()


class ProjectsConfig(AppConfig):
    name = 'projects'

    def ready(self):
        post_migrate.connect(_on_post_migrate, sender=self)
 