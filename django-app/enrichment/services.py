"""Enriquecer la ontología de un proyecto con la API de onto-pipeline.

El recorrido completo, que se reparte entre varios pedidos porque la API tarda
minutos:

    1. `start_run`    valida, registra la corrida y, en segundo plano, convierte
                      la ontología, la sube con el corpus y encola el job.
                      (Modo iterativo: `start_train` entrena una sesión y
                      `start_suggest` pide propuestas sobre ella.)
    2. `refresh_run`  (en cada consulta de la pantalla) le pregunta a la API
                      cómo va y, cuando termina, baja y convierte el resultado
                      en segundo plano.
    3. `apply_run`    carga ese resultado como la ontología actual del editor y
                      anota, axioma por axioma, qué sugirió la API.
    4. `review` /     la persona revisa en el editor lo que sugirió la API y
       `review_action` rechaza (o vuelve a aceptar) lo que quiera.
    5. Guardar        lo hace el editor (`editor.views.save_ontology`), que
                      commitea y audita como con cualquier otra edición; con
                      `attribute_changes` cada cambio del commit queda marcado
                      como sugerido por la API o hecho por la persona.

Por qué cargar el resultado "como si fuera la ontología actual" alcanza para que
guardar funcione: `apply_run` deja el archivo del proyecto con el contenido
enriquecido y el árbol de git con cambios sin commitear. Para el editor eso es
lo mismo que un trabajo anterior que quedó sin guardar.

**Lo pesado va en segundo plano.** Convertir go-basic a Turtle, subirla, bajar el
TriG y convertirlo a RDF/XML son minutos, más de lo que aguanta un pedido HTTP.
Por eso la consulta de una corrida contesta en el acto con la fase en la que
está el trabajo, y el trabajo corre en un hilo aparte.
"""

import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import threading
from collections import Counter
from datetime import timedelta
from pathlib import Path
from typing import NamedTuple

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import close_old_connections, connection, transaction
from django.utils import timezone

from core.fsutils import STAGED_UPLOAD_NAME
from editor import change_descriptors
from editor import utils as owl_utils
from ontoitera.owl_gateway import UNAVAILABLE_MESSAGE, forget_project, log_unavailable
from projects.utils import project_lock
from versioning import editing
from versioning import repository
from versioning import utils as versioning_utils

from . import client
from .models import CorpusDocument, EnrichmentRun, EnrichmentSession


logger = logging.getLogger(__name__)


# Cómo se arma un upload según la API: cada archivo va con su rol en el pedido
# (`ontology` o `corpus`), no en el nombre. La ontología viaja como Turtle; su
# nombre es el del archivo del proyecto con extensión `.ttl`, que es lo que la
# API mira para saber el formato. `ONTOLOGY_UPLOAD_NAME` es el nombre del
# Turtle mientras se prepara en la carpeta de la corrida.
ONTOLOGY_UPLOAD_NAME = 'ontology.ttl'

# El corpus que se acepta: los formatos que la API lee de forma confiable.
ALLOWED_CORPUS_EXTENSIONS = ('.pdf', '.txt')
MAX_CORPUS_FILES = 50
MAX_CORPUS_FILE_BYTES = 50 * 1024 * 1024

# De a cuánto se copian y se hashean los archivos: ninguno se lee entero.
COPY_CHUNK_BYTES = 1024 * 1024


class CorpusFile(NamedTuple):
    """Un documento del corpus listo para mandar: su nombre y dónde está.

    Viaja la ruta y no el contenido. Con 50 documentos de 50 MB, leerlos para
    empezar una corrida eran 2,5 GB en un proceso del servidor, retenidos en el
    hilo durante toda la subida.

    Attributes:
        name: el nombre con que lo reconoce la persona y lo recibe la API.
        path: el archivo en la biblioteca.
        size: su tamaño en bytes.
        sha256: su hash, calculado al subirlo.
    """

    name: str
    path: Path
    size: int
    sha256: str

# Cada cuánto late el hilo que trabaja en segundo plano, y cuánto sin latir se
# toma como que murió (el proceso se reinició, por ejemplo).
HEARTBEAT_S = 15
HEARTBEAT_STALE = timedelta(minutes=2)

# Cuántas sugerencias rechazadas se describen en la auditoría del guardado. Las
# cuentas van enteras; el detalle tiene tope para que una revisión de miles de
# axiomas no infle la fila de historial.
REJECTED_DETAIL_LIMIT = 500


class EnrichmentRefused(Exception):
    """No se puede hacer lo pedido, y la persona tiene algo que resolver.

    Attributes:
        message: qué pasó, para mostrarlo.
        code: identificador estable para que la pantalla distinga el caso sin
            depender del texto.
        status: código HTTP que corresponde.
    """

    def __init__(self, message, code, status=409):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status


# ---------------------------------------------------------------------------
# Almacenamiento del resultado
# ---------------------------------------------------------------------------


def storage_root():
    """Carpeta donde se guarda lo que devuelve la API.

    Va fuera de los repositorios de ontologías: cada carpeta de proyecto es un
    repositorio git, y un archivo suelto ahí adentro contaría como cambio sin
    guardar.

    Returns:
        La ruta, exista o no.
    """
    configured = settings.ENRICHMENT_STORAGE_ROOT
    if configured:
        return Path(configured)
    return Path(settings.ONTOLOGY_REPOS_ROOT).parent / 'enrichment'


def _run_dir(run):
    return storage_root() / str(run.project_id) / str(run.pk)


# Cómo se llama el resultado de la API dentro de la carpeta de la corrida.
RESULT_TRIG_NAME = 'result.trig'


def _result_trig_path(run):
    return _run_dir(run) / RESULT_TRIG_NAME


def _converted_path(run):
    return _run_dir(run) / 'result.rdf'


def _base_copy_path(run):
    """La copia de la ontología tal como se envió, mientras se prepara el envío."""
    return _run_dir(run) / 'base.owl'


def _suggestions_path(run):
    return _run_dir(run) / 'suggestions.json'


def _remove_quietly(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
    except OSError:
        logger.warning('No se pudo borrar %s', path, exc_info=True)


# ---------------------------------------------------------------------------
# Qué se conserva de cada corrida
# ---------------------------------------------------------------------------
#
# Cada archivo de una corrida se borra apenas deja de hacer falta, si lo que
# tiene se puede recuperar de otro lado. Sobre go-basic son cientos de MB por
# corrida, y el respaldo diario los copiaba todos.
#
# - result.trig (lo que devolvió la API): solo sirve para convertirlo. Una vez
#   convertido, sus triples están en result.rdf, y el original queda en el
#   almacén de la API (`summary.file`). Se conserva si la conversión falló, para
#   reintentarla sin pagar otra corrida.
# - result.rdf (el convertido): para cargar el resultado en el editor, la
#   primera vez o de nuevo tras descartarlo. Deja de servir al guardarse (lo
#   aceptado queda en el commit y lo rechazado en la auditoría) o cuando la
#   ontología tiene un commit posterior al que se envió: cargarlo se rechaza
#   desde entonces para siempre.
# - suggestions.json (lo sugerido, axioma por axioma): mientras está cargado sin
#   guardar, para la revisión y para atribuir cada cambio al guardar. Guardado,
#   la auditoría ya tiene todo eso; descartado, se recalcula si se vuelve a
#   cargar.


def _base_superseded(project, ontology_file, base_commit_hash):
    """Si la ontología de la que partió una corrida ya tiene un commit posterior.

    A diferencia de `ontology_changed_since`, no mira los cambios sin guardar:
    esos se pueden descartar, y la base vuelve a servir. Un commit no.

    Returns:
        True si el archivo ya no está o su último commit es otro.
    """
    if not os.path.isfile(owl_utils.get_project_file_path(project.id, ontology_file)):
        return True
    return repository.last_commit_touching(project, ontology_file) != base_commit_hash


def prune_run_files(run, superseded=None):
    """Borra los archivos de una corrida que ya no hacen falta (ver arriba).

    Args:
        run: la corrida.
        superseded: si la ontología de la que partió ya tiene un commit
            posterior. Sin el dato, se averigua.

    Returns:
        Cuántos bytes se liberaron.
    """
    directory = _run_dir(run)
    # Lo que está en curso todavía escribe en la carpeta.
    if (
        run.status == EnrichmentRun.Status.RUNNING
        or run.phase != EnrichmentRun.Phase.NONE
        or not directory.is_dir()
    ):
        return 0
    if superseded is None:
        superseded = _base_superseded(run.project, run.ontology_file, run.base_commit_hash)

    keep = set()
    if not superseded:
        if run.status in (
            EnrichmentRun.Status.READY, EnrichmentRun.Status.APPLIED, EnrichmentRun.Status.DISCARDED,
        ):
            keep.add(_converted_path(run))
        if run.status == EnrichmentRun.Status.FAILED:
            keep.add(_result_trig_path(run))
    if run.status == EnrichmentRun.Status.APPLIED:
        keep.add(_suggestions_path(run))

    freed = 0
    for path in (_result_trig_path(run), _converted_path(run), _suggestions_path(run)):
        if path in keep or not path.is_file():
            continue
        size = path.stat().st_size
        _remove_quietly(path)
        if not path.exists():
            freed += size

    # Sin el TriG ya no hay conversión que reintentar.
    if run.result_file and not _result_trig_path(run).exists():
        EnrichmentRun.objects.filter(pk=run.pk).update(result_file='')
        run.result_file = ''
    try:
        directory.rmdir()  # solo si quedó vacía
    except OSError:
        pass
    return freed


def prune_project_files(project, ontology_file=None):
    """`prune_run_files` sobre las corridas de un proyecto que tienen archivos.

    Args:
        project: el proyecto.
        ontology_file: solo las de esa ontología; sin él, todas.

    Returns:
        Cuántos bytes se liberaron.
    """
    root = storage_root() / str(project.pk)
    if not root.is_dir():
        return 0
    # La carpeta del corpus no es de una corrida: no tiene nombre numérico.
    run_ids = [int(entry.name) for entry in root.iterdir() if entry.is_dir() and entry.name.isdigit()]
    runs = EnrichmentRun.objects.filter(project=project, pk__in=run_ids).select_related('project')
    if ontology_file:
        runs = runs.filter(ontology_file=ontology_file)

    # El último commit de cada ontología se pregunta una vez, no por corrida.
    last_commits = {}
    freed = 0
    for run in runs:
        if run.ontology_file not in last_commits:
            path = owl_utils.get_project_file_path(project.id, run.ontology_file)
            last_commits[run.ontology_file] = (
                repository.last_commit_touching(project, run.ontology_file)
                if os.path.isfile(path) else None
            )
        last = last_commits[run.ontology_file]
        freed += prune_run_files(run, superseded=last is None or last != run.base_commit_hash)
    return freed


# ---------------------------------------------------------------------------
# Segundo plano
# ---------------------------------------------------------------------------


def _background_enabled():
    """Si el trabajo pesado corre en un hilo aparte.

    En la suite corre en el mismo pedido: un hilo usa otra conexión a la base y
    no vería los datos de un test, que viven en una transacción sin commitear.
    """
    return getattr(settings, 'ENRICHMENT_BACKGROUND', True)


def _in_background(name, target, *args):
    """Corre `target(*args)` en un hilo, o en el acto si no hay segundo plano.

    En el hilo se cierra la conexión a la base al terminar: Django abre una por
    hilo y no la recicla sola fuera de un pedido.
    """
    if not _background_enabled():
        target(*args)
        return

    def runner():
        close_old_connections()
        try:
            target(*args)
        except Exception:
            logger.exception('Falló la tarea de enriquecimiento %s', name)
        finally:
            connection.close()

    threading.Thread(target=runner, name=name, daemon=True).start()


class _Heartbeat:
    """Mantiene al día `phase_since` mientras dura un trabajo en segundo plano.

    Es lo que distingue un trabajo largo de uno muerto: si el proceso se
    reinició a mitad de camino, el latido se corta y la próxima consulta lo
    nota (ver `_phase_is_stale`). Sin segundo plano no hace nada.
    """

    def __init__(self, run_id):
        self.run_id = run_id
        self._stop = threading.Event()
        self._thread = None

    def __enter__(self):
        if _background_enabled():
            self._thread = threading.Thread(
                target=self._beat, name=f'enrichment-heartbeat-{self.run_id}', daemon=True)
            self._thread.start()
        return self

    def __exit__(self, *exc):
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
        return False

    def _beat(self):
        try:
            while not self._stop.wait(HEARTBEAT_S):
                EnrichmentRun.objects.filter(pk=self.run_id).exclude(phase='').update(
                    phase_since=timezone.now())
        except Exception:
            logger.warning('Se cortó el latido de la corrida %s', self.run_id, exc_info=True)
        finally:
            connection.close()


def _phase_is_stale(run):
    return run.phase_since is None or timezone.now() - run.phase_since > HEARTBEAT_STALE


def _set_progress(run_id, text):
    EnrichmentRun.objects.filter(pk=run_id).update(
        progress=text, phase_since=timezone.now(), updated_at=timezone.now())


# ---------------------------------------------------------------------------
# Estado del proyecto
# ---------------------------------------------------------------------------


def _has_unsaved_changes(project):
    """Si el proyecto tiene ediciones sin guardar.

    Es la misma pregunta que contesta el editor, con las mismas dos fuentes
    (el gateway y el árbol de trabajo), así que se reusa en vez de repetirla.
    Se importa acá adentro porque `editor.views` es pesado y no hace falta
    cargarlo hasta que se enriquece.
    """
    from editor.views import _has_unsaved_changes as editor_has_unsaved_changes

    return editor_has_unsaved_changes(project)


def _unsaved_changes_refusal(action):
    return EnrichmentRefused(
        f'Hay cambios sin guardar en la ontología. Guardalos o descartalos '
        f'antes de {action}: de lo contrario se perderían.',
        'unsaved_changes',
    )


# ---------------------------------------------------------------------------
# 1. Empezar
# ---------------------------------------------------------------------------


def _validate_corpus(documents, required=True):
    """Revisa los documentos que la persona eligió.

    Args:
        documents: lista de `CorpusFile`.
        required: si tiene que haber al menos uno. Pedir una sugerencia sobre
            una sesión ya entrenada puede ir sin documentos nuevos.

    Returns:
        La lista limpia: solo el nombre del archivo, sin carpetas.

    Raises:
        EnrichmentRefused: si no hay documentos, hay demasiados, alguno no es
            PDF ni TXT, está vacío, es demasiado grande o se repite un nombre.
    """
    if not documents and not required:
        return []
    if not documents:
        raise EnrichmentRefused(
            'Elegí al menos un documento del corpus para enriquecer.',
            'no_corpus',
            400,
        )
    if len(documents) > MAX_CORPUS_FILES:
        raise EnrichmentRefused(
            f'El corpus puede tener hasta {MAX_CORPUS_FILES} documentos.',
            'too_many_files',
            400,
        )

    clean = []
    seen = set()
    for document in documents:
        name = _check_document(document.name, document.size)
        if name.casefold() in seen:
            raise EnrichmentRefused(
                f'Hay dos documentos llamados "{name}".', 'duplicate_file', 400)
        seen.add(name.casefold())
        clean.append(document._replace(name=name))
    return clean


def _clean_document_name(raw_name):
    """Solo el nombre del archivo, sin las carpetas que mande el navegador."""
    return os.path.basename((raw_name or '').replace('\\', '/')).strip()


def _check_document(raw_name, size):
    """Revisa un documento suelto: tipo, que no esté vacío y su tamaño.

    Args:
        raw_name: el nombre como llegó.
        size: el tamaño en bytes. Se revisa sin leer el archivo.

    Returns:
        El nombre limpio.

    Raises:
        EnrichmentRefused: si no sirve.
    """
    name = _clean_document_name(raw_name)
    if not name.lower().endswith(ALLOWED_CORPUS_EXTENSIONS):
        raise EnrichmentRefused(
            f'"{name}" no es un PDF ni un TXT.', 'unsupported_file', 400)
    if len(name) > 255:
        raise EnrichmentRefused(
            f'El nombre "{name[:60]}…" es demasiado largo.', 'name_too_long', 400)
    if not size:
        raise EnrichmentRefused(f'"{name}" está vacío.', 'empty_file', 400)
    if size > MAX_CORPUS_FILE_BYTES:
        raise EnrichmentRefused(
            f'"{name}" supera los {MAX_CORPUS_FILE_BYTES // (1024 * 1024)} MB.',
            'file_too_large',
            400,
        )
    return name


# ---------------------------------------------------------------------------
# Biblioteca de documentos del proyecto
# ---------------------------------------------------------------------------
#
# Los documentos que se suben quedan guardados en el proyecto y se eligen en
# cada corrida. El archivo se guarda con el id como nombre (y la extensión), no
# con el nombre que trajo: así ningún nombre puede salirse de la carpeta ni
# chocar con otro en un sistema de archivos que no distingue mayúsculas.


def corpus_dir(project_id):
    return storage_root() / str(project_id) / 'corpus'


def corpus_path(document):
    return corpus_dir(document.project_id) / f'{document.pk}{Path(document.name).suffix.lower()}'


def store_corpus_documents(project, user, uploads):
    """Guarda documentos en la biblioteca del proyecto.

    Un documento que ya está (mismo nombre y mismo contenido) no se duplica: se
    devuelve el que había. Uno con el nombre de otro pero distinto contenido se
    rechaza, para que un nombre siga diciendo siempre de qué documento se habla
    (es lo que queda en la auditoría).

    Ningún archivo se lee entero: cada uno se escribe de a pedazos a un
    temporal de la carpeta del corpus, calculando el hash en el camino, y toma
    su nombre definitivo cuando su fila queda creada.

    Args:
        project: el proyecto.
        user: quien sube.
        uploads: los archivos subidos (`UploadedFile` de Django).

    Returns:
        Los documentos, en el orden recibido.

    Raises:
        EnrichmentRefused: si alguno no sirve o su nombre ya es de otro
            documento. En ese caso no se guarda ninguno.
    """
    checked = []
    seen = set()
    for upload in uploads:
        name = _check_document(upload.name, upload.size)
        if name.casefold() in seen:
            raise EnrichmentRefused(
                f'Hay dos documentos llamados "{name}".', 'duplicate_file', 400)
        seen.add(name.casefold())
        checked.append((name, upload))

    directory = corpus_dir(project.id)
    directory.mkdir(parents=True, exist_ok=True)
    staged = []
    documents = []
    written = []
    try:
        for name, upload in checked:
            staged.append((name, *_stage_upload(directory, upload)))

        with transaction.atomic():
            for name, temporary, size, sha in staged:
                existing = CorpusDocument.objects.filter(
                    project=project, name__iexact=name).first()
                if existing is not None:
                    if existing.sha256 != sha:
                        raise EnrichmentRefused(
                            f'Ya hay un documento llamado "{existing.name}" con otro '
                            'contenido. Renombrá el nuevo o borrá el anterior.',
                            'document_name_taken',
                        )
                    documents.append(existing)
                    continue
                document = CorpusDocument.objects.create(
                    project=project, name=name, size=size, sha256=sha,
                    uploaded_by=user if getattr(user, 'is_authenticated', False) else None,
                )
                path = corpus_path(document)
                os.replace(temporary, path)
                written.append(path)
                documents.append(document)
    except Exception:
        # La transacción ya deshizo las filas; los archivos, a mano.
        for path in written:
            _remove_quietly(path)
        raise
    finally:
        # Los temporales que no pasaron a ser un documento: los repetidos, o
        # todos si algo falló.
        for _, temporary, _, _ in staged:
            _remove_quietly(temporary)
    return documents


def _stage_upload(directory, upload):
    """Escribe un archivo subido a un temporal, de a pedazos.

    Args:
        directory: la carpeta del corpus, donde después toma su nombre.
        upload: el archivo subido.

    Returns:
        `(ruta, tamaño, sha256)` del temporal.
    """
    digest = hashlib.sha256()
    size = 0
    handle = tempfile.NamedTemporaryFile(
        dir=directory, prefix='.subiendo-', suffix='.part', delete=False)
    try:
        with handle:
            for chunk in upload.chunks(COPY_CHUNK_BYTES):
                digest.update(chunk)
                size += len(chunk)
                handle.write(chunk)
    except BaseException:
        _remove_quietly(handle.name)
        raise
    return Path(handle.name), size, digest.hexdigest()


def list_corpus_documents(project, query='', page=1, page_size=10):
    """Una página de la biblioteca, filtrada por nombre.

    Returns:
        `(documentos, total)`.
    """
    documents = CorpusDocument.objects.filter(project=project).select_related('uploaded_by')
    query = (query or '').strip()
    if query:
        documents = documents.filter(name__icontains=query)
    total = documents.count()
    start = (max(page, 1) - 1) * page_size
    return list(documents[start:start + page_size]), total


def delete_corpus_document(project, document_id):
    """Borra un documento de la biblioteca.

    Las corridas que lo usaron no cambian: guardan su nombre, tamaño y hash, y
    la auditoría sigue diciendo con qué se enriqueció.
    """
    try:
        document = CorpusDocument.objects.get(pk=document_id, project=project)
    except CorpusDocument.DoesNotExist as exc:
        raise EnrichmentRefused('Ese documento no existe.', 'unknown_document', 404) from exc
    path = corpus_path(document)
    document.delete()
    _remove_quietly(path)


def corpus_from_library(project, document_ids):
    """Los documentos elegidos de la biblioteca, sin leerlos.

    Args:
        project: el proyecto.
        document_ids: los ids elegidos, en el orden en que se mandan.

    Returns:
        Lista de `CorpusFile`.

    Raises:
        EnrichmentRefused: si alguno no es del proyecto o su archivo no está.
    """
    if not document_ids:
        return []
    by_id = {
        document.pk: document
        for document in CorpusDocument.objects.filter(project=project, pk__in=document_ids)
    }
    corpus = []
    for document_id in document_ids:
        document = by_id.get(document_id)
        if document is None:
            raise EnrichmentRefused(
                'Uno de los documentos elegidos ya no está en el proyecto.',
                'unknown_document',
                404,
            )
        path = corpus_path(document)
        if not path.is_file():
            raise EnrichmentRefused(
                f'No se encontró el archivo de "{document.name}". Borralo de la '
                'biblioteca y volvé a subirlo.',
                'document_missing',
                410,
            )
        corpus.append(CorpusFile(document.name, path, document.size, document.sha256))
    return corpus


def _require_configured():
    if not client.is_configured():
        raise client.PipelineNotConfigured(
            'La API de enriquecimiento no está configurada en el servidor '
        )


def _snapshot_project_ontology(project, ontology_file):
    """Copia la ontología guardada del proyecto, tal como se va a enviar.

    La que se envía es **el archivo guardado**, no lo que el gateway tenga en
    memoria. Por eso se exige que no haya cambios sin guardar: de otro modo la
    API trabajaría sobre una versión distinta de la que la persona ve en el
    editor, y el resultado la pisaría.

    Se copia acá y no al convertir, que pasa en segundo plano: si la persona
    guarda algo mientras tanto, lo que se envía sigue siendo el estado del
    commit que se registra. Se copia de archivo a archivo y no se lee entera:
    go-basic son cientos de MB.

    Returns:
        `(base_commit_hash, copia)`: el commit del que parte la corrida (ver
        `ontology_changed_since`) y la ruta de la copia. La copia pasa a la
        carpeta de la corrida en `_dispatch`; si no llega a haber corrida, la
        borra quien la pidió.

    Raises:
        EnrichmentRefused: si la ontología no existe o hay cambios sin guardar.
    """
    if ontology_file not in owl_utils.list_ontology_files(project.id):
        raise EnrichmentRefused(
            'Esa ontología no existe en el proyecto.', 'unknown_ontology', 404)

    if _has_unsaved_changes(project):
        raise _unsaved_changes_refusal('enriquecer')

    root = storage_root()
    root.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(dir=root, prefix='.base-', suffix='.owl', delete=False)
    try:
        with handle, open(owl_utils.get_project_file_path(project.id, ontology_file), 'rb') as source:
            shutil.copyfileobj(source, handle, COPY_CHUNK_BYTES)
    except BaseException:
        _remove_quietly(handle.name)
        raise
    # Sin cambios sin guardar, el archivo es el del último commit que lo tocó.
    return repository.last_commit_touching(project, ontology_file), Path(handle.name)


def ontology_changed_since(project, ontology_file, base_commit_hash):
    """Si la ontología ya no es la que se envió (o la que entrenó una sesión).

    Cambió si se commiteó algo sobre ella desde entonces, o si el archivo tiene
    cambios sin commitear. Es una pregunta sobre el contenido, y la contesta
    git: no se comparan los bytes del archivo, porque el mismo contenido puede
    quedar escrito distinto sin que nadie lo cambie. Pasa en Windows, donde git
    con `core.autocrlf` restaura los archivos con CRLF (por ejemplo al guardar
    habiendo rechazado todas las sugerencias, que vuelve el archivo al último
    commit).

    Returns:
        True si cambió o ya no está.
    """
    path = owl_utils.get_project_file_path(project.id, ontology_file)
    if not os.path.isfile(path):
        return True
    if repository.last_commit_touching(project, ontology_file) != base_commit_hash:
        return True
    # `is_dirty` está memorizado; la lista de archivos pendientes, no.
    return repository.is_dirty(project) and ontology_file in repository.pending_paths(project)


def _create_run(project, user, mode, ontology_file, base_commit_hash, corpus, session=None,
                *, model_name='', model_parameters=''):
    """Crea la fila de una corrida, si no hay otra en curso.

    Revisar que no haya otra y crear la fila es una sola decisión: sin el lock,
    dos clics seguidos lanzan dos corridas, cada una con su costo en modelos de
    lenguaje. Vale para todos los modos: una sesión de la API tampoco admite dos
    jobs activos a la vez.
    """
    with project_lock(project.pk):
        if EnrichmentRun.objects.filter(
            project=project, status=EnrichmentRun.Status.RUNNING
        ).exists():
            raise EnrichmentRefused(
                'Ya hay un enriquecimiento en curso en este proyecto.',
                'run_in_progress',
            )
        return EnrichmentRun.objects.create(
            project=project,
            started_by=user,
            mode=mode,
            session=session,
            ontology_file=ontology_file,
            base_commit_hash=base_commit_hash,
            model_name=model_name,
            model_parameters=model_parameters,
            corpus_files=[document.name for document in corpus],
            corpus=[
                {'name': document.name, 'size': document.size, 'sha256': document.sha256}
                for document in corpus
            ],
            progress='Preparando el envío…',
            phase=EnrichmentRun.Phase.DISPATCHING,
            phase_since=timezone.now(),
        )


def _dispatch(run, corpus, ontology_snapshot=None):
    """Prepara y manda la corrida a la API, en segundo plano.

    La copia de la ontología (`_snapshot_project_ontology`) pasa a la carpeta
    de la corrida y se convierte en el hilo: sobre una ontología grande
    convertirla y subirla son minutos.

    Sin segundo plano (la suite) corre acá mismo y un error de la API sube, para
    que la vista conteste 502.
    """
    if ontology_snapshot is not None:
        directory = _run_dir(run)
        directory.mkdir(parents=True, exist_ok=True)
        os.replace(ontology_snapshot, _base_copy_path(run))

    if _background_enabled():
        _in_background(f'enrichment-dispatch-{run.pk}', _dispatch_task, run.pk, corpus,
                       ontology_snapshot is not None)
        return

    _dispatch_task(run.pk, corpus, ontology_snapshot is not None, raise_errors=True)
    run.refresh_from_db()


def _dispatch_task(run_id, corpus, with_ontology, raise_errors=False):
    """Convierte la ontología si va, sube todo y encola el job."""
    run = EnrichmentRun.objects.select_related('session').get(pk=run_id)
    base_copy = _base_copy_path(run)
    turtle_path = _run_dir(run) / ONTOLOGY_UPLOAD_NAME
    try:
        with _Heartbeat(run_id):
            turtle = None
            if with_ontology:
                _set_progress(run_id, 'Convirtiendo la ontología para enviarla…')
                owl_utils.convert_ontology_file(base_copy, turtle_path, 'turtle')
                turtle = turtle_path
            _set_progress(run_id, 'Subiendo archivos a la API…')
            run.refresh_from_db()
            _send_to_pipeline(run, corpus, turtle)
    except owl_utils.OntologyConversionError as exc:
        message = f'No se pudo convertir la ontología para enviarla: {exc}'
        _fail(run, message)
        if raise_errors:
            raise EnrichmentRefused(message, 'unreadable_ontology', 422) from exc
    except client.PipelineError as exc:
        _fail(run, exc.message)
        if raise_errors:
            raise
    except Exception as exc:
        logger.exception('Falló el envío de la corrida %s', run_id)
        _fail(run, f'No se pudo preparar el envío: {exc}')
        if raise_errors:
            raise
    finally:
        _remove_quietly(base_copy)
        _remove_quietly(turtle_path)


def start_run(project, user, ontology_file, documents, *, model_name='', model_parameters=''):
    """Modo rápido: manda la ontología y el corpus y pide una pasada completa.

    Args:
        project: el proyecto.
        user: quien lo pide.
        ontology_file: nombre del `.owl` del proyecto a enriquecer.
        documents: lista de `CorpusFile` con el corpus.

    Returns:
        La corrida ya creada. El envío sigue en segundo plano.

    Raises:
        EnrichmentRefused: si la persona tiene algo que corregir.
        client.PipelineError: si la API no está configurada (o, sin segundo
            plano, si falló). La corrida queda registrada como fallida.
    """
    _require_configured()
    corpus = _validate_corpus(documents)
    base_commit_hash, snapshot = _snapshot_project_ontology(project, ontology_file)
    try:
        run = _create_run(
            project, user, EnrichmentRun.Mode.ONE_SHOT, ontology_file, base_commit_hash, corpus,
            model_name=model_name, model_parameters=model_parameters)
    except BaseException:
        _remove_quietly(snapshot)
        raise
    _dispatch(run, corpus, snapshot)
    return run


def _usable_session(project, session):
    """Revisa que una sesión se pueda seguir usando.

    Raises:
        EnrichmentRefused: si no es de este proyecto, todavía no está lista o
            parte de una ontología que ya cambió.
    """
    if session.project_id != project.id:
        raise EnrichmentRefused('Esa sesión no existe.', 'unknown_session', 404)
    if session.status != EnrichmentSession.Status.READY:
        raise EnrichmentRefused(
            'La sesión todavía no está lista para usarse.', 'session_not_ready')
    if session_is_stale(session):
        raise EnrichmentRefused(
            f'La ontología "{session.ontology_file}" cambió desde que se entrenó '
            'la sesión: lo que la API acumuló parte de un estado que ya no existe. '
            'Entrená una sesión nueva.',
            'session_stale',
        )


def session_is_stale(session):
    """Si la ontología de la que partió una sesión ya no es la del proyecto.

    Returns:
        True si el archivo cambió o ya no está.
    """
    return ontology_changed_since(session.project, session.ontology_file, session.base_commit_hash)


def start_train(project, user, documents, ontology_file=None, session=None, *,
                model_name='', model_parameters=''):
    """Modo iterativo: entrena una sesión con el corpus.

    Sin `session` crea una nueva a partir de `ontology_file`, y se envía la
    ontología junto con el corpus. Con `session` acumula corpus sobre la que ya
    existe, que la API escribe sin forkearla.

    Args:
        project: el proyecto.
        user: quien lo pide.
        documents: lista de `CorpusFile` con el corpus.
        ontology_file: la ontología de la que parte una sesión nueva.
        session: la sesión sobre la que acumular, si no es nueva.

    Returns:
        La corrida. El envío sigue en segundo plano.

    Raises:
        EnrichmentRefused: si la persona tiene algo que corregir.
        client.PipelineError: si la API no está configurada o falló.
    """
    _require_configured()
    corpus = _validate_corpus(documents)

    snapshot = None
    try:
        if session is None:
            base_commit_hash, snapshot = _snapshot_project_ontology(project, ontology_file)
            session = EnrichmentSession.objects.create(
                project=project,
                created_by=user,
                ontology_file=ontology_file,
                base_commit_hash=base_commit_hash,
            )
        else:
            _usable_session(project, session)
            ontology_file, base_commit_hash = session.ontology_file, session.base_commit_hash

        try:
            run = _create_run(
                project, user, EnrichmentRun.Mode.TRAIN, ontology_file, base_commit_hash, corpus,
                session, model_name=model_name, model_parameters=model_parameters)
        except EnrichmentRefused:
            # Una sesión nueva sin corrida no sirve de nada.
            if session.status == EnrichmentSession.Status.TRAINING and not session.runs.exists():
                session.delete()
            raise
    except BaseException:
        if snapshot is not None:
            _remove_quietly(snapshot)
        raise
    _dispatch(run, corpus, snapshot)
    return run


def start_suggest(project, user, session, documents=(), *, model_name='', model_parameters=''):
    """Modo iterativo: pide una ontología propuesta sobre lo que acumuló la sesión.

    Es lo barato del modo iterativo: no vuelve a procesar el corpus de la
    sesión. Los documentos que se pasen acá entran solo a esta propuesta y no
    quedan en la sesión.

    Args:
        project: el proyecto.
        user: quien lo pide.
        session: la sesión entrenada.
        documents: corpus extra para esta propuesta, opcional.

    Returns:
        La corrida. Su resultado se carga en el editor como el del modo rápido.

    Raises:
        EnrichmentRefused: si la sesión no sirve o hay algo que corregir.
        client.PipelineError: si la API no está configurada o falló.
    """
    _require_configured()
    corpus = _validate_corpus(list(documents), required=False)
    _usable_session(project, session)
    run = _create_run(
        project, user, EnrichmentRun.Mode.SUGGEST,
        session.ontology_file, session.base_commit_hash, corpus, session,
        model_name=model_name, model_parameters=model_parameters)
    _dispatch(run, corpus)
    return run


def ontology_upload_name(ontology_file):
    """Cómo se llama la ontología en el upload: el nombre del proyecto, en `.ttl`.

    La API pide el nombre con su extensión y sin rutas (`pizza.ttl`), y la
    extensión es la que dice el formato. Se dejan solo caracteres seguros: el
    nombre termina siendo parte de una clave del almacén.
    """
    stem = re.sub(r'[^A-Za-z0-9._-]+', '_', Path(ontology_file or '').stem).strip('._') or 'ontology'
    return f'{stem}.ttl'


def _match_target(targets, role, filename):
    """El destino de subida de un archivo, por su rol y su nombre.

    Cada destino dice su `role` (`ontology` o `corpus`) y el `filename` que se
    pidió.

    Returns:
        El destino, o None si la API no dio uno para ese archivo.
    """
    for target in targets:
        if target.get('role') == role and target.get('filename') == filename:
            return target
    return None


def _upload(run, ontology, corpus):
    """Sube los archivos de una corrida y devuelve el id del upload.

    Args:
        run: la corrida.
        ontology: `(nombre, ruta)` de la ontología en Turtle, o None si no va.
        corpus: lista de `CorpusFile` con los documentos.

    Raises:
        client.PipelineError: si la API no los recibió completos. Si el upload
            lleva ontología, también si no la reconoció.
    """
    upload = client.create_upload(
        f'ontoitera-p{run.project_id}-r{run.pk}',
        ontology[0] if ontology else None,
        [document.name for document in corpus],
    )
    run.api_upload_id = upload.get('id') or ''
    run.save(update_fields=['api_upload_id', 'updated_at'])

    files = ([('ontology', *ontology)] if ontology else []) + [
        ('corpus', document.name, document.path) for document in corpus]
    targets = upload.get('targets') or []
    for index, (role, filename, path) in enumerate(files, start=1):
        target = _match_target(targets, role, filename)
        if not target or not target.get('url'):
            raise client.PipelineError(
                f'La API no indicó dónde subir "{filename}".')
        # Se sube desde la biblioteca, así que alguien pudo borrarlo mientras
        # tanto: se dice cuál, en vez del error del sistema de archivos.
        if not os.path.isfile(path):
            raise client.PipelineError(
                f'"{filename}" se borró de los documentos del proyecto mientras se enviaba.')
        _set_progress(run.pk, f'Subiendo archivos a la API ({index} de {len(files)}: {filename})…')
        client.put_file(target['url'], path)

    # Nadie avisa cuándo termina de llegar un archivo: se pregunta.
    state = client.get_upload(upload['id'])
    if state.get('missing'):
        raise client.PipelineError(
            'La API no recibió todos los archivos: faltan '
            + ', '.join(state['missing']) + '.'
        )
    if ontology and not state.get('ontology'):
        raise client.PipelineError(
            'La API recibió los archivos pero no reconoció la ontología '
            f'("{ontology[0]}") dentro del upload.'
        )
    return upload['id']


def _send_to_pipeline(run, corpus, turtle):
    """Sube lo que haga falta y encola el job del modo de la corrida."""
    ontology = (ontology_upload_name(run.ontology_file), turtle) if turtle is not None else None
    # Una sugerencia sin documentos nuevos no sube nada.
    upload_id = _upload(run, ontology, corpus) if (ontology or corpus) else ''
    label = f'ontoitera-p{run.project_id}-r{run.pk}'
    session = run.session

    if run.mode == EnrichmentRun.Mode.ONE_SHOT:
        job = client.start_one_shot(upload_id, label)
    elif run.mode == EnrichmentRun.Mode.TRAIN:
        job = client.start_train(upload_id, session.api_session_id, label)
    else:
        job = client.start_suggest(session.api_session_id, upload_id)

    run.api_job_id = job.get('id') or ''
    run.api_session_id = job.get('session_id') or ''
    run.progress = job.get('progress') or 'En cola en la API…'
    run.phase = EnrichmentRun.Phase.NONE
    run.phase_since = None
    run.save(update_fields=[
        'api_job_id', 'api_session_id', 'progress', 'phase', 'phase_since', 'updated_at'])

    if not run.api_job_id:
        raise client.PipelineError('La API aceptó el pedido pero no devolvió un job para seguirlo.')

    # Una sesión nueva se llama como la creó la API, y se sabe desde que se
    # encola: es lo que hace falta para sugerir sobre ella después.
    if run.mode == EnrichmentRun.Mode.TRAIN and not session.api_session_id:
        session.api_session_id = run.api_session_id
        session.save(update_fields=['api_session_id', 'updated_at'])


def _fail(run, message):
    run.status = EnrichmentRun.Status.FAILED
    run.error = message
    run.finished_at = timezone.now()
    run.phase = EnrichmentRun.Phase.NONE
    run.phase_since = None
    run.timing = {}
    run.save(update_fields=[
        'status', 'error', 'finished_at', 'phase', 'phase_since', 'timing', 'updated_at'])

    # Si la que falló es la corrida que creaba la sesión, la sesión no llegó a
    # existir. Una que ya estaba lista sigue sirviendo: un entrenamiento fallido
    # encima de ella no la invalida.
    session = run.session
    if (
        run.mode == EnrichmentRun.Mode.TRAIN
        and session is not None
        and session.status == EnrichmentSession.Status.TRAINING
    ):
        session.status = EnrichmentSession.Status.FAILED
        session.save(update_fields=['status', 'updated_at'])


# ---------------------------------------------------------------------------
# 2. Seguirla
# ---------------------------------------------------------------------------


def refresh_run(run):
    """Le pregunta a la API cómo va una corrida y actualiza la fila.

    Contesta rápido siempre: lo que tarda (preparar el envío, bajar y convertir
    el resultado) corre en segundo plano y acá solo se informa en qué fase está.

    Args:
        run: la corrida.

    Returns:
        La corrida actualizada.

    Raises:
        client.PipelineError: si no se pudo preguntar. La corrida queda como
            estaba y la próxima consulta reintenta. Salvo que la API ya no
            conozca el job: ahí la corrida se da por fallida.
    """
    if run.phase == EnrichmentRun.Phase.LOADING:
        # La carga en el editor no le pregunta nada a la API: solo se mira que
        # el hilo siga latiendo. Si murió, el reemplazo de la ontología (el
        # último paso) no llegó a pasar, y el resultado se puede volver a cargar.
        if _phase_is_stale(run):
            _end_loading(run.pk, 'Se interrumpió la carga en el editor (¿se reinició el '
                                 'servidor?). Volvé a cargar el resultado.')
            run.refresh_from_db()
        return run

    if run.status != EnrichmentRun.Status.RUNNING:
        return run

    if run.phase == EnrichmentRun.Phase.DISPATCHING:
        if not _phase_is_stale(run):
            return run
        # El hilo que preparaba el envío dejó de latir: el proceso se reinició.
        # No hay job que seguir, así que no hay de dónde esperar resultado.
        _fail(run, 'Se interrumpió la preparación del envío (¿se reinició el servidor?). '
                   'Volvé a iniciar el enriquecimiento.')
        return run

    if run.phase == EnrichmentRun.Phase.FINISHING and not _phase_is_stale(run):
        return run

    if not run.api_job_id:
        # Se creó y el proceso murió antes de encolar nada: no hay de dónde
        # esperar resultado.
        _fail(run, run.error or 'La corrida no llegó a encolarse en la API.')
        return run

    try:
        job = client.get_job(run.api_job_id)
    except client.PipelineError as exc:
        if exc.status == 404:
            _fail(run, 'La API ya no conoce este job.')
            return run
        raise

    state = job.get('status')
    if state == 'failed':
        with transaction.atomic():
            run = EnrichmentRun.objects.select_for_update().get(pk=run.pk)
            if run.status == EnrichmentRun.Status.RUNNING:
                _fail(run, job.get('error') or 'La API informó que la corrida falló.')
        return run

    if state != 'done':
        EnrichmentRun.objects.filter(
            pk=run.pk, status=EnrichmentRun.Status.RUNNING, phase='',
        ).update(
            progress=job.get('progress') or run.progress,
            timing=job.get('timing') or {},
            updated_at=timezone.now(),
        )
        run.refresh_from_db()
        return run

    # Terminó. Bajar y convertir el resultado lo hace un solo hilo: se lo
    # reclama con un UPDATE condicional, que es atómico también en SQLite, así
    # que dos pantallas consultando a la vez no lo bajan dos veces.
    claimed = EnrichmentRun.objects.filter(
        pk=run.pk, status=EnrichmentRun.Status.RUNNING, phase=run.phase,
        phase_since=run.phase_since,
    ).update(
        phase=EnrichmentRun.Phase.FINISHING,
        phase_since=timezone.now(),
        progress='La API terminó. Bajando el resultado…',
        updated_at=timezone.now(),
    )
    if claimed:
        if _background_enabled():
            _in_background(f'enrichment-finish-{run.pk}', _finish_task, run.pk, job)
        else:
            _finish_task(run.pk, job, raise_errors=True)
    run.refresh_from_db()
    return run


def _summarize(job):
    """Lo que se conserva de lo que dijo la API sobre su resultado."""
    result = job.get('result') or {}
    ontology = result.get('ontology') or {}
    return {
        # Dónde guardó la API el resultado. La URL firmada vence; esto no, y es
        # con lo que se lo puede volver a pedir después de borrar la copia local.
        'file': {key: (ontology.get('file') or {}).get(key) for key in ('bucket', 'key')},
        'enriched': result.get('enriched'),
        'stopped_at': result.get('stopped_at') or '',
        'gaps': result.get('gaps') or [],
        'warnings': list(job.get('warnings') or []) + list(ontology.get('warnings') or []),
        'classes': ontology.get('classes'),
        'classes_in_the_initial': ontology.get('classes_in_the_initial'),
        'minted_classes': ontology.get('minted_classes'),
        'tbox_triples': ontology.get('tbox_triples'),
        'abox_quads': ontology.get('abox_quads'),
        'abox_included': ontology.get('abox_included'),
        'format': ontology.get('format'),
        'iris': ontology.get('iris'),
        'version_id': result.get('version_id'),
        'baseline': result.get('baseline'),
    }


def _release_phase(run_id, progress):
    """Suelta el reclamo para que la próxima consulta vuelva a intentar."""
    EnrichmentRun.objects.filter(pk=run_id, status=EnrichmentRun.Status.RUNNING).update(
        phase=EnrichmentRun.Phase.NONE, phase_since=None, progress=progress,
        updated_at=timezone.now())


def _finish_task(run_id, job, raise_errors=False):
    """Guarda el resultado de un job terminado.

    Se convierte a RDF/XML ya acá, no al cargarlo: si el resultado no se puede
    leer es mejor enterarse ahora y no cuando la persona fue a usarlo. Se
    conservan los dos archivos, el TriG tal cual lo dio la API y el RDF/XML.
    """
    run = EnrichmentRun.objects.select_related('session').get(pk=run_id)
    if run.mode == EnrichmentRun.Mode.TRAIN:
        _finish_train(run, job)
        return

    ontology = (job.get('result') or {}).get('ontology') or {}
    url = (ontology.get('file') or {}).get('url')
    if not url:
        _fail(run, 'La API terminó pero no entregó la ontología (sin URL de descarga).')
        return

    directory = _run_dir(run)
    try:
        with _Heartbeat(run_id):
            # Si falla la descarga se suelta el reclamo sin tocar el estado: la
            # URL se firma en cada consulta, y el próximo intento trae una nueva.
            directory.mkdir(parents=True, exist_ok=True)
            try:
                client.download(url, _result_trig_path(run))
            except client.PipelineError as exc:
                _release_phase(run_id, f'{exc.message} Se reintenta en la próxima consulta.')
                if raise_errors:
                    raise
                return

            # Lo que dijo la API se guarda ya, antes de convertir: si la
            # conversión falla, el resultado no se pierde y se puede volver a
            # convertir (`retry_conversion`) sin pagar otra corrida.
            run.refresh_from_db()
            run.result_file = f'{run.project_id}/{run.pk}/{RESULT_TRIG_NAME}'
            run.summary = _summarize(job)
            run.api_session_id = job.get('session_id') or run.api_session_id
            run.progress = job.get('progress') or ''
            run.save(update_fields=[
                'result_file', 'summary', 'api_session_id', 'progress', 'updated_at'])

            _convert_result(run)
    except Exception as exc:
        if isinstance(exc, client.PipelineError) and raise_errors:
            raise
        logger.exception('Falló la descarga del resultado de la corrida %s', run_id)
        _fail(run, f'No se pudo guardar el resultado: {exc}')
        return


def _convert_result(run):
    """Convierte el TriG de la API a RDF/XML y deja la corrida lista para cargar.

    Lo convierte la OWL API, igual que todo lo demás (ver
    `owl_utils.convert_ontology_file`). Si no puede, la corrida queda fallida
    con el motivo, y el TriG queda en disco para reintentar.
    """
    _set_progress(run.pk, 'Convirtiendo el resultado para el editor…')
    try:
        owl_utils.convert_ontology_file(_result_trig_path(run), _converted_path(run), 'rdfxml')
    except owl_utils.OntologyConversionError as exc:
        _fail(run, f'{CONVERSION_FAILED_PREFIX}{exc}')
        return

    run.refresh_from_db()
    run.status = EnrichmentRun.Status.READY
    run.error = ''
    run.phase = EnrichmentRun.Phase.NONE
    run.phase_since = None
    run.timing = {}
    run.finished_at = timezone.now()
    run.save()
    # El TriG ya está convertido (y si la ontología se guardó mientras la API
    # trabajaba, el resultado ya no se puede cargar).
    _prune_quietly(run.pk)


# Con qué empieza el error de una corrida cuyo resultado no se pudo convertir.
CONVERSION_FAILED_PREFIX = 'No se pudo convertir el resultado de la API: '


def can_retry_conversion(run):
    """Si la corrida falló al convertir y el resultado de la API sigue en disco."""
    return (
        run.status == EnrichmentRun.Status.FAILED
        and run.mode != EnrichmentRun.Mode.TRAIN
        and bool(run.result_file)
        and _result_trig_path(run).is_file()
    )


def retry_conversion(run):
    """Vuelve a convertir el resultado de una corrida que falló al convertirlo.

    Sirve cuando lo que falló fue el gateway (estaba caído, le faltaba una
    dependencia): arreglado eso, el resultado se recupera sin volver a llamar
    a la API. Corre en segundo plano como el cierre de la corrida, y la
    pantalla lo sigue igual: la corrida vuelve a estar en curso, en la fase de
    cierre.

    Raises:
        EnrichmentRefused: si la corrida no está en ese estado.
    """
    if not can_retry_conversion(run):
        raise EnrichmentRefused(
            'Esta corrida no tiene un resultado de la API para volver a convertir.',
            'not_retryable',
        )

    claimed = EnrichmentRun.objects.filter(
        pk=run.pk, status=EnrichmentRun.Status.FAILED,
    ).update(
        status=EnrichmentRun.Status.RUNNING,
        phase=EnrichmentRun.Phase.FINISHING,
        phase_since=timezone.now(),
        error='',
        finished_at=None,
        progress='Convirtiendo el resultado para el editor…',
        updated_at=timezone.now(),
    )
    if claimed:
        if _background_enabled():
            _in_background(f'enrichment-convert-{run.pk}', _retry_conversion_task, run.pk)
        else:
            _retry_conversion_task(run.pk)
    run.refresh_from_db()
    return run


def _retry_conversion_task(run_id):
    run = EnrichmentRun.objects.select_related('session').get(pk=run_id)
    try:
        with _Heartbeat(run_id):
            _convert_result(run)
    except Exception as exc:
        logger.exception('Falló la conversión del resultado de la corrida %s', run_id)
        _fail(run, f'{CONVERSION_FAILED_PREFIX}{exc}')


def _finish_train(run, job):
    """Cierra un entrenamiento: la sesión queda lista, sin nada que cargar.

    `train` devuelve la sesión y no una ontología a propósito: lo que se pidió
    fue acumular, y proponer sobre lo acumulado es `suggest`.
    """
    result = job.get('result') or {}

    run.status = EnrichmentRun.Status.DONE
    run.summary = {
        'documents': result.get('documents'),
        'gaps': result.get('gaps') or [],
        'stopped_at': result.get('stopped_at') or '',
        'warnings': list(job.get('warnings') or []),
    }
    run.progress = job.get('progress') or ''
    run.phase = EnrichmentRun.Phase.NONE
    run.phase_since = None
    run.timing = {}
    run.finished_at = timezone.now()
    run.save()

    session = run.session
    session.status = EnrichmentSession.Status.READY
    session.api_session_id = result.get('session_id') or session.api_session_id
    session.corpus_files = list(dict.fromkeys(session.corpus_files + run.corpus_files))
    session.save()


# ---------------------------------------------------------------------------
# 3. Cargarla en el editor
# ---------------------------------------------------------------------------


def _last_commit_of(project, filename):
    """El último commit que tocó esa ontología, o None."""
    from versioning.models import ProjectCommit

    return (
        ProjectCommit.objects
        .filter(project_version__project=project, ontology_file=filename)
        .order_by('-id')
        .first()
    )


def _base_changed_refusal(run):
    return EnrichmentRefused(
        f'La ontología "{run.ontology_file}" cambió desde que se envió a '
        'enriquecer. Cargar el resultado pisaría esos cambios: volvé a '
        'ejecutar el enriquecimiento.',
        'base_changed',
    )


def _check_loadable(project, run):
    """Lo que se puede revisar en el acto antes de cargar un resultado.

    Raises:
        EnrichmentRefused: si la corrida no tiene un resultado que se pueda
            cargar, o si después no se podría guardar.
    """
    if run.status not in (
        EnrichmentRun.Status.READY,
        EnrichmentRun.Status.APPLIED,
        EnrichmentRun.Status.DISCARDED,
    ):
        raise EnrichmentRefused(
            'Esta corrida todavía no tiene un resultado para cargar.'
            if run.status in (EnrichmentRun.Status.RUNNING, EnrichmentRun.Status.FAILED,
                              EnrichmentRun.Status.DONE)
            else 'El resultado de esta corrida ya se guardó.',
            'not_ready' if run.status != EnrichmentRun.Status.SAVED else 'already_saved',
        )

    # Se carga para guardar después, y guardar necesita poder commitear (por
    # ejemplo, que no haya un cierre de versión esperando aprobación).
    try:
        versioning_utils.ensure_can_commit(project)
    except ValidationError as exc:
        raise EnrichmentRefused(exc.messages[0], 'cannot_commit') from exc

    if not _converted_path(run).is_file():
        # Un resultado que ya no se podía cargar se borra (ver
        # `prune_run_files`): entonces lo que hay que decir es por qué.
        if _base_superseded(project, run.ontology_file, run.base_commit_hash):
            raise _base_changed_refusal(run)
        raise EnrichmentRefused(
            'No se encontró el resultado guardado de esta corrida.',
            'result_missing',
            410,
        )


def _require_editing(project, user):
    """Que quien carga siga teniendo el modo edición.

    Raises:
        EnrichmentRefused: si no lo tiene, o si venció.
    """
    try:
        editing.require_holder(project, user)
    except editing.EditingUnavailable as exc:
        raise EnrichmentRefused(f'{exc} No se cargó nada.', 'editing_required') from exc


def start_apply(project, user, run):
    """Empieza a cargar el resultado de una corrida en el editor.

    Contesta en el acto: lo que tarda (comparar el resultado con la ontología,
    axioma por axioma, y cargarlo en el gateway; sobre go-basic, minutos) corre
    en segundo plano, con la corrida en la fase de carga mientras tanto. Lo que
    se puede revisar sin tardar se revisa acá, para rechazar enseguida lo que
    no va a salir.

    Quien lo pide tiene que tener el modo edición desde antes (la vista lo
    exige), y tiene que seguir teniéndolo al reemplazar la ontología: otra
    persona no puede tomarlo en el medio y encontrarse con el resultado cargado.

    Sin segundo plano (la suite) corre acá mismo y un rechazo sube.

    Args:
        project: el proyecto.
        user: quien lo carga.
        run: la corrida, de este proyecto, con resultado.

    Returns:
        La corrida, cargándose (o ya cargada, sin segundo plano).

    Raises:
        EnrichmentRefused: si no se puede cargar, o si ya se está cargando.
    """
    _check_loadable(project, run)
    if _has_unsaved_changes(project):
        raise _unsaved_changes_refusal('cargar el resultado')
    if ontology_changed_since(project, run.ontology_file, run.base_commit_hash):
        raise _base_changed_refusal(run)

    # Reclamar la fase es atómico: dos clics seguidos no cargan dos veces.
    claimed = EnrichmentRun.objects.filter(
        pk=run.pk, phase=EnrichmentRun.Phase.NONE, status=run.status,
    ).update(
        phase=EnrichmentRun.Phase.LOADING,
        phase_since=timezone.now(),
        progress='Preparando la carga en el editor…',
        load_error='',
        updated_at=timezone.now(),
    )
    if not claimed:
        raise EnrichmentRefused(
            'Este resultado ya se está cargando en el editor.', 'already_loading')

    if _background_enabled():
        _in_background(f'enrichment-apply-{run.pk}', _apply_task, run.pk, user.pk)
    else:
        _apply_task(run.pk, user.pk, raise_errors=True)
    run.refresh_from_db()
    return run


def _end_loading(run_id, load_error=''):
    """Cierra la fase de carga, con el motivo si no salió."""
    EnrichmentRun.objects.filter(pk=run_id, phase=EnrichmentRun.Phase.LOADING).update(
        phase=EnrichmentRun.Phase.NONE, phase_since=None, progress='',
        load_error=load_error, updated_at=timezone.now())


def _apply_task(run_id, user_id, raise_errors=False):
    """Carga el resultado en el editor y le avisa a quien lo pidió."""
    from django.contrib.auth import get_user_model

    run = EnrichmentRun.objects.select_related('project').get(pk=run_id)
    user = get_user_model().objects.get(pk=user_id)
    project = run.project
    try:
        with _Heartbeat(run_id):
            apply_run(project, user, run)
    except EnrichmentRefused as exc:
        _end_loading(run_id, exc.message)
        _notify_loaded(project, user, run, exc.message)
        if raise_errors:
            raise
        return
    except Exception as exc:
        logger.exception('Falló la carga en el editor de la corrida %s', run_id)
        message = f'No se pudo cargar el resultado: {exc}'
        _end_loading(run_id, message)
        _notify_loaded(project, user, run, message)
        if raise_errors:
            raise
        return
    _end_loading(run_id)
    _notify_loaded(project, user, run)


def _notify_loaded(project, user, run, error=''):
    """Le avisa a quien pidió la carga cómo terminó.

    La pantalla avisa sola si la persona sigue en la aplicación; esto queda en
    sus notificaciones por si se fue. Mejor esfuerzo: un aviso que no se pudo
    crear no deshace la carga.
    """
    from core.entity_types import EntityType
    from notifications.models import Notification
    from notifications.utils import notify

    message = (
        f'No se pudo cargar en el editor el resultado del enriquecimiento #{run.pk} '
        f'de "{project.name}": {error}'
        if error else
        f'El resultado del enriquecimiento #{run.pk} de "{project.name}" ya está '
        'cargado en el editor, listo para revisar.'
    )
    try:
        notify(
            user, Notification.Type.SYSTEM, message,
            entity_type=EntityType.PROJECT, entity_id=project.pk,
            metadata={'enrichment_run': run.pk, 'loaded': not error},
        )
    except Exception:
        logger.warning('No se pudo avisar la carga de la corrida %s', run.pk, exc_info=True)


def apply_run(project, user, run):
    """Carga el resultado de una corrida como la ontología actual del editor.

    Es la parte que tarda de `start_apply`, y corre en segundo plano.

    Reemplaza el archivo de la ontología enviada por el enriquecido y lo carga en
    el gateway, igual que cuando se importa un `.owl`. No guarda ni commitea:
    queda como cambio sin guardar, que la persona revisa en el editor y guarda
    (o descarta) como cualquier otro.

    Antes de reemplazar se calcula qué cambia, axioma por axioma (ver
    `_record_suggestions`): es lo que permite marcar en el editor qué sugirió la
    API, rechazar sugerencias sueltas y, al guardar, auditar cada cambio con su
    origen.

    Se rehúsa si hacerlo pisaría trabajo:

    - con cambios sin guardar, porque cargar reemplaza lo que está en memoria;
    - si la ontología cambió desde que se envió, porque el resultado no la
      incluye;
    - si quien carga ya no tiene el modo edición.

    Las dos primeras y la última se miran otra vez justo antes de reemplazar:
    comparar tarda, y en ese rato se pudo haber editado o soltado el modo.

    Args:
        project: el proyecto.
        user: quien lo carga.
        run: la corrida, de este proyecto, con resultado.

    Returns:
        La corrida, ya como cargada, con lo que cambió respecto del último
        guardado.

    Raises:
        EnrichmentRefused: si no se puede cargar.
    """
    _check_loadable(project, run)
    converted_path = _converted_path(run)
    file_path = owl_utils.get_project_file_path(project.id, run.ontology_file)

    with project_lock(project.pk):
        _require_editing(project, user)
        if _has_unsaved_changes(project):
            raise _unsaved_changes_refusal('cargar el resultado')

        if not os.path.isfile(file_path):
            raise EnrichmentRefused(
                f'La ontología "{run.ontology_file}" ya no está en el proyecto.',
                'ontology_missing',
            )
        if ontology_changed_since(
                project, run.ontology_file, run.base_commit_hash):
            raise _base_changed_refusal(run)

        # Antes de reemplazar: el archivo todavía es el estado del que partió
        # la API, y es contra eso que se miden las sugerencias.
        _set_progress(run.pk, 'Comparando el resultado con la ontología, axioma por axioma…')
        suggestions = _record_suggestions(project, run, file_path, converted_path)

        # Comparar tarda: lo de arriba se vuelve a mirar antes de pisar nada.
        _require_editing(project, user)
        if _has_unsaved_changes(project):
            raise EnrichmentRefused(
                'Se editó la ontología mientras se preparaba la carga. No se cargó '
                'nada: guardá o descartá esos cambios y volvé a cargar el resultado.',
                'unsaved_changes',
            )

        _set_progress(run.pk, 'Cargando el resultado en el editor…')
        _replace_loaded_ontology(project, file_path, converted_path)
        owl_utils.set_current_ontology_filename(project.id, run.ontology_file)

    # Lo que haya quedado cargado de antes para esta misma ontología ya no se
    # va a guardar: cargar exige que no haya nada pendiente.
    earlier = list(EnrichmentRun.objects.filter(
        project=project, ontology_file=run.ontology_file, status=EnrichmentRun.Status.APPLIED,
    ).exclude(pk=run.pk).values_list('pk', flat=True))
    EnrichmentRun.objects.filter(pk__in=earlier).update(
        status=EnrichmentRun.Status.DISCARDED, updated_at=timezone.now())
    for pk in earlier:
        _prune_quietly(pk)

    run.changes = _changes_summary(suggestions)
    run.status = EnrichmentRun.Status.APPLIED
    run.applied_at = timezone.now()
    run.applied_by = user
    run.applied_base_commit = _last_commit_of(project, run.ontology_file)
    run.review = {}
    run.saved_commit = None
    run.save()

    return run


def _replace_loaded_ontology(project, file_path, converted_path):
    """Deja el resultado como archivo del proyecto y como ontología en memoria.

    Es el mismo orden que usa el import (`editor.views.upload_ontology`): se
    escribe a un temporal, el gateway lo carga —que es la validación de que es
    una ontología que se puede abrir— y recién entonces toma el nombre
    definitivo. Si la carga falla no se tocó nada.

    Raises:
        EnrichmentRefused: si el gateway rechazó el archivo o no responde.
    """
    staged = os.path.join(owl_utils.get_project_dir(project.id), STAGED_UPLOAD_NAME)
    try:
        shutil.copyfile(converted_path, staged)

        try:
            owl_utils.load_ontology(project.id, staged)
        except owl_utils.GatewayOperationError as exc:
            raise EnrichmentRefused(
                f'El gateway no pudo abrir el resultado: {exc.message}',
                'gateway_rejected',
                422,
            ) from exc
        except Exception as exc:
            log_unavailable(exc)
            raise EnrichmentRefused(
                UNAVAILABLE_MESSAGE, 'gateway_unavailable', 503) from exc

        try:
            os.replace(staged, file_path)
        except OSError as exc:
            # El gateway ya tiene cargado el resultado pero el archivo no cambió:
            # se lo suelta para que vuelva a cargar el que sí está en disco.
            forget_project(project.id)
            raise EnrichmentRefused(
                f'No se pudo escribir la ontología en disco: {exc}',
                'write_failed',
                500,
            ) from exc
    finally:
        _remove_quietly(staged)

    # El gateway cargó el archivo cuando todavía era el temporal; se le corrige
    # la referencia en vez de dejar que reparsee. Mejor esfuerzo: si falla, se
    # recarga solo y se pierde tiempo, no correctitud.
    try:
        owl_utils.adopt_loaded_path(project.id, file_path)
    except Exception:
        logger.warning(
            'No se pudo reapuntar la ontología del proyecto %s al archivo '
            'cargado; se recargará sola', project.id, exc_info=True)


def _record_suggestions(project, run, base_path, result_path):
    """Calcula y guarda qué le cambió la API a la ontología, axioma por axioma.

    Es el diff entre el archivo del que partió la API (que al cargar todavía es
    el del proyecto, y coincide con el último guardado) y el resultado. Se
    guarda con la misma forma que la auditoría (`changes_from_diff`), así que al
    guardar se puede decir de cada cambio del commit si lo sugirió la API.

    Es de mejor esfuerzo: si no se puede calcular, la carga igual sale bien,
    pero sin revisión por sugerencia ni atribución en la auditoría.

    Returns:
        La lista de cambios, o None si no se pudo.
    """
    path = _suggestions_path(run)
    try:
        diff = owl_utils.diff_files(
            project.id, str(base_path), str(result_path), owl_utils.NO_AXIOM_LIMIT)
        suggestions = change_descriptors.changes_from_diff(diff)
    except Exception:
        logger.warning(
            'No se pudo describir qué cambió el enriquecimiento %s del proyecto %s',
            run.pk, project.id, exc_info=True)
        _remove_quietly(path)
        return None

    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(suggestions, handle, ensure_ascii=False)
    return suggestions


def _load_suggestions(run):
    path = _suggestions_path(run)
    if not path.is_file():
        return None
    try:
        with open(path, encoding='utf-8') as handle:
            return json.load(handle)
    except (OSError, ValueError):
        logger.warning('No se pudo leer %s', path, exc_info=True)
        return None


def _changes_summary(suggestions):
    """Totales y cuentas por tipo de lo que sugirió la API, para la pantalla."""
    if suggestions is None:
        return {}
    added = [s for s in suggestions if s['change_type'] == 'ADDED']
    removed = [s for s in suggestions if s['change_type'] == 'DELETED']
    return {
        'added_total': len(added),
        'removed_total': len(removed),
        'added_by_type': dict(Counter(s['entity_type'] for s in added)),
        'removed_by_type': dict(Counter(s['entity_type'] for s in removed)),
        'truncated': False,
    }


def _run_reference(run):
    """Cómo se nombra una corrida en la auditoría."""
    # Modelo y parámetros son opcionales: solo se incluyen si se registraron.
    model_info = {
        key: value
        for key, value in (
            ('model_name', run.model_name),
            ('model_parameters', run.model_parameters),
        )
        if value
    }
    return {
        **model_info,
        'run_id': run.pk,
        'mode': run.mode,
        'ontology_file': run.ontology_file,
        'corpus_files': list(run.corpus_files or []),
        # Cada documento con su tamaño y su hash: el nombre solo no dice cuál
        # era si después se lo reemplaza por otro con el mismo nombre.
        'corpus': list(run.corpus or []),
        # Una sugerencia sobre una sesión también usa lo que la sesión ya
        # acumuló, aunque no se lo vuelva a mandar.
        'session_corpus_files': (
            list(run.session.corpus_files or [])
            if run.mode == EnrichmentRun.Mode.SUGGEST and run.session_id else []
        ),
        'started_by': run.started_by.get_username() if run.started_by_id else None,
        'session_id': run.session_id,
        'api_job_id': run.api_job_id,
        'version_id': (run.summary or {}).get('version_id'),
    }


# ---------------------------------------------------------------------------
# 4. Revisar lo cargado
# ---------------------------------------------------------------------------


def pending_review_run(project, filename=None):
    """La corrida cargada en el editor y todavía sin guardar, si hay una.

    Una corrida cargada deja de estar pendiente cuando se guarda (lo marca el
    guardado), cuando se descarta lo cargado o cuando esa ontología se commitea
    por otro camino. Lo segundo y lo tercero no avisan: se notan acá, y la
    corrida pasa a descartada.

    Args:
        project: el proyecto.
        filename: la ontología. Por defecto, la actual del editor.

    Returns:
        La corrida, o None.
    """
    filename = filename or owl_utils.get_current_ontology_filename(project.id)
    if not filename:
        return None

    run = (
        EnrichmentRun.objects
        .filter(project=project, ontology_file=filename, status=EnrichmentRun.Status.APPLIED)
        .select_related('started_by', 'session')
        .order_by('-applied_at', '-id')
        .first()
    )
    if run is None:
        return None

    last = _last_commit_of(project, filename)
    superseded = (last.pk if last else None) != run.applied_base_commit_id
    if superseded or not _has_unsaved_changes(project):
        EnrichmentRun.objects.filter(pk=run.pk, status=EnrichmentRun.Status.APPLIED).update(
            status=EnrichmentRun.Status.DISCARDED, updated_at=timezone.now())
        _prune_quietly(run.pk)
        return None
    return run


def _require_loaded(project, run):
    """Que el gateway tenga cargada la ontología de la corrida."""
    if owl_utils.get_current_ontology_filename(project.id) != run.ontology_file:
        raise EnrichmentRefused(
            f'La ontología del editor no es "{run.ontology_file}".', 'other_ontology')
    try:
        loaded = owl_utils.ensure_ontology_loaded(project.id)
    except Exception as exc:
        log_unavailable(exc)
        raise EnrichmentRefused(
            UNAVAILABLE_MESSAGE, 'gateway_unavailable', 503) from exc
    if not loaded:
        raise EnrichmentRefused(
            'El gateway no tiene cargada la ontología.', 'gateway_unavailable', 503)


def _presence(project, canonicals):
    """Si cada axioma canónico está en la ontología cargada."""
    if not canonicals:
        return []
    try:
        result = owl_utils.find_canonical_axioms(project.id, canonicals)
    except Exception as exc:
        raise EnrichmentRefused(
            f'No se pudo consultar la ontología cargada: {exc}', 'gateway_unavailable', 503,
        ) from exc
    present = result.get('present') or []
    if len(present) != len(canonicals):
        raise EnrichmentRefused(
            'El gateway contestó algo inesperado al revisar las sugerencias.',
            'gateway_unavailable', 503)
    return present


# ---------------------------------------------------------------------------
# Prefijos sugeridos
# ---------------------------------------------------------------------------
#
# Los prefijos no son axiomas: viven en el formato del documento y el diff los
# manda en la cabecera (`header`), sin forma canónica. Igual son parte de lo que
# cambió la API —el resultado puede traer prefijos nuevos, quitar otros o
# apuntar uno a otro espacio de nombres—, así que se revisan junto con los
# axiomas: se aceptan o se rechazan, y al guardar se atribuyen a la API.
#
# Cada fila de prefijo es un nombre con un valor, `"ns2: http://x#"`, con el
# lado de antes y el de después; uno de los dos vacío si el prefijo entra o
# sale. En un documento el nombre es único, así que el estado de una sugerencia
# se lee comparando a dónde apunta ese nombre hoy con lo que propuso la API.


def _prefix_parts(text):
    """`"ns2: http://x#"` -> `("ns2:", "http://x#")`; vacío -> `(None, None)`."""
    text = (text or '').strip()
    if not text:
        return None, None
    name, _, namespace = text.partition(' ')
    return name, namespace.strip()


def _prefix_suggestion(suggestion):
    """Si la sugerencia es un prefijo: `(nombre, antes, después)`.

    `antes` es None si el prefijo no estaba, y `después` es None si la API lo
    quitó. Devuelve None si la sugerencia no es un prefijo.
    """
    value = suggestion.get('value') or {}
    if value.get('type') != 'OntologyHeader' or value.get('kind') != 'prefix':
        return None
    before_name, before = _prefix_parts(value.get('before'))
    after_name, after = _prefix_parts(value.get('after'))
    name = after_name or before_name
    if not name:
        return None
    return name, before, after


def _reviewable(suggestion):
    """Si la sugerencia se puede revisar: un axioma con forma canónica o un prefijo."""
    return bool(suggestion.get('canonical_axiom')) or _prefix_suggestion(suggestion) is not None


def _suggestion_key(change):
    """Con qué se reconoce un cambio (sugerido o del commit), o None.

    Los axiomas, por su forma canónica (ver `_identity`); los prefijos, por los
    dos lados tal como los escribe el diff, que son los mismos al cargar el
    resultado y al guardarlo.
    """
    canonical = change.get('canonical_axiom')
    if canonical:
        return _identity(change.get('change_type'), canonical)
    if _prefix_suggestion(change) is not None:
        value = change.get('value') or {}
        return ('prefix', value.get('before') or '', value.get('after') or '')
    return None


def _prefix_text(prefix):
    """Cómo se lee un prefijo sugerido: `ns2: <http://x#>`, o `: <a> → <b>`."""
    name, before, after = prefix
    if before is not None and after is not None:
        return f'{name} <{before}> → <{after}>'
    return f'{name} <{after if after is not None else before}>'


def _document_prefixes(project):
    """Los prefijos que declara hoy la ontología cargada: nombre -> IRI."""
    try:
        return dict(owl_utils.get_document_prefixes(project.id).get('prefixes') or {})
    except Exception as exc:
        raise EnrichmentRefused(
            f'No se pudieron leer los prefijos de la ontología cargada: {exc}',
            'gateway_unavailable', 503,
        ) from exc


def _prefix_item(index, suggestion, prefix, current):
    """La fila de revisión de un prefijo sugerido, con su estado actual."""
    name, before, after = prefix
    if before is None:
        kind = 'added'
    elif after is None:
        kind = 'removed'
    else:
        kind = 'modified'
    return {
        'id': index,
        'kind': kind,
        'entity_type': suggestion.get('entity_type') or '',
        'entity_name': '',
        'axiom_type': 'Prefix',
        'manchester': _prefix_text(prefix),
        # Aceptada mientras el nombre apunte a donde lo dejó la API (o siga
        # sin estar, si la API lo quitó); si no, la persona lo deshizo.
        'state': 'accepted' if current.get(name) == after else 'rejected',
        'prefix': {'name': name, 'before': before, 'after': after},
    }


def _set_prefix(project, name, current, target):
    """Deja el prefijo `name` apuntando a `target` (None: que no esté).

    Pasa por el mismo camino que editar un prefijo a mano, así que queda en lo
    que se va a guardar.

    Returns:
        Si hubo que cambiar algo.

    Raises:
        GatewayOperationError: si el gateway rechazó el cambio (un nombre o
            una IRI que el editor no acepta, por ejemplo).
    """
    if current == target:
        return False
    if target is None:
        owl_utils.edit_prefix(project.id, name, '', '', remove=True)
    elif current is None:
        owl_utils.edit_prefix(project.id, None, name, target)
    else:
        owl_utils.edit_prefix(project.id, name, name, target)
    return True


def _items(project, suggestions):
    """Las sugerencias con su estado actual: aceptada (sigue) o rechazada."""
    canonicals = [s.get('canonical_axiom') or '' for s in suggestions]
    present = _presence(project, [c for c in canonicals if c])
    by_canonical = dict(zip([c for c in canonicals if c], present))
    # Los prefijos se leen una sola vez, y solo si la API cambió alguno.
    prefixes = None

    items = []
    for index, suggestion in enumerate(suggestions):
        canonical = suggestion.get('canonical_axiom') or ''
        if not canonical:
            prefix = _prefix_suggestion(suggestion)
            if prefix is not None:
                if prefixes is None:
                    prefixes = _document_prefixes(project)
                items.append(_prefix_item(index, suggestion, prefix, prefixes))
            continue
        here = by_canonical.get(canonical, False)
        added = suggestion['change_type'] == 'ADDED'
        value = suggestion.get('value') or {}
        items.append({
            'id': index,
            'kind': 'added' if added else 'removed',
            'entity_type': suggestion.get('entity_type') or '',
            'entity_name': suggestion.get('entity_name') or '',
            'axiom_type': value.get('type') or '',
            'manchester': value.get('manchester') or '',
            'state': 'accepted' if here == added else 'rejected',
        })

    # Una declaración sacada no saca a la entidad si otro axioma todavía la
    # nombra: al guardar, la OWL API la vuelve a declarar. Se la muestra como lo
    # que va a quedar guardado, en vez de como rechazada.
    by_index = {item['id']: item for item in items}
    for iri, index in _declared_entities(suggestions).items():
        item = by_index.get(index)
        if item is None or item['state'] != 'rejected':
            continue
        if any(
            other['state'] == 'accepted' and other['kind'] == 'added'
            and other['id'] != index and _mentions(suggestions[other['id']], iri)
            for other in items
        ):
            item['state'] = 'accepted'
    return items


def review(project):
    """La revisión pendiente de la ontología actual del editor.

    Returns:
        `None` si no hay nada cargado sin guardar; si no, un dict con la
        corrida (`run`), cada sugerencia con su estado (`items`), las cuentas
        (`counts`) y las entidades nuevas que propuso la API (`entities`), que
        es lo que el editor usa para marcarlas en el árbol y en las listas.
        Si la corrida no tiene el detalle de las sugerencias (no se pudo
        calcular al cargarla) `available` viene en False.
    """
    run = pending_review_run(project)
    if run is None:
        return None

    suggestions = _load_suggestions(run)
    if suggestions is None:
        return {'run': run, 'available': False, 'items': [], 'counts': {}, 'entities': {}}

    _require_loaded(project, run)
    items = _items(project, suggestions)

    # Una entidad es "nueva de la API" si su declaración es una sugerencia que
    # sigue en pie: así se la marca en el árbol de clases y en las listas.
    entities = {}
    for item in items:
        if (
            item['kind'] == 'added'
            and item['axiom_type'] == 'Declaration'
            and item['state'] == 'accepted'
            and item['entity_name']
        ):
            entities[item['entity_name']] = item['entity_type']

    counts = Counter(item['state'] for item in items)
    return {
        'run': run,
        'available': True,
        'items': items,
        'entities': entities,
        'counts': {
            'total': len(items),
            'accepted': counts.get('accepted', 0),
            'rejected': counts.get('rejected', 0),
        },
    }


def _declared_entities(suggestions):
    """Las entidades nuevas que propuso la API: IRI -> índice de su declaración."""
    declared = {}
    for index, suggestion in enumerate(suggestions):
        value = suggestion.get('value') or {}
        name = suggestion.get('entity_name') or ''
        if (
            suggestion['change_type'] == 'ADDED'
            and value.get('type') == 'Declaration'
            and suggestion.get('canonical_axiom')
            and ':' in name
        ):
            declared[name] = index
    return declared


def _mentions(suggestion, iri):
    """Si el axioma de la sugerencia nombra a esa entidad."""
    return f'<{iri}>' in (suggestion.get('canonical_axiom') or '')


def _with_dependencies(suggestions, chosen, action):
    """Agrega a lo elegido las sugerencias que dependen de eso.

    Una entidad que propuso la API existe mientras algún axioma la nombre: OWL
    no exige declararla, y al guardar la OWL API la vuelve a declarar si sigue
    en uso. Por eso rechazar la declaración de una clase nueva no alcanza para
    sacarla: si queda, por ejemplo, la aserción de un individuo de esa clase,
    la clase sigue ahí (sin su superclase) y al guardar reaparece declarada.

    - Rechazar la declaración de una entidad nueva rechaza también las demás
      sugerencias de agregar que la nombran (aserciones de sus individuos,
      subclases suyas, etiquetas).
    - Aceptar una sugerencia que nombra una entidad nueva acepta también la
      declaración de esa entidad, para no dejar un axioma sobre algo que no
      existe.

    Args:
        suggestions: todas las sugerencias de la corrida.
        chosen: índices elegidos por la persona.
        action: `reject` o `accept`.

    Returns:
        Los índices a aplicar, ordenados.
    """
    declared = _declared_entities(suggestions)
    result = set(chosen)

    if action == 'reject':
        rejected_entities = [iri for iri, index in declared.items() if index in result]
        for index, suggestion in enumerate(suggestions):
            if suggestion['change_type'] != 'ADDED' or index in result:
                continue
            if any(_mentions(suggestion, iri) for iri in rejected_entities):
                result.add(index)
    else:
        for index in list(result):
            suggestion = suggestions[index]
            if suggestion['change_type'] != 'ADDED':
                continue
            for iri, declaration in declared.items():
                if declaration != index and _mentions(suggestion, iri):
                    result.add(declaration)

    return sorted(result)


def review_action(project, user, action, ids):
    """Rechaza o vuelve a aceptar sugerencias de la corrida cargada.

    Rechazar una sugerencia de agregar es sacar ese axioma; rechazar una de
    quitar es volver a ponerlo. Aceptar deshace un rechazo. Todo pasa por el
    gateway como cualquier edición, así que queda en lo que se va a guardar.

    Arrastra lo que depende de lo elegido (ver `_with_dependencies`):
    rechazar una clase nueva rechaza también lo que la usa.

    El gateway puede no saber leer el axioma de alguna sugerencia (su forma
    canónica no parsea). Esas quedan como estaban, y se cuentan aparte para
    que la persona sepa que el clic no hizo nada con ellas.

    Args:
        project: el proyecto.
        user: quien revisa.
        action: `reject` o `accept`.
        ids: los `id` de las sugerencias (como los devuelve `review`), o
            `'all'` para todas.

    Returns:
        `(changed, failed)`: cuántos axiomas cambiaron y cuántas sugerencias
        no se pudieron aplicar.

    Raises:
        EnrichmentRefused: si no hay revisión pendiente o el pedido no sirve.
    """
    if action not in ('reject', 'accept'):
        raise EnrichmentRefused(f'Acción desconocida: "{action}".', 'unknown_action', 400)

    run = pending_review_run(project)
    if run is None:
        raise EnrichmentRefused(
            'No hay sugerencias de enriquecimiento cargadas sin guardar.', 'no_review')
    suggestions = _load_suggestions(run)
    if suggestions is None:
        raise EnrichmentRefused(
            'Esta corrida no tiene el detalle de sus sugerencias.', 'review_unavailable')
    _require_loaded(project, run)

    if ids == 'all':
        chosen = list(range(len(suggestions)))
    else:
        try:
            chosen = sorted({int(i) for i in ids})
        except (TypeError, ValueError) as exc:
            raise EnrichmentRefused('Sugerencias inválidas.', 'bad_ids', 400) from exc
        if any(i < 0 or i >= len(suggestions) for i in chosen):
            raise EnrichmentRefused('Sugerencias inválidas.', 'bad_ids', 400)

    chosen = _with_dependencies(suggestions, chosen, action)

    # Qué hay que hacerle a la ontología: rechazar lo agregado y aceptar lo
    # quitado es sacar; lo contrario es poner. Un prefijo, en cambio, es un
    # nombre con un valor: rechazarlo es volverlo al de antes y aceptarlo,
    # dejarlo como lo propuso la API.
    to_remove, to_add = [], []
    prefix_targets = []
    for index in chosen:
        suggestion = suggestions[index]
        canonical = suggestion.get('canonical_axiom') or ''
        if not canonical:
            prefix = _prefix_suggestion(suggestion)
            if prefix is not None:
                name, before, after = prefix
                prefix_targets.append((name, after if action == 'accept' else before))
            continue
        added = suggestion['change_type'] == 'ADDED'
        if (action == 'reject') == added:
            to_remove.append(canonical)
        else:
            to_add.append(canonical)

    changed = 0
    failed = []
    try:
        for canonicals, add in ((to_remove, False), (to_add, True)):
            if not canonicals:
                continue
            result = owl_utils.apply_canonical_axioms(project.id, canonicals, add=add)
            changed += result['applied']
            failed += result.get('failed') or []
    except owl_utils.GatewayOperationError as exc:
        raise EnrichmentRefused(exc.message, 'gateway_rejected', 422) from exc
    except Exception as exc:
        log_unavailable(exc)
        raise EnrichmentRefused(
            UNAVAILABLE_MESSAGE, 'gateway_unavailable', 503) from exc

    if prefix_targets:
        current = _document_prefixes(project)
        for name, target in prefix_targets:
            try:
                if not _set_prefix(project, name, current.get(name), target):
                    continue
            except owl_utils.GatewayOperationError as exc:
                # Como un axioma que no se pudo leer: queda como estaba y se
                # cuenta aparte, sin cortar el resto.
                failed.append(f'{name} ({exc.message})')
                continue
            except Exception as exc:
                log_unavailable(exc)
                raise EnrichmentRefused(
                    UNAVAILABLE_MESSAGE, 'gateway_unavailable', 503) from exc
            changed += 1
            if target is None:
                current.pop(name, None)
            else:
                current[name] = target

    if failed:
        logger.warning(
            'El gateway no pudo leer %s sugerencias del enriquecimiento %s del proyecto %s: %s',
            len(failed), run.pk, project.id, failed[:5])

    if changed:
        try:
            owl_utils.bump_revision(project.id)
        except Exception:
            logger.warning('No se pudo marcar la revisión del proyecto %s', project.id, exc_info=True)
    return changed, len(failed)


# ---------------------------------------------------------------------------
# 5. Guardar: atribuir cada cambio
# ---------------------------------------------------------------------------


# Un id de nodo en blanco en la forma canónica de un axioma (`_:genid123`).
_BLANK_ID = re.compile(r'_:[^\s()]+')


def _identity(change_type, canonical):
    """Con qué se reconoce un cambio al compararlo con las sugerencias.

    Los ids de los nodos en blanco los inventa cada carga de la ontología, así
    que el mismo axioma leído al cargar el resultado y al guardar se escribe
    distinto. Sin ellos se compara lo que el axioma dice.
    """
    return change_type, _BLANK_ID.sub('_:x', canonical or '')


def attribute_changes(run, changes):
    """Marca qué cambios de un guardado sugirió la API, y resume la revisión.

    Un cambio del commit es de la API si coincide (misma forma canónica, mismo
    sentido) con una de sus sugerencias; el resto lo hizo la persona. Las
    sugerencias que no llegaron al commit son las que se rechazaron.

    Args:
        run: la corrida cargada que se está guardando.
        changes: los cambios del commit (`changes_from_diff`). Se modifican:
            los de la API llevan `origin: 'enrichment'` y el id de la corrida
            en su `value`.

    Returns:
        `(changes, metadata)`: la lista y lo que va en el historial del commit.
    """
    suggestions = _load_suggestions(run) or []
    # Los axiomas y también los prefijos: no son axiomas, pero también los
    # cambia la API, y si no estuvieran acá se contarían como cambios a mano.
    suggested = {
        key for key in (_suggestion_key(s) for s in suggestions) if key is not None
    }

    def mark(change, implied=False):
        value = dict(change.get('value') or {})
        value['origin'] = 'enrichment'
        value['enrichment_run'] = run.pk
        if implied:
            value['implied'] = True
        change['value'] = value

    from_api = 0
    in_commit = set()
    api_entities = set()
    for change in changes:
        key = _suggestion_key(change)
        if key is not None and key in suggested:
            mark(change)
            from_api += 1
            in_commit.add(key)
            if change.get('change_type') == 'ADDED':
                api_entities.add(change.get('entity_name') or '')

    # Al guardar, la OWL API declara explícitamente las entidades que el
    # resultado solo usaba (un individuo que aparece en una aserción, por
    # ejemplo). Esa declaración no estaba entre las sugerencias, pero tampoco la
    # hizo la persona: existe porque se aceptó lo que sugirió la API.
    for change in changes:
        value = change.get('value') or {}
        if (
            value.get('origin') != 'enrichment'
            and change.get('change_type') == 'ADDED'
            and value.get('type') == 'Declaration'
            and (change.get('entity_name') or '') in api_entities
        ):
            mark(change, implied=True)
            from_api += 1

    rejected = [
        s for s in suggestions
        if _suggestion_key(s) is not None and _suggestion_key(s) not in in_commit
    ]
    review_summary = {
        'suggested': len(suggested),
        'accepted': len(in_commit),
        'rejected': len(rejected),
        'user_changes': len(changes) - from_api,
    }
    metadata = {
        'enrichment': {
            **_run_reference(run),
            **review_summary,
            'rejected_items': [
                _rejected_item(s) for s in rejected[:REJECTED_DETAIL_LIMIT]
            ],
            'rejected_truncated': len(rejected) > REJECTED_DETAIL_LIMIT,
        },
    }
    return changes, metadata


def _rejected_item(suggestion):
    """Cómo se describe en el historial del commit una sugerencia rechazada."""
    prefix = _prefix_suggestion(suggestion)
    item = {
        'change_type': suggestion['change_type'],
        'entity_type': suggestion.get('entity_type') or '',
        'entity_name': suggestion.get('entity_name') or '',
        'manchester': (
            _prefix_text(prefix) if prefix is not None
            else (suggestion.get('value') or {}).get('manchester') or ''
        ),
    }
    if prefix is not None:
        name, before, after = prefix
        item['prefix'] = {'name': name, 'before': before, 'after': after}
    return item


def mark_saved(run, commit, metadata):
    """La corrida cargada quedó guardada en `commit`."""
    summary = (metadata or {}).get('enrichment') or {}
    EnrichmentRun.objects.filter(pk=run.pk).update(
        status=EnrichmentRun.Status.SAVED,
        saved_commit=commit,
        review={k: summary.get(k) for k in ('suggested', 'accepted', 'rejected', 'user_changes')},
        updated_at=timezone.now(),
    )
    # Lo aceptado está en el commit y lo rechazado en la auditoría.
    _prune_quietly(run.pk)


def mark_all_rejected(project, user, run):
    """Se guardó sin que quedara nada: la persona rechazó todo lo que sugirió la API.

    No deja nada en la auditoría: no hubo cambio en la ontología ni en el
    proyecto. Lo que se rechazó queda en la corrida (`review`), que es donde se
    consulta.
    """
    suggestions = _load_suggestions(run) or []
    total = len([s for s in suggestions if _reviewable(s)])
    EnrichmentRun.objects.filter(pk=run.pk).update(
        status=EnrichmentRun.Status.DISCARDED,
        review={'suggested': total, 'accepted': 0, 'rejected': total, 'user_changes': 0},
        updated_at=timezone.now(),
    )
    _prune_quietly(run.pk)


def _prune_quietly(run_id):
    """`prune_run_files` de mejor esfuerzo: un archivo que no se pudo borrar
    ocupa lugar, pero no tiene que tumbar lo que se estaba haciendo."""
    try:
        prune_run_files(EnrichmentRun.objects.select_related('project').get(pk=run_id))
    except Exception:
        logger.warning('No se pudieron limpiar los archivos de la corrida %s', run_id, exc_info=True)


def prune_after_commit(project_id, ontology_file):
    """Después de un commit de esa ontología: sus resultados viejos ya no se cargan.

    La engancha `EnrichmentConfig` a cada `ProjectCommit` nuevo, venga del
    editor, de una restauración o de un import.
    """
    from projects.models import Project

    try:
        prune_project_files(Project.objects.get(pk=project_id), ontology_file)
    except Exception:
        logger.warning(
            'No se pudieron limpiar los resultados del proyecto %s', project_id, exc_info=True)
