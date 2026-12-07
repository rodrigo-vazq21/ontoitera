import functools
import json
import logging
import secrets
import time
import warnings
from datetime import timedelta
from io import BytesIO

from django.conf import settings
from django.contrib.auth import (
    authenticate,
    get_user_model,
    login,
    logout,
    update_session_auth_hash,
)
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from django.views.decorators.http import require_GET, require_http_methods, require_POST
from PIL import Image, ImageOps, UnidentifiedImageError

from notifications.models import Notification
from notifications.utils import notify

from audit.utils import log_create, log_login, log_login_failed, log_logout, log_update
from .email_content import email_change_email, password_reset_email, verification_email
from .email_sender import get_email_sender, run_in_background
from .models import EmailChange, EmailVerification, PasswordReset, UserPreference
from .profile_images import profile_image_url
from .retirement import is_reserved_username
from .sessions import close_user_sessions
from .unique_email import EMAIL_TAKEN_ERROR, is_email_conflict, is_email_taken


User = get_user_model()

EMAIL_CODE_TTL = timedelta(minutes=10)
EMAIL_CODE_RESEND_DELAY = timedelta(seconds=60)
EMAIL_CODE_MAX_ATTEMPTS = 5
PASSWORD_RESET_CODE_TTL = timedelta(minutes=20)
PASSWORD_RESET_SEND_WINDOW = timedelta(hours=24)
PASSWORD_RESET_MAX_SENDS = 5
PASSWORD_RESET_REJECTION = 'Codigo incorrecto o vencido.'
EMAIL_CHANGE_SEND_WINDOW = timedelta(hours=24)
EMAIL_CHANGE_MAX_SENDS = 5

logger = logging.getLogger(__name__)


def _minutes(duration):
    """Una duración en minutos enteros, para decirla en un correo."""
    return int(duration.total_seconds() // 60)


def _new_code():
    """Un código de seis dígitos."""
    return f'{secrets.randbelow(1_000_000):06d}'


def _resend_wait(available_at, now):
    """La respuesta para quien pide otro código antes de tiempo.

    Args:
        available_at: desde cuándo se puede.
        now: la hora actual.

    Returns:
        El 429, o None si ya se puede.
    """
    if available_at <= now:
        return None
    wait = max(1, int((available_at - now).total_seconds()) + 1)
    return JsonResponse(
        {'error': f'Espera {wait} segundos antes de reenviar el codigo'},
        status=429,
    )


def _too_many_requests():
    """La respuesta para una IP que superó el límite de pedidos."""
    return JsonResponse(
        {'error': 'Demasiadas solicitudes. Intenta nuevamente mas tarde.'},
        status=429,
    )


def _email_code_hash(user, code):
    """Hash ligado a la cuenta y al email, sin persistir el código en claro."""
    value = f'{user.pk}:{user.email.lower()}:{code}'
    return salted_hmac('ontoitera-email-verification', value, algorithm='sha256').hexdigest()


def _new_email_verification(user):
    """Guarda un código nuevo de seis dígitos para la cuenta, sin enviarlo.

    Aparte del envío, que va fuera de la transacción: con ella abierta, un
    servidor de correo lento retendría las filas todo ese tiempo.

    Args:
        user: la cuenta sin verificar.

    Returns:
        El código. En la base queda solo su hash.
    """
    now = timezone.now()
    code = _new_code()
    EmailVerification.objects.update_or_create(
        user=user,
        defaults={
            'code_hash': _email_code_hash(user, code),
            'expires_at': now + EMAIL_CODE_TTL,
            'resend_available_at': now + EMAIL_CODE_RESEND_DELAY,
            'failed_attempts': 0,
        },
    )
    return code


def _send_email_verification(user, code):
    """Envía el código para activar la cuenta. Espera a que salga.

    Args:
        user: la cuenta sin verificar.
        code: el código.

    Raises:
        Exception: lo que levante el transporte si no pudo mandarlo.
    """
    content = verification_email(
        code, _minutes(EMAIL_CODE_TTL), UserPreference.language_for(user),
    )
    get_email_sender().send(user.email, *content)


def _send_password_reset(email, code, language):
    """Envía el código de recuperación. Va en un hilo aparte.

    Args:
        email: a quién.
        code: el código.
        language: el idioma de la cuenta.
    """
    try:
        content = password_reset_email(code, _minutes(PASSWORD_RESET_CODE_TTL), language)
        get_email_sender().send(email, *content)
    except Exception:
        # La respuesta es indistinguible de la de un email que no existe. El
        # detalle queda solo en el log operativo.
        logger.exception('No se pudo enviar el correo de recuperación')


def _password_reset_code_hash(user, code):
    """Hash del código de recuperación, ligado a la cuenta y a su email."""
    value = f'{user.pk}:{user.email.lower()}:{code}'
    return salted_hmac('ontoitera-password-reset-code', value, algorithm='sha256').hexdigest()


def _email_change_code_hash(user, email, code):
    """Hash del código de un cambio de email, ligado a la cuenta y al email nuevo."""
    value = f'{user.pk}:{email.lower()}:{code}'
    return salted_hmac('ontoitera-email-change', value, algorithm='sha256').hexdigest()


def _client_ip(request):
    """IP real cuando el pedido llega desde el nginx local; si no, REMOTE_ADDR."""
    remote = request.META.get('REMOTE_ADDR', '')
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    if forwarded and remote in {'127.0.0.1', '::1'}:
        return forwarded.split(',', 1)[0].strip()
    return remote or 'unknown'


def _rate_limit_exceeded(request, scope, limit, window_seconds):
    """Rate limit simple por IP usando el cache ya configurado por Django."""
    ip_hash = salted_hmac(
        'ontoitera-rate-limit', _client_ip(request), algorithm='sha256'
    ).hexdigest()
    key = f'rate-limit:{scope}:{ip_hash}'
    if cache.add(key, 1, timeout=window_seconds):
        return False
    try:
        return cache.incr(key) > limit
    except ValueError:
        cache.set(key, 1, timeout=window_seconds)
        return False


def _split_full_name(full_name):
    """Parte un nombre completo en las dos mitades que guarda Django.

    Django tiene `first_name` y `last_name` separados y la aplicación muestra un
    solo campo, así que la primera palabra va al nombre y todo el resto al
    apellido.

    Args:
        full_name: el nombre tal como lo escribió la persona.

    Returns:
        La tupla `(first_name, last_name)`. El apellido es cadena vacía cuando
        el nombre es una sola palabra.
    """
    full_name = full_name.strip()
    if ' ' in full_name:
        return full_name.split(' ', 1)
    return full_name, ''


def _length_error(value, field_name, label):
    """El mensaje de error si un texto no entra en su columna del usuario.

    PostgreSQL rechaza el texto que excede el `max_length` del campo y ese
    rechazo llega como un 500, así que el largo se controla antes de guardar.

    Args:
        value: el texto ya recortado.
        field_name: el campo del modelo de usuario donde se guarda.
        label: cómo se llama el dato en el formulario, para el mensaje.

    Returns:
        El mensaje para responder 400, o None si el texto entra.
    """
    max_length = User._meta.get_field(field_name).max_length
    if len(value) > max_length:
        return f'{label} puede tener hasta {max_length} caracteres'
    return None


def _full_name_error(full_name):
    """El mensaje de error si el nombre completo no entra en la base.

    Se mide entero contra una sola columna: `_split_full_name` puede dejarlo
    casi todo en el nombre, si es una sola palabra, o en el apellido, así que
    tiene que entrar en cualquiera de los dos.

    Args:
        full_name: el nombre ya recortado.

    Returns:
        El mensaje para responder 400, o None si el nombre entra.
    """
    return _length_error(full_name, 'first_name', 'El nombre completo')


def _current_password_error(user, body):
    """El mensaje de error si el pedido no trae la contraseña actual.

    Se pide para cambiar el email: con él se recupera la contraseña, así que sin
    esto quien encontrara una sesión abierta podría quedarse con la cuenta.

    Args:
        user: la cuenta.
        body: el cuerpo del pedido, con `current_password`.

    Returns:
        El mensaje para responder 400, o None si es la correcta.
    """
    password = body.get('current_password', '')
    if not isinstance(password, str) or not password:
        return 'La contrasena actual es obligatoria'
    if not user.check_password(password):
        return 'La contrasena actual es incorrecta'
    return None


def _json_body(request):
    """El cuerpo del pedido interpretado como JSON.

    Args:
        request: pedido HTTP.

    Returns:
        El dict del cuerpo, `{}` si vino vacío, o None si el texto no es JSON
        válido. Quien llama distingue el None para responder 400.
    """
    try:
        return json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return None


def _user_payload(user):
    """Los datos del usuario que la aplicación devuelve al cliente.

    Incluye los permisos porque el frontend decide con ellos qué mostrar; nunca
    incluye la contraseña ni datos de sesión.

    Args:
        user: usuario autenticado.

    Returns:
        Dict con id, username, email, nombre completo, banderas de staff y la
        lista ordenada de permisos.
    """
    preference = UserPreference.objects.filter(user=user).first()
    language = preference.language if preference else UserPreference.SPANISH
    text_size = preference.text_size if preference else UserPreference.MEDIUM
    theme = preference.theme if preference else UserPreference.SYSTEM
    email_notifications_enabled = (
        preference.email_notifications_enabled if preference else False
    )
    return {
        'id': user.id,
        'username': user.get_username(),
        'email': user.email,
        # El email nuevo que falta confirmar. Hasta entonces vale el anterior.
        'pending_email': EmailChange.pending_for(user),
        'full_name': user.get_full_name(),
        'is_staff': user.is_staff,
        'is_superuser': user.is_superuser,
        'permissions': sorted(user.get_all_permissions()),
        'language': language,
        'text_size': text_size,
        'theme': theme,
        'email_notifications_enabled': email_notifications_enabled,
        # La URL relativa conserva la cookie de sesión al pasar por el proxy de
        # desarrollo y el hash invalida la caché cuando la foto cambia.
        'profile_image_url': profile_image_url(user, preference),
    }


@require_GET
def csrf(request):
    """GET /accounts/csrf/ — entrega el token CSRF de la sesión.

    El frontend lo pide antes de la primera escritura, porque Django exige el
    token en todo POST, PATCH o DELETE.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `csrfToken`.
    """
    return JsonResponse({'csrfToken': get_token(request)})


@require_GET
def session(request):
    """GET /accounts/session/ — quién está conectado en esta sesión.

    Es lo primero que consulta el frontend al abrir, para saber si mostrar la
    aplicación o el formulario de acceso.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `authenticated` y, si lo está, los datos del usuario.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'authenticated': False, 'user': None})

    return JsonResponse({'authenticated': True, 'user': _user_payload(request.user)})


@require_POST
def register(request):
    """POST /accounts/register/ — crea una cuenta pendiente y envía su código.

    Si el usuario o el email son de una cuenta que nunca se verificó y cuyo
    código ya venció, la reemplaza.

    Args:
        request: pedido con `username`, `password`, `password_confirm`, `email`
            y, opcionalmente, `full_name` y `language`, el idioma en que se está
            viendo la pantalla. Queda como preferencia de la cuenta, y en él
            sale el correo con el código.

    Returns:
        202 indicando que falta verificar el email. 400 si faltan datos, alguno no
        entra en la base, el email no tiene formato válido, las contraseñas no
        coinciden o la nueva no pasa las reglas del sistema; 409 si el nombre
        de usuario o el email ya existen.
    """
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    username = body.get('username', '').strip()
    password = body.get('password', '')
    password_confirm = body.get('password_confirm', '')
    email = body.get('email', '').strip()
    full_name = body.get('full_name', '').strip()

    if not username or not password or not password_confirm or not email:
        return JsonResponse(
            {'error': 'Usuario, email, contrasena y repeticion son obligatorios'},
            status=400,
        )

    if is_reserved_username(username):
        # Es el que pone la baja de una cuenta (ver `accounts.retirement`).
        return JsonResponse({'error': 'Ese nombre de usuario no esta disponible'}, status=409)

    error = (
        _length_error(username, 'username', 'El usuario')
        or _length_error(email, 'email', 'El email')
        or _full_name_error(full_name)
    )
    if error:
        return JsonResponse({'error': error}, status=400)

    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({'error': 'El email no es valido'}, status=400)

    if password != password_confirm:
        return JsonResponse({'error': 'Las contrasenas no coinciden'}, status=400)

    first_name, last_name = _split_full_name(full_name)

    # El usuario todavía no existe, pero el validador de similitud necesita sus
    # datos: sin ellos no tiene con qué comparar y acepta "carla2026" para la
    # cuenta "carla".
    candidate = User(username=username, email=email, first_name=first_name, last_name=last_name)
    try:
        validate_password(password, user=candidate)
    except ValidationError as exc:
        return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

    try:
        with transaction.atomic():
            # Si igual están ocupados, lo dice la base al crear la cuenta y esto
            # se deshace: no se borra una cuenta para después no reemplazarla.
            EmailVerification.discard_expired_accounts(username=username, email=email)
            user = User.objects.create_user(
                username=username,
                password=password,
                email=email,
                first_name=first_name,
                last_name=last_name,
                is_active=False,
            )
            if body.get('language') == UserPreference.ENGLISH:
                # El español no hace falta guardarlo: es lo que vale sin elegir.
                UserPreference.objects.create(user=user, language=UserPreference.ENGLISH)
            code = _new_email_verification(user)
    except IntegrityError as exc:
        if is_email_conflict(exc):
            return JsonResponse({'error': EMAIL_TAKEN_ERROR}, status=409)
        return JsonResponse({'error': 'Ese usuario ya existe'}, status=409)

    try:
        _send_email_verification(user, code)
    except Exception:
        logger.exception('No se pudo enviar el código de verificación')
        # Sin el código la cuenta no sirve: se deshace el registro, que ya está
        # confirmado. Si el correo salió igual y alcanzó a verificarla, se queda.
        User.objects.filter(pk=user.pk, is_active=False).delete()
        return JsonResponse(
            {'error': 'No se pudo enviar el codigo de verificacion. Intenta nuevamente.'},
            status=503,
        )

    return JsonResponse(
        {'verification_required': True, 'username': user.get_username()},
        status=202,
    )


@require_POST
def verify_email(request):
    """Activa una cuenta cuando el código recibido por email es válido."""
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    username = body.get('username', '').strip()
    code = body.get('code', '').strip()
    if not username or not code:
        return JsonResponse({'error': 'Usuario y codigo son obligatorios'}, status=400)

    with transaction.atomic():
        # Con la cuenta bloqueada, un registro nuevo con los mismos datos no la
        # borra mientras se la verifica.
        user = User.objects.select_for_update().filter(username=username, is_active=False).first()
        verification = EmailVerification.objects.filter(user=user).first() if user else None
        if verification is None:
            return JsonResponse(
                {'error': 'No hay una verificacion pendiente para esa cuenta'}, status=404,
            )
        if verification.expires_at <= timezone.now():
            return JsonResponse({'error': 'El codigo vencio. Solicita uno nuevo'}, status=400)
        if verification.failed_attempts >= EMAIL_CODE_MAX_ATTEMPTS:
            return JsonResponse(
                {'error': 'Demasiados intentos. Solicita un codigo nuevo'}, status=429,
            )
        if not constant_time_compare(verification.code_hash, _email_code_hash(user, code)):
            verification.failed_attempts += 1
            verification.save(update_fields=['failed_attempts'])
            return JsonResponse({'error': 'El codigo de verificacion es incorrecto'}, status=400)

        user.is_active = True
        user.save(update_fields=['is_active'])
        verification.delete()
        log_create(
            description=f'Se registró la cuenta de usuario "{user.get_username()}".',
            user=user,
            metadata={'user_id': user.pk, 'email': user.email, 'ip': request.META.get('REMOTE_ADDR')},
        )
        notify(
            recipient=user,
            notification_type=Notification.Type.SYSTEM,
            message='Bienvenido al sistema OntoItera!',
        )

    login(request, user)
    log_login(user, metadata={'via': 'email_verification'})
    return JsonResponse({'authenticated': True, 'user': _user_payload(user)})


@require_POST
def resend_email_verification(request):
    """Reenvía el código, como máximo una vez por minuto por cuenta."""
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    username = body.get('username', '').strip()
    with transaction.atomic():
        user = User.objects.select_for_update().filter(username=username, is_active=False).first()
        verification = EmailVerification.objects.filter(user=user).first() if user else None
        if verification is None:
            return JsonResponse(
                {'error': 'No hay una verificacion pendiente para esa cuenta'}, status=404,
            )
        too_soon = _resend_wait(verification.resend_available_at, timezone.now())
        if too_soon is not None:
            return too_soon
        previous = {
            field: getattr(verification, field)
            for field in ('code_hash', 'expires_at', 'resend_available_at', 'failed_attempts')
        }
        code = _new_email_verification(user)
    try:
        _send_email_verification(user, code)
    except Exception:
        logger.exception('No se pudo reenviar el código de verificación')
        # Vuelve a valer el código anterior, y se puede reintentar ya. Solo si
        # sigue siendo este: otro pedido pudo haber generado uno más nuevo.
        EmailVerification.objects.filter(
            user=user, code_hash=_email_code_hash(user, code),
        ).update(**previous)
        return JsonResponse({'error': 'No se pudo reenviar el codigo'}, status=503)
    return JsonResponse({'ok': True})


@require_POST
def forgot_password(request):
    """Genera y envía un código sin revelar si el email está registrado."""
    started_at = time.monotonic()
    generic = {
        'ok': True,
        'message': 'Si el correo existe, te mandamos un codigo.',
    }
    try:
        if _rate_limit_exceeded(request, 'forgot-password', 10, 15 * 60):
            return _too_many_requests()

        body = _json_body(request)
        raw_email = body.get('email', '') if isinstance(body, dict) else ''
        email = raw_email.strip().lower() if isinstance(raw_email, str) else ''
        try:
            validate_email(email)
        except ValidationError:
            return JsonResponse(generic)

        user = User.objects.filter(
            email__iexact=email,
            is_active=True,
            is_superuser=False,
        ).first()
        if user is None:
            return JsonResponse(generic)

        code = None
        now = timezone.now()
        with transaction.atomic():
            locked_user = User.objects.select_for_update().get(pk=user.pk)
            reset = PasswordReset.objects.select_for_update().filter(user=locked_user).first()
            if reset is not None and reset.sent_window_started_at <= now - PASSWORD_RESET_SEND_WINDOW:
                reset.sent_count = 0
                reset.sent_window_started_at = now
            if reset is not None and (
                reset.sent_count >= PASSWORD_RESET_MAX_SENDS
                or reset.resend_available_at > now
            ):
                return JsonResponse(generic)

            code = _new_code()
            if reset is None:
                reset = PasswordReset(
                    user=locked_user,
                    sent_count=1,
                    sent_window_started_at=now,
                )
            else:
                reset.sent_count += 1
            reset.code_hash = _password_reset_code_hash(locked_user, code)
            reset.expires_at = now + PASSWORD_RESET_CODE_TTL
            reset.resend_available_at = now + EMAIL_CODE_RESEND_DELAY
            reset.failed_attempts = 0
            # La transacción termina antes del SMTP: el código siempre queda
            # persistido antes de que pueda salir de la aplicación.
            reset.save()

        # En un hilo aparte: si el pedido esperara al servidor de correo, tardar
        # más que el piso de abajo delataría que la cuenta existe.
        run_in_background(
            _send_password_reset, user.email, code, UserPreference.language_for(user),
        )
        return JsonResponse(generic)
    finally:
        remaining = settings.PASSWORD_RESET_MIN_RESPONSE_SECONDS - (time.monotonic() - started_at)
        if remaining > 0:
            time.sleep(remaining)


@require_POST
def reset_password(request):
    """Valida el código y cambia la contraseña en una única operación."""
    if _rate_limit_exceeded(request, 'reset-password', 30, 15 * 60):
        return _too_many_requests()

    body = _json_body(request)
    if not isinstance(body, dict):
        return JsonResponse({'error': PASSWORD_RESET_REJECTION}, status=400)
    raw_email = body.get('email', '')
    email = raw_email.strip().lower() if isinstance(raw_email, str) else ''
    code = str(body.get('code', '')).strip()
    raw_password = body.get('newPassword', '')
    new_password = raw_password if isinstance(raw_password, str) else ''

    user = User.objects.filter(
        email__iexact=email,
        is_active=True,
        is_superuser=False,
    ).first()
    if user is None:
        dummy = salted_hmac(
            'ontoitera-password-reset-code', f'0:{email}:{code}', algorithm='sha256'
        ).hexdigest()
        constant_time_compare(dummy, '0' * len(dummy))
        return JsonResponse({'error': PASSWORD_RESET_REJECTION}, status=400)

    with transaction.atomic():
        locked_user = User.objects.select_for_update().get(pk=user.pk)
        reset = PasswordReset.objects.select_for_update().filter(user=locked_user).first()
        now = timezone.now()
        valid = (
            reset is not None
            and reset.expires_at > now
            and reset.failed_attempts < EMAIL_CODE_MAX_ATTEMPTS
            and constant_time_compare(
                reset.code_hash,
                _password_reset_code_hash(locked_user, code),
            )
        )
        if not valid:
            if (
                reset is not None
                and reset.expires_at > now
                and reset.failed_attempts < EMAIL_CODE_MAX_ATTEMPTS
            ):
                reset.failed_attempts += 1
                reset.save(update_fields=['failed_attempts'])
            return JsonResponse({'error': PASSWORD_RESET_REJECTION}, status=400)

        if not new_password:
            return JsonResponse({'error': 'La contrasena nueva es obligatoria'}, status=400)
        try:
            validate_password(new_password, user=locked_user)
        except ValidationError as exc:
            return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

        locked_user.set_password(new_password)
        locked_user.save(update_fields=['password'])
        # El código desaparece, pero se conserva la ventana de envíos para que
        # un cambio exitoso no permita pedir otros cinco correos el mismo día.
        reset.code_hash = ''
        reset.expires_at = now
        reset.failed_attempts = 0
        reset.save(update_fields=['code_hash', 'expires_at', 'failed_attempts'])
        close_user_sessions(locked_user)
        log_update(
            description=f'El usuario "{locked_user.get_username()}" restableció su contraseña.',
            user=locked_user,
            metadata={'via': 'email', 'ip': _client_ip(request)},
        )
    return JsonResponse({'ok': True})


@require_POST
def login_view(request):
    """POST /accounts/login/ — abre sesión con usuario y contraseña.

    Tanto el acceso exitoso como el fallido quedan en el registro forense. El
    fallido guarda el nombre que se intentó, que es lo que permite detectar a
    alguien probando contraseñas.

    Args:
        request: pedido con `username` y `password`.

    Returns:
        JSON con el usuario, o 401 si las credenciales no son válidas. El
        mensaje no distingue usuario inexistente de contraseña incorrecta. 403
        si la cuenta es de superusuario, que entra solo al panel de
        administración; si todavía no verificó su email (con `code` en
        `email_not_verified`, para que la pantalla pida el código), o si está
        desactivada.
    """
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    username = body.get('username', '').strip()
    password = body.get('password', '')
    user = authenticate(request, username=username, password=password)

    if user is None:
        inactive = User.objects.filter(username=username, is_active=False).first()
        if inactive is not None and inactive.check_password(password):
            # Sin código pendiente no es que falte verificarla: la desactivaron.
            if not EmailVerification.objects.filter(user=inactive).exists():
                return JsonResponse(
                    {
                        'error': (
                            'La cuenta esta desactivada. '
                            'Contacte a un administrador del sistema'
                        ),
                        'code': 'account_disabled',
                    },
                    status=403,
                )
            return JsonResponse(
                {
                    'error': (
                        'La cuenta todavia no fue verificada. '
                        'Ingresa el codigo enviado por email'
                    ),
                    'code': 'email_not_verified',
                },
                status=403,
            )
        # Registra el intento de inicio de sesión fallido
        log_login_failed(
            username=username,
            metadata={'ip': request.META.get('REMOTE_ADDR')},
        )
        return JsonResponse({'error': 'Usuario o contrasena incorrectos'}, status=401)

    # La contraseña es correcta, pero la cuenta administra el sistema y no usa
    # la aplicación. Se responde antes de `login` para no tocar la sesión, que
    # puede ser la del panel abierto en otra pestaña.
    if user.is_superuser:
        log_login_failed(
            username=username,
            metadata={'ip': request.META.get('REMOTE_ADDR'), 'reason': 'superuser'},
        )
        return JsonResponse(
            {'error': 'Las cuentas de superusuario entran solo al panel de administracion (/admin/)'},
            status=403,
        )

    login(request, user)

    # Registra el inicio de sesión exitoso
    log_login(user)

    return JsonResponse({'authenticated': True, 'user': _user_payload(user)})


@require_POST
def logout_view(request):
    """POST /accounts/logout/ — cierra la sesión en curso.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `authenticated` en false. Responde igual aunque no hubiera
        sesión abierta: el resultado buscado —quedar sin sesión— ya se cumple.
    """
    # El usuario se captura antes de cerrar, porque después `request.user` pasa
    # a ser anónimo y no habría a quién atribuirle la salida.
    user = request.user if request.user.is_authenticated else None

    if user is not None:
        log_logout(user)

    logout(request)
    return JsonResponse({'authenticated': False, 'user': None})


@require_http_methods(['PATCH'])
def update_profile(request):
    """PATCH /accounts/profile/ — actualiza el perfil del usuario conectado.

    El nombre de usuario es la credencial de acceso y no se cambia desde acá. El
    email tampoco: un email nuevo se confirma antes con un código (ver
    `email_change`). Por esta vía solo se le pueden cambiar las mayúsculas. Es
    obligatorio, como al registrarse: no se puede vaciar. Una cuenta que no
    tenga, creada desde el panel, puede seguir sin él.

    Los campos son opcionales e independientes: se modifica únicamente lo que
    venga en el cuerpo, así que mandar solo `email` deja el nombre como estaba.

    Args:
        request: pedido con `full_name`, `email` y las preferencias.

    Returns:
        JSON con el usuario actualizado. 401 sin sesión, 400 si el nombre no
        entra en la base, si el email viene vacío o es otro (con `code` en
        `email_change_required`) o si una preferencia no es válida.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    user = request.user
    changed_fields = []

    if 'full_name' in body:
        full_name = body.get('full_name', '').strip()
        error = _full_name_error(full_name)
        if error:
            return JsonResponse({'error': error}, status=400)
        user.first_name, user.last_name = _split_full_name(full_name)
        changed_fields += ['first_name', 'last_name']

    if 'email' in body:
        email = body.get('email', '').strip()
        if email and email.lower() != user.email.lower():
            return JsonResponse(
                {
                    'error': 'El email nuevo se confirma con un codigo',
                    'code': 'email_change_required',
                },
                status=400,
            )
        if not email and user.email:
            return JsonResponse({'error': 'El email es obligatorio'}, status=400)
        if email != user.email:
            user.email = email
            changed_fields.append('email')

    if 'language' in body:
        language = body.get('language', '').strip().lower()
        valid_languages = {choice[0] for choice in UserPreference.LANGUAGE_CHOICES}
        if language not in valid_languages:
            return JsonResponse({'error': 'El idioma debe ser es o en'}, status=400)
        UserPreference.objects.update_or_create(
            user=user,
            defaults={'language': language},
        )

    if 'text_size' in body:
        text_size = body.get('text_size', '').strip().lower()
        valid_sizes = {choice[0] for choice in UserPreference.TEXT_SIZE_CHOICES}
        if text_size not in valid_sizes:
            return JsonResponse({'error': 'El tamaño de texto no es válido'}, status=400)
        UserPreference.objects.update_or_create(
            user=user,
            defaults={'text_size': text_size},
        )

    if 'theme' in body:
        theme = body.get('theme', '').strip().lower()
        valid_themes = {choice[0] for choice in UserPreference.THEME_CHOICES}
        if theme not in valid_themes:
            return JsonResponse({'error': 'El tema visual no es válido'}, status=400)
        UserPreference.objects.update_or_create(
            user=user,
            defaults={'theme': theme},
        )

    if 'email_notifications_enabled' in body:
        email_notifications_enabled = body.get('email_notifications_enabled')
        if not isinstance(email_notifications_enabled, bool):
            return JsonResponse(
                {'error': 'La preferencia de notificaciones por email debe ser booleana'},
                status=400,
            )
        UserPreference.objects.update_or_create(
            user=user,
            defaults={'email_notifications_enabled': email_notifications_enabled},
        )

    if changed_fields:
        # Solo lo que cambió: el email pudo confirmarse mientras tanto desde otra
        # pestaña, y guardar la fila entera lo volvería atrás.
        user.save(update_fields=changed_fields)
    return JsonResponse({'user': _user_payload(user)})


@require_http_methods(['POST', 'DELETE'])
def email_change(request):
    """Pide pasar la cuenta a otro email, o cancela ese pedido.

    POST manda un código al email nuevo. La cuenta sigue con el anterior hasta
    que se lo confirme en `confirm_email_change`: si no, alguien podría quedarse
    con el email de otra persona, o perder la cuenta por escribirlo mal. Volver
    a pedirlo reenvía el código, como máximo una vez por minuto y cinco por día;
    para reenviarlo no hace falta repetir la contraseña.

    DELETE cancela el pedido pendiente.

    Args:
        request: pedido con `email` y `current_password`.

    Returns:
        JSON con el usuario, que lleva `pending_email`. 401 sin sesión; 400 si
        el email falta, no es válido o es el que ya tiene, o si la contraseña no
        es la actual; 409 si el email es de otra cuenta; 429 si pidió demasiados;
        503 si el correo no salió.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)
    user = request.user
    now = timezone.now()

    if request.method == 'DELETE':
        # Los límites de envío se conservan: cancelar y volver a pedir no los
        # saltea.
        EmailChange.objects.filter(user=user).update(
            new_email='', code_hash='', expires_at=now,
        )
        return JsonResponse({'user': _user_payload(user)})

    if _rate_limit_exceeded(request, 'email-change', 10, 15 * 60):
        return _too_many_requests()
    body = _json_body(request)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    raw_email = body.get('email', '')
    email = raw_email.strip() if isinstance(raw_email, str) else ''
    if not email:
        return JsonResponse({'error': 'El email es obligatorio'}, status=400)
    error = _length_error(email, 'email', 'El email')
    if error:
        return JsonResponse({'error': error}, status=400)
    try:
        validate_email(email)
    except ValidationError:
        return JsonResponse({'error': 'El email no es valido'}, status=400)
    if email.lower() == user.email.lower():
        return JsonResponse({'error': 'Ese ya es el email de la cuenta'}, status=400)
    # Reenviar el código al email que ya se pidió no necesita la contraseña: se
    # dio al pedirlo, y quien recibe el código es el mismo.
    if email != EmailChange.pending_for(user):
        error = _current_password_error(user, body)
        if error:
            return JsonResponse({'error': error}, status=400)

    with transaction.atomic():
        EmailVerification.discard_expired_accounts(email=email)
        if is_email_taken(email, exclude=user):
            return JsonResponse({'error': EMAIL_TAKEN_ERROR}, status=409)

        # Con la cuenta bloqueada, dos pedidos a la vez no mandan dos códigos.
        User.objects.select_for_update().get(pk=user.pk)
        change = EmailChange.objects.filter(user=user).first() or EmailChange(
            user=user, expires_at=now, resend_available_at=now, sent_window_started_at=now,
        )
        previous = {
            field: getattr(change, field)
            for field in (
                'new_email', 'code_hash', 'expires_at', 'resend_available_at',
                'failed_attempts', 'sent_count', 'sent_window_started_at',
            )
        }
        if change.sent_window_started_at <= now - EMAIL_CHANGE_SEND_WINDOW:
            change.sent_count = 0
            change.sent_window_started_at = now
        if change.sent_count >= EMAIL_CHANGE_MAX_SENDS:
            return JsonResponse(
                {'error': 'Llegaste al limite de codigos por hoy. Intenta nuevamente manana.'},
                status=429,
            )
        too_soon = _resend_wait(change.resend_available_at, now)
        if too_soon is not None:
            return too_soon

        code = _new_code()
        code_hash = _email_change_code_hash(user, email, code)
        change.new_email = email
        change.code_hash = code_hash
        change.expires_at = now + EMAIL_CODE_TTL
        change.resend_available_at = now + EMAIL_CODE_RESEND_DELAY
        change.failed_attempts = 0
        change.sent_count += 1
        change.save()

    try:
        content = email_change_email(
            code, _minutes(EMAIL_CODE_TTL), UserPreference.language_for(user),
        )
        get_email_sender().send(email, *content)
    except Exception:
        logger.exception('No se pudo enviar el código del cambio de email')
        # Queda lo que había, salvo que otro pedido ya lo haya cambiado.
        EmailChange.objects.filter(user=user, code_hash=code_hash).update(**previous)
        return JsonResponse(
            {'error': 'No se pudo enviar el codigo de verificacion. Intenta nuevamente.'},
            status=503,
        )
    return JsonResponse({'user': _user_payload(user)})


@require_POST
def confirm_email_change(request):
    """Pasa la cuenta al email nuevo cuando el código que se le mandó es correcto.

    Args:
        request: pedido con `code`.

    Returns:
        JSON con el usuario ya con el email nuevo. 401 sin sesión; 404 si no hay
        un cambio pendiente; 400 si el código falta, venció o no es; 429 si se
        probó demasiadas veces; 409 si el email es ahora de otra cuenta.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)
    if _rate_limit_exceeded(request, 'email-change-confirm', 30, 15 * 60):
        return _too_many_requests()
    body = _json_body(request)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    code = str(body.get('code', '')).strip()
    if not code:
        return JsonResponse({'error': 'El codigo es obligatorio'}, status=400)

    with transaction.atomic():
        user = User.objects.select_for_update().get(pk=request.user.pk)
        change = EmailChange.objects.filter(user=user).exclude(new_email='').first()
        now = timezone.now()
        if change is None:
            return JsonResponse({'error': 'No hay un cambio de email pendiente'}, status=404)
        if change.expires_at <= now:
            return JsonResponse({'error': 'El codigo vencio. Solicita uno nuevo'}, status=400)
        if change.failed_attempts >= EMAIL_CODE_MAX_ATTEMPTS:
            return JsonResponse(
                {'error': 'Demasiados intentos. Solicita un codigo nuevo'}, status=429,
            )
        if not constant_time_compare(
            change.code_hash, _email_change_code_hash(user, change.new_email, code),
        ):
            change.failed_attempts += 1
            change.save(update_fields=['failed_attempts'])
            return JsonResponse({'error': 'El codigo de verificacion es incorrecto'}, status=400)

        EmailVerification.discard_expired_accounts(email=change.new_email)
        previous_email = user.email
        user.email = change.new_email
        try:
            # En su propia transacción: si choca, la de afuera sigue sirviendo.
            with transaction.atomic():
                user.save(update_fields=['email'])
        except IntegrityError as exc:
            if is_email_conflict(exc):
                return JsonResponse({'error': EMAIL_TAKEN_ERROR}, status=409)
            raise
        change.new_email = ''
        change.code_hash = ''
        change.expires_at = now
        change.save(update_fields=['new_email', 'code_hash', 'expires_at'])
        log_update(
            description=f'El usuario "{user.get_username()}" cambió su email.',
            user=user,
            metadata={
                'previous_email': previous_email,
                'email': user.email,
                'ip': _client_ip(request),
            },
        )
    return JsonResponse({'user': _user_payload(user)})


@require_http_methods(['POST', 'DELETE'])
def profile_image(request):
    """Carga, reemplaza o elimina la foto de perfil del usuario conectado."""
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)

    preference, _created = UserPreference.objects.get_or_create(user=request.user)

    if request.method == 'DELETE':
        preference.profile_image_data = None
        preference.profile_image_content_type = ''
        preference.save(update_fields=['profile_image_data', 'profile_image_content_type'])
        return JsonResponse({'user': _user_payload(request.user)})

    uploaded = request.FILES.get('image')
    if uploaded is None:
        return JsonResponse({'error': 'Selecciona una imagen'}, status=400)
    if uploaded.size > 5 * 1024 * 1024:
        return JsonResponse({'error': 'La imagen no puede superar los 5 MB'}, status=400)

    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            image = Image.open(uploaded)
            if image.format not in {'JPEG', 'PNG', 'WEBP'}:
                return JsonResponse({'error': 'Usa una imagen JPG, PNG o WebP'}, status=400)
            image.verify()
        uploaded.seek(0)
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            image = ImageOps.exif_transpose(Image.open(uploaded))
        image.thumbnail((1024, 1024))
        if image.mode not in ('RGB', 'RGBA'):
            image = image.convert('RGBA' if 'transparency' in image.info else 'RGB')
        output = BytesIO()
        image.save(output, format='WEBP', quality=85, method=6)
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        return JsonResponse({'error': 'El archivo no es una imagen valida'}, status=400)

    preference.profile_image_data = output.getvalue()
    preference.profile_image_content_type = 'image/webp'
    preference.save(update_fields=['profile_image_data', 'profile_image_content_type'])

    return JsonResponse({'user': _user_payload(request.user)})


@require_GET
def profile_image_content(request):
    """Devuelve una foto guardada en PostgreSQL a usuarios autenticados."""
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)

    target_user = request.user
    requested_user_id = request.GET.get('user_id')
    if requested_user_id:
        try:
            target_user = User.objects.get(pk=requested_user_id, is_active=True)
        except (User.DoesNotExist, TypeError, ValueError):
            return JsonResponse({'error': 'El usuario no tiene foto de perfil'}, status=404)

    preference = UserPreference.objects.filter(user=target_user).first()
    if preference is None or not preference.profile_image_data:
        return JsonResponse({'error': 'El usuario no tiene foto de perfil'}, status=404)

    response = HttpResponse(
        bytes(preference.profile_image_data),
        content_type=preference.profile_image_content_type or 'image/webp',
    )
    response['Cache-Control'] = 'private, max-age=300'
    response['Content-Disposition'] = 'inline'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@require_POST
def change_password(request):
    """POST /accounts/password/ — cambia la contraseña del usuario conectado.

    Pide la actual como confirmación: sin eso, quien encontrara una sesión
    abierta podría quedarse con la cuenta.

    Args:
        request: pedido con `current_password`, `new_password` y
            `new_password_confirm`.

    Returns:
        JSON con `ok`. 401 sin sesión; 400 si la actual no coincide, si las
        nuevas no son iguales entre sí, o si la nueva no pasa las reglas del
        sistema.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    current_password = body.get('current_password', '')
    new_password = body.get('new_password', '')
    new_password_confirm = body.get('new_password_confirm', '')

    if not request.user.check_password(current_password):
        return JsonResponse({'error': 'La contrasena actual es incorrecta'}, status=400)

    if new_password != new_password_confirm:
        return JsonResponse({'error': 'Las contrasenas nuevas no coinciden'}, status=400)

    try:
        validate_password(new_password, user=request.user)
    except ValidationError as exc:
        return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

    request.user.set_password(new_password)
    request.user.save()
    # Vuelve a firmar la sesión con la nueva contraseña para no desloguear.
    update_session_auth_hash(request, request.user)

    return JsonResponse({'ok': True})



@require_GET
def search_users(request):
    """GET /accounts/users/ — los usuarios activos, para elegir participantes.

    Sin `search` devuelve hasta 50 personas con las que quien consulta ya
    compartió un proyecto. Así el primer proyecto empieza vacío y una
    instalación grande no manda el padrón completo al navegador. Con `search`
    busca globalmente, también con un máximo de 50 resultados.

    Los superusuarios no figuran: administran el sistema y no participan de
    proyectos.

    A las personas se las identifica primero por nombre y email. El nombre de
    usuario también se devuelve y se puede buscar para que una cuenta que no
    completó ninguno de esos datos nunca aparezca vacía. Tampoco viajan permisos
    ni datos de sesión.

    Args:
        request: pedido con `search` opcional, que se compara contra nombre,
            apellido, email y username sin distinguir mayúsculas.

    Returns:
        JSON con `users`, cada uno con id, username, nombre completo, email y
        URL de foto opcional. 401 sin sesión.
    """
    if not request.user.is_authenticated:
        return JsonResponse({'error': 'Se requiere iniciar sesion'}, status=401)

    users = User.objects.filter(is_active=True, is_superuser=False).select_related(
        'interface_preferences'
    )

    search = request.GET.get('search', '').strip()
    if search:
        users = users.filter(
            Q(first_name__icontains=search)
            | Q(last_name__icontains=search)
            | Q(email__icontains=search)
            | Q(username__icontains=search)
        )
    else:
        users = users.filter(
            project_memberships__project__members__user=request.user,
        ).exclude(pk=request.user.pk).distinct()

    users = users.order_by('first_name', 'last_name', 'email', 'username')[:50]

    return JsonResponse({'users': [
        {
            'id': user.id,
            'username': user.get_username(),
            'full_name': user.get_full_name(),
            'email': user.email,
            'profile_image_url': profile_image_url(user),
        }
        for user in users
    ]})
