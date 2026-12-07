"""Forma JSON de las entradas de auditoría.

Definida acá y no en cada vista para que `projects` y `audit` devuelvan lo
mismo.
"""

from collections import Counter

from accounts.profile_images import profile_image_url
from accounts.retirement import RETIRED_LABEL, is_retired
from core.ontology_entities import OntologyEntityType

# En el listado se recortan los cambios: un commit de una sesión larga puede
# traer cientos, y una página de 25 entradas se volvería enorme.
CHANGES_PREVIEW = 5


def display_name(user):
    """Nombre con el que se muestra a un usuario.

    Args:
        user: instancia de usuario, o None si la acción fue del sistema.

    Returns:
        El nombre completo; el nombre de usuario si no lo cargó, y 'sistema'
        si no hay usuario. Una cuenta dada de baja lo dice: "Ana López
        (Usuario eliminado)".
    """
    if user is None:
        return 'sistema'
    name = user.get_full_name().strip()
    if is_retired(user):
        return f'{name} ({RETIRED_LABEL})' if name else RETIRED_LABEL
    return name or user.get_username()


def display_name_and_email(user):
    """Nombre y email de alguien, para dejar constancia de quién era.

    Args:
        user: la cuenta.

    Returns:
        "Ana López - ana@ejemplo.com", o solo el nombre si no tiene email.
    """
    name = display_name(user)
    return f'{name} - {user.email}' if user.email else name


def commit_change_payload(change, children_count=0):
    """Serializa un cambio individual de un commit.

    Args:
        change: ProjectCommitChange.
        children_count: cuántos cambios cuelgan de él. Solo la fila de una
            operación tiene: un cambio de espacio de nombres, una fusión.

    Returns:
        dict serializable.
    """
    # El tipo del axioma, que no siempre es `entity_type`: crear una clase se
    # audita como "Clase", pero el axioma es una declaración.
    axiom_type = (change.value or {}).get('type') or ''
    axiom_type_label = (
        OntologyEntityType(axiom_type).label
        if axiom_type in OntologyEntityType.values else ''
    )

    return {
        # Para pedir los cambios de una operación, que se ven aparte.
        'id': change.id,
        'children_count': children_count,
        'axiom_type': axiom_type,
        'axiom_type_label': axiom_type_label,
        'change_type': change.change_type,
        'entity_type': change.entity_type,
        # El nombre para mostrar. El valor es un código —`OntologyClass`,
        # `SubClassOf`— y la pantalla lo mostraba así, en inglés y pegado.
        'entity_type_label': change.get_entity_type_display(),
        'entity_name': change.entity_name,
        'canonical_axiom': change.canonical_axiom,
        'value': change.value,
    }


def _commit_ontology_payload(commit):
    """De qué ontología es un guardado, y cómo está hoy.

    El archivo de un guardado es el nombre que tenía entonces. La pantalla
    necesita saber además si esa ontología sigue en el proyecto y cómo se llama
    ahora: un guardado de una eliminada se restaura recuperándola.

    Args:
        commit: el ProjectCommit, con su ontología ya cargada.

    Returns:
        `{"id", "file_at_commit", "filename", "deleted"}`. Sin ontología
        conocida, `id` es None y el nombre es el del guardado.
    """
    ontology = commit.ontology
    return {
        'id': commit.ontology_id,
        'file_at_commit': commit.ontology_file,
        'filename': ontology.filename if ontology is not None else commit.ontology_file,
        'deleted': ontology.is_deleted if ontology is not None else False,
    }


def history_payload(entry, *, preview=None):
    """Serializa una entrada del historial con sus cambios.

    Args:
        entry: ProjectHistory con `changes` precargados.
        preview: máximo de cambios a incluir; None los incluye todos.

    Returns:
        dict serializable. `changes_count` es siempre el total real, aunque
        `changes` venga recortado.

    Solo van los cambios de primer nivel. Los que forman parte de una operación
    —los cientos de renombres de un cambio de espacio de nombres— se cuentan en
    su fila y se piden aparte: listados acá taparían lo que se hizo.
    """
    every = list(entry.changes.all())
    children = Counter(change.parent_id for change in every if change.parent_id)
    changes = [change for change in every if change.parent_id is None]
    shown = changes if preview is None else changes[:preview]

    return {
        'id': entry.id,
        'event_type': entry.event_type,
        'event_label': entry.get_event_type_display(),
        'message': entry.message,
        'justification': entry.justification,
        'recorded_at': entry.recorded_at.isoformat(),
        'user_id': entry.user_id,
        'username': entry.user.get_username() if entry.user_id else None,
        'user_display': display_name(entry.user if entry.user_id else None),
        'user_profile_image_url': profile_image_url(entry.user) if entry.user_id else None,
        # El hash es interno: identifica el guardado en git y sirve para
        # rastrearlo, pero al usuario final no le dice nada. La etiqueta v0.x es
        # lo que se muestra; el hash queda disponible para quien lo necesite.
        # El id del guardado, que es por donde se lo restaura.
        'commit_id': entry.project_commit_id,
        'commit_hash': entry.project_commit.commit_hash if entry.project_commit_id else None,
        'commit_label': entry.project_commit.label if entry.project_commit_id else None,
        'ontology': _commit_ontology_payload(entry.project_commit) if entry.project_commit_id else None,
        'target_type': entry.target_type,
        'target_id': entry.target_id,
        'metadata': entry.metadata,
        'changes_count': len(changes),
        'changes': [
            commit_change_payload(change, children.get(change.id, 0)) for change in shown
        ],
    }


def entity_change_payload(change):
    """Un cambio del historial de una entidad.

    Parte del mismo de la auditoría, con los nombres del tipo de cambio, para
    que el editor lo dibuje en la misma tabla: el mismo cambio no tiene que
    leerse distinto según dónde se lo mire.

    Args:
        change: ProjectCommitChange.

    Returns:
        dict serializable.
    """
    value = change.value or {}
    parent = change.parent if change.parent_id else None

    return {
        **commit_change_payload(change),
        'manchester': value.get('manchester') or '',
        # Solo los lleva un renombre, que no tiene axioma que mostrar: lo que
        # hay que decir son los dos nombres.
        'old_iri': value.get('old_iri') or '',
        'new_iri': value.get('new_iri') or '',
        # El valor entero, para dibujarlo como la auditoría: sujeto, relación
        # y objeto, o lo que había antes y lo que quedó.
        'value': value,
        # La operación de la que fue parte, si quedó suelta: un renombre por
        # un cambio de espacio de nombres.
        'operation': (parent.value or {}).get('type', '') if parent else '',
    }


def entity_history_entry_payload(entry, changes, changes_count):
    """Un guardado con los cambios que le tocaron a la entidad.

    Args:
        entry: ProjectHistory con `project_commit` y `user` precargados.
        changes: los cambios a adelantar, ya recortados.
        changes_count: cuántos hay en total en este guardado, para poder
            ofrecer el resto sin mentir el número.

    Returns:
        dict serializable.
    """
    commit = entry.project_commit if entry.project_commit_id else None

    return {
        'history_id': entry.id,
        'recorded_at': entry.recorded_at.isoformat(),
        'user_display': display_name(entry.user if entry.user_id else None),
        'event_type': entry.event_type,
        'event_label': entry.get_event_type_display(),
        'message': entry.message,
        # Lo que escribió quien guardó. `message` es el asunto que arma el
        # sistema ("Guardar pizza.owl") y al lado de la entidad no dice nada.
        'justification': entry.justification,
        'commit_label': commit.label if commit else '',
        'commit_id': commit.id if commit else None,
        # Los prefijos del documento al guardar, para abreviar sus IRIs aunque
        # hoy esté cargada otra ontología. Null en las entradas de antes.
        'document': (entry.metadata or {}).get('document'),
        'changes_count': changes_count,
        'changes': [entity_change_payload(change) for change in changes],
    }
