"""
Encapsula TODAS las llamadas al gateway Java (OWLGateway, vía py4j) que usa
el editor de ontologías.
"""

import hashlib
import json
import logging
import os
import re

from django.conf import settings
from py4j.protocol import Py4JJavaError, Py4JNetworkError

from ontoitera.owl_gateway import get_owl, get_registry


logger = logging.getLogger(__name__)


class GatewayOperationError(Exception):
    """El gateway respondió "ERROR:<mensaje>" a una operación.

    Las vistas la capturan y la traducen a un 422 con `.message` adentro,
    en vez de que cada vista repita `result.startswith('ERROR:')`.
    """

    def __init__(self, message):
        super().__init__(message)
        self.message = message


class UnknownAxiomType(Exception):
    """`type_id` no es ninguno de los tipos de axioma soportados."""


class InvalidAxiomFields(Exception):
    """Al `type_id` dado le falta un campo obligatorio, o vino mal formado."""


def _owl(project_id):
    return get_owl(project_id)


def call_owl(project_id, method_name, *args):
    """Invoca `_owl().<method_name>(*args)` por py4j.

    Los métodos add*/remove* del gateway devuelven un string con el
    protocolo "OK" / "ERROR:<mensaje>": acá se interpreta una sola vez, y
    ante un error se levanta `GatewayOperationError` en vez de devolver el
    string crudo. Los métodos get* devuelven listas (no siguen ese
    protocolo) y se devuelven tal cual.
    """
    method = getattr(_owl(project_id), method_name)
    try:
        result = method(*args)
    except Py4JJavaError as error:
        if _java_class_of(error) == REASONER_TIMEOUT_CLASS:
            raise GatewayOperationError(REASONER_TIMEOUT_MESSAGE) from error
        raise
    if isinstance(result, str) and result.startswith('ERROR:'):
        raise GatewayOperationError(result[len('ERROR:'):])
    return result


# El razonador tiene un tope de tiempo, y lo hace valer con esta excepción en
# cualquier consulta: la ficha con lo inferido, la jerarquía, las
# insatisfacibles. No es una caída del gateway, así que se dice qué pasó en vez
# de responder que no está disponible.
REASONER_TIMEOUT_CLASS = 'org.semanticweb.owlapi.reasoner.TimeOutException'
REASONER_TIMEOUT_MESSAGE = (
    'El razonador tardó más de lo permitido y se cortó. La ontología puede ser '
    'demasiado compleja para él; ELK es mucho más rápido, aunque deduce menos.'
)


def _java_class_of(error):
    """La clase de la excepción Java detrás de un error de py4j, o '' si no se puede saber."""
    try:
        return str(error.java_exception.getClass().getName())
    except Exception:
        return ''


def rendering_json(rendering):
    """La configuración de "Mostrar como" en el formato que lee el gateway.

    Args:
        rendering: `{"mode": ..., "annotations": [...]}`, o None para la de
            fábrica.

    Returns:
        El JSON, o la cadena vacía, que el gateway lee como la de fábrica.
    """
    return json.dumps(rendering) if rendering else ''


def call_owl_json(project_id, method_name, *args):
    """Invoca un método del gateway que ya devuelve JSON, y lo parsea.

    Los `get*Json` serializan la respuesta entera del lado de Java. El motivo es
    de transporte, no de formato: py4j no transfiere colecciones, devuelve un
    puntero y resuelve un elemento por llamada de red, así que materializar la
    estructura de una ontología grande costaba una llamada por fila. Serializada
    en Java, la respuesta viaja en una sola.

    `call_owl` ya traduce el prefijo "ERROR:" a GatewayOperationError, así que un
    fallo al serializar llega como excepción y no como JSON inválido.
    """
    return json.loads(call_owl(project_id, method_name, *args))


class OntologyConversionError(Exception):
    """El gateway no pudo pasar un archivo de ontología a otro formato."""


class ConversionUnreachable(OntologyConversionError):
    """La conversión no llegó al gateway: el archivo no tiene la culpa."""


# Lo que ve el usuario si el gateway no puede abrir un archivo del proyecto. El
# motivo que da la OWL API son cientos de líneas, una por cada parser que probó,
# con la ruta del archivo en el servidor: va al registro y no a la pantalla.
UNREADABLE_MESSAGE = (
    'La ontología no se pudo abrir: el archivo está dañado o no es una ontología '
    'válida. Si el problema persiste, contacte a un administrador del sistema.'
)


def convert_ontology_file(source_path, target_path, target_format):
    """Escribe en `target_path` la ontología de `source_path` en otro formato.

    Es la única conversión de formatos de la aplicación, y la hace la OWL API
    (`OWLGateway.convertOntology`): Django no lee ni escribe RDF por su cuenta.
    Un `.trig` (el resultado de la API de enriquecimiento) se aplana del lado de
    Java, con los grafos con nombre juntados en uno.

    Que lo haga siempre la OWL API importa más allá de la prolijidad: el editor
    guarda con la OWL API, así que un archivo convertido por otro lado se
    escribe distinto (sin las declaraciones de lo que solo se usa, por
    ejemplo) y comparar uno con otro da diferencias que nadie hizo.

    Args:
        source_path: el archivo a leer.
        target_path: el archivo a escribir.
        target_format: `'turtle'` o `'rdfxml'`.

    Raises:
        OntologyConversionError: con el motivo, si el gateway no pudo leer o
            escribir.
        ConversionUnreachable: si el gateway no respondió.
    """
    try:
        result = get_registry().convertOntology(
            os.path.abspath(str(source_path)), os.path.abspath(str(target_path)), target_format)
    except Exception as exc:  # gateway caído, o uno que no tiene este método
        logger.warning('El gateway no pudo convertir %s', source_path, exc_info=True)
        raise ConversionUnreachable(
            f'El gateway Java no respondió a la conversión ({exc}). Revisá que esté '
            'levantado y compilado con la versión actual (mvnw clean compile).'
        ) from exc

    if isinstance(result, str) and result.startswith('OK'):
        return
    reason = result[len('ERROR:'):] if isinstance(result, str) and result.startswith('ERROR:') else result
    logger.warning('El gateway no pudo convertir %s: %s', source_path, reason)
    raise OntologyConversionError(str(reason))


def create_ontology_file(target_path, ontology_iri, version_iri=''):
    """Escribe una ontología vacía, con esa IRI, en `target_path`.

    La escribe el gateway, como toda la escritura de RDF de la aplicación (ver
    `convert_ontology_file`). No toca ningún proyecto: quien llama la carga
    después con `load_ontology`, como a un archivo importado.

    Args:
        target_path: archivo a escribir.
        ontology_iri: IRI de la ontología.
        version_iri: IRI de versión, o vacía.

    Raises:
        OntologyConversionError: si el gateway la rechazó, con su motivo.
        ConversionUnreachable: si el gateway no respondió.
    """
    try:
        result = get_registry().createOntologyFile(
            os.path.abspath(str(target_path)), ontology_iri, version_iri or '')
    except Exception as exc:  # gateway caído, o uno compilado antes de este método
        logger.warning('El gateway no pudo crear %s', target_path, exc_info=True)
        raise ConversionUnreachable(
            f'El gateway Java no respondió al crear la ontología ({exc}). Revisá que '
            'esté levantado y compilado con la versión actual (mvnw clean compile).'
        ) from exc

    if isinstance(result, str) and result.startswith('OK'):
        return
    reason = result[len('ERROR:'):] if isinstance(result, str) and result.startswith('ERROR:') else result
    raise OntologyConversionError(str(reason))


def get_revision(project_id):
    return call_owl(project_id, 'getRevision')


def get_revision_epoch(project_id):
    """Qué instancia de la ontología tiene el gateway, para no confundir recargas.

    La revisión vuelve a empezar cada vez que el gateway suelta la ontología y
    la lee de nuevo: al restaurar, al descartar o por inactividad. Sin el epoch,
    la revisión 1 de antes y la 1 de después se ven iguales aunque el contenido
    sea otro, y quien guardó la estructura la sigue mostrando.

    Args:
        project_id: el proyecto.

    Returns:
        El epoch, o '' si no hay nada cargado.
    """
    token = call_owl(project_id, 'revisionToken')
    return token.split(':', 1)[0] if isinstance(token, str) and ':' in token else ''


def bump_revision(project_id):
    return call_owl(project_id, 'bumpRevision')


# ---------------------------------------------------------------------------
# Estado y archivos del proyecto (ruta del .owl actual, archivo de estado)
# ---------------------------------------------------------------------------
#
# Cada proyecto guarda sus .owl en su propia carpeta, que además es un
# repositorio git.


def get_project_dir(project_id):
    project_dir = os.path.join(settings.ONTOLOGY_REPOS_ROOT, str(project_id))
    os.makedirs(project_dir, exist_ok=True)
    return project_dir


def get_project_file_path(project_id, filename):
    safe_name = os.path.basename(filename or '')
    if not safe_name:
        raise ValueError('Falta nombre de archivo')
    if not safe_name.endswith('.owl'):
        safe_name += '.owl'
    return os.path.join(get_project_dir(project_id), safe_name)


def list_ontology_files(project_id):
    project_dir = get_project_dir(project_id)
    try:
        return sorted(
            name for name in os.listdir(project_dir)
            if name.endswith('.owl') and os.path.isfile(os.path.join(project_dir, name))
        )
    except OSError:
        return []


def _state_path(project_id):
    # Sin `get_project_dir`: leer no crea la carpeta. El pulso lee esto cada
    # pocos segundos, y si el proyecto se borra mientras alguien lo tiene
    # abierto, crearla dejaría una carpeta huérfana.
    return os.path.join(settings.ONTOLOGY_REPOS_ROOT, str(project_id), '.ontology_state.json')


def get_current_ontology_filename(project_id):
    state_path = _state_path(project_id)
    if not os.path.exists(state_path):
        return None
    try:
        with open(state_path, 'r', encoding='utf-8') as handle:
            data = json.load(handle)
        return data.get('filename')
    except (json.JSONDecodeError, OSError):
        return None


def set_current_ontology_filename(project_id, filename):
    get_project_dir(project_id)
    with open(_state_path(project_id), 'w', encoding='utf-8') as handle:
        json.dump({'filename': filename}, handle)


def clear_current_ontology_filename(project_id):
    """Deja el proyecto sin ontología en uso.

    Es lo que pasa al eliminar la que estaba abierta: el editor y el grafo
    muestran que no hay ninguna, y la próxima se elige de la lista.

    Args:
        project_id: PK del proyecto.
    """
    try:
        os.remove(_state_path(project_id))
    except FileNotFoundError:
        pass


def is_ontology_loaded(project_id, file_path):
    """True si el gateway ya tiene cargado ese archivo."""
    try:
        loaded = get_loaded_path(project_id)
        if not loaded:
            return False
        return os.path.normcase(os.path.abspath(loaded)) == os.path.normcase(
            os.path.abspath(file_path)
        )
    except Exception:
        return False


def ensure_ontology_loaded(project_id):
    """
    Asegura que el gateway tenga cargada la ontología "actual" del proyecto.

    Devuelve True si hay una ontología cargada (ya estaba o se acaba de
    cargar) y False si el proyecto todavía no tiene ninguna ontología
    asociada (nunca se subió ni se seleccionó una).

    Con el gateway caído no se sabe si hay ontología, así que levanta
    `Py4JNetworkError` en vez de devolver False: la pantalla mandaba a importar
    una ontología que ya existe.
    """
    filename = get_current_ontology_filename(project_id)
    if not filename:
        return False

    file_path = get_project_file_path(project_id, filename)
    if not os.path.exists(file_path):
        return False

    if is_ontology_loaded(project_id, file_path):
        return True

    try:
        load_ontology(project_id, file_path)
    except Py4JNetworkError:
        raise
    except Exception:
        return False
    return True


# ---------------------------------------------------------------------------
# Ciclo de vida de la ontología cargada (carga, guardado, imports faltantes)
# ---------------------------------------------------------------------------

def get_missing_imports(project_id):
    """IRIs de los `owl:imports` que el gateway no pudo resolver al cargar.

    El gateway los tolera y carga la ontología sin ellos, que es lo que
    permite importar ontologías publicadas hace años cuyos imports ya no
    resuelven. Ante un gateway caído se devuelve una lista vacía en vez de
    propagar la excepción: no haber podido preguntar no es lo mismo que "no
    hay imports faltantes", pero es la falla más segura acá (avisar de
    menos, nunca de más).
    """
    try:
        return list(call_owl(project_id, 'getMissingImports'))
    except Exception:
        logger.warning('No se pudieron consultar los imports faltantes', exc_info=True)
        return []


def get_loaded_path(project_id):
    """Ruta del archivo que el gateway tiene cargado, o `""` si no hay nada."""
    return call_owl(project_id, 'getLoadedPath')


def get_loaded_ontology(project_id):
    """La ontología cargada, para quien tenga que consultarla directamente.

    La evaluación de calidad le pide dos medidas seguidas al gateway y recibe la
    ontología entera, así que no entra en el molde de `call_owl`. Se expone acá
    igual para que todo el acceso al gateway de esta app siga saliendo de este
    módulo, y no aparezca un segundo camino en paralelo.
    """
    return _owl(project_id)


def has_unsaved_changes(project_id):
    """Si el gateway tiene ediciones que el archivo todavía no refleja.

    Es la señal de "sin guardar" del lado de la ontología en memoria. Antes
    alcanzaba con mirar el árbol de trabajo, porque cada edición se volcaba al
    archivo; desde que el volcado ocurre solo al guardar, el árbol puede estar
    limpio y haber trabajo pendiente igual.

    Args:
        project_id: proyecto a consultar.

    Returns:
        True si hay cambios en memoria sin escribir. False si no los hay o si
        el gateway no está disponible: quien llama combina esto con el estado
        del árbol de trabajo, que no depende del gateway.
    """
    try:
        return ask_unsaved_changes(project_id)
    except Exception:
        return False


def ask_unsaved_changes(project_id):
    """Como `has_unsaved_changes`, pero sin suponer nada si el gateway falla.

    Es para quien, según la respuesta, va a descartar lo que haya en memoria:
    ahí "no se pudo saber" no puede tomarse como "no hay cambios", porque se
    perderían sin aviso.

    Args:
        project_id: proyecto a consultar.

    Returns:
        True si hay cambios en memoria sin escribir, False si no los hay.

    Raises:
        Exception: lo que levante la llamada al gateway.
    """
    return bool(get_owl(project_id).hasUnsavedChanges())


def adopt_loaded_path(project_id, file_path):
    """Le dice al gateway que lo que tiene cargado corresponde a `file_path`.

    El import carga el .owl desde un temporal y recién después le da su nombre
    definitivo. Sin esto, la próxima operación ve que el path cargado no
    coincide con el del proyecto y reparsea el archivo entero, que sobre una
    ontología grande son varios segundos repitiendo trabajo ya hecho.

    No mueve ni relee nada: solo corrige la etiqueta. Quien llama garantiza que
    el archivo tiene los bytes que se cargaron.
    """
    call_owl(project_id, 'adoptLoadedPath', file_path)


def load_ontology(project_id, file_path):
    """Carga `file_path` en el gateway y devuelve el IRI de la ontología.

    Le dice al gateway cuál es la carpeta del proyecto: de ahí salen los
    imports, antes que de la web, y nunca de la carpeta de otro proyecto.

    Levanta `GatewayOperationError` si el gateway rechaza el archivo.
    """
    result = call_owl(project_id, 'loadOntology', file_path, get_project_dir(project_id))
    return result[len('OK:'):] if isinstance(result, str) and result.startswith('OK:') else result


def save_ontology(project_id, file_path):
    """Escribe la ontología cargada en `file_path`."""
    call_owl(project_id, 'saveOntology', file_path)


# ---------------------------------------------------------------------------
# Lecturas de la ontología cargada
# ---------------------------------------------------------------------------

def get_ontology_summary(project_id):
    """Resumen liviano para la cabecera del editor (IRI + catálogos)."""
    return call_owl_json(project_id, 'getSummaryJson')


ANNOTATIONS_PAGE = 200

# Igual que ANNOTATIONS_PAGE: tope de axiomas que se piden/devuelven de una
# vez, para que una ontología grande no mande su listado entero de un saque.
AXIOMS_PAGE = 100

STRUCTURE_SECTIONS = {
    'core': 'getCoreJson',
    'individuals': 'getIndividualsJson',
    'properties': 'getPropertiesJson',
    'annotations': 'getAnnotationsJson',
}


def get_structure_section(project_id, section, **params):
    """Una sección de la estructura de la ontología.

    Args:
        project_id: proyecto cuya ontología se consulta.
        section: clave de `STRUCTURE_SECTIONS`.
        **params: argumentos propios de la sección. `annotations` acepta
            `query`, `limit` y `offset`, porque devolverlas todas no escala;
            `core`, `individuals` y `properties` aceptan `rendering`, con qué
            nombre se ven las entidades de cada una.

    Returns:
        dict con los datos de esa sección y su `revision`.

    Raises:
        KeyError: si la sección no existe.
    """
    if section == 'annotations':
        return call_owl_json(
            project_id,
            STRUCTURE_SECTIONS[section],
            params.get('query', ''),
            params.get('limit', ANNOTATIONS_PAGE),
            params.get('offset', 0),
        )

    if section in ('core', 'individuals', 'properties'):
        # El nombre se resuelve en el gateway y no en el cliente: mandar todas
        # las anotaciones de las 38.092 clases de go-basic multiplicaría una
        # sección que ya pesa 10,44 MB.
        #
        # Las tres secciones que traen entidades lo llevan. Cuando solo lo
        # llevaba el núcleo, la pantalla nombraba las clases con la etiqueta y
        # las propiedades e individuos con el final de la IRI, en la misma
        # lista.
        return call_owl_json(
            project_id,
            STRUCTURE_SECTIONS[section],
            rendering_json(params.get('rendering')),
        )

    return call_owl_json(project_id, STRUCTURE_SECTIONS[section])


# Cuantos nodos trae el grafo. No es un detalle de presentacion: un layout de
# fuerzas no sostiene decenas de miles de nodos, y go-basic tiene 38.092 clases.
# Los nodos con vecinos sin traer vienen marcados para que la vista ofrezca
# expandirlos de a uno.
GRAPH_LIMIT = 150
GRAPH_NEIGHBORS_LIMIT = 60


def get_graph(project_id, root='', limit=GRAPH_LIMIT, rendering=None):
    """Vecindario del grafo de la ontología.

    Args:
        project_id: proyecto cuya ontología se consulta.
        root: IRI desde donde arrancar; vacío arranca por las clases raíz.
        limit: tope de nodos.
        rendering: cómo nombra quien mira.

    Returns:
        dict con `nodes`, `edges` y `truncated`.
    """
    return call_owl_json(project_id, 'getGraphJson', root, limit, rendering_json(rendering))


def get_graph_neighbors(project_id, node, limit=GRAPH_NEIGHBORS_LIMIT, offset=0, rendering=None):
    """Un salto alrededor de un nodo del grafo.

    `offset` saltea los primeros vecinos: un nodo puede tener cientos, y así se
    lo recorre entero trayendo un tramo por pedido en vez de perder el resto.
    """
    return call_owl_json(
        project_id, 'getGraphNeighborsJson', node, limit, offset, rendering_json(rendering),
    )


# Cuántos axiomas describir cuando la lista es para que alguien la lea. Los
# totales viajan completos igual; esto acota solo el detalle.
DIFF_AXIOM_LIMIT = 500

# Sin tope. Es lo que pide la auditoría, que no puede quedarse con una parte:
# una lista recortada describe un estado que no es, y de esas filas depende
# poder reconstruir a qué estado volver.
NO_AXIOM_LIMIT = 0


def diff_files(project_id, current_path, target_path, limit=DIFF_AXIOM_LIMIT):
    """Qué cambiaría al pasar un archivo del estado que tiene al de otro.

    Es lo que le da a una restauración su lista de cambios. Compara **el mismo
    archivo** en dos momentos y no contra la ontología que el gateway tenga
    cargada: un proyecto puede tener varias, y comparar go-basic contra pizza
    decía que entra una entera y sale la otra.

    Carga los dos archivos, así que sobre una ontología grande cuesta: medido
    sobre go-basic son unos 9 segundos por lado. Va solo cuando el usuario lo
    pide.

    Args:
        limit: cuántos axiomas describir por lado. `NO_AXIOM_LIMIT` los trae
            todos, que es lo que hace falta cuando la lista va a auditoría.
    """
    # La carpeta va aparte porque el estado viejo es un temporal del sistema: los
    # imports se buscan en el proyecto y no al lado de ese archivo.
    return call_owl_json(
        project_id, 'diffFilesJson', current_path, target_path, limit,
        get_project_dir(project_id))


def get_pending_changes(project_id):
    """Los axiomas que entraron y salieron desde el último guardado.

    Es lo que la auditoría registra cuando se guarda. El gateway lo lleva solo,
    anotando lo que le pasa a la ontología en vez de lo que se pidió por HTTP,
    así que un axioma que se agrega y se borra se cancela y no llega hasta acá.

    Se lee **antes** de guardar: `saveOntology` deja el diario en cero, porque a
    partir de ese momento los cambios se miden contra el estado recién escrito.

    Viene sin tope: estas filas son las que quedan en la auditoría, y guardar
    500 de 3.000 dejaría registrado un estado que nunca existió.

    Returns:
        dict con `added`, `removed`, `added_total`, `removed_total` y
        `renames`. Los renombres van aparte y sin tope: no son axiomas que
        entren o salgan sino una substitución sobre los que ya estaban, así
        que un renombre solo deja los dos totales en cero.
    """
    return call_owl_json(project_id, 'getPendingChangesJson', NO_AXIOM_LIMIT)


def find_canonical_axioms(project_id, canonicals):
    """Si cada axioma, dado en forma canónica, está en la ontología cargada.

    Es lo que usa la revisión de un enriquecimiento para saber qué sugerencias
    de la API siguen en pie, sin importar por dónde las tocó la persona.

    Args:
        canonicals: lista de axiomas en la forma de `canonicalAxiom`.

    Returns:
        dict con `present` (lista de booleanos, en el mismo orden) y
        `unparsed` (cuántos no se pudieron leer).
    """
    return call_owl_json(project_id, 'findCanonicalAxiomsJson', list(canonicals))


def apply_canonical_axioms(project_id, canonicals, add):
    """Agrega o saca axiomas dados en forma canónica.

    Pasa por el manager de la OWL API como cualquier edición, así que el diario
    de cambios lo registra. Quien llama marca la revisión.

    Returns:
        dict con `applied`, `unchanged` y `failed`.
    """
    return call_owl_json(project_id, 'applyCanonicalAxiomsJson', list(canonicals), bool(add))


def get_annotation_properties(project_id):
    """Las propiedades de anotación que se pueden usar.

    Son las que la ontología ya trae más las de los vocabularios estándar. El
    formulario ofrecía dos escritas a mano, y con eso no se puede anotar de
    verdad: una definición, un sinónimo o la procedencia no tenían dónde ir.

    Args:
        project_id: proyecto cuya ontología se consulta.

    Returns:
        dict con `properties`, cada una con su `iri` y su `label`.
    """
    return call_owl_json(project_id, 'getAnnotationPropertiesJson')


def add_annotation_property(project_id, iri):
    """Crea una propiedad de anotación propia.

    Args:
        project_id: proyecto donde se crea.
        iri: la IRI de la propiedad.

    Returns:
        Lo que responda el gateway.
    """
    return call_owl(project_id, 'addAnnotationProperty', iri)


def edit_annotation_assertion(project_id, subject, before, after):
    """Cambia una anotación por otra en una sola operación.

    No hay forma de editar un axioma: se quita y se pone otro. Pero hacerlo en
    dos llamadas pierde las anotaciones **del axioma** —los `hasDbXref` de una
    definición de GO—, porque la que se agrega se arma de cero. El gateway lee
    las del axioma viejo y se las pasa al nuevo.

    Args:
        project_id: proyecto.
        subject: la entidad anotada.
        before: dict con `property`, `value`, `lang` y `datatype` actuales.
        after: los mismos cuatro campos, ya con los valores nuevos.

    Returns:
        Lo que responda el gateway.
    """
    return call_owl(
        project_id,
        'editAnnotationAssertion',
        subject,
        before['property'], before['value'], before.get('lang', ''),
        before.get('datatype', ''),
        after['property'], after['value'], after.get('lang', ''),
        after.get('datatype', ''),
    )


def edit_ontology_annotation(project_id, before, after):
    """Cambia una anotación de la ontología por otra, sin perderle nada.

    En una sola llamada y no borrando y volviendo a escribir: las anotaciones
    que la anotación lleva encima se conservan y el diario anota un cambio.

    Args:
        project_id: el proyecto.
        before: la que está, con `property`, `value`, `lang` y `datatype`.
        after: con qué se la reemplaza, con los mismos cuatro campos.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(
        project_id,
        'editOntologyAnnotation',
        before['property'], before['value'], before.get('lang', ''),
        before.get('datatype', ''),
        after['property'], after['value'], after.get('lang', ''),
        after.get('datatype', ''),
    )


# Las sintaxis en las que se puede exportar: la clave que entiende el gateway,
# con qué extensión y tipo se descarga, y cómo se llama en pantalla.
EXPORT_FORMATS = {
    'rdfxml': ('owl', 'application/rdf+xml', 'RDF/XML'),
    'turtle': ('ttl', 'text/turtle', 'Turtle'),
    'owlxml': ('owx', 'application/owl+xml', 'OWL/XML'),
    'functional': ('ofn', 'text/owl-functional', 'Sintaxis funcional'),
    'manchester': ('omn', 'text/owl-manchester', 'Manchester'),
}


def export_ontology(project, filename, fmt, workdir):
    """Escribe la última versión guardada de una ontología en otra sintaxis.

    La versión guardada y no la que está en memoria: en un proyecto compartido
    la memoria tiene el trabajo sin guardar de quien esté editando, y exportarla
    se lo daría a cualquiera que abra el proyecto. Lo guardado es además lo que
    tiene número de versión, así que lo exportado se puede decir qué es.

    La conversión la hace el gateway con un manager propio, sin tocar la
    ontología abierta.

    Args:
        project: el proyecto.
        filename: el .owl a exportar, relativo al repositorio.
        fmt: una clave de `EXPORT_FORMATS`.
        workdir: carpeta temporal donde dejar la copia. Quien llama la borra.

    Returns:
        La ruta del archivo exportado, o None si no hay versión guardada.

    Raises:
        GatewayOperationError: si el gateway no pudo convertirlo.
    """
    from versioning import repository

    source_path = os.path.join(workdir, 'origen.owl')
    if not repository.write_file_at(project, 'HEAD', filename, source_path):
        return None

    extension = EXPORT_FORMATS[fmt][0]
    target_path = os.path.join(workdir, f'exportada.{extension}')
    call_owl(project.id, 'convertOntology', source_path, fmt, target_path)
    return target_path


def set_ontology_id(project_id, ontology_iri, version_iri=''):
    """Cambia la IRI de la ontología y la de versión.

    No toca ninguna entidad: las clases y las propiedades conservan sus IRIs.

    Args:
        project_id: el proyecto.
        ontology_iri: la IRI nueva, o vacío para dejarla anónima.
        version_iri: la IRI de versión, o vacío para sacarla.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(project_id, 'setOntologyId', ontology_iri, version_iri)


def get_entity_names(project_id, iris, rendering):
    """Los nombres de esas entidades en el modo de quien mira.

    Args:
        project_id: el proyecto.
        iris: las IRIs a nombrar.
        rendering: cómo nombra quien mira.

    Returns:
        dict con `names` —solo las que no se llaman como el final de su IRI;
        las demás se nombran por ese—, `prefixes`, los del documento, y
        `ontology_iri`, para reconocer las entidades propias.
    """
    return call_owl_json(
        project_id, 'getEntityNamesJson', json.dumps(list(iris)), rendering_json(rendering),
    )


def get_document_prefixes(project_id):
    """Los prefijos que declara el documento cargado, y su IRI.

    Es lo que la auditoría necesita para abreviar las IRIs de un guardado aunque
    después se cargue otra ontología: se guarda con la entrada, y así no hay
    que volver a leer el `.owl` de ese momento para mostrarla.

    Args:
        project_id: el proyecto.

    Returns:
        dict con `prefixes` (nombre de prefijo, con sus dos puntos, a IRI) y
        `ontology_iri`.
    """
    # Los nombres de ninguna entidad: viene solo lo del documento.
    data = call_owl_json(project_id, 'getEntityNamesJson', '[]', '')
    return {
        'prefixes': data.get('prefixes') or {},
        'ontology_iri': data.get('ontology_iri') or '',
    }


def add_import(project_id, iri):
    """Agrega un owl:imports a la ontología y carga lo importado.

    Args:
        project_id: el proyecto.
        iri: la IRI de la ontología a importar.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(project_id, 'addImport', iri)


def remove_import(project_id, iri):
    """Quita un owl:imports de la ontología.

    Args:
        project_id: el proyecto.
        iri: la IRI del import.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(project_id, 'removeImport', iri)


def edit_prefix(project_id, old_name, name, iri, remove=False):
    """Agrega, cambia o quita un prefijo del documento.

    Args:
        project_id: el proyecto.
        old_name: el nombre actual, o None si es nuevo.
        name: el nombre nuevo, sin los dos puntos; vacío es el por defecto.
        iri: el espacio de nombres.
        remove: si se quita `old_name`.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(project_id, 'editPrefix', old_name, name, iri, remove)


def refactor_class(project_id, action, class_iri, options, apply):
    """Arma una refactorización de una clase y, si se pide, la aplica.

    Args:
        project_id: el proyecto.
        action: `disjoint_subclasses`, `covering`, `closure`, `to_defined` o
            `to_primitive`.
        class_iri: la clase.
        options: dict; para `closure`, `properties` elige cuáles cerrar.
        apply: si se aplica o solo se muestra.

    Returns:
        dict con `add` y `remove` —axiomas en Manchester— y, para
        `closure`, `candidates`.
    """
    return call_owl_json(
        project_id, 'refactorClassJson', action, class_iri, json.dumps(options or {}), bool(apply))


def get_namespaces(project_id):
    """Los espacios de nombres de las entidades propias, con cuántas tiene cada uno."""
    return call_owl_json(project_id, 'getNamespacesJson')


def change_namespace(project_id, old_namespace, new_namespace):
    """Muda todas las entidades propias de un espacio de nombres a otro.

    Returns:
        dict con `renamed`.
    """
    return call_owl_json(project_id, 'changeNamespace', old_namespace, new_namespace)


def get_datatype_details(project_id, datatype_iri):
    """Anotaciones y definiciones de un tipo de dato."""
    return call_owl_json(project_id, 'getDatatypeDetailsJson', datatype_iri)


def add_datatype(project_id, datatype_iri):
    """Declara un tipo de dato propio."""
    return call_owl(project_id, 'addDatatype', datatype_iri)


def remove_datatype(project_id, datatype_iri):
    """Elimina un tipo de dato propio con todo lo que lo usa."""
    return call_owl(project_id, 'removeDatatype', datatype_iri)


def edit_datatype_definition(project_id, datatype_iri, expression, remove=False):
    """Agrega o quita una definición: un rango de datos en Manchester."""
    method = 'removeDatatypeDefinition' if remove else 'addDatatypeDefinition'
    return call_owl(project_id, method, datatype_iri, expression)


def get_ontology_overview(project_id):
    """La ficha de la ontología abierta: qué es y de qué tamaño.

    Cuenta sobre las firmas, no sobre las listas completas de entidades:
    `ontology_info` devuelve las 38.000 clases de go-basic enteras y esto
    abre con la pantalla.

    Args:
        project_id: el proyecto cuya ontología se describe.

    Returns:
        dict con `iri`, `version_iri`, `imports` y `counts`.
    """
    return call_owl_json(project_id, 'getOntologyOverviewJson')


def get_ontology_annotations(project_id):
    """Las anotaciones de la ontología misma, no las de una entidad.

    Ahí van el título, la versión, quién la hizo y con qué licencia se
    publica: lo primero que mira cualquiera que reciba un .owl.

    Returns:
        dict con `annotations`.
    """
    return call_owl_json(project_id, 'getOntologyAnnotationsJson')


def add_ontology_annotation(project_id, prop, value, lang='', datatype=''):
    """Anota la ontología misma."""
    return call_owl(project_id, 'addOntologyAnnotation', prop, value, lang, datatype)


def remove_ontology_annotation(project_id, prop, value, lang='', datatype=''):
    """Quita una anotación de la ontología. Los cuatro campos tienen que coincidir."""
    return call_owl(project_id, 'removeOntologyAnnotation', prop, value, lang, datatype)


def get_rendering_options(project_id):
    """Con qué se puede nombrar a las entidades de la ontología.

    Es lo que puebla "Mostrar como": las propiedades de anotación que el
    archivo usa con texto, en qué idiomas y cuántos valores hay de cada uno, y
    los prefijos con que se arman los nombres con prefijo.
    """
    return call_owl_json(project_id, 'getRenderingOptionsJson')


GRAPH_AXIOM_PAGE = 60


def get_entity_axioms(project_id, node, limit=GRAPH_AXIOM_PAGE, rendering=None):
    """Los axiomas en los que participa una entidad, en Manchester.

    El grafo es una proyección: la arista `InterestingPizza → Pizza` sale de
    `EquivalentTo Pizza and (hasTopping min 3)`, y mirando solo el dibujo no hay
    forma de saberlo. Esto es la fuente que el panel muestra al lado.
    """
    return call_owl_json(
        project_id, 'getEntityAxiomsJson', node, limit, rendering_json(rendering),
    )


GRAPH_NEIGHBOR_PAGE = 40


def get_graph_neighbor_list(project_id, node, limit=GRAPH_NEIGHBOR_PAGE, offset=0, rendering=None):
    """Los vecinos de un nodo, listados para elegir cuál traer.

    Expandir trae el vecindario entero; esto es el menú. Cada vecino viene con
    su nodo y sus aristas ya armados, así que traer el elegido no necesita otro
    pedido. `offset` cuenta vecinos, no aristas, y no es el mismo cursor que el
    de `get_graph_neighbors`.
    """
    return call_owl_json(
        project_id, 'getGraphNeighborListJson', node, limit, offset, rendering_json(rendering),
    )


def get_graph_closure(project_id, nodes, rendering=None):
    """Las aristas que unen entre sí a los nodos dibujados.

    El lienzo se arma pidiendo un vecindario por vez, y las relaciones *entre*
    esos vecindarios no vienen en ninguna respuesta: un nodo puede quedar suelto
    en el dibujo aunque en la ontología cuelgue de algo que ya está en pantalla.
    """
    return call_owl_json(project_id, 'getGraphClosureJson', nodes, rendering_json(rendering))


def get_graph_for_nodes(project_id, nodes, rendering=None):
    """El grafo formado por esos nodos y las relaciones entre ellos.

    Es con lo que se abre una vista de grafo guardada: se guardaron las IRIs del
    lienzo y las aristas se reconstruyen ahora. Las que la ontología ya no
    conoce se ignoran, así que una vista sobrevive a que alguien borre una
    clase. Es también lo que renombra el lienzo cuando quien mira cambia
    "Mostrar como".

    Args:
        project_id: proyecto cuya ontología se consulta.
        nodes: las IRIs de la vista.
        rendering: cómo nombra quien mira.

    Returns:
        El grafo, con cada nodo y su cuenta de vecinos para poder seguir
        expandiendo desde ahí.
    """
    return call_owl_json(project_id, 'getGraphForNodesJson', nodes, rendering_json(rendering))


GRAPH_SEARCH_LIMIT = 20


def search_graph_entities(project_id, query, limit=GRAPH_SEARCH_LIMIT, rendering=None):
    """Entidades que coinciden con la búsqueda del grafo.

    La pantalla abre vacía y se elige por dónde empezar, así que sin esto no
    hay forma de llegar a una clase entre decenas de miles.
    """
    return call_owl_json(project_id, 'searchEntitiesJson', query, limit, rendering_json(rendering))


def get_graph_class_tree(project_id, parent='', rendering=None):
    """Un nivel del árbol de clases, para el navegador del grafo.

    Sin `parent` devuelve las raíces; con `parent`, sus hijas directas. Se pide
    de a un nivel: el árbol del editor manda las 38.000 clases de golpe, y acá
    solo hace falta lo que se está mirando.
    """
    return call_owl_json(project_id, 'getClassTreeJson', parent, rendering_json(rendering))


def get_class_details(project_id, class_iri, user=None):
    """Detalle de una clase: jerarquía directa, individuos y anotaciones.

    Con `user` (ver `reasoner_user`), y su razonador prendido, trae también
    lo que el razonador deduce de la clase.
    """
    if user:
        return call_owl_json(project_id, 'getClassDetailsJson', class_iri, user)
    return call_owl_json(project_id, 'getClassDetailsJson', class_iri)


# Cuántos usos de una entidad se describen. El total va entero igual: en
# go-basic un término general se usa en miles de axiomas, y describirlos todos
# sería armar una lista que nadie va a recorrer.
ENTITY_USAGE_LIMIT = 300


def naming_policy_payload(policy):
    """La política de nombres como la recibe la pantalla y el gateway.

    Args:
        policy: un `EntityNamingPolicy`, o None si el proyecto no tiene.

    Returns:
        dict con la política. Sin política, nombrar por nombre en el espacio
        de la ontología, con el separador que ella traiga (`separator` vacío),
        que es como funcionaba antes de que existiera.
    """
    if policy is None:
        return {
            'mode': 'name', 'iri_start': 'ontology', 'iri_base': '', 'separator': '',
            'id_kind': 'numeric', 'id_prefix': '', 'id_suffix': '', 'id_digits': 7,
            'range_start': '', 'range_end': '', 'label_property': '', 'label_lang': '',
        }
    return {
        'mode': policy.mode,
        'iri_start': policy.iri_start,
        'iri_base': policy.iri_base,
        'separator': policy.separator,
        'id_kind': policy.id_kind,
        'id_prefix': policy.id_prefix,
        'id_suffix': policy.id_suffix,
        'id_digits': policy.id_digits,
        # Como texto: los extremos de un rango pueden pasar del entero de 32
        # bits, y al gateway también van como texto.
        'range_start': '' if policy.range_start is None else str(policy.range_start),
        'range_end': '' if policy.range_end is None else str(policy.range_end),
        'label_property': policy.label_property,
        'label_lang': policy.label_lang,
    }


def suggest_entity_naming(project_id):
    """Cómo nombra sus entidades la ontología, para sugerirlo al configurar.

    Returns:
        dict con la política sugerida, con las mismas claves que
        `naming_policy_payload`, más `matching` y `total`.
    """
    return call_owl_json(project_id, 'suggestEntityNamingJson')


def peek_next_entity_iri(project_id, policy):
    """Cómo quedaría la IRI de la próxima entidad con esa política, sin crearla.

    Sirve también para validar una política: el gateway aplica las mismas
    reglas que al crear, y así viven en un solo lugar.

    Args:
        project_id: el proyecto.
        policy: dict con las claves de `naming_policy_payload`.

    Returns:
        dict con `namespace` y, si termina con un identificador, `iri`.

    Raises:
        GatewayOperationError: si la política no sirve.
    """
    return call_owl_json(project_id, 'peekNextEntityIri', json.dumps(policy))


def create_entity_with_id(project_id, policy, kind, label):
    """Crea una entidad con el siguiente identificador libre y su etiqueta.

    Args:
        project_id: el proyecto.
        policy: dict con la política del proyecto, en modo identificador, con
            las claves de `naming_policy_payload` más `issued_ids`.
        kind: `class`, `object`, `data`, `annotation` o `individual`.
        label: la etiqueta, con espacios si hace falta.

    Returns:
        dict con `iri`, y `counter_key` y `number` para anotar el número
        entregado. Con UUID, `counter_key` es vacío.
    """
    return call_owl_json(
        project_id, 'createEntityWithId', kind, json.dumps(policy), label)


def entity_counter_key(project_id, policy):
    """La serie de números de una política, sin buscar el siguiente.

    Args:
        project_id: el proyecto.
        policy: dict con las claves de `naming_policy_payload`.

    Returns:
        dict con `counter_key`, `begin` y `suffix`. Si la política no numera
        —por nombre o con UUID—, `counter_key` es vacío y no trae lo demás.
    """
    return call_owl_json(project_id, 'entityCounterKeyJson', json.dumps(policy))


def issued_span_in_audit(project_id, begin, suffix, range_start='', range_end=''):
    """Los números de una serie que aparecen en la auditoría del proyecto.

    Siembra el contador de identificadores la primera vez que se usa una
    serie: lo entregado antes de que existiera el contador solo quedó
    registrado ahí. Alcanza con la entidad de cada cambio, porque crear una
    entidad deja su declaración con ella como sujeto.

    Recorrer la auditoría cuesta en un proyecto con mucha historia, y la vista
    previa de la política lo pide en cada cambio del formulario. Por eso el
    resultado queda en la caché del proceso, con la cantidad de eventos del
    historial y el último en la clave: un guardado nuevo cambia la clave y se
    vuelve a leer. La cantidad hace falta porque los números de los eventos no
    siguen el orden en que se confirman: uno que se confirma tarde puede tener
    un número más bajo que el último ya visible.

    Args:
        project_id: el proyecto.
        begin: el inicio de la IRI con el prefijo, como `…/obo/GO_`.
        suffix: lo que va después del número.
        range_start: el comienzo del rango, como texto; vacío es sin rango.
        range_end: el final, igual.

    Returns:
        `[primero, último]` de los que caen en el rango, o None si no hay.
    """
    from django.core.cache import cache
    from django.db.models import Count, Max

    from audit.models import ProjectHistory

    events = ProjectHistory.objects.filter(project_id=project_id).aggregate(
        count=Count('id'), last=Max('id'))
    key = 'issued-span:' + hashlib.sha256(
        f'{project_id}|{events["count"]}|{events["last"]}|{begin}|{suffix}'
        f'|{range_start}|{range_end}'.encode()
    ).hexdigest()
    cached = cache.get(key)
    if cached is not None:
        # Una lista vacía es "no hay ninguno": None es lo que devuelve la
        # caché cuando no tiene la clave.
        return cached or None

    span = _issued_span(project_id, begin, suffix, range_start, range_end)
    cache.set(key, span or [], 600)
    return span


def _issued_span(project_id, begin, suffix, range_start, range_end):
    """Lo mismo que `issued_span_in_audit`, leyendo la auditoría.

    Args:
        project_id: el proyecto.
        begin: el inicio de la IRI con el prefijo.
        suffix: lo que va después del número.
        range_start: el comienzo del rango, como texto; vacío es sin rango.
        range_end: el final, igual.

    Returns:
        `[primero, último]` de los que caen en el rango, o None si no hay.
    """
    from audit.models import ProjectCommitChange

    pattern = re.compile(re.escape(begin) + r'(\d{1,18})' + re.escape(suffix))
    low = int(range_start) if range_start else 0
    high = int(range_end) if range_end else None
    names = (
        ProjectCommitChange.objects
        .filter(project_history__project_id=project_id,
                entity_name__startswith=begin, entity_name__endswith=suffix)
        .values_list('entity_name', flat=True)
        .distinct()
    )
    numbers = []
    for name in names.iterator():
        match = pattern.fullmatch(name)
        if match:
            number = int(match.group(1))
            if number >= low and (high is None or number <= high):
                numbers.append(number)
    return [min(numbers), max(numbers)] if numbers else None


def get_axiom_annotations(project_id, subject_iri, axiom_key):
    """Las anotaciones de un axioma.

    Args:
        project_id: el proyecto.
        subject_iri: la entidad en cuyo panel está el axioma.
        axiom_key: la clave del axioma: su forma funcional sin anotaciones.

    Returns:
        dict con `annotations`.
    """
    return call_owl_json(project_id, 'getAxiomAnnotationsJson', subject_iri, axiom_key)


def set_axiom_annotations(project_id, subject_iri, axiom_key, annotations):
    """Reemplaza las anotaciones de un axioma por las de la lista.

    Args:
        project_id: el proyecto.
        subject_iri: la entidad en cuyo panel está el axioma.
        axiom_key: la clave del axioma.
        annotations: la lista nueva, de dicts con `property`, `value`, `lang`
            y `datatype`.

    Returns:
        El texto que devuelve el gateway.
    """
    return call_owl(
        project_id, 'setAxiomAnnotations', subject_iri, axiom_key, json.dumps(annotations))


def get_entity_usage(project_id, entity_iri):
    """Dónde se usa una entidad: los axiomas de otras que la nombran.

    Args:
        project_id: el proyecto.
        entity_iri: la entidad.

    Returns:
        dict con `total`, `truncated` y `groups`, agrupados por quién la usa.
    """
    return call_owl_json(project_id, 'getEntityUsageJson', entity_iri, ENTITY_USAGE_LIMIT)


def get_property_details(project_id, property_iri, kind, user=None):
    """Detalle de una propiedad; `kind` es 'object', 'data' o 'annotation'.

    Con `user`, igual que `get_class_details`.
    """
    if user:
        return call_owl_json(project_id, 'getPropertyDetailsJson', property_iri, kind, user)
    return call_owl_json(project_id, 'getPropertyDetailsJson', property_iri, kind)


def get_individual_details(project_id, individual_iri, user=None):
    """Detalle de un individuo: clases, aserciones y anotaciones.

    Con `user`, igual que `get_class_details`.
    """
    if user:
        return call_owl_json(project_id, 'getIndividualDetailsJson', individual_iri, user)
    return call_owl_json(project_id, 'getIndividualDetailsJson', individual_iri)


# ---------------------------------------------------------------------------
# Razonador
#
# Activación bajo demanda (lazy), igual que Protégé Desktop: activar sólo
# corre la comprobación de consistencia, nunca precomputa ni materializa
# inferencias de toda la ontología. El resto (jerarquía, explicación de
# inconsistencia, el bloque "inferred" de los detalles de una entidad) se
# pide aparte, a demanda.
#
# Cada usuario prende el suyo: el gateway guarda las corridas por proyecto, y
# quienes eligen el mismo razonador comparten la instancia. Por eso cada
# función lleva `user`, el identificador que arma `reasoner_user`. Una edición
# deja viejo lo calculado sin apagarlo; `sync_reasoner` lo recalcula.
# ---------------------------------------------------------------------------

def reasoner_user(user):
    """Cómo se identifica a un usuario ante el gateway: su id, como texto."""
    return str(user.pk)

def list_reasoners(project_id):
    """Razonadores que el gateway sabe activar, para armar el selector del
    editor.

    Devuelve `{default, reasoners: [{id, name, version, description,
    complete}]}`. `version` es la de la librería, o None si no se sabe;
    `complete` en false avisa que ese razonador no soporta todas las
    consultas (ELK).
    """
    return call_owl_json(project_id, 'availableReasonersJson')


def activate_reasoner(project_id, user, reasoner_id=None):
    """Prende un razonador para el usuario.

    `reasoner_id` es uno de los `id` de `list_reasoners`. Sin id (o vacío)
    usa el predeterminado (HermiT). Un id desconocido levanta
    `GatewayOperationError`.

    Corre únicamente `isConsistent()`. Devuelve el estado, igual que
    `get_reasoner_status`.
    """
    return call_owl_json(project_id, 'activateReasonerJson', reasoner_id or '', user)


def join_reasoner(project_id, user, reasoner_id=None):
    """Suma al usuario al razonador de ese tipo que ya tiene prendido otro,
    sin calcular nada aunque esté desactualizado.

    Devuelve el estado, igual que `activate_reasoner`; o, si nadie tiene
    prendido ese tipo, `{joined: False, reasoner_name}` sin haber cambiado
    nada.
    """
    return call_owl_json(project_id, 'joinReasonerJson', reasoner_id or '', user)


def deactivate_reasoner(project_id, user):
    """Apaga el razonador del usuario; el de los demás sigue."""
    return call_owl_json(project_id, 'deactivateReasonerJson', user)


def sync_reasoner(project_id, user):
    """Recalcula el razonador del usuario sobre la ontología actual.

    Lo comparten quienes eligieron el mismo: se recalcula para todos.
    """
    return call_owl_json(project_id, 'syncReasonerJson', user)


def get_reasoner_status(project_id, user):
    """El razonador del usuario.

    Devuelve `{revision, reasoner_active, reasoner_id, consistent,
    has_results, stale, reasoner_revision, users}`: `stale` dice que lo
    calculado es de antes de la última edición, y `users` cuántos comparten
    la corrida.
    """
    return call_owl_json(project_id, 'reasonerStatusJson', user)


def get_unsatisfiable_classes(project_id, user):
    """Clases insatisfacibles (equivalentes a owl:Nothing) de toda la
    ontología, para que el editor las resalte donde aparezcan en el árbol.

    A diferencia del resto de las consultas del razonador, no es "por nodo":
    se pide aparte porque calcularla fuerza la clasificación completa.
    """
    return call_owl_json(project_id, 'getUnsatisfiableClassesJson', user)


def get_inferred_hierarchy(project_id, user):
    """Jerarquía de clases inferida COMPLETA (`{sub, super}` por cada
    relación directa que ve el razonador), en el mismo formato que
    `subclass_relations` para la asertada.

    Igual que `get_unsatisfiable_classes`, fuerza la clasificación completa
    y por eso no se calcula en `activate_reasoner`: se pide aparte, una
    única vez al abrir la vista "Jerarquía Inferida", en vez de pedir los
    hijos de cada nodo a medida que se expande.
    """
    return call_owl_json(project_id, 'getInferredHierarchyJson', user)


def get_inferred_axioms(project_id, user):
    """Axiomas inferidos por el razonador que todavía no están asertados en
    la ontología, para que la pestaña "Axiomas" los muestre primero y
    resaltados (mismo criterio que `get_inferred_hierarchy` para la
    jerarquía, pero para cualquier tipo de axioma).

    Igual que `get_unsatisfiable_classes`/`get_inferred_hierarchy`, fuerza la
    clasificación completa y no se calcula al activar el razonador: se pide
    aparte, una única vez al abrir la pestaña.
    """
    data = call_owl_json(project_id, 'getInferredAxiomsJson', user)
    data['axioms'] = [
        _finalize_axiom_entry(_normalize_java_axiom_entry(entry))
        for entry in data.get('axioms', [])
        if entry
    ]
    return data


def materialize_inferred_axioms(project_id, user):
    """Aserta en la ontología todos los axiomas inferidos disponibles.

    Exige el razonador del usuario al día: con lo calculado viejo responde
    `reasoner_usable: false` y no agrega nada.
    """
    return call_owl_json(
        project_id,
        'materializeInferredAxiomsJson',
        user,
    )


def explain_inconsistency(project_id, user):
    """Explicación de la inconsistencia: un subconjunto minimal de axiomas
    responsable, en Sintaxis Manchester.

    Sólo aplica con el razonador del usuario prendido, al día e
    inconsistente; en cualquier otro caso devuelve `{"applicable": false,
    "justification": []}`.
    """
    return call_owl_json(project_id, 'explainInconsistencyJson', user)


# ---------------------------------------------------------------------------
# Clases
# ---------------------------------------------------------------------------

def add_class(project_id, class_iri):
    return call_owl(project_id, 'addClass', class_iri)


def remove_class(project_id, class_iri, with_descendants=False):
    """Elimina una clase, sola o con todo lo que cuelga de ella.

    Son dos operaciones distintas y las dos son legítimas: sacar solo la clase
    deja a sus hijas colgando de owl:Thing, y sacarla con sus descendientes se
    lleva el subárbol. Por eso la pantalla pregunta cuál antes de borrar.

    Args:
        project_id: el proyecto.
        class_iri: la clase a eliminar.
        with_descendants: si además se van las que cuelgan de ella.

    Returns:
        La respuesta del gateway.
    """
    if with_descendants:
        return call_owl(project_id, 'removeClassWithDescendants', class_iri)
    return call_owl(project_id, 'removeClass', class_iri)


def get_descendant_classes(project_id, class_iri):
    """Las clases que cuelgan de esa, en cualquier nivel.

    Cuenta la misma jerarquía que muestra el árbol: los `SubClassOf` entre
    clases nombradas y la herencia que vive dentro de una equivalencia. Se pide
    antes de borrar, para poder decir exactamente qué se va a llevar.

    Args:
        project_id: el proyecto.
        class_iri: la clase de la que se cuelga.

    Returns:
        Lista de IRIs, sin la clase misma.
    """
    return call_owl_json(project_id, 'getDescendantClassesJson', class_iri)['descendants']


def add_subclass(project_id, sub, sup):
    return call_owl(project_id, 'addSubClassOf', sub, sup)


def remove_subclass(project_id, sub, sup):
    return call_owl(project_id, 'removeSubClassOf', sub, sup)


def set_equivalent_classes(project_id, class_a, class_b, remove=False):
    method = 'removeEquivalentClasses' if remove else 'addEquivalentClasses'
    return call_owl(project_id, method, class_a, class_b)


def add_disjoint_classes(project_id, iri_list):
    return call_owl(project_id, 'addDisjointClasses', iri_list)


def add_disjoint_union(project_id, target, components):
    return call_owl(project_id, 'addDisjointUnion', target, components)


# ---------------------------------------------------------------------------
# Propiedades de objeto
# ---------------------------------------------------------------------------

def add_object_property(project_id, property_iri):
    return call_owl(project_id, 'addObjectProperty', property_iri)


def remove_object_property(project_id, property_iri):
    return call_owl(project_id, 'removeObjectProperty', property_iri)


def add_object_property_with_domain_range(project_id, property_iri, domain_iri, range_iri):
    return call_owl(project_id, 'addObjectPropertyWithDomainRange', property_iri, domain_iri, range_iri)


def add_subobject_property(project_id, sub, sup):
    return call_owl(project_id, 'addSubObjectPropertyOf', sub, sup)


def add_property_characteristic(project_id, property_iri, characteristic):
    return call_owl(project_id, 'addObjectPropertyCharacteristic', property_iri, characteristic)


def add_property_chain(project_id, chain, super_prop):
    return call_owl(project_id, 'addSubPropertyChain', chain, super_prop)


def remove_property_chain(project_id, chain, super_prop):
    """Quita una cadena de propiedades."""
    return call_owl(project_id, 'removeSubPropertyChain', chain, super_prop)


# ---------------------------------------------------------------------------
# Propiedades de datos
# ---------------------------------------------------------------------------

def add_data_property(project_id, property_iri):
    return call_owl(project_id, 'addDataProperty', property_iri)


def remove_data_property(project_id, property_iri):
    return call_owl(project_id, 'removeDataProperty', property_iri)


def remove_annotation_property(project_id, property_iri):
    """Elimina una propiedad de anotación con todo lo que la usa."""
    return call_owl(project_id, 'removeAnnotationProperty', property_iri)


def configure_data_property(project_id, property_iri, sub_of=None, domain=None, range_=None, functional=None):
    """Aplica en secuencia los ajustes opcionales de una propiedad de datos.

    Cada paso se manda al gateway sólo si vino en el pedido; si alguno
    falla, se corta ahí (los pasos anteriores ya quedaron aplicados, igual
    que antes de este refactor).
    """
    if sub_of:
        call_owl(project_id, 'addSubDataPropertyOf', property_iri, sub_of)
    if domain or range_:
        call_owl(project_id, 'addDataPropertyDomainRange', property_iri, domain or '', range_ or '')
    if functional is True:
        call_owl(project_id, 'addDataPropertyFunctional', property_iri)


# ---------------------------------------------------------------------------
# Individuos
# ---------------------------------------------------------------------------

def add_individual(project_id, individual_iri):
    return call_owl(project_id, 'addIndividual', individual_iri)


def remove_individual(project_id, individual_iri):
    return call_owl(project_id, 'removeIndividual', individual_iri)


def add_class_assertion(project_id, individual, cls):
    return call_owl(project_id, 'addClassAssertion', individual, cls)


def remove_class_assertion(project_id, individual, cls):
    return call_owl(project_id, 'removeClassAssertion', individual, cls)


def add_object_property_assertion(project_id, subject, property_iri, object_iri):
    return call_owl(project_id, 'addObjectPropertyAssertion', subject, property_iri, object_iri)


def remove_object_property_assertion(project_id, subject, property_iri, object_iri):
    return call_owl(project_id, 'removeObjectPropertyAssertion', subject, property_iri, object_iri)


def add_data_property_assertion(project_id, individual, property_iri, value, datatype='', lang=''):
    """Le da un valor a un individuo, con su tipo.

    Args:
        datatype: el tipo del valor; vacío toma el rango de la propiedad.
        lang: el idioma, para un texto con idioma.
    """
    return call_owl(
        project_id, 'addDataPropertyAssertion', individual, property_iri, value, datatype, lang)


def remove_data_property_assertion(
        project_id, individual, property_iri, value, datatype='', lang=''):
    """Quita un valor de un individuo; con tipo, exactamente ese."""
    return call_owl(
        project_id, 'removeDataPropertyAssertion', individual, property_iri, value, datatype, lang)


def set_individual_identity(project_id, ind_a, ind_b, different=False):
    method = 'addDifferentIndividuals' if different else 'addSameIndividual'
    return call_owl(project_id, method, ind_a, ind_b)


# ---------------------------------------------------------------------------
# Anotaciones
# ---------------------------------------------------------------------------

def add_annotation_assertion(project_id, subject, property_iri, value, lang='', datatype=''):
    """Agrega una anotación conservando la identidad del literal.

    `lang` y `datatype` no son adorno: un literal con etiqueta de idioma es un
    axioma distinto de uno sin ella, así que sin esto editar una anotación en
    portugués la dejaba en un `xsd:string` sin idioma.
    """
    return call_owl(
        project_id, 'addAnnotationAssertion', subject, property_iri, value, lang, datatype
    )


def remove_annotation_assertion(project_id, subject, property_iri, value, lang='', datatype=''):
    """Quita una anotación puntual; los cinco campos tienen que coincidir.

    El gateway responde ERROR si no encontró nada que sacar. Antes se iba en
    silencio, y borrar una anotación con idioma decía que sí sin hacer nada.
    """
    return call_owl(
        project_id, 'removeAnnotationAssertion', subject, property_iri, value, lang, datatype
    )


# ---------------------------------------------------------------------------
# Axiomas Manchester
# ---------------------------------------------------------------------------

def add_manchester_axiom(project_id, manchester_axiom):
    """Agrega un axioma arbitrario expresado en Manchester OWL Syntax."""
    return call_owl(project_id, 'addManchesterAxiom', manchester_axiom)


def remove_manchester_axiom(project_id, manchester_axiom):
    """Elimina el axioma estructural descrito por el texto Manchester."""
    return call_owl(project_id, 'removeManchesterAxiom', manchester_axiom)


def parse_manchester_axiom(project_id, manchester_axiom):
    """Valida un axioma Manchester y devuelve su representación normalizada."""
    return call_owl(project_id, 'parseManchesterAxiom', manchester_axiom)


def contains_manchester_axiom(project_id, manchester_axiom):
    """Comprueba presencia estructural de un axioma, no igualdad textual."""
    return bool(call_owl(project_id, 'containsManchesterAxiom', manchester_axiom))


def begin_axiom_edit(project_id):
    """Empieza a editar un axioma: lo que se quite y agregue hasta cerrar es una edición.

    Args:
        project_id: proyecto cuya ontología se edita.
    """
    call_owl(project_id, 'beginAxiomEdit')


def finish_axiom_edit(project_id):
    """Cierra la edición: el axioma nuevo se queda con las anotaciones del de antes.

    Args:
        project_id: proyecto cuya ontología se edita.

    Returns:
        `{'carried': int, 'annotated': int}`: cuántas anotaciones tenía lo que
        salió, y a cuántos axiomas nuevos se les pasaron.
    """
    return call_owl_json(project_id, 'finishAxiomEdit')


def abort_axiom_edit(project_id):
    """Deshace la edición: vuelve lo que salió, con sus anotaciones, y se va lo que entró.

    No puede fallar por el gateway: se usa cuando algo ya falló.

    Args:
        project_id: proyecto cuya ontología se edita.
    """
    try:
        call_owl(project_id, 'abortAxiomEdit')
    except Exception:
        logger.warning('No se pudo deshacer la edición de axioma del proyecto %s', project_id, exc_info=True)


# ---------------------------------------------------------------------------
# Entidades (rename genérico, aplica a clase/propiedad/individuo)
# ---------------------------------------------------------------------------

def rename_entity(project_id, old_iri, new_iri, allow_merge=False):
    """Renombra una entidad, fusionando solo si se lo pidió explícitamente.

    Renombrar sobre una IRI ocupada no renombra: fusiona las dos entidades en
    una sola, y eso no se deshace renombrando de vuelta. Por eso el gateway lo
    rechaza salvo que `allow_merge` diga que alguien lo confirmó.

    Args:
        project_id: el proyecto.
        old_iri: la IRI actual.
        new_iri: la IRI nueva.
        allow_merge: si se acepta fusionar cuando la IRI destino ya existe.

    Returns:
        `"OK"`, o `"OK:MERGED"` cuando hubo fusión.
    """
    return call_owl(project_id, 'renameEntity', old_iri, new_iri, allow_merge)


# ---------------------------------------------------------------------------
# Catálogo de tipos de axioma "simples": estos metadatos siguen siendo la
# definición de cómo editar los axiomas estructurados desde el frontend.
# El listado ya no depende de estos getters: `list_axioms()` consume el
# listado unificado construido por OWLAPI y sólo reutilizamos esta tabla
# para las operaciones add/remove existentes.
# ---------------------------------------------------------------------------

_SIMPLE_AXIOM_TYPES = {
    'SubClassOf': {
        'category': 'class',
        'args': ['child', 'parent'],
        'add': 'addSubClassOf',
        'remove': 'removeSubClassOf',
        'list': 'getSubClassRelations',
    },
    'SubObjectPropertyOf': {
        'category': 'objectProperty',
        'args': ['child', 'parent'],
        'add': 'addSubObjectPropertyOf',
        'remove': 'removeSubObjectPropertyOf',
        'list': 'getSubObjectPropertyRelations',
    },
    'InverseObjectProperties': {
        'category': 'objectProperty',
        'args': ['prop', 'inverse'],
        'add': 'addInverseObjectProperties',
        'remove': 'removeInverseObjectProperties',
        'list': 'getInverseObjectPropertiesAxioms',
    },
    'ObjectPropertyDomain': {
        'category': 'objectProperty',
        'args': ['prop', 'domain'],
        'add': 'addObjectPropertyDomain',
        'remove': 'removeObjectPropertyDomain',
        'list': 'getObjectPropertyDomainAxioms',
    },
    'ObjectPropertyRange': {
        'category': 'objectProperty',
        'args': ['prop', 'range'],
        'add': 'addObjectPropertyRange',
        'remove': 'removeObjectPropertyRange',
        'list': 'getObjectPropertyRangeAxioms',
    },
    'FunctionalObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['functional'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getFunctionalObjectProperties',
    },
    'InverseFunctionalObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['inverse_functional'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getInverseFunctionalObjectProperties',
    },
    'TransitiveObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['transitive'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getTransitiveObjectProperties',
    },
    'SymmetricObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['symmetric'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getSymmetricObjectProperties',
    },
    'AsymmetricObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['asymmetric'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getAsymmetricObjectProperties',
    },
    'ReflexiveObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['reflexive'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getReflexiveObjectProperties',
    },
    'IrreflexiveObjectProperty': {
        'category': 'objectProperty',
        'args': ['prop'],
        'extra_args': ['irreflexive'],
        'add': 'addObjectPropertyCharacteristic',
        'remove': 'removeObjectPropertyCharacteristic',
        'list': 'getIrreflexiveObjectProperties',
    },
    'SubDataPropertyOf': {
        'category': 'dataProperty',
        'args': ['child', 'parent'],
        'add': 'addSubDataPropertyOf',
        'remove': 'removeSubDataPropertyOf',
        'list': 'getSubDataPropertyRelations',
    },
    'DataPropertyDomain': {
        'category': 'dataProperty',
        'args': ['prop', 'domain'],
        'add': 'addDataPropertyDomain',
        'remove': 'removeDataPropertyDomain',
        'list': 'getDataPropertyDomainAxioms',
    },
    'DataPropertyRange': {
        'category': 'dataProperty',
        'args': ['prop', 'range'],
        'add': 'addDataPropertyRange',
        'remove': 'removeDataPropertyRange',
        'list': 'getDataPropertyRangeAxioms',
    },
    'FunctionalDataProperty': {
        'category': 'dataProperty',
        'args': ['prop'],
        'add': 'addDataPropertyFunctional',
        'remove': 'removeDataPropertyFunctional',
        'list': 'getFunctionalDataProperties',
    },
    'ClassAssertion': {
        'category': 'individual',
        'args': ['individual', 'cls'],
        'add': 'addClassAssertion',
        'remove': 'removeClassAssertion',
        'list': 'getClassAssertions',
    },
    'ObjectPropertyAssertion': {
        'category': 'individual',
        'args': ['subject', 'prop', 'object'],
        'add': 'addObjectPropertyAssertion',
        'remove': 'removeObjectPropertyAssertion',
        'list': 'getObjectPropertyAssertions',
    },
    'NegativeObjectPropertyAssertion': {
        'category': 'individual',
        'args': ['subject', 'prop', 'object'],
        'add': 'addNegativeObjectPropertyAssertion',
        'remove': 'removeNegativeObjectPropertyAssertion',
        'list': 'getNegativeObjectPropertyAssertions',
    },
    'DataPropertyAssertion': {
        'category': 'individual',
        'args': ['individual', 'prop', 'value'],
        # El tipo y el idioma del valor: vacíos, el gateway toma el rango de
        # la propiedad. Sin ellos todo valor quedaba como texto.
        'optional_args': ['datatype', 'lang'],
        'add': 'addDataPropertyAssertion',
        'remove': 'removeDataPropertyAssertion',
        'list': 'getDataPropertyAssertions',
    },
    'NegativeDataPropertyAssertion': {
        'category': 'individual',
        'args': ['individual', 'prop', 'value'],
        'optional_args': ['datatype', 'lang'],
        'add': 'addNegativeDataPropertyAssertion',
        'remove': 'removeNegativeDataPropertyAssertion',
        'list': 'getNegativeDataPropertyAssertions',
    },
    # Las de anotación no tienen formulario en la pestaña Axiomas: se escriben
    # desde el panel de la propiedad, que usa esta misma ruta.
    'SubAnnotationPropertyOf': {
        'category': 'other',
        'args': ['child', 'parent'],
        'add': 'addSubAnnotationPropertyOf',
        'remove': 'removeSubAnnotationPropertyOf',
        'list': 'getSubAnnotationPropertyRelations',
    },
    'AnnotationPropertyDomain': {
        'category': 'other',
        'args': ['prop', 'domain'],
        'add': 'addAnnotationPropertyDomain',
        'remove': 'removeAnnotationPropertyDomain',
        'list': 'getAnnotationPropertyDomainAxioms',
    },
    'AnnotationPropertyRange': {
        'category': 'other',
        'args': ['prop', 'range'],
        'add': 'addAnnotationPropertyRange',
        'remove': 'removeAnnotationPropertyRange',
        'list': 'getAnnotationPropertyRangeAxioms',
    },
}


def _split_iri_list(value):
    """Normaliza un campo "de lista" a `list[str]`, sin vacíos ni espacios.

    Acepta tanto una lista real (si el frontend algún día manda un array
    JSON) como un string separado por comas.
    """
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        items = value
    else:
        items = str(value).split(',')
    return [item.strip() for item in items if item and item.strip()]


def _clean_scalar(value):
    """Recorta espacios si `value` es un string; lo deja igual si no."""
    return value.strip() if isinstance(value, str) else value


def _build_simple_args(type_id, spec, fields):
    args = []
    for key in spec.get('args', []):
        value = _clean_scalar(fields.get(key))
        if not value:
            raise InvalidAxiomFields(f'"{type_id}" necesita el campo "{key}"')
        args.append(value)
    args.extend(spec.get('extra_args', []))
    # Los opcionales van siempre, vacíos si no vinieron: el gateway los
    # recibe por posición y elige el método por la cantidad.
    args.extend(_clean_scalar(fields.get(key)) or '' for key in spec.get('optional_args', []))
    return args


# ---------------------------------------------------------------------------
# Tipos de axioma "especiales": no entran en el esquema de arriba porque su
# forma no es "N campos sueltos en orden". Cada uno tiene su propio armado
# de argumentos (alta/baja).
# ---------------------------------------------------------------------------

def _nary_axiom_handler(type_id, pair, noun):
    """Arma el handler de un axioma entre varios miembros.

    Equivalencias, disjunciones y mismos o distintos individuos se pueden
    escribir entre más de dos, y el editor estructurado los manda como una
    lista en `members`. Un par suelto (`classA`/`classB`, …) se sigue
    aceptando: es lo que mandan los paneles que arman de a dos. El gateway
    recibe la lista entera en el método del mismo nombre que el tipo.

    Args:
        type_id: el tipo de axioma, que da nombre a los métodos del gateway.
        pair: los dos campos del par, en orden.
        noun: cómo se nombran los miembros en el mensaje de error.

    Returns:
        El handler, con la firma de `_SPECIAL_AXIOM_HANDLERS`.
    """
    def apply(project_id, fields, action):
        members = _split_iri_list(fields.get('members')) or _split_iri_list(
            [fields.get(pair[0]), fields.get(pair[1])]
        )
        if len(members) < 2:
            raise InvalidAxiomFields(f'"{type_id}" necesita al menos 2 {noun}')
        method = f'add{type_id}' if action == 'add' else f'remove{type_id}'
        return call_owl(project_id, method, members)

    return apply


_NARY_AXIOM_TYPES = {
    'EquivalentClasses': (('classA', 'classB'), 'clases'),
    'DisjointClasses': (('classA', 'classB'), 'clases'),
    'EquivalentObjectProperties': (('propA', 'propB'), 'propiedades'),
    'DisjointObjectProperties': (('propA', 'propB'), 'propiedades'),
    'EquivalentDataProperties': (('propA', 'propB'), 'propiedades'),
    'DisjointDataProperties': (('propA', 'propB'), 'propiedades'),
    'SameIndividual': (('indA', 'indB'), 'individuos'),
    'DifferentIndividuals': (('indA', 'indB'), 'individuos'),
}


def _apply_disjoint_union(project_id, fields, action):
    parent = (fields.get('parent') or '').strip()
    members = _split_iri_list(fields.get('members'))
    if not parent:
        raise InvalidAxiomFields('"DisjointUnion" necesita el campo "parent"')
    if not members:
        raise InvalidAxiomFields('"DisjointUnion" necesita el campo "members" (subclases)')
    method = 'addDisjointUnion' if action == 'add' else 'removeDisjointUnion'
    return call_owl(project_id, method, parent, members)


def _apply_has_key(project_id, fields, action):
    cls = (fields.get('cls') or '').strip()
    keys = _split_iri_list(fields.get('keys'))
    if not cls:
        raise InvalidAxiomFields('"HasKey" necesita el campo "cls"')
    if not keys:
        raise InvalidAxiomFields('"HasKey" necesita el campo "keys" (propiedades clave)')

    object_properties = set(call_owl(project_id, 'getObjectProperties'))
    data_properties = set(call_owl(project_id, 'getDataProperties'))
    object_keys, data_keys, unknown = [], [], []
    for key in keys:
        if key in object_properties:
            object_keys.append(key)
        elif key in data_properties:
            data_keys.append(key)
        else:
            unknown.append(key)
    if unknown:
        raise InvalidAxiomFields(
            '"HasKey": no son propiedades declaradas en la ontología: ' + ', '.join(unknown)
        )

    method = 'addHasKey' if action == 'add' else 'removeHasKey'
    return call_owl(project_id, method, cls, object_keys, data_keys)


_SPECIAL_AXIOM_HANDLERS = {
    **{
        type_id: _nary_axiom_handler(type_id, pair, noun)
        for type_id, (pair, noun) in _NARY_AXIOM_TYPES.items()
    },
    'DisjointUnion': _apply_disjoint_union,
    'HasKey': _apply_has_key,
}


# Los tipos de `_SIMPLE_AXIOM_TYPES` ya declaran su orden en `args`, donde el
# primero es el sujeto. Los especiales no pasan por `args`, así que su sujeto se
# nombra acá, en el mismo orden en que lo busca su handler.
_SPECIAL_AXIOM_SUBJECTS = {
    **{type_id: ('members', pair[0]) for type_id, (pair, _) in _NARY_AXIOM_TYPES.items()},
    'DisjointUnion': ('parent',),
    'HasKey': ('cls',),
}


def axiom_types():
    """Todos los tipos de axioma que el editor sabe aplicar."""
    return set(_SIMPLE_AXIOM_TYPES) | set(_SPECIAL_AXIOM_HANDLERS)


def axiom_subject_fields(type_id):
    """Campos que identifican al sujeto de un axioma, en orden de preferencia.

    Quien audita necesita decir *sobre qué* fue el cambio, y el body de
    `/axioms/add|remove/` trae los campos sin marcar cuál es el sujeto. Sale de
    la misma declaración que usa la llamada al gateway, así que no puede
    desincronizarse con ella.

    Args:
        type_id: id del tipo de axioma.

    Returns:
        Tupla de nombres de campo, vacía si el tipo no se conoce.
    """
    spec = _SIMPLE_AXIOM_TYPES.get(type_id)
    if spec is not None:
        return tuple(spec['args'])
    return _SPECIAL_AXIOM_SUBJECTS.get(type_id, ())


# ---------------------------------------------------------------------------
# Listado unificado de axiomas
# ---------------------------------------------------------------------------

def _normalize_java_axiom_entry(entry):
    """Valida la forma de una entrada de axioma que ya armó Java.

    Antes cada axioma viajaba como un string JSON aparte —una llamada por
    fila— y esta función lo parseaba. Ahora, igual que las anotaciones,
    `getAxiomsJson` arma el payload entero (con la página ya filtrada y
    cortada) de una sola vez, así que acá sólo queda validar que cada entrada
    tenga los campos que Java calcula a partir del mismo OWLAxiom: tipo,
    categoría, representación lógica, Manchester y campos estructurados.
    """
    if not isinstance(entry, dict):
        raise GatewayOperationError('El gateway devolvió un axioma que no es un objeto JSON')

    required = ('typeId', 'category', 'editor', 'logic', 'manchester', 'fields')
    missing = [key for key in required if key not in entry]
    if missing:
        raise GatewayOperationError(
            'El gateway devolvió un axioma sin campos obligatorios: ' + ', '.join(missing)
        )

    if not isinstance(entry['fields'], dict):
        entry['fields'] = {}

    return entry


def _axiom_entry_id(entry):
    """Construye el identificador de UI sin depender de un ID interno de OWLAPI.

    Para axiomas estructurados se conserva el esquema histórico basado en
    `typeId + fields`; para los axiomas Manchester el texto canónico devuelto
    por Java forma parte de la huella porque no tienen campos estructurados.
    """
    fields = entry.get('fields') or {}
    if entry.get('editor') == 'structured' and fields:
        fingerprint = '|'.join(
            f'{key}={fields[key]}' for key in sorted(fields)
        )
    else:
        fingerprint = entry.get('manchester') or entry.get('logic') or ''

    digest = hashlib.sha1(
        f"{entry.get('typeId', '')}|{fingerprint}".encode('utf-8')
    ).hexdigest()[:12]
    return f"{entry.get('typeId', 'Axiom')}:{digest}"


def _finalize_axiom_entry(entry):
    """Añade la ID de UI manteniendo intactas las representaciones de Java."""
    entry = dict(entry)
    entry['id'] = _axiom_entry_id(entry)
    return entry


def list_axioms(project_id, query='', category='', limit=AXIOMS_PAGE, offset=0, rendering=None,
                subject='', key=''):
    """Una página de axiomas lógicos que coinciden con `query` y `category`.

    Mismo esquema que `get_structure_section('annotations', ...)`: Java
    filtra por `query` (texto libre) y `category` (igualdad exacta: class,
    objectProperty, dataProperty, individual u other), corta a `limit` desde
    `offset` y arma el JSON entero de una sola vez (revision, axioms, total,
    offset, limit), así que acá sólo se completa la ID de UI de cada
    entrada —que no depende de OWLAPI— y se devuelve el payload tal cual.

    Con `rendering`, `query` también se compara con el texto que ve quien
    busca: el axioma con cada entidad nombrada en su modo "Mostrar como".

    Con `subject`, la página es la de la pestaña abierta desde el panel de esa
    entidad: los axiomas que la nombran, con el de `key` primero, y `query` y
    `category` no se usan.

    `limit` nunca supera `AXIOMS_PAGE`: sin ese tope una ontología grande
    podría pedir su listado completo de axiomas de una vez.

    Args:
        project_id: proyecto cuya ontología se lista.
        query: texto libre a buscar.
        category: class, objectProperty, dataProperty, individual u other;
            vacía o "all" no filtra.
        limit: tamaño de la página.
        offset: desde dónde.
        rendering: el "Mostrar como" de quien busca, o None.
        subject: IRI de la entidad desde cuyo panel se abrió, o vacío.
        key: clave del axioma elegido en ese panel, la misma de sus anotaciones.

    Returns:
        El payload de Java (`revision`, `axioms`, `total`, `offset`, `limit`),
        con la ID de UI agregada a cada axioma.
    """
    limit = min(max(limit, 0), AXIOMS_PAGE)
    offset = max(offset, 0)

    if subject:
        data = call_owl_json(project_id, 'getAxiomsForJson', subject, key or '', limit, offset)
    elif rendering:
        data = call_owl_json(
            project_id, 'getAxiomsJson', query or '', category or '',
            rendering_json(rendering), limit, offset,
        )
    else:
        data = call_owl_json(project_id, 'getAxiomsJson', query or '', category or '', limit, offset)
    data['axioms'] = [
        _finalize_axiom_entry(_normalize_java_axiom_entry(entry))
        for entry in data.get('axioms', [])
        if entry
    ]
    return data


# ---------------------------------------------------------------------------
# Edición de axiomas
# ---------------------------------------------------------------------------

def apply_axiom(project_id, type_id, fields, action):
    """Agrega (`action='add'`) o quita (`action='remove'`) un axioma
    puntual del editor estructurado, usando los valores de `fields`.

    Los axiomas complejos no pasan por esta ruta: el frontend puede enviarlos
    directamente como Manchester mediante `add_manchester_axiom` /
    `remove_manchester_axiom`.
    """
    if action not in ('add', 'remove'):
        raise ValueError(f'action inválido: {action!r}')

    if type_id in _SPECIAL_AXIOM_HANDLERS:
        return _SPECIAL_AXIOM_HANDLERS[type_id](project_id, fields, action)

    spec = _SIMPLE_AXIOM_TYPES.get(type_id)
    if spec is None:
        raise UnknownAxiomType(f'Tipo de axioma desconocido: {type_id}')

    args = _build_simple_args(type_id, spec, fields)
    method_name = spec['add'] if action == 'add' else spec['remove']
    return call_owl(project_id, method_name, *args)
