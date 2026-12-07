from django.db import models
from django.conf import settings

from core.ontology_entities import OntologyEntityType
from projects.models import Project  # Importación del modelo Project para la relación de clave foránea

# ---------------------------------------------------------------------------
# Registro general de auditoría
# ---------------------------------------------------------------------------

class AuditLog(models.Model):
    """
    Registro centralizado de todas las acciones relevantes del sistema.

    Cada vez que un usuario (o el propio sistema) realiza una operación
    significativa se crea una fila aquí, indicando quién actuó, cuándo,
    qué acción ejecutó y sobre qué entidad.  El campo `metadata` permite
    adjuntar información extra sin alterar el esquema.
    """

    # ------------------------------------------------------------------
    # Catálogo de acciones registrables
    # ------------------------------------------------------------------
    class Action(models.TextChoices):
        CREATE       = 'CREATE',  'Crear'
        UPDATE       = 'UPDATE',  'Actualizar'
        DELETE       = 'DELETE',  'Eliminar'
        LOGIN        = 'LOGIN',   'Iniciar sesión'
        LOGIN_FAILED = 'LOGIN_FAILED', 'Intento de inicio de sesión fallido'
        LOGOUT       = 'LOGOUT',  'Cerrar sesión'
        OTHER        = 'OTHER',   'Otro'

    # ------------------------------------------------------------------
    # Campos del modelo
    # ------------------------------------------------------------------

    # Usuario que originó la acción; NULL indica acción del sistema
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='audit_logs',
        verbose_name='usuario',
    )

    # Momento exacto en que ocurrió la acción (se asigna automáticamente)
    timestamp = models.DateTimeField(
        auto_now_add=True,
        verbose_name='fecha y hora',
    )

    # Tipo de operación realizada
    action = models.CharField(
        max_length=20,
        choices=Action.choices,
        verbose_name='acción',
    )

    # Descripción legible de lo ocurrido
    description = models.TextField(verbose_name='descripción')

    # Datos adicionales en formato libre (parámetros, IP, headers, etc.)
    metadata = models.JSONField(
        null=True,
        blank=True,
        verbose_name='metadatos',
    )

    # ------------------------------------------------------------------
    # Configuración del modelo
    # ------------------------------------------------------------------
    class Meta:
        db_table = 'audit_log'
        ordering = ['-timestamp']
        verbose_name = 'Registro de auditoría'
        verbose_name_plural = 'Registros de auditoría'
        indexes = [
            # Consultas frecuentes: historial de un usuario en un periodo
            models.Index(fields=['user', 'timestamp'], name='auditlog_user_ts_idx'),
            # Filtrado por tipo de acción
            models.Index(fields=['action'], name='auditlog_action_idx'),
        ]

    def __str__(self):
        actor = self.user.get_username() if self.user_id else 'Sistema'
        return f'[{self.timestamp}] {actor} — {self.action}'


# ---------------------------------------------------------------------------
# Auditoría del historial de proyectos
# ---------------------------------------------------------------------------

class ProjectHistory(models.Model):
    """
    Entrada de historial de auditoría asociada a un proyecto.

    A diferencia de `AuditLog` (auditoría forense de todo el sistema, visible
    solo para administradores), este historial está pensado para que lo vean
    los miembros del proyecto y para ser interactivo: `event_type` clasifica
    el evento y el par (`target_type`, `target_id`) indica a qué entidad
    redirige la interfaz al mostrar el cambio.

    No siempre corresponde a un commit real: `project_commit` es nulo cuando
    la entrada documenta un evento sin cambios materializados en el
    archivo OWL (p. ej. el rechazo de una sugerencia de IA), y apunta al
    `versioning.ProjectCommit` cuando sí se generó un commit. Los cambios
    detallados de ese commit se almacenan en `ProjectCommitChange`, que solo
    existe cuando hay un `project_commit` asociado.

    Este historial es autónomo: no genera registros en `AuditLog` (que queda
    reservado para acciones del sistema como inicio/cierre de sesión y registro
    de cuentas). Todo el historial de un proyecto vive en este modelo y en
    `ProjectCommitChange`.
    """

    # ------------------------------------------------------------------
    # Catálogo de tipos de evento
    # ------------------------------------------------------------------
    class EventType(models.TextChoices):
        PROJECT_CREATED  = 'PROJECT_CREATED',  'Proyecto creado'
        PROJECT_UPDATED  = 'PROJECT_UPDATED',  'Proyecto actualizado'
        PROJECT_DELETED  = 'PROJECT_DELETED',  'Proyecto eliminado'
        MEMBER_ADDED     = 'MEMBER_ADDED',     'Miembro agregado'
        MEMBER_REMOVED   = 'MEMBER_REMOVED',   'Miembro eliminado'
        ROLES_CHANGED    = 'ROLES_CHANGED',    'Roles actualizados'
        APPROVER_CHANGED = 'APPROVER_CHANGED', 'Aprobador de versiones actualizado'
        COMMIT           = 'COMMIT',           'Edición de ontología'
        ONTOLOGY_SELECTED = 'ONTOLOGY_SELECTED', 'Ontología seleccionada'
        ONTOLOGY_REVERTED = 'ONTOLOGY_REVERTED', 'Ontología restaurada'
        ONTOLOGY_CREATED = 'ONTOLOGY_CREATED', 'Ontología creada'
        ONTOLOGY_RENAMED = 'ONTOLOGY_RENAMED', 'Ontología renombrada'
        ONTOLOGY_DELETED = 'ONTOLOGY_DELETED', 'Ontología eliminada'
        VERSION_FINISH_REQUESTED = 'VERSION_FINISH_REQUESTED', 'Cierre de versión solicitado'
        VERSION_FINISH_APPROVED  = 'VERSION_FINISH_APPROVED',  'Cierre de versión aprobado'
        VERSION_FINISH_REJECTED  = 'VERSION_FINISH_REJECTED',  'Cierre de versión rechazado'
        OTHER            = 'OTHER',            'Otro'

    # Proyecto al que pertenece la entrada
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        verbose_name='proyecto',
    )

    # Tipo de evento; discrimina el historial y decide el redirect en la interfaz
    event_type = models.CharField(
        max_length=30,
        choices=EventType.choices,
        verbose_name='tipo de evento',
    )

    # Usuario que originó el cambio; NULL si fue una acción automatizada
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='project_history_entries',
        verbose_name='usuario',
    )

    # Commit asociado; nulo si la entrada no corresponde a un commit real.
    #
    # Antes era el hash suelto, que duplicaba lo que `ProjectCommit` ya guarda
    # (etiqueta v0.x, autor, archivo .owl, fecha) y obligaba a buscar por texto
    # para llegar a esos datos.
    #
    # OneToOne y no ForeignKey a secas: un commit tiene a lo sumo una entrada de
    # historial, que es lo que el `unique=True` del hash ya garantizaba.
    #
    # Referencia por string para no cerrar el ciclo audit <-> versioning.
    project_commit = models.OneToOneField(
        'versioning.ProjectCommit',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='history_entry',
        verbose_name='commit',
    )

    # Fecha y hora oficial del evento (puede diferir de la creación del registro)
    recorded_at = models.DateTimeField(verbose_name='fecha del registro')

    # Mensaje corto que describe el evento o cambio
    message = models.TextField(verbose_name='mensaje')

    # Justificación extendida o referencia a un ticket / solicitud de cambio
    justification = models.TextField(
        blank=True,
        verbose_name='justificación',
    )

    # Entidad a la que redirige la interfaz al mostrar el evento (p. ej.
    # 'Project', 'ProjectMember'). Vacío si el evento no tiene un destino
    # navegable.
    target_type = models.CharField(
        max_length=100,
        blank=True,
        verbose_name='tipo de destino',
    )
    target_id = models.CharField(
        max_length=100,
        blank=True,
        verbose_name='ID de destino',
    )

    # Datos estructurados del evento para mostrar en el historial (p. ej.
    # valores previos/nuevos de una edición, roles anteriores/nuevos). Libre.
    metadata = models.JSONField(
        null=True,
        blank=True,
        verbose_name='metadatos',
    )

    # ------------------------------------------------------------------
    class Meta:
        db_table = 'audit_project_history'
        ordering = ['-recorded_at']
        verbose_name = 'Historial de proyecto'
        verbose_name_plural = 'Historial de proyectos'
        indexes = [
            # Historial cronológico por proyecto
            models.Index(fields=['project', 'recorded_at'], name='projhist_proj_ts_idx'),
            # Filtrado del timeline por tipo de evento dentro de un proyecto
            models.Index(fields=['project', 'event_type'], name='projhist_proj_type_idx'),
            # Entradas registradas por un usuario en el tiempo
            models.Index(fields=['user', 'recorded_at'], name='projhist_user_ts_idx'),
        ]

    def __str__(self):
        if self.project_commit_id:
            return f'{self.project_commit.label} — {self.project.name}'
        return f'[{self.recorded_at}] {self.project.name} — {self.message[:40]}'


class ProjectCommitChange(models.Model):
    """
    Detalle de un cambio individual dentro de un commit real de proyecto.

    Cada fila representa un axioma que entró o salió. Solo existe cuando la
    entrada de `ProjectHistory` asociada tiene `project_commit`: las entradas de
    historial sin commit no tienen cambios detallados.

    Cada fila lleva las dos caras del cambio, y sirven para cosas distintas:
    `canonical_axiom` es la identidad del axioma, comparable entre commits, y
    `value` es cómo se presentó cuando ocurrió.
    """

    # ------------------------------------------------------------------
    # Catálogo de tipos de cambio
    # ------------------------------------------------------------------
    class ChangeType(models.TextChoices):
        ADDED    = 'ADDED',    'Agregado'
        MODIFIED = 'MODIFIED', 'Modificado'
        DELETED  = 'DELETED',  'Eliminado'
        RENAMED  = 'RENAMED',  'Renombrado'
        MOVED    = 'MOVED',    'Movido'
        IMPORTED = 'IMPORTED', 'Importado'
        # Dos entidades que pasaron a ser una.
        MERGED   = 'MERGED',   'Fusionado'

    # El `value.type` de las filas que agrupan una operación: no describen un
    # cambio propio sino que juntan a sus hijas. Ver `parent`.
    GROUP_VALUE_TYPES = ('NamespaceChange', 'Merge', 'AnnotationEdit', 'AxiomAnnotationEdit')

    # ------------------------------------------------------------------
    # Campos del modelo
    # ------------------------------------------------------------------

    # Entrada de historial (commit) a la que pertenece este cambio
    project_history = models.ForeignKey(
        ProjectHistory,
        on_delete=models.CASCADE,
        related_name='changes',
        verbose_name='historial de proyecto',
    )

    # Naturaleza de la operación realizada sobre la entidad
    change_type = models.CharField(
        max_length=20,
        choices=ChangeType.choices,
        verbose_name='tipo de cambio',
    )

    # Tipo de artefacto modificado
    entity_type = models.CharField(
        max_length=100,
        choices=OntologyEntityType.choices,
        verbose_name='tipo de entidad',
    )

    # Nombre o IRI de la entidad afectada.
    #
    # Mil caracteres y no 255: una IRI puede pasar los 255, y una fila que no
    # entraba hacía fallar el guardado entero. Igual se recorta al escribir
    # (`audit.utils.fit_entity_name`), porque es lo que se muestra y se busca,
    # no la identidad del cambio, que es `canonical_axiom`.
    entity_name = models.CharField(
        max_length=1000,
        verbose_name='nombre de entidad',
    )

    # El axioma en sintaxis funcional con las IRIs enteras, tal como lo escribe
    # `ProjectOntology.canonicalAxiom`.
    #
    # Es lo que permite decir si el axioma que entró en un commit es el mismo
    # que salió en otro, que es de lo que depende poder reconstruir a qué estado
    # volver sin abrir las dos ontologías.
    #
    # Vacío en los cambios que no son axiomas: importar un archivo, o los
    # eventos de proyecto.
    canonical_axiom = models.TextField(
        blank=True,
        default='',
        verbose_name='axioma en forma canónica',
    )

    # Cómo se presentó el cambio: el tipo de axioma, con qué editor se muestra,
    # y su texto Manchester o sus campos estructurados.
    #
    # El Manchester va con las IRIs enteras, y el nombre de cada entidad se
    # resuelve al mostrarlo. Antes se guardaba ya resuelto, para que la historia
    # dijera lo que se veía entonces; el efecto era que el texto quedaba
    # congelado con el modo de nombre de ese momento, y el historial de una clase
    # mostraba `BaseDaPizza` mientras el árbol, con el mismo modo, mostraba
    # `PizzaBase`. Se prefirió que toda la aplicación diga lo mismo.
    #
    # Las filas anteriores a ese cambio tienen el texto ya resuelto y no hay de
    # dónde sacarles la IRI, así que siguen mostrando el nombre de su momento.
    # Quien las muestra tolera las dos formas: acortar un texto sin IRIs no lo
    # toca.
    #
    # Una sola columna y no el par anterior/nuevo: en OWL no existe modificar
    # —cada edición es un axioma que sale y otro que entra, cada uno en su
    # fila—, así que nunca hubo una fila con los dos lados llenos. Cuál de los
    # dos era lo decía `change_type`, que lo sigue diciendo.
    value = models.JSONField(
        null=True,
        blank=True,
        verbose_name='valor',
    )

    # La operación de la que forma parte este cambio, si fue parte de una.
    #
    # Mudar un espacio de nombres son cientos de renombres, y una fusión, decenas
    # de axiomas que se movieron. Listados sueltos no dicen qué se hizo: el
    # historial muestra la fila de la operación y sus hijas se ven al entrar.
    #
    # Las hijas son las mismas filas de siempre, con todo lo que hace falta para
    # restaurar. La fila padre no describe ningún cambio propio —es solo la
    # carpeta— y quien compone una restauración la saltea.
    parent = models.ForeignKey(
        'self',
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='children',
        verbose_name='operación',
    )

    @property
    def is_group(self):
        """Si es la fila de una operación y no un cambio en sí."""
        return (self.value or {}).get('type') in self.GROUP_VALUE_TYPES

    # ------------------------------------------------------------------
    class Meta:
        db_table = 'audit_project_commit_change'
        # Los cambios se muestran en orden de inserción (secuencial al commit)
        ordering = ['id']
        verbose_name = 'Cambio de commit'
        verbose_name_plural = 'Cambios de commit'
        indexes = [
            # Filtrado de cambios por tipo dentro de un commit
            models.Index(fields=['project_history', 'change_type'], name='projchange_hist_type_idx'),
            # Historial de una entidad específica a lo largo de todos los commits
            models.Index(fields=['entity_type', 'entity_name'], name='projchange_entity_idx'),
        ]

    def __str__(self):
        return f'{self.change_type} {self.entity_type}: {self.entity_name}'
