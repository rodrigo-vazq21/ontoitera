"""Qué cambió entre dos puntos, según la auditoría en vez de las ontologías.

Restaurar necesita saber qué axiomas se mueven. La forma directa es abrir las
dos versiones del archivo y comparar sus conjuntos de axiomas, que es lo que
hace `editor.utils.diff_files`: correcto siempre, y sobre una ontología grande
son casi diez segundos y unos 750 MB mientras dura.

Pero eso ya está registrado. Cada commit dejó en la auditoría qué axiomas
entraron y cuáles salieron, y cada uno con su forma canónica, que es una
identidad estable. Componer esas filas —cancelando lo que entró y volvió a
salir— da la misma respuesta leyendo la base, sin abrir una sola ontología.

**Lo que hace que esto sea confiable y no un atajo** es que se verifica antes de
usarlo. La auditoría es un registro derivado: compone bien mientras cubra todos
los commits del rango. Si alguno no tiene filas —alguien commiteó en el
repositorio por fuera de la aplicación, o es historia anterior a que se
registraran los axiomas— esta función devuelve None y quien llama cae al camino
lento. Preferir eso a adivinar es la diferencia entre una respuesta más rápida y
una respuesta equivocada que nadie nota.
"""

import re

from audit.models import ProjectCommitChange, ProjectHistory
from core.ontology_entities import OntologyEntityType

from . import repository


def diff_from_audit(project, commit, filename):
    """El diff de volver `filename` al estado de `commit`, desde la auditoría.

    Mismo formato que `editor.utils.diff_files`, para que del otro lado dé lo
    mismo de dónde salió.

    Args:
        project: proyecto al que pertenece el archivo.
        commit: ProjectCommit al que se quiere volver.
        filename: el .owl que se restaura.

    Returns:
        El diff, o None si la auditoría no cubre el rango y hay que calcularlo
        abriendo las ontologías.
    """
    histories = _covered_histories(project, commit)
    if histories is None:
        return None

    changes = _changes_for_file(histories, filename, commit.ontology_id)
    if changes is None:
        return None

    return _compose(changes)


def _covered_histories(project, commit):
    """Las entradas de historial de todos los commits entre `commit` y HEAD.

    Devuelve None si falta alguna, que es la señal de que no se puede componer.
    El orden es el de git, del más viejo al más nuevo, porque cancelar depende
    del orden: un axioma que entró y después salió no es lo mismo que al revés.
    
    Args:
        project: proyecto consultado.
        commit: el ProjectCommit al que se quiere volver.

    Returns:
        Lista de ProjectHistory en el orden de git, vacia si ya estamos en ese
        punto, o None si a algun commit del rango le falta la auditoria.
    """
    hashes = repository.commits_since(project, commit.commit_hash)
    if not hashes:
        # Ya estamos en ese punto: no hay nada que deshacer.
        return []

    # Obtengo las entradas de historial para cada commit hash.
    by_hash = {
        history.project_commit.commit_hash: history
        for history in ProjectHistory.objects
        .filter(project_commit__commit_hash__in=hashes)
        .select_related('project_commit')
    }

    histories = []
    for commit_hash in hashes:
        history = by_hash.get(commit_hash)
        if history is None:
            # Un commit sin auditoría. Componer sin él daría un estado que no
            # es, y peor: uno plausible.
            return None
        histories.append(history)

    return histories


def _changes_for_file(histories, filename, ontology_id=None):
    """Las filas de cambio de esos commits que son de esa ontología.

    Devuelve None cuando algo no se puede componer: un commit que tocó el
    archivo y no dejó ninguna fila, o una fila sin forma canónica, que es lo
    mismo que decir sin identidad. Así quedan afuera, sin adivinar, la
    eliminación de la ontología y su vuelta: no describen axiomas sino que el
    archivo entero se fue o volvió.

    Args:
        histories: las entradas de historial del rango, ya verificadas.
        filename: el .owl que se restaura. Junta los commits cuando no se sabe
            de qué ontología son.
        ontology_id: la ontología que se restaura. Si viene, junta los commits
            por ella y no por el nombre, que puede haber cambiado en el medio.

    Returns:
        Las filas de cambio en orden cronologico, vacia si ninguno de los
        commits toco el archivo, o None si alguna no se puede componer.
    """
    # Solo me interesan los commits que tocaron el archivo.
    relevant = [
        history for history in histories
        if history.project_commit is not None
        and (
            history.project_commit.ontology_id == ontology_id
            if ontology_id is not None
            else history.project_commit.ontology_file == filename
        )
    ]
    if not relevant:
        # Ninguno de los commits del rango tocó este archivo (filename), así 
        # que quedó como estaba. No hay cambios.
        return []

    # Obtengo todas las filas de cambio de esos commits, en orden cronológico.
    changes = list(
        ProjectCommitChange.objects
        .filter(project_history__in=relevant)
        .order_by('project_history__recorded_at', 'id')
    )

    # Verifico que todos los commits relevantes tengan filas de cambio. Si falta
    # alguna, no se puede componer.
    with_changes = {change.project_history_id for change in changes}
    if any(history.pk not in with_changes for history in relevant):
        return None

    # La fila de una operación —un cambio de espacio de nombres, una fusión— no
    # describe ningún cambio: junta a sus hijas, que son las filas de siempre y
    # están en esta misma lista. Componerla las contaría dos veces.
    changes = [change for change in changes if not change.is_group]

    # Renombrar el archivo no mueve ningún axioma: el contenido es el mismo con
    # otro nombre. Tampoco es un renombre de entidad, que `_compose` aplicaría
    # como substitución de IRIs.
    changes = [
        change for change in changes
        if not (
            change.change_type == ProjectCommitChange.ChangeType.RENAMED
            and change.entity_type == OntologyEntityType.ONTOLOGY_FILE
        )
    ]

    for change in changes:
        if change.change_type == ProjectCommitChange.ChangeType.RENAMED:
            # Un renombre no describe un axioma sino una substitución sobre
            # todos los que mencionan la entidad, así que no tiene forma
            # canónica por diseño. Se compone aparte, en `_compose`.
            continue
        if not change.canonical_axiom:
            # Si no tiene forma canónica, no tiene identidad estable. No se puede componer.
            return None

    return changes


# Una IRI escrita entre ángulos, como la escriben la forma canónica y el
# Manchester con IRIs enteras. Con espacios: una IRI válida no los lleva, pero la
# OWL API acepta las que sí, y hay archivos que las traen. Lo que no es una IRI
# —`<b>` en el HTML de un comentario— no está en el lote y queda como estaba.
_BRACKETED_IRI = re.compile(r'<([^<>]*)>')


def _substitute(text, renames):
    """El mismo texto hablando de las IRIs nuevas.

    La forma canónica escribe las IRIs enteras entre ángulos, así que la
    substitución es exacta: `<a>` no puede confundirse con `<ab>`. Todas las
    del lote en una sola pasada por el texto, y no una pasada por renombre:
    deshacer un cambio de espacio de nombres son miles.

    Args:
        text: el texto.
        renames: IRI vieja -> IRI nueva.

    Returns:
        El texto reescrito.
    """
    if not text:
        return text
    return _BRACKETED_IRI.sub(
        lambda match: f'<{renames.get(match.group(1), match.group(1))}>', text)


def _substitute_parts(parts, renames):
    """El sujeto, la relación y el objeto de un axioma, con las IRIs nuevas.

    Ahí la IRI aparece suelta, como valor de `"iri"`, y entre ángulos adentro
    del texto de una expresión. Las dos formas son exactas: un valor se
    reemplaza solo si es la IRI entera.

    Args:
        parts: el `sro` de la fila, o None si es anterior a que existiera.
        renames: IRI vieja -> IRI nueva.

    Returns:
        Las partes reescritas, o None si no había.
    """
    if not parts:
        return parts

    def rewrite(value):
        if isinstance(value, str):
            return renames[value] if value in renames else _substitute(value, renames)
        if isinstance(value, list):
            return [rewrite(item) for item in value]
        if isinstance(value, dict):
            return {rewrite(key): rewrite(item) for key, item in value.items()}
        return value

    return rewrite(parts)


def _rename_net(net, renames):
    """Reescribe lo acumulado para que hable de las IRIs nuevas.

    Desde el renombre en adelante la ontología llama `new_iri` a lo que antes
    era `old_iri`, y las filas que vengan después van a usar ese nombre. Si lo
    acumulado siguiera con el viejo, dejaría de cancelar contra ellas: un axioma
    que entró antes del renombre y salió después figuraría como dos cambios
    distintos en vez de anularse.

    Args:
        net: lo acumulado hasta ahora.
        renames: IRI vieja -> IRI nueva, un lote de renombres seguidos. Ninguna
            nueva es vieja de otro del lote, así que aplicarlos juntos da lo
            mismo que de a uno.

    Returns:
        El acumulado reescrito, o None si dos entradas colapsaron en una. Eso
        significa que la substitución no es inyectiva —una fusión—, y ahí no hay
        una respuesta única: quien llama cae al camino lento, que siempre sabe.
    """
    rewritten = {}
    for key, (added, change, canonical, manchester, parts) in net.items():
        substituted = _substitute(key, renames)
        if substituted in rewritten:
            return None
        rewritten[substituted] = (
            added,
            change,
            _substitute(canonical, renames),
            _substitute(manchester, renames),
            _substitute_parts(parts, renames),
        )
    return rewritten


class _RenameChain:
    """Los renombres compuestos: con qué IRI arrancó cada entidad y cómo se llama ahora.

    `a → b` seguido de `b → c` es `a → c`: `b` no es un estado al que alguien
    pueda volver. Y si la cadena vuelve al origen, la entrada desaparece.

    Lleva también el índice al revés, de la IRI actual a la de origen: para
    componer hay que encontrar la cadena que termina en la IRI que se renombra,
    y buscarla recorriendo era cuadrático en un cambio de espacio de nombres.
    """

    def __init__(self):
        self.current = {}
        self._origin = {}

    def add(self, old_iri, new_iri):
        """Compone un renombre con los anteriores.

        Args:
            old_iri: la IRI que tenía.
            new_iri: la que pasa a tener.
        """
        origin = self._origin.pop(old_iri, old_iri)
        previous = self.current.pop(origin, None)
        if previous is not None:
            self._origin.pop(previous, None)
        if origin != new_iri:
            self.current[origin] = new_iri
            self._origin[new_iri] = origin


def _compose(changes):
    """Cancela las filas y arma el diff de la vuelta atrás.

    Cancelar es lo mismo que hace el diario del gateway dentro de una sesión,
    solo que a través de commits: un axioma que entró en uno y salió en otro deja
    el archivo como estaba, y no tiene que figurar.

    Eso funciona porque **un axioma es un valor**: dos formas canónicas iguales
    son el mismo axioma. Un renombre no lo es —es una substitución que reescribe
    qué significan las claves de todo lo que venga después—, así que se lo trata
    aparte: reescribe lo acumulado y se compone en su propia cadena.

    Después se invierte, porque lo que se compuso es el camino de ida. Lo que se
    agregó desde entonces es lo que hay que sacar para volver, y lo que se
    eliminó es lo que vuelve. Los renombres también: se emiten al revés.

    El resultado es **ordenado**: primero los axiomas y recién después los
    renombres. Al revés, una entidad renombrada podría chocar con otra que
    todavía no se quitó.

    Ante cualquier caso que no sepa componer devuelve None, y quien llama cae al
    camino lento —abrir las dos ontologías—, que cuesta segundos pero acierta
    siempre. Una respuesta lenta es mejor que una equivocada que nadie nota.

    Args:
        changes: las filas de cambio del rango, en orden cronologico.

    Returns:
        El diff con la misma forma que el del gateway, mas `source` en
        `"audit"`, o None si no se pudo componer.
    """
    net = {}
    chain = _RenameChain()
    # Los renombres seguidos se juntan y reescriben lo acumulado de una sola
    # pasada: un cambio de espacio de nombres son miles de filas seguidas, y de
    # a una cada fila reescribía todo lo acumulado.
    batch = {}
    batch_targets = set()

    for change in changes:
        if change.change_type == ProjectCommitChange.ChangeType.RENAMED:
            value = change.value or {}
            old_iri = value.get('old_iri') or ''
            new_iri = value.get('new_iri') or ''
            if not old_iri or not new_iri:
                # Una fila de renombre sin sus dos extremos no se puede aplicar.
                return None

            # Encadenado con uno del lote (`a → b` y después `b → c`), o la
            # misma IRI dos veces: juntos no darían lo mismo que de a uno, así
            # que lo anterior se aplica primero.
            if old_iri in batch_targets or old_iri in batch:
                net = _rename_net(net, batch)
                if net is None:
                    return None
                batch, batch_targets = {}, set()
            batch[old_iri] = new_iri
            batch_targets.add(new_iri)
            chain.add(old_iri, new_iri)
            continue

        if batch:
            net = _rename_net(net, batch)
            if net is None:
                return None
            batch, batch_targets = {}, set()

        key = change.canonical_axiom
        added = change.change_type == ProjectCommitChange.ChangeType.ADDED
        opposite = net.get(key)

        if opposite is not None and opposite[0] != added:
            del net[key]
        else:
            value = change.value or {}
            net[key] = (added, change, key, value.get('manchester') or '', value.get('sro'))

    if batch:
        net = _rename_net(net, batch)
        if net is None:
            return None

    # De ida entraron; para volver, salen. Y al revés.
    comes_back = [entry for entry in net.values() if not entry[0]]
    goes_away = [entry for entry in net.values() if entry[0]]

    return {
        'added_total': len(comes_back),
        'removed_total': len(goes_away),
        'added': [_row(entry) for entry in comes_back],
        'removed': [_row(entry) for entry in goes_away],
        # De ida se llamo `new_iri`; para volver hay que devolverle el nombre
        # con el que arranco.
        'renames': [
            {'old_iri': current, 'new_iri': origin}
            for origin, current in chain.current.items()
        ],
        'truncated': False,
        # Para poder distinguirlo del que sale del gateway cuando algo no cuadra.
        'source': 'audit',
    }


def _row(entry):
    """Una fila de auditoría con la forma que tiene una del gateway.

    Del otro lado se describe y se muestra con el mismo código venga de donde
    venga, así que lo que se guardó tiene que poder volver a esa forma.

    Args:
        entry: la entrada acumulada,
            `(added, change, canonical, manchester, sro)`. El texto y las
            partes viajan aparte del `change` porque un renombre posterior los
            reescribe: el axioma que se guardó decía `Pizza` y ahora la entidad
            se llama `Pizzeta`.

    Returns:
        Dict con la forma de una fila de diff. `logic` y `category` van vacios:
        son de presentacion y no se guardan. `sro` va si la fila lo tenía: sin
        él, la restauración se auditaba con la vista vieja, sin sujeto,
        relación ni objeto.
    """
    _, change, canonical, manchester, parts = entry
    value = change.value or {}

    row = {
        'typeId': value.get('type') or '',
        'category': '',
        'editor': value.get('editor') or 'manchester',
        'logic': '',
        'manchester': manchester,
        'canonical': canonical,
        'fields': value.get('fields') or {},
        'subject': change.entity_name,
        'subjectKind': change.entity_type,
    }
    if parts:
        row['sro'] = parts
    return row
