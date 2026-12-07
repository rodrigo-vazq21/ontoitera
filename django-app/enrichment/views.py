"""API HTTP del enriquecimiento.

Endpoints (todos requieren sesión y pertenecer al proyecto):

- `GET  /api/enrichment/<project_id>/runs/`: las últimas corridas del proyecto, sus
  sesiones del modo iterativo y si la API está configurada.
- `POST /api/enrichment/<project_id>/runs/`: empieza una corrida. Multipart con
  `mode` (`one_shot` por defecto, `train` o `suggest`), `documents` (ids de la
  biblioteca de documentos del proyecto; `files` suma archivos a la biblioteca y
  los usa) y, según el modo, `ontology` (nombre del `.owl`) y `session` (id de la
  sesión). Exige `RUN_ENRICHMENT`.
    - `one_shot`: `ontology` y corpus.
    - `train`: corpus, y `ontology` para crear una sesión nueva o `session` para
      acumular sobre una existente.
    - `suggest`: `session`; el corpus es opcional y solo vale para esa propuesta.
- `GET  /api/enrichment/<project_id>/runs/<run_id>/`: una corrida. Si sigue en
  curso le pregunta a la API cómo va, así que es lo que la pantalla consulta.
- `POST /api/enrichment/<project_id>/runs/<run_id>/apply/`: empieza a cargar el
  resultado como la ontología actual del editor, en segundo plano (202; la
  corrida queda en la fase `loading` hasta que termina). Exige lo mismo que
  editar: el permiso `MANAGE_ONTOLOGY` y tener el modo edición, que tiene que
  seguir siendo de quien carga al reemplazar la ontología.
- `POST /api/enrichment/<project_id>/runs/<run_id>/retry-conversion/`: vuelve a
  convertir el resultado de una corrida que falló al convertirlo. Exige
  `RUN_ENRICHMENT`.
- `GET  /api/enrichment/<project_id>/review/`: lo que sugirió la API y está
  cargado en el editor sin guardar, sugerencia por sugerencia y con su estado
  (aceptada o rechazada). `{"review": null}` si no hay nada cargado. Con
  `?summary=1` contesta en el acto solo `{"pending": corrida | null}`.
- `POST /api/enrichment/<project_id>/review/`: JSON `{"action": "reject" |
  "accept", "ids": [...] | "all"}`. Rechaza (o vuelve a aceptar) sugerencias.
  Contesta cuántos axiomas cambiaron (`changed`) y cuántas sugerencias no se
  pudieron aplicar (`failed`). Exige lo mismo que editar.
- `GET  /api/enrichment/<project_id>/documents/`: la biblioteca de documentos del
  proyecto, paginada y con búsqueda por nombre (`q`, `page`, `page_size`).
- `POST /api/enrichment/<project_id>/documents/`: suma documentos (`files`) a la
  biblioteca. Exige `RUN_ENRICHMENT`.
- `DELETE /api/enrichment/<project_id>/documents/<document_id>/`: borra uno.
  Exige `RUN_ENRICHMENT`.

Correr y cargar son permisos distintos a propósito: lanzar una corrida no toca la
ontología del proyecto (puede hacerlo quien configura los modelos), cargar el
resultado sí.
"""

import functools
import json

from django.http import Http404, JsonResponse
from django.views.decorators.http import require_http_methods

from editor.views import project_ontology_edit_required, project_view_required
from projects import utils as project_utils
from projects.models import Project

from . import client
from . import services
from .models import CorpusDocument, EnrichmentRun, EnrichmentSession


# Cuántas corridas se devuelven en el listado. La pantalla muestra la última;
# el resto es historial.
RUNS_LISTED = 10


def _payload(run):
    """Una corrida como la ve la pantalla."""
    return {
        'id': run.pk,
        'status': run.status,
        'mode': run.mode,
        'session_id': run.session_id,
        'ontology_file': run.ontology_file,
        'corpus_files': run.corpus_files,
        'model_name': run.model_name,
        'model_parameters': run.model_parameters,
        'progress': run.progress,
        'error': run.error,
        'started_by': run.started_by.get_username() if run.started_by_id else None,
        'created_at': run.created_at.isoformat(),
        'finished_at': run.finished_at.isoformat() if run.finished_at else None,
        'applied_at': run.applied_at.isoformat() if run.applied_at else None,
        'summary': run.summary,
        'changes': run.changes,
        # Qué se está haciendo de este lado: preparar el envío o bajar el
        # resultado mientras la corrida sigue en curso, o cargarlo en el editor.
        'phase': run.phase,
        # Por qué no salió el último intento de cargarlo en el editor.
        'load_error': run.load_error,
        # Lo que la API estima que le falta al job, mientras corre.
        'timing': run.timing,
        # Cómo quedó la revisión al guardar (o al rechazar todo).
        'review': run.review,
        'saved_commit': run.saved_commit.label if run.saved_commit_id else None,
        # Falló al convertir el resultado, que sigue en disco: se puede volver a
        # convertir sin otra corrida de la API.
        'can_retry_conversion': services.can_retry_conversion(run),
    }


def _session_payload(session):
    """Una sesión del modo iterativo como la ve la pantalla."""
    return {
        'id': session.pk,
        'status': session.status,
        'ontology_file': session.ontology_file,
        'corpus_files': session.corpus_files,
        'created_at': session.created_at.isoformat(),
        # La ontología cambió desde que se entrenó: ya no se puede sugerir sobre
        # ella. Solo importa mientras la sesión sirve.
        'stale': (
            session.status == EnrichmentSession.Status.READY
            and services.session_is_stale(session)
        ),
    }


def _refused(exc):
    return JsonResponse({'error': exc.message, 'code': exc.code}, status=exc.status)


def _pipeline_failure(exc):
    """La API no pudo atender: 503 si falta configurarla, 502 si falló."""
    not_configured = isinstance(exc, client.PipelineNotConfigured)
    return JsonResponse(
        {
            'error': exc.message,
            'code': 'not_configured' if not_configured else 'pipeline_error',
        },
        status=503 if not_configured else 502,
    )


def _get_run(request, run_id):
    try:
        return EnrichmentRun.objects.select_related('started_by', 'saved_commit').get(
            pk=run_id, project=request._project)
    except EnrichmentRun.DoesNotExist as exc:
        raise Http404('Corrida no encontrada') from exc


def run_enrichment_required(view_func):
    """Exige ser miembro del proyecto con el permiso `RUN_ENRICHMENT`."""

    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({'error': 'No autenticado'}, status=401)

        try:
            project = Project.objects.get(pk=kwargs.get('project_id'))
        except Project.DoesNotExist:
            return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

        member = project_utils.get_project_member(project, request.user)
        if member is None or not member.has_permission('RUN_ENRICHMENT'):
            return JsonResponse(
                {'error': 'No tenés permiso para ejecutar enriquecimientos en este proyecto'},
                status=403,
            )

        request._project = project
        return view_func(
            request,
            *args,
            **{key: value for key, value in kwargs.items() if key != 'project_id'},
        )

    return wrapper


@project_view_required
def _list_runs(request):
    runs = EnrichmentRun.objects.filter(project=request._project).select_related(
        'started_by', 'saved_commit')[:RUNS_LISTED]
    sessions = EnrichmentSession.objects.filter(project=request._project)[:RUNS_LISTED]
    return JsonResponse({
        'configured': client.is_configured(),
        'runs': [_payload(run) for run in runs],
        'sessions': [_session_payload(session) for session in sessions],
    })


@run_enrichment_required
def _start_run(request):
    mode = (request.POST.get('mode') or EnrichmentRun.Mode.ONE_SHOT).strip()
    ontology = (request.POST.get('ontology') or '').strip()
    model_info = {
        'model_name': (request.POST.get('model_name') or '').strip(),
        'model_parameters': (request.POST.get('model_parameters') or '').strip(),
    }
    project = request._project

    try:
        # Los documentos se eligen de la biblioteca del proyecto (`documents`,
        # ids). Los que vengan como archivos (`files`) se suman a la biblioteca
        # primero, así quedan para la próxima corrida.
        try:
            document_ids = [int(raw) for raw in request.POST.getlist('documents')]
        except ValueError:
            return JsonResponse(
                {'error': 'Documento inválido.', 'code': 'unknown_document'}, status=400)
        uploads = request.FILES.getlist('files')
        if uploads:
            stored = services.store_corpus_documents(project, request.user, uploads)
            document_ids += [document.pk for document in stored if document.pk not in document_ids]
        documents = services.corpus_from_library(project, document_ids)

        if mode == EnrichmentRun.Mode.ONE_SHOT:
            if not ontology:
                return _missing_field('ontology')
            run = services.start_run(project, request.user, ontology, documents, **model_info)
        elif mode == EnrichmentRun.Mode.TRAIN:
            session = _get_session(project, request.POST.get('session'))
            if session is None and not ontology:
                return _missing_field('ontology')
            run = services.start_train(
                project, request.user, documents, ontology_file=ontology, session=session,
                **model_info)
        elif mode == EnrichmentRun.Mode.SUGGEST:
            session = _get_session(project, request.POST.get('session'))
            if session is None:
                return _missing_field('session')
            run = services.start_suggest(project, request.user, session, documents, **model_info)
        else:
            return JsonResponse(
                {'error': f'Modo desconocido: "{mode}".', 'code': 'unknown_mode'}, status=400)
    except services.EnrichmentRefused as exc:
        return _refused(exc)
    except client.PipelineError as exc:
        return _pipeline_failure(exc)

    return JsonResponse({'run': _payload(run)}, status=202)


def _document_payload(document):
    """Un documento de la biblioteca como lo ve la pantalla."""
    return {
        'id': document.pk,
        'name': document.name,
        'size': document.size,
        'uploaded_by': document.uploaded_by.get_username() if document.uploaded_by_id else None,
        'uploaded_at': document.uploaded_at.isoformat(),
    }


# Cuántos documentos por página, si la pantalla no pide otra cosa, y el tope.
DOCUMENTS_PAGE_SIZE = 10
MAX_DOCUMENTS_PAGE_SIZE = 100


@project_view_required
def _list_documents(request):
    try:
        page = max(int(request.GET.get('page') or 1), 1)
        page_size = min(
            max(int(request.GET.get('page_size') or DOCUMENTS_PAGE_SIZE), 1),
            MAX_DOCUMENTS_PAGE_SIZE,
        )
    except ValueError:
        return JsonResponse({'error': 'Página inválida.', 'code': 'bad_page'}, status=400)
    documents, total = services.list_corpus_documents(
        request._project, request.GET.get('q', ''), page, page_size)
    return JsonResponse({
        'documents': [_document_payload(document) for document in documents],
        'total': total,
        'page': page,
        'page_size': page_size,
    })


@run_enrichment_required
def _upload_documents(request):
    # Los archivos tal como los dejó Django (en disco pasados los 2,5 MB): la
    # biblioteca los copia de a pedazos, sin leerlos enteros.
    uploads = request.FILES.getlist('files')
    if not uploads:
        return JsonResponse(
            {'error': 'No se envió ningún documento (campo "files").', 'code': 'no_corpus'},
            status=400,
        )
    try:
        stored = services.store_corpus_documents(request._project, request.user, uploads)
    except services.EnrichmentRefused as exc:
        return _refused(exc)
    return JsonResponse({'documents': [_document_payload(document) for document in stored]}, status=201)


@require_http_methods(['GET', 'POST'])
def documents(request, project_id):
    """GET: la biblioteca de documentos del proyecto, paginada y con búsqueda
    por nombre (`q`, `page`, `page_size`). POST: suma documentos (`files`)."""
    handler = _list_documents if request.method == 'GET' else _upload_documents
    return handler(request, project_id=project_id)


@require_http_methods(['DELETE'])
@run_enrichment_required
def document_detail(request, document_id):
    """Borra un documento de la biblioteca."""
    try:
        services.delete_corpus_document(request._project, document_id)
    except services.EnrichmentRefused as exc:
        return _refused(exc)
    return JsonResponse({'ok': True})


def _missing_field(name):
    return JsonResponse(
        {'error': f'Falta el campo "{name}".', 'code': f'no_{name}'}, status=400)


def _get_session(project, raw_id):
    """La sesión que pidió la persona, o None si no pidió ninguna."""
    if not raw_id:
        return None
    try:
        return EnrichmentSession.objects.get(pk=int(raw_id), project=project)
    except (ValueError, EnrichmentSession.DoesNotExist) as exc:
        raise services.EnrichmentRefused(
            'Esa sesión no existe.', 'unknown_session', 404) from exc


@require_http_methods(['GET', 'POST'])
def runs(request, project_id):
    """GET: el listado. POST: empieza una corrida."""
    handler = _list_runs if request.method == 'GET' else _start_run
    return handler(request, project_id=project_id)


@require_http_methods(['GET'])
@project_view_required
def run_detail(request, run_id):
    """Una corrida, actualizada con lo que diga la API si sigue en curso."""
    run = _get_run(request, run_id)

    poll_error = None
    try:
        run = services.refresh_run(run)
    except client.PipelineError as exc:
        # Que la API no conteste un momento no tumba la corrida: se informa y la
        # pantalla vuelve a preguntar.
        poll_error = exc.message

    payload = _payload(run)
    if poll_error:
        payload['poll_error'] = poll_error
    return JsonResponse({'run': payload})


@require_http_methods(['POST'])
@project_ontology_edit_required
def apply_run(request, run_id):
    """Empieza a cargar el resultado de una corrida en el editor.

    Contesta 202 con la corrida en la fase de carga: lo que tarda sigue en
    segundo plano, y la pantalla la consulta hasta que termina. Sin segundo
    plano (la suite) contesta 200 con la corrida ya cargada.
    """
    run = _get_run(request, run_id)

    try:
        run = services.start_apply(request._project, request.user, run)
    except services.EnrichmentRefused as exc:
        return _refused(exc)

    loading = run.phase == EnrichmentRun.Phase.LOADING
    return JsonResponse({'ok': True, 'run': _payload(run)}, status=202 if loading else 200)


@require_http_methods(['POST'])
@run_enrichment_required
def retry_conversion(request, run_id):
    """Vuelve a convertir el resultado de una corrida que falló al convertirlo."""
    run = _get_run(request, run_id)

    try:
        run = services.retry_conversion(run)
    except services.EnrichmentRefused as exc:
        return _refused(exc)

    return JsonResponse({'ok': True, 'run': _payload(run)})


def _review_payload(data):
    if data is None:
        return {'review': None}
    return {
        'review': {
            'run': _payload(data['run']),
            'available': data['available'],
            'items': data['items'],
            'entities': data['entities'],
            'counts': data['counts'],
        }
    }


@project_view_required
def _get_review(request):
    # `?summary=1`: solo si hay una corrida cargada sin guardar, sin calcular el
    # estado de cada sugerencia (que sobre una ontología grande tarda). Es lo
    # que usa el editor para avisar que la revisión está en camino.
    if request.GET.get('summary'):
        try:
            run = services.pending_review_run(request._project)
        except services.EnrichmentRefused as exc:
            return _refused(exc)
        return JsonResponse({'pending': _payload(run) if run else None})
    try:
        return JsonResponse(_review_payload(services.review(request._project)))
    except services.EnrichmentRefused as exc:
        return _refused(exc)


@project_ontology_edit_required
def _post_review(request):
    try:
        body = json.loads(request.body or b'{}')
    except ValueError:
        return JsonResponse({'error': 'JSON inválido', 'code': 'bad_json'}, status=400)

    try:
        changed, failed = services.review_action(
            request._project, request.user, body.get('action'), body.get('ids') or [])
        data = services.review(request._project)
    except services.EnrichmentRefused as exc:
        return _refused(exc)

    # `failed`: las sugerencias que quedaron como estaban porque el gateway no
    # pudo leer su axioma. La pantalla lo avisa; antes el clic no hacía nada.
    return JsonResponse({'changed': changed, 'failed': failed, **_review_payload(data)})


@require_http_methods(['GET', 'POST'])
def review(request, project_id):
    """GET: las sugerencias cargadas sin guardar. POST: rechazar o aceptar."""
    handler = _get_review if request.method == 'GET' else _post_review
    return handler(request, project_id=project_id)
