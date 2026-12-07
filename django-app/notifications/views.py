import json
from functools import wraps

from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from .models import Notification
from .utils import (
    delete_notification,
    get_preferences,
    list_notifications,
    mark_all_as_read,
    mark_as_read,
    set_preference,
    unread_count,
)


def _json_body(request):
    """El cuerpo del pedido interpretado como JSON.

    Args:
        request: pedido HTTP.

    Returns:
        El dict del cuerpo, `{}` si vino vacío, o None si no es JSON válido.
    """
    try:
        return json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return None


def _unauthenticated_response():
    """La respuesta para quien no tiene sesión.

    Returns:
        JsonResponse con 401.
    """
    return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)


def api_login_required(view_func):
    """Exige sesión, respondiendo 401 en JSON en vez de redirigir.

    El `@login_required` de Django manda a una pantalla de login, que acá no
    existe: el cliente espera JSON y sabe qué hacer con un 401.

    Args:
        view_func: la vista a proteger.

    Returns:
        La vista envuelta.
    """
    @wraps(view_func)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return _unauthenticated_response()
        return view_func(request, *args, **kwargs)
    return wrapper


def _parse_int(value, default, *, min_value=0, max_value=None):
    """Un entero de la query string, acotado y sin poder romper el pedido.

    Los parámetros de paginación llegan como texto y de un cliente cualquiera,
    así que cualquier cosa que no sirva cae al valor por defecto en vez de
    provocar un error.

    Args:
        value: el texto recibido.
        default: qué devolver si no se puede usar.
        min_value: por debajo de esto se usa el default.
        max_value: por encima de esto se recorta, para que nadie pida una
            página de un millón de filas.

    Returns:
        El entero ya acotado.
    """
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    if parsed < min_value:
        return default
    if max_value is not None and parsed > max_value:
        return max_value
    return parsed


def _notification_payload(notification):
    """Una notificación con la forma que espera el cliente.

    Las fechas van en ISO 8601 porque es lo que el navegador sabe interpretar
    solo, y del actor va únicamente el nombre de usuario.

    Args:
        notification: la notificación a serializar.

    Returns:
        Dict listo para JSON.
    """
    return {
        'id': notification.id,
        'notification_type': notification.notification_type,
        'message': notification.message,
        'entity_type': notification.entity_type,
        'entity_id': notification.entity_id,
        'metadata': notification.metadata,
        'alert': notification.alert,
        'is_read': notification.is_read,
        'read_at': notification.read_at.isoformat() if notification.read_at else None,
        'created_at': notification.created_at.isoformat(),
        'actor': notification.actor.get_username() if notification.actor_id else None,
    }


@require_GET
@api_login_required
def notifications_list(request):
    """GET /notifications/ — las notificaciones del usuario conectado.

    Devuelve además el total sin leer, para que la pantalla pueda actualizar el
    contador sin pedirlo aparte.

    Args:
        request: pedido con `limit`, `offset` y `unread_only` opcionales.

    Returns:
        JSON con `results` y `unread_count`. 401 sin sesión.
    """
    limit = _parse_int(request.GET.get('limit'), 50, min_value=1, max_value=100)
    offset = _parse_int(request.GET.get('offset'), 0, min_value=0)
    unread_only = request.GET.get('unread_only') == 'true'

    items = list_notifications(request.user, unread_only=unread_only, limit=limit, offset=offset)
    return JsonResponse({
        'results': [_notification_payload(n) for n in items],
        'unread_count': unread_count(request.user),
    })


@require_POST
@api_login_required
def notifications_mark_read(request, notification_id):
    """POST /notifications/<id>/read/ — marca una notificación como leída.

    Args:
        request: pedido HTTP.
        notification_id: PK de la notificación.

    Returns:
        JSON con `ok`. 404 si no existe, no es del usuario, o ya estaba leída.
    """
    updated = mark_as_read(notification_id, request.user)
    if not updated:
        return JsonResponse({'error': 'Notificacion no encontrada'}, status=404)
    return JsonResponse({'ok': True})


@require_POST
@api_login_required
def notifications_mark_all_read(request):
    """POST /notifications/read-all/ — marca todas como leídas.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `ok` y `updated`, la cantidad que cambió de estado.
    """
    updated = mark_all_as_read(request.user)
    return JsonResponse({'ok': True, 'updated': updated})


@require_http_methods(['DELETE'])
@api_login_required
def notifications_delete(request, notification_id):
    """DELETE /notifications/<id>/ — borra una notificación.

    Args:
        request: pedido HTTP.
        notification_id: PK de la notificación.

    Returns:
        JSON con `ok`. 404 si no existe o no es del usuario, que es la misma
        respuesta a propósito: no se confirma la existencia de una ajena.
    """
    deleted = delete_notification(notification_id, request.user)
    if not deleted:
        return JsonResponse({'error': 'Notificacion no encontrada'}, status=404)
    return JsonResponse({'ok': True})


@require_http_methods(['GET', 'POST'])
@api_login_required
def notification_preferences_view(request):
    """GET/POST /notifications/preferences/ — qué tipos generan alerta visible.

    El GET devuelve todos los tipos conocidos; el POST cambia uno.

    Args:
        request: en POST, cuerpo con `notification_type` y `alerts_enabled`.

    Returns:
        En GET, JSON con `preferences`. En POST, el tipo y su nuevo estado.
        400 si el tipo no existe o si `alerts_enabled` no es booleano.
    """
    if request.method == 'GET':
        return JsonResponse({'preferences': get_preferences(request.user)})

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    notification_type = body.get('notification_type', '')
    alerts_enabled = body.get('alerts_enabled')

    if notification_type not in Notification.Type.values:
        return JsonResponse({'error': 'notification_type invalido'}, status=400)
    if not isinstance(alerts_enabled, bool):
        return JsonResponse({'error': 'alerts_enabled debe ser booleano'}, status=400)

    pref = set_preference(request.user, notification_type, alerts_enabled)
    return JsonResponse({
        'notification_type': pref.notification_type,
        'alerts_enabled': pref.alerts_enabled,
    })
