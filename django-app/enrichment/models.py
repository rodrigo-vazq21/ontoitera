from django.conf import settings
from django.db import models
from django.db.models.functions import Lower

from projects.models import Project


class EnrichmentSession(models.Model):
    """Una sesión del modo iterativo: lo que la API acumuló sobre una ontología.

    El modo iterativo existe para no esperar ~12 minutos por cada cambio chico:
    se entrena una vez (`train`) con la mayoría del corpus y después se piden
    propuestas (`suggest`) sobre esa misma sesión, sumando documentos si hace
    falta. La sesión vive del lado de la API; esta fila es la referencia que
    guarda el proyecto, y de qué ontología partió.

    Una sesión está atada a la ontología que se le dio al entrenarla (el commit
    `base_commit_hash`). Si esa ontología cambia en el proyecto, lo que la API
    acumuló parte de un estado que ya no existe: se entrena otra.
    """

    class Status(models.TextChoices):
        TRAINING = 'training', 'Entrenando'
        READY = 'ready', 'Lista'
        FAILED = 'failed', 'Falló'

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name='enrichment_sessions',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.TRAINING)
    ontology_file = models.CharField(max_length=255)
    # El commit de la ontología del que partió (ver `EnrichmentRun`).
    base_commit_hash = models.CharField(max_length=64, blank=True)
    api_session_id = models.CharField(max_length=100, blank=True)
    # Los documentos con los que se entrenó, acumulados entre corridas.
    corpus_files = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at', '-id']

    def __str__(self):
        return f'Sesión #{self.pk} de {self.project_id} ({self.status})'


class EnrichmentRun(models.Model):
    """Una corrida de enriquecimiento contra la API de onto-pipeline.

    Una corrida tarda minutos (la API la ejecuta como un job), así que no puede
    vivir en la memoria de un pedido HTTP ni en el estado de la pantalla: si la
    persona cierra la pestaña tiene que poder volver y encontrarla donde quedó.
    Esta fila es ese lugar. Además deja asentado quién enriqueció qué, con qué
    documentos y cuándo, que es parte de la trazabilidad del proyecto.

    Ciclo de vida:

        RUNNING  la API todavía trabaja (en cola o corriendo).
        READY    la API terminó y su resultado ya está guardado acá. Todavía no
                 se tocó la ontología del proyecto.
        DONE     terminó una corrida que no devuelve ontología (entrenar una
                 sesión): no hay nada que cargar en el editor.
        APPLIED  el resultado se cargó en el editor. Sigue sin guardarse: eso
                 pasa recién cuando la persona guarda desde el editor. Mientras
                 tanto se puede revisar sugerencia por sugerencia y rechazar
                 las que no sirvan (ver services.review).
        SAVED    lo cargado se guardó: `saved_commit` es el commit, y `review`
                 dice cuántas sugerencias se aceptaron y cuántas se rechazaron.
        DISCARDED lo cargado no llegó a guardarse: se descartó (o se
                 rechazaron todas las sugerencias).
        FAILED   algo falló; `error` dice qué.

    Lo que tarda de este lado (convertir la ontología, subirla, bajar y
    convertir el resultado, cargarlo en el editor) corre en segundo plano y no
    dentro del pedido que lo dispara: sobre go-basic son minutos, y un pedido
    HTTP que tarda eso se corta. Mientras corre, `phase` dice qué se está
    haciendo y `phase_since` es el último latido del hilo que lo hace: si deja
    de latir, el proceso murió y la próxima consulta lo retoma o lo da por
    perdido.

    Cargar en el editor es la única fase que no ocurre en curso: la corrida ya
    tiene su resultado (READY, o DISCARDED si se vuelve a cargar) y lo sigue
    teniendo mientras dura la fase. Si la carga no sale, el motivo queda en
    `load_error` y la corrida sigue como estaba.
    """

    class Status(models.TextChoices):
        RUNNING = 'running', 'En curso'
        READY = 'ready', 'Resultado listo'
        APPLIED = 'applied', 'Cargado en el editor'
        FAILED = 'failed', 'Falló'
        DONE = 'done', 'Completada'
        SAVED = 'saved', 'Guardado'
        DISCARDED = 'discarded', 'Descartado'

    class Phase(models.TextChoices):
        NONE = '', 'Sin trabajo local'
        DISPATCHING = 'dispatching', 'Preparando y subiendo'
        FINISHING = 'finishing', 'Bajando el resultado'
        LOADING = 'loading', 'Cargando en el editor'

    class Mode(models.TextChoices):
        ONE_SHOT = 'one_shot', 'Rápido (one-shot)'
        # Iterativo: entrenar acumula corpus en una sesión; sugerir propone una
        # ontología sobre lo acumulado.
        TRAIN = 'train', 'Entrenar sesión'
        SUGGEST = 'suggest', 'Sugerir sobre sesión'

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name='enrichment_runs',
    )
    started_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    session = models.ForeignKey(
        EnrichmentSession,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='runs',
    )
    mode = models.CharField(
        max_length=20, choices=Mode.choices, default=Mode.ONE_SHOT)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.RUNNING)

    # La ontología del proyecto que se envió, y de qué commit. El commit es lo
    # que permite saber, al cargar el resultado, si esa ontología cambió desde
    # entonces: cargarlo encima pisaría trabajo que la API nunca vio.
    #
    # Se compara el commit y no los bytes del archivo: el mismo contenido puede
    # quedar escrito distinto (git en Windows, con `core.autocrlf`, restaura los
    # archivos con CRLF) sin que nadie lo haya cambiado.
    ontology_file = models.CharField(max_length=255)
    base_commit_hash = models.CharField(max_length=64, blank=True)
    # Los nombres de los documentos que se mandaron en esta corrida, y de cada
    # uno su tamaño y su hash (`corpus`): el nombre solo no alcanza para saber
    # qué se mandó si después alguien borra el documento y sube otro igual de
    # nombre. Es lo que registra la auditoría.
    corpus_files = models.JSONField(default=list)
    corpus = models.JSONField(default=list, blank=True)
    # Declarados manualmente para trazabilidad; no configuran la API.
    model_name = models.TextField(blank=True, default='')
    model_parameters = models.TextField(blank=True, default='')

    # Cómo se llama la corrida del otro lado.
    api_upload_id = models.CharField(max_length=100, blank=True)
    api_job_id = models.CharField(max_length=100, blank=True)
    api_session_id = models.CharField(max_length=100, blank=True)

    # Lo último que dijo el worker de la API, y por qué falló si falló.
    progress = models.TextField(blank=True)
    error = models.TextField(blank=True)
    # Por qué no salió el último intento de cargar el resultado en el editor.
    # La corrida no falló: su resultado sigue ahí y se puede volver a cargar.
    load_error = models.TextField(blank=True)

    # Dónde quedó guardado lo que devolvió la API, relativo a la carpeta de
    # enriquecimiento (ver services.storage_root).
    result_file = models.CharField(max_length=255, blank=True)

    # Trabajo de este lado en segundo plano; ver el docstring de la clase.
    phase = models.CharField(max_length=20, choices=Phase.choices, blank=True, default='')
    phase_since = models.DateTimeField(null=True, blank=True)

    # Lo último que dijo la API de cuánto lleva y cuánto le falta al job
    # (`JobOut.timing`): el tiempo transcurrido, la etapa en curso con sus
    # unidades y una estimación del total. Solo mientras corre.
    timing = models.JSONField(default=dict, blank=True)

    # Lo que la API dijo de su resultado: huecos, clases nuevas, advertencias.
    summary = models.JSONField(default=dict, blank=True)
    # Lo que cambió en la ontología del proyecto al cargar el resultado, contado
    # contra el último guardado. Es lo que se le atribuye a la API: al cargarlo
    # no puede haber ninguna otra edición pendiente (ver services.apply_run).
    changes = models.JSONField(default=dict, blank=True)

    # El último commit de la ontología cuando se cargó el resultado. Las
    # sugerencias se miden contra ese estado: si después se commitea esa
    # ontología por otro camino (una restauración, por ejemplo), la revisión ya
    # no corresponde.
    applied_base_commit = models.ForeignKey(
        'versioning.ProjectCommit',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    # El commit con el que se guardó lo cargado, y cómo quedó la revisión.
    saved_commit = models.ForeignKey(
        'versioning.ProjectCommit',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='enrichment_runs',
    )
    review = models.JSONField(default=dict, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    applied_at = models.DateTimeField(null=True, blank=True)
    applied_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )

    class Meta:
        ordering = ['-created_at', '-id']

    def __str__(self):
        return f'Enriquecimiento #{self.pk} de {self.project_id} ({self.status})'


class CorpusDocument(models.Model):
    """Un documento del corpus de un proyecto.

    Los documentos que se suben para enriquecer quedan guardados en el
    proyecto, y se eligen de esta biblioteca en cada corrida: no hace falta
    volver a subirlos. El archivo vive en la carpeta del enriquecimiento
    (`services.corpus_path`), fuera del repositorio de ontologías.

    El nombre es único dentro del proyecto (sin distinguir mayúsculas): es como
    la persona reconoce un documento, y es lo que la API recibe y lo que queda en
    la auditoría.
    """

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name='corpus_documents',
    )
    name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name', 'id']
        constraints = [
            models.UniqueConstraint(
                Lower('name'), 'project',
                name='unique_corpus_document_name_per_project',
            ),
        ]

    def __str__(self):
        return f'{self.name} ({self.project_id})'
