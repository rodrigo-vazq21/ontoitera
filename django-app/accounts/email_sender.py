"""Transporte intercambiable para los correos transaccionales de cuentas."""

import logging
import threading
from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from email.utils import formataddr

from django.conf import settings
from django.core.mail import EmailMultiAlternatives, get_connection
from django.db import close_old_connections, connection as db_connection

logger = logging.getLogger("accounts.email")


class EmailSender(ABC):
    """Interfaz mínima que desacopla la lógica de cuentas del proveedor."""

    @abstractmethod
    def send(self, to, subject, html, text):
        """Envía un correo en sus dos versiones.

        Args:
            to: a quién.
            subject: el asunto.
            html: el cuerpo con formato.
            text: el mismo cuerpo en texto plano.
        """


class SmtpEmailSender(EmailSender):
    """Envío real mediante el SMTP configurado en variables de entorno."""

    def send(self, to, subject, html, text):
        backend = settings.EMAIL_BACKEND
        connection_options = {}
        if backend == "django.core.mail.backends.smtp.EmailBackend":
            connection_options = {
                "host": settings.SMTP_HOST,
                "port": settings.SMTP_PORT,
                "username": settings.SMTP_USERNAME,
                "password": settings.SMTP_PASSWORD,
                "use_tls": settings.SMTP_USE_TLS,
                "timeout": settings.SMTP_TIMEOUT_SECONDS,
            }
        connection = get_connection(backend=backend, **connection_options)
        from_email = formataddr((settings.SMTP_FROM_NAME, settings.SMTP_FROM_EMAIL))
        message = EmailMultiAlternatives(
            subject=subject,
            body=text,
            from_email=from_email,
            to=[to],
            connection=connection,
        )
        message.attach_alternative(html, "text/html")
        message.send(fail_silently=False)


class LogEmailSender(EmailSender):
    """Transporte de desarrollo: deja el correo en el log y no usa la red."""

    def send(self, to, subject, html, text):
        logger.info("Correo simulado\nPara: %s\nAsunto: %s\n\n%s", to, subject, text)


def get_email_sender():
    """Elige SMTP solo cuando toda su configuración obligatoria está presente."""
    configured = all((
        settings.SMTP_HOST,
        settings.SMTP_PORT,
        settings.SMTP_USERNAME,
        settings.SMTP_PASSWORD,
        settings.SMTP_FROM_EMAIL,
        settings.SMTP_FROM_NAME,
    ))
    return SmtpEmailSender() if configured else LogEmailSender()


_executor = None
_executor_lock = threading.Lock()


def run_in_background(task, *args):
    """Manda un correo sin hacer esperar a quien lo provocó.

    Un solo hilo por proceso, que los manda de a uno: con un hilo por correo,
    avisarle a un equipo entero abriría todas las conexiones a la vez. Se crea
    con el primer correo y no al importar, porque gunicorn divide el proceso
    después.

    No es para un correo del que dependa lo que sigue, como el código de una
    cuenta nueva: acá un error solo se anota.

    Args:
        task: la función que lo manda.
        *args: sus argumentos.
    """
    if not settings.EMAIL_BACKGROUND:
        task(*args)
        return

    global _executor
    with _executor_lock:
        if _executor is None:
            _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="email")
        _executor.submit(_run_task, task, args)


def _run_task(task, args):
    """Corre una tarea en el hilo de los correos.

    Args:
        task: la función.
        args: sus argumentos.
    """
    # Fuera de un pedido, Django no recicla la conexión a la base.
    close_old_connections()
    try:
        task(*args)
    except Exception:
        logger.exception("Falló el envío de un correo en segundo plano")
    finally:
        db_connection.close()
