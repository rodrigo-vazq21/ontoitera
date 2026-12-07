"""Cómo se describe en la auditoría un axioma que entró o salió.

La auditoría registra estados: lo que se guarda es el conjunto de axiomas 
que efectivamente cambió, venga de una sesión de edición o de una restauración.
"""

import re

from audit.models import ProjectCommitChange
from core.ontology_entities import OntologyEntityType

from . import utils as owl_utils


ChangeType = ProjectCommitChange.ChangeType


def _change(change_type, entity_type, entity_name, value=None, canonical=''):
    return {
        'change_type': change_type,
        'entity_type': entity_type,
        'entity_name': entity_name or '',
        'value': value,
        'canonical_axiom': canonical,
    }


# Los valores de OntologyEntityType son nombres de axiomas OWL, así que los
# `type` que el editor de axiomas ya tiene en el catálogo coinciden literalmente.
_KNOWN_AXIOM_TYPES = set(OntologyEntityType.values)


def _axiom_entity_type(type_id):
    """Valor de OntologyEntityType para un `type` del editor de axiomas.

    Args:
        type_id: id del tipo de axioma (p. ej. 'SubClassOf', 'HasKey').

    Returns:
        El valor propio si el catálogo lo tiene, o AXIOM si no.
    """
    return type_id if type_id in _KNOWN_AXIOM_TYPES else OntologyEntityType.AXIOM


def _axiom_subject(type_id, fields):
    """Valor del campo que hace de sujeto del axioma.

    Args:
        type_id: id del tipo de axioma.
        fields: campos estructurados que mandó el cliente.

    Returns:
        El primer campo con valor entre los que `editor/utils.py` declara para
        ese tipo, como texto. Cadena vacía si ninguno vino cargado.
    """
    for field in owl_utils.axiom_subject_fields(type_id):
        value = fields.get(field)
        if value:
            # Los axiomas de N miembros (DisjointClasses, HasKey) mandan lista:
            # de verdad, o como texto separado por comas, que es como la manda
            # el editor estructurado. El sujeto es el primero.
            first = value[0] if isinstance(value, list) else str(value).split(',')[0]
            return str(first).strip()
    return ''


# Palabras con las que arranca un frame Manchester. Se exige el espacio despues
# de los dos puntos para no confundirlas con un nombre con prefijo (`pizza:X`).
_MANCHESTER_FRAME = re.compile(
    r'^\s*(Class|ObjectProperty|DataProperty|AnnotationProperty|Individual|Datatype)\s*:\s+'
)
_MANCHESTER_IRI = re.compile(r'<([^>]+)>')


def _manchester_subject(expression):
    """Entidad sobre la que trata una expresión Manchester.

    Un frame Manchester nombra primero su sujeto (`Class: <IRI> SubClassOf: …`),
    así que alcanza con quedarse con lo primero que nombra. Sin esto el nombre
    de la entidad sería la expresión entera, que no es una entidad y rompe tanto
    la búsqueda como las columnas que esperan una IRI.

    Args:
        expression: texto Manchester tal como lo mandó el cliente.

    Returns:
        La IRI del sujeto, o su nombre si la expresión no usa IRIs entre
        ángulos. Cadena vacía si no se reconoce nada.
    """
    if not expression:
        return ''

    body = _MANCHESTER_FRAME.sub('', expression, count=1)
    iri = _MANCHESTER_IRI.search(body)
    if iri is not None:
        return iri.group(1)

    tokens = body.split()
    return tokens[0] if tokens else ''


def _row_fields(row):
    """Qué entidad toca una fila del diff y con qué valor.

    Args:
        row: fila de `added` o `removed`, tal como la manda el gateway.

    Returns:
        (entity_type, entity_name, value, canonical).
    """
    type_id = row.get('typeId') or ''
    editor = row.get('editor') or 'manchester'
    manchester = row.get('manchester') or ''
    fields = row.get('fields') or {}
    # El gateway resuelve el sujeto de lo que `fields` no cubre. El Manchester
    # ya no sirve para sacarlo: va con nombres visibles, y la auditoría necesita
    # la IRI para identificar la entidad.
    subject = row.get('subject') or ''

    # El Manchester va siempre, aunque el axioma tenga campos estructurados: es
    # lo único legible que queda para mostrar una restauración cuyo diff se
    # compone desde la auditoría en vez de abrir las dos ontologías.
    #
    # Se guarda la versión con las IRIs enteras y no la de nombres visibles.
    # Guardando los nombres, el texto quedaba congelado con el modo de nombre que
    # estaba puesto al ocurrir el cambio: el historial mostraba `BaseDaPizza`
    # mientras el árbol, con el mismo modo, mostraba `PizzaBase`. Con las IRIs el
    # nombre se resuelve al dibujar y toda la aplicación dice lo mismo.
    #
    # Las filas ya guardadas tienen la forma vieja; no hay de dónde sacarles la
    # IRI, así que siguen mostrando el nombre de su momento. Quien las muestra
    # tolera las dos: acortar un texto sin IRIs no lo toca.
    value = {
        'type': type_id,
        'editor': editor,
        'manchester': row.get('manchesterIris') or manchester,
    }
    # Las anotaciones del axioma, si tiene. Sin ellas, anotar un axioma quedaba
    # como una baja y un alta con el mismo texto, y no se veía qué había cambiado.
    if row.get('annotations'):
        value['annotations'] = row['annotations']
    # El axioma como sujeto, relación y objeto, que es como lo muestra la
    # auditoría. Las filas anteriores no lo tienen y se muestran como antes.
    if row.get('sro'):
        value['sro'] = row['sro']

    if editor == 'manchester':
        name = subject or _manchester_subject(manchester) or type_id
    else:
        value['fields'] = fields
        name = (_axiom_subject(type_id, fields) or subject
                or _manchester_subject(manchester))

    return (
        # Crear una clase se audita como una clase y no como "Axiom".
        row.get('subjectKind') or _axiom_entity_type(type_id),
        name or type_id,
        value,
        # La identidad del axioma, que es otra cosa que su presentación.
        row.get('canonical') or '',
    )


def _rename_change(rename):
    """La fila de auditoría de un renombre.

    No lleva `canonical_axiom` porque no describe un axioma: describe una
    substitución sobre todos los que mencionan la entidad. Quien compone un
    revert leyendo la auditoría la saltea por eso mismo —no hay identidad de
    axioma con la cual cancelar— y trabaja con las filas literales, que sí son
    valores.

    Args:
        rename: `{"old_iri": ..., "new_iri": ..., "kind": ...}` tal como lo
            manda el gateway. `kind` es el tipo de la entidad.

    Returns:
        Un dict listo para `audit.utils.record_full_commit`.
    """
    old_iri = rename.get('old_iri') or ''
    new_iri = rename.get('new_iri') or ''

    return _change(
        ChangeType.RENAMED,
        # El gateway lo pregunta a la IRI nueva, que es donde está la entidad
        # cuando se arma la auditoría: renombrar no le cambia el tipo. Si no
        # lo sabe —una propiedad de anotación no tiene valor propio— queda
        # como entidad genérica, que es lo que es, y no vacío.
        rename.get('kind') or OntologyEntityType.ENTITY,
        # La entidad es la que quedó: es la que existe y la que se puede buscar.
        new_iri,
        {'type': 'Rename', 'editor': 'rename',
         'old_iri': old_iri, 'new_iri': new_iri},
        '',
    )


# Cómo se llama en pantalla cada dato de la cabecera.
_HEADER_LABELS = {
    'ontology_iri': 'IRI de la ontología',
    'version_iri': 'IRI de versión',
    'annotation': 'Anotación de la ontología',
    'import': 'Import',
    'prefix': 'Prefijo',
}


def _header_change(row):
    """La fila de auditoría de un cambio en la cabecera del documento.

    La cabecera no son axiomas —la IRI de la ontología, la de versión y sus
    anotaciones— así que no lleva `canonical_axiom`: no hay identidad de axioma
    con la cual cancelarla al componer un revert.

    La IRI y la versión son un único valor, así que cambiarlas es `MODIFIED`.
    Las anotaciones y los imports son conjuntos: entran y salen, y editar uno
    llega como una baja y un alta, igual que editar un axioma. Un prefijo que
    conserva el nombre y cambia a dónde apunta llega con los dos lados, y es
    `MODIFIED`: es un nombre con un valor, no un elemento de un conjunto.

    Args:
        row: `{"kind": ..., "before": ..., "after": ...}` del gateway.

    Returns:
        Un dict listo para `audit.utils.record_full_commit`.
    """
    kind = row.get('kind') or ''
    before = row.get('before') or ''
    after = row.get('after') or ''

    if kind in ('annotation', 'import', 'prefix') and not (before and after):
        change_type = ChangeType.ADDED if after else ChangeType.DELETED
    else:
        change_type = ChangeType.MODIFIED

    return _change(
        change_type,
        # No es una entidad de la ontología sino el documento mismo.
        OntologyEntityType.ONTOLOGY_HEADER,
        _HEADER_LABELS.get(kind, kind),
        {'type': 'OntologyHeader', 'editor': 'header',
         'kind': kind, 'before': before, 'after': after},
        '',
    )


def changes_from_diff(diff):
    """Convierte el diff de axiomas del gateway en cambios de auditoría.

    Las dos fuentes entran por acá con la misma forma: el diario del gateway,
    que sabe qué axiomas entraron y salieron desde el último guardado, y el diff
    entre dos archivos, que es de donde sale la lista cuando se restaura un
    estado anterior. Cada fila trae los mismos campos que una entrada del
    listado de axiomas, así que se describe con los mismos ayudantes.

    Args:
        diff: dict con `added` y `removed`, tal como los devuelve el gateway.

    Cada axioma es una fila, tal como el diff lo cuenta. Se probó juntar una
    baja y un alta del mismo sujeto en una sola fila `MODIFIED` —cambiarle la
    etiqueta a una clase es sacar un axioma y poner otro— y se descartó después
    de usarlo: solo se podía juntar cuando no había ambigüedad, así que la misma
    clase de edición a veces daba una fila y a veces cuatro, y desde la pantalla
    no había forma de saber por qué. Confundía más de lo que ayudaba.

    La cabecera del documento —la IRI de la ontología, la de versión y sus
    anotaciones— tampoco son axiomas. El gateway las compara por foto y las
    manda en `header`.

    Un renombre no entra por acá como axiomas: el gateway lo anota aparte y de
    ahí sale **una** fila `RENAMED`. Sin eso, renombrar una clase con cuarenta
    menciones dejaba ochenta filas que no decían que había sido una sola
    operación.

    Una fusión sí entra axioma por axioma. No es una elección: renombrar sobre
    una IRI ocupada destruye qué axiomas eran de cuál, así que enumerar lo que
    se movió es lo único que permite volver atrás.

    Returns:
        Lista de dicts con change_type, entity_type, entity_name y el valor,
        lista para `audit.utils.record_full_commit`.
    """
    changes = []

    for rename in diff.get('renames') or []:
        changes.append(_rename_change(rename))

    for row in diff.get('header') or []:
        changes.append(_header_change(row))

    for row in diff.get('added') or []:
        entity_type, name, value, canonical = _row_fields(row)
        changes.append(_change(
            ChangeType.ADDED, entity_type, name, value, canonical))

    for row in diff.get('removed') or []:
        entity_type, name, value, canonical = _row_fields(row)
        changes.append(_change(
            ChangeType.DELETED, entity_type, name, value, canonical))

    groups = diff.get('groups')
    if groups is None:
        # El diff de una restauración armado desde la auditoría no trae
        # operaciones: no sale de un diario. Deshacer un cambio de espacio de
        # nombres eran cientos de renombres sueltos, cuando al hacerlo había
        # sido una fila.
        groups = inferred_namespace_groups(diff.get('renames') or [])
    return _with_groups(changes, groups)


def _namespace_of(iri):
    """El espacio de nombres de una IRI: hasta el último `#` o `/`, incluido."""
    cut = max(iri.rfind('#'), iri.rfind('/'))
    return iri[:cut + 1] if cut >= 0 else ''


def inferred_namespace_groups(renames):
    """Los cambios de espacio de nombres que se leen en unos renombres.

    Varios renombres que llevan del mismo espacio al mismo espacio conservando
    el nombre local son, para quien los mira, un cambio de espacio de nombres.
    Solo se usa cuando no hay diario que lo diga —una restauración—, y con al
    menos dos: un renombre solo es un renombre.

    Args:
        renames: los renombres del diff, con `old_iri` y `new_iri`.

    Returns:
        Grupos con la misma forma que los del gateway.
    """
    by_pair = {}
    for rename in renames:
        old_iri = rename.get('old_iri') or ''
        new_iri = rename.get('new_iri') or ''
        old_ns, new_ns = _namespace_of(old_iri), _namespace_of(new_iri)
        if old_ns and new_ns and old_ns != new_ns \
                and old_iri[len(old_ns):] == new_iri[len(new_ns):]:
            by_pair.setdefault((old_ns, new_ns), []).append(old_iri)
    return [
        {'kind': 'namespace', 'old_namespace': old_ns, 'new_namespace': new_ns,
         'renames': moved, 'prefixes': []}
        for (old_ns, new_ns), moved in by_pair.items()
        if len(moved) >= 2
    ]


def _namespace_group(group, changes):
    """La fila de un cambio de espacio de nombres y las que van adentro.

    Adentro van los renombres que solo cambiaron de espacio y los prefijos que
    lo siguieron. Un renombre que además cambió el nombre local quedó fuera
    del grupo en el gateway: es otro cambio, y se ve suelto.

    Returns:
        (la fila padre, sus hijas).
    """
    renamed = set(group.get('renames') or [])
    prefixes = {
        (row.get('before') or '', row.get('after') or '')
        for row in group.get('prefixes') or []
    }

    members = []
    for change in changes:
        value = change.get('value') or {}
        if value.get('type') == 'Rename' and value.get('old_iri') in renamed:
            members.append(change)
        elif (value.get('type') == 'OntologyHeader' and value.get('kind') == 'prefix'
              and (value.get('before') or '', value.get('after') or '') in prefixes):
            members.append(change)

    parent = _change(
        ChangeType.MODIFIED,
        OntologyEntityType.ONTOLOGY_HEADER,
        'Espacio de nombres',
        {'type': 'NamespaceChange', 'editor': 'namespace',
         'old_namespace': group.get('old_namespace') or '',
         'new_namespace': group.get('new_namespace') or '',
         'renamed': len(renamed)},
        '',
    )
    return parent, members


def _merge_group(group, changes):
    """La fila de una fusión y los axiomas que movió.

    Los axiomas se reconocen por su forma canónica, que es su identidad, y por
    el lado: uno que entró no es el mismo cambio que uno que salió aunque el
    texto coincida.

    Returns:
        (la fila padre, sus hijas).
    """
    added = set(group.get('added') or [])
    removed = set(group.get('removed') or [])

    members = []
    for change in changes:
        canonical = change.get('canonical_axiom')
        if not canonical:
            continue
        if ((change['change_type'] == ChangeType.ADDED and canonical in added)
                or (change['change_type'] == ChangeType.DELETED and canonical in removed)):
            members.append(change)

    old_iri = group.get('old_iri') or ''
    new_iri = group.get('new_iri') or ''
    parent = _change(
        ChangeType.MERGED,
        group.get('entity_kind') or OntologyEntityType.ENTITY,
        # Como un renombre: la entidad es la que quedó.
        new_iri,
        {'type': 'Merge', 'editor': 'merge',
         'old_iri': old_iri, 'new_iri': new_iri,
         'added': len(added), 'removed': len(removed)},
        '',
    )
    return parent, members


def _with_groups(changes, groups):
    """Cuelga de su operación los cambios que fueron parte de una.

    El gateway manda los cambios sueltos —de ellos depende poder restaurar— y
    aparte cuáles fueron una sola operación: un cambio de espacio de nombres,
    una fusión. Cada operación pasa a ser una fila, y sus cambios quedan
    marcados con `parent` para guardarse colgados de ella.

    El orden de los cambios no se toca: la restauración los compone en el
    orden en que se guardaron, y los renombres tienen que seguir antes que los
    axiomas. Las filas de las operaciones van primero porque no se componen.

    Args:
        changes: los cambios sueltos, en el orden en que se van a guardar.
        groups: las operaciones, como las manda el gateway en `groups`.

    Returns:
        Las filas de las operaciones seguidas de los cambios. Cada fila de
        operación lleva `is_group`; cada cambio que va adentro, `parent`.
    """
    parents = []
    for group in groups:
        kind = group.get('kind')
        if kind == 'namespace':
            parent, members = _namespace_group(group, changes)
        elif kind == 'merge':
            parent, members = _merge_group(group, changes)
        else:
            continue

        # Un cambio va en una sola operación: si dos lo reclaman, se queda con
        # la primera.
        members = [member for member in members if 'parent' not in member]
        if not members:
            continue
        parent['is_group'] = True
        for member in members:
            member['parent'] = parent
        parents.append(parent)

    # Antes que las ediciones de valor: una anotación a la que solo se le
    # agregó un "@" sale y entra con el mismo valor, y como edición de valor se
    # leía `goslim_pir → goslim_pir`.
    for finder in (_axiom_annotation_edits, _annotation_edits):
        for parent, members in finder(changes):
            parent['is_group'] = True
            for member in members:
                member['parent'] = parent
            parents.append(parent)

    return parents + changes


def _axiom_key(change):
    """El axioma de una fila sin sus anotaciones: su tipo y su Manchester.

    El Manchester no trae las anotaciones del axioma, así que el mismo axioma
    con otro "@" da la misma clave. Va con las IRIs enteras, que no dependen del
    modo de nombrar.

    Returns:
        La clave, o None si la fila ya es de una operación o no es un axioma.
    """
    if 'parent' in change or change['change_type'] not in (ChangeType.ADDED, ChangeType.DELETED):
        return None
    value = change.get('value') or {}
    if not value.get('type') or not value.get('manchester'):
        return None
    return (value['type'], value['manchester'])


def _axiom_annotation_edits(changes):
    """Los axiomas a los que solo les cambiaron las anotaciones (el "@").

    En OWL las anotaciones de un axioma son parte del axioma, y la OWL API no
    modifica axiomas: anotar uno es sacarlo y poner el anotado. Separadas, las
    dos filas decían que se borró y se creó lo mismo; juntas dicen lo que pasó:
    a este axioma se le agregó (o sacó) esta anotación.

    Se juntan solo cuando no hay ambigüedad: con ese tipo y ese Manchester salió
    exactamente un axioma y entró exactamente uno, y difieren en sus anotaciones.
    Las dos filas quedan adentro, así que la restauración sigue componiendo
    axiomas.

    Returns:
        Lista de (fila padre, [baja, alta]).
    """
    added = {}
    removed = {}
    for change in changes:
        key = _axiom_key(change)
        if key is None:
            continue
        side = added if change['change_type'] == ChangeType.ADDED else removed
        side.setdefault(key, []).append(change)

    edits = []
    for key, entries in added.items():
        gone = removed.get(key) or []
        if len(entries) != 1 or len(gone) != 1:
            continue
        before, after = gone[0], entries[0]
        old = before['value'].get('annotations') or []
        new = after['value'].get('annotations') or []
        if old == new:
            continue
        value = {
            'type': 'AxiomAnnotationEdit',
            'editor': after['value'].get('editor', ''),
            'axiom_type': key[0],
            'manchester': key[1],
            'annotations': new,
            'annotations_added': [annotation for annotation in new if annotation not in old],
            'annotations_removed': [annotation for annotation in old if annotation not in new],
        }
        if after['value'].get('sro'):
            value['sro'] = after['value']['sro']
        parent = _change(
            ChangeType.MODIFIED, after['entity_type'], after['entity_name'], value, '',
        )
        edits.append((parent, [before, after]))
    return edits


def _annotation_key(change):
    """De qué anotación es una fila: sujeto, propiedad e idioma.

    Returns:
        La clave, o None si la fila no es una anotación con sujeto, propiedad
        y valor que se puedan comparar.
    """
    value = change.get('value') or {}
    if value.get('type') != 'AnnotationAssertion' or 'parent' in change:
        return None
    parts = value.get('sro') or {}
    subject = parts.get('subject') or {}
    relation = parts.get('relation') or {}
    objects = parts.get('objects') or []
    if len(objects) != 1 or not subject.get('iri') or not relation.get('iri'):
        return None
    target = objects[0]
    if target.get('kind') not in ('literal', 'iri', 'entity'):
        return None
    # El idioma es parte de la clave: la etiqueta en portugués y la etiqueta en
    # inglés son dos anotaciones distintas, no la misma que cambió.
    return (subject['iri'], relation['iri'], target.get('lang') or '')


def _annotation_edits(changes):
    """Las anotaciones que se editaron: salió una y entró otra en su lugar.

    Se juntan en una fila `MODIFIED` solo cuando no hay ambigüedad posible:
    para el mismo sujeto, la misma propiedad y el mismo idioma, salió
    exactamente una y entró exactamente una. Juntar en general ya se probó y
    se descartó —la misma edición daba a veces una fila y a veces cuatro—; este
    caso es el que se lee mal separado (`rdfs:label "Tempero"@pt` sale,
    `"Picante"@pt` entra) y el que no deja dudas.

    Las dos filas quedan adentro, como las de cualquier operación: la
    restauración sigue componiendo axiomas, no modificaciones.

    Returns:
        Lista de (fila padre, [baja, alta]).
    """
    added = {}
    removed = {}
    for change in changes:
        key = _annotation_key(change)
        if key is None:
            continue
        side = added if change['change_type'] == ChangeType.ADDED else removed
        side.setdefault(key, []).append(change)

    edits = []
    for key, entries in added.items():
        gone = removed.get(key) or []
        if len(entries) != 1 or len(gone) != 1:
            continue
        before, after = gone[0], entries[0]
        parts_after = after['value']['sro']
        parent = _change(
            ChangeType.MODIFIED,
            OntologyEntityType.ANNOTATION_ASSERTION,
            key[0],
            {'type': 'AnnotationEdit', 'editor': 'annotation',
             'sro': {
                 'subject': parts_after['subject'],
                 'relation': parts_after['relation'],
                 'objects': parts_after['objects'],
                 'negated': False,
             },
             'before': before['value']['sro']['objects'][0],
             'after': parts_after['objects'][0]},
            '',
        )
        edits.append((parent, [before, after]))
    return edits
