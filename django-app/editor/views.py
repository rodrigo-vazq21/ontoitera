import functools
import json
import logging
import os
import shutil
import tempfile

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import JsonResponse, StreamingHttpResponse
from django.views.decorators.http import require_http_methods

from audit import utils as audit_utils
from audit.models import ProjectCommitChange, ProjectHistory
from audit.serializers import display_name
from core.fsutils import STAGED_UPLOAD_NAME
from core.ontology_entities import OntologyEntityType
from ontoitera.owl_gateway import is_gateway_running, unavailable_response
from projects import utils as project_utils
from accounts.models import PreferenceProjectDisplay
from projects.models import Project
from quality import recording as quality_recording
from quality import services as quality_services
from versioning import editing
from versioning import repository
from versioning import utils as versioning_utils

from enrichment import services as enrichment_services

from . import change_descriptors
from . import ontology_files
from . import utils as owl_utils


logger = logging.getLogger(__name__)


# Cada proyecto guarda sus .owl en su propia carpeta, que además es un
# repositorio git (ver versioning/repository.py). La raíz se lee del setting.

def _call_gateway(func, *args, **kwargs):
    """Invoca una función de `editor/utils.py` que llama al gateway y
    traduce sus excepciones a la respuesta HTTP correspondiente.

    Devuelve `(resultado, None)` si salió bien, o `(None, respuesta_error)`
    si hubo que cortar: 422 si el gateway rechazó la operación
    (`GatewayOperationError`), 500 si la operación falló dentro de Java y 503
    si no se lo pudo alcanzar (ver `unavailable_response`). Así ninguna vista
    repite ese try/except.
    """
    try:
        return func(*args, **kwargs), None
    except owl_utils.GatewayOperationError as e:
        return None, JsonResponse({'error': e.message}, status=422)
    except Exception as e:
        return None, unavailable_response(e)


# Lo que recibe quien importa un archivo que no es una ontología válida. Lleva
# código porque el texto está solo en español: la pantalla traduce por el código.
INVALID_IMPORT = {
    'error': 'No es posible analizar la ontología importada, revisar el formato.',
    'code': 'invalid_ontology',
}


def _load_file(project, file_path, shown_name, refusal):
    """Carga un archivo en el gateway sin mostrar por qué lo rechazó.

    El motivo que da la OWL API va al registro del servidor: son cientos de
    líneas, una por cada parser que probó, con la ruta del archivo.

    Args:
        project: proyecto en el que se carga.
        file_path: el archivo a cargar.
        shown_name: su nombre, para el registro. Puede no ser el de `file_path`,
            que en una importación es el temporal.
        refusal: el cuerpo de la respuesta si el gateway lo rechaza.

    Returns:
        `(iri, None)`, o `(None, respuesta)`: 422 si el gateway rechazó el
        archivo, 503 si no se lo pudo alcanzar.
    """
    try:
        return owl_utils.load_ontology(project.id, file_path), None
    except owl_utils.GatewayOperationError as exc:
        logger.warning(
            'El gateway no pudo abrir %s del proyecto %s: %s',
            shown_name, project.id, exc.message,
        )
        return None, JsonResponse(refusal, status=422)
    except Exception as exc:
        return None, unavailable_response(exc)


def _require_committable(project):
    """Corta si el proyecto no puede recibir un commit, antes de tocar el disco.

    Sin esto, importar o guardar con un cierre de versión pendiente escribe el
    archivo igual y recién falla al commitear: el archivo queda sin commitear,
    el árbol sucio, y a partir de ahí no se puede cerrar ninguna versión hasta
    que alguien descarte.
    """
    try:
        versioning_utils.ensure_can_commit(project)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=409)
    return None


def _commit_ontology(project, user, subject, filename, description=None, changes=(),
                     history_metadata=None, event_type=None):
    """Registra en git y en la base el estado actual de `filename`.

    Devuelve (payload_del_commit, None) o (None, respuesta_de_error). El payload
    es None cuando no había nada que commitear, que no es un error: guardar sin
    haber cambiado nada no genera commit ni consume un número de versión.

    `changes` son los axiomas que cambiaron, ya descritos. Los resuelve quien
    llama porque el momento de leerlos depende del caso: al guardar hay que
    hacerlo antes de escribir el archivo, y al importar no hay diario que leer.

    La entrada del historial lleva además los prefijos del documento
    (`metadata["document"]`), para que la auditoría abrevie sus IRIs aunque
    después se cargue otra ontología.
    """
    # Antes del candado: es una consulta al gateway y no hace falta tener a
    # nadie esperando por ella.
    document = _document_of_loaded(project)
    if document is not None:
        history_metadata = {**(history_metadata or {}), 'document': document}

    try:
        with project_utils.project_lock(project.id):
            commit = versioning_utils.record_ontology_commit(
                project,
                user,
                subject,
                [filename],
                ontology_file=filename,
                commit_description=description,
                changes=changes,
                history_metadata=history_metadata,
                event_type=event_type,
            )
    except ValidationError as exc:
        return None, JsonResponse({'error': exc.messages}, status=409)

    if commit is None:
        return None, None

    _record_quality(project, commit)

    return {
        'hash': commit.commit_hash,
        'label': commit.label,
        'version': commit.project_version.label,
    }, None


def _document_of_loaded(project):
    """Los prefijos y la IRI de la ontología cargada, para guardarlos con la entrada.

    Es lo que se está por commitear: al guardar, al importar y al guardar un
    enriquecimiento, el gateway tiene en memoria justo esa ontología.

    Args:
        project: el proyecto.

    Returns:
        `{prefixes, ontology_iri}`, o None si no hay nada que guardar o el
        gateway no responde: sin prefijos la auditoría muestra las IRIs
        enteras, que no es motivo para no guardar.
    """
    try:
        document = owl_utils.get_document_prefixes(project.id)
    except Exception:
        logger.warning(
            'No se pudieron leer los prefijos del proyecto %s', project.id, exc_info=True,
        )
        return None
    if not document['prefixes'] and not document['ontology_iri']:
        return None
    return document


def _record_quality(project, commit):
    """
    Actualiza la calidad de la versión con el estado recién commiteado.

    Si algo sale mal queda la fila en FAILED con el motivo.
    """
    try:
        # Tras un import el gateway quedó apuntando al temporal, así que puede
        # hacer falta recargar desde el nombre definitivo.
        if not owl_utils.ensure_ontology_loaded(project.id):
            raise RuntimeError('El gateway no tiene cargada la ontología del proyecto')
        payload = quality_services.evaluate_current(
            owl=owl_utils.get_loaded_ontology(project.id)
        )
        quality_recording.record_completed(commit=commit, payload=payload)
    except Exception as exc:
        logger.warning(
            'No se pudo evaluar la calidad del commit %s del proyecto %s',
            commit.label, project.id, exc_info=True,
        )
        _record_quality_failure(commit, exc)


def _record_quality_failure(commit, error):
    try:
        quality_recording.record_failed(commit=commit, error=error)
    except Exception:
        logger.warning(
            'Tampoco se pudo registrar el fallo de calidad del commit %s',
            commit.label, exc_info=True,
        )


def _existing_ontology_named(project, filename):
    """El .owl del proyecto que ocuparía ese nombre, si hay alguno.

    Importar sobre un nombre ocupado pisaba el archivo sin avisar, y eso deja un
    commit en el que la ontología se reemplazó entera sin que la auditoría
    registre qué axiomas entraron ni cuáles se fueron. Componer los cambios de
    ese archivo para reconstruir un estado anterior cruzaría ese punto y daría
    un resultado incorrecto sin fallar.

    Prohibirlo lo resuelve mejor que describirlo: si una importación no puede
    reemplazar, entonces **es siempre el primer commit de su archivo**, y
    componer los commits de ese archivo nunca cruza una importación suya.

    Se compara sin distinguir mayúsculas a propósito: en Windows `Pizza.owl` y
    `pizza.owl` son el mismo archivo y en Linux no, y la regla tiene que valer
    igual en los dos.

    Args:
        project: proyecto donde se está importando.
        filename: nombre con el que quedaría el archivo.

    Returns:
        El nombre del archivo que ya ocupa ese lugar, o None si está libre.
    """
    wanted = filename.casefold()
    for existing in owl_utils.list_ontology_files(project.id):
        if existing.casefold() == wanted:
            return existing
    return None


def _import_change(filename):
    """El cambio que describe una importación, para el commit que sigue.

    No sale del diario del gateway: importar **carga** la ontología, y una carga
    lo deja en cero porque los axiomas que el parser va agregando no son cambios
    de nadie. Auditar el archivo entero axioma por axioma tampoco serviría —son
    miles y ninguno se editó a mano—, así que la importación se registra por lo
    que es: el proyecto pasó a tener este archivo.

    Que no lleve axiomas no deja un agujero, porque importar no puede reemplazar
    (ver `_existing_ontology_named`). Una importación es siempre el primer commit
    de su archivo, así que no hay historia anterior de ese archivo que componer y
    no hay nada que cruzar.

    Args:
        filename: nombre del .owl importado.

    Returns:
        Lista de un solo cambio, lista para `record_ontology_commit`.
    """
    return [{
        'change_type': ProjectCommitChange.ChangeType.IMPORTED,
        'entity_type': OntologyEntityType.ONTOLOGY_FILE,
        'entity_name': filename,
        'value': {'imported': True},
    }]


def _changes_to_commit(project, filename):
    """Los axiomas que cambiaron desde el último commit, y si hay alguno.

    Se llama **antes** de escribir el archivo: guardar deja el diario del
    gateway en cero, porque a partir de ahí los cambios se miden contra el
    estado recién escrito.

    Args:
        project: proyecto que se está guardando.
        filename: .owl que se va a commitear, relativo al repositorio.

    No se traga los errores: si no se puede saber qué cambió, no se guarda. Un
    commit sin auditoría es un punto de la historia del que no se sabe qué pasó,
    y de eso depende poder reconstruir a qué estado volver. Antes se seguía
    igual, dejando que git decidiera, y el commit quedaba sin detalle.

    Returns:
        (changes, hay_algo_que_guardar). Cuando no hay nada, la lista va vacía
        y el guardado se rechaza antes de tocar el disco.

    Raises:
        Lo que levante el gateway si no se le puede preguntar.
    """
    diff = owl_utils.get_pending_changes(project.id)

    # Los renombres van aparte de las altas y las bajas, y hay que mirarlos: un
    # renombre no agrega ni saca ningún axioma. El gateway reescribe su diario
    # con la IRI nueva justamente para no anotar N bajas y N altas, así que
    # mirando solo los totales, renombrar y no hacer nada se veían iguales y el
    # guardado se rechazaba con "no hay cambios".
    # La cabecera tampoco: cambiar la IRI de la ontología o anotarla no mueve
    # ningún axioma, pero sí se escribe en el archivo.
    if (diff.get('added_total') or diff.get('removed_total')
            or diff.get('renames') or diff.get('header')):
        return change_descriptors.changes_from_diff(diff), True

    # Diario vacío y árbol limpio: se editó y se deshizo, o no se editó nada. En
    # los dos casos el estado es el del último commit y no hay nada que guardar.
    if not repository.is_dirty(project):
        return [], False

    # Diario vacío pero el archivo cambió: el gateway volcó a disco y soltó la
    # ontología por inactividad, y el diario se fue con ella. El trabajo está en
    # el árbol, así que se commitea igual y los cambios salen de comparar contra
    # el último commit. Cuesta cargar dos ontologías, pero es la alternativa a
    # dejar un commit sin detalle.
    return _changes_against_head(project, filename), True


def _changes_against_head(project, filename):
    """Qué cambió el archivo respecto del último commit.

    Camino de excepción: se recurre a él cuando el diario del gateway se perdió,
    que pasa cuando el barrido por inactividad volcó la ontología a disco y la
    soltó. El trabajo está en el árbol, así que hay que poder commitearlo, pero
    la lista de qué cambió sale de comparar contra el último commit.

    Tampoco se traga los errores. Si acá se devolviera una lista vacía, el commit
    saldría igual y quedaría sin detalle, que es exactamente lo que hace que no
    se pueda confiar en la auditoría para reconstruir un estado.

    Raises:
        Lo que levante git o el gateway si la comparación no se puede hacer.
    """
    previous = repository.read_file_at(project, 'HEAD', filename)
    if previous is None:
        return []

    current_path = repository.repo_path(project) / filename
    temporal = tempfile.NamedTemporaryFile(
        mode='w', suffix='.owl', delete=False, encoding='utf-8')
    try:
        temporal.write(previous)
        temporal.close()
        # De cómo estaba a cómo está: `added` es lo que se agregó. Sin tope,
        # porque esta lista va a la auditoría.
        diff = owl_utils.diff_files(
            project.id, temporal.name, str(current_path), owl_utils.NO_AXIOM_LIMIT)
    finally:
        os.unlink(temporal.name)

    return change_descriptors.changes_from_diff(diff)


def _record_selection(request, filename):
    """Registra el cambio de ontología activa del proyecto.

    Args:
        request: pedido con `_project`.
        filename: .owl que pasó a ser el actual.

    Returns:
        None.
    """
    try:
        audit_utils.record_project_history(
            request._project,
            ProjectHistory.EventType.ONTOLOGY_SELECTED,
            f'Seleccionó la ontología "{filename}".',
            user=request.user,
            metadata={'filename': filename},
        )
    except Exception:
        logger.warning('No se pudo auditar la selección de %s', filename, exc_info=True)


def _has_unsaved_changes(project):
    """Si el proyecto tiene ediciones hechas y todavía no guardadas.

    Son dos fuentes y hacen falta las dos:

    - El gateway, que sabe si su ontología en memoria difiere del archivo. Es
      la que cuenta mientras se edita, porque el volcado al árbol de trabajo
      ocurre al guardar y no en cada edición.
    - El árbol de trabajo, que cubre lo que el gateway no puede ver: un archivo
      tocado por fuera de la aplicación, o cambios que quedaron escritos y sin
      commitear de una sesión anterior.

    No sale del frontend porque el estado del editor se pierde al cambiar de
    pantalla o recargar, y de esta señal depende el cierre de versión.

    `repository.is_dirty` memoriza su respuesta mientras nada cambie, así que
    esto se puede consultar seguido: lo hace el refresco de revisión.

    Args:
        project: proyecto a consultar.

    Returns:
        True si hay cambios sin guardar. False si no los hay, si el proyecto
        no tiene repositorio todavía, o si no se pudo consultar.
    """
    try:
        if owl_utils.has_unsaved_changes(project.id):
            return True
        return repository.exists(project) and repository.is_dirty(project)
    except Exception:
        logger.warning(
            'No se pudo consultar el estado del repositorio del proyecto %s',
            project.id, exc_info=True,
        )
        return False


def _remove_if_exists(path):
    """Borra `path` si está, sin propagar el error si no se puede.

    Se usa en un `finally` que envuelve al `return`: si acá saltara una
    excepción (en Windows el gateway puede tener el archivo tomado un instante
    más) se perdería el error real que la vista estaba por devolver, y un 422
    explicativo se convertiría en un 500.
    """
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
    except OSError:
        logger.warning(
            'No se pudo borrar el temporal de subida %s',
            path,
            exc_info=True,
        )


def _get_project_id_from_request(request, kwargs=None):
    kwargs = kwargs or {}

    if kwargs.get('project_id') is not None:
        return kwargs.get('project_id')

    if request.GET.get('project_id'):
        return request.GET.get('project_id')

    if request.POST.get('project_id'):
        return request.POST.get('project_id')

    if request.content_type and 'application/json' in request.content_type:
        try:
            body = _parse_json_body(request)
        except ValueError:
            body = {}

        if isinstance(body, dict):
            project_id = body.get('project_id')
            if project_id is not None:
                return project_id

    return None


EDIT_ACCESS_LOST = 'edit_access_lost'


def _require_project_ontology_edit_access(request, kwargs=None):
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'No autenticado'}, status=401)

    project_id = _get_project_id_from_request(request, kwargs)

    if project_id is None:
        return JsonResponse({'error': 'Falta project_id'}, status=400)

    try:
        project = Project.objects.get(pk=project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    member = project_utils.get_project_member(project, request.user)

    # Las dos negativas de esta puerta llevan `code: edit_access_lost`: le dicen
    # al frontend que su idea de "puedo editar" quedó vieja (le quitaron el
    # permiso o el modo edición) y que vuelva a preguntar el estado. Va con
    # código y no por el status porque el editor usa 409 también para otras
    # cosas, como conflictos de nombres.
    if member is None or not member.has_permission('MANAGE_ONTOLOGY'):
        return JsonResponse(
            {
                'error': (
                    'Para editar o cargar ontologías necesitás el rol Ingeniero de '
                    'Ontología. Solicitale a un Administrador del Proyecto que te asigne '
                    'ese rol; es quien puede gestionar participantes y roles.'
                ),
                'code': EDIT_ACCESS_LOST,
            },
            status=403,
        )

    request._project = project

    # Tener el permiso no alcanza: dentro de un proyecto edita un solo usuario
    # a la vez, y el modo edición se toma explícitamente desde
    # /api/versioning/projects/<id>/editing/acquire/.
    try:
        # El lock queda a mano: de él cuelgan los cambios pendientes de auditar.
        request._editing_lock = editing.require_holder(project, request.user)
    except editing.EditingUnavailable as exc:
        return JsonResponse({'error': str(exc), 'code': EDIT_ACCESS_LOST}, status=409)

    return None


def project_ontology_edit_required(view_func):
    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        access_error = _require_project_ontology_edit_access(request, kwargs)

        if access_error is not None:
            return access_error

        safe_kwargs = {
            key: value
            for key, value in kwargs.items()
            if key != 'project_id'
        }

        return view_func(request, *args, **safe_kwargs)

    return wrapper


def _require_project_view_access(request, kwargs=None):
    """Igual que el chequeo de edición, pero solo exige ser miembro del
    proyecto (cualquier rol). Se usa en los endpoints de lectura.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'No autenticado'}, status=401)

    project_id = _get_project_id_from_request(request, kwargs)

    if project_id is None:
        return JsonResponse({'error': 'Falta project_id'}, status=400)

    try:
        project = Project.objects.get(pk=project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    member = project_utils.get_project_member(project, request.user)

    if member is None:
        return JsonResponse(
            {'error': 'No sos miembro de este proyecto'},
            status=403,
        )

    request._project = project

    return None


def project_view_required(view_func):
    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        access_error = _require_project_view_access(request, kwargs)

        if access_error is not None:
            return access_error

        safe_kwargs = {
            key: value
            for key, value in kwargs.items()
            if key != 'project_id'
        }

        return view_func(request, *args, **safe_kwargs)

    return wrapper


def require_loaded_ontology(view_func):
    """Antes de llegar a la vista, confirma que el gateway tiene cargada la
    ontología de ESE proyecto (recargandola si hacía falta) y devuelve un
    400 si el proyecto no tiene ninguna ontología.
    """

    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        project = getattr(request, '_project', None)

        if project is None:
            return JsonResponse(
                {'error': 'Proyecto no encontrado'},
                status=400,
            )

        if not owl_utils.ensure_ontology_loaded(request._project.id):
            return JsonResponse(
                {
                    'error': (
                        'Este proyecto todavía no tiene una ontología '
                        'cargada'
                    )
                },
                status=400,
            )

        return view_func(request, *args, **kwargs)

    return wrapper


def ontology_mutation(view_func):
    """Endpoint que modifica la ontología cargada del proyecto.

    Reemplaza al par `project_ontology_edit_required` +
    `require_loaded_ontology` y, cuando la operación sale bien, sube la
    revisión.

    No registra nada para la auditoría: lo que se guarda es el estado final, no
    la secuencia de pedidos, y de eso lleva cuenta el propio gateway anotando
    qué axiomas entraron y salieron. Anotar acá la operación pedida contaba otra
    historia —agregar una clase y borrarla eran dos cambios sobre un archivo que
    no se movió—.

    No escribe la ontología al archivo. Serializar RDF/XML es todo o nada, así
    que hacerlo por edición cuesta segundos sobre una ontología grande: se
    vuelca al guardar, y el gateway escribe lo pendiente por su cuenta antes de
    soltar una ontología por inactividad.

    PENDIENTE: falta un volcado periódico. Los dos momentos de arriba cubren el
    uso normal, pero si el proceso Java muere de golpe se pierde lo editado
    desde el último de ellos. Un hilo que vuelque cada pocos minutos acotaría
    esa ventana; tiene que tomar el candado del proyecto para no pisar un
    guardado en curso.

    Que sea un solo decorador es lo que permite que la política sea una
    decisión en un lugar y no algo repetido en cada uno de los endpoints que
    modifican la ontología.
    """

    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        response = view_func(request, *args, **kwargs)

        if 200 <= response.status_code < 300:
            _bump_revision(request._project)

        return response

    decorated = project_ontology_edit_required(
        require_loaded_ontology(wrapper)
    )
    return decorated


def _bump_revision(project):
    """
    Marca que la ontología cambió, para que los demás lo noten.
    """
    try:
        owl_utils.bump_revision(project.id)
    except Exception:
        # Perder una cuenta de revisión solo retrasa el refresco de otro usuario
        # hasta el próximo cambio. No vale la pena romper una edición que salió
        # bien por esto.
        logger.warning(
            'No se pudo actualizar la revisión del proyecto %s', project.id, exc_info=True
        )

@require_http_methods(['GET'])
@project_view_required
def ontology_revision(request):
    """GET /owl/revision/ — estado barato de la ontología del proyecto.

    Una llamada al gateway, sin recorrer la ontología, para que el frontend lo
    pueda consultar seguido. La idea es preguntar acá y pedir la estructura
    completa solo cuando el número cambió.

    Sirve para dos cosas: que quien no está editando vea los cambios en curso
    del que sí, y que al volver a la pestaña de edición no haya que reconstruir
    la ontología entera si nadie la tocó.

    `has_unsaved_changes` viaja acá y no solo en la estructura porque no depende
    de la ontología en memoria sino del árbol de trabajo: guardar lo pasa a
    False sin mover la revisión, así que un cliente que reusa lo que tenía
    guardado necesita este valor fresco.

    `reasoner` es el razonador de quien pregunta: una edición de otro lo deja
    viejo, y la pantalla se entera en la misma consulta que ya hace seguido.
    """
    project = request._project
    try:
        revision = owl_utils.get_revision(project.id)
    except Exception as e:
        return unavailable_response(e)

    # La revisión vuelve a empezar en cada recarga; con el epoch se distingue la
    # 1 de antes de restaurar de la 1 de después. Si no se puede leer, el editor
    # compara solo la revisión, como antes: no es motivo para no contestar.
    try:
        epoch = owl_utils.get_revision_epoch(project.id)
    except Exception:
        logger.warning('No se pudo leer el epoch del proyecto %s', project.id, exc_info=True)
        epoch = ''

    # Aparte de la revisión: si el estado del razonador no se puede leer, la
    # pantalla igual tiene que enterarse de que la ontología cambió.
    try:
        reasoner = owl_utils.get_reasoner_status(
            project.id, owl_utils.reasoner_user(request.user),
        )
    except Exception:
        logger.warning(
            'No se pudo leer el razonador del proyecto %s', project.id, exc_info=True
        )
        reasoner = None

    return JsonResponse({
        'revision': revision,
        'epoch': epoch,
        'has_unsaved_changes': _has_unsaved_changes(project),
        'reasoner': reasoner,
    })


def _parse_json_body(request):
    try:
        return json.loads(request.body) if request.body else {}
    except json.JSONDecodeError:
        raise ValueError('Body debe ser JSON')


@require_http_methods(['GET'])
@project_view_required
def gateway_status(request):
    """GET /owl/status/ — verifica si el proceso Java esta activo."""
    running = is_gateway_running()
    return JsonResponse({'gateway_running': running})


@require_http_methods(['POST'])
@project_ontology_edit_required
def upload_ontology(request):
    """
    POST /owl/upload/

    Body: multipart/form-data con campo 'file' (.owl)

    Carga el archivo en disco y lo pasa al gateway Java.
    """
    if 'file' not in request.FILES:
        return JsonResponse(
            {'error': 'No se envio ningun archivo (campo "file")'},
            status=400,
        )

    uploaded = request.FILES['file']

    is_turtle = uploaded.name.lower().endswith('.ttl')

    if not (is_turtle or uploaded.name.endswith('.owl')):
        return JsonResponse(
            {'error': 'Solo se aceptan archivos .owl o .ttl'},
            status=400,
        )

    # Un Turtle se guarda como RDF/XML con extensión .owl: todo el sistema
    # (listado, selección, versionado) trabaja con .owl, y así no hay un segundo
    # formato que contemplar en cada lugar. `pizza.ttl` queda como `pizza.owl`.
    stored_name = (
        uploaded.name[:-len('.ttl')] + '.owl' if is_turtle else uploaded.name
    )
    project = getattr(request, '_project', None)

    if project is None:
        return JsonResponse(
            {'error': 'Proyecto no encontrado'},
            status=400,
        )

    commit_error = _require_committable(project)

    if commit_error is not None:
        return commit_error

    file_path = owl_utils.get_project_file_path(
        project.id,
        stored_name,
    )

    taken = _existing_ontology_named(project, os.path.basename(file_path))

    if taken is not None:
        return JsonResponse(
            {
                'error': (
                    f'El proyecto ya tiene una ontología llamada {taken}. '
                    'Importá el archivo con otro nombre o elimina la actual.'
                ),
                'code': 'name_taken',
            },
            status=409,
        )

    # Desde acá hasta el commit puede tardar minutos con una ontología grande.
    # El anuncio les avisa a todas las pantallas del proyecto qué está pasando.
    with editing.announce_loading(project, stored_name):
        # El archivo se escribe en un temporal y solo toma su nombre definitivo si
        # el gateway pudo cargarlo. Escribirlo directo en su lugar tiene dos
        # problemas cuando la carga falla: pisa la ontología anterior con una que
        # no se puede abrir, y deja un .owl sin commitear que ensucia el árbol de
        # trabajo y con eso traba el cierre de la versión.
        staged_path = os.path.join(
            owl_utils.get_project_dir(project.id),
            STAGED_UPLOAD_NAME,
        )

        try:
            if is_turtle:
                # El Turtle lo pasa a RDF/XML la OWL API, como cualquier otra
                # conversión de formato (ver `owl_utils.convert_ontology_file`).
                turtle_path = staged_path + '.ttl'
                try:
                    with open(turtle_path, 'wb') as f:
                        for chunk in uploaded.chunks():
                            f.write(chunk)
                    owl_utils.convert_ontology_file(turtle_path, staged_path, 'rdfxml')
                except owl_utils.ConversionUnreachable as exc:
                    return unavailable_response(exc)
                except owl_utils.OntologyConversionError:
                    # El motivo ya quedó en el registro, al convertir.
                    return JsonResponse(INVALID_IMPORT, status=400)
                finally:
                    _remove_if_exists(turtle_path)
            else:
                with open(staged_path, 'wb') as f:
                    for chunk in uploaded.chunks():
                        f.write(chunk)

            iri, gateway_error = _load_file(
                project,
                staged_path,
                stored_name,
                INVALID_IMPORT,
            )

            if gateway_error is not None:
                return gateway_error

            # Recién acá el import es un hecho: el archivo pasa a ser la
            # ontología seleccionada del proyecto.
            os.replace(staged_path, file_path)
            owl_utils.set_current_ontology_filename(
                project.id,
                stored_name,
            )

        finally:
            # Solo hay algo que borrar si se salió por error: en el camino feliz
            # `os.replace` ya se llevó el temporal.
            _remove_if_exists(staged_path)

        # El gateway cargó el archivo cuando todavía era el temporal. Se le corrige
        # la referencia en vez de dejar que la próxima operación note el desajuste y
        # lo reparse: la ontología en memoria ya es exactamente la de `file_path`.
        #
        # Es "mejor esfuerzo": si falla, el gateway recarga solo y se pierde tiempo,
        # no correctitud.
        try:
            owl_utils.adopt_loaded_path(project.id, file_path)
        except Exception:
            logger.warning(
                'No se pudo reapuntar la ontología del proyecto %s al archivo '
                'importado; se recargará sola', project.id, exc_info=True,
            )

        filename = os.path.basename(file_path)
        # Antes del guardado, que la busca por el nombre para colgarse de ella.
        ontology_files.register(project, filename, request.user)

        commit, commit_error = _commit_ontology(
            project,
            request.user,
            f'Importar {filename}',
            filename,
            changes=_import_change(filename),
        )

        if commit_error is not None:
            return commit_error

    return JsonResponse({
        'ok': True,
        'iri': iri,
        'file': stored_name,
        'commit': commit,
        # La ontología se carga igual sin los imports que no resuelven, pero el
        # usuario tiene que saberlo: los axiomas que venían de ahí no están.
        'missing_imports': owl_utils.get_missing_imports(project.id),
    })


@require_http_methods(['GET'])
@project_view_required
def ontology_info(request):
    """GET /owl/info/ — IRI y resumen de la ontologia cargada del proyecto."""
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({
            'has_ontology': False,
            'iri': None,
            'current_file': None,
            'classes': [],
            'object_properties': [],
            'individuals': [],
            'data_properties': [],
        })

    summary, error = _call_gateway(
        owl_utils.get_ontology_summary,
        project.id,
    )

    if error is not None:
        return error

    return JsonResponse({
        'has_ontology': True,
        'current_file': owl_utils.get_current_ontology_filename(project.id),
        **summary,
    })


# Con qué responde cada sección cuando el proyecto todavía no tiene ontología.
# Son las mismas claves que arma el gateway, vacías, para que el cliente no
# tenga que distinguir ese caso.
_EMPTY_SECTIONS = {
    'core': {
        'iri': None,
        'classes': [],
        'class_labels': {},
        'deprecated_classes': 0,
        'subclass_relations': [],
    },
    'individuals': {'individuals': []},
    'properties': {
        'object_properties': [],
        'data_properties': [],
        'data_property_ranges': {},
    },
    'annotations': {'annotation_assertions': [], 'total': 0, 'offset': 0},
}


def _read_paging_params(request, page_size):
    """`q`/`limit`/`offset` de la query string, con `limit` acotado a `page_size`.

    Común a las vistas que paginan del lado de Java: anotaciones y axiomas
    piden lo mismo (texto de búsqueda + página), sólo cambia el tope.
    """
    def as_int(name, default):
        try:
            return max(int(request.GET.get(name, default)), 0)
        except (TypeError, ValueError):
            return default

    return {
        'query': request.GET.get('q', ''),
        'limit': min(as_int('limit', page_size), page_size),
        'offset': as_int('offset', 0),
    }


def _rendering(request):
    """Cómo nombra las entidades quien pide, según su preferencia guardada.

    Sale de la preferencia y no del pedido: si viniera en la URL, cualquiera
    podría pedir la vista de otro, y habría dos fuentes de verdad para lo mismo.

    Args:
        request: pedido ya autorizado sobre un proyecto.

    Returns:
        La configuración de "Mostrar como", lista para el gateway.
    """
    return PreferenceProjectDisplay.rendering_for(request.user, request._project.id)


def _section_params(request, section):
    """Parámetros propios de la sección.

    `annotations` se pagina desde la query string, porque devolverlas todas son
    decenas de MB para una pantalla que muestra unas pocas filas.

    Las secciones que traen entidades llevan cómo nombrarlas, y eso NO sale
    del pedido sino de la preferencia guardada del usuario (ver `_rendering`).
    """
    if section in ('core', 'individuals', 'properties'):
        return {'rendering': _rendering(request)}

    if section != 'annotations':
        return {}

    return _read_paging_params(request, owl_utils.ANNOTATIONS_PAGE)


@require_http_methods(['GET'])
@project_view_required
def ontology_structure(request, section):
    """GET /owl/structure/<section>/ — una sección de la ontología del proyecto.

    El editor muestra una pestaña por vez, así que cada una pide lo suyo: el
    núcleo (clases y jerarquía) al entrar, y el resto al abrir su pestaña. Antes
    era una sola respuesta con la ontología completa, que sobre un archivo
    grande significaba mandar las anotaciones enteras para dibujar un árbol.

    La respuesta trae el número de revisión con el que se armó, para que el
    cliente pueda reusarla mientras nadie toque la ontología.
    """
    if section not in owl_utils.STRUCTURE_SECTIONS:
        return JsonResponse({'error': f"Sección desconocida: {section}"}, status=404)

    project = request._project
    # Sale del árbol de trabajo y no del gateway, así que vale para cualquier
    # sección y no encarece la respuesta: la comprobación está memorizada.
    common = {
        'has_unsaved_changes': _has_unsaved_changes(project),
        'current_file': owl_utils.get_current_ontology_filename(project.id),
    }

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({
            'has_ontology': False,
            'revision': 0,
            **common,
            **_EMPTY_SECTIONS[section],
        })

    data, error = _call_gateway(
        owl_utils.get_structure_section,
        project.id,
        section,
        **_section_params(request, section),
    )

    if error is not None:
        return error

    return JsonResponse({
        'has_ontology': True,
        **common,
        **data,
    })


# Con qué responde el grafo cuando el proyecto todavía no tiene ontología. La
# vista dibuja su estado vacío en vez de mostrar un error.
_EMPTY_GRAPH = {
    'ontology_iri': None,
    'ontology_name': None,
    'nodes': [],
    'edges': [],
    'truncated': False,
}


@require_http_methods(['GET'])
@project_view_required
def ontology_graph(request):
    """GET /owl/graph/ — vecindario del grafo de la ontología del proyecto.

    Nunca devuelve la ontología entera: un layout de fuerzas no sostiene
    decenas de miles de nodos. Arranca por las clases raíz, o por `root` si se
    pide un nodo puntual, y corta en `GRAPH_LIMIT`. Los nodos que quedaron con
    vecinos afuera vienen marcados para que la vista ofrezca expandirlos.
    """
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, **_EMPTY_GRAPH})

    data, error = _call_gateway(
        owl_utils.get_graph,
        project.id,
        request.GET.get('root', ''),
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['GET'])
@project_view_required
def ontology_graph_neighbors(request):
    """GET /owl/graph/neighbors/?node=<iri> — un salto alrededor de un nodo.

    La vista fusiona el subgrafo con lo que ya tenía, así que se devuelve
    también el nodo pedido.
    """
    node = request.GET.get('node', '').strip()

    if not node:
        return JsonResponse({'error': "Falta el parámetro 'node'"}, status=400)

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, **_EMPTY_GRAPH})

    try:
        offset = max(int(request.GET.get('offset', 0)), 0)
    except (TypeError, ValueError):
        offset = 0

    data, error = _call_gateway(
        owl_utils.get_graph_neighbors,
        project.id,
        node,
        owl_utils.GRAPH_NEIGHBORS_LIMIT,
        offset,
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['GET'])
@project_view_required
def ontology_graph_neighbor_list(request):
    """GET /owl/graph/neighbors/list/?node=<iri> — los vecinos, uno por uno.

    Es el menú para elegir cuál traer en vez de expandir el vecindario entero.
    Cada vecino viene con su nodo y sus aristas ya armados, así que traerlo no
    necesita otro pedido.
    """
    node = request.GET.get('node', '').strip()

    if not node:
        return JsonResponse({'error': "Falta el parámetro 'node'"}, status=400)

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'total': 0, 'neighbors': []})

    try:
        offset = max(int(request.GET.get('offset', 0)), 0)
    except (TypeError, ValueError):
        offset = 0

    data, error = _call_gateway(
        owl_utils.get_graph_neighbor_list,
        project.id,
        node,
        owl_utils.GRAPH_NEIGHBOR_PAGE,
        offset,
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['POST'])
@ontology_mutation
def edit_annotation_assertion(request):
    """
    POST /owl/assertion/annotation/edit/

    Body JSON: {"subject": "...", "before": {...}, "after": {...}}, donde cada
    lado lleva `property`, `value` y, opcionalmente, `lang` y `datatype`.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = body.get('subject', '').strip()
    before = body.get('before') or {}
    after = body.get('after') or {}

    if not subject or not before.get('property') or not after.get('property'):
        return JsonResponse(
            {'error': 'Faltan "subject", "before.property" y/o "after.property"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.edit_annotation_assertion,
        request._project.id,
        subject,
        before,
        after,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def set_ontology_id(request):
    """
    POST /owl/ontology-id/

    Body JSON: {"iri": "...", "version_iri": "..."}. La versión es opcional.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    _, error = _call_gateway(
        owl_utils.set_ontology_id,
        request._project.id,
        (body.get('iri') or '').strip(),
        (body.get('version_iri') or '').strip(),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def edit_import(request):
    """
    POST /owl/imports/

    Body JSON: {"action": "add|remove", "iri": "..."}. Agregar carga lo
    importado, primero de los archivos del proyecto y si no de la IRI; si no
    se puede cargar, no se agrega.

    Al agregar, la respuesta trae en `missing_imports` lo que el import trae a
    su vez y no se pudo cargar, para avisarlo igual que al abrir la ontología.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    action = body.get('action')
    iri = (body.get('iri') or '').strip()
    if action not in ('add', 'remove') or not iri:
        return JsonResponse({'error': 'Faltan "action" (add|remove) y/o "iri"'}, status=400)

    project_id = request._project.id
    known_missing = set(owl_utils.get_missing_imports(project_id)) if action == 'add' else set()
    operation = owl_utils.add_import if action == 'add' else owl_utils.remove_import
    _, error = _call_gateway(operation, project_id, iri)
    if error is not None:
        return error

    payload = {'ok': True}
    if action == 'add':
        payload['missing_imports'] = [
            missing for missing in owl_utils.get_missing_imports(project_id)
            if missing not in known_missing
        ]
    return JsonResponse(payload)


@require_http_methods(['POST'])
@ontology_mutation
def edit_prefix(request):
    """
    POST /owl/prefixes/

    Body JSON: {"action": "add|edit|remove", "old_name": "...", "name": "...",
    "iri": "..."}. Los nombres van sin los dos puntos; vacío es el prefijo por
    defecto, así que `old_name` distingue "no viene" (null) de "el por defecto".
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    action = body.get('action')
    old_name = body.get('old_name')
    if action not in ('add', 'edit', 'remove'):
        return JsonResponse({'error': 'Falta "action" (add|edit|remove)'}, status=400)
    if action != 'add' and not isinstance(old_name, str):
        return JsonResponse({'error': 'Falta "old_name"'}, status=400)

    _, error = _call_gateway(
        owl_utils.edit_prefix,
        request._project.id,
        None if action == 'add' else old_name,
        (body.get('name') or '').strip(),
        (body.get('iri') or '').strip(),
        action == 'remove',
    )
    if error is not None:
        return error

    return JsonResponse({'ok': True})


_REFACTOR_ACTIONS = ('disjoint_subclasses', 'covering', 'closure', 'to_defined', 'to_primitive')


def _refactor_request(data):
    """Lee una refactorización del pedido.

    Returns:
        ((action, iri, options), error): el error es el mensaje si falta algo.
    """
    action = (data.get('action') or '').strip()
    iri = (data.get('iri') or '').strip()
    if action not in _REFACTOR_ACTIONS or not iri:
        return None, f'Faltan "iri" y/o "action" ({"|".join(_REFACTOR_ACTIONS)})'
    options = {}
    properties = data.get('properties')
    if isinstance(properties, str):
        properties = [p for p in properties.split(',') if p.strip()] if properties else None
    if properties is not None:
        options['properties'] = [str(p).strip() for p in properties]
    return (action, iri, options), None


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def preview_class_refactor(request):
    """GET /owl/class/refactor/?action=&iri=&properties=a,b

    Qué axiomas entrarían y cuáles saldrían, sin cambiar nada.
    """
    params, problem = _refactor_request(request.GET)
    if problem:
        return JsonResponse({'error': problem}, status=400)
    data, error = _call_gateway(owl_utils.refactor_class, request._project.id, *params, False)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['POST'])
@ontology_mutation
def apply_class_refactor(request):
    """
    POST /owl/class/refactor/apply/

    Body JSON: {"action": "...", "iri": "...", "properties": [...] (opcional)}.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)
    params, problem = _refactor_request(body)
    if problem:
        return JsonResponse({'error': problem}, status=400)
    data, error = _call_gateway(owl_utils.refactor_class, request._project.id, *params, True)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def namespaces(request):
    """GET /owl/namespaces/ — los espacios de nombres de las entidades propias."""
    data, error = _call_gateway(owl_utils.get_namespaces, request._project.id)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['POST'])
@ontology_mutation
def change_namespace(request):
    """
    POST /owl/namespaces/change/

    Body JSON: {"old": "...", "new": "..."}. Renombra cada entidad propia del
    espacio viejo; si alguna IRI destino está ocupada, no mueve ninguna.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)
    old = (body.get('old') or '').strip()
    new = (body.get('new') or '').strip()
    if not old or not new:
        return JsonResponse({'error': 'Faltan "old" y/o "new"'}, status=400)
    data, error = _call_gateway(owl_utils.change_namespace, request._project.id, old, new)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def datatype_details(request):
    """GET /owl/datatype/details/?iri=..."""
    iri = request.GET.get('iri', '').strip()
    if not iri:
        return JsonResponse({'error': 'Falta el parámetro iri'}, status=400)
    data, error = _call_gateway(owl_utils.get_datatype_details, request._project.id, iri)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['POST'])
@ontology_mutation
def edit_datatype(request):
    """
    POST /owl/datatype/

    Body JSON: {"action": "add|remove", "iri": "..."} declara o elimina un
    tipo; {"action": "define|undefine", "iri": "...", "expression": "..."}
    agrega o quita una definición.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)
    action = body.get('action')
    iri = (body.get('iri') or '').strip()
    expression = (body.get('expression') or '').strip()
    if action not in ('add', 'remove', 'define', 'undefine') or not iri:
        return JsonResponse({'error': 'Faltan "action" (add|remove|define|undefine) y/o "iri"'},
                            status=400)
    if action in ('define', 'undefine') and not expression:
        return JsonResponse({'error': 'Falta "expression"'}, status=400)

    if action == 'add':
        _, error = _call_gateway(owl_utils.add_datatype, request._project.id, iri)
    elif action == 'remove':
        _, error = _call_gateway(owl_utils.remove_datatype, request._project.id, iri)
    else:
        _, error = _call_gateway(
            owl_utils.edit_datatype_definition, request._project.id, iri, expression,
            action == 'undefine')
    if error is not None:
        return error
    return JsonResponse({'ok': True})


def _stream_then_delete(path, folder, chunk=1 << 20):
    """Entrega un archivo de a tramos y borra su carpeta al terminar.

    Borrar después de mandar y no antes: en Windows un archivo abierto no se
    puede borrar, y leerlo entero en memoria para poder borrarlo enseguida es
    justo lo que no se quiere con una ontología de cien megas. El `finally`
    corre cuando Django cierra la respuesta, también si el cliente cortó.
    """
    try:
        with open(path, 'rb') as handle:
            while True:
                block = handle.read(chunk)
                if not block:
                    break
                yield block
    finally:
        shutil.rmtree(folder, ignore_errors=True)


@require_http_methods(['GET'])
@project_view_required
def export_ontology(request):
    """
    GET /owl/export/?format=turtle

    Descarga la última versión guardada del archivo activo en la sintaxis
    pedida. Las claves válidas son las de `owl_utils.EXPORT_FORMATS`.
    """
    project = request._project
    fmt = (request.GET.get('format') or '').strip()

    if fmt not in owl_utils.EXPORT_FORMATS:
        return JsonResponse(
            {'error': f'Formato de exportación desconocido: "{fmt}"'}, status=400)

    filename = owl_utils.get_current_ontology_filename(project.id)
    if not filename:
        return JsonResponse(
            {'error': 'No hay una ontología cargada para este proyecto'}, status=400)

    # `_call_gateway` no deja escapar excepciones: cualquier fallo vuelve como
    # respuesta de error, y la carpeta se borra abajo en cada salida.
    workdir = tempfile.mkdtemp(prefix='ontoitera-export-')
    exported, error = _call_gateway(
        owl_utils.export_ontology, project, filename, fmt, workdir)

    if error is not None:
        shutil.rmtree(workdir, ignore_errors=True)
        return error

    if exported is None:
        shutil.rmtree(workdir, ignore_errors=True)
        return JsonResponse(
            {'error': 'La ontología todavía no tiene una versión guardada para exportar'},
            status=409,
        )

    extension, content_type, _ = owl_utils.EXPORT_FORMATS[fmt]
    name = f'{os.path.splitext(filename)[0]}.{extension}'

    response = StreamingHttpResponse(
        _stream_then_delete(exported, workdir), content_type=content_type)
    response['Content-Disposition'] = f'attachment; filename="{name}"'
    return response


# Cuántas IRIs se nombran por pedido. Un evento de auditoría muestra a lo sumo
# unos cientos de cambios por pantalla; más que esto es un pedido que no vino de
# ella.
ENTITY_NAMES_LIMIT = 5000


@require_http_methods(['POST'])
@project_view_required
def entity_names(request):
    """POST /owl/names/ — cómo se nombra cada una de estas entidades.

    Body JSON: {"iris": [...]}. Es POST y no GET porque son muchas IRIs largas,
    y no entran en una URL; no cambia nada.

    Cómo nombrarlas sale de la preferencia guardada del usuario, igual que en
    las secciones del editor, para que la auditoría nombre las entidades como
    el editor y el grafo.

    Sin ontología cargada responde vacío en vez de fallar: quien pide cae al
    final de cada IRI, que es un nombre igual de válido.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iris = body.get('iris')
    if not isinstance(iris, list):
        return JsonResponse({'error': 'Falta "iris", una lista'}, status=400)
    iris = [str(iri) for iri in iris[:ENTITY_NAMES_LIMIT] if iri]

    project = request._project
    if not iris or not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'names': {}, 'prefixes': {}, 'ontology_iri': ''})

    data, error = _call_gateway(owl_utils.get_entity_names, project.id, iris, _rendering(request))
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
def ontology_overview(request):
    """GET /owl/ontology-overview/ — la ficha de la ontología abierta."""
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False})

    data, error = _call_gateway(owl_utils.get_ontology_overview, project.id)

    if error is not None:
        return error

    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
def ontology_annotations(request):
    """GET /owl/ontology-annotations/ — las anotaciones del documento."""
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'annotations': []})

    data, error = _call_gateway(owl_utils.get_ontology_annotations, project.id)

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


def _ontology_annotation_fields(request):
    """Los cuatro campos que identifican una anotación de la ontología.

    Returns:
        (campos, None) o (None, respuesta_de_error).
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return None, JsonResponse({'error': str(e)}, status=400)

    prop = body.get('property', '').strip()
    value = body.get('value', '')

    if not prop or not str(value).strip():
        return None, JsonResponse(
            {'error': 'Faltan los campos "property" y/o "value"'}, status=400)

    return {
        'prop': prop,
        'value': value,
        'lang': body.get('lang', '').strip(),
        'datatype': body.get('datatype', '').strip(),
    }, None


@require_http_methods(['POST'])
@ontology_mutation
def add_ontology_annotation(request):
    """POST /owl/ontology-annotation/add/"""
    fields, error = _ontology_annotation_fields(request)
    if error is not None:
        return error

    _, error = _call_gateway(
        owl_utils.add_ontology_annotation, request._project.id, **fields)

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def edit_ontology_annotation(request):
    """
    POST /owl/ontology-annotation/edit/

    Body JSON: {"before": {...}, "after": {...}}, donde cada lado lleva
    `property`, `value` y, opcionalmente, `lang` y `datatype`.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    before = body.get('before') or {}
    after = body.get('after') or {}

    if not before.get('property') or not after.get('property'):
        return JsonResponse(
            {'error': 'Faltan "before.property" y/o "after.property"'}, status=400)

    _, error = _call_gateway(
        owl_utils.edit_ontology_annotation, request._project.id, before, after)

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_ontology_annotation(request):
    """POST /owl/ontology-annotation/remove/"""
    fields, error = _ontology_annotation_fields(request)
    if error is not None:
        return error

    _, error = _call_gateway(
        owl_utils.remove_ontology_annotation, request._project.id, **fields)

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['GET'])
@project_view_required
def annotation_properties(request):
    """GET /owl/annotation-properties/ — con qué se puede anotar.

    Las que la ontología ya trae más las de los vocabularios estándar. El
    formulario ofrecía `rdfs:label` y `rdfs:comment` escritas a mano, así que
    una definición, un sinónimo o la procedencia no tenían dónde ir.
    """
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'properties': []})

    data, error = _call_gateway(owl_utils.get_annotation_properties, project.id)

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['POST'])
@ontology_mutation
def add_annotation_property(request):
    """
    POST /owl/annotation-property/add/

    Body JSON: {"iri": "http://example.org/definicion"}
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()

    if not iri:
        return JsonResponse({'error': 'Falta el campo "iri"'}, status=400)

    _, error = _call_gateway(owl_utils.add_annotation_property, request._project.id, iri)

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['GET'])
@project_view_required
def ontology_rendering_options(request):
    """GET /owl/rendering/options/ — con qué se puede nombrar a las entidades.

    Las propiedades de anotación que la ontología usa con texto, con sus
    idiomas y cuántos valores hay de cada uno, y los prefijos. Es lo que ofrece
    "Mostrar como": solo lo que el archivo trae, como el menú de Protégé.
    """
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'properties': [], 'prefixes': {}})

    data, error = _call_gateway(owl_utils.get_rendering_options, project.id)

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['GET'])
@project_view_required
def ontology_graph_axioms(request):
    """GET /owl/graph/axioms/?node=<iri> — los axiomas donde participa el nodo.

    El dibujo es una proyección de los axiomas; esto es la fuente de la que sale
    cada arista, al lado de las relaciones en el panel del nodo.
    """
    node = request.GET.get('node', '').strip()

    if not node:
        return JsonResponse({'error': "Falta el parámetro 'node'"}, status=400)

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'axioms': []})

    data, error = _call_gateway(
        owl_utils.get_entity_axioms,
        project.id,
        node,
        owl_utils.GRAPH_AXIOM_PAGE,
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['POST'])
@project_view_required
def ontology_graph_closure(request):
    """POST /owl/graph/closure/ — las aristas entre los nodos dibujados.

    Body JSON: {"nodes": ["<iri>", ...]}

    El lienzo se arma pidiendo un vecindario por vez y las relaciones entre esos
    vecindarios no vienen en ninguna respuesta, así que un nodo puede quedar
    suelto aunque cuelgue de algo que ya está en pantalla. Va por POST, aunque
    sea una lectura, porque el conjunto de nodos no entra en una URL.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as error:
        return JsonResponse({'error': str(error)}, status=400)

    nodes = body.get('nodes')

    if not isinstance(nodes, list):
        return JsonResponse({'error': "Falta la lista 'nodes'"}, status=400)

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, 'edges': []})

    # El gateway recibe la lista tal cual: se filtra lo que no sea una IRI para
    # no hacerle llegar tipos que py4j no sabe convertir.
    iri_list = [item for item in nodes if isinstance(item, str) and item]

    data, error = _call_gateway(
        owl_utils.get_graph_closure, project.id, iri_list, rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


# Cuántos nodos se renombran de una vez: los mismos que admite el cierre. Un
# lienzo con más no se lee, y el pedido tiene que seguir siendo acotado.
GRAPH_RELABEL_LIMIT = 2000


@require_http_methods(['POST'])
@project_view_required
def ontology_graph_relabel(request):
    """POST /owl/graph/nodes/ — los nodos dibujados, con sus nombres de ahora.

    Body JSON: {"nodes": ["<iri>", ...]}

    Cambiar "Mostrar como" cambia el texto de cada nodo y de cada arista de
    propiedad, y lo resuelve el gateway. Esto devuelve el mismo lienzo con los
    nombres nuevos; la pantalla cambia los textos y deja todo en su lugar. Va
    por POST por lo mismo que el cierre: la lista no entra en una URL.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as error:
        return JsonResponse({'error': str(error)}, status=400)

    nodes = body.get('nodes')

    if not isinstance(nodes, list):
        return JsonResponse({'error': "Falta la lista 'nodes'"}, status=400)

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'has_ontology': False, **_EMPTY_GRAPH})

    iri_list = [item for item in nodes if isinstance(item, str) and item][:GRAPH_RELABEL_LIMIT]

    data, error = _call_gateway(
        owl_utils.get_graph_for_nodes, project.id, iri_list, rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse({'has_ontology': True, **data})


@require_http_methods(['GET'])
@project_view_required
def ontology_graph_search(request):
    """GET /owl/graph/search/?q= — entidades por las que se puede empezar.

    El grafo abre vacío: se elige un nodo y se navega desde ahí. Buscar es la
    única forma de llegar a una clase entre decenas de miles.
    """
    query = request.GET.get('q', '').strip()

    if not query:
        return JsonResponse({'results': []})

    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({'results': []})

    data, error = _call_gateway(
        owl_utils.search_graph_entities,
        project.id,
        query,
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
def ontology_graph_classes(request):
    """GET /owl/graph/classes/?parent= — un nivel del árbol de clases.

    Lo consume el navegador de la pantalla de grafo, que abre las ramas a
    medida que se piden en vez de traerse la jerarquía entera.
    """
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        # Misma forma que la respuesta real: la vista no tiene que distinguir
        # este caso para saber si el nivel vino recortado.
        return JsonResponse(
            {'parent': '', 'classes': [], 'total': 0, 'truncated': False}
        )

    data, error = _call_gateway(
        owl_utils.get_graph_class_tree,
        project.id,
        request.GET.get('parent', ''),
        rendering=_rendering(request),
    )

    if error is not None:
        return error

    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
def list_ontologies(request):
    """GET /owl/ontologies/ — archivos .owl subidos a este proyecto y cual
    es el "actual" (el que se lee/edita).

    `ontologies` trae además el id de cada una, que es lo que no cambia al
    renombrarla: las pantallas lo usan para seguir a la misma ontología cuando
    cambia de nombre.
    """
    project = request._project
    ontologies = ontology_files.list_payload(project)
    current = next((row for row in ontologies if row['is_current']), None)

    return JsonResponse({
        'files': owl_utils.list_ontology_files(project.id),
        'current_file': owl_utils.get_current_ontology_filename(project.id),
        'ontologies': ontologies,
        'current_id': current['id'] if current is not None else None,
    })


def _justification_or_error(request, project, body):
    """La justificación opcional del pedido, si quien pide puede darla.

    Args:
        request: pedido HTTP.
        project: proyecto.
        body: cuerpo JSON ya leído.

    Returns:
        `(texto, None)` o `(None, respuesta)`: 400 si no es texto, 403 si su rol
        no permite justificar.
    """
    justification = body.get('justification')
    if justification is not None and not isinstance(justification, str):
        return None, JsonResponse({'error': "'justification' debe ser texto"}, status=400)
    justification = (justification or '').strip()
    if justification:
        member = project_utils.get_project_member(project, request.user)
        if member is None or not member.has_permission('JUSTIFY_CHANGES'):
            return None, JsonResponse(
                {'error': 'Tu rol en el proyecto no permite justificar cambios'},
                status=403,
            )
    return justification, None


def _refused(exc):
    """La respuesta para una operación sobre las ontologías que no se pudo hacer.

    Args:
        exc: `ontology_files.OntologyFileRefused` o `ValidationError`.

    Returns:
        JsonResponse con el motivo y su código.
    """
    if isinstance(exc, ValidationError):
        return JsonResponse({'error': ' '.join(exc.messages), 'code': 'invalid_name'}, status=400)
    return JsonResponse({'error': exc.message, 'code': exc.code}, status=exc.status)


@require_http_methods(['POST'])
@project_ontology_edit_required
def create_ontology(request):
    """
    POST /owl/ontologies/create/

    Body JSON: {"filename": "pizza.owl", "iri": "http://...", "version_iri": ""}

    Crea una ontología vacía en el proyecto, como "New ontology" de Protégé, y
    la deja abierta. Sigue el mismo camino que un import: el archivo se escribe
    en un temporal, se carga, toma su nombre y queda en un guardado. Como al
    importar, lo que hubiera sin guardar en la ontología abierta se descarta;
    la pantalla pregunta antes.

    Returns:
        JSON con `iri`, `file`, `ontology_id` y `commit`. 400 si el nombre o
        las IRIs no sirven, 409 si el nombre está ocupado o el proyecto no
        admite commits, 503 si el gateway no responde.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    try:
        filename = ontology_files.normalize_filename(body.get('filename'))
    except ValidationError as exc:
        return _refused(exc)

    iri = str(body.get('iri') or '').strip()
    version_iri = str(body.get('version_iri') or '').strip()
    if not _is_absolute_iri(iri):
        return JsonResponse(
            {'error': 'La IRI de la ontología tiene que ser absoluta, como http://example.org/pizza.',
             'code': 'invalid_iri'},
            status=400,
        )
    if version_iri and not _is_absolute_iri(version_iri):
        return JsonResponse(
            {'error': 'La IRI de versión tiene que ser absoluta.', 'code': 'invalid_version_iri'},
            status=400,
        )

    project = request._project
    commit_error = _require_committable(project)
    if commit_error is not None:
        return commit_error

    try:
        ontology_files.ensure_name_free(project, filename)
    except ontology_files.OntologyFileRefused as exc:
        return _refused(exc)

    file_path = owl_utils.get_project_file_path(project.id, filename)

    with editing.announce_loading(project, filename):
        staged_path = os.path.join(owl_utils.get_project_dir(project.id), STAGED_UPLOAD_NAME)
        try:
            try:
                owl_utils.create_ontology_file(staged_path, iri, version_iri)
            except owl_utils.ConversionUnreachable as exc:
                return unavailable_response(exc)
            except owl_utils.OntologyConversionError as exc:
                return JsonResponse({'error': str(exc), 'code': 'invalid_iri'}, status=400)

            loaded_iri, gateway_error = _load_file(
                project, staged_path, filename, {'error': owl_utils.UNREADABLE_MESSAGE},
            )
            if gateway_error is not None:
                return gateway_error

            os.replace(staged_path, file_path)
            owl_utils.set_current_ontology_filename(project.id, filename)
        finally:
            _remove_if_exists(staged_path)

        try:
            owl_utils.adopt_loaded_path(project.id, file_path)
        except Exception:
            logger.warning(
                'No se pudo reapuntar la ontología del proyecto %s a la creada; '
                'se recargará sola', project.id, exc_info=True,
            )

        ontology = ontology_files.register(project, filename, request.user)
        commit, commit_error = _commit_ontology(
            project,
            request.user,
            f'Crear {filename}',
            filename,
            changes=[{
                'change_type': ProjectCommitChange.ChangeType.ADDED,
                'entity_type': OntologyEntityType.ONTOLOGY_FILE,
                'entity_name': filename,
                'value': {'created': True, 'iri': iri, 'version_iri': version_iri},
            }],
            event_type=ProjectHistory.EventType.ONTOLOGY_CREATED,
        )
        if commit_error is not None:
            return commit_error

    return JsonResponse({
        'ok': True,
        'iri': loaded_iri or iri,
        'file': filename,
        'ontology_id': ontology.id,
        'commit': commit,
    })


def _is_absolute_iri(text):
    """Si el texto es una IRI absoluta: con esquema y sin espacios.

    El gateway la vuelve a validar; esto es para responder con un motivo claro
    sin llegar hasta él.

    Args:
        text: lo que escribió la persona.

    Returns:
        True si sirve como IRI de una ontología.
    """
    from urllib.parse import urlsplit

    if not text or any(character.isspace() for character in text):
        return False
    try:
        parts = urlsplit(text)
    except ValueError:
        return False
    return bool(parts.scheme) and bool(parts.netloc or parts.path)


@require_http_methods(['POST'])
@project_ontology_edit_required
def rename_ontology(request, ontology_id):
    """
    POST /owl/ontologies/<id>/rename/

    Body JSON: {"filename": "pizza-v2.owl", "justification": ""}

    Cambia el nombre del archivo de una ontología, no su IRI. Queda un guardado
    con el archivo movido.

    Returns:
        JSON con `file` y `commit`. 400 si el nombre no sirve, 404 si la
        ontología no está, 409 si el nombre está ocupado, hay cambios sin
        guardar o el proyecto no admite commits.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    project = request._project
    justification, error = _justification_or_error(request, project, body)
    if error is not None:
        return error

    try:
        ontology = ontology_files.get_active(project, ontology_id)
        commit = ontology_files.rename(
            project, ontology, body.get('filename'), request.user, justification,
        )
    except (ontology_files.OntologyFileRefused, ValidationError) as exc:
        return _refused(exc)

    return JsonResponse({
        'ok': True,
        'file': ontology.filename,
        'ontology_id': ontology.id,
        'commit': _commit_summary(commit),
    })


@require_http_methods(['POST'])
@project_ontology_edit_required
def delete_ontology(request, ontology_id):
    """
    POST /owl/ontologies/<id>/delete/

    Body JSON: {"justification": ""}

    Saca una ontología del proyecto con un guardado. Su historia queda en la
    auditoría, y restaurar cualquiera de sus guardados la recupera. Además del
    modo edición pide `DELETE_ONTOLOGY`.

    Returns:
        JSON con `commit` y `was_current`. 403 sin el permiso, 404 si la
        ontología no está, 409 si hay cambios sin guardar o el proyecto no
        admite commits.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    project = request._project
    member = project_utils.get_project_member(project, request.user)
    if member is None or not member.has_permission('DELETE_ONTOLOGY'):
        return JsonResponse(
            {'error': 'Tu rol en el proyecto no permite eliminar ontologías',
             'code': 'forbidden'},
            status=403,
        )

    justification, error = _justification_or_error(request, project, body)
    if error is not None:
        return error

    try:
        ontology = ontology_files.get_active(project, ontology_id)
        commit, was_current = ontology_files.delete(
            project, ontology, request.user, justification,
        )
    except ontology_files.OntologyFileRefused as exc:
        return _refused(exc)

    return JsonResponse({
        'ok': True,
        'file': ontology.filename,
        'was_current': was_current,
        'commit': _commit_summary(commit),
    })


def _commit_summary(commit):
    """El guardado que dejó una operación, como lo devuelve un guardado común.

    Args:
        commit: ProjectCommit, o None.

    Returns:
        `{"hash", "label", "version"}`, o None.
    """
    if commit is None:
        return None
    return {
        'hash': commit.commit_hash,
        'label': commit.label,
        'version': commit.project_version.label,
    }


@require_http_methods(['POST'])
@project_ontology_edit_required
def select_ontology(request):
    """
    POST /owl/ontologies/select/

    Body JSON: {"filename": "ontologia_apoyo.owl"}

    Cambia cuál es la ontología "actual" del proyecto entre las ya subidas,
    sin necesidad de volver a subir el archivo.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    filename = body.get('filename', '').strip()

    if not filename:
        return JsonResponse(
            {'error': 'Falta el campo "filename"'},
            status=400,
        )

    project = request._project
    file_path = owl_utils.get_project_file_path(
        project.id,
        filename,
    )

    if not os.path.exists(file_path):
        return JsonResponse(
            {'error': 'Ese archivo no existe en el proyecto'},
            status=404,
        )

    selected = os.path.basename(file_path)
    with editing.announce_loading(project, selected):
        iri, error = _load_file(
            project,
            file_path,
            selected,
            {'error': owl_utils.UNREADABLE_MESSAGE},
        )

    if error is not None:
        return error

    owl_utils.set_current_ontology_filename(project.id, selected)
    # No genera commit, así que va directo al historial en vez de a pendientes.
    _record_selection(request, selected)

    return JsonResponse({
        'ok': True,
        'iri': iri,
        'file': selected,
        'missing_imports': owl_utils.get_missing_imports(project.id),
    })


@require_http_methods(['POST'])
@ontology_mutation
def add_class(request):
    """
    POST /owl/class/add/

    Body JSON: {"iri": "http://example.org/MiClase"}
    """
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse(
            {'error': 'Body debe ser JSON'},
            status=400,
        )

    class_iri = body.get('iri', '').strip()

    if not class_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_class,
        request._project.id,
        class_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_subclass(request):
    """
    POST /owl/class/subclass/

    Body JSON: {
        "sub": "http://example.org/Hijo",
        "super": "http://example.org/Padre"
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    sub = body.get('sub', '').strip()
    sup = body.get('super', '').strip()

    if not sub or not sup:
        return JsonResponse(
            {'error': 'Faltan campos "sub" y/o "super"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_subclass,
        request._project.id,
        sub,
        sup,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_object_property(request):
    """
    POST /owl/property/add/

    Body JSON: {"iri": "http://example.org/miPropiedad"}
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    property_iri = body.get('iri', '').strip()

    if not property_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_object_property,
        request._project.id,
        property_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_individual(request):
    """
    POST /owl/individual/add/

    Body JSON: {"iri": "http://example.org/miIndividuo"}
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    individual_iri = body.get('iri', '').strip()

    if not individual_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_individual,
        request._project.id,
        individual_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_class_assertion(request):
    """
    POST /owl/assertion/class/add/

    Body JSON: {
        "individual": "http://example.org/Pedro",
        "class": "http://example.org/Persona"
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    individual = body.get('individual', '').strip()
    owl_class = body.get('class', '').strip()

    if not individual or not owl_class:
        return JsonResponse(
            {'error': 'Faltan campos "individual" y/o "class"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_class_assertion,
        request._project.id,
        individual,
        owl_class,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_object_property_assertion(request):
    """
    POST /owl/assertion/object_property/add/

    Body JSON: {
        "subject": "http://example.org/Pedro",
        "property": "http://example.org/conoce",
        "object": "http://example.org/Maria"
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = body.get('subject', '').strip()
    property_iri = body.get('property', '').strip()
    object_iri = body.get('object', '').strip()

    if not subject or not property_iri or not object_iri:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "subject", "property" y/o "object"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_object_property_assertion,
        request._project.id,
        subject,
        property_iri,
        object_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_annotation_assertion(request):
    """
    POST /owl/assertion/annotation/add/

    Body JSON: {
        "subject": "http://example.org/Pizza",
        "property": "http://www.w3.org/2000/01/rdf-schema#label",
        "value": "Pizza",
        "lang": "es",        # opcional: etiqueta de idioma del literal
        "datatype": "..."    # opcional: IRI del tipo de dato
    }

    `lang` y `datatype` describen el literal. Con los dos vacíos se crea un
    xsd:string plano, que es lo que hacía siempre esta vista.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = body.get('subject', '').strip()
    property_iri = body.get('property', '').strip()
    value = body.get('value', '').strip()

    if not subject or not property_iri or not value:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "subject", "property" y/o "value"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_annotation_assertion,
        request._project.id,
        subject,
        property_iri,
        value,
        body.get('lang', '').strip(),
        body.get('datatype', '').strip(),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_annotation_assertion(request):
    """
    POST /owl/assertion/annotation/remove/

    Body JSON: {
        "subject": "...",
        "property": "...",
        "value": "...",
        "lang": "es",        # opcional
        "datatype": "..."    # opcional
    }

    Elimina una anotación puntual. Los cinco campos identifican al axioma: si
    no coinciden exactamente, el gateway responde que no encontró nada.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = body.get('subject', '').strip()
    property_iri = body.get('property', '').strip()
    # El valor NO se recorta: acá identifica al axioma que hay que sacar, y un
    # literal puede tener espacios al borde. Recortarlo dejaba sin poder borrar
    # justo a esos.
    value = body.get('value', '')

    if not subject or not property_iri or not value:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "subject", "property" y/o "value"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_annotation_assertion,
        request._project.id,
        subject,
        property_iri,
        value,
        body.get('lang', '').strip(),
        body.get('datatype', '').strip(),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@project_ontology_edit_required
def save_ontology(request):
    """
    POST /owl/save/

    Body JSON: {
        "filename": "mi_ontologia.owl",
        "commit_description": "por qué se hizo el cambio"
    }

    `filename` es opcional; por defecto se utiliza el archivo actualmente
    seleccionado.

    `commit_description` también es opcional: es la justificación del guardado
    para la auditoría, la misma que se puede escribir después desde ahí. Exige
    el mismo permiso (JUSTIFY_CHANGES).
    """
    try:
        body = json.loads(request.body) if request.body else {}
    except json.JSONDecodeError:
        body = {}

    project = getattr(request, '_project', None)

    if project is None:
        return JsonResponse(
            {'error': 'Proyecto no encontrado'},
            status=400,
        )

    description = body.get('commit_description')
    if description is not None and not isinstance(description, str):
        return JsonResponse(
            {'error': "'commit_description' debe ser texto"}, status=400)
    description = (description or '').strip()
    # Antes de escribir nada: un permiso faltante no puede dejar el guardado
    # hecho y la justificación perdida.
    if description:
        member = project_utils.get_project_member(project, request.user)
        if member is None or not member.has_permission('JUSTIFY_CHANGES'):
            return JsonResponse(
                {'error': 'Tu rol en el proyecto no permite justificar cambios'},
                status=403,
            )
    body['commit_description'] = description or None

    filename = (
        body.get('filename', '').strip()
        or owl_utils.get_current_ontology_filename(project.id)
    )

    if not filename:
        return JsonResponse(
            {
                'error': (
                    'No hay una ontología cargada para este proyecto'
                )
            },
            status=400,
        )

    commit_error = _require_committable(project)

    if commit_error is not None:
        return commit_error

    # Si el gateway tiene cargada la ontología de otro proyecto, se recarga la
    # de este antes de guardar. La comprobación la hace la propia función.
    owl_utils.ensure_ontology_loaded(project.id)

    file_path = owl_utils.get_project_file_path(
        project.id,
        filename,
    )

    # Si lo que se guarda incluye sugerencias de la API de enriquecimiento
    # cargadas en el editor, el guardado sigue otro camino: hay que poder decir
    # de cada cambio si lo sugirió la API o lo hizo la persona.
    try:
        enrichment_run = enrichment_services.pending_review_run(
            project, os.path.basename(file_path))
    except Exception:
        logger.warning(
            'No se pudo consultar si hay un enriquecimiento cargado en el proyecto %s',
            project.id, exc_info=True)
        enrichment_run = None

    if enrichment_run is not None:
        return _save_with_enrichment(request, project, file_path, body, enrichment_run)

    # Antes de escribir: guardar deja el diario del gateway en cero, así que
    # después de esto ya no habría con qué armar la auditoría. Si no se puede
    # saber qué cambió, no se guarda: un commit sin auditoría es un punto del
    # que no se sabe qué pasó.
    pending, error = _call_gateway(
        _changes_to_commit, project, os.path.basename(file_path))

    if error is not None:
        return error

    changes, has_changes = pending

    if not has_changes:
        # Un commit vacío no es un estado nuevo: consumiría un número de versión
        # y dejaría en el historial una entrada que no cambió nada. Pasa cuando
        # se edita y se deshace, que para el modelo es no haber editado.
        return JsonResponse(
            {
                'error': (
                    'No hay cambios para guardar: la ontología quedó igual que '
                    'en el último guardado.'
                ),
                # Para el frontend, que lo muestra como un aviso y no como un
                # error: no se guardó, pero tampoco se rompió nada.
                'code': 'no_changes',
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.save_ontology,
        project.id,
        file_path,
    )

    if error is not None:
        return error

    owl_utils.set_current_ontology_filename(
        project.id,
        os.path.basename(file_path),
    )

    # El commit se genera acá y no en cada edición: los cambios se acumulan y
    # el guardado los cierra en un único commit.
    commit, commit_error = _commit_ontology(
        project,
        request.user,
        f'Guardar {os.path.basename(file_path)}',
        os.path.basename(file_path),
        description=body.get('commit_description'),
        changes=changes,
    )

    if commit_error is not None:
        return commit_error

    return JsonResponse({
        'ok': True,
        'saved_to': file_path,
        'commit': commit,
        'changes': commit is not None,
    })


def _save_with_enrichment(request, project, file_path, body, run):
    """Guarda una ontología que tiene cargadas sugerencias de enriquecimiento.

    Distinto del guardado común en dos cosas:

    - Los cambios salen siempre de comparar contra el último commit, y no del
      diario del gateway. Cargar el resultado deja el diario en cero (es una
      carga, no una edición), así que el diario solo tiene lo que la persona
      tocó **después**: rechazar una sugerencia, o editar a mano. Commitear eso
      solo dejaría afuera de la auditoría todo lo que agregó la API.
    - Cada cambio queda marcado con su origen (`enrichment.services.
      attribute_changes`): sugerido por la API o hecho por la persona. Las
      sugerencias rechazadas quedan descritas en el historial del commit.

    Como hay que comparar archivos, se escribe primero y se compara después. Si
    la comparación falla, el archivo queda escrito y sin commitear —el mismo
    estado que deja el barrido por inactividad— y el próximo guardado retoma
    desde ahí.

    Si después de la revisión no quedó ningún cambio (se rechazó todo), no hay
    commit ni entrada en la auditoría: el archivo vuelve al último guardado y
    el rechazo queda registrado en la corrida (`EnrichmentRun.review`).
    """
    filename = os.path.basename(file_path)

    _, error = _call_gateway(owl_utils.save_ontology, project.id, file_path)
    if error is not None:
        return error
    owl_utils.set_current_ontology_filename(project.id, filename)

    changes, error = _call_gateway(_changes_against_head, project, filename)
    if error is not None:
        return error

    if not changes:
        try:
            repository.restore_paths(project, 'HEAD', [filename])
        except Exception:
            logger.warning('No se pudo volver %s al último commit', filename, exc_info=True)
        enrichment_services.mark_all_rejected(project, request.user, run)
        return JsonResponse(
            {
                'error': (
                    'No hay cambios para guardar: se rechazaron todas las '
                    'sugerencias de la API y la ontología quedó igual que en el '
                    'último guardado.'
                ),
                'code': 'no_changes',
            },
            status=400,
        )

    changes, metadata = enrichment_services.attribute_changes(run, changes)
    accepted = sum(
        1 for change in changes if (change.get('value') or {}).get('origin') == 'enrichment')
    subject = (
        f'Guardar {filename} (con {accepted} cambios sugeridos por el '
        f'enriquecimiento #{run.pk})'
        if accepted else f'Guardar {filename}'
    )

    commit, commit_error = _commit_ontology(
        project,
        request.user,
        subject,
        filename,
        description=body.get('commit_description'),
        changes=changes,
        history_metadata=metadata,
    )
    if commit_error is not None:
        return commit_error

    if commit is not None:
        from versioning.models import ProjectCommit

        saved = ProjectCommit.objects.filter(
            project_version__project=project, commit_hash=commit['hash']).order_by('-id').first()
        enrichment_services.mark_saved(run, saved, metadata)

    return JsonResponse({
        'ok': True,
        'saved_to': file_path,
        'commit': commit,
        'changes': commit is not None,
        'enrichment': {
            key: metadata['enrichment'][key]
            for key in ('run_id', 'suggested', 'accepted', 'rejected', 'user_changes')
        },
    })


@require_http_methods(['GET'])
@project_view_required
def list_reasoners(request):
    """GET /owl/reasoner/available/ — razonadores que se pueden activar.

    No necesita la ontología cargada: es la lista fija que arma el selector
    del editor. Cada entrada trae `id`, `name`, `version`, `description` y
    `complete` (false si el razonador no soporta todas las consultas, como
    ELK).
    """
    result, error = _call_gateway(owl_utils.list_reasoners, request._project.id)

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['POST'])
@project_view_required
@require_loaded_ontology
def activate_reasoner(request):
    """POST /owl/reasoner/activate/ — activa un razonador.

    Body JSON opcional: {"reasoner": "hermit"} (ids de
    /owl/reasoner/available/). Sin body, o sin el campo, se usa el
    predeterminado. Un id que el gateway no conoce devuelve 422.

    Corre únicamente la comprobación de consistencia: nada de precomputar
    jerarquía ni materializar inferencias de toda la ontología. Todo lo demás
    se pide aparte, a demanda, una vez activo.

    Mientras otra persona edita no se calcula nada: quien pide se suma al
    razonador de ese tipo que ya esté prendido y ve lo mismo que los demás,
    aunque esté desactualizado. Si nadie lo tiene prendido, 409: prenderlo
    sería calcularlo, y eso ocupa el proyecto mientras dura, con quien edita
    esperando.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    reasoner_id = body.get('reasoner') if isinstance(body, dict) else None

    if reasoner_id is not None and not isinstance(reasoner_id, str):
        return JsonResponse(
            {'error': 'El campo reasoner debe ser texto'},
            status=400,
        )

    # Solo se pasa el id si vino.
    kwargs = {'reasoner_id': reasoner_id.strip()} if reasoner_id and reasoner_id.strip() else {}

    editor = editing.other_editor(request._project, request.user)
    result, error = _call_gateway(
        owl_utils.join_reasoner if editor is not None else owl_utils.activate_reasoner,
        request._project.id,
        owl_utils.reasoner_user(request.user),
        **kwargs,
    )

    if error is not None:
        return error

    if result.get('joined') is False:
        return JsonResponse(
            {
                'error': (
                    f'{display_name(editor)} está editando y nadie tiene '
                    f'{result["reasoner_name"]} prendido. Vas a poder prenderlo '
                    'cuando deje el modo edición.'
                ),
            },
            status=409,
        )

    return JsonResponse(result)


@require_http_methods(['POST'])
@project_view_required
@require_loaded_ontology
def deactivate_reasoner(request):
    """POST /owl/reasoner/deactivate/ — apaga el razonador de quien pide.

    El de los demás sigue: cada usuario prende y apaga el suyo. La instancia
    se libera cuando no la usa nadie.
    """
    result, error = _call_gateway(
        owl_utils.deactivate_reasoner,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['POST'])
@project_view_required
@require_loaded_ontology
def sync_reasoner(request):
    """POST /owl/reasoner/sync/ — recalcula el razonador de quien pide.

    Después de una edición lo calculado queda viejo pero sigue a la vista;
    esto lo recalcula sobre la ontología actual, como el "Synchronize
    reasoner" de Protégé.

    Mientras alguien edita, solo esa persona puede: el recálculo cambia lo que
    ven todos los que comparten el razonador y ocupa el proyecto mientras dura.
    A los demás, 409.
    """
    editor = editing.other_editor(request._project, request.user)
    if editor is not None:
        return JsonResponse(
            {
                'error': (
                    f'{display_name(editor)} está editando: mientras tanto, solo '
                    'esa persona puede sincronizar el razonador.'
                ),
            },
            status=409,
        )

    result, error = _call_gateway(
        owl_utils.sync_reasoner,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
def reasoner_status(request):
    """GET /owl/reasoner/status/ — el razonador de quien pide: si está
    prendido, cuál, y si lo calculado está al día.

    Es con lo que la pantalla se pone al día al abrirse: el razonador vive en
    el gateway y sobrevive a que se recargue la página.

    No exige la ontología cargada, igual que `ontology_revision`: preguntar no
    la carga ni la cambia, y un proyecto que todavía no tiene ontología tiene
    el razonador apagado, no un error. Antes respondía 400 al abrir el editor
    de un proyecto vacío.
    """
    result, error = _call_gateway(
        owl_utils.get_reasoner_status,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_unsatisfiable_classes(request):
    """GET /owl/reasoner/unsatisfiable/ — clases insatisfacibles (equivalentes
    a owl:Nothing) de toda la ontología, para resaltarlas donde aparezcan en
    el árbol.
    """
    result, error = _call_gateway(
        owl_utils.get_unsatisfiable_classes,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_inferred_hierarchy(request):
    """GET /owl/reasoner/inferred-hierarchy/ — jerarquía de clases inferida
    COMPLETA, en el mismo formato `subclass_relations` que la asertada.

    Se pide una única vez al abrir la vista "Jerarquía Inferida" (fuerza la
    clasificación completa del lado del razonador, igual costo que
    `get_unsatisfiable_classes`), en vez de pedir los hijos de cada nodo a
    medida que se expande.
    """
    result, error = _call_gateway(
        owl_utils.get_inferred_hierarchy,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_inferred_axioms(request):
    """GET /owl/reasoner/inferred-axioms/ — axiomas inferidos por el
    razonador que todavía no están asertados en la ontología, en el mismo
    formato que /owl/axioms/ usa para cada entrada.

    Se pide una única vez al abrir la pestaña "Axiomas" con el razonador
    activo (fuerza la clasificación completa, igual costo que
    `get_inferred_hierarchy`), para mostrarlos primero y resaltados.
    """
    result, error = _call_gateway(
        owl_utils.get_inferred_axioms,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['POST'])
@ontology_mutation
def materialize_inferred_axioms(request):
    """POST /owl/reasoner/materialize/ — aserta todas las inferencias.

    Requiere el modo edición y el razonador de quien pide prendido, al día y
    con la ontología consistente: materializar lo calculado antes de una
    edición asertaría algo que quizás ya no se deduce. Como cualquier otra
    edición, deja viejo lo que calcularon los razonadores.
    """
    try:
        _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    result, error = _call_gateway(
        owl_utils.materialize_inferred_axioms,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    if not result.get('reasoner_usable'):
        return JsonResponse(
            {
                'error': (
                    'El razonador tiene que estar activo y sincronizado, '
                    'y la ontología tiene que ser consistente'
                )
            },
            status=409,
        )

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def explain_inconsistency(request):
    """GET /owl/reasoner/explanation/ — un subconjunto minimal de axiomas
    responsable de la inconsistencia, en Sintaxis Manchester.

    Sólo aplica con el razonador activo e inconsistente; en cualquier otro
    caso devuelve `{"applicable": false, "justification": []}`.
    """
    result, error = _call_gateway(
        owl_utils.explain_inconsistency,
        request._project.id,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(result)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_class_details(request):
    """GET /owl/class/details/?iri=<class_iri>"""
    class_iri = request.GET.get('iri', '').strip()

    if not class_iri:
        return JsonResponse(
            {'error': 'Falta el parámetro iri'},
            status=400,
        )

    details, error = _call_gateway(
        owl_utils.get_class_details,
        request._project.id,
        class_iri,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(details)


def _int_or_none(value):
    """Un número que puede venir como texto, o None si viene vacío."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    return int(value)


def _naming_policy(project):
    """La política de nombres del proyecto, o None si no tiene."""
    from .models import EntityNamingPolicy

    return EntityNamingPolicy.objects.filter(project=project).first()


@require_http_methods(['GET'])
@project_view_required
def naming_policy(request):
    """GET /owl/naming/ — cómo se nombran las entidades nuevas del proyecto."""
    return JsonResponse(owl_utils.naming_policy_payload(_naming_policy(request._project)))


def _naming_fields(data):
    """Lee y valida una política de nombres que manda la pantalla.

    Args:
        data: el cuerpo del pedido, o los parámetros de la consulta.

    Returns:
        (campos, error): los campos listos para el modelo, o el mensaje de
        por qué no sirve.
    """
    from .models import EntityNamingPolicy as Policy

    def text_field(key, fallback=''):
        value = data.get(key)
        return fallback if value is None else str(value).strip()

    fields = {
        'mode': text_field('mode', Policy.Mode.NAME),
        'iri_start': text_field('iri_start', Policy.Start.ONTOLOGY),
        'iri_base': text_field('iri_base'),
        'separator': text_field('separator', Policy.Separator.HASH),
        'id_kind': text_field('id_kind', Policy.IdKind.NUMERIC),
        'id_prefix': text_field('id_prefix'),
        'id_suffix': text_field('id_suffix'),
        'label_property': text_field('label_property'),
        'label_lang': text_field('label_lang'),
    }
    for key, choices in (
        ('mode', Policy.Mode), ('iri_start', Policy.Start),
        ('separator', Policy.Separator), ('id_kind', Policy.IdKind),
    ):
        if fields[key] not in choices.values:
            return None, f'Valor desconocido para "{key}": "{fields[key]}"'
    try:
        fields['id_digits'] = int(text_field('id_digits') or 7)
        fields['range_start'] = int(text_field('range_start')) if text_field('range_start') else None
        fields['range_end'] = int(text_field('range_end')) if text_field('range_end') else None
    except ValueError:
        return None, 'Las cifras y el rango tienen que ser números enteros'
    return fields, None


def _as_payload(fields):
    """Los campos del modelo como los recibe el gateway."""
    from .models import EntityNamingPolicy

    return owl_utils.naming_policy_payload(EntityNamingPolicy(**fields))


def _issued_ids(project, payload, stored):
    """Los números ya entregados, como los lee el gateway al buscar el siguiente.

    Si la serie de esta política todavía no tiene nada guardado, la siembra
    con lo que diga la auditoría, sin guardarlo: queda guardado con el primer
    alta de la serie.

    Args:
        project: el proyecto.
        payload: la política, con las claves de `naming_policy_payload`.
        stored: la política guardada del proyecto, o None.

    Returns:
        (issued_ids, key, error): el dict de series, la clave de la serie de
        esta política —vacía si no numera— y, si el gateway rechazó la
        política, la respuesta de error en lugar de los dos primeros.
    """
    issued = dict(stored.issued_ids or {}) if stored is not None else {}
    if payload.get('mode') != 'id' or payload.get('id_kind') != 'numeric':
        return issued, '', None

    series, error = _call_gateway(owl_utils.entity_counter_key, project.id, payload)
    if error is not None:
        return None, None, error

    key = series.get('counter_key') or ''
    if key and key not in issued:
        span = owl_utils.issued_span_in_audit(
            project.id, series['begin'], series['suffix'],
            payload.get('range_start', ''), payload.get('range_end', ''))
        if span is not None:
            issued[key] = span
    return issued, key, None


@require_http_methods(['POST'])
@project_ontology_edit_required
@require_loaded_ontology
def save_naming_policy(request):
    """
    POST /owl/naming/save/

    Body JSON con la política: `mode`, `iri_start`, `iri_base`, `separator`,
    `id_kind`, `id_prefix`, `id_suffix`, `id_digits`, `range_start`,
    `range_end`, `label_property` y `label_lang`.

    Se valida contra el gateway antes de guardarla, con las mismas reglas con
    las que después se crea: guardar una que no sirve se descubriría recién
    al crear la primera entidad.
    """
    from .models import EntityNamingPolicy

    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    fields, problem = _naming_fields(body)
    if problem:
        return JsonResponse({'error': problem}, status=400)

    _, error = _call_gateway(
        owl_utils.peek_next_entity_iri, request._project.id, _as_payload(fields))
    if error is not None:
        return error

    policy, _ = EntityNamingPolicy.objects.update_or_create(
        project=request._project, defaults=fields)
    return JsonResponse(owl_utils.naming_policy_payload(policy))


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def naming_suggestion(request):
    """GET /owl/naming/suggestion/ — la política que sugiere la ontología."""
    data, error = _call_gateway(owl_utils.suggest_entity_naming, request._project.id)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def naming_preview(request):
    """GET /owl/naming/next/?mode=&iri_start=&iri_base=&separator=&...

    Cómo quedaría la IRI de la próxima entidad con esa política, sin crearla.
    Los parámetros son los mismos campos que guarda `save_naming_policy`.
    """
    fields, problem = _naming_fields(request.GET)
    if problem:
        return JsonResponse({'error': problem}, status=400)

    # Con los números ya entregados: sin ellos, la vista previa mostraría uno
    # que el alta después no da.
    payload = _as_payload(fields)
    issued, _, error = _issued_ids(
        request._project, payload, _naming_policy(request._project))
    if error is not None:
        return error
    payload['issued_ids'] = issued

    data, error = _call_gateway(
        owl_utils.peek_next_entity_iri, request._project.id, payload)
    if error is not None:
        return error
    return JsonResponse(data)


@require_http_methods(['POST'])
@ontology_mutation
def create_entity_with_id(request):
    """
    POST /owl/entity/create-with-id/

    Body JSON: {"kind": "class|object|data|annotation|datatype|individual", "label": "..."}.
    Crea la entidad con el siguiente identificador de la política del proyecto
    y su etiqueta, y devuelve su IRI para que la pantalla siga con lo demás —
    el dominio de una propiedad, la clase de un individuo—.

    Anota el número entregado en la política, para que no vuelva aunque la
    entidad se borre. La fila queda tomada mientras tanto: dos altas a la vez
    leerían lo mismo y la segunda en guardar pisaría a la primera.
    """
    from .models import EntityNamingPolicy

    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    kind = body.get('kind')
    label = (body.get('label') or '').strip()
    if kind not in ('class', 'object', 'data', 'annotation', 'datatype', 'individual') or not label:
        return JsonResponse({'error': 'Faltan "kind" y/o "label"'}, status=400)

    with transaction.atomic():
        policy = (
            EntityNamingPolicy.objects.select_for_update()
            .filter(project=request._project).first()
        )
        if policy is None or policy.mode != EntityNamingPolicy.Mode.ID:
            return JsonResponse(
                {'error': 'El proyecto no nombra sus entidades por identificador'}, status=409)

        payload = owl_utils.naming_policy_payload(policy)
        issued, _, error = _issued_ids(request._project, payload, policy)
        if error is not None:
            return error
        payload['issued_ids'] = issued

        data, error = _call_gateway(
            owl_utils.create_entity_with_id, request._project.id, payload, kind, label)
        if error is not None:
            return error

        key = data.get('counter_key')
        if key:
            number = int(data['number'])
            first, last = issued.get(key, [number, number])
            issued[key] = [min(int(first), number), max(int(last), number)]
            policy.issued_ids = issued
            policy.save(update_fields=['issued_ids'])

    return JsonResponse({'iri': data['iri']})


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_axiom_annotations(request):
    """GET /owl/axiom/annotations/?subject=<iri>&key=<clave>"""
    subject = request.GET.get('subject', '').strip()
    key = request.GET.get('key', '').strip()

    if not subject or not key:
        return JsonResponse({'error': 'Faltan los parámetros subject y key'}, status=400)

    data, error = _call_gateway(
        owl_utils.get_axiom_annotations, request._project.id, subject, key)

    if error is not None:
        return error

    return JsonResponse(data)


@require_http_methods(['POST'])
@ontology_mutation
def set_axiom_annotations(request):
    """
    POST /owl/axiom/annotations/set/

    Body JSON: {"subject": "...", "key": "...", "annotations": [...]}, donde
    cada anotación lleva `property`, `value` y, opcionales, `lang` y `datatype`.
    La lista reemplaza a la que tenía el axioma: agregar, editar y quitar son
    casos de esto.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = (body.get('subject') or '').strip()
    key = (body.get('key') or '').strip()
    annotations = body.get('annotations')

    if not subject or not key or not isinstance(annotations, list):
        return JsonResponse(
            {'error': 'Faltan "subject", "key" y/o la lista "annotations"'}, status=400)

    _, error = _call_gateway(
        owl_utils.set_axiom_annotations, request._project.id, subject, key, annotations)

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_entity_usage(request):
    """GET /owl/entity/usage/?iri=<entity_iri>

    Los axiomas de otras entidades que la nombran, agrupados por quién la usa.
    Es de la ontología en memoria, con lo que haya sin guardar: se consulta
    antes de borrar o renombrar, y ahí importa el estado de ese momento.
    """
    entity_iri = request.GET.get('iri', '').strip()

    if not entity_iri:
        return JsonResponse({'error': 'Falta el parámetro iri'}, status=400)

    usage, error = _call_gateway(owl_utils.get_entity_usage, request._project.id, entity_iri)

    if error is not None:
        return error

    return JsonResponse(usage)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_property_details(request):
    """GET /owl/property/details/?iri=<property_iri>&kind=object|data|annotation"""
    property_iri = request.GET.get('iri', '').strip()
    kind = request.GET.get('kind', 'object').strip()

    if not property_iri:
        return JsonResponse(
            {'error': 'Falta el parámetro iri'},
            status=400,
        )

    details, error = _call_gateway(
        owl_utils.get_property_details,
        request._project.id,
        property_iri,
        kind,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(details)


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def get_individual_details(request):
    """GET /owl/individual/details/?iri=<individual_iri>"""
    individual_iri = request.GET.get('iri', '').strip()

    if not individual_iri:
        return JsonResponse(
            {'error': 'Falta el parámetro iri'},
            status=400,
        )

    details, error = _call_gateway(
        owl_utils.get_individual_details,
        request._project.id,
        individual_iri,
        owl_utils.reasoner_user(request.user),
    )

    if error is not None:
        return error

    return JsonResponse(details)


@require_http_methods(['POST'])
@ontology_mutation
def add_object_property_with_details(request):
    """
    POST /owl/property/add/detailed/

    Body JSON: {
        "iri": "...",
        "domain": "...",
        "range": "..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    property_iri = body.get('iri', '').strip()
    domain_iri = body.get('domain', '').strip()
    range_iri = body.get('range', '').strip()

    if not property_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_object_property_with_domain_range,
        request._project.id,
        property_iri,
        domain_iri,
        range_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_object_property_assertion(request):
    """
    POST /owl/assertion/object_property/remove/

    Body JSON: {
        "subject": "...",
        "property": "...",
        "object": "..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    subject = body.get('subject', '').strip()
    property_iri = body.get('property', '').strip()
    obj = body.get('object', '').strip()

    if not subject or not property_iri or not obj:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "subject", "property" y/o "object"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_object_property_assertion,
        request._project.id,
        subject,
        property_iri,
        obj,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


_BUILT_IN_CLASSES = frozenset({
    'http://www.w3.org/2002/07/owl#Thing',
    'http://www.w3.org/2002/07/owl#Nothing',
})


@require_http_methods(['POST'])
@ontology_mutation
def remove_class(request):
    """POST /owl/class/remove/ -> {"iri": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    class_iri = body.get('iri', '').strip()

    if not class_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    # El gateway también las rechaza; cortarlo acá ahorra el viaje y deja la
    # regla a la vista de quien lee la API.
    if class_iri in _BUILT_IN_CLASSES:
        return JsonResponse(
            {'error': 'owl:Thing y owl:Nothing son parte de OWL y no se pueden eliminar'},
            status=400,
        )

    # Dos formas de borrar, y la pantalla elige: sola, o con todo lo que cuelga
    # de ella. Sin el flag se mantiene la de siempre.
    with_descendants = bool(body.get('with_descendants'))

    _, error = _call_gateway(
        owl_utils.remove_class,
        request._project.id,
        class_iri,
        with_descendants,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['GET'])
@project_view_required
@require_loaded_ontology
def class_descendants(request):
    """GET /owl/class/descendants/?iri=... -> qué se llevaría un borrado en cascada.

    Se pregunta antes de confirmar, para que el diálogo diga exactamente qué va
    a desaparecer. Sale del mismo recorrido que hace el borrado, así que lo que
    se anuncia y lo que se borra no pueden diferir.
    """
    class_iri = (request.GET.get('iri') or '').strip()
    if not class_iri:
        return JsonResponse({'error': 'Falta el parámetro "iri"'}, status=400)

    descendants, error = _call_gateway(
        owl_utils.get_descendant_classes,
        request._project.id,
        class_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'descendants': descendants})


@require_http_methods(['POST'])
@ontology_mutation
def remove_subclass(request):
    """POST /owl/class/subclass/remove/ -> {"sub": "...", "super": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    sub = body.get('sub', '').strip()
    sup = body.get('super', '').strip()

    if not sub or not sup:
        return JsonResponse(
            {'error': 'Faltan campos "sub" y/o "super"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_subclass,
        request._project.id,
        sub,
        sup,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def manage_equivalent_classes(request):
    """
    POST /owl/class/equivalent/

    Body JSON: {
        "action": "add"|"remove",
        "class_a": "...",
        "class_b": "..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    action = body.get('action', 'add').strip()
    class_a = body.get('class_a', '').strip()
    class_b = body.get('class_b', '').strip()

    if not class_a or not class_b:
        return JsonResponse(
            {'error': 'Faltan campos "class_a" y/o "class_b"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.set_equivalent_classes,
        request._project.id,
        class_a,
        class_b,
        remove=(action == 'remove'),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_disjoint_classes(request):
    """POST /owl/class/disjoint/add/ -> {"iris": ["iri1", "iri2", ...]}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri_list = body.get('iris', [])

    if not isinstance(iri_list, list) or len(iri_list) < 2:
        return JsonResponse(
            {
                'error': (
                    'El campo "iris" debe ser una lista con al menos 2 IRIs'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_disjoint_classes,
        request._project.id,
        iri_list,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_disjoint_union(request):
    """
    POST /owl/class/disjoint_union/add/

    Body JSON: {
        "target": "...",
        "components": ["...", "..."]
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    target = body.get('target', '').strip()
    components = body.get('components', [])

    if not target or not isinstance(components, list) or not components:
        return JsonResponse(
            {
                'error': (
                    'Falta "target" o la lista de "components"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_disjoint_union,
        request._project.id,
        target,
        components,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_object_property(request):
    """POST /owl/property/remove/ -> {"iri": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    property_iri = body.get('iri', '').strip()

    if not property_iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_object_property,
        request._project.id,
        property_iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_subobject_property(request):
    """POST /owl/property/subproperty/add/ -> {"sub": "...", "super": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    sub = body.get('sub', '').strip()
    sup = body.get('super', '').strip()

    if not sub or not sup:
        return JsonResponse(
            {'error': 'Faltan campos "sub" y/o "super"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_subobject_property,
        request._project.id,
        sub,
        sup,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_property_characteristic(request):
    """
    POST /owl/property/characteristic/add/

    Body JSON: {
        "iri": "...",
        "characteristic": "functional"|"transitive"|...
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    property_iri = body.get('iri', '').strip()
    characteristic = body.get('characteristic', '').strip()

    if not property_iri or not characteristic:
        return JsonResponse(
            {'error': 'Faltan campos "iri" y/o "characteristic"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_property_characteristic,
        request._project.id,
        property_iri,
        characteristic,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_property_chain(request):
    """POST /owl/property/chain/remove/ -> {"chain": ["p1", "p2"], "super": "r"}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    chain = body.get('chain', [])
    super_prop = body.get('super', '').strip()
    if not isinstance(chain, list) or not chain or not super_prop:
        return JsonResponse({'error': 'Falta la lista "chain" o la propiedad "super"'}, status=400)

    _, error = _call_gateway(
        owl_utils.remove_property_chain, request._project.id, chain, super_prop)
    if error is not None:
        return error
    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_annotation_property(request):
    """POST /owl/annotation-property/remove/ -> {"iri": "..."}

    Se lleva también cada anotación hecha con ella.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()
    if not iri:
        return JsonResponse({'error': 'Falta el campo "iri"'}, status=400)

    _, error = _call_gateway(owl_utils.remove_annotation_property, request._project.id, iri)
    if error is not None:
        return error
    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_property_chain(request):
    """POST /owl/property/chain/add/ -> {"chain": ["p1", "p2"], "super": "r"}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    chain = body.get('chain', [])
    super_prop = body.get('super', '').strip()

    if not isinstance(chain, list) or not chain or not super_prop:
        return JsonResponse(
            {
                'error': (
                    'Falta la lista "chain" o la propiedad "super"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_property_chain,
        request._project.id,
        chain,
        super_prop,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_data_property(request):
    """POST /owl/dataproperty/add/ -> {"iri": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()

    if not iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_data_property,
        request._project.id,
        iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_data_property(request):
    """POST /owl/dataproperty/remove/ -> {"iri": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()

    if not iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_data_property,
        request._project.id,
        iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def config_data_property(request):
    """
    POST /owl/dataproperty/config/

    Body JSON opcionales:
    {
        "iri": "...",
        "sub_of": "...",
        "domain": "...",
        "range": "...",
        "functional": true/false
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()

    if not iri:
        return JsonResponse(
            {'error': 'Falta el campo unificador "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.configure_data_property,
        request._project.id,
        iri,
        sub_of=(body.get('sub_of') or '').strip() or None,
        domain=(body.get('domain') or '').strip() or None,
        range_=(body.get('range') or '').strip() or None,
        functional=body.get('functional') is True,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_individual(request):
    """POST /owl/individual/remove/ -> {"iri": "..."}"""
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    iri = body.get('iri', '').strip()

    if not iri:
        return JsonResponse(
            {'error': 'Falta el campo "iri"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_individual,
        request._project.id,
        iri,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_class_assertion(request):
    """
    POST /owl/assertion/class/remove/

    Body JSON: {
        "individual": "...",
        "class": "..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    individual = body.get('individual', '').strip()
    owl_class = body.get('class', '').strip()

    if not individual or not owl_class:
        return JsonResponse(
            {'error': 'Faltan campos "individual" y/o "class"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_class_assertion,
        request._project.id,
        individual,
        owl_class,
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def add_data_property_assertion(request):
    """
    POST /owl/assertion/data_property/add/

    Body JSON: {
        "individual": "...",
        "property": "...",
        "value": "...",
        "datatype": "... (opcional)",
        "lang": "... (opcional)"
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    individual = body.get('individual', '').strip()
    prop = body.get('property', '').strip()
    value = str(body.get('value', ''))

    if not individual or not prop or not value:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "individual", "property" y/o "value"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.add_data_property_assertion,
        request._project.id,
        individual,
        prop,
        value,
        str(body.get('datatype') or '').strip(),
        str(body.get('lang') or '').strip(),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def remove_data_property_assertion(request):
    """
    POST /owl/assertion/data_property/remove/

    Body JSON: {
        "individual": "...",
        "property": "...",
        "value": "...",
        "datatype": "... (opcional)",
        "lang": "... (opcional)"
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    individual = body.get('individual', '').strip()
    prop = body.get('property', '').strip()
    value = str(body.get('value', ''))

    if not individual or not prop or not value:
        return JsonResponse(
            {
                'error': (
                    'Faltan campos "individual", "property" y/o "value"'
                )
            },
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.remove_data_property_assertion,
        request._project.id,
        individual,
        prop,
        value,
        str(body.get('datatype') or '').strip(),
        str(body.get('lang') or '').strip(),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


@require_http_methods(['POST'])
@ontology_mutation
def manage_individual_identity(request):
    """
    POST /owl/individual/identity/

    Body JSON: {
        "relation": "same"|"different",
        "ind_a": "...",
        "ind_b": "..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    relation = body.get('relation', 'same').strip()
    ind_a = body.get('ind_a', '').strip()
    ind_b = body.get('ind_b', '').strip()

    if not ind_a or not ind_b:
        return JsonResponse(
            {'error': 'Faltan campos "ind_a" y/o "ind_b"'},
            status=400,
        )

    _, error = _call_gateway(
        owl_utils.set_individual_identity,
        request._project.id,
        ind_a,
        ind_b,
        different=(relation == 'different'),
    )

    if error is not None:
        return error

    return JsonResponse({'ok': True})


# ---------------------------------------------------------------------------
# Axiomas
#
# La lectura del listado se delega por completo a `owl_utils.list_axioms()`.
# Esa función obtiene, para una página de axiomas, una representación
# unificada desde Java para cada OWLAxiom, incluyendo:
#
# - `id`
# - `typeId`
# - `category`
# - `editor`
# - `logic`
# - `manchester`
# - `fields`
#
# Mismo esquema que /owl/structure/annotations/: Java filtra por `query`,
# corta a `limit` (nunca más de `owl_utils.AXIOMS_PAGE`) desde `offset`, y
# devuelve también `total` para el "mostrando N de M". Devolver todos los
# axiomas de una ontología grande de una sola vez no escala mejor acá que en
# anotaciones.
#
# Java también descarta los axiomas que referencian alguna clase obsoleta
# (mismo criterio que el árbol de clases y la jerarquía, que ya no las
# muestran): ver `ProjectOntology.getAxiomEntries` /
# `deprecatedClassIris` / `referencesDeprecatedClass`. El filtro se calcula
# una única vez por pedido (un `HashSet` con las IRIs obsoletas) y no por
# axioma, para no repetir la misma pregunta miles de veces sobre una
# ontología grande.
#
# La edición mantiene dos caminos:
#
# - `editor="structured"`: utiliza el catálogo actual de tipos y fields.
# - `editor="manchester"`: envía directamente el texto Manchester a OWLAPI.
# ---------------------------------------------------------------------------


@require_http_methods(['GET'])
@project_view_required
def list_axioms(request):
    """
    GET /owl/axioms/ — una página de axiomas lógicos de la ontología
    cargada, filtrados por `q` y/o `category` si se mandan.

    Acepta los mismos parámetros que /owl/structure/annotations/ (`q`,
    `limit` acotado a `owl_utils.AXIOMS_PAGE`, `offset`), más `category`
    (class, objectProperty, dataProperty, individual u other; vacía o "all"
    no filtra). Los dos filtros los resuelve Java sobre la ontología
    completa, no sólo sobre la página visible, así que "Mostrando N de M"
    siempre refleja el total real de la combinación búsqueda+categoría. La
    forma de cada entrada la determina `owl_utils.list_axioms()`.

    Con `subject` (y opcionalmente `key`) es la pestaña abierta desde el panel
    de una entidad: los axiomas que la nombran, con el elegido primero.
    """
    project = request._project

    if not owl_utils.ensure_ontology_loaded(project.id):
        return JsonResponse({
            'has_ontology': False,
            'axioms': [],
            'total': 0,
            'offset': 0,
        })

    params = _read_paging_params(request, owl_utils.AXIOMS_PAGE)
    params['category'] = request.GET.get('category', '')
    # La búsqueda compara también contra los nombres que ve quien busca.
    params['rendering'] = _rendering(request)
    subject = request.GET.get('subject', '').strip()
    if subject:
        params['subject'] = subject
        params['key'] = request.GET.get('key', '')

    data, error = _call_gateway(
        owl_utils.list_axioms,
        project.id,
        **params,
    )

    if error is not None:
        return error

    return JsonResponse({
        'has_ontology': True,
        **data,
    })


def _handle_axiom_mutation(request, action):
    """Procesa altas y bajas tanto estructuradas como Manchester.

    El formato estructurado es:

        {
            "type": "SubClassOf",
            "editor": "structured",
            "fields": {
                "child": "...",
                "parent": "..."
            }
        }

    Para Manchester se utiliza:

        {
            "type": "SubClassOf",
            "editor": "manchester",
            "manchester": "Person SubClassOf hasParent some Person"
        }

    `type` mantiene el tipo OWL del axioma incluso cuando el editor es
    Manchester; `editor` identifica solamente cómo debe interpretarse y
    editarse la entrada desde la interfaz.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    error = _apply_axiom_payload(request._project.id, body, action)
    return error or JsonResponse({'ok': True})


def _apply_axiom_payload(project_id, body, action):
    """Aplica el alta o la baja de un axioma descrito como en `/axioms/add/`.

    Es el núcleo de `_handle_axiom_mutation`, aparte para que reemplazar un
    axioma quite el de antes y agregue el nuevo por los mismos caminos.

    Args:
        project_id: proyecto cuya ontología se modifica.
        body: el axioma, con `type`, `editor` y `fields` o `manchester`.
        action: 'add' o 'remove'.

    Returns:
        None si salió bien, o la respuesta de error para devolver.
    """
    if not isinstance(body, dict):
        return JsonResponse({'error': 'El axioma tiene que ser un objeto'}, status=400)

    type_id = (body.get('type') or '').strip()
    editor = (body.get('editor') or 'structured').strip().lower()

    if not type_id:
        return JsonResponse(
            {'error': 'Falta el campo "type"'},
            status=400,
        )

    # Los axiomas complejos utilizan Manchester como interfaz de edición.
    # Java hace el parsing directamente sobre OWLAPI.
    if editor == 'manchester':
        manchester = body.get('manchester')

        # Se acepta también el formato `fields.manchester` o
        # `fields.axiom` para tolerar clientes que agrupen toda la información
        # editable dentro de `fields`.
        if manchester is None:
            fields = body.get('fields')

            if isinstance(fields, dict):
                manchester = (
                    fields.get('manchester')
                    or fields.get('axiom')
                )

        if not isinstance(manchester, str) or not manchester.strip():
            return JsonResponse(
                {
                    'error': (
                        'Falta el campo "manchester" para un '
                        'axioma Manchester'
                    )
                },
                status=400,
            )

        try:
            if action == 'add':
                owl_utils.add_manchester_axiom(
                    project_id,
                    manchester.strip()
                )
            else:
                owl_utils.remove_manchester_axiom(
                    project_id,
                    manchester.strip()
                )
        except owl_utils.GatewayOperationError as e:
            return JsonResponse(
                {'error': e.message},
                status=422,
            )
        except Exception as e:
            return unavailable_response(e)

        return None

    if editor != 'structured':
        return JsonResponse(
            {
                'error': (
                    f'Editor de axiomas desconocido: {editor}'
                )
            },
            status=400,
        )

    # Camino tradicional del editor estructurado.
    fields = body.get('fields')

    if not isinstance(fields, dict):
        return JsonResponse(
            {'error': 'Falta el campo "fields" (objeto)'},
            status=400,
        )

    try:
        owl_utils.apply_axiom(
            project_id,
            type_id,
            fields,
            action=action,
        )
    except (
        owl_utils.UnknownAxiomType,
        owl_utils.InvalidAxiomFields,
    ) as e:
        return JsonResponse(
            {'error': str(e)},
            status=400,
        )
    except owl_utils.GatewayOperationError as e:
        return JsonResponse(
            {'error': e.message},
            status=422,
        )
    except Exception as e:
        return unavailable_response(e)

    return None


@require_http_methods(['POST'])
@ontology_mutation
def add_axiom(request):
    """
    POST /owl/axioms/add/

    Axioma estructurado:

        {
            "type": "SubClassOf",
            "editor": "structured",
            "fields": {
                "child": "...",
                "parent": "..."
            }
        }

    Axioma Manchester:

        {
            "type": "SubClassOf",
            "editor": "manchester",
            "manchester": "Person SubClassOf hasParent some Person"
        }

    Los axiomas estructurados utilizan los tipos y fields que ya conoce el
    editor actual. Los axiomas Manchester se interpretan directamente en
    OWLAPI y no necesitan un esquema específico de campos.
    """
    return _handle_axiom_mutation(
        request,
        action='add',
    )


@require_http_methods(['POST'])
@ontology_mutation
def remove_axiom(request):
    """
    POST /owl/axioms/remove/

    Axioma estructurado:

        {
            "type": "SubClassOf",
            "editor": "structured",
            "fields": {
                "child": "...",
                "parent": "..."
            }
        }

    Axioma Manchester:

        {
            "type": "SubClassOf",
            "editor": "manchester",
            "manchester": "Person SubClassOf hasParent some Person"
        }

    En modo Manchester, OWLAPI interpreta el texto y elimina el axioma
    estructural correspondiente.
    """
    return _handle_axiom_mutation(
        request,
        action='remove',
    )


@require_http_methods(['POST'])
@ontology_mutation
def replace_axiom(request):
    """
    POST /owl/axioms/replace/

    Body JSON: {"old": <axioma>, "new": <axioma>}, cada uno con la forma de
    `/axioms/add/` (estructurado o Manchester).

    Editar un axioma: sale el de antes y entra el nuevo, por los mismos caminos
    que cualquier baja y alta, y el nuevo se queda con las anotaciones del de
    antes, como en Protégé. Es una sola operación: si el nuevo no entra —no
    parsea, le falta un campo—, el de antes vuelve tal cual, anotaciones
    incluidas.

    Responde `{"ok": true, "carried": n, "annotated": m}`: cuántas anotaciones
    tenía el de antes y a cuántos axiomas nuevos se les pasaron. `carried` sin
    `annotated` quiere decir que el axioma nuevo ya estaba en la ontología y no
    hubo a quién pasárselas.
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    old, new = body.get('old'), body.get('new')
    if not isinstance(old, dict) or not isinstance(new, dict):
        return JsonResponse(
            {'error': 'Faltan "old" y "new", cada uno con un axioma'},
            status=400,
        )

    project_id = request._project.id
    try:
        owl_utils.begin_axiom_edit(project_id)
    except owl_utils.GatewayOperationError as e:
        return JsonResponse({'error': e.message}, status=422)
    except Exception as e:
        return unavailable_response(e)

    try:
        for payload, action in ((old, 'remove'), (new, 'add')):
            error = _apply_axiom_payload(project_id, payload, action)
            if error is not None:
                owl_utils.abort_axiom_edit(project_id)
                return error
        result = owl_utils.finish_axiom_edit(project_id)
    except owl_utils.GatewayOperationError as e:
        owl_utils.abort_axiom_edit(project_id)
        return JsonResponse({'error': e.message}, status=422)
    except Exception as e:
        owl_utils.abort_axiom_edit(project_id)
        return unavailable_response(e)

    return JsonResponse({'ok': True, **result})


@require_http_methods(['POST'])
@ontology_mutation
def rename_entity(request):
    """
    POST /owl/entity/rename/

    Body JSON: {
        "old_iri": "http://...",
        "new_iri": "http://..."
    }
    """
    try:
        body = _parse_json_body(request)
    except ValueError as e:
        return JsonResponse({'error': str(e)}, status=400)

    old_iri = body.get('old_iri', '').strip()
    new_iri = body.get('new_iri', '').strip()

    if not old_iri or not new_iri:
        return JsonResponse(
            {'error': 'Faltan campos "old_iri" y/o "new_iri"'},
            status=400,
        )

    # Renombrar sobre una IRI ocupada fusiona las dos entidades. El gateway lo
    # rechaza salvo que venga confirmado, y marca ese rechazo con un código para
    # que la pantalla pueda ofrecer la confirmación en vez de mostrar un error
    # cualquiera.
    allow_merge = bool(body.get('allow_merge'))

    try:
        result = owl_utils.rename_entity(
            request._project.id, old_iri, new_iri, allow_merge)
    except owl_utils.GatewayOperationError as e:
        message, _, code = e.message.partition('|')
        payload = {'error': message.strip()}
        if code:
            payload['code'] = code
        return JsonResponse(payload, status=422)
    except Exception as e:
        return unavailable_response(e)

    return JsonResponse({'ok': True, 'merged': result == 'OK:MERGED'})
