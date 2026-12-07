import shutil

from django.apps import AppConfig
from django.db import transaction
from django.db.models.signals import post_delete, post_save


def _remove_project_storage(sender, instance, **kwargs):
    """Al borrar un proyecto se van también sus documentos y resultados.

    Las filas se borran en cascada; los archivos están en la carpeta del
    enriquecimiento, fuera de la base, y hay que borrarlos aparte.
    """
    from .services import storage_root

    shutil.rmtree(storage_root() / str(instance.pk), ignore_errors=True)


def _prune_after_commit(sender, instance, created, **kwargs):
    """Un commit nuevo de una ontología deja sin uso los resultados que partían
    de uno anterior (ver `services.prune_after_commit`).

    Recién cuando la transacción se confirma: si el commit se deshace, esos
    resultados se pueden seguir cargando.
    """
    if not created or not instance.ontology_file:
        return
    from .services import prune_after_commit

    project_id = instance.project_version.project_id
    ontology_file = instance.ontology_file
    transaction.on_commit(lambda: prune_after_commit(project_id, ontology_file))


class EnrichmentConfig(AppConfig):
    name = 'enrichment'

    def ready(self):
        from projects.models import Project
        from versioning.models import ProjectCommit

        post_delete.connect(
            _remove_project_storage, sender=Project, dispatch_uid='enrichment-project-storage')
        post_save.connect(
            _prune_after_commit, sender=ProjectCommit, dispatch_uid='enrichment-prune-after-commit')
