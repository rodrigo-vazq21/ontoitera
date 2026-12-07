from django.conf import settings
from django.db import models
from django.utils import timezone

from projects.models import Project, ProjectOntologyFile


class ProjectEditingLock(models.Model):
    """Marca quién está editando la ontología de un proyecto.

    Dentro de un proyecto edita un solo usuario a la vez. El lock se toma
    explícitamente al pasar a modo edición y se sostiene con heartbeats
    mientras el editor esté abierto.

    Vive en esta app y no en `projects` porque su razón de ser es el ciclo de
    trabajo sobre la ontología: es lo que hace verificable la exclusión mutua
    con el cierre de versiones (no se puede cerrar mientras alguien edita, ni
    editar mientras hay un cierre esperando aprobación).
    """
    # OneToOne y no ForeignKey: que sea la base la que garantice que no haya
    # dos locks sobre el mismo proyecto, y no el código que los crea.
    project = models.OneToOneField(
        Project, on_delete=models.CASCADE, related_name="editing_lock"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="editing_locks",
    )
    acquired_at = models.DateTimeField(auto_now_add=True)
    # auto_now: lo único que guarda esta fila es el heartbeat, así que cada
    # save() es por definición una señal de vida.
    last_heartbeat = models.DateTimeField(auto_now=True)
    # La ontología que quien edita está cargando en el gateway, para avisarles a
    # todas las pantallas del proyecto: una grande tarda minutos, y mientras
    # tanto el editor y el grafo esperan sin decir por qué. Vacío si no se carga
    # nada. Se escribe con `update()`, que no toca `last_heartbeat`.
    loading_file = models.CharField(max_length=255, blank=True, default="")
    loading_since = models.DateTimeField(null=True, blank=True)
    # Impide reutilizar el lock mientras espera el descarte posterior al commit.
    revocation_pending = models.BooleanField(default=False)

    class Meta:
        db_table = "project_editing_locks"

    def __str__(self):
        return f"{self.user} editando {self.project}"

    @property
    def is_stale(self):
        """Si dejaron de llegar heartbeats hace mas de EDITING_LOCK_TTL.

        Un lock obsoleto lo puede tomar otro usuario, descartando los cambios
        sin guardar del anterior.

        Returns:
            True si el lock esta vencido y otro lo puede tomar.
        """
        return timezone.now() - self.last_heartbeat > settings.EDITING_LOCK_TTL


class ProjectVersion(models.Model):
    """Una iteracion del trabajo sobre las ontologias de un proyecto.

    Agrupa los commits hechos mientras estuvo abierta. Cerrarla la congela: a
    partir de ahi no recibe mas, y el proyecto sigue en la siguiente.

    Un proyecto tiene a lo sumo una version abierta a la vez.
    """

    project = models.ForeignKey(
        Project, on_delete=models.CASCADE, related_name="versions"
    )
    # Número de iteración: 0 es v0, 1 es v1. Un proyecto arranca en v0 al
    # crearse y pasa a la siguiente al aprobarse el cierre de la actual.
    number = models.PositiveIntegerField()
    version_description = models.TextField(blank=True)
    start_date = models.DateTimeField(auto_now_add=True)
    finish_date = models.DateTimeField(null=True, blank=True)
    finish_request_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requested_version_finishes",
    )
    # Quién aprobó el cierre. Antes solo quedaba como committer del tag anotado
    # de git, o sea fuera de la base.
    finish_approver = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_version_finishes",
    )

    class Meta:
        db_table = "project_versions"
        ordering = ["project", "start_date"]
        constraints = [
            # Esto es porque solo se puede tener una version sin finalizar
            models.UniqueConstraint(
                fields=["project"],
                condition=models.Q(finish_date__isnull=True),
                name="unique_open_version_per_project",
            ),
            models.UniqueConstraint(
                fields=["project", "number"],
                name="unique_version_number_per_project",
            ),
        ]

    def __str__(self):
        return f"{self.project.name} {self.label}"

    @property
    def label(self):
        """Como se nombra la version en la interfaz.

        Returns:
            `v0`, `v1`, `v2`...
        """
        return f"v{self.number}"

    @property
    def is_finished(self):
        """Si la version ya se cerro.

        Una version finalizada es historia: no recibe mas commits.

        Returns:
            True si tiene fecha de cierre.
        """
        return self.finish_date is not None

    @property
    def is_pending_approval(self):
        """Si alguien pidio cerrar la version y todavia no se resolvio.

        Mientras tanto el proyecto no se puede editar: si entraran cambios, lo
        aprobado no seria lo que se reviso.

        Returns:
            True si hay una solicitud sin aprobar ni rechazar.
        """
        return self.finish_request_user_id is not None and self.finish_date is None

    @property
    def is_editable(self):
        """Si la version admite commits nuevos.

        Returns:
            True solo si no esta cerrada ni tiene un cierre pendiente.
        """
        return self.finish_request_user_id is None and self.finish_date is None


class ProjectCommit(models.Model):
    """Un guardado del archivo de ontologia, con su commit real en git.

    Es la fila que le da nombre y orden a un commit: el hash lo identifica en el
    repositorio, y la etiqueta (`v0.3`) es como lo nombra la interfaz.

    Los crea unicamente `versioning.utils.record_ontology_commit`, que es el
    unico lugar donde nace un hash.
    """

    project_version = models.ForeignKey(
        ProjectVersion, on_delete=models.CASCADE, related_name="commits"
    )
    commit_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="commits",
    )
    commit_hash = models.CharField(max_length=64)
    # Posición del commit dentro de su versión: 1, 2, 3...
    sequence = models.PositiveIntegerField()
    # Etiqueta v0.1, v0.2... Se guarda en vez de derivarse de `sequence` porque
    # también existe como tag en el repositorio, y un tag de git es inmutable:
    # si se derivara, cualquier borrado correría las etiquetas y la base
    # dejaría de coincidir con el repositorio.
    label = models.CharField(max_length=20)
    # Archivo .owl que tocó este commit, relativo a la raíz del repositorio. Es
    # el nombre que tenía en ese commit, que es con el que git lo encuentra ahí:
    # si después se renombra, este no cambia.
    ontology_file = models.CharField(max_length=255, blank=True)
    # De qué ontología del proyecto es, a través de sus renombres. Es lo que
    # junta los guardados de una misma ontología. Null en un commit que no es
    # de ninguna, como uno hecho por fuera de la aplicación.
    ontology = models.ForeignKey(
        ProjectOntologyFile,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="commits",
    )
    commit_description = models.TextField(null=True, blank=True)
    creation_date = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "project_commits"
        ordering = ["-creation_date"]
        constraints = [
            models.UniqueConstraint(
                fields=["project_version", "sequence"],
                name="unique_commit_sequence_per_version",
            ),
            models.UniqueConstraint(
                fields=["project_version", "commit_hash"],
                name="unique_commit_hash_per_version",
            ),
        ]

    def __str__(self):
        return f"{self.label} ({self.commit_hash[:8]})"



