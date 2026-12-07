"""
Funciones de utilidad para registrar auditoría en el sistema.

Centraliza la lógica de escritura en AuditLog, ProjectHistory y
ProjectCommitChange para que el resto del proyecto no dependa
directamente de los modelos de esta app.

Uso típico:
    from audit.utils import log_action, log_login, log_logout
    from audit.utils import record_project_history
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from django.db import transaction
from django.utils import timezone

from projects.models import Project

from .models import (
    AuditLog,
    ProjectHistory,
    ProjectCommitChange,
)

if TYPE_CHECKING:
    # Importación solo para type hints; evita importar el modelo de usuario
    # en tiempo de carga cuando aún no está disponible.
    from django.contrib.auth.models import AbstractBaseUser


# ---------------------------------------------------------------------------
# Helpers internos
# ---------------------------------------------------------------------------

def _str_id(entity_id: Any) -> str:
    """Pasa un id a texto, que es como lo guarda el modelo.

    La referencia a la entidad es generica, asi que el id viaja como texto y no
    como numero: puede apuntar a un proyecto, a una version o a lo que sea.

    Args:
        entity_id: el id, de cualquier tipo.

    Returns:
        El id como cadena, o cadena vacia si venia None.
    """
    return '' if entity_id is None else str(entity_id)


def _project_ref(project: 'Project | int') -> Project:
    """Deja el proyecto como instancia, venga como instancia o como PK.

    Cuando llega un PK arma un `Project(pk=...)` sin consultar la base: para
    asignar una clave foranea alcanza con el id, y auditar esta en el camino
    caliente de cada guardado.

    Args:
        project: instancia de Project o su PK.

    Returns:
        Una instancia de Project apta para asignar a la FK.
    """
    return project if isinstance(project, Project) else Project(pk=project)


# ---------------------------------------------------------------------------
# AuditLog — funciones generales
# ---------------------------------------------------------------------------

def log_action(
    action: str,
    description: str,
    *,
    user: 'AbstractBaseUser | None' = None,
    metadata: dict | None = None,
) -> AuditLog:
    """Escribe una entrada en el registro forense del sistema.

    Es el unico punto de escritura de `AuditLog`; el resto de las funciones de
    este bloque son atajos que fijan la accion.

    Este registro es distinto del historial de proyecto: no se muestra en la
    pantalla de auditoria, sobrevive al borrado del proyecto y sirve para
    reconstruir que paso a nivel sistema.

    Args:
        action: valor de `AuditLog.Action`.
        description: texto legible de lo ocurrido.
        user: quien lo hizo. None para acciones del sistema.
        metadata: datos extra del evento (IP, parametros, ids).

    Returns:
        La entrada creada.
    """
    return AuditLog.objects.create(
        user=user,
        action=action,
        description=description,
        metadata=metadata,
    )


def log_create(
    description: str,
    *,
    user: 'AbstractBaseUser | None' = None,
    metadata: dict | None = None,
) -> AuditLog:
    """Deja constancia de la creacion de algo en el registro forense.

    Args:
        description: texto legible de lo que paso.
        user: quien lo hizo. None para acciones del sistema.
        metadata: datos extra del evento (IP, parametros, ids).

    Returns:
        La entrada de AuditLog creada, con accion `CREATE`.
    """
    return log_action(
        AuditLog.Action.CREATE,
        description,
        user=user,
        metadata=metadata,
    )


def log_update(
    description: str,
    *,
    user: 'AbstractBaseUser | None' = None,
    metadata: dict | None = None,
) -> AuditLog:
    """Deja constancia de la modificacion de algo en el registro forense.

    Args:
        description: texto legible de lo que paso.
        user: quien lo hizo. None para acciones del sistema.
        metadata: datos extra del evento (IP, parametros, ids).

    Returns:
        La entrada de AuditLog creada, con accion `UPDATE`.
    """
    return log_action(
        AuditLog.Action.UPDATE,
        description,
        user=user,
        metadata=metadata,
    )


def log_delete(
    description: str,
    *,
    user: 'AbstractBaseUser | None' = None,
    metadata: dict | None = None,
) -> AuditLog:
    """Deja constancia de el borrado de algo en el registro forense.

    Args:
        description: texto legible de lo que paso.
        user: quien lo hizo. None para acciones del sistema.
        metadata: datos extra del evento (IP, parametros, ids).

    Returns:
        La entrada de AuditLog creada, con accion `DELETE`.
    """
    return log_action(
        AuditLog.Action.DELETE,
        description,
        user=user,
        metadata=metadata,
    )


def log_login(user: 'AbstractBaseUser', *, metadata: dict | None = None) -> AuditLog:
    """Deja constancia de que alguien inicio sesion.

    Args:
        user: quien entro.
        metadata: datos extra del evento (IP, por que via entro).

    Returns:
        La entrada de AuditLog creada, con accion `LOGIN`.
    """
    return log_action(
        AuditLog.Action.LOGIN,
        description=f'El usuario "{user.get_username()}" inició sesión.',
        user=user,
        metadata=metadata,
    )

def log_login_failed(username: str, *, metadata: dict | None = None) -> AuditLog:
    """Deja constancia de un intento de acceso fallido.

    Guarda el nombre que se intento y no un usuario, porque puede no existir.
    Es lo que permite despues detectar a alguien probando contrasenas.

    Args:
        username: el nombre con el que se intento entrar.
        metadata: datos extra del evento (IP).

    Returns:
        La entrada de AuditLog creada, con accion `LOGIN_FAILED` y sin usuario.
    """
    return log_action(
        AuditLog.Action.LOGIN_FAILED,
        description=f'Intento de inicio de sesión fallido para el usuario "{username}".',
        user=None,
        metadata=metadata,
    )


def log_logout(user: 'AbstractBaseUser', *, metadata: dict | None = None) -> AuditLog:
    """Deja constancia de que alguien cerro sesion.

    Args:
        user: quien salio.
        metadata: datos extra del evento.

    Returns:
        La entrada de AuditLog creada, con accion `LOGOUT`.
    """
    return log_action(
        AuditLog.Action.LOGOUT,
        description=f'El usuario "{user.get_username()}" cerró sesión.',
        user=user,
        metadata=metadata,
    )


# ---------------------------------------------------------------------------
# ProjectHistory — funciones de auditoría del historial de proyectos
# ---------------------------------------------------------------------------

def record_project_history(
    project: 'Project | int',
    event_type: str,
    message: str,
    recorded_at=None,
    *,
    target_type: str = 'Project',
    target_id: Any = None,
    project_commit=None,
    user: 'AbstractBaseUser | None' = None,
    justification: str = '',
    metadata: dict | None = None,
) -> ProjectHistory:
    """Escribe una entrada en el historial de un proyecto.

    Es lo que se ve en la pantalla de auditoria. Sirve tanto para eventos que no
    tocan la ontologia —alguien entro al proyecto, cambio de rol— como para los
    commits, que ademas cuelgan sus cambios de axiomas.

    Args:
        project: proyecto al que pertenece la entrada, o su PK.
        event_type: valor de `ProjectHistory.EventType`.
        message: texto corto que describe el evento.
        recorded_at: cuando paso. Por defecto, ahora.
        target_type: a que clase de cosa lleva la interfaz al hacer clic.
        target_id: id de esa cosa. Por defecto el del proyecto.
        project_commit: el commit, si el evento quedo materializado como uno.
        user: quien lo origino.
        justification: lo que la persona escribio al guardar.
        metadata: datos estructurados que la pantalla muestra (roles anteriores
            y nuevos, nombre de archivo, etc.).

    Returns:
        La entrada creada.
    """
    project_ref = _project_ref(project)
    if target_id is None and target_type == 'Project':
        target_id = project_ref.pk

    return ProjectHistory.objects.create(
        project=project_ref,
        event_type=event_type,
        user=user,
        project_commit=project_commit,
        recorded_at=recorded_at or timezone.now(),
        message=message,
        justification=justification,
        target_type=target_type or '',
        target_id=_str_id(target_id),
        metadata=metadata,
    )


# Cuánto entra en `ProjectCommitChange.entity_name`, en caracteres y en bytes.
# El tope en bytes es el de una entrada del índice (entity_type, entity_name) en
# PostgreSQL, que ronda los 2.700: una IRI con caracteres no ASCII ocupa más
# bytes que caracteres.
ENTITY_NAME_MAX_CHARS = 1000
ENTITY_NAME_MAX_BYTES = 2000


def fit_entity_name(name):
    """El nombre de la entidad de un cambio, recortado a lo que entra en la columna.

    Es lo que se muestra y se busca, no la identidad del cambio —esa es
    `canonical_axiom`—, así que recortar una IRI enorme no pierde nada que haga
    falta para componer o restaurar. Sin recortar, una sola fila que no entra
    hace fallar el guardado entero.

    Args:
        name: el nombre o la IRI, o None.

    Returns:
        El texto, de a lo sumo ENTITY_NAME_MAX_CHARS caracteres y
        ENTITY_NAME_MAX_BYTES bytes en UTF-8.
    """
    text = (name or '')[:ENTITY_NAME_MAX_CHARS]
    # Cortar los bytes puede partir un carácter de varios bytes: `ignore`
    # descarta esa mitad suelta.
    return text.encode('utf-8')[:ENTITY_NAME_MAX_BYTES].decode('utf-8', 'ignore')


def record_full_commit(
    project_commit,
    project: 'Project | int',
    message: str,
    changes: list[dict],
    committed_at=None,
    *,
    user: 'AbstractBaseUser | None' = None,
    justification: str = '',
    event_type: str = ProjectHistory.EventType.COMMIT,
    metadata: dict | None = None,
) -> ProjectHistory:
    """Escribe un commit entero: la entrada de historial y todos sus cambios.

    A diferencia de `record_project_history`, el commit es obligatorio: una fila
    de `ProjectCommitChange` describe un axioma que entro o salio del archivo,
    y eso solo tiene sentido colgado de un commit real.

    Todo va en una transaccion y los cambios se escriben en lote, asi que un
    commit queda con sus filas o sin ninguna, nunca a medias.

    Args:
        project_commit: el ProjectCommit recien creado. Obligatorio.
        project: proyecto al que pertenece, o su PK.
        message: texto corto del evento.
        changes: los cambios, cada uno un dict con
            `change_type` (valor de `ProjectCommitChange.ChangeType`),
            `entity_type`, `entity_name`, y opcionalmente `value` —como se
            presento el cambio— y `canonical_axiom` —el axioma en forma
            canonica, que es su identidad, vacio cuando el cambio no es un
            axioma—.
        committed_at: cuando fue. Por defecto, ahora.
        user: quien lo hizo.
        justification: lo que la persona escribio al guardar.
        event_type: por defecto `COMMIT`. Una restauracion usa
            `ONTOLOGY_REVERTED`, para que en el historial se vea que ese punto
            no es trabajo nuevo.
        metadata: datos estructurados del commit para la pantalla (p. ej. de
            qué enriquecimiento salieron los cambios sugeridos por la API).

    Returns:
        La entrada de historial creada, con sus cambios ya colgados.

    Raises:
        ValueError: si no se pasa `project_commit`.

    Ejemplo::

        record_full_commit(
            project_commit=commit,
            project=project,
            message='Agrega clase Animal',
            changes=[
                {
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': 'OntologyClass',
                    'entity_name': 'Animal',
                    'value': {'label': 'Animal', 'parent': 'Thing'},
                },
            ],
            user=request.user,
            justification='Ticket #42',
        )
    """
    if project_commit is None:
        raise ValueError('record_full_commit requiere un project_commit.')

    with transaction.atomic():
        history = record_project_history(
            project,
            event_type,
            message,
            recorded_at=committed_at,
            project_commit=project_commit,
            user=user,
            justification=justification,
            metadata=metadata,
        )

        def build(change, parent=None):
            return ProjectCommitChange(
                project_history=history,
                change_type=change['change_type'],
                entity_type=change['entity_type'],
                entity_name=fit_entity_name(change['entity_name']),
                value=change.get('value'),
                canonical_axiom=change.get('canonical_axiom') or '',
                parent=parent,
            )

        # Primero las filas de las operaciones, que las demás necesitan su id
        # para colgarse. Cada lote es un solo INSERT: un cambio de espacio de
        # nombres son cientos de filas.
        groups = [change for change in changes if change.get('is_group')]
        group_rows = [build(change) for change in groups]
        if group_rows:
            ProjectCommitChange.objects.bulk_create(group_rows)
        row_of = {id(change): row for change, row in zip(groups, group_rows)}

        change_objects = [
            build(change, row_of.get(id(change.get('parent'))))
            for change in changes
            if not change.get('is_group')
        ]
        if change_objects:
            ProjectCommitChange.objects.bulk_create(change_objects)

    return history


def record_version_event(
    version,
    event_type: str,
    message: str,
    *,
    user: 'AbstractBaseUser | None' = None,
    metadata: dict | None = None,
    justification: str = '',
) -> ProjectHistory:
    """Registra un evento del ciclo de vida de una versión.

    Args:
        version: ProjectVersion afectada.
        event_type: valor de ProjectHistory.EventType.
        message: mensaje corto del evento.
        user: usuario que lo originó.
        metadata: datos estructurados para mostrar en el historial.
        justification: lo que la persona escribió al solicitar o aprobar.

    Returns:
        La entrada de historial creada.
    """
    return record_project_history(
        version.project,
        event_type,
        message,
        target_type='ProjectVersion',
        target_id=version.pk,
        user=user,
        metadata=metadata,
        justification=justification,
    )


# ---------------------------------------------------------------------------
# Consultas de auditoría
# ---------------------------------------------------------------------------


def get_user_activity(user: 'AbstractBaseUser'):
    """Todo lo que hizo un usuario, segun el registro forense.

    Args:
        user: usuario cuya actividad se busca.

    Returns:
        QuerySet de AuditLog, del mas reciente al mas antiguo, con el usuario
        ya cargado para no consultarlo fila por fila.
    """
    return AuditLog.objects.filter(user=user).select_related('user')


