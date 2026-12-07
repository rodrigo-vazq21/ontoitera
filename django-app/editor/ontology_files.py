"""Las ontologías de un proyecto como archivos: nombres, alta, renombre y eliminación.

Cada ontología es una fila de `projects.ProjectOntologyFile` y un `.owl` en el
repositorio del proyecto. Renombrar y eliminar cambian las dos cosas a la vez y
dejan un guardado: en git, porque el árbol de trabajo tiene que coincidir con el
último commit, y en la auditoría, porque es algo que le pasó a la ontología.

La historia no se toca. Renombrar no reescribe los guardados anteriores, que
siguen diciendo cómo se llamaba el archivo entonces, y eliminar no borra nada:
la ontología queda marcada y su contenido sigue en git, de donde lo recupera
cualquier restauración de uno de sus guardados.
"""
import logging
import re

from django.core.exceptions import ValidationError
from django.db import IntegrityError, models, transaction
from django.db.models.functions import Lower
from django.utils import timezone

from audit.models import ProjectCommitChange, ProjectHistory
from audit.serializers import display_name
from core.fsutils import STAGED_UPLOAD_NAME
from core.ontology_entities import OntologyEntityType
from ontoitera.owl_gateway import forget_project
from projects import utils as project_utils
from projects.models import ProjectOntologyFile
from versioning import repository
from versioning import utils as versioning_utils

from . import utils as owl_utils


logger = logging.getLogger(__name__)


# Lo que no puede ir en un nombre de archivo en Windows, que es el más
# restrictivo de los sistemas donde corre la aplicación, más los separadores de
# carpeta: el nombre es siempre el de un archivo suelto en la raíz del
# repositorio.
_FORBIDDEN_CHARACTERS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

# Nombres que Windows reserva para dispositivos, con cualquier extensión.
_WINDOWS_DEVICES = {
    'con', 'prn', 'aux', 'nul',
    *(f'com{number}' for number in range(1, 10)),
    *(f'lpt{number}' for number in range(1, 10)),
}

MAX_FILENAME_LENGTH = 255


class OntologyFileRefused(Exception):
    """La operación no se puede hacer en el estado actual del proyecto.

    Lleva un código para que la pantalla muestre el motivo en su idioma, y el
    status HTTP con que responder.
    """

    def __init__(self, message, code, status=409):
        """Guarda el motivo.

        Args:
            message: qué pasa, en español.
            code: identificador estable del motivo.
            status: status HTTP de la respuesta.
        """
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status


def normalize_filename(raw):
    """El nombre de archivo con que quedaría una ontología, o por qué no sirve.

    Se agrega `.owl` si falta, como al importar: todo el proyecto trabaja con
    ese formato.

    Args:
        raw: lo que escribió la persona.

    Returns:
        El nombre, con su extensión.

    Raises:
        ValidationError: si queda vacío, lleva caracteres que un sistema de
            archivos no admite, empieza con punto o es demasiado largo.
    """
    name = str(raw or '').strip()
    if name.lower().endswith('.owl'):
        name = name[:-len('.owl')].rstrip() + '.owl'
    else:
        name = f'{name}.owl'

    stem = name[:-len('.owl')]
    if not stem:
        raise ValidationError('Falta el nombre del archivo.')
    if _FORBIDDEN_CHARACTERS.search(name):
        raise ValidationError(
            'El nombre no puede llevar barras ni ninguno de estos caracteres: < > : " | ? *'
        )
    if stem.startswith('.') or stem.endswith('.'):
        raise ValidationError('El nombre no puede empezar ni terminar con un punto.')
    if stem.split('.')[0].lower() in _WINDOWS_DEVICES:
        raise ValidationError('Ese nombre está reservado por el sistema.')
    if len(name) > MAX_FILENAME_LENGTH:
        raise ValidationError(
            f'El nombre es demasiado largo: como mucho {MAX_FILENAME_LENGTH} caracteres.'
        )
    if name == STAGED_UPLOAD_NAME:
        raise ValidationError('Ese nombre está reservado por la aplicación.')
    return name


def ensure_name_free(project, name, *, ontology=None):
    """Corta si otra ontología del proyecto ya usa ese nombre.

    Sin distinguir mayúsculas, como el import: en Windows `Pizza.owl` y
    `pizza.owl` son el mismo archivo. Mira también la carpeta, por un `.owl`
    que haya entrado por fuera.

    Args:
        project: proyecto.
        name: nombre ya normalizado.
        ontology: la ontología que lo quiere, que no choca consigo misma.

    Raises:
        OntologyFileRefused: `name_taken` si está ocupado.
    """
    other = project_utils.ontology_named(project, name)
    if other is not None and (ontology is None or other.pk != ontology.pk):
        raise OntologyFileRefused(
            f'El proyecto ya tiene una ontología llamada {other.filename}.',
            'name_taken',
        )


def register(project, filename, user=None):
    """La fila de una ontología que acaba de entrar al proyecto.

    La llaman el import y la creación, después de dejar el archivo en su lugar.
    Puede que ya exista: un pedido que listó las ontologías en el medio la dio
    de alta al encontrar el archivo, y ahí solo falta decir quién la trajo.

    Args:
        project: proyecto.
        filename: nombre del `.owl`.
        user: quien la trajo.

    Returns:
        La ProjectOntologyFile.
    """
    existing = ProjectOntologyFile.objects.named(project, filename)
    if existing is None:
        try:
            with transaction.atomic():
                return ProjectOntologyFile.objects.create(
                    project=project, filename=filename, created_by=user,
                )
        except IntegrityError:
            existing = ProjectOntologyFile.objects.named(project, filename)
    if existing.created_by_id is None and user is not None:
        existing.created_by = user
        existing.save(update_fields=['created_by'])
    return existing


def list_payload(project):
    """Las ontologías del proyecto, para la pantalla.

    Solo las activas cuyo archivo está en la carpeta: una que se borró por
    fuera de la aplicación no se puede abrir.

    Args:
        project: proyecto.

    Returns:
        Lista de dicts con `id`, `filename`, `created_at`, `created_by` y
        `is_current`, ordenada por nombre.
    """
    project_utils.sync_ontology_files(project)
    present = set(owl_utils.list_ontology_files(project.id))
    current = owl_utils.get_current_ontology_filename(project.id)
    rows = (
        ProjectOntologyFile.objects.active()
        .filter(project=project)
        .select_related('created_by')
        .order_by(Lower('filename'), 'id')
    )
    return [
        {
            'id': row.id,
            'filename': row.filename,
            'created_at': row.created_at.isoformat(),
            'created_by': display_name(row.created_by) if row.created_by_id else None,
            'is_current': row.filename == current,
        }
        for row in rows
        if row.filename in present
    ]


def get_active(project, ontology_id):
    """La ontología activa del proyecto con ese id.

    Args:
        project: proyecto.
        ontology_id: PK de la ontología.

    Returns:
        La ProjectOntologyFile.

    Raises:
        OntologyFileRefused: `not_found` con 404 si no es del proyecto o ya se
            eliminó.
    """
    ontology = (
        ProjectOntologyFile.objects.active()
        .filter(project=project, pk=ontology_id)
        .first()
    )
    if ontology is None:
        raise OntologyFileRefused('Esa ontología no está en el proyecto.', 'not_found', 404)
    return ontology


def _is_current(project, ontology):
    """Si es la ontología que el proyecto tiene abierta.

    Args:
        project: proyecto.
        ontology: la ontología.

    Returns:
        True si es la que se edita.
    """
    current = owl_utils.get_current_ontology_filename(project.id)
    return bool(current) and current.casefold() == ontology.filename.casefold()


def _ensure_nothing_pending(project, ontology):
    """Corta si mover o sacar el archivo se llevaría trabajo sin guardar.

    Son tres lugares donde puede haber trabajo que el último guardado no tiene:

    - la memoria del gateway, si es la ontología abierta: lo editado vive ahí
      hasta guardar;
    - el archivo, si el barrido por inactividad volcó lo editado y nadie lo
      guardó todavía;
    - un enriquecimiento cargándose en el editor, o cargado y sin revisar.

    Args:
        project: proyecto.
        ontology: la ontología que se va a renombrar o eliminar.

    Raises:
        OntologyFileRefused: `unsaved_changes`, `unsaved_changes_unknown` si no
            se le pudo preguntar al gateway, o `enrichment_pending`.
    """
    from enrichment.models import EnrichmentRun

    name = ontology.filename
    if _is_current(project, ontology):
        try:
            unsaved = owl_utils.ask_unsaved_changes(project.id)
        except Exception:
            # Sin respuesta no se puede dar por hecho que no hay nada: lo que
            # hubiera se perdería.
            raise OntologyFileRefused(
                'No se pudo verificar si existen cambios sin guardar. Vuelva a intentar.',
                'unsaved_changes_unknown',
            )
        if unsaved:
            raise OntologyFileRefused(
                f'{name} tiene cambios sin guardar. Guardalos o descartalos antes.',
                'unsaved_changes',
            )

    if repository.exists(project) and name in repository.pending_paths(project):
        raise OntologyFileRefused(
            f'{name} tiene cambios sin guardar. Guardalos o descartalos antes.',
            'unsaved_changes',
        )

    busy = EnrichmentRun.objects.filter(project=project, ontology_file=name).filter(
        models.Q(status=EnrichmentRun.Status.APPLIED)
        | models.Q(phase=EnrichmentRun.Phase.LOADING)
    )
    if busy.exists():
        raise OntologyFileRefused(
            f'Hay un enriquecimiento cargado en el editor sobre {name}. Guardalo o '
            'descartalo antes.',
            'enrichment_pending',
        )


def _commit_or_refuse(project, **kwargs):
    """Registra el guardado, traduciendo un proyecto que no admite commits.

    Args:
        project: proyecto.
        **kwargs: lo que va a `record_ontology_commit`.

    Returns:
        El ProjectCommit.

    Raises:
        OntologyFileRefused: `not_committable` si hay un cierre de versión
            pendiente o no hay versión abierta.
    """
    try:
        return versioning_utils.record_ontology_commit(project, **kwargs)
    except ValidationError as exc:
        raise OntologyFileRefused(' '.join(exc.messages), 'not_committable')


def rename(project, ontology, raw_name, user, justification=''):
    """Cambia el nombre del archivo de una ontología.

    La IRI no cambia, ni el contenido: es el mismo documento con otro nombre.
    Los imports de las otras ontologías del proyecto tampoco se rompen, porque
    el gateway los resuelve por la IRI y no por el nombre del archivo.

    Queda un guardado con el archivo movido, así que los resultados de
    enriquecimiento sin cargar y las sesiones iterativas de esta ontología
    dejan de servir, como con cualquier guardado.

    Args:
        project: proyecto.
        ontology: la ontología, activa.
        raw_name: el nombre nuevo, tal como lo escribió la persona.
        user: quien la renombra.
        justification: texto opcional para la auditoría.

    Returns:
        El ProjectCommit del renombre.

    Raises:
        ValidationError: si el nombre no sirve.
        OntologyFileRefused: si está ocupado, es el mismo, hay trabajo sin
            guardar o el proyecto no admite commits.
    """
    new_name = normalize_filename(raw_name)
    old_name = ontology.filename
    if new_name == old_name:
        raise OntologyFileRefused('La ontología ya se llama así.', 'same_name', 400)
    ensure_name_free(project, new_name, ontology=ontology)
    _ensure_nothing_pending(project, ontology)
    is_current = _is_current(project, ontology)
    root = repository.repo_path(project)

    with project_utils.project_lock(project.pk):
        ontology.refresh_from_db()
        if ontology.is_deleted:
            raise OntologyFileRefused('Esa ontología no está en el proyecto.', 'not_found', 404)

        # La fila primero: si otro pedido encuentra el archivo nuevo en la
        # carpeta y lo quiere dar de alta, el índice único lo frena hasta que
        # esto termine.
        ontology.filename = new_name
        ontology.save(update_fields=['filename'])
        try:
            repository.move_path(project, old_name, new_name)
            # El archivo de estado no participa de la transacción ni de git.
            # Se actualiza antes del commit para que un fallo de E/S todavía
            # pueda volver tanto el archivo como la fila al estado anterior.
            # Después de avanzar HEAD, `reset_paths_to_head` ya restauraría
            # contra el nombre nuevo y dejaría git desincronizado de la base.
            if is_current:
                owl_utils.set_current_ontology_filename(project.id, new_name)
            commit = _commit_or_refuse(
                project,
                user=user,
                subject=f'Renombrar {old_name} a {new_name}',
                paths=[new_name],
                ontology_file=new_name,
                ontology=ontology,
                commit_description=justification or None,
                event_type=ProjectHistory.EventType.ONTOLOGY_RENAMED,
                changes=[{
                    'change_type': ProjectCommitChange.ChangeType.RENAMED,
                    'entity_type': OntologyEntityType.ONTOLOGY_FILE,
                    'entity_name': new_name,
                    'value': {'from': old_name, 'to': new_name},
                }],
            )
        except Exception:
            # La fila vuelve con la transacción del candado; el archivo, a mano.
            repository.reset_paths_to_head(project, [old_name, new_name])
            if is_current:
                try:
                    owl_utils.set_current_ontology_filename(project.id, old_name)
                except Exception:
                    logger.error(
                        'No se pudo restaurar la ontología actual del proyecto %s',
                        project.id,
                        exc_info=True,
                    )
            raise

    if is_current:
        # Lo que el gateway tiene en memoria es este mismo documento: se le
        # corrige el nombre en vez de dejar que lo vuelva a leer entero.
        old_path = str(root / old_name)
        try:
            if owl_utils.is_ontology_loaded(project.id, old_path):
                owl_utils.adopt_loaded_path(project.id, str(root / new_name))
        except Exception:
            logger.warning(
                'No se pudo reapuntar la ontología del proyecto %s; se recargará sola',
                project.id, exc_info=True,
            )
    return commit


def delete(project, ontology, user, justification=''):
    """Saca una ontología del proyecto.

    El archivo sale del repositorio con un guardado, y la fila queda marcada
    como eliminada. Nada de su historia se borra: los guardados, la auditoría y
    las vistas de grafo siguen colgados de ella, y restaurar cualquiera de sus
    guardados la recupera.

    Si era la que estaba abierta, el proyecto queda sin ontología en uso y el
    gateway la suelta de memoria. Las pantallas de los demás se enteran por el
    pulso: cambia el token de la ontología y desaparece el archivo en uso.

    Args:
        project: proyecto.
        ontology: la ontología, activa.
        user: quien la elimina.
        justification: texto opcional para la auditoría.

    Returns:
        `(commit, era_la_abierta)`.

    Raises:
        OntologyFileRefused: si hay trabajo sin guardar o el proyecto no admite
            commits.
    """
    _ensure_nothing_pending(project, ontology)
    is_current = _is_current(project, ontology)
    name = ontology.filename
    path = repository.repo_path(project) / name

    with project_utils.project_lock(project.pk):
        ontology.refresh_from_db()
        if ontology.is_deleted:
            raise OntologyFileRefused('Esa ontología no está en el proyecto.', 'not_found', 404)

        ontology.deleted_at = timezone.now()
        ontology.deleted_by = user
        ontology.save(update_fields=['deleted_at', 'deleted_by'])
        try:
            # Igual que en el renombre: el estado se toca antes de avanzar
            # HEAD. Si falla el borrado o el commit, el bloque de recuperación
            # puede reponer el nombre anterior junto con el archivo y la fila.
            if is_current:
                owl_utils.clear_current_ontology_filename(project.id)
            path.unlink(missing_ok=True)
            commit = _commit_or_refuse(
                project,
                user=user,
                subject=f'Eliminar {name}',
                paths=[name],
                ontology_file=name,
                ontology=ontology,
                commit_description=justification or None,
                event_type=ProjectHistory.EventType.ONTOLOGY_DELETED,
                changes=[{
                    'change_type': ProjectCommitChange.ChangeType.DELETED,
                    'entity_type': OntologyEntityType.ONTOLOGY_FILE,
                    'entity_name': name,
                    'value': {'deleted': True},
                }],
            )
        except Exception:
            repository.reset_paths_to_head(project, [name])
            if is_current:
                try:
                    owl_utils.set_current_ontology_filename(project.id, name)
                except Exception:
                    logger.error(
                        'No se pudo restaurar la ontología actual del proyecto %s',
                        project.id,
                        exc_info=True,
                    )
            raise

    if is_current:
        # Sin esto el gateway la seguiría sirviendo: decide qué tiene cargado
        # por la ruta, y no mira si el archivo sigue ahí.
        forget_project(project.id)
    return commit, is_current
