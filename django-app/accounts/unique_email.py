"""Que no haya dos cuentas con el mismo email.

Lo garantiza un índice de la base (migración 0011), sin distinguir mayúsculas y
sin contar los vacíos. Es un índice y no una restricción del modelo porque el
usuario es el de Django. Lo de acá sirve para avisar antes de chocar con él y
para reconocer el choque, si dos pedidos llegan a la vez.
"""

from django.contrib.auth import get_user_model


EMAIL_UNIQUE_INDEX = 'auth_user_email_ci_unique'
EMAIL_TAKEN_ERROR = 'Ese email ya esta registrado'


def is_email_taken(email, *, exclude=None):
    """Si otra cuenta ya usa ese email.

    Args:
        email: el email.
        exclude: la cuenta que se está editando, si la hay.

    Returns:
        True si está en uso. Vacío nunca lo está.
    """
    if not email:
        return False
    users = get_user_model().objects.filter(email__iexact=email)
    if exclude is not None:
        users = users.exclude(pk=exclude.pk)
    return users.exists()


def is_email_conflict(error):
    """Si una escritura falló por el índice del email.

    Args:
        error: el IntegrityError.

    Returns:
        True si fue por el email, False si fue por otra cosa.
    """
    diagnostics = getattr(error.__cause__, 'diag', None)
    return getattr(diagnostics, 'constraint_name', None) == EMAIL_UNIQUE_INDEX
