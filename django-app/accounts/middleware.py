"""Deja a los superusuarios fuera de la aplicación.

Un superusuario administra el sistema desde el panel de Django y no participa
de proyectos. El panel y la aplicación comparten la cookie de sesión, así que
quien entra a /admin/ llegaría a la API ya autenticado si nada lo impidiera.
"""

from django.contrib.auth.models import AnonymousUser


class AdminOnlySuperuserMiddleware:
    """Hace que la API trate a un superusuario como si no hubiera sesión.

    No corta el pedido: lo deja seguir como anónimo, así cada vista responde lo
    mismo que sin sesión (401, o `authenticated: false` en la consulta de
    sesión) y la aplicación muestra la pantalla de acceso. La sesión no se
    toca, de modo que el panel sigue abierto.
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
            request: pedido HTTP, con `user` ya resuelto por
                `AuthenticationMiddleware`.

        Returns:
            La respuesta de la vista.
        """
        if request.path_info.startswith('/api/') and request.user.is_superuser:
            request.user = AnonymousUser()
        return self.get_response(request)
