"""Las sesiones abiertas de una cuenta."""

from django.contrib.sessions.models import Session
from django.utils import timezone


def close_user_sessions(user):
    """Invalida todas las sesiones Django abiertas de la cuenta.

    Args:
        user: la cuenta.
    """
    session_ids = []
    for session in Session.objects.filter(expire_date__gte=timezone.now()).iterator():
        if str(session.get_decoded().get('_auth_user_id')) == str(user.pk):
            session_ids.append(session.session_key)
    if session_ids:
        Session.objects.filter(session_key__in=session_ids).delete()
