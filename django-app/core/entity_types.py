from django.db import models


class EntityType(models.TextChoices):
    """A qué clase de cosa apunta una referencia genérica.

    Lo usan los modelos que necesitan señalar "cualquier cosa" sin una clave
    foránea por tipo: guardan `entity_type` más `entity_id`, y con eso el
    frontend sabe a qué pantalla llevar.

    Es un catálogo cerrado a propósito. Agregar un tipo obliga a editar esta
    clase, y está bien: quien lo consuma —notificaciones, auditoría, la
    interfaz— necesita código nuevo igual para saber qué hacer con él.

    Distinto de `core.ontology_entities.OntologyEntityType`, que nombra
    artefactos OWL. Este nombra destinos navegables de la aplicación.
    """

    PROJECT = "PROJECT", "Proyecto"
    USER = "USER", "Usuario"
