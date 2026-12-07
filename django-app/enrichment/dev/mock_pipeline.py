"""API de enriquecimiento FALSA, para probar la integración sin la real.

NO es parte de la aplicación: es una herramienta de desarrollo. Imita lo
suficiente de los endpoints de onto-pipeline como para recorrer toda la pantalla
(subir archivos, esperar un job, descargar un resultado, entrenar y sugerir
sobre una sesión) sin tardar 12 minutos ni gastar modelos de lenguaje.

Qué NO es: el resultado no sale de leer el corpus. Es un enriquecimiento de
mentira, determinista, que parte de la ontología que se le mandó y le agrega:

- una clase por cada documento del corpus (`Concept_<nombre>`), subclase de la
  primera clase de la ontología, con su etiqueta;
- una glosa (`rdfs:comment`) sobre esa primera clase;
- en un grafo con nombre por documento (como hace la API real con el ABox), un
  individuo de cada clase nueva.

Alcanza para ver en el editor clases nuevas, anotaciones nuevas y el panel de
"Cambios hechos por la API". El FORMATO de la respuesta (TriG, campos del job)
sigue el OpenAPI que se tiene; si la API real difiere en algún detalle, esto no
lo va a detectar.

Uso (desde django-app, con el entorno virtual activo):

    python enrichment/dev/mock_pipeline.py                 # puerto 9000
    python enrichment/dev/mock_pipeline.py --duration 5    # jobs de 5 segundos
    python enrichment/dev/mock_pipeline.py --fail          # los jobs fallan

y en el .env de Django:

    ONTO_PIPELINE_URL=http://127.0.0.1:9000
    ONTO_PIPELINE_KEY=clave-simulada

Solo usa la biblioteca estándar y rdflib (en requirements.txt para esto y para
los datos de prueba).
Guarda todo en memoria: al reiniciarlo se pierden uploads y sesiones.

Con ontologías grandes (go-basic son ~85 MB de Turtle) no se parsea nada: el
resultado se arma pegando texto al Turtle recibido, que es TriG válido tal cual
(el grafo por defecto). Parsear algo de ese tamaño con rdflib lleva más de diez
minutos. Cada resultado se arma una sola vez, en un hilo aparte, apenas se crea
el job; mientras tanto el job sigue "running".
"""

import argparse
import json
import re
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote

from rdflib import OWL, RDF, RDFS, Dataset, Graph, Literal, Namespace, URIRef

# Por encima de esto el resultado se arma como texto, sin rdflib.
RDFLIB_LIMIT_BYTES = 2 * 1024 * 1024

# --- estado (en memoria) -----------------------------------------------------

UPLOADS = {}   # id -> {'name', 'ontology': nombre|None, 'files': {(rol, nombre): bytes|None}}
SESSIONS = {}  # id -> {'ontology': bytes, 'corpus': [nombres]}
JOBS = {}      # id -> {...}
RESULTS = {}   # id -> bytes (el TriG)
LOCK = threading.Lock()

CONFIG = {'key': 'clave-simulada', 'duration': 20, 'fail': False, 'base_url': ''}

STAGES = [
    'INGEST',
    'MENTIONS',
    'ITER-COREFER',
    'GLOSSES',
    'SUGGEST',
    'ASSEMBLE',
]


# --- resultado falso ---------------------------------------------------------


def _stem(filename):
    name = filename.rsplit('/', 1)[-1].rsplit('.', 1)[0]
    return re.sub(r'[^A-Za-z0-9]+', '_', name).strip('_') or 'doc'


def build_trig(ontology_ttl, corpus_names):
    """El TriG enriquecido: la ontología recibida más lo inventado.

    Args:
        ontology_ttl: los bytes del Turtle que mandó la aplicación.
        corpus_names: nombres de los documentos que "se leyeron".

    Returns:
        `(trig, clases_nuevas, clases_iniciales)`. Para ontologías grandes
        `clases_iniciales` es una estimación (se cuentan con una expresión
        regular, sin parsear).
    """
    if len(ontology_ttl) > RDFLIB_LIMIT_BYTES:
        return _build_trig_as_text(ontology_ttl, corpus_names)

    seed = Graph()
    seed.parse(data=ontology_ttl, format='turtle')

    ontology_iri = next(seed.subjects(RDF.type, OWL.Ontology), None)
    base = str(ontology_iri) if ontology_iri else 'http://mock.local/onto'
    ns = Namespace(base if base.endswith(('#', '/')) else base + '#')

    classes = sorted(c for c in seed.subjects(RDF.type, OWL.Class) if isinstance(c, URIRef))
    parent = classes[0] if classes else OWL.Thing

    dataset = Dataset()
    for prefix, namespace in seed.namespaces():
        dataset.bind(prefix, namespace)
    for triple in seed:
        dataset.default_graph.add(triple)

    dataset.default_graph.add((
        parent, RDFS.comment,
        Literal('Glosa generada por la API de prueba a partir del corpus.', lang='es'),
    ))

    new_classes = []
    for filename in dict.fromkeys(corpus_names):
        stem = _stem(filename)
        cls = ns[f'Concept_{stem}']
        dataset.default_graph.add((cls, RDF.type, OWL.Class))
        dataset.default_graph.add((cls, RDFS.subClassOf, parent))
        dataset.default_graph.add((cls, RDFS.label, Literal(f'Concept {stem}', lang='en')))
        new_classes.append(cls)

        # El ABox va en un grafo con nombre por documento, como la API real.
        named = dataset.graph(URIRef(f'urn:doc:{stem}'))
        named.add((ns[f'individual_{stem}'], RDF.type, cls))

    trig = dataset.serialize(format='trig', encoding='utf-8')
    return trig, len(new_classes), len(classes)


_RDF_TYPE = '<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>'
_OWL_CLASS = '<http://www.w3.org/2002/07/owl#Class>'
_OWL_THING = '<http://www.w3.org/2002/07/owl#Thing>'
_RDFS_SUBCLASS = '<http://www.w3.org/2000/01/rdf-schema#subClassOf>'
_RDFS_LABEL = '<http://www.w3.org/2000/01/rdf-schema#label>'
_RDFS_COMMENT = '<http://www.w3.org/2000/01/rdf-schema#comment>'


def _resolve(token, prefixes):
    """Un nombre de Turtle como IRI entre ángulos, o None si no se puede."""
    if token.startswith('<') and token.endswith('>'):
        return token
    prefix, _, local = token.partition(':')
    if prefix in prefixes and local and re.fullmatch(r'[A-Za-z0-9_.-]+', local):
        return f'<{prefixes[prefix]}{local}>'
    return None


def _build_trig_as_text(ontology_ttl, corpus_names):
    """El mismo resultado que `build_trig`, sin parsear la ontología.

    Un documento Turtle ya es TriG válido (sus triples van al grafo por
    defecto), así que alcanza con agregarle al final las tripletas inventadas,
    con IRIs completas, y un bloque por documento para el ABox.
    """
    text = ontology_ttl.decode('utf-8', errors='replace')
    prefixes = dict(re.findall(r'^\s*@?prefix\s+([A-Za-z0-9_-]*):\s*<([^>]*)>', text, re.M | re.I))

    ontology = re.search(r'^(\S+)\s+(?:a|rdf:type)\s+owl:Ontology\b', text, re.M)
    base = (_resolve(ontology.group(1), prefixes) if ontology else None) or '<http://mock.local/onto>'
    base = base[1:-1]
    ns = base if base.endswith(('#', '/')) else base + '#'

    parent = None
    for match in re.finditer(r'^(\S+)\s+(?:a|rdf:type)\s+owl:Class\b', text, re.M):
        parent = _resolve(match.group(1), prefixes)
        if parent:
            break
    parent = parent or _OWL_THING
    initial = len(re.findall(r'\s(?:a|rdf:type)\s+owl:Class\b', text))

    extra = ['', '# --- agregado por la API de prueba ---',
             f'{parent} {_RDFS_COMMENT} "Glosa generada por la API de prueba a partir del corpus."@es .']
    graphs = []
    stems = [_stem(f) for f in dict.fromkeys(corpus_names)]
    for stem in stems:
        cls = f'<{ns}Concept_{stem}>'
        extra.append(f'{cls} {_RDF_TYPE} {_OWL_CLASS} .')
        extra.append(f'{cls} {_RDFS_SUBCLASS} {parent} .')
        extra.append(f'{cls} {_RDFS_LABEL} "Concept {stem}"@en .')
        graphs.append(f'<urn:doc:{stem}> {{ <{ns}individual_{stem}> {_RDF_TYPE} {cls} . }}')

    trig = (text.rstrip() + '\n' + '\n'.join(extra + graphs) + '\n').encode('utf-8')
    return trig, len(stems), initial


# --- jobs --------------------------------------------------------------------


def _new_job(stage, session_id, ontology, corpus_names):
    job_id = uuid.uuid4().hex[:12]
    job = {
        'id': job_id,
        'session_id': session_id,
        'stage': stage,
        'started': time.time(),
        'ontology': ontology,
        'corpus': list(corpus_names),
        # El resultado se arma una sola vez, en un hilo: con una ontología
        # grande tarda más de lo que puede esperar una consulta del job.
        'result': None,
        'build_error': None,
        'built': threading.Event(),
    }
    with LOCK:
        JOBS[job_id] = job
    threading.Thread(target=_build_result, args=(job,), daemon=True).start()
    return job_id


def _build_result(job):
    started = time.time()
    try:
        job['result'] = _result(job)
    except Exception as exc:  # la ontología no se pudo leer, por ejemplo
        job['build_error'] = f'{type(exc).__name__}: {exc}'
    finally:
        job['built'].set()
        print(f'[mock-api] resultado del job {job["id"]} armado en {time.time() - started:.1f}s'
              + (f' (falló: {job["build_error"]})' if job['build_error'] else ''))


def _job_view(job):
    """El job como lo devolvería `GET /v1/jobs/{id}`, según cuánto lleva corriendo."""
    elapsed = time.time() - job['started']
    duration = max(CONFIG['duration'], 1)
    view = {
        'id': job['id'],
        'session_id': job['session_id'],
        'stage': job['stage'],
        'params': {},
        'result': None,
        'warnings': [],
        'error': None,
        'created_at': time.strftime('%Y-%m-%dT%H:%M:%S+00:00', time.gmtime(job['started'])),
    }

    if elapsed < duration or not job['built'].is_set():
        index = min(int(elapsed / duration * len(STAGES)), len(STAGES) - 1)
        step = STAGES[index]
        view['status'] = 'running' if elapsed > 1 else 'queued'
        view['progress'] = f'{step} · {len(job["corpus"])} documentos (API de prueba)'
        # Como la API real (`JobOut.timing`): lo que lleva, la etapa en curso
        # contada por unidades y una estimación del total.
        remaining = max(duration - elapsed, 0)
        stage_length = duration / len(STAGES)
        stage_elapsed = elapsed - index * stage_length
        units_total = max(len(job['corpus']), 1)
        units_done = min(int(stage_elapsed / stage_length * units_total), units_total)
        view['timing'] = {
            'elapsed_s': int(elapsed),
            'stage': {
                'name': step,
                'units_total': units_total,
                'units_done': units_done,
                'units_cached': 0,
                'units_failed': 0,
                'units_pending': units_total - units_done,
                'units_cached_ahead': 0,
                'elapsed_s': int(stage_elapsed),
                'remaining_s': int(max(stage_length - stage_elapsed, 0)),
                'remaining_pct': round(max(stage_length - stage_elapsed, 0) / stage_length * 100, 1),
                'rate': 'medido',
            },
            'job': {
                'remaining_s': int(remaining),
                'remaining_pct': round(remaining / duration * 100, 1),
                'basis': 'API de prueba: duración fija configurada con --duration',
            },
        }
        return view

    if job['build_error']:
        view.update(status='failed', progress='ASSEMBLE · API de prueba', error=job['build_error'])
        return view

    if CONFIG['fail']:
        view.update(
            status='failed',
            progress='ITER-COREFER · API de prueba',
            error='StageAborted: falla simulada por la API de prueba',
        )
        return view

    view['status'] = 'done'
    view['progress'] = 'terminado'
    view['result'] = job['result']
    return view


def _result(job):
    gaps = [
        {'kind': 'orphans', 'count': 3, 'detail': 'menciones sin clase (simulado)'},
        {'kind': 'evidence', 'count': len(job['corpus']), 'detail': 'documentos con evidencia (simulado)'},
        {
            'kind': 'validation chain',
            'count': 1,
            'detail': 'la cadena de validación rechazó una candidata (simulado)',
            'findings': ['orphan_class: Concept rechazado (simulado)'],
        },
    ]

    if job['stage'] == 'train':
        return {
            'stage': 'train',
            'session_id': job['session_id'],
            'node': f'n-{len(job["corpus"])}',
            'documents': len(job['corpus']),
            'gaps': gaps,
            'stopped_at': '',
        }

    trig, minted, initial = build_trig(job['ontology'], job['corpus'])
    RESULTS[job['id']] = trig
    return {
        'stage': job['stage'],
        'enriched': minted > 0,
        'stopped_at': '',
        'version_id': f'mock-{job["id"]}',
        'gaps': gaps,
        'ontology': {
            'format': 'trig',
            'classes': initial + minted,
            'classes_in_the_initial': initial,
            'minted_classes': minted,
            'tbox_triples': len(trig.splitlines()),
            'abox_quads': minted,
            'abox_included': True,
            'iris': 'original',
            'file': {
                'bucket': 'mock',
                'key': f'results/{job["id"]}.trig',
                'url': f'{CONFIG["base_url"]}/_store/results/{job["id"]}.trig',
            },
            'warnings': ['Resultado de la API de prueba: no sale de leer el corpus.'],
        },
    }


# --- HTTP --------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = 'MockPipeline/1'

    def log_message(self, fmt, *args):  # un renglón por pedido, sin la fecha
        print(f'[mock-api] {self.command} {self.path} -> {args[1] if len(args) > 1 else ""}')

    # utilidades
    def _send(self, status, body=b'', content_type='application/json'):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self):
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        return json.loads(raw) if raw else {}

    def _authorized(self):
        if self.headers.get('X-Auth-Key') == CONFIG['key']:
            return True
        self._send(401, {'detail': 'Clave inválida'})
        return False

    # ruteo
    def do_POST(self):
        if not self._authorized():
            return
        body = self._json()
        path = self.path.split('?')[0]

        if path == '/v1/uploads':
            return self._create_upload(body)
        if path == '/v1/simple/suggest-one-shot':
            return self._one_shot(body)
        if path == '/v1/simple/train':
            return self._train(body)
        if path == '/v1/simple/suggest':
            return self._suggest(body)
        self._send(404, {'error': f'no hay ruta {path}'})

    def do_GET(self):
        path = self.path.split('?')[0]

        if path.startswith('/_store/results/'):  # URL "firmada": sin clave
            job_id = unquote(path.rsplit('/', 1)[-1]).replace('.trig', '')
            data = RESULTS.get(job_id)
            if data is None:
                return self._send(404, {'error': 'no hay resultado'})
            return self._send(200, data, 'application/trig')

        if not self._authorized():
            return
        if path.startswith('/v1/uploads/'):
            return self._get_upload(path.rsplit('/', 1)[-1])
        if path.startswith('/v1/jobs/'):
            job = JOBS.get(path.rsplit('/', 1)[-1])
            if job is None:
                return self._send(404, {'error': f"no hay job '{path.rsplit('/', 1)[-1]}'"})
            return self._send(200, _job_view(job))
        self._send(404, {'error': f'no hay ruta {path}'})

    def do_PUT(self):
        path = self.path.split('?')[0]
        if not path.startswith('/_store/uploads/'):  # URL "firmada": sin clave
            return self._send(404, {'error': 'ruta desconocida'})
        _, _, _, upload_id, role, *rest = path.split('/')
        filename = unquote('/'.join(rest))
        length = int(self.headers.get('Content-Length') or 0)
        data = self.rfile.read(length)
        with LOCK:
            upload = UPLOADS.get(upload_id)
            if upload is None or (role, filename) not in upload['files']:
                return self._send(404, {'error': 'destino de subida desconocido'})
            upload['files'][(role, filename)] = data
        self._send(200, b'')

    # endpoints
    def _create_upload(self, body):
        """`POST /v1/uploads`, con el rol de cada archivo en su campo (`API-UPLOAD-ROLES`)."""
        ontology = body.get('ontology') or None
        corpus = list(body.get('corpus') or [])
        if not ontology and not corpus:
            # Lo mismo que contesta la API real si el pedido no trae ni
            # ontología ni corpus (por ejemplo, una lista `files`).
            return self._send(400, {'error': 'un upload sin ontología ni corpus no es un upload'})
        if ontology and '/' in ontology:
            return self._send(400, {'error': 'el nombre de la ontología no lleva rutas'})

        upload_id = uuid.uuid4().hex[:12]
        files = ([('ontology', ontology)] if ontology else []) + [('corpus', f) for f in corpus]
        with LOCK:
            UPLOADS[upload_id] = {
                'name': body.get('name', ''),
                'ontology': ontology,
                'files': {key: None for key in files},
            }
        self._send(201, {
            'id': upload_id,
            'name': body.get('name', ''),
            'note': body.get('note', ''),
            'created_at': time.strftime('%Y-%m-%dT%H:%M:%S+00:00', time.gmtime()),
            'ontology': ontology,
            'corpus': corpus,
            'missing': [f for _, f in files],
            'targets': [
                # Como S3: la URL firmada viene codificada (un espacio es %20).
                {
                    'role': role,
                    'filename': f,
                    'bucket': 'mock',
                    'key': f'uploads/{upload_id}/{role}/{f}',
                    'url': f'{CONFIG["base_url"]}/_store/uploads/{upload_id}/{role}/{quote(f)}',
                }
                for role, f in files
            ],
        })

    def _get_upload(self, upload_id):
        upload = UPLOADS.get(upload_id)
        if upload is None:
            return self._send(404, {'error': f"no hay upload '{upload_id}'"})
        self._send(200, {
            'id': upload_id,
            'name': upload['name'],
            'ontology': upload['ontology'],
            'corpus': [f for role, f in upload['files'] if role == 'corpus'],
            'missing': [f for (_, f), data in upload['files'].items() if data is None],
        })

    @staticmethod
    def _split(upload):
        """De un upload: la ontología (bytes) y los nombres del corpus."""
        ontology = upload['files'].get(('ontology', upload['ontology'])) if upload['ontology'] else None
        corpus = [f for role, f in upload['files'] if role == 'corpus']
        return ontology, corpus

    def _one_shot(self, body):
        upload = UPLOADS.get(body.get('upload_id'))
        if upload is None:
            return self._send(404, {'error': "no hay upload"})
        ontology, corpus = self._split(upload)
        if ontology is None:
            return self._send(400, {'error': 'el upload no trae ontología'})
        job_id = _new_job('suggest-one-shot', f'upload-{body["upload_id"]}-1', ontology, corpus)
        self._send(200, _job_view(JOBS[job_id]))

    def _train(self, body):
        upload = UPLOADS.get(body.get('upload_id'))
        if upload is None:
            return self._send(404, {'error': 'no hay upload'})
        ontology, corpus = self._split(upload)
        session_id = body.get('session_id') or ''

        if session_id:  # acumula sobre una sesión que ya existe
            session = SESSIONS.get(session_id)
            if session is None:
                return self._send(404, {'error': f"no hay sesión '{session_id}'"})
            session['corpus'] = list(dict.fromkeys(session['corpus'] + corpus))
        else:           # sesión nueva: necesita la ontología
            if ontology is None:
                return self._send(400, {'error': 'una sesión nueva necesita ontología en el upload'})
            session_id = f'sess-{uuid.uuid4().hex[:8]}'
            SESSIONS[session_id] = {'ontology': ontology, 'corpus': list(corpus)}

        job_id = _new_job('train', session_id, SESSIONS[session_id]['ontology'],
                          SESSIONS[session_id]['corpus'])
        self._send(200, _job_view(JOBS[job_id]))

    def _suggest(self, body):
        session = SESSIONS.get(body.get('session_id'))
        if session is None:
            return self._send(404, {'error': f"no hay sesión '{body.get('session_id')}'"})

        extra = []
        if body.get('upload_id'):
            upload = UPLOADS.get(body['upload_id'])
            if upload is None:
                return self._send(404, {'error': 'no hay upload'})
            _, extra = self._split(upload)

        # Sugerir no le escribe a la sesión: trabaja sobre un "fork".
        corpus = list(dict.fromkeys(session['corpus'] + extra))
        job_id = _new_job('suggest', f'{body["session_id"]}-fork-{uuid.uuid4().hex[:4]}',
                          session['ontology'], corpus)
        self._send(200, _job_view(JOBS[job_id]))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--port', type=int, default=9000)
    parser.add_argument('--key', default='clave-simulada', help='clave X-Auth-Key aceptada')
    parser.add_argument('--duration', type=int, default=20,
                        help='segundos que tarda cada job (por defecto 20)')
    parser.add_argument('--fail', action='store_true', help='que los jobs terminen fallando')
    args = parser.parse_args()

    CONFIG.update(key=args.key, duration=args.duration, fail=args.fail,
                  base_url=f'http://127.0.0.1:{args.port}')

    print(f'API de prueba en {CONFIG["base_url"]}  (clave: {args.key}, '
          f'jobs de {args.duration}s{", FALLAN" if args.fail else ""})')
    print('En el .env de Django:')
    print(f'  ONTO_PIPELINE_URL={CONFIG["base_url"]}')
    print(f'  ONTO_PIPELINE_KEY={args.key}')
    ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
