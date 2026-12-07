"""Los correos que manda la aplicación, cada uno en HTML y en texto plano.

Salen en el idioma de quien los recibe (`UserPreference.language_for`). El texto
de una notificación es la excepción: se guarda ya redactado en español.

El texto no se saca del HTML: quitarle las etiquetas pegaba los párrafos
("...es:562446Vence en 10 minutos") y dejaba las entidades sin traducir
(`&quot;`). Las dos versiones salen de los mismos párrafos, escritos sin marcas.
"""

from html import escape
from typing import NamedTuple

from django.conf import settings


class EmailContent(NamedTuple):
    """Un correo listo para mandar.

    Attributes:
        subject: el asunto.
        html: el cuerpo con formato.
        text: el mismo cuerpo, para quien lo lee sin formato y para el log.
    """

    subject: str
    html: str
    text: str


def _compose(subject, paragraphs, *, title='', code=''):
    """Arma las dos versiones de un correo.

    Args:
        subject: el asunto.
        paragraphs: los párrafos, en texto. Un salto de línea adentro de uno se
            conserva.
        title: título opcional, arriba de todo.
        code: código a destacar, después del primer párrafo.

    Returns:
        El EmailContent.
    """
    html, text = [], []
    if title:
        html.append(f'<h2 style="color:#0877dc">{escape(title)}</h2>')
        text.append(title)
    for index, paragraph in enumerate(paragraphs):
        lines = '<br>'.join(escape(line) for line in paragraph.splitlines())
        html.append(f'<p style="font-size:16px;line-height:1.5">{lines}</p>')
        text.append(paragraph)
        if code and index == 0:
            html.append(
                f'<p style="font-size:32px;font-weight:bold;letter-spacing:6px">{escape(code)}</p>'
            )
            text.append(code)

    body = ''.join(html)
    return EmailContent(
        subject=subject,
        html=(
            '<!doctype html><html><body style="font-family:Arial,sans-serif;color:#17212b">'
            f'{body}</body></html>'
        ),
        text='\n\n'.join(text) + '\n',
    )


def verification_email(code, minutes, language='es'):
    """El código para activar una cuenta recién registrada.

    Args:
        code: el código.
        minutes: en cuántos minutos vence.
        language: el idioma de quien lo recibe.

    Returns:
        El EmailContent.
    """
    if language == 'en':
        return _compose(
            f'Verify your email for {settings.APP_DISPLAY_NAME}',
            [
                'Your verification code is:',
                f'It expires in {minutes} minutes.',
                'If you did not request this account, ignore this email.',
            ],
            code=code,
        )
    return _compose(
        f'Verificá tu email de {settings.APP_DISPLAY_NAME}',
        [
            'Tu código de verificación es:',
            f'Vence en {minutes} minutos.',
            'Si no solicitaste esta cuenta, ignorá este correo.',
        ],
        code=code,
    )


def email_change_email(code, minutes, language='es'):
    """El código para pasar una cuenta a otro email. Va al email nuevo.

    Args:
        code: el código.
        minutes: en cuántos minutos vence.
        language: el idioma de quien lo recibe.

    Returns:
        El EmailContent.
    """
    if language == 'en':
        return _compose(
            f'Confirm your new email for {settings.APP_DISPLAY_NAME}',
            [
                'Enter this code in the application to use this email in your account:',
                f'It expires in {minutes} minutes.',
                'If you did not request this change, ignore this email.',
            ],
            code=code,
        )
    return _compose(
        f'Confirmá tu nuevo email de {settings.APP_DISPLAY_NAME}',
        [
            'Ingresá este código en la aplicación para usar este email en tu cuenta:',
            f'Vence en {minutes} minutos.',
            'Si no pediste este cambio, ignorá este correo.',
        ],
        code=code,
    )


def password_reset_email(code, minutes, language='es'):
    """El código para recuperar la contraseña.

    Args:
        code: el código.
        minutes: en cuántos minutos vence.
        language: el idioma de quien lo recibe.

    Returns:
        El EmailContent.
    """
    if language == 'en':
        title = f'Recover your {settings.APP_DISPLAY_NAME} password'
        return _compose(
            title,
            [
                'Enter this code in the application:',
                f'The code lasts {minutes} minutes.',
                'If you did not ask for it, ignore this email.',
            ],
            title=title,
            code=code,
        )
    title = f'Recuperá tu contraseña de {settings.APP_DISPLAY_NAME}'
    return _compose(
        title,
        [
            'Ingresá este código en la aplicación:',
            f'El código dura {minutes} minutos.',
            'Si no lo pediste, ignorá este correo.',
        ],
        title=title,
        code=code,
    )


def notification_email(message, language='es'):
    """La copia por correo de un aviso de la campana.

    Args:
        message: el texto del aviso, tal como se guardó.
        language: el idioma de quien lo recibe.

    Returns:
        El EmailContent.
    """
    if language == 'en':
        title = f'New notification from {settings.APP_DISPLAY_NAME}'
        return _compose(
            title,
            [message, 'You can also see it in the application.'],
            title=title,
        )
    title = f'Nueva notificación de {settings.APP_DISPLAY_NAME}'
    return _compose(
        title,
        [message, 'También podés verla dentro de la aplicación.'],
        title=title,
    )
