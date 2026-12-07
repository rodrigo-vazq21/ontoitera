"""Modo edición de la ontología de un proyecto.

Dentro de un proyecto edita un solo usuario a la vez. El lock se toma
explícitamente, se sostiene con heartbeats mientras el editor esté abierto, y
se libera al salir.

Junto con los chequeos de `versioning.utils` forma una exclusión mutua: no se
puede cerrar una versión mientras alguien edita, y no se puede editar mientras
hay un cierre esperando aprobación. Eso hace imposible que las escrituras a git
de un guardado se intercalen con las del cierre de una versión, que es la
carrera que el lock de fila por sí solo no alcanzaría a cubrir (el que aprueba
suele ser otra persona que la que edita).
"""

from contextlib import contextmanager
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from audit.serializers import display_name
from ontoitera.owl_gateway import forget_project
from projects.models import Project
from projects.utils import get_project_member

from . import repository
from . import utils as versioning_utils
from .models import ProjectEditingLock


# Un pedido no dura más que el `--timeout 600` de gunicorn (DESPLIEGUE.md). Una
# carga anunciada hace más tiempo quedó de un proceso que murió sin poder borrar
# la marca, y no se muestra.
LOADING_MAX_AGE = timedelta(seconds=600)

# Cuánto sobrevive el lock después de que la página de quien edita avisó que se
# iba. Alcanza para que una recarga vuelva y lo renueve, sin hacer esperar a los
# demás cuando en realidad se cerró la pestaña.
#
# LIMITACION CONOCIDA: el aviso es por pestaña y el lock es por persona. Con el
# proyecto abierto en dos pestañas, cerrar una acorta el plazo aunque la otra
# siga editando, y el heartbeat de esa otra llega cada 60 segundos
# (`HEARTBEAT_MS` en useEditingLock.ts), que es más que este plazo. Si llega
# tarde, esa pestaña pierde el modo edición. Retomarlo no pierde nada, salvo que
# otra persona lo haya tomado antes: ahí se descarta lo no guardado. Un heartbeat
# más corto que este plazo lo evitaría.
LEAVING_GRACE = timedelta(seconds=30)


class EditingUnavailable(Exception):
    """No se puede editar ahora: otro usuario tiene el lock, o hay un cierre
    de versión esperando aprobación. Se traduce a un 409."""


def get_lock(project):
    """El lock de edicion del proyecto, este vivo o vencido.

    Args:
        project: proyecto consultado.

    Returns:
        El ProjectEditingLock, o None si nadie lo tomo. Que exista no significa
        que este vigente: eso lo dice `is_stale`.
    """
    return ProjectEditingLock.objects.filter(project=project).first()


def describe(project, user):
    """El estado del modo edicion, para que la pantalla sepa que ofrecer.

    Args:
        project: proyecto consultado.
        user: quien pregunta, para poder decirle si el lock es suyo.

    Returns:
        Dict con quien lo tiene, desde cuando, si lo puede tomar y si hay un
        cierre de version esperando aprobacion.
    """
    lock = get_lock(project)
    version = versioning_utils.get_open_version(project)
    pending = version is not None and version.is_pending_approval
    active = lock is not None and not lock.is_stale and not lock.revocation_pending
    mine = active and lock.user_id == user.pk

    member = get_project_member(project, user)

    return {
        # Si quien pregunta puede editar, según sus roles de ahora. Viaja acá
        # para que la pantalla no dependa de una copia de los roles que pudo
        # quedar vieja: con una sola consulta sabe si puede editar y si tiene
        # el modo edición.
        "can_edit": member is not None and member.has_permission("MANAGE_ONTOLOGY"),
        "locked": active,
        "locked_by_me": mine,
        "locked_by": lock.user.get_username() if active else None,
        # Para mostrarlo: el nombre completo si lo cargó. `locked_by` sigue
        # siendo el nombre de usuario, que es el que no cambia.
        "locked_by_name": display_name(lock.user) if active else None,
        "acquired_at": lock.acquired_at.isoformat() if active else None,
        "last_heartbeat": lock.last_heartbeat.isoformat() if active else None,
        # Puede tomarse si nadie lo tiene vivo, o si el que lo tiene soy yo, y
        # no hay un cierre pendiente. Lo segundo importa: `acquire` es
        # reentrante a proposito, asi que decir que no se puede tomar el lock
        # propio es negar algo que el servidor si concede. La pantalla que
        # perdio de vista que era suya —una recarga, un heartbeat fallido—
        # quedaba con el boton de Editar deshabilitado y sin salida.
        "can_acquire": (not active or mine) and not pending,
        "finish_pending": pending,
        # La ontología que se está cargando, la ve todo el proyecto. Quién la
        # carga es quien tiene el modo edición.
        "loading": _describe_loading(lock) if active else None,
    }


def _describe_loading(lock):
    """La carga en curso anunciada en el lock, si la hay y sigue vigente.

    Args:
        lock: el lock de edición vigente.

    Returns:
        Dict con `file` y `since`, o None si no se está cargando nada o la
        marca es más vieja de lo que puede durar un pedido.
    """
    if not lock.loading_file or lock.loading_since is None:
        return None
    if timezone.now() - lock.loading_since > LOADING_MAX_AGE:
        return None
    return {"file": lock.loading_file, "since": lock.loading_since.isoformat()}


@contextmanager
def announce_loading(project, filename):
    """Anuncia en el pulso del proyecto que se está cargando una ontología.

    Lo usan la importación y el cambio de ontología, que tienen el modo edición.
    Escribe con `update()`, fuera de la transacción de quien llama, para que los
    demás lo vean apenas empieza y no recién al terminar.

    Args:
        project: proyecto cuya ontología se carga.
        filename: el archivo que se carga, como lo verán los demás.
    """
    locks = ProjectEditingLock.objects.filter(project=project)
    locks.update(loading_file=filename[:255], loading_since=timezone.now())
    try:
        yield
    finally:
        locks.update(loading_file="", loading_since=None)


def acquire(project, user):
    """Toma el modo edición del proyecto.

    Si el lock estaba vencido lo toma igual, descartando los cambios sin
    guardar del usuario anterior (ver `repository.discard_worktree`).

    Devuelve (lock, took_over).
    
    Args:
        project: proyecto sobre el que se toma.
        user: quien lo toma.

    Returns:
        La tupla `(lock, took_over)`, donde `took_over` dice si se le quito a
        alguien cuyo lock habia vencido.

    Raises:
        EditingUnavailable: si lo tiene otro y sigue vivo, o si hay un cierre
            de version esperando aprobacion.
    """
    _ensure_no_pending_finish(project)

    lock = get_lock(project)
    took_over = False

    if lock is not None:
        if lock.revocation_pending:
            # Terminar el descarte antes de entregar un lock nuevo, incluso si
            # volvieron a darle permiso a la misma persona.
            _discard_pending_changes(project)
            lock.delete()
            lock = None
            took_over = True

    if lock is not None:
        if lock.user_id == user.pk:
            # Ya era suyo: se renueva el heartbeat y listo. Reentrante a
            # propósito, para que recargar el editor no falle.
            lock.save(update_fields=["last_heartbeat"])
            return lock, False

        if not lock.is_stale:
            raise EditingUnavailable(
                f"{display_name(lock.user)} está editando este proyecto."
            )

        _discard_pending_changes(project)
        lock.delete()
        took_over = True

    lock = ProjectEditingLock.objects.create(project=project, user=user)
    return lock, took_over


def heartbeat(project, user):
    """Renueva el lock para que no venza por inactividad.

    La llama la pantalla de edicion cada pocos segundos.

    Args:
        project: proyecto que se esta editando.
        user: quien tiene el lock.

    Returns:
        El lock renovado.

    Raises:
        EditingUnavailable: si vencio, o si lo tiene otra persona.
    """
    lock = require_holder(project, user)
    # Solo el heartbeat: guardar la fila entera pisaría la carga anunciada por
    # otro pedido entre la lectura y la escritura.
    lock.save(update_fields=["last_heartbeat"])
    return lock


def announce_leaving(project, user):
    """Deja que el lock venza enseguida: la página de quien edita se está yendo.

    Cerrar la pestaña tiene que soltar el modo edición y recargar no, pero el
    navegador no los distingue. Soltarlo acá descartaría lo no guardado con cada
    recarga, así que se acorta el plazo y decide lo que pase después: una recarga
    vuelve y lo renueva, y un cierre lo deja vencer.

    No descarta nada. Vencido, es como cualquier lock vencido: lo no guardado se
    descarta cuando otra persona lo toma, y quien editaba puede retomarlo.

    Va con `update()` porque `save()` pondría `last_heartbeat` en ahora, y nunca
    alarga el plazo de un lock que ya vencía antes.

    Args:
        project: proyecto que se está editando.
        user: quien avisa. Si el lock es de otra persona no se toca.

    Returns:
        True si se acortó el plazo de un lock.
    """
    expires_soon = timezone.now() - settings.EDITING_LOCK_TTL + LEAVING_GRACE
    return ProjectEditingLock.objects.filter(
        project=project, user=user, last_heartbeat__gt=expires_soon,
    ).update(last_heartbeat=expires_soon) > 0


def release(project, user):
    """Suelta el modo edición y descarta lo que no se haya guardado.

    Descarta también en la salida explícita, no solo al vencer: si el árbol
    quedara sucio, el próximo que edite heredaría cambios ajenos y el cierre de
    la versión quedaría trabado. El frontend tiene que avisar antes de llamar
    acá.
    
    Args:
        project: proyecto que se suelta.
        user: quien lo suelta.

    Returns:
        True si habia un lock que soltar, False si no habia ninguno.

    Raises:
        EditingUnavailable: si lo tiene otra persona y sigue vivo.
    """
    lock = get_lock(project)
    if lock is None:
        return False
    if lock.user_id != user.pk and not lock.is_stale:
        raise EditingUnavailable(
            f"El modo edición lo tiene {display_name(lock.user)}."
        )

    _discard_pending_changes(project)
    lock.delete()
    return True


def revoke(project, user):
    """Le quita el modo edición a alguien que ya no puede tenerlo.

    Se llama cuando la persona pierde el permiso de editar la ontología (le
    cambian los roles o la sacan del proyecto). Hay que quitárselo acá porque
    ella ya no podría soltarlo: soltarlo exige el permiso que acaba de perder.

    Descarta sus cambios sin guardar, igual que `release`: lo que estaba en la
    memoria del gateway se pierde, y lo que estaba escrito en el árbol queda en
    el commit de rescate de `repository.discard_worktree`. Quien le quita el
    permiso asume esa pérdida.

    El descarte espera a que confirme la transacción de quien llama, porque no
    se puede deshacer: si después algo falla y la transacción se revierte, la
    persona recupera su membresía o sus roles, y tiene que recuperar también
    lo que no guardó. Hasta entonces el lock sigue en pie, así que nadie más
    puede tomar el modo edición entre el cambio y el descarte. Si el descarte
    falla, el lock queda hasta vencer, y lo suelta el próximo que lo tome.

    Args:
        project: proyecto sobre el que se revoca.
        user: a quien se le quita.

    Returns:
        True si tenía el lock (vivo o vencido) y se le quita al confirmar,
        False si no lo tenía.
    """
    lock = get_lock(project)
    if lock is None or lock.user_id != user.pk:
        return False

    lock.revocation_pending = True
    lock.save(update_fields=["revocation_pending"])
    project_id, lock_id = project.pk, lock.pk
    transaction.on_commit(lambda: _finish_revoke(project_id, lock_id), robust=True)
    return True


def _finish_revoke(project_id, lock_id):
    """Descarta lo que no guardó quien perdió el modo edición y suelta el lock.

    Corre cuando ya confirmó la transacción que se lo quitó (ver `revoke`), con
    la fila del proyecto bloqueada, como cuando se toma el modo edición.

    Args:
        project_id: proyecto sobre el que se revocó.
        lock_id: el lock revocado, no uno adquirido después.
    """
    with transaction.atomic():
        project = Project.objects.select_for_update().filter(pk=project_id).first()
        if project is None:
            # Se borró el proyecto en la misma transacción, y su borrado ya
            # suelta lo que tuviera el gateway.
            return
        lock = ProjectEditingLock.objects.filter(
            pk=lock_id, project=project, revocation_pending=True,
        ).first()
        if lock is None:
            # Venció y otro lo tomó antes, descartando al tomarlo.
            return
        _discard_pending_changes(project)
        lock.delete()


def require_holder(project, user):
    """Exige que esa persona tenga el modo edicion vivo.

    Es la puerta de todos los endpoints que modifican la ontologia.

    Args:
        project: proyecto que se quiere editar.
        user: quien intenta.

    Returns:
        El lock, ya verificado.

    Raises:
        EditingUnavailable: si no lo tiene, o si vencio por inactividad. El
            mensaje distingue los dos casos, porque lo que hay que hacer es
            distinto.
    """
    lock = get_lock(project)
    if lock is None or lock.user_id != user.pk or lock.revocation_pending:
        raise EditingUnavailable(
            "No tenés el modo edición de este proyecto. Hay que tomarlo antes "
            "de poder editar."
        )
    if lock.is_stale:
        raise EditingUnavailable(
            "Tu sesión de edición venció por inactividad. Hay que volver a "
            "tomar el modo edición."
        )
    return lock


def other_editor(project, user):
    """Quien esta editando, si no es esa persona.

    Mientras alguien edita, lo que cambia lo que ve del razonador lo decide
    solo esa persona (ver `activate_reasoner` y `sync_reasoner` en el editor).

    Args:
        project: proyecto consultado.
        user: quien pregunta.

    Returns:
        El usuario con el modo edicion vivo, o None si nadie lo tiene o lo
        tiene quien pregunta.
    """
    lock = get_lock(project)
    if lock is None or lock.is_stale or lock.user_id == user.pk:
        return None
    return lock.user

def _ensure_no_pending_finish(project):
    """Corta si hay un cierre de version esperando aprobacion.

    Mientras se decide si la version se congela nadie puede editarla: si
    entraran cambios, lo aprobado no seria lo que se reviso.

    Args:
        project: proyecto consultado.

    Raises:
        EditingUnavailable: si hay una solicitud pendiente.
    """
    version = versioning_utils.get_open_version(project)
    if version is not None and version.is_pending_approval:
        raise EditingUnavailable(
            "Hay un cierre de versión esperando aprobación. No se puede editar "
            "hasta que se acepte o se rechace."
        )


def _discard_pending_changes(project):
    """Descarta el trabajo sin guardar, esté donde esté.

    Son dos lugares y hacen falta los dos: lo que el gateway tiene en memoria y
    lo que haya quedado escrito en el árbol de trabajo. Soltar solo el árbol
    dejaría al gateway sirviendo la versión editada, y el próximo editor
    heredaría cambios ajenos que el sistema ya dio por descartados.
    
    Args:
        project: proyecto cuyo trabajo se descarta.

    Returns:
        El hash del commit de rescate del arbol, o None si no habia nada
        escrito que descartar.
    """
    forget_project(project.pk)
    if repository.exists(project):
        return repository.discard_worktree(project)
    return None
