"""Lectura del historial de auditoría de un proyecto."""

import csv
import json

from django.db.models import Case, Count, F, Q, When
from django.http import HttpResponse, JsonResponse
from django.utils.dateparse import parse_date
from django.views.decorators.http import require_GET, require_http_methods

from projects import utils as project_service
from projects.models import Project
from projects.views import api_login_required
from versioning.models import ProjectVersion

from .models import ProjectCommitChange, ProjectHistory
from .serializers import (
    CHANGES_PREVIEW,
    commit_change_payload,
    display_name,
    entity_change_payload,
    entity_history_entry_payload,
    history_payload,
)


MAX_LIMIT = 100
DEFAULT_LIMIT = 25


def _get_project(project_id):
    """El proyecto con ese id.

    Args:
        project_id: PK del proyecto.

    Returns:
        El proyecto, o None si no existe. Quien llama responde 404.
    """
    try:
        return Project.objects.get(pk=project_id)
    except Project.DoesNotExist:
        return None


def _membership_error(request, project):
    """Exige que quien pide sea miembro del proyecto.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto consultado.

    Returns:
        None si es miembro, o un JsonResponse 403.
    """
    if project_service.get_project_member(project, request.user) is None:
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    return None


def _int_param(request, name, default, maximum=None):
    """Lee un entero de la query string, tolerando basura.

    Args:
        request: pedido HTTP.
        name: nombre del parámetro.
        default: valor si falta o no es un entero.
        maximum: tope opcional.

    Returns:
        El entero, nunca negativo y nunca mayor a `maximum`.
    """
    try:
        value = int(request.GET.get(name, default))
    except (TypeError, ValueError):
        return default
    value = max(0, value)
    return min(value, maximum) if maximum else value


def _date_param(request, name):
    """Lee un día (`AAAA-MM-DD`) de la query string, tolerando basura.

    Pasarle al ORM un texto que no es fecha no falla al filtrar sino al
    evaluar la consulta, y termina en un 500.

    Args:
        request: pedido HTTP.
        name: nombre del parámetro.

    Returns:
        La fecha, o None si falta o no es un día válido.
    """
    try:
        return parse_date(request.GET.get(name) or '')
    except ValueError:
        # Bien escrita pero imposible, como 2026-13-45.
        return None


# ---------------------------------------------------------------------------
# Versiones
# ---------------------------------------------------------------------------
#
# El historial es una lista por fecha, y el corte entre versiones no se veía: la
# pantalla agrupa por versión, y para eso cada entrada dice a cuál pertenece.
# Un guardado lo sabe por su commit, y un evento del ciclo de versiones por la
# versión a la que apunta —el cierre aprobado es de la que cierra, aunque la
# siguiente ya haya empezado—. El resto, por la fecha: cada versión va desde que
# empieza hasta que empieza la siguiente.


def _project_versions(project):
    """Las versiones del proyecto, de la primera a la última.

    Args:
        project: proyecto consultado.

    Returns:
        Lista de ProjectVersion, por número.
    """
    return list(ProjectVersion.objects.filter(project_id=project.pk).order_by('number'))


def _version_of(entry, versions):
    """La versión a la que pertenece una entrada del historial.

    Args:
        entry: ProjectHistory, con `project_commit` precargado.
        versions: las del proyecto, por número (ver `_project_versions`).

    Returns:
        La ProjectVersion, o None si el proyecto no tiene ninguna.
    """
    by_id = {version.id: version for version in versions}
    if entry.project_commit_id:
        return by_id.get(entry.project_commit.project_version_id)
    if entry.target_type == 'ProjectVersion' and str(entry.target_id).isdigit():
        target = by_id.get(int(entry.target_id))
        if target is not None:
            return target

    chosen = versions[0] if versions else None
    for version in versions:
        if version.start_date > entry.recorded_at:
            break
        chosen = version
    return chosen


def _version_filter(versions, number):
    """Las entradas de una versión, con el mismo criterio que `_version_of`.

    Args:
        versions: las del proyecto, por número.
        number: el número de la versión pedida.

    Returns:
        Un Q, o None si no existe esa versión.
    """
    index = next((i for i, version in enumerate(versions) if version.number == number), None)
    if index is None:
        return None
    version = versions[index]
    following = versions[index + 1] if index + 1 < len(versions) else None

    # Por fecha, para lo que no tiene ni commit ni versión propia. La primera
    # versión se queda también con lo que fuera anterior a ella.
    period = Q()
    if index > 0:
        period &= Q(recorded_at__gte=version.start_date)
    if following is not None:
        period &= Q(recorded_at__lt=following.start_date)

    return (
        Q(project_commit__project_version_id=version.id)
        | Q(project_commit__isnull=True, target_type='ProjectVersion', target_id=str(version.id))
        | (Q(project_commit__isnull=True) & ~Q(target_type='ProjectVersion') & period)
    )


def _version_payload(version):
    """Cómo se nombra la versión de una entrada.

    Returns:
        dict con id, number y label, o None.
    """
    if version is None:
        return None
    return {'id': version.id, 'number': version.number, 'label': version.label}


def _versions_summary(project, versions):
    """Las versiones del proyecto, para separar el historial y filtrarlo.

    Args:
        project: proyecto consultado.
        versions: las del proyecto, por número.

    Returns:
        Lista de dicts de la más nueva a la más vieja, con su estado, sus
        fechas, quién la cerró y cuántos guardados tiene.
    """
    commits = dict(
        ProjectVersion.objects.filter(project_id=project.pk)
        .annotate(total=Count('commits'))
        .values_list('id', 'total')
    )
    summary = []
    for version in reversed(versions):
        if version.is_finished:
            status = 'closed'
        elif version.is_pending_approval:
            status = 'pending'
        else:
            status = 'open'
        summary.append({
            'id': version.id,
            'number': version.number,
            'label': version.label,
            'description': version.version_description,
            'status': status,
            'is_current': not version.is_finished,
            'start_date': version.start_date.isoformat(),
            'finish_date': version.finish_date.isoformat() if version.finish_date else None,
            'requested_by': (
                display_name(version.finish_request_user)
                if version.finish_request_user_id else None
            ),
            'approved_by': (
                display_name(version.finish_approver) if version.finish_approver_id else None
            ),
            'commits': commits.get(version.id, 0),
        })
    return summary


def _filtered_history(request, project, versions=None):
    """Historial del proyecto con los filtros de la query string aplicados.

    Args:
        request: pedido con event_type (repetible), user_id, from, to, q y
            version (el número).
        project: proyecto consultado.
        versions: las del proyecto, si quien llama ya las tiene.

    Returns:
        QuerySet de ProjectHistory, del más reciente al más antiguo.
    """
    history = (
        ProjectHistory.objects
        .filter(project_id=project.pk)
        .select_related('user', 'user__interface_preferences', 'project_commit', 'project_commit__ontology')
        .prefetch_related('changes')
        .order_by('-recorded_at', '-id')
    )

    event_types = request.GET.getlist('event_type')
    if event_types:
        history = history.filter(event_type__in=event_types)

    user_id = request.GET.get('user_id', '').strip()
    if user_id.isdigit():
        history = history.filter(user_id=int(user_id))

    # La pantalla manda días y los dos extremos se incluyen enteros: comparar
    # contra la fecha y hora dejaba a "hasta el 31" en el 31 a las 00:00, sin
    # nada de ese día. `__date` toma el día en la hora local (TIME_ZONE).
    since = _date_param(request, 'from')
    if since is not None:
        history = history.filter(recorded_at__date__gte=since)
    until = _date_param(request, 'to')
    if until is not None:
        history = history.filter(recorded_at__date__lte=until)

    search = (request.GET.get('q') or '').strip()
    if search:
        history = history.filter(message__icontains=search)

    number = request.GET.get('version')
    if number is not None and number.strip().isdigit():
        if versions is None:
            versions = _project_versions(project)
        version_q = _version_filter(versions, int(number))
        history = history.filter(version_q) if version_q is not None else history.none()

    return history


@require_GET
@api_login_required
def project_history(request, project_id):
    """GET: historial del proyecto, filtrable y paginado.

    Args:
        request: query con event_type (repetible), user_id, from, to, q,
            limit y offset.
        project_id: proyecto a consultar.

    Returns:
        200 con count, limit, offset y results; 403 no miembro;
        404 proyecto inexistente.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    versions = _project_versions(project)
    history = _filtered_history(request, project, versions)
    limit = _int_param(request, 'limit', DEFAULT_LIMIT, MAX_LIMIT) or DEFAULT_LIMIT
    offset = _int_param(request, 'offset', 0)

    return JsonResponse({
        'count': history.count(),
        'limit': limit,
        'offset': offset,
        'results': [
            {
                **history_payload(entry, preview=CHANGES_PREVIEW),
                'version': _version_payload(_version_of(entry, versions)),
            }
            for entry in history[offset:offset + limit]
        ],
    })


@require_GET
@api_login_required
def history_entry(request, project_id, entry_id):
    """GET: una entrada del historial con todos sus cambios.

    Args:
        request: sin parámetros.
        project_id: proyecto al que pertenece.
        entry_id: entrada a consultar.

    Returns:
        200 con la entrada completa; 403 no miembro; 404 si no existe.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    entry = (
        ProjectHistory.objects
        .filter(project_id=project.pk, pk=entry_id)
        .select_related(
            'user', 'user__interface_preferences', 'project_commit',
            'project_commit__ontology',
        )
        .prefetch_related('changes')
        .first()
    )
    if entry is None:
        return JsonResponse({'error': 'Entrada no encontrada'}, status=404)

    payload = history_payload(entry)
    payload['previous_commit'] = _neighbour_commit(entry, later=False)
    payload['next_commit'] = _neighbour_commit(entry, later=True)
    # Cuántos guardados vinieron después en la misma ontología: es lo que se
    # deshace al restaurar este estado, y hay que decirlo antes de confirmar.
    payload['later_commits_count'] = (
        ProjectHistory.objects.filter(
            project_id=entry.project_id,
            recorded_at__gt=entry.recorded_at,
            **_same_ontology(entry.project_commit),
        ).count()
        if entry.project_commit_id else 0
    )
    return JsonResponse(payload)


def _same_ontology(commit):
    """El filtro de las entradas cuyo guardado es de la misma ontología que `commit`.

    Por la ontología y no por el nombre del archivo: el nombre cambia al
    renombrarla, y otra puede usar el de una eliminada. Un guardado que no
    sabe de qué ontología es se junta por nombre, como antes.

    Args:
        commit: ProjectCommit de referencia.

    Returns:
        Los argumentos para `ProjectHistory.objects.filter`.
    """
    if commit.ontology_id is not None:
        return {'project_commit__ontology_id': commit.ontology_id}
    return {'project_commit__ontology_file': commit.ontology_file}


def _neighbour_commit(entry, *, later):
    """El guardado anterior o el siguiente de la misma ontología, para ir a verlo.

    De la misma ontología y no del proyecto: un proyecto con varias intercala
    guardados de cada una, y "la versión anterior" de pizza.owl no es el último
    guardado de go-basic.

    Args:
        entry: la entrada del historial que se está mirando.
        later: True para el siguiente, False para el anterior.

    Returns:
        `{"entry_id", "label"}`, o None si no es un guardado o no hay otro en
        esa dirección.
    """
    if not entry.project_commit_id:
        return None
    if later:
        when = {'recorded_at__gt': entry.recorded_at}
        order = ('recorded_at', 'id')
    else:
        when = {'recorded_at__lt': entry.recorded_at}
        order = ('-recorded_at', '-id')
    neighbour = (
        ProjectHistory.objects
        .filter(
            project_id=entry.project_id,
            **_same_ontology(entry.project_commit),
            **when,
        )
        .select_related('project_commit')
        .order_by(*order)
        .first()
    )
    if neighbour is None:
        return None
    return {'entry_id': neighbour.id, 'label': neighbour.project_commit.label}


@require_GET
@api_login_required
def change_children(request, project_id, entry_id, change_id):
    """GET: los cambios que forman una operación, paginados.

    Una operación —un cambio de espacio de nombres, una fusión— se muestra en
    el evento como una sola fila. Lo que hizo en detalle, entidad por entidad o
    axioma por axioma, se pide acá: pueden ser cientos.

    Args:
        request: query con limit, offset y q, que busca en el nombre y en el
            valor del cambio.
        project_id: proyecto al que pertenece.
        entry_id: entrada del historial.
        change_id: la fila de la operación.

    Returns:
        200 con la operación, count, limit, offset y results; 403 no miembro;
        404 si la operación no existe en esa entrada.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    group = (
        ProjectCommitChange.objects
        .filter(pk=change_id, project_history_id=entry_id,
                project_history__project_id=project.pk)
        .first()
    )
    if group is None:
        return JsonResponse({'error': 'Cambio no encontrado'}, status=404)

    children = group.children.order_by('id')
    total = children.count()
    search = (request.GET.get('q') or '').strip()
    if search:
        # El valor es JSON: buscar en su texto alcanza para las IRIs de un
        # renombre y para el Manchester de un axioma.
        children = children.filter(
            Q(entity_name__icontains=search) | Q(value__icontains=search))
    limit = _int_param(request, 'limit', DEFAULT_LIMIT, MAX_LIMIT) or DEFAULT_LIMIT
    offset = _int_param(request, 'offset', 0)

    return JsonResponse({
        'change': commit_change_payload(group, total),
        'count': children.count(),
        'limit': limit,
        'offset': offset,
        'results': [commit_change_payload(child) for child in children[offset:offset + limit]],
    })


@require_http_methods(['PATCH'])
@api_login_required
def update_justification(request, project_id, entry_id):
    """PATCH: edita la justificación de una entrada del historial.

    La justificación es del evento completo, no de cada cambio: un commit se
    justifica entero.

    Args:
        request: body JSON con `justification`.
        project_id: proyecto al que pertenece.
        entry_id: entrada a justificar.

    Returns:
        200 con la entrada actualizada;
        400 body inválido;
        403 no miembro o sin el permiso JUSTIFY_CHANGES;
        404 si no existe.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    member = project_service.get_project_member(project, request.user)
    if member is None:
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    if not member.has_permission('JUSTIFY_CHANGES'):
        return JsonResponse(
            {'error': 'Tu rol en el proyecto no permite justificar cambios'}, status=403
        )

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    if not isinstance(body.get('justification'), str):
        return JsonResponse({'error': "Falta 'justification' en el body"}, status=400)

    entry = (
        ProjectHistory.objects
        .filter(project_id=project.pk, pk=entry_id)
        .select_related('user', 'user__interface_preferences', 'project_commit', 'project_commit__ontology')
        .prefetch_related('changes')
        .first()
    )
    if entry is None:
        return JsonResponse({'error': 'Entrada no encontrada'}, status=404)

    entry.justification = body['justification'].strip()
    entry.save(update_fields=['justification'])

    return JsonResponse(history_payload(entry))


@require_GET
@api_login_required
def history_filters(request, project_id):
    """GET: valores presentes en el historial, para poblar los filtros.

    Solo devuelve los que existen en este proyecto, así la pantalla no ofrece
    opciones que no darían resultados.

    Args:
        request: sin parámetros.
        project_id: proyecto a consultar.

    Returns:
        200 con event_types y users, cada uno con su conteo, y versions (ver
        `_versions_summary`); 403 no miembro; 404 proyecto inexistente.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    history = ProjectHistory.objects.filter(project_id=project.pk)
    labels = dict(ProjectHistory.EventType.choices)

    event_types = [
        {'value': row['event_type'], 'label': labels.get(row['event_type'], row['event_type']),
         'count': row['total']}
        for row in history.values('event_type').annotate(total=Count('id')).order_by('event_type')
    ]
    users = [
        {
            'id': row['user_id'],
            'username': row['user__username'],
            'display': (
                f"{row['user__first_name']} {row['user__last_name']}".strip()
                or row['user__username']
            ),
            'count': row['total'],
        }
        for row in history.exclude(user__isnull=True)
        .values('user_id', 'user__username', 'user__first_name', 'user__last_name')
        .annotate(total=Count('id'))
        .order_by('user__first_name', 'user__username')
    ]

    total = history.count()
    commits = history.exclude(project_commit__isnull=True).count()

    return JsonResponse({
        'event_types': event_types,
        'users': users,
        'versions': _versions_summary(project, _project_versions(project)),
        'summary': {
            'total': total,
            'commits': commits,
            'project_events': total - commits,
            # Ediciones individuales de axiomas, que es lo que un commit agrupa.
            # Sin las filas de las operaciones, que solo juntan a otras.
            'changes': ProjectCommitChange.objects.filter(
                project_history__project_id=project.pk
            ).exclude(value__type__in=ProjectCommitChange.GROUP_VALUE_TYPES).count(),
        },
    })


# Lo que una planilla lee como el comienzo de una fórmula. Un mensaje que
# empiece así —el nombre de una entidad, una justificación— se ejecutaría al
# abrir el CSV en Excel o LibreOffice.
_FORMULA_STARTS = ('=', '+', '-', '@', '\t', '\r')


def _enrichment_documents(enrichment):
    """Los nombres de los documentos de un enriquecimiento, sin repetir."""
    names = list(enrichment.get('session_corpus_files') or []) + list(enrichment.get('corpus_files') or [])
    return list(dict.fromkeys(names))


def _csv_cell(value):
    """Un valor listo para una celda de CSV, sin que se lea como fórmula.

    Args:
        value: lo que va en la celda.

    Returns:
        El mismo valor; si es un texto que empieza como una fórmula, con un
        apóstrofo adelante, que las planillas muestran como texto.
    """
    if isinstance(value, str) and value.startswith(_FORMULA_STARTS):
        return "'" + value
    return value


@require_GET
@api_login_required
def export_history(request, project_id):
    """GET: el historial filtrado, en CSV.

    Exporta lo filtrado y no la página visible: una exportación de 25 filas no
    le serviría a nadie.

    Args:
        request: mismos filtros que `project_history`; limit y offset se ignoran.
        project_id: proyecto a exportar.

    Returns:
        200 con un CSV adjunto; 403 no miembro; 404 proyecto inexistente.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    response = HttpResponse(content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = (
        f'attachment; filename="auditoria-proyecto-{project.pk}.csv"'
    )
    # BOM para que Excel abra los acentos bien.
    response.write('﻿')

    versions = _project_versions(project)
    writer = csv.writer(response)
    writer.writerow(
        ['Fecha y hora', 'Version', 'Usuario', 'Accion', 'Origen', 'Entidad', 'Descripcion',
         'Guardado', 'Referencia', 'Cambios', 'Enriquecimiento', 'Cambios sugeridos por la API',
         'Documentos del enriquecimiento', 'Modelo del enriquecimiento',
         'Parametros del enriquecimiento']
    )
    for entry in _filtered_history(request, project, versions):
        enrichment = (entry.metadata or {}).get('enrichment') or {}
        top_level = [change for change in entry.changes.all() if change.parent_id is None]
        version = _version_of(entry, versions)
        writer.writerow([_csv_cell(cell) for cell in [
            entry.recorded_at.isoformat(),
            version.label if version else '',
            display_name(entry.user if entry.user_id else None),
            entry.get_event_type_display(),
            'Ontologia' if entry.project_commit_id else 'Proyecto',
            entry.target_type,
            entry.message,
            entry.project_commit.label if entry.project_commit_id else '',
            entry.project_commit.commit_hash if entry.project_commit_id else '',
            # Los mismos que se ven en el evento: una operación cuenta una vez.
            len(top_level),
            f"#{enrichment['run_id']}" if enrichment.get('run_id') else '',
            sum(
                1 for change in top_level
                if (change.value or {}).get('origin') == 'enrichment'
            ) if enrichment else '',
            # Los documentos con los que se enriqueció; en una sugerencia sobre
            # una sesión, también los que la sesión ya tenía.
            ' | '.join(_enrichment_documents(enrichment)),
            # Opcionales: vacíos si no se registraron al iniciar la corrida.
            enrichment.get('model_name') or '',
            enrichment.get('model_parameters') or '',
        ]])

    return response


# ---------------------------------------------------------------------------
# Historial de una entidad
# ---------------------------------------------------------------------------
#
ENTITY_HISTORY_COMMITS = 10
ENTITY_HISTORY_CHANGES = 20

# Las operaciones cuyos cambios se muestran plegados en su fila, en el
# historial de una entidad igual que en la auditoría.
FOLDED_OPERATIONS = ('Merge', 'AnnotationEdit', 'AxiomAnnotationEdit')


def _entity_changes(project, iri):
    """Los cambios de auditoría en los que participa esa entidad.

    Se busca por `canonical_axiom` y no por `entity_name`, aunque haya un índice
    para lo segundo. `entity_name` no es una clave estable: `axiomSubject` del
    gateway solo devuelve la IRI para declaraciones y anotaciones, y para todo
    lo demás el nombre sale del texto Manchester, que va con nombres visibles.
    Así que esa columna mezcla IRIs con nombres cortos y buscar ahí perdería
    filas sin avisar. La forma canónica sí lleva siempre la IRI entera.

    Args:
        project: proyecto en el que buscar.
        iri: IRI entera de la entidad.

    Returns:
        QuerySet de ProjectCommitChange, del más nuevo al más viejo.
    """
    # Un renombre no tiene forma canonica -no describe un axioma sino una
    # substitucion-, asi que buscarlo ahi lo perderia. Y es justo el cambio que
    # mas le interesa a alguien que mira la historia de una entidad. Se lo busca
    # por sus dos extremos: figura en la historia del nombre que tenia y en la
    # del que paso a tener.
    matched = ProjectCommitChange.objects.filter(
        Q(canonical_axiom__contains=f'<{iri}>')
        | Q(value__old_iri=iri)
        | Q(value__new_iri=iri),
        project_history__project=project,
    )
    # Lo que fue parte de una fusión o de la edición de una anotación se
    # muestra como en la auditoría: una sola fila, la de la operación. Sin
    # esto, cambiar una etiqueta se veía acá como una baja y un alta y en la
    # auditoría como un "Modificado". Los renombres de un cambio de espacio de
    # nombres quedan sueltos: para esta entidad, eso es lo que le pasó.
    shown = matched.annotate(
        shown_id=Case(
            When(parent__value__type__in=FOLDED_OPERATIONS, then=F('parent_id')),
            default=F('id'),
        ),
    ).values('shown_id')
    return (
        ProjectCommitChange.objects
        .filter(id__in=shown)
        .select_related('project_history', 'project_history__project_commit',
                        'project_history__user', 'parent')
        .order_by('-project_history__recorded_at', '-id')
    )


def _entity_entries(project, iri):
    """Los guardados que tocaron esa entidad, del más nuevo al más viejo.

    Args:
        project: proyecto en el que buscar.
        iri: IRI entera de la entidad.

    Returns:
        QuerySet de ProjectHistory, sin repetidos.
    """
    # Mismo criterio que `_entity_changes`: un guardado que solo renombro la
    # entidad no tiene ninguna fila con forma canonica, y buscar solo por ahi lo
    # dejaria afuera del historial de la clase que renombro.
    return (
        ProjectHistory.objects
        .filter(
            Q(changes__canonical_axiom__contains=f'<{iri}>')
            | Q(changes__value__old_iri=iri)
            | Q(changes__value__new_iri=iri),
            project=project,
        )
        .distinct()
        .select_related('project_commit', 'user')
        .order_by('-recorded_at', '-id')
    )


def _changes_of_one_entry(request, project, iri):
    """
    Los cambios de un guardado concreto, paginados.

    Args:
        request: query con `history_id` (obligatorio), `limit` y `offset`.
        project: proyecto en el que buscar.
        iri: IRI entera de la entidad.

    Returns:
        200 con count, limit, offset y results; 400 sin `history_id`;
        403 no miembro; 
        404 proyecto inexistente.
    """
    entry_id = _int_param(request, 'history_id', 0)
    changes = _entity_changes(project, iri).filter(project_history_id=entry_id)

    limit = _int_param(request, 'limit', ENTITY_HISTORY_CHANGES, MAX_LIMIT) or ENTITY_HISTORY_CHANGES
    offset = _int_param(request, 'offset', 0)

    return JsonResponse({
        'iri': iri,
        'history_id': entry_id,
        'count': changes.count(),
        'limit': limit,
        'offset': offset,
        'results': [entity_change_payload(c) for c in changes[offset:offset + limit]],
    })


@require_GET
@api_login_required
def entity_history(request, project_id):
    """GET: qué le fue pasando a una entidad, agrupado por guardado.

    Se pagina en los dos niveles (cambios de un commit y commits).

    Args:
        request: query con `iri` (obligatorio), `limit` y `offset` sobre los
            guardados; con `history_id` devuelve los cambios de ese guardado,
            y ahí `limit`/`offset` corren sobre los cambios.
        project_id: proyecto a consultar.

    Returns:
        200 con count, limit, offset y results; 400 sin `iri`; 403 no miembro;
        404 proyecto inexistente.
    """
    project = _get_project(project_id)
    if project is None:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _membership_error(request, project)
    if permission_error:
        return permission_error

    iri = (request.GET.get('iri') or '').strip()
    if not iri:
        return JsonResponse({'error': 'Falta el parámetro "iri"'}, status=400)

    if request.GET.get('history_id'):
        return _changes_of_one_entry(request, project, iri)

    entries = _entity_entries(project, iri)
    limit = _int_param(request, 'limit', ENTITY_HISTORY_COMMITS, MAX_LIMIT) or ENTITY_HISTORY_COMMITS
    offset = _int_param(request, 'offset', 0)
    page = list(entries[offset:offset + limit])

    # Los cambios de toda la página en una sola consulta, y se agrupan acá: una
    # por guardado serían diez viajes a la base para dibujar una pantalla.
    by_entry = {}
    if page:
        for change in _entity_changes(project, iri).filter(project_history__in=page):
            by_entry.setdefault(change.project_history_id, []).append(change)

    return JsonResponse({
        'iri': iri,
        'count': entries.count(),
        'limit': limit,
        'offset': offset,
        'results': [
            entity_history_entry_payload(
                entry,
                by_entry.get(entry.id, [])[:ENTITY_HISTORY_CHANGES],
                len(by_entry.get(entry.id, [])),
            )
            for entry in page
        ],
    })
