"""Cómo se reconoce una cuenta dada de baja (ver `accounts.removal`).

Una cuenta dada de baja conserva su nombre y su email, para que se sepa quién
hizo lo que quedó en los proyectos ajenos y para que nadie más se registre con
ese email. Lo que la distingue es que no tiene acceso y que su usuario pasó a
ser `eliminado-<id>`. Se la reconoce por eso y no por una tabla aparte porque
el nombre se pide en cada fila de la auditoría, y así no cuesta una consulta.
"""

RETIRED_USERNAME_PREFIX = 'eliminado-'
RETIRED_LABEL = 'Usuario eliminado'


def is_retired(user):
    """Si la cuenta fue dada de baja.

    Args:
        user: la cuenta.

    Returns:
        True si no tiene acceso y su usuario es de los que pone la baja.
    """
    return not user.is_active and user.get_username().startswith(RETIRED_USERNAME_PREFIX)


def is_reserved_username(username):
    """Si un nombre de usuario es de los que pone la baja.

    Nadie puede registrarse con uno: su cuenta se mostraría como dada de baja
    apenas quedara inactiva.

    Args:
        username: el nombre pedido.

    Returns:
        True si no se puede usar.
    """
    return username.lower().startswith(RETIRED_USERNAME_PREFIX)
