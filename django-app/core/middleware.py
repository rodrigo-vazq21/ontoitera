"""Qué responde la API cuando PostgreSQL no está."""

import logging

from django.db import InterfaceError, OperationalError
from django.http import JsonResponse


logger = logging.getLogger(__name__)

# Lo que ve el usuario. El detalle técnico, con la dirección de la base, va al
# registro del servidor: a quien usa la aplicación no le sirve.
UNAVAILABLE_MESSAGE = (
    'Se perdió la conexión con el servidor. Si el problema persiste, contacte a '
    'un administrador del sistema.'
)

DATABASE_DOWN = (OperationalError, InterfaceError)


def unavailable_response(exc):
    """La respuesta para cuando la base no pudo atender un pedido.

    Args:
        exc: la excepción que cortó la operación. Se registra, no se muestra.

    Returns:
        JsonResponse 503 con `UNAVAILABLE_MESSAGE` y el código
        `database_unavailable`.
    """
    logger.warning('Base de datos no disponible: %s', exc)
    return JsonResponse(
        {'error': UNAVAILABLE_MESSAGE, 'code': 'database_unavailable'}, status=503,
    )


class DatabaseUnavailableMiddleware:
    """Responde 503 cuando la base falla, en vez de la página de error de Django.

    Hay dos momentos en que falla, y cada uno necesita lo suyo:

    - Al leer la sesión, que está en la base. Pasa antes de la vista, y es lo
      primero que falla en casi todo pedido con sesión. `process_exception` no
      lo ve, porque solo recibe lo que levanta la vista, y el `try` tiene que
      estar acá: Django convierte la excepción de cada middleware en una
      respuesta 500 antes de devolverle el control al anterior.
    - A mitad de una vista, si la base se cae mientras atiende. Eso sí llega a
      `process_exception`.

    Solo para la API: el panel de Django sigue mostrando sus propias páginas.
    """

    def __init__(self, get_response):
        """Guarda el resto de la cadena.

        Args:
            get_response: el middleware siguiente, o la vista.
        """
        self.get_response = get_response

    def __call__(self, request):
        """Atiende un pedido, leyendo la sesión acá para poder atrapar la falla.

        Args:
            request: pedido HTTP, con `user` sin resolver todavía.

        Returns:
            La respuesta 503, o la de la vista.
        """
        if request.path_info.startswith('/api/'):
            try:
                request.user.is_authenticated
            except DATABASE_DOWN as exc:
                return unavailable_response(exc)
        return self.get_response(request)

    def process_exception(self, request, exception):
        """Traduce la caída de la base; cualquier otra excepción sigue su curso.

        Args:
            request: pedido HTTP.
            exception: lo que levantó la vista.

        Returns:
            La respuesta 503, o None para que Django siga con la excepción.
        """
        if request.path_info.startswith('/api/') and isinstance(exception, DATABASE_DOWN):
            return unavailable_response(exception)
        return None
