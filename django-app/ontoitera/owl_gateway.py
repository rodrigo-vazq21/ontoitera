"""
Módulo de integración con el gateway Java (Py4J + OWL API).

El proceso Java mantiene una ontología por proyecto: `entry_point` es un
registro y `forProject(id)` devuelve el objeto con las operaciones de OWL API
sobre esa ontología. Por eso todo pasa por `get_owl(project_id)` y no por un
objeto global: dos proyectos distintos trabajan en paralelo sin estorbarse.
"""
import logging

from django.http import JsonResponse
from py4j.java_gateway import JavaGateway, GatewayParameters
from py4j.protocol import Py4JNetworkError, Py4JJavaError


logger = logging.getLogger(__name__)

_gateway: JavaGateway | None = None

# Lo que ve el usuario cuando el gateway no responde. El detalle técnico, con la
# excepción de py4j y la dirección interna del proceso Java, va al registro del
# servidor: a quien usa la aplicación no le sirve, y describe la red interna.
UNAVAILABLE_MESSAGE = (
    'El servidor de ontologías no está disponible en este momento. '
    'Si el problema persiste, contacte a un administrador del sistema.'
)

# Lo que ve el usuario cuando el gateway contestó, pero la operación falló
# dentro de él. No es una caída: reintentar da lo mismo, porque falla con esa
# ontología en particular.
FAILED_MESSAGE = (
    'El servidor de ontologías no pudo completar la operación. '
    'Si el problema persiste, contacte a un administrador del sistema.'
)


def log_unavailable(exc):
    """Deja en el registro del servidor por qué no se pudo usar el gateway.

    Una conexión rechazada se anota sin traceback, porque solo dice que el
    proceso Java no está. Cualquier otra excepción lo lleva, porque puede ser un
    error del código y no del gateway.

    Args:
        exc: la excepción que cortó la operación.
    """
    if isinstance(exc, Py4JNetworkError):
        logger.warning('Gateway no disponible: %s', exc)
    else:
        logger.warning('Falla al usar el gateway', exc_info=exc)


def unavailable_response(exc):
    """La respuesta para cuando el gateway no pudo atender un pedido.

    Distingue por qué. Si Java levantó una excepción, el proceso está vivo y lo
    que falló es la operación, casi siempre por un caso que el código no
    contempla. Decir que el servidor no está disponible manda a reintentar algo
    que va a fallar igual. Cualquier otra excepción se trata como una caída.

    Args:
        exc: la excepción que cortó la operación. Se registra, no se muestra.

    Returns:
        JsonResponse 500 con `FAILED_MESSAGE` y el código `gateway_failed` si
        falló la operación en Java; si no, 503 con `UNAVAILABLE_MESSAGE` y el
        código `gateway_unavailable`.
    """
    log_unavailable(exc)
    if isinstance(exc, Py4JJavaError):
        return JsonResponse({'error': FAILED_MESSAGE, 'code': 'gateway_failed'}, status=500)
    return JsonResponse(
        {'error': UNAVAILABLE_MESSAGE, 'code': 'gateway_unavailable'}, status=503,
    )


class GatewayUnavailableMiddleware:
    """Responde 503 cuando una vista deja escapar una conexión rechazada.

    Las vistas atrapan los errores del gateway donde lo llaman, pero la carga de
    la ontología del proyecto, que va antes de cada lectura, se repite en
    decenas de vistas y deja pasar la caída. Acá se convierte en la misma
    respuesta que da el resto.
    """

    def __init__(self, get_response):
        """Guarda el resto de la cadena.

        Args:
            get_response: el middleware siguiente, o la vista.
        """
        self.get_response = get_response

    def __call__(self, request):
        """Atiende un pedido.

        Args:
            request: pedido HTTP.

        Returns:
            La respuesta de la vista.
        """
        return self.get_response(request)

    def process_exception(self, request, exception):
        """Traduce la caída del gateway; cualquier otra excepción sigue su curso.

        Args:
            request: pedido HTTP.
            exception: lo que levantó la vista.

        Returns:
            La respuesta 503, o None para que Django siga con la excepción.
        """
        if isinstance(exception, Py4JNetworkError):
            return unavailable_response(exception)
        return None


def get_gateway() -> JavaGateway:
    """La conexión py4j con el proceso Java, abriéndola si hace falta.

    La conexión se guarda en una global y se reusa: abrir un socket por llamada
    costaría más que la operación en sí.

    Returns:
        El `JavaGateway`. Que exista no garantiza que el proceso Java responda;
        eso lo dice `is_gateway_running`.
    """
    global _gateway
    if _gateway is None:
        _gateway = JavaGateway(gateway_parameters=GatewayParameters(auto_convert=True))
    return _gateway


def get_registry() -> object:
    """El objeto Java que reparte las ontologías por proyecto.

    Es lo único del gateway que no pertenece a un proyecto en particular: sirve
    para preguntar si está vivo y para soltar la ontología de un proyecto.

    Returns:
        El `entry_point` del gateway, con `ping`, `unload` y `forProject`.
    """
    return get_gateway().entry_point


def get_owl(project_id) -> object:
    """El objeto Java con la ontología de ese proyecto.

    Cada proyecto tiene el suyo, así que dos personas editando proyectos
    distintos no se estorban. Cada llamada cuenta como uso: un proyecto que se
    está usando no lo libera el barrido por inactividad.

    Args:
        project_id: PK del proyecto.

    Returns:
        El `ProjectOntology` de ese proyecto. Si nunca se cargó nada, viene
        vacío y listo para recibir una carga.
    """
    return get_registry().forProject(int(project_id))


def forget_project(project_id) -> bool:
    """Suelta la ontología del proyecto, descartando lo que no esté guardado.

    Es la contraparte en memoria de `repository.discard_worktree`. El trabajo
    sin guardar vive en la JVM y no en el archivo, así que resetear el árbol no
    descarta nada mientras el gateway siga sirviendo la versión editada.

    También es lo que hace falta cuando el archivo cambia por debajo, como al
    restaurar: el gateway decide qué tiene cargado **comparando rutas**, y la
    ruta no cambia, así que sin soltarlo seguiría entregando el contenido viejo.

    Que el trabajo sin guardar viva en la JVM tiene una contracara: una caída
    del proceso Java lo descarta igual que esta función, pero sin que nadie lo
    haya pedido. Falta un volcado periódico que acote esa ventana.

    Args:
        project_id: proyecto cuya ontología se suelta.

    Returns:
        True si había algo cargado. False si no, o si el gateway no responde:
        descartar no puede fallar por culpa del gateway.
    """
    try:
        return bool(get_registry().unload(int(project_id)))
    except Exception:
        return False


def peek_revision(project_id) -> str | None:
    """La revisión de la ontología en memoria del proyecto, sin cargarla.

    Es lo que consulta el pulso del proyecto cada pocos segundos, así que no
    pasa por `get_owl`: no crea una ontología vacía, no cuenta como uso para la
    liberación por inactividad y no espera el candado del proyecto, que un
    guardado o el razonador pueden tener tomado durante minutos.

    Args:
        project_id: PK del proyecto.

    Returns:
        `<epoch>:<revision>`; cadena vacía si el gateway no tiene nada cargado
        de ese proyecto, y None si el gateway no responde.
    """
    token = _peek('peekRevision', project_id)
    return None if token is None else str(token)


def peek_reasoner_stamp(project_id) -> int | None:
    """Cuántas veces se recalculó el razonador del proyecto, sin cargarlo.

    Las corridas del razonador son compartidas: si alguien sincroniza, cambia
    lo que ven los demás sin que cambie la ontología. Con las mismas garantías
    que `peek_revision`.

    Args:
        project_id: PK del proyecto.

    Returns:
        El contador (0 si no hay nada cargado), o None si el gateway no responde.
    """
    stamp = _peek('peekReasonerStamp', project_id)
    return None if stamp is None else int(stamp)


def _peek(method, project_id):
    """Llama a un método de consulta del registro que no carga ni espera.

    Args:
        method: nombre del método de `OWLGateway`.
        project_id: PK del proyecto.

    Returns:
        Lo que devuelva, o None si el gateway no responde.
    """
    global _gateway
    try:
        return getattr(get_registry(), method)(int(project_id))
    except Py4JNetworkError:
        # Igual que en `is_gateway_running`: el socket muerto no se reusa.
        _gateway = None
        return None
    except Exception:
        return None


def is_gateway_running() -> bool:
    """Si el proceso Java está vivo y contesta.

    Returns:
        True si respondió el ping. False si no hay conexión o si Java levantó un
        error, que se registra en la salida estándar.
    """
    global _gateway
    try:
        return bool(get_registry().ping())
    except Py4JNetworkError:
        # La conexión quedó inservible: se descarta para que el próximo intento
        # abra una nueva en vez de reusar un socket muerto.
        _gateway = None
        return False
    except Py4JJavaError as e:
        print(f"Gateway responde pero error en Java: {e}")
        return False
