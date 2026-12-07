"""
Funciones de utilidad para crear y consultar notificaciones.

Centraliza la lógica de escritura/lectura de Notification y
NotificationPreference para que el resto del proyecto no dependa
directamente de los modelos de esta app.

`notify()` es el único punto de escritura de notificaciones nuevas:
el día que se agregue push en tiempo real (WebSockets), ese es el
único lugar que necesita tocarse.

Uso típico:
    from notifications.utils import notify
    from notifications.models import Notification
    from core.entity_types import EntityType

    notify(
        recipient=user,
        notification_type=Notification.Type.ADDED_TO_PROJECT,
        message=f'Te agregaron al proyecto "{project.name}".',
        actor=request.user,
        entity_type=EntityType.PROJECT,
        entity_id=project.id,
    )
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

from django.db import transaction
from django.utils import timezone

from accounts.email_content import notification_email
from accounts.email_sender import get_email_sender, run_in_background
from accounts.models import UserPreference
from core.entity_types import EntityType

from .models import Notification, NotificationPreference

if TYPE_CHECKING:
    from django.contrib.auth.models import AbstractBaseUser


logger = logging.getLogger('notifications.email')


def _str_id(entity_id: Any) -> str:
    """Pasa un id a texto, que es como lo guarda el modelo.

    La referencia a la entidad es genérica —puede apuntar a un proyecto, a una
    versión o a lo que sea—, así que el id viaja como texto y no como número.

    Args:
        entity_id: el id, de cualquier tipo.

    Returns:
        El id como cadena, o cadena vacía si venía None.
    """
    return '' if entity_id is None else str(entity_id)


def _alerts_enabled_for(user: 'AbstractBaseUser', notification_type: str) -> bool:
    """Si este usuario quiere ver alertas visibles de este tipo.

    Args:
        user: destinatario de la notificación.
        notification_type: valor de `Notification.Type`.

    Returns:
        Lo que diga su preferencia, o True si nunca configuró ese tipo.
    """
    pref = NotificationPreference.objects.filter(
        user=user, notification_type=notification_type,
    ).first()
    return True if pref is None else pref.alerts_enabled


def _email_notifications_enabled_for(user: 'AbstractBaseUser') -> bool:
    """Si el usuario eligió recibir también por correo sus avisos internos."""
    return UserPreference.objects.filter(
        user=user,
        email_notifications_enabled=True,
    ).exists()


def _send_notification_email(notification_id: int) -> None:
    """Envía el correo de una notificación ya confirmada en la base.

    Se ejecuta después del commit y en un hilo aparte: quien provocó el aviso no
    espera al servidor de correo. Un problema de SMTP se registra pero no se
    propaga: el aviso interno ya existe y la acción de negocio no debe aparecer
    como fallida solo porque el transporte de correo no respondió.
    """
    notification = Notification.objects.select_related('recipient').filter(
        pk=notification_id,
    ).first()
    if notification is None or not notification.recipient.email:
        return

    content = notification_email(
        notification.message, UserPreference.language_for(notification.recipient),
    )
    try:
        get_email_sender().send(notification.recipient.email, *content)
    except Exception:
        logger.exception(
            'No se pudo enviar por email la notificación %s al usuario %s',
            notification.pk,
            notification.recipient_id,
        )


def notify(
    recipient: 'AbstractBaseUser',
    notification_type: str,
    message: str,
    *,
    actor: 'AbstractBaseUser | None' = None,
    entity_type: str = '',
    entity_id: Any = '',
    metadata: dict | None = None,
) -> Notification:
    """Crea una notificación para `recipient`.

    Es el único punto de escritura de notificaciones nuevas, así que es donde
    se valida y donde habría que enganchar un envío en tiempo real.

    La notificación se guarda siempre, sin importar la preferencia del
    destinatario: lo que la preferencia decide es `alert`, o sea si además
    aparece como alerta visible o si queda solo en el listado.

    Args:
        recipient: usuario que la recibe.
        notification_type: valor de `Notification.Type`.
        message: el texto que se le muestra a la persona.
        actor: quien la origina. None para eventos del sistema.
        entity_type: a qué clase de cosa se refiere, para que el frontend sepa
            a qué pantalla llevar. Debe ser un valor de `EntityType`.
        entity_id: id de esa cosa.
        metadata: datos sueltos que la pantalla quiera mostrar.

    Returns:
        La notificación creada.

    Raises:
        ValueError: si `entity_type` no está en `EntityType`. El `choices=` del
            modelo no alcanza, porque Django no lo valida en `create()`.
    """
    if entity_type and entity_type not in EntityType.values:
        raise ValueError(f'entity_type invalido: {entity_type!r}')

    alert = _alerts_enabled_for(recipient, notification_type)
    notification = Notification.objects.create(
        recipient=recipient,
        actor=actor,
        notification_type=notification_type,
        message=message,
        entity_type=entity_type,
        entity_id=_str_id(entity_id),
        metadata=metadata,
        alert=alert,
    )
    # A una cuenta desactivada no se le escribe: no puede entrar a ver el aviso.
    # Los correos de verificación y de recuperación no pasan por acá.
    if (
        recipient.is_active
        and recipient.email
        and _email_notifications_enabled_for(recipient)
    ):
        transaction.on_commit(
            lambda notification_id=notification.pk: run_in_background(
                _send_notification_email, notification_id,
            ),
            robust=True,
        )
    return notification


def list_notifications(
    user: 'AbstractBaseUser',
    *,
    unread_only: bool = False,
    limit: int = 50,
    offset: int = 0,
):
    """Las notificaciones de un usuario, de la más reciente a la más vieja.

    Args:
        user: destinatario.
        unread_only: deja afuera las ya leídas.
        limit: cuántas traer.
        offset: cuántas saltear, para paginar.

    Returns:
        Un QuerySet ya acotado al tramo pedido.
    """
    # `select_related`: cada notificación muestra el nombre de su actor, que así
    # llega en la misma consulta y no en una aparte por notificación.
    qs = Notification.objects.filter(recipient=user).select_related('actor')
    if unread_only:
        qs = qs.filter(is_read=False)
    return qs[offset:offset + limit]


def unread_count(user: 'AbstractBaseUser') -> int:
    """Cuántas notificaciones sin leer tiene el usuario.

    Es lo que alimenta el número del campanita, así que se cuenta en la base en
    vez de traer las filas.

    Args:
        user: destinatario.

    Returns:
        La cantidad de notificaciones no leídas.
    """
    return Notification.objects.filter(recipient=user, is_read=False).count()


def mark_as_read(notification_id: int, user: 'AbstractBaseUser') -> bool:
    """Marca una notificación como leída.

    El filtro por `recipient` es lo que impide marcar una ajena pasando un id
    cualquiera.

    Args:
        notification_id: PK de la notificación.
        user: dueño de la notificación.

    Returns:
        True si había algo que actualizar: existía, era suya y estaba sin leer.
    """
    updated = Notification.objects.filter(
        pk=notification_id, recipient=user, is_read=False,
    ).update(is_read=True, read_at=timezone.now())
    return updated > 0


def mark_all_as_read(user: 'AbstractBaseUser') -> int:
    """Marca como leídas todas las notificaciones pendientes del usuario.

    Args:
        user: destinatario.

    Returns:
        Cuántas se actualizaron.
    """
    return Notification.objects.filter(
        recipient=user, is_read=False,
    ).update(is_read=True, read_at=timezone.now())


def delete_notification(notification_id: int, user: 'AbstractBaseUser') -> bool:
    """Borra una notificación.

    El filtro por `recipient` es lo que impide borrar una ajena pasando un id
    cualquiera.

    Args:
        notification_id: PK de la notificación.
        user: dueño de la notificación.

    Returns:
        True si existía y era suya.
    """
    deleted, _ = Notification.objects.filter(
        pk=notification_id, recipient=user,
    ).delete()
    return deleted > 0


def get_preferences(user: 'AbstractBaseUser') -> dict[str, bool]:
    """El estado de las alertas visibles para cada tipo de notificación.

    Devuelve todos los tipos y no solo los configurados, para que la pantalla
    de preferencias pueda dibujar la lista completa sin conocerla de antemano.

    Args:
        user: usuario cuyas preferencias se leen.

    Returns:
        Dict de tipo a booleano, con True en los que el usuario nunca tocó.
    """
    overrides = {
        pref.notification_type: pref.alerts_enabled
        for pref in NotificationPreference.objects.filter(user=user)
    }
    return {
        code: overrides.get(code, True)
        for code, _label in Notification.Type.choices
    }


def set_preference(
    user: 'AbstractBaseUser', notification_type: str, alerts_enabled: bool,
) -> NotificationPreference:
    """Fija si un tipo de notificación genera alerta visible para ese usuario.

    Args:
        user: dueño de la preferencia.
        notification_type: valor de `Notification.Type`.
        alerts_enabled: True para verlas como alerta, False para dejarlas solo
            en el listado.

    Returns:
        La preferencia, creada o actualizada.
    """
    pref, _created = NotificationPreference.objects.update_or_create(
        user=user,
        notification_type=notification_type,
        defaults={'alerts_enabled': alerts_enabled},
    )
    return pref
