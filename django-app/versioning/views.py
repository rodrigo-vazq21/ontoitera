import json
import logging

from django.core.exceptions import ValidationError
from django.db import DatabaseError
from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST, require_http_methods

from audit import utils as audit_utils
from audit.models import ProjectHistory
from audit.serializers import display_name
from notifications.models import Notification
from projects import utils as projsvc
from projects.models import Project, ProjectMember
from projects.views import (
    _notify_project_event,
    _require_project_permission,
    api_login_required,
)

from . import editing
from . import utils as svc
from .models import ProjectCommit, ProjectVersion


logger = logging.getLogger(__name__)


def _json_body(request):
    """El cuerpo del pedido interpretado como JSON.

    Args:
        request: pedido HTTP.

    Returns:
        El dict del cuerpo, `{}` si vino vacio, o None si no es JSON valido.
    """
    try:
        return json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return None


def _version_payload(version):
    """Una version con la forma que espera el cliente.

    Lleva el estado del cierre —si esta finalizada, si hay una solicitud
    pendiente y de quien— porque con eso la pantalla decide que botones ofrecer.

    Args:
        version: la version a serializar.

    Returns:
        Dict listo para JSON.
    """
    return {
        'id': version.id,
        'project_id': version.project_id,
        'number': version.number,
        'label': version.label,
        'version_description': version.version_description,
        'start_date': version.start_date.isoformat(),
        'finish_date': version.finish_date.isoformat() if version.finish_date else None,
        'finish_request_user_id': version.finish_request_user_id,
        'finish_approver_id': version.finish_approver_id,
        'finish_approver': (
            display_name(version.finish_approver) if version.finish_approver else None
        ),
        'is_finished': version.is_finished,
        'is_pending_approval': version.is_pending_approval,
        'is_editable': version.is_editable,
    }


def _commit_payload(commit):
    """Un commit con la forma que espera el cliente.

    Args:
        commit: el commit a serializar.

    Returns:
        Dict listo para JSON, con la fecha en ISO 8601 y el nombre de quien lo
        hizo ya resuelto.
    """
    return {
        'id': commit.id,
        'project_version_id': commit.project_version_id,
        'commit_hash': commit.commit_hash,
        'sequence': commit.sequence,
        'label': commit.label,
        'ontology_file': commit.ontology_file,
        'ontology_id': commit.ontology_id,
        'commit_description': commit.commit_description,
        'commit_user_id': commit.commit_user_id,
        'commit_user_username': commit.commit_user.get_username(),
        'creation_date': commit.creation_date.isoformat(),
    }


def _read_justification(request, project):
    """La justificación opcional que viene en el cuerpo del pedido.

    Se puede escribir en el mismo diálogo que confirma la acción, en vez de
    tener que ir después a la auditoría. Justificar exige el mismo permiso que
    desde la auditoría (JUSTIFY_CHANGES); sin él, mandarla es un error y no se
    descarta en silencio.

    Args:
        request: pedido con un cuerpo JSON opcional con `justification`.
        project: proyecto sobre el que se actúa.

    Returns:
        `(justificación, None)`, con cadena vacía si no vino ninguna, o
        `(None, respuesta_de_error)`: 400 si el cuerpo es inválido, 403 si
        falta el permiso.
    """
    # Sin cuerpo JSON no hay justificación: la justificación es opcional, y
    # pedir la acción sin cuerpo es válido.
    if request.content_type != 'application/json':
        return '', None
    body = _json_body(request)
    if not isinstance(body, dict):
        return None, JsonResponse({'error': 'Body debe ser un objeto JSON'}, status=400)
    justification = body.get('justification', '')
    if justification is None:
        justification = ''
    if not isinstance(justification, str):
        return None, JsonResponse({'error': "'justification' debe ser texto"}, status=400)
    justification = justification.strip()
    if justification:
        member = projsvc.get_project_member(project, request.user)
        if member is None or not member.has_permission('JUSTIFY_CHANGES'):
            return None, JsonResponse(
                {'error': 'Tu rol en el proyecto no permite justificar cambios'},
                status=403,
            )
    return justification, None


def _require_project_membership(request, project):
    """Exige que quien pide participe del proyecto.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto consultado.

    Returns:
        None si participa, o un JsonResponse 403 si no.
    """
    if projsvc.get_project_member(project, request.user) is None:
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    return None


def _require_versions_approver(request, project):
    """Exige el privilegio de aprobar cierres de version.

    Es aparte de los roles: cerrar una version congela el trabajo de todos, asi
    que no va atado a poder editar.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto consultado.

    Returns:
        None si puede aprobar, o un JsonResponse 403 si no.
    """
    member = projsvc.get_project_member(project, request.user)
    if member is None or not member.versions_approver:
        return JsonResponse(
            {'error': 'Se requiere ser aprobador de versiones en este proyecto'},
            status=403,
        )
    return None


def _positive_int(value, default):
    """Un entero no negativo de la query string, sin poder romper el pedido.

    Los parámetros de paginación llegan como texto y de un cliente cualquiera,
    así que cualquier cosa que no sirva cae al valor por defecto.

    Args:
        value: el texto recibido.
        default: qué devolver si no se puede usar.

    Returns:
        El entero, o el valor por defecto si no era uno válido o era negativo.
    """
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed >= 0 else default


def _get_project_or_404(project_id):
    """El proyecto con ese id.

    Args:
        project_id: PK del proyecto.

    Returns:
        El proyecto, o None si no existe. Quien llama responde 404.
    """
    try:
        return projsvc.get_project(project_id)
    except Project.DoesNotExist:
        return None


def _get_version_or_404(version_id):
    """La version con ese id.

    Args:
        version_id: PK de la version.

    Returns:
        La version, o None si no existe. Quien llama responde 404.
    """
    try:
        return svc.get_version(version_id)
    except ProjectVersion.DoesNotExist:
        return None


def _gateway_error(exc):
    """Traduce un fallo del gateway a la respuesta que ya usa el resto de la app.

    El diff lo calcula el gateway Java, asi que si no esta levantado hay que
    decirlo con esas palabras: un 500 pelado deja al usuario sin saber si el
    problema es suyo, del proyecto o del servidor.
    
    Args:
        exc: la excepcion que levanto el gateway.

    Returns:
        JsonResponse con 422 si el gateway rechazo la operacion, o 503 si no se
        lo pudo alcanzar.
    """
    from editor.utils import GatewayOperationError
    from ontoitera.owl_gateway import unavailable_response

    if isinstance(exc, GatewayOperationError):
        return JsonResponse({'error': exc.message}, status=422)
    return unavailable_response(exc)


def _get_commit_or_404(commit_id):
    """El commit con ese id.

    Args:
        commit_id: PK del commit.

    Returns:
        El commit, o None si no existe. Quien llama responde 404.
    """
    try:
        return svc.get_commit(commit_id)
    except ProjectCommit.DoesNotExist:
        return None


# ProjectVersion

@require_GET
@api_login_required
def list_versions(request, project_id):
    """GET /versioning/projects/<id>/versions/ — las versiones del proyecto.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con `versions`. 404 si el proyecto no existe, 403 si quien pide no
        participa.
    """
    project = _get_project_or_404(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    versions = svc.list_versions(project)
    return JsonResponse({'versions': [_version_payload(v) for v in versions]})


# No hay endpoint para crear versiones: el proyecto arranca en v0 al crearse y
# pasa a la siguiente sola cuando se aprueba el cierre de la actual. Una versión
# creada a mano rompería la correspondencia con los tags del repositorio.


@require_GET
@api_login_required
def get_version(request, version_id):
    """GET /versioning/versions/<id>/ — el detalle de una version.

    Args:
        request: pedido HTTP.
        version_id: PK de la version.

    Returns:
        JSON con la version. 404 si no existe, 403 si quien pide no participa
        del proyecto.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_project_membership(request, version.project)
    if permission_error is not None:
        return permission_error

    return JsonResponse(_version_payload(version))


@require_http_methods(['PATCH'])
@api_login_required
def update_version(request, version_id):
    """PATCH /versioning/versions/<id>/ — cambia la descripcion de la version.

    Solo mientras siga abierta: una version cerrada es historia.

    Args:
        request: pedido con `version_description`.
        version_id: PK de la version.

    Returns:
        JSON con la version actualizada. 404, 403 si quien pide no participa,
        400 si la version ya no admite cambios.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_project_permission(request, version.project, 'MANAGE_VERSIONS')
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    allowed_fields = {'version_description'}
    fields = {k: v for k, v in body.items() if k in allowed_fields}

    try:
        version = svc.update_version(version_id, **fields)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    return JsonResponse(_version_payload(version))


@require_POST
@api_login_required
def request_finish_version(request, version_id):
    """POST /versioning/versions/<id>/finish/ — pide cerrar la version.

    Lo puede pedir cualquiera que participe del proyecto; aprobarlo es otra
    cosa. Son siempre dos pasos, aunque quien pide sea aprobador: la version
    queda con el cierre pendiente hasta que alguien lo apruebe o lo rechace.

    Va bajo el lock del proyecto: entre verificar que nadie edita y marcar la
    version como pendiente hay una ventana en la que alguien podria tomar el
    modo edicion y quedar editando con el cierre ya en curso.

    Args:
        request: pedido HTTP.
        version_id: PK de la version.

    Returns:
        JSON con la version, con el cierre pendiente. 404, 403 si quien pide no
        participa, 400 si la version no admite el cierre, 409 si hay alguien
        editando o quedan cambios sin guardar.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_project_membership(request, version.project)
    if permission_error is not None:
        return permission_error

    # Antes de actuar: un permiso faltante no puede dejar la acción hecha y la
    # justificación perdida.
    justification, error = _read_justification(request, version.project)
    if error is not None:
        return error

    try:
        # Bajo el lock del proyecto: entre verificar que nadie edita y marcar la
        # versión como pendiente hay una ventana en la que alguien podría tomar
        # el modo edición y quedar editando con el cierre ya en curso.
        with projsvc.project_lock(version.project_id):
            version = svc.request_finish_version(version_id, requested_by=request.user)
    except ValidationError as exc:
        payload = {'error': exc.messages}
        # El código deja que el frontend muestre el motivo en su idioma.
        if getattr(exc, 'code', None):
            payload['code'] = exc.code
        return JsonResponse(payload, status=400)

    _record_version_event(
        version,
        ProjectHistory.EventType.VERSION_FINISH_REQUESTED,
        f'Solicitó el cierre de la versión {version.label}.',
        request.user,
        justification=justification,
    )
    if version.is_pending_approval:
        _notify_approvers(version, request.user)
    return JsonResponse(_version_payload(version))


def _notify_approvers(version, requester):
    """Avisa a quienes pueden aprobar que hay un cierre esperándolos.

    Sin el aviso, el pedido quedaba esperando hasta que algún aprobador pasara
    por la auditoría, y mientras tanto nadie puede editar el proyecto. Va a
    todos los aprobadores menos a quien lo pidió. Como el registro del evento,
    no puede romper el pedido: un aviso que no sale se anota y sigue.

    Args:
        version: la versión con el cierre pendiente.
        requester: quien lo pidió.

    Returns:
        None.
    """
    approvers = (
        ProjectMember.objects
        .filter(project_id=version.project_id, versions_approver=True)
        .exclude(user=requester)
        .select_related('user', 'project')
    )
    for member in approvers:
        try:
            _notify_project_event(
                recipient=member.user,
                actor=requester,
                notification_type=Notification.Type.VERSION_FINISH_REQUESTED,
                message=(
                    f'{display_name(requester)} pidió cerrar la versión {version.label} '
                    f'del proyecto "{member.project.name}". Espera tu aprobación.'
                ),
                project=member.project,
                metadata={'version_id': version.id, 'version_label': version.label},
            )
        except Exception:
            logger.warning(
                'No se pudo avisar del cierre de la versión %s a %s',
                version.pk, member.user_id, exc_info=True,
            )


@require_POST
@api_login_required
def approve_version_finish(request, version_id):
    """POST /versioning/versions/<id>/finish/approve/ — cierra la version.

    Congela la version y abre la siguiente. Requiere el privilegio de aprobar
    cierres, que es aparte de los roles.

    Args:
        request: pedido HTTP.
        version_id: PK de la version.

    Returns:
        JSON con la version cerrada. 404, 403 sin el privilegio, 409 si otra
        persona ya resolvio la solicitud.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_versions_approver(request, version.project)
    if permission_error is not None:
        return permission_error

    justification, error = _read_justification(request, version.project)
    if error is not None:
        return error

    try:
        with projsvc.project_lock(version.project_id):
            version = svc.approve_version_finish(version_id, approved_by=request.user)
    # El conflicto va antes: es subclase de ValidationError, y llegar tarde a
    # una solicitud que otro ya resolvió no es un pedido mal formado.
    except svc.FinishRequestConflict as exc:
        return JsonResponse({'error': exc.messages}, status=409)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    _record_version_event(
        version,
        ProjectHistory.EventType.VERSION_FINISH_APPROVED,
        f'Aprobó el cierre de la versión {version.label}.',
        request.user,
        metadata={'requested_by_id': version.finish_request_user_id},
        justification=justification,
    )
    return JsonResponse(_version_payload(version))


@require_POST
@api_login_required
def reject_version_finish(request, version_id):
    """POST /versioning/versions/<id>/finish/reject/ — rechaza el cierre.

    La version vuelve a quedar editable. Requiere el privilegio de aprobar
    cierres.

    Args:
        request: pedido HTTP.
        version_id: PK de la version.

    Returns:
        JSON con la version. 404, 403 sin el privilegio, 409 si otra persona ya
        resolvio la solicitud.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_versions_approver(request, version.project)
    if permission_error is not None:
        return permission_error

    justification, error = _read_justification(request, version.project)
    if error is not None:
        return error

    # Se captura antes: rechazar pone finish_request_user en None, y sin esto
    # no quedaría registro de quién había pedido el cierre.
    requester = version.finish_request_user

    try:
        with projsvc.project_lock(version.project_id):
            version = svc.reject_version_finish(version_id)
    except svc.FinishRequestConflict as exc:
        return JsonResponse({'error': exc.messages}, status=409)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    _record_version_event(
        version,
        ProjectHistory.EventType.VERSION_FINISH_REJECTED,
        f'Rechazó el cierre de la versión {version.label}.',
        request.user,
        metadata={
            'requested_by_id': requester.pk if requester else None,
            'requested_by': display_name(requester) if requester else None,
        },
        justification=justification,
    )
    return JsonResponse(_version_payload(version))


def _record_version_event(version, event_type, message, user, metadata=None,
                          justification=''):
    """Registra un evento del ciclo de versiones, sin poder romper la operación.

    Args:
        version: ProjectVersion afectada.
        event_type: valor de ProjectHistory.EventType.
        message: mensaje del historial.
        user: quien originó el evento.
        metadata: datos estructurados opcionales.
        justification: justificación opcional para la auditoría.

    Returns:
        None.
    """
    try:
        audit_utils.record_version_event(
            version, event_type, message, user=user, metadata=metadata,
            justification=justification,
        )
    except Exception:
        logger.warning(
            'No se pudo auditar el evento %s de la versión %s',
            event_type, version.pk, exc_info=True,
        )


# Tampoco se pueden borrar versiones desde la API: una versión cerrada tiene un
# tag anotado en el repositorio, y borrar la fila dejaría el tag huérfano y un
# hueco en la numeración.


# ProjectCommit

@require_GET
@api_login_required
def list_commits(request, version_id):
    """GET /versioning/versions/<id>/commits/ — los guardados de una version.

    Args:
        request: pedido HTTP.
        version_id: PK de la version.

    Returns:
        JSON con `commits`. 404 si la version no existe, 403 si quien pide no
        participa del proyecto.
    """
    version = _get_version_or_404(version_id)
    if version is None:
        return JsonResponse({'error': 'Versión no encontrada'}, status=404)

    permission_error = _require_project_membership(request, version.project)
    if permission_error is not None:
        return permission_error

    commits = svc.list_commits(version)
    return JsonResponse({'commits': [_commit_payload(c) for c in commits]})


def _require_revert_permission(request, project):
    """Exige el permiso de restaurar, que no es el de editar.

    Son distintos a proposito: el administrador tiene que poder deshacer sin ser
    quien edita, y quien edita no tiene por que poder tirar abajo el trabajo de
    una version entera.
    
    Args:
        request: pedido con `user` autenticado.
        project: proyecto consultado.

    Returns:
        None si puede restaurar, o un JsonResponse 403 si no.
    """
    member = projsvc.get_project_member(project, request.user)
    if member is None or not member.has_permission('REVERT_ONTOLOGY'):
        return JsonResponse(
            {'error': 'Se requiere el permiso de restaurar la ontología'},
            status=403,
        )
    return None


@require_GET
@api_login_required
def preview_revert(request, commit_id):
    """GET /versioning/commits/<id>/revert/preview/ — qué cambiaría al restaurar.

    Se calcula sin tocar el árbol de trabajo, así que abrir la confirmación no
    cambia nada del proyecto.

    Con `?diff=0` devuelve solo qué archivos entran, que es inmediato.

    El detalle está completo y se recorre paginando o buscando: quien aprueba
    una restauración tiene que poder inspeccionar cualquiera de los axiomas que
    se van a mover, no solo los primeros.
    
    Args:
        request: pedido con `scope`, `diff`, `q`, `offset` y `limit` opcionales
            en la query. `q` filtra por el texto que se muestra o por la IRI.
        commit_id: PK del commit al que se quiere volver.

    Returns:
        JSON con `label`, `paths` y `diff`, donde el diff trae la página pedida
        más los totales reales y cuántas filas encontró la búsqueda. 404, 403
        sin permiso, 400 si no hay con qué comparar, 422 o 503 si el gateway
        falla.
    """
    commit = _get_commit_or_404(commit_id)
    if commit is None:
        return JsonResponse({'error': 'Punto no encontrado'}, status=404)

    project = commit.project_version.project
    permission_error = _require_revert_permission(request, project)
    if permission_error is not None:
        return permission_error

    scope = request.GET.get('scope', 'file')
    with_diff = request.GET.get('diff', '1') != '0'
    query = request.GET.get('q', '')
    offset = _positive_int(request.GET.get('offset'), 0)
    limit = _positive_int(request.GET.get('limit'), svc.DIFF_PAGE_SIZE)

    try:
        if with_diff:
            # Calculado una vez y paginado desde la caché: cada página y cada
            # búsqueda lo recalculaban entero.
            paths, diff = svc.cached_revert_diff(project, commit, scope)
        else:
            paths, diff = svc.preview_revert(project, commit, scope, with_diff=False)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)
    except Exception as exc:
        return _gateway_error(exc)

    # El diff se calcula entero y se pagina acá. Los totales que viajan son los
    # reales, así que la pantalla siempre dice cuánto se va a mover aunque
    # muestre un tramo.
    return JsonResponse({
        'label': commit.label,
        'paths': paths,
        'diff': svc.paginate_diff(diff, query=query, offset=offset, limit=limit),
        # Si la ontología de ese guardado se eliminó, restaurarlo la recupera:
        # la pantalla lo dice así, y pide otro nombre si el suyo está ocupado.
        'recovery': svc.recovery_of(project, commit),
        # Restaurar una eliminación vuelve al estado de antes de eliminarla.
        'before_deletion': svc.is_deletion(commit),
    })


@require_POST
@api_login_required
def revert_to_commit(request, commit_id):
    """POST /versioning/commits/<id>/revert/ — restaura ese estado.

    Crea un commit nuevo con el contenido viejo. No se mueve la rama ni se borra
    nada: restaurar la v0.3 produce la v0.8 con el contenido de la v0.3.
    
    Args:
        request: pedido con `scope`, `description` y `filename` opcionales.
            `filename` es el nombre con el que vuelve una ontología eliminada
            cuando el suyo está ocupado.
        commit_id: PK del commit al que se vuelve.

    Returns:
        JSON con `commit` y `diff`. El commit es None si el proyecto ya estaba
        en ese estado. 404, 403 sin permiso, 409 si no se dan las condiciones
        para restaurar, 422 o 503 si el gateway falla.
    """
    commit = _get_commit_or_404(commit_id)
    if commit is None:
        return JsonResponse({'error': 'Punto no encontrado'}, status=404)

    project = commit.project_version.project
    permission_error = _require_revert_permission(request, project)
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    scope = body.get('scope', 'file')
    description = body.get('description', '')
    filename = body.get('filename') or None
    if filename is not None and not isinstance(filename, str):
        return JsonResponse({'error': "'filename' debe ser texto"}, status=400)

    try:
        new_commit, diff = svc.revert_to_commit(
            project, request.user, commit, scope=scope, description=description,
            filename=filename)
    except ValidationError as exc:
        payload = {'error': exc.messages}
        # El código deja que el frontend muestre el motivo en su idioma.
        if getattr(exc, 'code', None):
            payload['code'] = exc.code
        return JsonResponse(payload, status=409)
    except Exception as exc:
        # El diff se calcula antes de escribir, asi que si el gateway falla el
        # proyecto quedo exactamente como estaba.
        return _gateway_error(exc)

    if new_commit is None:
        # git no encontro nada que commitear: ya estaba en ese estado.
        return JsonResponse({'commit': None, 'diff': diff})

    return JsonResponse({
        'commit': _commit_payload(new_commit),
        'diff': diff,
    })


# Los commits no se crean ni se borran desde la API. Los crea el editor al
# guardar una ontología, que es lo único que genera un commit real de git; el
# hash no puede venir del cliente. Y borrarlos no tendría sentido: la fila es el
# registro de un objeto que existe en el repositorio.


# Modo edición de la ontología
#
# Dentro de un proyecto edita un solo usuario a la vez. El modo se toma
# explícitamente, se sostiene con heartbeats mientras el editor esté abierto y
# se suelta al salir. Ver `versioning.editing` para las reglas.


def _project_for_editing(request, project_id):
    """Devuelve (project, None) o (None, respuesta_de_error).

    Exige MANAGE_ONTOLOGY: administrar el proyecto y editar la ontología son
    permisos distintos a propósito.
    
    Args:
        request: pedido con `user` autenticado.
        project_id: PK del proyecto.

    Returns:
        `(project, None)` si puede editar, o `(None, respuesta_error)` con 404
        si el proyecto no existe o 403 si le falta el permiso.
    """
    project = _get_project_or_404(project_id)
    if project is None:
        return None, JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    error = _require_project_permission(request, project, 'MANAGE_ONTOLOGY')
    if error is not None:
        return None, error
    return project, None


@require_GET
@api_login_required
def editing_status(request, project_id):
    """Estado del modo edición.

    Alcanza con ser miembro: quien no puede editar igual necesita saber si
    alguien está editando.
    
    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con quien tiene el modo edicion, desde cuando, y si quien
        pregunta lo puede tomar. 404 si el proyecto no existe, 403 si quien
        pregunta no participa.
    """
    project = _get_project_or_404(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    return JsonResponse(editing.describe(project, request.user))


@require_POST
@api_login_required
def acquire_editing(request, project_id):
    """POST /versioning/projects/<id>/editing/ — toma el modo edicion.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con el estado del modo edicion y si se le quito a alguien cuyo
        lock habia vencido. 404, 403 sin permiso, 409 si lo tiene otra persona
        o si hay un cierre de version esperando aprobacion.
    """
    project, error = _project_for_editing(request, project_id)
    if error is not None:
        return error

    try:
        # nowait: si otro pedido está tomando el modo justo ahora, es mejor
        # responder al toque que dejar la petición colgada esperando.
        with projsvc.project_lock(project_id, nowait=True):
            _, took_over = editing.acquire(project, request.user)
    except editing.EditingUnavailable as exc:
        return JsonResponse({'error': str(exc)}, status=409)
    except DatabaseError:
        return JsonResponse(
            {'error': 'Otro usuario está tomando el modo edición en este momento.'},
            status=409,
        )

    payload = editing.describe(project, request.user)
    # Avisar del takeover importa: se descartaron los cambios sin guardar del
    # usuario anterior y la interfaz debería decirlo.
    payload['took_over'] = took_over
    return JsonResponse(payload)


@require_POST
@api_login_required
def editing_heartbeat(request, project_id):
    """Renueva el modo edición.

    No toma el lock del proyecto: es solo un UPDATE sobre la fila del lock, y
    con un heartbeat por minuto y por editor no vale la pena el costo.
    
    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con el estado del modo edicion. 404, 403 sin permiso, 409 si el
        lock vencio o lo tiene otra persona.
    """
    project, error = _project_for_editing(request, project_id)
    if error is not None:
        return error

    try:
        editing.heartbeat(project, request.user)
    except editing.EditingUnavailable as exc:
        return JsonResponse({'error': str(exc)}, status=409)

    return JsonResponse(editing.describe(project, request.user))


@require_POST
@api_login_required
def announce_editing_leaving(request, project_id):
    """Avisa que la página de quien edita se está yendo.

    Ver `editing.announce_leaving`. La llama la pantalla al cerrarse o recargarse.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con `announced`: si se acortó el plazo de un lock. 404, 403 sin
        permiso.
    """
    project, error = _project_for_editing(request, project_id)
    if error is not None:
        return error

    return JsonResponse({'announced': editing.announce_leaving(project, request.user)})


@require_POST
@api_login_required
def release_editing(request, project_id):
    """Suelta el modo edición, descartando lo que no se haya guardado.

    El frontend tiene que avisar antes de llamar acá: los cambios sin guardar
    se pierden.
    
    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con el estado del modo edicion y el hash de rescate si habia
        trabajo que descartar. 404, 403 sin permiso, 409 si lo tiene otra
        persona.
    """
    project, error = _project_for_editing(request, project_id)
    if error is not None:
        return error

    try:
        with projsvc.project_lock(project_id):
            released = editing.release(project, request.user)
    except editing.EditingUnavailable as exc:
        return JsonResponse({'error': str(exc)}, status=409)

    payload = editing.describe(project, request.user)
    payload['released'] = released
    return JsonResponse(payload)