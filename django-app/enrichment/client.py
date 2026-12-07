"""Cliente HTTP de la API de enriquecimiento (onto-pipeline).

Es lo único del backend que le habla a esa API. Usa solo la biblioteca estándar
para no sumar una dependencia por cuatro pedidos.

Dos clases de pedido, y no se mezclan:

- Los de la API (`/v1/...`) llevan la clave en `X-Auth-Key`.
- Los de los archivos (subir el corpus, bajar el resultado) van contra URLs
  firmadas del almacén. Esos **no** llevan la clave: la firma ya autoriza, y
  mandarle la clave del despliegue al almacén sería regalarla.

Las URLs del almacén las elige la API, no nosotros, así que antes de usarlas se
revisa a dónde apuntan: solo a direcciones públicas, igual que los owl:imports
del gateway (`SafeImportFetcher`). Si no, una API comprometida podría hacer que
el servidor le pida cosas a su propia red: gunicorn, la base, o el servicio de
metadatos de la nube.
"""

import http.client
import ipaddress
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings


# Tiempo máximo de cada pedido a la API. Ninguno hace trabajo pesado del lado de
# ella (los jobs se encolan y se consultan), así que 30 s sobra.
API_TIMEOUT_S = 30
# Subir o bajar un archivo sí puede tardar: va por otro canal y con más margen.
TRANSFER_TIMEOUT_S = 300
# Tope de lo que se acepta bajar: una ontología enriquecida no se acerca, y sin
# tope un almacén mal configurado nos llena el disco.
MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
# De a cuánto se mandan y se bajan los archivos: ninguno pasa entero por memoria.
TRANSFER_BLOCK_BYTES = 1024 * 1024

# Los únicos esquemas con que se habla con el almacén. `urllib` abre también
# `file:`, `ftp:` y `data:`: una URL `file:///…/.env` en la respuesta de un job
# haría que el servidor leyera sus propios archivos.
STORAGE_SCHEMES = ('http', 'https')


class PipelineError(Exception):
    """La API de enriquecimiento no pudo atender el pedido.

    Attributes:
        message: qué pasó, redactado para mostrarlo.
        status: código HTTP si la API llegó a contestar; None si ni siquiera se
            pudo hablar con ella.
    """

    def __init__(self, message, status=None):
        super().__init__(message)
        self.message = message
        self.status = status


class PipelineNotConfigured(PipelineError):
    """Falta la URL o la clave de la API en la configuración del servidor."""


def is_configured():
    """Si el servidor sabe a dónde y con qué clave hablarle a la API.

    Returns:
        True si hay URL y clave.
    """
    return bool(settings.ONTO_PIPELINE_URL and settings.ONTO_PIPELINE_KEY)


def _config():
    if not is_configured():
        raise PipelineNotConfigured(
            'La API de enriquecimiento no está configurada en el servidor '
        )
    return settings.ONTO_PIPELINE_URL, settings.ONTO_PIPELINE_KEY


def _error_message(raw, status):
    """Lo que dijo la API cuando rechazó un pedido.

    Contesta `{"error": ...}` cuando el que llama tiene algo que arreglar,
    `{"detail": ...}` en un 401 (lo arma FastAPI), y una lista en un 422 de
    validación.

    Args:
        raw: el cuerpo de la respuesta.
        status: el código HTTP.

    Returns:
        Un texto para mostrar.
    """
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        data = None

    if isinstance(data, dict):
        for key in ('error', 'detail'):
            value = data.get(key)
            if isinstance(value, str) and value:
                return value
            if isinstance(value, list) and value:
                first = value[0]
                if isinstance(first, dict) and first.get('msg'):
                    return str(first['msg'])
                return str(first)

    if status == 401:
        return 'La API rechazó la clave de acceso.'
    return f'La API respondió con un error ({status}).'


def _request(method, path, body=None):
    """Un pedido JSON a la API.

    Args:
        method: verbo HTTP.
        path: ruta bajo la URL base, con su `/v1`.
        body: lo que va como JSON, si va algo.

    Returns:
        El cuerpo de la respuesta ya parseado.

    Raises:
        PipelineError: si la API no contestó o contestó con un error.
    """
    base, key = _config()
    data = None if body is None else json.dumps(body).encode('utf-8')
    request = urllib.request.Request(
        f'{base}{path}',
        data=data,
        method=method,
        headers={
            'X-Auth-Key': key,
            'Accept': 'application/json',
            **({'Content-Type': 'application/json'} if data is not None else {}),
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=API_TIMEOUT_S) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        raise PipelineError(
            _error_message(exc.read(), exc.code), status=exc.code) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise PipelineError(
            f'No se pudo conectar con la API de enriquecimiento: {exc}') from exc

    try:
        return json.loads(raw) if raw else {}
    except ValueError as exc:
        raise PipelineError('La API contestó algo que no es JSON.') from exc


def create_upload(name, ontology, corpus):
    """Pide dónde subir los archivos de una corrida (`POST /v1/uploads`).

    El rol de cada archivo va en el campo y no en el nombre (`API-UPLOAD-ROLES`):
    la ontología en `ontology` y los documentos en `corpus`. Hace falta al menos
    una de las dos cosas: solo corpus es material extra para una sesión que ya
    tiene ontología, y solo ontología arranca una que todavía no leyó nada.

    Args:
        name: nombre legible del upload.
        ontology: nombre del archivo de la ontología, con su extensión y sin
            rutas (`pizza.ttl`), o None si el upload no lleva ontología.
        corpus: nombres de los documentos (PDF o texto plano).

    Returns:
        El upload, con un `PUT` firmado por archivo en `targets`; cada destino
        dice su `role` (`ontology` o `corpus`) y su `filename`.
    """
    body = {'name': name, 'corpus': list(corpus)}
    if ontology:
        body['ontology'] = ontology
    return _request('POST', '/v1/uploads', body)


def get_upload(upload_id):
    """Cómo quedó un upload: qué archivos llegaron y cuáles faltan.

    Nadie avisa cuándo terminó de subirse un archivo, así que esta es la forma
    de saberlo.
    """
    return _request('GET', f'/v1/uploads/{upload_id}')


def start_one_shot(upload_id, name):
    """Encola una pasada completa sin intervención (`suggest-one-shot`).

    Returns:
        El job. Hay que consultarlo hasta que termine.
    """
    return _request(
        'POST',
        '/v1/simple/suggest-one-shot',
        {'upload_id': upload_id, 'name': name},
    )


def start_train(upload_id, session_id, name):
    """Encola un entrenamiento: acumula corpus en una sesión (`simple/train`).

    Sin `session_id` la API crea una sesión nueva, y el upload tiene que traer
    también la ontología. Con `session_id` acumula sobre esa sesión (no la
    forkea) y alcanza con que el upload traiga corpus.

    Returns:
        El job. Su resultado es la sesión, no una ontología.
    """
    return _request(
        'POST',
        '/v1/simple/train',
        {'upload_id': upload_id, 'session_id': session_id, 'name': name},
    )


def start_suggest(session_id, upload_id=''):
    """Encola una propuesta sobre lo que acumuló una sesión (`simple/suggest`).

    No le escribe a la sesión: corre sobre un fork suyo. El `upload_id`, si va,
    trae corpus extra que entra a esta corrida y no a la sesión.

    Returns:
        El job. Su resultado es una ontología propuesta.
    """
    return _request(
        'POST',
        '/v1/simple/suggest',
        {'session_id': session_id, 'upload_id': upload_id},
    )


def get_job(job_id):
    """El estado de un job y, si terminó, su resultado."""
    return _request('GET', f'/v1/jobs/{job_id}')


def _storage_error_detail(raw):
    """Lo legible de la respuesta de error de un almacén tipo S3.

    S3 contesta XML con `<Code>` y `<Message>`; mostrar eso ("SignatureDoesNotMatch",
    "Request has expired") es lo que permite saber si la URL venció o la firma no
    cierra, en vez de un 403 mudo.
    """
    if not raw:
        return ''
    text = raw.decode('utf-8', errors='replace') if isinstance(raw, bytes) else str(raw)
    code = re.search(r'<Code>(.*?)</Code>', text, re.S)
    message = re.search(r'<Message>(.*?)</Message>', text, re.S)
    if code or message:
        return ': ' + ' — '.join(m.group(1).strip() for m in (code, message) if m)
    return ': ' + text.strip()[:200] if text.strip() else ''


# Las IPv6 que llevan una IPv4 adentro: la red las traduce a esa IPv4, así que
# valen lo que vale ella (`64:ff9b::a00:1` termina en 10.0.0.1).
_NAT64 = ipaddress.ip_network('64:ff9b::/96')
_IPV4_COMPATIBLE = ipaddress.ip_network('::/96')


def _embedded_ipv4(address):
    """La IPv4 que lleva adentro una IPv6, si lleva una.

    Args:
        address: la IPv6.

    Returns:
        La IPv4 de una mapeada (`::ffff:a.b.c.d`), 6to4 (`2002::/16`), NAT64
        (`64:ff9b::/96`) o compatible (`::a.b.c.d`); None si no es ninguna.
    """
    if address.ipv4_mapped is not None:
        return address.ipv4_mapped
    if address.sixtofour is not None:
        return address.sixtofour
    if address in _NAT64 or address in _IPV4_COMPATIBLE:
        return ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
    return None


def _is_public(address):
    """Si una IP es pública, que es lo único a lo que se le piden archivos.

    El mismo criterio que `SafeImportFetcher.isPublic` del gateway.

    Args:
        address: la IP, ya resuelta.

    Returns:
        False para loopback, privadas, link-local, NAT de proveedores,
        reservadas, multicast y las locales de IPv6, y para las IPv6 que
        llevan adentro una IPv4 de esas.
    """
    if address.version == 6:
        embedded = _embedded_ipv4(address)
        if embedded is not None:
            return _is_public(embedded)
        if address.is_site_local:
            return False
    return address.is_global and not address.is_multicast


def _is_pipeline_host(hostname, port):
    """Si la URL apunta al mismo servidor y puerto que la API configurada.

    Ese se permite aunque sea interno: lo eligió quien configuró el servidor,
    no la respuesta de la API. Es el caso de la API de prueba, que sirve su
    almacén en 127.0.0.1:9000.

    Args:
        hostname: el servidor de la URL del almacén.
        port: su puerto, explícito o el del esquema.

    Returns:
        True si coinciden servidor y puerto con `ONTO_PIPELINE_URL`.
    """
    configured = urllib.parse.urlsplit(settings.ONTO_PIPELINE_URL or '')
    if not configured.hostname:
        return False
    configured_port = configured.port or (443 if configured.scheme == 'https' else 80)
    return (configured.hostname.lower(), configured_port) == (hostname.lower(), port)


def _check_public_host(parts, what):
    """Exige que el servidor de una URL del almacén sea público.

    Se revisan todas las direcciones del nombre: alcanza con una interna para
    que la conexión pueda terminar ahí.

    Args:
        parts: la URL ya separada por `urlsplit`.
        what: qué se iba a hacer con ella, para el mensaje.

    Raises:
        PipelineError: si el nombre no existe o alguna de sus direcciones es
            interna.
    """
    port = parts.port or (443 if parts.scheme.lower() == 'https' else 80)
    if _is_pipeline_host(parts.hostname, port):
        return
    try:
        infos = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise PipelineError(
            f'No se encontró el servidor de la URL de {what}: {parts.hostname}') from exc
    for info in infos:
        # Una IPv6 link-local puede venir con su zona (`fe80::1%eth0`).
        address = ipaddress.ip_address(info[4][0].split('%')[0])
        if not _is_public(address):
            raise PipelineError(
                f'La API devolvió una URL de {what} que apunta a una dirección '
                f'interna ({parts.hostname}), y no se usa.')


def _storage_url_parts(url, what):
    """Las partes de una URL del almacén, si es una que se puede usar.

    Args:
        url: la URL que dio la API.
        what: qué se iba a hacer con ella, para el mensaje.

    Returns:
        El resultado de `urlsplit`.

    Raises:
        PipelineError: si no es `http` ni `https`, no dice a qué servidor ir,
            trae usuario y contraseña, o apunta a una dirección interna.
    """
    parts = urllib.parse.urlsplit(url)
    if parts.scheme.lower() not in STORAGE_SCHEMES or not parts.hostname:
        raise PipelineError(f'La API devolvió una URL de {what} inválida: {url[:80]}')
    if parts.username is not None or parts.password is not None:
        raise PipelineError(f'La API devolvió una URL de {what} con usuario y contraseña.')
    _check_public_host(parts, what)
    return parts


def put_file(url, path):
    """Sube un archivo a una URL firmada del almacén.

    Sin `X-Auth-Key`: ver el encabezado del módulo.

    Se arma el pedido a mano con `http.client` en vez de `urllib` para mandar lo
    mismo que `curl --upload-file` (lo que usa la guía de la API): el cuerpo y su
    `Content-Length`, **sin `Content-Type`**. `urllib` agrega uno por su cuenta
    (`application/x-www-form-urlencoded`) y, en una URL prefirmada con la firma
    vieja de S3, el tipo de contenido es parte de lo firmado: mandar uno que no
    se firmó hace que el almacén conteste 403 SignatureDoesNotMatch.

    El cuerpo se manda leyendo el archivo de a pedazos: un documento del corpus
    puede pesar 50 MB, y una ontología en Turtle, cientos.

    Args:
        url: la URL que devolvió `create_upload`.
        path: el archivo a subir.

    Raises:
        PipelineError: si el almacén rechazó la subida.
    """
    parts = _storage_url_parts(url, 'subida')
    connection_class = (
        http.client.HTTPSConnection if parts.scheme == 'https' else http.client.HTTPConnection)
    # Una URL firmada ya viene codificada; si trae algún carácter sin codificar
    # (un espacio en el nombre de un documento, por ejemplo) se lo codifica acá,
    # que es lo que haría curl. Lo ya codificado (`%20`) queda igual.
    safe = "/?&=%:+@!$'()*,;~-._"
    target = urllib.parse.quote(parts.path or '/', safe=safe)
    if parts.query:
        target += '?' + urllib.parse.quote(parts.query, safe=safe)

    connection = connection_class(
        parts.hostname, parts.port, timeout=TRANSFER_TIMEOUT_S, blocksize=TRANSFER_BLOCK_BYTES)
    try:
        with open(path, 'rb') as content:
            connection.putrequest('PUT', target, skip_accept_encoding=True)
            connection.putheader('Content-Length', str(os.fstat(content.fileno()).st_size))
            connection.endheaders()
            connection.send(content)
        response = connection.getresponse()
        body = response.read()
    except (OSError, http.client.HTTPException) as exc:
        raise PipelineError(f'No se pudo subir un archivo al almacén: {exc}') from exc
    finally:
        connection.close()

    if response.status >= 300:
        raise PipelineError(
            f'El almacén rechazó la subida de un archivo ({response.status})'
            f'{_storage_error_detail(body)}.',
            status=response.status,
        )


class _CheckedRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Sigue una redirección del almacén solo si el destino pasa los mismos
    controles que la URL original: si no, revisar la primera no serviría de
    nada, porque el almacén podría redirigir a una dirección interna."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _storage_url_parts(newurl, 'redirección del almacén')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _storage_opener():
    """Un `urllib` que solo sabe hablar `http` y `https`.

    El de siempre (`urlopen`) también abre `file:`, `ftp:` y `data:`, y sigue
    redirecciones a `ftp:`. Revisar la URL que dio la API no alcanza: el
    almacén podría redirigir a otro lado. Este no tiene con qué abrir nada más,
    y cualquier otro esquema es un `URLError` (`UnknownHandler`; sin él,
    `open` devolvería None en silencio). Cada redirección pasa además por
    `_storage_url_parts`.
    """
    opener = urllib.request.OpenerDirector()
    for handler in (
        urllib.request.UnknownHandler(),
        urllib.request.HTTPHandler(),
        urllib.request.HTTPSHandler(),
        _CheckedRedirectHandler(),
        urllib.request.HTTPDefaultErrorHandler(),
        urllib.request.HTTPErrorProcessor(),
    ):
        opener.add_handler(handler)
    return opener


def download(url, target):
    """Baja un archivo de una URL firmada del almacén y lo escribe en `target`.

    Sin `X-Auth-Key`: ver el encabezado del módulo.

    Se escribe de a pedazos a un temporal al lado de `target`, que toma su
    nombre recién cuando llegó entero: el resultado no pasa entero por
    memoria, y una descarga cortada no deja un archivo a medias.

    Args:
        url: la URL firmada que vino en el resultado del job.
        target: dónde dejar el archivo.

    Raises:
        PipelineError: si la URL no es `http` ni `https`, si no se pudo bajar,
            o si es más grande que el tope.
    """
    parts = _storage_url_parts(url, 'descarga')
    safe = "/?&=%:+@!$'()*,;~-._"
    url = urllib.parse.urlunsplit(parts._replace(
        path=urllib.parse.quote(parts.path, safe=safe),
        query=urllib.parse.quote(parts.query, safe=safe),
    ))
    request = urllib.request.Request(url, method='GET')
    partial = f'{target}.part'
    try:
        with _storage_opener().open(request, timeout=TRANSFER_TIMEOUT_S) as response, \
                open(partial, 'wb') as output:
            received = 0
            while block := response.read(TRANSFER_BLOCK_BYTES):
                received += len(block)
                if received > MAX_DOWNLOAD_BYTES:
                    raise PipelineError('El resultado supera el tamaño máximo aceptado.')
                output.write(block)
        os.replace(partial, target)
    except urllib.error.HTTPError as exc:
        raise PipelineError(
            f'El almacén rechazó la descarga del resultado ({exc.code})'
            f'{_storage_error_detail(exc.read())}.',
            status=exc.code,
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise PipelineError(f'No se pudo bajar el resultado: {exc}') from exc
    finally:
        try:
            os.remove(partial)
        except OSError:
            pass