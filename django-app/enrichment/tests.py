import hashlib
import io
import ipaddress
import json
import os
import socket
import tempfile
import time
import urllib.error
import urllib.request
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rdflib import RDF, Dataset, Graph, Literal, Namespace, URIRef

from core.fsutils import STAGED_UPLOAD_NAME, remove_tree
from editor import utils as owl_utils
from projects import utils as project_utils
from versioning import editing
from versioning import repository
from versioning import utils as versioning_utils
from versioning.models import ProjectCommit

from . import client
from . import services
from .models import CorpusDocument, EnrichmentRun, EnrichmentSession

User = get_user_model()

EX = Namespace('http://example.org/pizza#')


def _base_graph():
    graph = Graph()
    graph.bind('', EX)
    graph.add((URIRef('http://example.org/pizza'), RDF.type,
               URIRef('http://www.w3.org/2002/07/owl#Ontology')))
    graph.add((EX.Pizza, RDF.type, URIRef('http://www.w3.org/2002/07/owl#Class')))
    graph.add((EX.Pizza, URIRef('http://www.w3.org/2000/01/rdf-schema#label'),
               Literal('Pizza', lang='en')))
    return graph


def base_rdfxml():
    """La ontología del proyecto, como la guarda el editor: RDF/XML."""
    return _base_graph().serialize(format='xml', encoding='utf-8')


def enriched_trig():
    """Lo que devuelve la API: TBox en el grafo por defecto y ABox en uno con nombre."""
    dataset = Dataset()
    dataset.bind('', EX)
    for triple in _base_graph():
        dataset.default_graph.add(triple)
    dataset.default_graph.add(
        (EX.Calzone, RDF.type, URIRef('http://www.w3.org/2002/07/owl#Class')))
    named = dataset.graph(URIRef('urn:doc:d1'))
    named.add((EX.margheritaAtSbarro, RDF.type, EX.Pizza))
    return dataset.serialize(format='trig', encoding='utf-8')


def _job(status, **extra):
    return {'id': 'job-1', 'session_id': 'sess-1', 'stage': 'suggest-one-shot',
            'status': status, 'progress': extra.pop('progress', ''), **extra}


TRAIN_DONE_JOB = _job(
    'done',
    progress='terminado',
    result={
        'stage': 'train',
        'session_id': 'sess-1',
        'node': 'n-3',
        'documents': 2,
        'gaps': [{'kind': 'orphans', 'count': 1, 'detail': 'menciones sin clase'}],
        'stopped_at': '',
    },
)

DONE_JOB = _job(
    'done',
    progress='terminado',
    result={
        'stage': 'suggest-one-shot',
        'enriched': True,
        'stopped_at': '',
        'version_id': 'v-2',
        'gaps': [{'kind': 'orphans', 'count': 3, 'detail': 'menciones sin clase'}],
        'ontology': {
            'format': 'trig',
            'classes': 2,
            'classes_in_the_initial': 1,
            'minted_classes': 1,
            'tbox_triples': 10,
            'abox_quads': 1,
            'abox_included': True,
            'iris': 'original',
            'file': {'bucket': 'b', 'key': 'k', 'url': 'http://store.test/result.trig'},
            'warnings': ['una advertencia'],
        },
    },
)


@override_settings(ONTO_PIPELINE_URL='http://pipeline.test', ONTO_PIPELINE_KEY='secreta')
class ClientTests(SimpleTestCase):
    """La clave viaja a la API y nunca al almacén de archivos."""

    @staticmethod
    def _response(body=b'{}'):
        response = MagicMock()
        response.read.return_value = body
        response.__enter__.return_value = response
        return response

    def test_api_requests_carry_the_key(self):
        with patch('enrichment.client.urllib.request.urlopen') as urlopen:
            urlopen.return_value = self._response(b'{"id": "j"}')
            client.get_job('j')

        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, 'http://pipeline.test/v1/jobs/j')
        self.assertEqual(request.get_header('X-auth-key'), 'secreta')

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='ontoitera-enrich-client-'))
        self.addCleanup(remove_tree, self.tmp)
        # Los tests no salen a DNS: una IP literal resuelve a sí misma y un
        # nombre (`store.test`) a una dirección pública cualquiera.
        resolve = patch('enrichment.client.socket.getaddrinfo', side_effect=self._fake_dns)
        resolve.start()
        self.addCleanup(resolve.stop)

    @staticmethod
    def _fake_dns(host, port, *args, **kwargs):
        try:
            address = str(ipaddress.ip_address(host))
        except ValueError:
            address = '93.184.216.34'
        family = socket.AF_INET6 if ':' in address else socket.AF_INET
        return [(family, socket.SOCK_STREAM, 6, '', (address, port))]

    def _file(self, content):
        path = self.tmp / 'archivo.txt'
        path.write_bytes(content)
        return path

    def _storage_response(self, body):
        """Una respuesta del almacén que se lee de a pedazos, como la real."""
        import io

        stream = io.BytesIO(body)
        response = MagicMock()
        response.read.side_effect = lambda size=-1: stream.read(size)
        response.__enter__.return_value = response
        return response

    def test_storage_requests_do_not_carry_the_key(self):
        with patch('enrichment.client._storage_opener') as opener, \
                patch('enrichment.client.http.client.HTTPConnection') as connection:
            opener.return_value.open.return_value = self._storage_response(b'datos')
            connection.return_value.getresponse.return_value = MagicMock(status=200, read=lambda: b'')
            client.put_file('http://store.test/put?sig=1', self._file(b'x'))
            client.download('http://store.test/get?sig=1', self.tmp / 'bajado.trig')

        request = opener.return_value.open.call_args.args[0]
        self.assertIsNone(request.get_header('X-auth-key'))
        headers = [c.args[0] for c in connection.return_value.putheader.call_args_list]
        self.assertNotIn('X-Auth-Key', headers)

    def test_upload_is_sent_like_curl_without_a_content_type(self):
        """Un Content-Type que la URL prefirmada no firmó hace que S3 conteste 403."""
        sent = []
        with patch('enrichment.client.http.client.HTTPSConnection') as connection:
            connection.return_value.getresponse.return_value = MagicMock(status=200, read=lambda: b'')
            connection.return_value.send.side_effect = lambda body: sent.append(body.read())
            client.put_file(
                'https://bucket.s3.test/corpus/d1.txt?X-Amz-Signature=abc', self._file(b'hola'))

        conn = connection.return_value
        conn.putrequest.assert_called_once_with(
            'PUT', '/corpus/d1.txt?X-Amz-Signature=abc', skip_accept_encoding=True)
        headers = {c.args[0]: c.args[1] for c in conn.putheader.call_args_list}
        self.assertEqual(headers, {'Content-Length': '4'})
        # El archivo abierto, que `http.client` manda de a bloques; no sus bytes.
        self.assertEqual(sent, [b'hola'])

    def test_a_storage_rejection_says_what_the_storage_said(self):
        body = (b'<?xml version="1.0"?><Error><Code>SignatureDoesNotMatch</Code>'
                b'<Message>The request signature we calculated does not match</Message></Error>')
        with patch('enrichment.client.http.client.HTTPConnection') as connection:
            connection.return_value.getresponse.return_value = MagicMock(status=403, read=lambda: body)
            with self.assertRaises(client.PipelineError) as raised:
                client.put_file('http://store.test/put?sig=1', self._file(b'x'))

        self.assertEqual(raised.exception.status, 403)
        self.assertIn('SignatureDoesNotMatch', raised.exception.message)

    def test_download_writes_the_file_in_blocks(self):
        target = self.tmp / 'resultado.trig'
        with patch('enrichment.client._storage_opener') as opener, \
                patch('enrichment.client.TRANSFER_BLOCK_BYTES', 4):
            opener.return_value.open.return_value = self._storage_response(b'@prefix : <x> .')
            client.download('https://store.test/get?sig=1', target)

        self.assertEqual(target.read_bytes(), b'@prefix : <x> .')
        self.assertEqual([p.name for p in self.tmp.iterdir()], ['resultado.trig'])

    def test_a_download_over_the_limit_leaves_nothing(self):
        target = self.tmp / 'resultado.trig'
        with patch('enrichment.client._storage_opener') as opener, \
                patch('enrichment.client.MAX_DOWNLOAD_BYTES', 10), \
                patch('enrichment.client.TRANSFER_BLOCK_BYTES', 4):
            opener.return_value.open.return_value = self._storage_response(b'x' * 20)
            with self.assertRaises(client.PipelineError):
                client.download('https://store.test/get?sig=1', target)

        self.assertEqual(list(self.tmp.iterdir()), [])

    def test_only_http_and_https_reach_the_storage(self):
        """Una URL `file:` en la respuesta de un job haría leer archivos del servidor."""
        secret = self._file(b'SECRET_KEY=no-se-tiene-que-leer')
        target = self.tmp / 'resultado.trig'
        for url in (secret.as_uri(), 'ftp://interno.test/x', 'data:text/plain,hola'):
            with self.subTest(url=url):
                with self.assertRaises(client.PipelineError) as raised:
                    client.download(url, target)
                self.assertIn('inválida', raised.exception.message)
                with self.assertRaises(client.PipelineError):
                    client.put_file(url, secret)
        self.assertFalse(target.exists())

    def test_the_storage_opener_cannot_open_other_schemes(self):
        """Ni siquiera llegando por una redirección del almacén."""
        secret = self._file(b'SECRET_KEY=no-se-tiene-que-leer')
        with self.assertRaises(urllib.error.URLError):
            client._storage_opener().open(secret.as_uri())

    def test_internal_addresses_never_reach_the_storage(self):
        """Una API comprometida no puede hacer que el servidor le pida cosas a su
        propia red: gunicorn, la base, o los metadatos de la nube."""
        target = self.tmp / 'resultado.trig'
        for host in ('127.0.0.1:8000', '10.0.0.5', '172.16.0.1', '192.168.1.1', '100.64.0.1',
                     '169.254.169.254', '0.0.0.0', '224.0.0.1', '[::1]', '[fc00::1]',
                     '[fe80::1]', '[::ffff:10.0.0.1]', '[64:ff9b::a00:1]', '[2002:a00:1::]'):
            url = f'http://{host}/get?sig=1'
            with self.subTest(url=url), \
                    patch('enrichment.client._storage_opener') as opener, \
                    patch('enrichment.client.http.client.HTTPConnection') as connection:
                with self.assertRaises(client.PipelineError) as raised:
                    client.download(url, target)
                self.assertIn('interna', raised.exception.message)
                with self.assertRaises(client.PipelineError):
                    client.put_file(url, self._file(b'x'))
                opener.assert_not_called()
                connection.assert_not_called()

    def test_a_name_with_one_internal_address_is_refused(self):
        """Alcanza con una dirección interna: la conexión puede terminar en esa."""
        answers = [self._fake_dns('93.184.216.34', 80)[0], self._fake_dns('10.0.0.5', 80)[0]]
        with patch('enrichment.client.socket.getaddrinfo', return_value=answers), \
                patch('enrichment.client._storage_opener') as opener:
            with self.assertRaises(client.PipelineError):
                client.download('http://store.test/get?sig=1', self.tmp / 'r.trig')
        opener.assert_not_called()

    def test_credentials_in_a_storage_url_are_refused(self):
        with self.assertRaises(client.PipelineError):
            client.download('http://user:pass@store.test/get', self.tmp / 'r.trig')

    @override_settings(ONTO_PIPELINE_URL='http://127.0.0.1:9000')
    def test_the_configured_api_host_is_allowed_even_if_internal(self):
        """La API de prueba sirve su almacén en 127.0.0.1:9000. Ese servidor y
        puerto lo eligió quien configuró, no la API; otro puerto sigue cerrado."""
        target = self.tmp / 'resultado.trig'
        with patch('enrichment.client._storage_opener') as opener:
            opener.return_value.open.return_value = self._storage_response(b'datos')
            client.download('http://127.0.0.1:9000/_store/results/1.trig', target)
        self.assertEqual(target.read_bytes(), b'datos')

        with self.assertRaises(client.PipelineError):
            client.download('http://127.0.0.1:8000/admin/', target)

    def test_a_redirect_to_an_internal_address_is_refused(self):
        """Revisar la URL que dio la API no alcanza si el almacén puede redirigir."""
        handler = client._CheckedRedirectHandler()
        request = urllib.request.Request('http://store.test/get?sig=1')
        with self.assertRaises(client.PipelineError):
            handler.redirect_request(
                request, None, 302, 'Found', {}, 'http://169.254.169.254/latest/meta-data/')

        allowed = handler.redirect_request(
            request, None, 302, 'Found', {}, 'http://otro-store.test/get?sig=2')
        self.assertEqual(allowed.full_url, 'http://otro-store.test/get?sig=2')

    def test_error_body_of_the_api_becomes_the_message(self):
        import io
        import urllib.error

        error = urllib.error.HTTPError(
            'http://pipeline.test/v1/x', 404, 'nf', {}, io.BytesIO(b'{"error": "No existe ese job"}'))
        with patch('enrichment.client.urllib.request.urlopen', side_effect=error):
            with self.assertRaises(client.PipelineError) as raised:
                client.get_job('x')

        self.assertEqual(raised.exception.message, 'No existe ese job')
        self.assertEqual(raised.exception.status, 404)

    @override_settings(ONTO_PIPELINE_KEY='')
    def test_missing_configuration_is_reported(self):
        self.assertFalse(client.is_configured())
        with self.assertRaises(client.PipelineNotConfigured):
            client.get_job('j')

    def test_the_upload_declares_each_role_in_its_field(self):
        """El rol de cada archivo va en `ontology` y `corpus`, no en una lista `files`."""
        with patch('enrichment.client._request') as request:
            client.create_upload('u', 'pizza.ttl', ['d1.txt'])
            client.create_upload('u', None, ['d2.txt'])

        first, second = (c.args[2] for c in request.call_args_list)
        self.assertEqual(first, {'name': 'u', 'ontology': 'pizza.ttl', 'corpus': ['d1.txt']})
        self.assertEqual(second, {'name': 'u', 'corpus': ['d2.txt']})


@override_settings(ONTO_PIPELINE_URL='http://pipeline.test', ONTO_PIPELINE_KEY='secreta')
class EnrichmentFlowTests(TestCase):
    """El recorrido completo, con la API y el gateway reemplazados por dobles."""

    def setUp(self):
        project_utils.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix='ontoitera-enrich-repos-'))
        self.storage_root = Path(tempfile.mkdtemp(prefix='ontoitera-enrich-store-'))
        self.settings_override = override_settings(
            ONTOLOGY_REPOS_ROOT=self.repos_root,
            ENRICHMENT_STORAGE_ROOT=self.storage_root,
        )
        self.settings_override.enable()

        self.owner = User.objects.create_user(username='owner', password='x')
        self.project = project_utils.create_project(name='Proyecto test', owner=self.owner)
        self.engineer = User.objects.create_user(username='engineer', password='x')
        project_utils.add_member(self.project, self.engineer, role_codes=['ontology_expert'])
        self.scientist = User.objects.create_user(username='scientist', password='x')
        project_utils.add_member(self.project, self.scientist, role_codes=['data_science'])
        self.outsider = User.objects.create_user(username='outsider', password='x')

        # El gateway: un doble que acepta todo. Cada test ajusta lo que necesita.
        patcher = patch('editor.utils.get_owl')
        self.gateway = patcher.start().return_value
        self.addCleanup(patcher.stop)
        self.gateway.hasUnsavedChanges.return_value = False
        self.gateway.loadOntology.return_value = 'OK:http://example.org/pizza'
        self.gateway.getMissingImports.return_value = []
        self.gateway.diffFilesJson.return_value = json.dumps({
            'added_total': 2, 'removed_total': 0, 'truncated': False,
            'added': [
                {'typeId': 'Declaration', 'subjectKind': 'Class'},
                {'typeId': 'ClassAssertion', 'subjectKind': 'ClassAssertion'},
            ],
            'removed': [],
        })

        # La conversión de formatos es de la OWL API (y sus tests, del gateway).
        # Acá, un doble que escribe algo reconocible: el formato pedido y el
        # contenido de origen. `conversion_error` la hace fallar con ese motivo.
        self.conversions = []
        self.conversion_error = None

        def convert(source, target, target_format):
            self.conversions.append((source, target, target_format))
            if self.conversion_error:
                return f'ERROR:{self.conversion_error}'
            Path(target).write_bytes(f'[{target_format}]\n'.encode() + Path(source).read_bytes())
            return 'OK:3'

        registry = patch('editor.utils.get_registry')
        self.registry = registry.start().return_value
        self.addCleanup(registry.stop)
        self.registry.convertOntology.side_effect = convert

        # La API: sube bien, encola y, según el test, termina o no.
        self.api = {}
        self.uploaded = {}
        for name, value in {
            'get_upload': {'id': 'up-1', 'missing': [], 'ontology': 'test.ttl', 'corpus': []},
            'start_one_shot': _job('queued', progress='en cola'),
            'start_train': _job('queued', progress='en cola', session_id='sess-1'),
            'start_suggest': _job('queued', progress='en cola', session_id='fork-1'),
            'get_job': _job('running', progress='etapa 3 de 10'),
        }.items():
            mock = patch(f'enrichment.client.{name}', return_value=value)
            self.api[name] = mock.start()
            self.addCleanup(mock.stop)
        # La descarga escribe el archivo; el doble devuelve lo que se baja (o
        # falla), y los tests lo ajustan como a los demás.
        self.api['download'] = MagicMock(return_value=enriched_trig())
        download = patch(
            'enrichment.client.download',
            side_effect=lambda url, target: Path(target).write_bytes(self.api['download'](url)),
        )
        download.start()
        self.addCleanup(download.stop)
        # La API da un destino de subida por cada archivo que se le declara.
        create = patch(
            'enrichment.client.create_upload',
            side_effect=lambda name, ontology, corpus: {
                'id': 'up-1',
                'targets': (
                    [{'role': 'ontology', 'filename': ontology,
                      'url': f'http://store.test/put/ontology/{ontology}'}] if ontology else []
                ) + [
                    {'role': 'corpus', 'filename': f, 'url': f'http://store.test/put/corpus/{f}'}
                    for f in corpus
                ],
            },
        )
        self.api['create_upload'] = create.start()
        self.addCleanup(create.stop)
        put = patch(
            'enrichment.client.put_file',
            side_effect=lambda url, path: self.uploaded.__setitem__(url, Path(path).read_bytes()),
        )
        put.start()
        self.addCleanup(put.stop)

        # La ontología del proyecto, ya importada y commiteada.
        editing.acquire(self.project, self.engineer)
        self.client.force_login(self.engineer)
        imported = self.client.post(
            f'/api/editor/{self.project.id}/upload/',
            {'file': SimpleUploadedFile('test.owl', base_rdfxml(), content_type='application/rdf+xml')},
        )
        self.assertEqual(imported.status_code, 200, imported.content)
        self.file_path = self.repos_root / str(self.project.id) / 'test.owl'
        self.gateway.reset_mock()
        self.gateway.hasUnsavedChanges.return_value = False
        self.gateway.loadOntology.return_value = 'OK:http://example.org/pizza'

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)
        remove_tree(self.storage_root)

    # --- ayudas ---

    def _url(self, suffix=''):
        return f'/api/enrichment/{self.project.id}/runs/{suffix}'

    def _start(self, files=None, ontology='test.owl'):
        if files is None:
            files = [
                SimpleUploadedFile('d1.txt', b'Una pizza margherita.'),
                SimpleUploadedFile('d2.pdf', b'%PDF-1.4 falso'),
            ]
        return self.client.post(self._url(), {'ontology': ontology, 'files': files})

    def _finish_run(self):
        """Arranca una corrida y la deja con resultado."""
        response = self._start()
        self.assertEqual(response.status_code, 202, response.content)
        run_id = response.json()['run']['id']
        self.api['get_job'].return_value = DONE_JOB
        detail = self.client.get(self._url(f'{run_id}/'))
        self.assertEqual(detail.json()['run']['status'], 'ready', detail.content)
        return run_id

    # --- empezar ---

    def test_model_information_is_optional_and_recorded_per_run(self):
        response = self.client.post(self._url(), {
            'ontology': 'test.owl',
            'files': [SimpleUploadedFile('d.txt', b'documento')],
            'model_name': ' Modelo A ',
            'model_parameters': ' temperatura=0.2\ntop_p=0.9 ',
        })
        self.assertEqual(response.status_code, 202, response.content)
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.model_name, 'Modelo A')
        self.assertEqual(run.model_parameters, 'temperatura=0.2\ntop_p=0.9')
        for payload in (response.json()['run'], self.client.get(self._url()).json()['runs'][0],
                        self.client.get(self._url(f'{run.pk}/')).json()['run']):
            self.assertEqual(payload['model_name'], 'Modelo A')
            self.assertEqual(payload['model_parameters'], 'temperatura=0.2\ntop_p=0.9')

    def test_start_sends_the_ontology_as_turtle_and_the_corpus_under_corpus(self):
        response = self._start()

        self.assertEqual(response.status_code, 202, response.content)
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.status, 'running')
        self.assertEqual(run.api_job_id, 'job-1')
        self.assertEqual(run.api_upload_id, 'up-1')
        self.assertEqual(run.corpus_files, ['d1.txt', 'd2.pdf'])
        self.assertEqual(run.started_by, self.engineer)
        self.assertEqual((run.model_name, run.model_parameters), ('', ''))

        # El rol va en el pedido y no en el nombre: la ontología como `test.ttl`
        # (el archivo del proyecto, en Turtle) y los documentos tal cual.
        _, ontology, corpus = self.api['create_upload'].call_args.args
        self.assertEqual(ontology, 'test.ttl')
        self.assertEqual(corpus, ['d1.txt', 'd2.pdf'])
        self.assertEqual(self.uploaded['http://store.test/put/corpus/d1.txt'], b'Una pizza margherita.')

        # Lo que se sube es lo que el gateway escribió en Turtle a partir de la
        # copia del archivo del proyecto.
        [(source, _target, target_format)] = self.conversions
        self.assertEqual(os.path.basename(source), 'base.owl')
        self.assertEqual(target_format, 'turtle')
        self.assertEqual(
            self.uploaded['http://store.test/put/ontology/test.ttl'], b'[turtle]\n' + base_rdfxml())

    def test_an_ontology_the_gateway_cannot_convert_is_refused_before_uploading(self):
        self.conversion_error = 'Encountered unexpected token'

        response = self._start()

        self.assertEqual(response.status_code, 422, response.content)
        self.assertIn('unexpected token', response.json()['error'])
        self.assertEqual(EnrichmentRun.objects.get().status, 'failed')
        self.api['create_upload'].assert_not_called()

    def test_start_remembers_the_commit_of_the_ontology_it_sends(self):
        self._start()

        run = EnrichmentRun.objects.get()
        self.assertEqual(
            run.base_commit_hash, repository.last_commit_touching(self.project, 'test.owl'))
        self.assertTrue(run.base_commit_hash)

    def test_a_data_scientist_can_start_but_an_outsider_cannot(self):
        self.client.force_login(self.outsider)
        self.assertEqual(self._start().status_code, 403)

        self.client.force_login(self.scientist)
        self.assertEqual(self._start().status_code, 202)

    def test_start_is_refused_with_unsaved_changes(self):
        self.gateway.hasUnsavedChanges.return_value = True

        response = self._start()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'unsaved_changes')
        self.api['create_upload'].assert_not_called()
        self.assertFalse(EnrichmentRun.objects.exists())

    def test_start_requires_documents_of_a_supported_kind(self):
        self.assertEqual(self._start(files=[]).json()['code'], 'no_corpus')

        response = self._start(files=[SimpleUploadedFile('foto.png', b'x')])
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['code'], 'unsupported_file')

        response = self._start(files=[SimpleUploadedFile('a.txt', b''), ])
        self.assertEqual(response.json()['code'], 'empty_file')

        response = self._start(files=[
            SimpleUploadedFile('a.txt', b'x'), SimpleUploadedFile('A.TXT', b'y')])
        self.assertEqual(response.json()['code'], 'duplicate_file')
        self.api['create_upload'].assert_not_called()

    def test_start_rejects_an_ontology_the_project_does_not_have(self):
        response = self._start(ontology='otra.owl')

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['code'], 'unknown_ontology')

    def test_only_one_run_at_a_time_per_project(self):
        self.assertEqual(self._start().status_code, 202)

        response = self._start()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'run_in_progress')

    def test_a_failure_talking_to_the_api_is_recorded_on_the_run(self):
        self.api['start_one_shot'].side_effect = client.PipelineError('La API rechazó la clave', status=401)

        response = self._start()

        self.assertEqual(response.status_code, 502)
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.status, 'failed')
        self.assertIn('rechazó la clave', run.error)
        # Una corrida fallida no bloquea la siguiente.
        self.api['start_one_shot'].side_effect = None
        self.assertEqual(self._start().status_code, 202)

    def test_the_upload_must_come_back_complete(self):
        self.api['get_upload'].return_value = {
            'id': 'up-1', 'missing': ['d2.pdf'], 'ontology': 'test.ttl'}

        response = self._start()

        self.assertEqual(response.status_code, 502)
        self.assertIn('d2.pdf', EnrichmentRun.objects.get().error)
        self.api['start_one_shot'].assert_not_called()

    @override_settings(ONTO_PIPELINE_KEY='')
    def test_start_without_configuration_says_so(self):
        response = self._start()

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()['code'], 'not_configured')

    # --- seguirla ---

    def test_polling_reports_progress_while_the_job_runs(self):
        run_id = self._start().json()['run']['id']

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'running')
        self.assertEqual(payload['progress'], 'etapa 3 de 10')

    def test_when_the_job_is_done_the_result_is_downloaded_and_kept(self):
        run_id = self._finish_run()

        run = EnrichmentRun.objects.get(pk=run_id)
        self.assertEqual(run.summary['minted_classes'], 1)
        self.assertEqual(run.summary['gaps'][0]['kind'], 'orphans')
        self.assertEqual(run.summary['warnings'], ['una advertencia'])
        # Queda lo que se carga en el editor; el TriG, ya convertido, no hace
        # falta, y se sabe dónde lo tiene la API.
        folder = self.storage_root / str(self.project.id) / str(run_id)
        self.assertTrue((folder / 'result.rdf').is_file())
        self.assertFalse((folder / 'result.trig').exists())
        self.assertEqual(run.summary['file'], {'bucket': 'b', 'key': 'k'})
        # El resultado no se guarda dentro del repositorio del proyecto.
        self.assertFalse(repository.is_dirty(self.project))

    def test_a_failed_job_is_reported_with_its_reason(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = _job('failed', error='el modelo no respondió')

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'failed')
        self.assertEqual(payload['error'], 'el modelo no respondió')

    def test_a_job_the_api_no_longer_knows_fails_the_run(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].side_effect = client.PipelineError('No existe ese job', status=404)

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'failed')

    def test_a_momentary_api_failure_does_not_fail_the_run(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].side_effect = client.PipelineError('sin conexión')

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'running')
        self.assertEqual(payload['poll_error'], 'sin conexión')

    def test_a_download_failure_is_retried_on_the_next_poll(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = DONE_JOB
        self.api['download'].side_effect = client.PipelineError('el almacén no contesta')

        first = self.client.get(self._url(f'{run_id}/')).json()['run']
        self.assertEqual(first['status'], 'running')
        self.assertIn('almacén', first['poll_error'])

        self.api['download'].side_effect = None
        second = self.client.get(self._url(f'{run_id}/')).json()['run']
        self.assertEqual(second['status'], 'ready')

    def test_the_result_is_converted_by_the_gateway(self):
        run_id = self._finish_run()

        source, target, target_format = self.conversions[-1]
        self.assertEqual(os.path.basename(source), 'result.trig')
        self.assertEqual(os.path.basename(target), 'result.rdf')
        self.assertEqual(target_format, 'rdfxml')
        # Convertido, el TriG se borra: ya no hay conversión que reintentar.
        run = EnrichmentRun.objects.get(pk=run_id)
        self.assertEqual(run.result_file, '')
        self.assertFalse(services.can_retry_conversion(run))

    def test_an_unreadable_result_fails_the_run_with_the_reason(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = DONE_JOB
        self.api['download'].return_value = b'no es TriG <<<'
        self.conversion_error = 'El TriG termina con un grafo o un corchete sin cerrar.'

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'failed')
        self.assertIn('No se pudo convertir el resultado de la API', payload['error'])
        self.assertIn('sin cerrar', payload['error'])
        # El resultado no se pierde: queda para volver a convertirlo.
        self.assertTrue(payload['can_retry_conversion'])
        self.assertEqual(payload['summary']['enriched'], DONE_JOB['result']['enriched'])

    def test_a_gateway_that_does_not_answer_fails_the_run_instead_of_converting_elsewhere(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = DONE_JOB
        self.registry.convertOntology.side_effect = Exception(
            'Method convertOntology([class java.lang.String, ...]) does not exist')

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'failed')
        self.assertIn('does not exist', payload['error'])
        self.assertIn('mvnw clean compile', payload['error'])
        self.assertFalse((self.storage_root / str(self.project.id) / str(run_id) / 'result.rdf').exists())

    def test_a_failed_conversion_can_be_retried_without_calling_the_api_again(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = DONE_JOB
        self.conversion_error = 'java.lang.NoClassDefFoundError: javax/xml/bind/annotation/adapters/HexBinaryAdapter'
        self.assertEqual(self.client.get(self._url(f'{run_id}/')).json()['run']['status'], 'failed')
        downloads = self.api['download'].call_count

        self.conversion_error = None
        response = self.client.post(self._url(f'{run_id}/retry-conversion/'))

        self.assertEqual(response.status_code, 200, response.content)
        run = response.json()['run']
        self.assertEqual(run['status'], 'ready')
        self.assertEqual(run['error'], '')
        self.assertFalse(run['can_retry_conversion'])
        self.assertEqual(self.api['download'].call_count, downloads)
        # Y se puede cargar como cualquier otra.
        self.assertEqual(self._apply(run_id).status_code, 200)

    def test_only_a_failed_conversion_can_be_retried(self):
        run_id = self._finish_run()

        response = self.client.post(self._url(f'{run_id}/retry-conversion/'))

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'not_retryable')

    def test_a_failed_job_without_result_cannot_be_retried(self):
        run_id = self._start().json()['run']['id']
        self.api['get_job'].return_value = _job('failed', error='el modelo no respondió')

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertFalse(payload['can_retry_conversion'])
        self.assertEqual(
            self.client.post(self._url(f'{run_id}/retry-conversion/')).status_code, 409)

    def test_listing_says_whether_the_api_is_configured(self):
        self._start()

        payload = self.client.get(self._url()).json()

        self.assertTrue(payload['configured'])
        self.assertEqual(len(payload['runs']), 1)

    def test_an_outsider_cannot_see_the_runs(self):
        run_id = self._start().json()['run']['id']
        self.client.force_login(self.outsider)

        self.assertEqual(self.client.get(self._url()).status_code, 403)
        self.assertEqual(self.client.get(self._url(f'{run_id}/')).status_code, 403)

    # --- cargarla en el editor ---

    def _apply(self, run_id):
        return self.client.post(self._url(f'{run_id}/apply/'))

    def test_apply_replaces_the_ontology_and_leaves_it_unsaved(self):
        run_id = self._finish_run()
        head_before = ProjectCommit.objects.count()

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 200, response.content)
        run = response.json()['run']
        self.assertEqual(run['status'], 'applied')
        self.assertEqual(run['changes']['added_total'], 2)
        self.assertEqual(run['changes']['added_by_type'], {'Class': 1, 'ClassAssertion': 1})

        # El archivo del proyecto es el resultado convertido por el gateway...
        self.assertEqual(self.file_path.read_bytes(), b'[rdfxml]\n' + enriched_trig())
        # ... sin commitear: es trabajo pendiente para el editor.
        self.assertEqual(ProjectCommit.objects.count(), head_before)
        self.assertTrue(repository.is_dirty(self.project))
        # ... y es la ontología actual, cargada en el gateway desde el temporal
        # y reapuntada al archivo definitivo.
        self.assertEqual(owl_utils.get_current_ontology_filename(self.project.id), 'test.owl')
        loaded_from = self.gateway.loadOntology.call_args.args[0]
        self.assertEqual(os.path.basename(loaded_from), STAGED_UPLOAD_NAME)
        self.gateway.adoptLoadedPath.assert_called_once_with(str(self.file_path))
        self.assertFalse((self.repos_root / str(self.project.id) / STAGED_UPLOAD_NAME).exists())

    def test_after_applying_the_editor_save_commits_and_audits_the_changes(self):
        """Lo que hace que cargar el resultado alcance: guardar ya sabe qué hacer."""
        run_id = self._finish_run()
        self._apply(run_id)
        commits_before = ProjectCommit.objects.count()

        # Tras cargar, el diario del gateway está en cero y el archivo difiere
        # del último commit: el guardado compara contra HEAD.
        self.gateway.getPendingChangesJson.return_value = json.dumps({
            'added_total': 0, 'removed_total': 0, 'added': [], 'removed': [], 'truncated': False})
        self.gateway.diffFilesJson.return_value = json.dumps({
            'added_total': 1, 'removed_total': 0, 'truncated': False,
            'added': [{
                'typeId': 'Declaration', 'category': 'core', 'editor': 'structured',
                'manchester': 'Class: <http://example.org/pizza#Calzone>',
                'canonical': 'Declaration(Class(<http://example.org/pizza#Calzone>))',
                'fields': {'entity': 'http://example.org/pizza#Calzone'},
                'subject': 'http://example.org/pizza#Calzone',
                'subjectKind': 'Class',
            }],
            'removed': [],
        })
        self.gateway.saveOntology.return_value = 'OK'

        saved = self.client.post(
            f'/api/editor/{self.project.id}/save/',
            data=json.dumps({'filename': 'test.owl'}),
            content_type='application/json',
        )

        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertEqual(ProjectCommit.objects.count(), commits_before + 1)
        self.assertFalse(repository.is_dirty(self.project))

    def test_apply_is_refused_while_there_are_unsaved_changes(self):
        run_id = self._finish_run()
        self.gateway.hasUnsavedChanges.return_value = True
        before = self.file_path.read_bytes()

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'unsaved_changes')
        self.assertEqual(self.file_path.read_bytes(), before)
        self.gateway.loadOntology.assert_not_called()

    def test_apply_is_refused_if_the_ontology_changed_since_it_was_sent(self):
        run_id = self._finish_run()
        graph = _base_graph()
        graph.add((EX.Other, RDF.type, URIRef('http://www.w3.org/2002/07/owl#Class')))
        self.file_path.write_bytes(graph.serialize(format='xml', encoding='utf-8'))
        # Se commitea: lo que cambió es el último guardado, no un pendiente.
        repository.commit_paths(self.project, self.engineer, 'otro cambio', ['test.owl'])
        before = self.file_path.read_bytes()

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'base_changed')
        self.assertEqual(self.file_path.read_bytes(), before)
        self.gateway.loadOntology.assert_not_called()

    def _rewrite_with_crlf(self):
        """Lo que pasa en Windows al guardar habiendo rechazado todo: el archivo
        se vuelve al último commit (`restore_paths`) y git, con `core.autocrlf`,
        lo escribe con CRLF. El mismo contenido, otros bytes."""
        with repository._repo(self.project) as repo:
            repo.git.config('core.autocrlf', 'true')
        before = self.file_path.read_bytes()
        self.assertNotIn(b'\r\n', before)
        self.file_path.write_bytes(b'<rdf:RDF>lo que dejo el rechazo</rdf:RDF>\n')

        repository.restore_paths(self.project, 'HEAD', ['test.owl'])

        self.assertEqual(self.file_path.read_bytes(), before.replace(b'\n', b'\r\n'))
        self.assertFalse(repository.is_dirty(self.project))

    def test_apply_ignores_a_file_rewritten_with_other_line_endings(self):
        """Rechazar todo y guardar vuelve el archivo al último commit; en Windows
        git lo escribe con CRLF. No cambió nada, así que se puede volver a cargar."""
        run_id = self._finish_run()
        self._rewrite_with_crlf()

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 200, response.content)

    def test_an_uncommitted_change_to_the_ontology_counts_as_a_change(self):
        run = EnrichmentRun.objects.get(pk=self._finish_run())
        graph = _base_graph()
        graph.add((EX.Other, RDF.type, URIRef('http://www.w3.org/2002/07/owl#Class')))
        self.file_path.write_bytes(graph.serialize(format='xml', encoding='utf-8'))

        self.assertTrue(services.ontology_changed_since(
            self.project, 'test.owl', run.base_commit_hash))

    def test_if_the_gateway_rejects_the_result_nothing_is_touched(self):
        run_id = self._finish_run()
        self.gateway.loadOntology.return_value = 'ERROR:no se pudo parsear'
        before = self.file_path.read_bytes()

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()['code'], 'gateway_rejected')
        self.assertEqual(self.file_path.read_bytes(), before)
        self.assertFalse((self.repos_root / str(self.project.id) / STAGED_UPLOAD_NAME).exists())
        self.assertEqual(EnrichmentRun.objects.get(pk=run_id).status, 'ready')

    def test_apply_requires_the_edit_permission_and_the_editing_mode(self):
        run_id = self._finish_run()

        # Un científico de datos puede correr, pero no cargar en la ontología.
        self.client.force_login(self.scientist)
        self.assertEqual(self._apply(run_id).status_code, 403)

        # Con el permiso pero sin el modo edición tampoco.
        editing.release(self.project, self.engineer)
        self.client.force_login(self.engineer)
        self.assertEqual(self._apply(run_id).status_code, 409)

    def test_apply_before_the_result_is_ready_is_refused(self):
        run_id = self._start().json()['run']['id']

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'not_ready')

    def test_applying_twice_is_harmless_while_the_result_is_still_unsaved(self):
        run_id = self._finish_run()
        self.assertEqual(self._apply(run_id).status_code, 200)
        # Se descartó lo cargado (soltar el modo edición lo hace): el árbol
        # vuelve al último commit y se puede cargar de nuevo.
        repository.discard_worktree(self.project)

        self.assertEqual(self._apply(run_id).status_code, 200)

    def test_apply_cannot_be_repeated_once_the_result_was_saved(self):
        run_id = self._finish_run()
        self._apply(run_id)
        repository.commit_paths(self.project, self.engineer, 'guardado', ['test.owl'])

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'base_changed')

    def test_a_saved_run_says_so_and_not_that_the_ontology_changed(self):
        run_id = self._finish_run()
        EnrichmentRun.objects.filter(pk=run_id).update(status=EnrichmentRun.Status.SAVED)

        response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'already_saved')
        self.assertIn('ya se guardó', response.json()['error'])

    def test_a_refused_start_leaves_no_copy_of_the_ontology(self):
        self.assertEqual(self._start().status_code, 202)

        # La primera sigue en curso: la segunda se rechaza, después de copiar.
        response = self._start()

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'run_in_progress')
        self.assertEqual(list(self.storage_root.glob('.base-*')), [])

    # --- modo iterativo ---

    def _train(self, files=None, **extra):
        if files is None:
            # Los mismos que `_start`: un nombre es siempre el mismo documento.
            files = [
                SimpleUploadedFile('d1.txt', b'Una pizza margherita.'),
                SimpleUploadedFile('d2.pdf', b'%PDF-1.4 falso'),
            ]
        return self.client.post(
            self._url(), {'mode': 'train', 'ontology': 'test.owl', 'files': files, **extra})

    def _trained_session(self):
        """Entrena una sesión y la deja lista."""
        response = self._train()
        self.assertEqual(response.status_code, 202, response.content)
        run_id = response.json()['run']['id']
        self.api['get_job'].return_value = TRAIN_DONE_JOB
        done = self.client.get(self._url(f'{run_id}/')).json()['run']
        self.assertEqual(done['status'], 'done', done)
        return EnrichmentSession.objects.get()

    def test_train_creates_a_session_sending_the_ontology_with_the_corpus(self):
        response = self._train(model_name='Modelo de entrenamiento', model_parameters='p=1')

        self.assertEqual(response.status_code, 202, response.content)
        session = EnrichmentSession.objects.get()
        self.assertEqual(session.status, 'training')
        self.assertEqual(session.ontology_file, 'test.owl')
        self.assertEqual(session.api_session_id, 'sess-1')
        self.assertEqual(self.api['create_upload'].call_args.args[1], 'test.ttl')
        # Sesión nueva: se le pide a la API que cree una (session_id vacío).
        self.assertEqual(self.api['start_train'].call_args.args[1], '')
        self.assertEqual(EnrichmentRun.objects.get().mode, 'train')
        self.assertEqual(response.json()['run']['model_name'], 'Modelo de entrenamiento')
        self.assertEqual(EnrichmentRun.objects.get().model_parameters, 'p=1')

    def test_when_training_finishes_the_session_is_ready_and_there_is_nothing_to_load(self):
        session = self._trained_session()

        self.assertEqual(session.status, 'ready')
        self.assertEqual(session.corpus_files, ['d1.txt', 'd2.pdf'])
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.summary['documents'], 2)
        self.assertEqual(run.summary['gaps'][0]['kind'], 'orphans')
        # Entrenar no devuelve ontología: no hay nada para cargar en el editor.
        self.assertEqual(self._apply(run.pk).json()['code'], 'not_ready')

    def test_the_listing_exposes_the_sessions(self):
        session = self._trained_session()

        payload = self.client.get(self._url()).json()

        self.assertEqual(payload['sessions'][0]['id'], session.pk)
        self.assertEqual(payload['sessions'][0]['status'], 'ready')
        self.assertFalse(payload['sessions'][0]['stale'])

    def test_train_on_an_existing_session_sends_only_corpus_and_accumulates(self):
        session = self._trained_session()
        self.api['create_upload'].reset_mock()

        response = self._train(
            files=[SimpleUploadedFile('d3.txt', b'Otra.')], session=str(session.pk))

        self.assertEqual(response.status_code, 202, response.content)
        # Sesión existente: solo corpus, sin ontología.
        self.assertEqual(self.api['create_upload'].call_args.args[1:], (None, ['d3.txt']))
        self.assertEqual(self.api['start_train'].call_args.args[1], 'sess-1')
        run_id = response.json()['run']['id']
        self.api['get_job'].return_value = TRAIN_DONE_JOB
        self.client.get(self._url(f'{run_id}/'))
        session.refresh_from_db()
        self.assertEqual(session.corpus_files, ['d1.txt', 'd2.pdf', 'd3.txt'])

    def test_a_failed_first_training_marks_the_session_failed(self):
        response = self._train()
        run_id = response.json()['run']['id']
        self.api['get_job'].return_value = _job('failed', error='boom')

        self.client.get(self._url(f'{run_id}/'))

        self.assertEqual(EnrichmentSession.objects.get().status, 'failed')

    def test_a_failed_upload_for_a_new_session_marks_it_failed(self):
        self.api['start_train'].side_effect = client.PipelineError('sin conexión')

        self.assertEqual(self._train().status_code, 502)

        self.assertEqual(EnrichmentSession.objects.get().status, 'failed')

    def test_suggest_runs_on_the_session_and_its_result_can_be_loaded(self):
        session = self._trained_session()
        self.api['create_upload'].reset_mock()

        response = self.client.post(
            self._url(), {'mode': 'suggest', 'session': str(session.pk),
                          'model_name': 'Modelo de sugerencia', 'model_parameters': 'p=2'})

        self.assertEqual(response.status_code, 202, response.content)
        # Sin documentos nuevos no se sube nada.
        self.api['create_upload'].assert_not_called()
        self.assertEqual(self.api['start_suggest'].call_args.args, ('sess-1', ''))
        run_id = response.json()['run']['id']

        self.api['get_job'].return_value = DONE_JOB
        ready = self.client.get(self._url(f'{run_id}/')).json()['run']
        self.assertEqual(ready['status'], 'ready')
        self.assertEqual(ready['session_id'], session.pk)
        self.assertEqual((ready['model_name'], ready['model_parameters']),
                         ('Modelo de sugerencia', 'p=2'))

        applied = self._apply(run_id)
        self.assertEqual(applied.status_code, 200, applied.content)
        self.assertEqual(applied.json()['run']['status'], 'applied')

    def test_suggest_with_extra_documents_uploads_them_without_the_ontology(self):
        session = self._trained_session()
        self.api['create_upload'].reset_mock()

        response = self.client.post(self._url(), {
            'mode': 'suggest', 'session': str(session.pk),
            'files': [SimpleUploadedFile('extra.txt', b'Mas texto.')],
        })

        self.assertEqual(response.status_code, 202, response.content)
        self.assertEqual(self.api['create_upload'].call_args.args[1:], (None, ['extra.txt']))
        self.assertEqual(self.api['start_suggest'].call_args.args[1], 'up-1')
        # El extra entra a esta propuesta y no a la sesión.
        session.refresh_from_db()
        self.assertEqual(session.corpus_files, ['d1.txt', 'd2.pdf'])

    def test_a_session_goes_stale_when_its_ontology_changes(self):
        session = self._trained_session()
        graph = _base_graph()
        graph.add((EX.Other, RDF.type, URIRef('http://www.w3.org/2002/07/owl#Class')))
        self.file_path.write_bytes(graph.serialize(format='xml', encoding='utf-8'))
        repository.commit_paths(self.project, self.engineer, 'otro cambio', ['test.owl'])

        listed = self.client.get(self._url()).json()['sessions'][0]
        suggest = self.client.post(self._url(), {'mode': 'suggest', 'session': str(session.pk)})

        self.assertTrue(listed['stale'])
        self.assertEqual(suggest.status_code, 409)
        self.assertEqual(suggest.json()['code'], 'session_stale')
        self.api['start_suggest'].assert_not_called()

    def test_a_session_does_not_go_stale_when_only_line_endings_change(self):
        self._trained_session()
        self._rewrite_with_crlf()

        listed = self.client.get(self._url()).json()['sessions'][0]

        self.assertFalse(listed['stale'])

    def test_suggest_needs_a_ready_session_of_this_project(self):
        self._train()  # queda entrenando
        session = EnrichmentSession.objects.get()

        training = self.client.post(self._url(), {'mode': 'suggest', 'session': str(session.pk)})
        missing = self.client.post(self._url(), {'mode': 'suggest', 'session': '999'})
        no_session = self.client.post(self._url(), {'mode': 'suggest'})

        # Hay una corrida en curso, pero la sesión ni siquiera está lista.
        self.assertEqual(training.json()['code'], 'session_not_ready')
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(no_session.json()['code'], 'no_session')

    def test_only_one_run_at_a_time_also_across_modes(self):
        session = self._trained_session()
        self.assertEqual(self._start().status_code, 202)

        response = self.client.post(self._url(), {'mode': 'suggest', 'session': str(session.pk)})

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'run_in_progress')

    def test_train_with_unsaved_changes_creates_no_session(self):
        self.gateway.hasUnsavedChanges.return_value = True

        response = self._train()

        self.assertEqual(response.json()['code'], 'unsaved_changes')
        self.assertFalse(EnrichmentSession.objects.exists())

    def test_an_unknown_mode_is_rejected(self):
        response = self.client.post(self._url(), {'mode': 'otro'})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['code'], 'unknown_mode')

    # --- biblioteca de documentos del proyecto ---

    def _documents_url(self, suffix=''):
        return f'/api/enrichment/{self.project.id}/documents/{suffix}'

    def _upload_documents(self, *files):
        return self.client.post(self._documents_url(), {'files': list(files)})

    def test_uploaded_documents_stay_in_the_project(self):
        response = self._upload_documents(
            SimpleUploadedFile('uno.txt', b'uno'), SimpleUploadedFile('dos.pdf', b'%PDF dos'))

        self.assertEqual(response.status_code, 201, response.content)
        listed = self.client.get(self._documents_url()).json()
        self.assertEqual(listed['total'], 2)
        self.assertEqual([d['name'] for d in listed['documents']], ['dos.pdf', 'uno.txt'])
        self.assertEqual(listed['documents'][1]['size'], 3)
        self.assertEqual(listed['documents'][1]['uploaded_by'], 'engineer')
        document = CorpusDocument.objects.get(name='uno.txt')
        self.assertEqual(services.corpus_path(document).read_bytes(), b'uno')

    def test_the_library_is_paginated_and_searchable_by_name(self):
        self._upload_documents(*[
            SimpleUploadedFile(f'informe_{i:02}.txt', f'texto {i}'.encode()) for i in range(12)
        ], SimpleUploadedFile('receta.txt', b'harina'))

        first = self.client.get(self._documents_url(), {'page_size': 5}).json()
        third = self.client.get(self._documents_url(), {'page_size': 5, 'page': 3}).json()
        found = self.client.get(self._documents_url(), {'q': 'RECE'}).json()

        self.assertEqual(first['total'], 13)
        self.assertEqual(len(first['documents']), 5)
        self.assertEqual([d['name'] for d in third['documents']], ['informe_10.txt', 'informe_11.txt', 'receta.txt'])
        self.assertEqual([d['name'] for d in found['documents']], ['receta.txt'])
        self.assertEqual(found['total'], 1)

    def test_uploading_the_same_document_again_does_not_duplicate_it(self):
        self._upload_documents(SimpleUploadedFile('uno.txt', b'uno'))
        again = self._upload_documents(SimpleUploadedFile('UNO.txt', b'uno'))

        self.assertEqual(again.status_code, 201)
        self.assertEqual(CorpusDocument.objects.count(), 1)
        self.assertEqual(again.json()['documents'][0]['name'], 'uno.txt')
        # El temporal del repetido no queda en la carpeta.
        self.assertEqual(len(list(services.corpus_dir(self.project.id).iterdir())), 1)

    def test_the_hash_is_computed_while_the_document_is_written(self):
        content = b'una pizza ' * 1000
        with patch('enrichment.services.COPY_CHUNK_BYTES', 64):
            self._upload_documents(SimpleUploadedFile('largo.txt', content))

        document = CorpusDocument.objects.get()
        self.assertEqual(document.size, len(content))
        self.assertEqual(document.sha256, hashlib.sha256(content).hexdigest())
        self.assertEqual(services.corpus_path(document).read_bytes(), content)

    def test_a_document_deleted_while_sending_fails_the_run_saying_which(self):
        stored = self._upload_documents(
            SimpleUploadedFile('uno.txt', b'uno'), SimpleUploadedFile('dos.txt', b'dos'),
        ).json()['documents']
        path = services.corpus_path(CorpusDocument.objects.get(name='dos.txt'))
        create = self.api['create_upload'].side_effect

        def delete_and_create(*args):
            # Alguien lo borra de la biblioteca cuando el envío ya empezó.
            path.unlink()
            return create(*args)

        self.api['create_upload'].side_effect = delete_and_create
        response = self.client.post(
            self._url(), {'ontology': 'test.owl', 'documents': [str(d['id']) for d in stored]})

        self.assertEqual(response.status_code, 502)
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.status, 'failed')
        self.assertIn('"dos.txt" se borró', run.error)

    def test_a_name_cannot_point_to_two_different_documents(self):
        self._upload_documents(SimpleUploadedFile('uno.txt', b'uno'))

        response = self._upload_documents(
            SimpleUploadedFile('nuevo.txt', b'nuevo'), SimpleUploadedFile('uno.txt', b'otro'))

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'document_name_taken')
        # Todo o nada: el que sí servía tampoco quedó.
        self.assertEqual(list(CorpusDocument.objects.values_list('name', flat=True)), ['uno.txt'])
        self.assertEqual(len(list(services.corpus_dir(self.project.id).iterdir())), 1)

    def test_invalid_documents_are_not_stored(self):
        response = self._upload_documents(SimpleUploadedFile('foto.png', b'png'))

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()['code'], 'unsupported_file')
        self.assertFalse(CorpusDocument.objects.exists())

    def test_a_run_uses_documents_chosen_from_the_library(self):
        stored = self._upload_documents(
            SimpleUploadedFile('uno.txt', b'uno'), SimpleUploadedFile('dos.pdf', b'%PDF dos'),
            SimpleUploadedFile('tres.txt', b'tres'),
        ).json()['documents']
        chosen = [stored[2]['id'], stored[0]['id']]

        response = self.client.post(
            self._url(), {'ontology': 'test.owl', 'documents': [str(i) for i in chosen]})

        self.assertEqual(response.status_code, 202, response.content)
        run = EnrichmentRun.objects.get()
        self.assertEqual(run.corpus_files, ['tres.txt', 'uno.txt'])
        self.assertEqual(self.uploaded['http://store.test/put/corpus/tres.txt'], b'tres')
        self.assertNotIn('http://store.test/put/corpus/dos.pdf', self.uploaded)

    def test_documents_uploaded_with_a_run_are_kept_for_the_next_one(self):
        self._start()

        names = sorted(CorpusDocument.objects.values_list('name', flat=True))

        self.assertEqual(names, ['d1.txt', 'd2.pdf'])

    def test_a_document_from_another_project_cannot_be_used(self):
        other = project_utils.create_project(name='Otro', owner=self.owner)
        foreign = services.store_corpus_documents(
            other, self.owner, [SimpleUploadedFile('ajeno.txt', b'ajeno')])[0]

        response = self.client.post(
            self._url(), {'ontology': 'test.owl', 'documents': [str(foreign.pk)]})

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()['code'], 'unknown_document')
        self.assertFalse(EnrichmentRun.objects.exists())

    def test_deleting_a_document_keeps_the_runs_that_used_it(self):
        self._finish_run()
        document = CorpusDocument.objects.get(name='d1.txt')
        path = services.corpus_path(document)

        response = self.client.delete(self._documents_url(f'{document.pk}/'))

        self.assertEqual(response.status_code, 200)
        self.assertFalse(path.exists())
        self.assertFalse(CorpusDocument.objects.filter(name='d1.txt').exists())
        self.assertEqual(EnrichmentRun.objects.get().corpus_files, ['d1.txt', 'd2.pdf'])

    def test_only_who_can_run_enrichments_changes_the_library(self):
        self._upload_documents(SimpleUploadedFile('uno.txt', b'uno'))
        document = CorpusDocument.objects.get()
        self.client.force_login(self.outsider)

        self.assertEqual(self._upload_documents(SimpleUploadedFile('x.txt', b'x')).status_code, 403)
        self.assertEqual(self.client.delete(self._documents_url(f'{document.pk}/')).status_code, 403)
        self.assertEqual(self.client.get(self._documents_url()).status_code, 403)

    def test_deleting_the_project_removes_its_documents(self):
        self._upload_documents(SimpleUploadedFile('uno.txt', b'uno'))
        folder = services.corpus_dir(self.project.id)
        self.assertTrue(folder.is_dir())

        self.project.delete()

        self.assertFalse(folder.exists())

    def test_a_suggestion_records_the_session_documents_too(self):
        session = self._trained_session()
        run = EnrichmentRun.objects.create(
            project=self.project, mode=EnrichmentRun.Mode.SUGGEST, session=session,
            ontology_file='test.owl', base_commit_hash='x', corpus_files=['extra.txt'],
        )

        reference = services._run_reference(run)

        self.assertEqual(reference['corpus_files'], ['extra.txt'])
        self.assertEqual(reference['session_corpus_files'], ['d1.txt', 'd2.pdf'])

    def test_audit_reference_includes_model_info_only_when_recorded(self):
        with_model = EnrichmentRun.objects.create(
            project=self.project, ontology_file='test.owl', base_commit_hash='x',
            model_name='Modelo A', model_parameters='temperature=0.2',
        )
        without_model = EnrichmentRun.objects.create(
            project=self.project, ontology_file='test.owl', base_commit_hash='x',
        )

        reference = services._run_reference(with_model)
        self.assertEqual(reference['model_name'], 'Modelo A')
        self.assertEqual(reference['model_parameters'], 'temperature=0.2')

        reference = services._run_reference(without_model)
        self.assertNotIn('model_name', reference)
        self.assertNotIn('model_parameters', reference)

    # --- revisión de las sugerencias y auditoría del guardado ---

    CALZONE = 'Declaration(Class(<http://example.org/pizza#Calzone>))'
    CALZONE_LABEL = ('AnnotationAssertion(rdfs:label <http://example.org/pizza#Calzone> '
                     '"Calzone"@en)')
    PIZZA_LABEL = 'AnnotationAssertion(rdfs:label <http://example.org/pizza#Pizza> "Pizza"@en)'
    USER_AXIOM = 'Declaration(Class(<http://example.org/pizza#Mine>))'

    @staticmethod
    def _row(canonical, type_id='Declaration', subject='http://example.org/pizza#Calzone',
             kind='OntologyClass'):
        return {
            'typeId': type_id, 'category': 'core', 'editor': 'manchester',
            'manchester': canonical, 'canonical': canonical, 'fields': {},
            'subject': subject, 'subjectKind': kind if type_id == 'Declaration' else '',
        }

    def _diff(self, added=(), removed=()):
        return json.dumps({
            'added_total': len(added), 'removed_total': len(removed), 'truncated': False,
            'added': list(added), 'removed': list(removed),
        })

    def _applied_with_suggestions(self):
        """Corrida cargada: la API agregó Calzone (y su etiqueta) y quitó una etiqueta."""
        self.gateway.diffFilesJson.return_value = self._diff(
            added=[self._row(self.CALZONE), self._row(self.CALZONE_LABEL, 'AnnotationAssertion')],
            removed=[self._row(self.PIZZA_LABEL, 'AnnotationAssertion',
                               'http://example.org/pizza#Pizza')],
        )
        run_id = self._finish_run()
        applied = self._apply(run_id)
        self.assertEqual(applied.status_code, 200, applied.content)
        return run_id

    def _present(self, present):
        self.gateway.findCanonicalAxiomsJson.side_effect = (
            lambda canonicals: json.dumps({
                'present': [present.get(c, False) for c in canonicals], 'unparsed': 0}))

    def _review(self):
        return self.client.get(f'/api/enrichment/{self.project.id}/review/')

    def _save(self):
        self.gateway.saveOntology.return_value = 'OK'
        return self.client.post(
            f'/api/editor/{self.project.id}/save/',
            data=json.dumps({'filename': 'test.owl'}), content_type='application/json')

    def test_apply_records_each_suggestion_and_the_review_lists_them(self):
        run_id = self._applied_with_suggestions()
        # La API agregó dos y quitó una; la persona todavía no tocó nada.
        self._present({self.CALZONE: True, self.CALZONE_LABEL: True, self.PIZZA_LABEL: False})

        review = self._review().json()['review']

        self.assertEqual(review['run']['id'], run_id)
        self.assertEqual(review['counts'], {'total': 3, 'accepted': 3, 'rejected': 0})
        kinds = {item['manchester']: (item['kind'], item['state']) for item in review['items']}
        self.assertEqual(kinds[self.CALZONE], ('added', 'accepted'))
        self.assertEqual(kinds[self.PIZZA_LABEL], ('removed', 'accepted'))
        # La clase nueva se marca en el árbol del editor.
        self.assertEqual(review['entities'], {'http://example.org/pizza#Calzone': 'OntologyClass'})

    def test_review_is_empty_when_nothing_is_loaded(self):
        self.assertIsNone(self._review().json()['review'])

    def test_rejecting_a_suggestion_undoes_it_in_the_loaded_ontology(self):
        self._applied_with_suggestions()
        self._present({self.CALZONE: True, self.CALZONE_LABEL: True, self.PIZZA_LABEL: False})
        self.gateway.applyCanonicalAxiomsJson.return_value = json.dumps(
            {'applied': 1, 'unchanged': [], 'failed': []})
        items = {i['manchester']: i['id'] for i in self._review().json()['review']['items']}

        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': [items[self.CALZONE], items[self.PIZZA_LABEL]]}),
            content_type='application/json')

        self.assertEqual(response.status_code, 200, response.content)
        calls = [c.args for c in self.gateway.applyCanonicalAxiomsJson.call_args_list]
        # Rechazar lo agregado es sacarlo (la clase nueva, con lo que la nombra);
        # rechazar lo quitado, volver a ponerlo.
        self.assertIn(([self.CALZONE, self.CALZONE_LABEL], False), calls)
        self.assertIn(([self.PIZZA_LABEL], True), calls)
        self.gateway.bumpRevision.assert_called()
        self.assertEqual(response.json()['failed'], 0)

    def test_a_suggestion_the_gateway_cannot_read_is_reported(self):
        """Antes solo se leía `applied`: rechazar no hacía nada y nadie se enteraba."""
        self._applied_with_suggestions()
        self._present({self.CALZONE: True, self.CALZONE_LABEL: True, self.PIZZA_LABEL: False})
        self.gateway.applyCanonicalAxiomsJson.side_effect = lambda canonicals, add: json.dumps(
            {'applied': len(canonicals) - 1, 'unchanged': [], 'failed': canonicals[-1:]})
        items = {i['manchester']: i['id'] for i in self._review().json()['review']['items']}

        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': [items[self.CALZONE], items[self.PIZZA_LABEL]]}),
            content_type='application/json')

        self.assertEqual(response.status_code, 200, response.content)
        # Una de las que se sacaban y la única que se volvía a poner.
        self.assertEqual(response.json()['failed'], 2)
        self.assertEqual(response.json()['changed'], 1)

    def test_review_actions_need_the_editing_mode(self):
        self._applied_with_suggestions()
        editing.release(self.project, self.engineer)

        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': 'all'}), content_type='application/json')

        self.assertEqual(response.status_code, 409)

    # --- prefijos: no son axiomas, pero también los cambia la API ---

    ORIGINAL_NS = 'http://example.org/pizza#'
    VOCAB_NS = 'https://ontology.local/vocab#'

    @staticmethod
    def _prefix_row(before, after):
        return {'kind': 'prefix', 'before': before, 'after': after}

    def _applied_with_prefixes(self):
        """La API agregó Calzone, agregó `ns2:` y `vocab:`, y quitó `:`."""
        self.gateway.diffFilesJson.return_value = json.dumps({
            'added_total': 1, 'removed_total': 0, 'truncated': False,
            'added': [self._row(self.CALZONE)], 'removed': [],
            'header': [
                self._prefix_row('', f'ns2: {self.ORIGINAL_NS}'),
                self._prefix_row('', f'vocab: {self.VOCAB_NS}'),
                self._prefix_row(f': {self.ORIGINAL_NS}', ''),
            ],
        })
        run_id = self._finish_run()
        applied = self._apply(run_id)
        self.assertEqual(applied.status_code, 200, applied.content)
        return run_id

    def _prefixes(self, prefixes):
        """Los prefijos que declara la ontología cargada, según el gateway."""
        self.gateway.getEntityNamesJson.return_value = json.dumps(
            {'names': {}, 'prefixes': prefixes, 'ontology_iri': 'http://example.org/pizza'})

    def test_the_review_lists_prefix_changes_with_the_axioms(self):
        self._applied_with_prefixes()
        self._present({self.CALZONE: True})
        # `vocab:` ya se rechazó; `ns2:` sigue, y `:` sigue quitado.
        self._prefixes({'ns2:': self.ORIGINAL_NS})

        review = self._review().json()['review']

        self.assertEqual(review['counts'], {'total': 4, 'accepted': 3, 'rejected': 1})
        prefixes = {
            item['prefix']['name']: (item['kind'], item['state'])
            for item in review['items'] if item.get('prefix')
        }
        self.assertEqual(prefixes, {
            'ns2:': ('added', 'accepted'),
            'vocab:': ('added', 'rejected'),
            ':': ('removed', 'accepted'),
        })

    def test_rejecting_and_restoring_a_prefix_edits_the_document(self):
        self._applied_with_prefixes()
        self._present({self.CALZONE: True})
        self._prefixes({'ns2:': self.ORIGINAL_NS, 'vocab:': self.VOCAB_NS})
        self.gateway.editPrefix.return_value = 'OK'
        items = {
            item['prefix']['name']: item['id']
            for item in self._review().json()['review']['items'] if item.get('prefix')
        }

        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': [items['ns2:'], items[':']]}),
            content_type='application/json')

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['changed'], 2)
        calls = [c.args for c in self.gateway.editPrefix.call_args_list]
        # Rechazar un prefijo nuevo es quitarlo; rechazar que la API sacara `:`
        # es volver a ponerlo como estaba.
        self.assertIn(('ns2:', '', '', True), calls)
        self.assertIn((None, ':', self.ORIGINAL_NS, False), calls)
        self.gateway.applyCanonicalAxiomsJson.assert_not_called()
        self.gateway.bumpRevision.assert_called()

        # Restaurar lo deja como lo propuso la API.
        self.gateway.editPrefix.reset_mock()
        self._prefixes({':': self.ORIGINAL_NS, 'vocab:': self.VOCAB_NS})
        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'accept', 'ids': [items['ns2:'], items[':']]}),
            content_type='application/json')

        self.assertEqual(response.status_code, 200, response.content)
        calls = [c.args for c in self.gateway.editPrefix.call_args_list]
        self.assertIn((None, 'ns2:', self.ORIGINAL_NS, False), calls)
        self.assertIn((':', '', '', True), calls)

    def test_a_prefix_the_gateway_refuses_is_reported(self):
        self._applied_with_prefixes()
        self._present({self.CALZONE: True})
        self._prefixes({'ns2:': self.ORIGINAL_NS, 'vocab:': self.VOCAB_NS})
        self.gateway.editPrefix.return_value = 'ERROR:nombre inválido'
        items = {
            item['prefix']['name']: item['id']
            for item in self._review().json()['review']['items'] if item.get('prefix')
        }

        response = self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': [items['vocab:']]}),
            content_type='application/json')

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['changed'], 0)
        self.assertEqual(response.json()['failed'], 1)

    def test_saving_attributes_prefix_changes_to_the_api(self):
        from audit.models import ProjectHistory

        self._applied_with_prefixes()
        self._prefixes({'ns2:': self.ORIGINAL_NS})
        # Se aceptaron Calzone, `ns2:` y que se quitara `:`; se rechazó `vocab:`,
        # y la persona agregó un prefijo propio.
        self.gateway.diffFilesJson.return_value = json.dumps({
            'added_total': 1, 'removed_total': 0, 'truncated': False,
            'added': [self._row(self.CALZONE)], 'removed': [],
            'header': [
                self._prefix_row('', f'ns2: {self.ORIGINAL_NS}'),
                self._prefix_row(f': {self.ORIGINAL_NS}', ''),
                self._prefix_row('', 'mio: http://example.org/mio#'),
            ],
        })

        saved = self._save()

        self.assertEqual(saved.status_code, 200, saved.content)
        entry = ProjectHistory.objects.filter(event_type='COMMIT').latest('recorded_at')
        origins = {
            ((c.value or {}).get('before'), (c.value or {}).get('after')): (c.value or {}).get('origin')
            for c in entry.changes.all() if (c.value or {}).get('kind') == 'prefix'
        }
        self.assertEqual(origins, {
            ('', f'ns2: {self.ORIGINAL_NS}'): 'enrichment',
            (f': {self.ORIGINAL_NS}', ''): 'enrichment',
            ('', 'mio: http://example.org/mio#'): None,
        })
        meta = entry.metadata['enrichment']
        self.assertEqual(meta['suggested'], 4)
        self.assertEqual(meta['accepted'], 3)
        self.assertEqual(meta['rejected'], 1)
        self.assertEqual(meta['user_changes'], 1)
        self.assertEqual(
            [i['prefix'] for i in meta['rejected_items']],
            [{'name': 'vocab:', 'before': None, 'after': self.VOCAB_NS}])

    def test_saving_marks_which_changes_came_from_the_api(self):
        from audit.models import ProjectHistory

        run_id = self._applied_with_suggestions()
        # Se aceptó Calzone, se rechazó su etiqueta y la persona agregó una clase.
        self.gateway.diffFilesJson.return_value = self._diff(
            added=[self._row(self.CALZONE),
                   self._row(self.USER_AXIOM, subject='http://example.org/pizza#Mine')],
            removed=[self._row(self.PIZZA_LABEL, 'AnnotationAssertion',
                               'http://example.org/pizza#Pizza')],
        )

        saved = self._save()

        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertEqual(saved.json()['enrichment']['accepted'], 2)
        self.assertEqual(saved.json()['enrichment']['rejected'], 1)
        entry = ProjectHistory.objects.filter(event_type='COMMIT').latest('recorded_at')
        origins = {c.canonical_axiom: (c.value or {}).get('origin') for c in entry.changes.all()}
        self.assertEqual(origins[self.CALZONE], 'enrichment')
        self.assertEqual(origins[self.PIZZA_LABEL], 'enrichment')
        self.assertIsNone(origins[self.USER_AXIOM])
        meta = entry.metadata['enrichment']
        self.assertEqual(meta['run_id'], run_id)
        self.assertEqual(meta['corpus_files'], ['d1.txt', 'd2.pdf'])
        # Cada documento con lo que lo identifica aunque después se lo borre.
        self.assertEqual(
            [(d['name'], d['size']) for d in meta['corpus']],
            [('d1.txt', len(b'Una pizza margherita.')), ('d2.pdf', len(b'%PDF-1.4 falso'))],
        )
        self.assertEqual(
            meta['corpus'][0]['sha256'], hashlib.sha256(b'Una pizza margherita.').hexdigest())
        # Y la exportación de la auditoría los nombra.
        exported = self.client.get(
            f'/api/audit/projects/{self.project.id}/history/export/').content.decode('utf-8')
        self.assertIn('Documentos del enriquecimiento', exported)
        self.assertIn('d1.txt | d2.pdf', exported)
        self.assertEqual([i['manchester'] for i in meta['rejected_items']], [self.CALZONE_LABEL])
        self.assertIn(f'enriquecimiento #{run_id}', entry.message)

        run = EnrichmentRun.objects.get(pk=run_id)
        self.assertEqual(run.status, 'saved')
        self.assertEqual(run.saved_commit.commit_hash, entry.project_commit.commit_hash)
        self.assertEqual(run.review['accepted'], 2)
        # Ya guardado, no queda nada para revisar.
        self.assertIsNone(self._review().json()['review'])

    def test_saving_after_editing_still_audits_what_the_api_added(self):
        """El diario solo tiene lo tocado después de cargar: no alcanza para el commit."""
        from audit.models import ProjectHistory

        self._applied_with_suggestions()
        self.gateway.hasUnsavedChanges.return_value = True
        self.gateway.getPendingChangesJson.return_value = self._diff(
            removed=[self._row(self.CALZONE_LABEL, 'AnnotationAssertion')])
        self.gateway.diffFilesJson.return_value = self._diff(added=[self._row(self.CALZONE)])

        self.assertEqual(self._save().status_code, 200)

        entry = ProjectHistory.objects.filter(event_type='COMMIT').latest('recorded_at')
        self.assertEqual([c.canonical_axiom for c in entry.changes.all()], [self.CALZONE])
        self.gateway.getPendingChangesJson.assert_not_called()

    def test_rejecting_everything_leaves_no_commit_and_is_audited(self):
        from audit.models import ProjectHistory

        run_id = self._applied_with_suggestions()
        commits_before = ProjectCommit.objects.count()
        self.gateway.diffFilesJson.return_value = self._diff()

        saved = self._save()

        self.assertEqual(saved.status_code, 400)
        self.assertEqual(saved.json()['code'], 'no_changes')
        self.assertEqual(ProjectCommit.objects.count(), commits_before)
        self.assertFalse(repository.is_dirty(self.project))
        self.assertEqual(EnrichmentRun.objects.get(pk=run_id).status, 'discarded')
        self.assertFalse(ProjectHistory.objects.filter(target_type='EnrichmentRun').exists())

    def test_loading_and_reviewing_leave_no_audit_entry(self):
        """Cargar o revisar no cambia la ontología: solo el guardado se audita."""
        from audit.models import ProjectHistory

        before = ProjectHistory.objects.count()
        self._applied_with_suggestions()
        self._present({self.CALZONE: True})
        self._review()

        self.assertEqual(ProjectHistory.objects.count(), before)

    # --- cargar en segundo plano ---

    def _run_dir(self, run_id):
        return self.storage_root / str(self.project.id) / str(run_id)

    def test_loading_answers_at_once_and_goes_on_in_the_background(self):
        run_id = self._finish_run()

        with override_settings(ENRICHMENT_BACKGROUND=True), \
                patch('enrichment.services._in_background') as background:
            response = self._apply(run_id)
            # Un segundo clic no lo carga dos veces.
            again = self._apply(run_id)

        self.assertEqual(response.status_code, 202, response.content)
        self.assertEqual(response.json()['run']['phase'], 'loading')
        self.assertEqual(response.json()['run']['status'], 'ready')
        self.assertEqual(again.status_code, 409)
        self.assertEqual(again.json()['code'], 'already_loading')
        self.gateway.loadOntology.assert_not_called()

        # Lo que quedó en segundo plano es la carga, por quien la pidió.
        _, task, *args = background.call_args.args
        task(*args)

        run = EnrichmentRun.objects.get(pk=run_id)
        self.assertEqual((run.status, run.phase, run.load_error), ('applied', '', ''))

    def test_whoever_loads_is_told_when_it_ends(self):
        from notifications.models import Notification

        run_id = self._finish_run()

        self.assertEqual(self._apply(run_id).status_code, 200)

        notice = Notification.objects.get(recipient=self.engineer, notification_type='SYSTEM')
        self.assertEqual(notice.metadata, {'enrichment_run': run_id, 'loaded': True})
        self.assertEqual((notice.entity_type, notice.entity_id), ('PROJECT', str(self.project.id)))

    def test_a_load_stops_if_the_editing_mode_is_lost_on_the_way(self):
        run_id = self._finish_run()
        before = self.file_path.read_bytes()
        record = services._record_suggestions

        def and_someone_else_takes_the_lock(*args):
            result = record(*args)
            editing.release(self.project, self.engineer)
            editing.acquire(self.project, self.scientist)
            return result

        with patch('enrichment.services._record_suggestions', side_effect=and_someone_else_takes_the_lock):
            response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'editing_required')
        # No se pisó nada: quien tiene el modo ahora no encuentra el resultado.
        self.assertEqual(self.file_path.read_bytes(), before)
        self.gateway.loadOntology.assert_not_called()
        run = EnrichmentRun.objects.get(pk=run_id)
        self.assertEqual((run.status, run.phase), ('ready', ''))
        self.assertIn('No se cargó nada', run.load_error)

    def test_a_load_stops_if_the_ontology_is_edited_on_the_way(self):
        run_id = self._finish_run()
        record = services._record_suggestions

        def and_meanwhile_someone_edits(*args):
            result = record(*args)
            self.gateway.hasUnsavedChanges.return_value = True
            return result

        with patch('enrichment.services._record_suggestions', side_effect=and_meanwhile_someone_edits):
            response = self._apply(run_id)

        self.assertEqual(response.status_code, 409)
        self.assertIn('mientras se preparaba la carga', response.json()['error'])
        self.gateway.loadOntology.assert_not_called()

    def test_a_load_whose_process_died_can_be_tried_again(self):
        run_id = self._finish_run()
        EnrichmentRun.objects.filter(pk=run_id).update(
            phase='loading',
            phase_since=timezone.now() - services.HEARTBEAT_STALE - timedelta(seconds=1))

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['phase'], '')
        self.assertIn('Se interrumpió la carga', payload['load_error'])
        self.assertEqual(self._apply(run_id).status_code, 200)

    # --- qué se conserva de cada corrida ---

    def test_saving_deletes_what_the_run_no_longer_needs(self):
        run_id = self._applied_with_suggestions()
        self.gateway.diffFilesJson.return_value = self._diff(added=[self._row(self.CALZONE)])

        self.assertEqual(self._save().status_code, 200)

        # Lo aceptado está en el commit y lo rechazado en la auditoría.
        self.assertFalse(self._run_dir(run_id).exists())

    def test_rejecting_everything_keeps_only_what_loads_it_again(self):
        run_id = self._applied_with_suggestions()
        self.gateway.diffFilesJson.return_value = self._diff()

        self.assertEqual(self._save().status_code, 400)

        folder = self._run_dir(run_id)
        self.assertTrue((folder / 'result.rdf').is_file())
        self.assertFalse((folder / 'suggestions.json').exists())
        # Se vuelve a cargar, y las sugerencias se recalculan.
        self.gateway.diffFilesJson.return_value = self._diff(added=[self._row(self.CALZONE)])
        self.assertEqual(self._apply(run_id).status_code, 200)
        self.assertTrue((folder / 'suggestions.json').is_file())

    def test_a_new_commit_deletes_results_that_can_no_longer_be_loaded(self):
        run_id = self._finish_run()
        folder = self._run_dir(run_id)
        self.assertTrue((folder / 'result.rdf').is_file())

        # Otro guardado de la ontología, por cualquier camino.
        self.file_path.write_bytes(self.file_path.read_bytes() + b'\n<!-- otro cambio -->\n')
        with self.captureOnCommitCallbacks(execute=True):
            versioning_utils.record_ontology_commit(
                self.project, self.engineer, 'otro cambio', ['test.owl'], ontology_file='test.owl')

        self.assertFalse(folder.exists())
        # Cargarlo dice por qué no se puede, y no que falta un archivo.
        response = self._apply(run_id)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['code'], 'base_changed')

    def test_the_cleanup_command_frees_what_was_left_from_before(self):
        run_id = self._finish_run()
        # Una corrida guardada con sus archivos, como quedaban antes.
        EnrichmentRun.objects.filter(pk=run_id).update(status=EnrichmentRun.Status.SAVED)
        folder = self._run_dir(run_id)
        (folder / 'suggestions.json').write_text('[]')
        corpus = services.corpus_dir(self.project.id)
        abandoned = corpus / '.subiendo-viejo.part'
        uploading = corpus / '.subiendo-nuevo.part'
        abandoned.write_bytes(b'x')
        uploading.write_bytes(b'y')
        two_days_ago = time.time() - 2 * 24 * 60 * 60
        os.utime(abandoned, (two_days_ago, two_days_ago))

        call_command('clean_enrichment_files', stdout=io.StringIO())

        self.assertFalse(folder.exists())
        self.assertFalse(abandoned.exists())
        # Uno reciente puede ser una subida en curso; la biblioteca no se toca.
        self.assertTrue(uploading.exists())
        self.assertEqual(len(list(corpus.glob('*.txt'))), 1)

    def test_discarding_what_was_loaded_ends_the_review(self):
        run_id = self._applied_with_suggestions()
        repository.discard_worktree(self.project)

        self.assertIsNone(self._review().json()['review'])
        self.assertEqual(EnrichmentRun.objects.get(pk=run_id).status, 'discarded')

    def test_a_stalled_dispatch_fails_the_run_instead_of_waiting_forever(self):
        from datetime import timedelta

        from django.utils import timezone

        run_id = self._start().json()['run']['id']
        EnrichmentRun.objects.filter(pk=run_id).update(
            phase='dispatching', phase_since=timezone.now() - timedelta(minutes=10), api_job_id='')

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'failed')
        self.assertIn('interrumpió', payload['error'])

    def test_a_dispatch_in_progress_is_reported_without_asking_the_api(self):
        from django.utils import timezone

        run_id = self._start().json()['run']['id']
        EnrichmentRun.objects.filter(pk=run_id).update(
            phase='dispatching', phase_since=timezone.now(), progress='Subiendo archivos…')
        self.api['get_job'].reset_mock()

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['status'], 'running')
        self.assertEqual(payload['phase'], 'dispatching')
        self.api['get_job'].assert_not_called()

    def test_declarations_the_save_adds_for_api_entities_count_as_the_apis(self):
        from audit.models import ProjectHistory

        self._applied_with_suggestions()
        # Al guardar, la OWL API declara el individuo que la API solo usaba.
        individual = 'http://example.org/pizza#margheritaAtSbarro'
        assertion = f'ClassAssertion(<http://example.org/pizza#Calzone> <{individual}>)'
        declaration = f'Declaration(NamedIndividual(<{individual}>))'
        self.gateway.diffFilesJson.return_value = self._diff(added=[
            self._row(self.CALZONE),
            {**self._row(assertion, 'ClassAssertion', individual), 'subject': individual},
            self._row(declaration, subject=individual, kind='Individual'),
        ])
        # La sugerencia de la API incluía la aserción.
        run = EnrichmentRun.objects.get()
        path = self.storage_root / str(self.project.id) / str(run.pk) / 'suggestions.json'
        suggestions = json.loads(path.read_text())
        suggestions.append({
            'change_type': 'ADDED', 'entity_type': 'ClassAssertion', 'entity_name': individual,
            'value': {'type': 'ClassAssertion', 'manchester': assertion}, 'canonical_axiom': assertion,
        })
        path.write_text(json.dumps(suggestions))

        saved = self._save()

        self.assertEqual(saved.json()['enrichment']['user_changes'], 0)
        entry = ProjectHistory.objects.filter(event_type='COMMIT').latest('recorded_at')
        origins = {c.canonical_axiom: c.value.get('origin') for c in entry.changes.all()}
        self.assertEqual(origins[declaration], 'enrichment')

    def test_rejecting_a_new_class_also_rejects_what_uses_it(self):
        """Si queda una aserción de un individuo, la clase sigue existiendo."""
        individual = 'http://example.org/pizza#calzone1'
        assertion = f'ClassAssertion(<http://example.org/pizza#Calzone> <{individual}>)'
        self.gateway.diffFilesJson.return_value = self._diff(added=[
            self._row(self.CALZONE),
            {**self._row(assertion, 'ClassAssertion', individual), 'subject': individual},
        ])
        run_id = self._finish_run()
        self.assertEqual(self._apply(run_id).status_code, 200)
        self._present({self.CALZONE: True, assertion: True})
        self.gateway.applyCanonicalAxiomsJson.return_value = json.dumps(
            {'applied': 2, 'unchanged': [], 'failed': []})
        items = {i['manchester']: i['id'] for i in self._review().json()['review']['items']}

        self.client.post(
            f'/api/enrichment/{self.project.id}/review/',
            data=json.dumps({'action': 'reject', 'ids': [items[self.CALZONE]]}),
            content_type='application/json')

        removed = self.gateway.applyCanonicalAxiomsJson.call_args_list[0].args
        self.assertEqual(removed, ([self.CALZONE, assertion], False))

    def test_a_removed_declaration_still_used_shows_as_kept(self):
        individual = 'http://example.org/pizza#calzone1'
        assertion = f'ClassAssertion(<http://example.org/pizza#Calzone> <{individual}>)'
        self.gateway.diffFilesJson.return_value = self._diff(added=[
            self._row(self.CALZONE),
            {**self._row(assertion, 'ClassAssertion', individual), 'subject': individual},
        ])
        run_id = self._finish_run()
        self._apply(run_id)
        # La declaración ya no está, pero la aserción que nombra a la clase sí.
        self._present({self.CALZONE: False, assertion: True})

        states = {i['manchester']: i['state'] for i in self._review().json()['review']['items']}

        self.assertEqual(states[self.CALZONE], 'accepted')

    def test_suggestions_with_blank_nodes_are_recognized_when_saving(self):
        """Cada carga inventa ids nuevos para los nodos en blanco."""
        from audit.models import ProjectHistory

        on_apply = 'AnnotationAssertion(<urn:p> <http://example.org/pizza#Calzone> _:genid111)'
        on_save = 'AnnotationAssertion(<urn:p> <http://example.org/pizza#Calzone> _:genid999)'
        self.gateway.diffFilesJson.return_value = self._diff(added=[
            self._row(on_apply, 'AnnotationAssertion')])
        run_id = self._finish_run()
        self._apply(run_id)
        self.gateway.diffFilesJson.return_value = self._diff(added=[
            self._row(on_save, 'AnnotationAssertion')])

        saved = self._save()

        self.assertEqual(saved.json()['enrichment']['accepted'], 1)
        self.assertEqual(saved.json()['enrichment']['user_changes'], 0)
        entry = ProjectHistory.objects.filter(event_type='COMMIT').latest('recorded_at')
        self.assertEqual(entry.changes.get().value['origin'], 'enrichment')

    def test_the_summary_says_quickly_whether_there_is_something_to_review(self):
        url = f'/api/enrichment/{self.project.id}/review/?summary=1'
        self.assertIsNone(self.client.get(url).json()['pending'])

        run_id = self._applied_with_suggestions()
        self.gateway.findCanonicalAxiomsJson.reset_mock()

        self.assertEqual(self.client.get(url).json()['pending']['id'], run_id)
        # No calcula el estado de las sugerencias, que es lo que tarda.
        self.gateway.findCanonicalAxiomsJson.assert_not_called()

    def test_the_ontology_upload_name_is_the_project_file_as_turtle(self):
        from . import services

        self.assertEqual(services.ontology_upload_name('go-basic.owl'), 'go-basic.ttl')
        self.assertEqual(services.ontology_upload_name('mi ontología.owl'), 'mi_ontolog_a.ttl')
        self.assertEqual(services.ontology_upload_name(''), 'ontology.ttl')

    def test_polling_keeps_the_time_estimate_of_the_api(self):
        run_id = self._start().json()['run']['id']
        timing = {
            'elapsed_s': 120,
            'stage': {'name': 'MENTIONS', 'units_total': 8, 'units_done': 3, 'units_cached': 0,
                      'units_failed': 0, 'units_pending': 5, 'units_cached_ahead': 0,
                      'elapsed_s': 60, 'remaining_s': 100, 'remaining_pct': 62.5, 'rate': 'medido'},
            'job': {'remaining_s': 540, 'remaining_pct': 81.8, 'basis': 'promedios medidos'},
        }
        self.api['get_job'].return_value = _job('running', progress='MENTIONS', timing=timing)

        payload = self.client.get(self._url(f'{run_id}/')).json()['run']

        self.assertEqual(payload['timing']['job']['remaining_s'], 540)
        self.api['get_job'].return_value = DONE_JOB
        done = self.client.get(self._url(f'{run_id}/')).json()['run']
        self.assertEqual(done['timing'], {})
