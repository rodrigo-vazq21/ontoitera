import json
import logging
import os

from django.http import JsonResponse
from django.views.decorators.http import require_GET, require_POST

from editor.utils import (
    UNREADABLE_MESSAGE,
    get_project_dir,
    get_project_file_path,
    get_current_ontology_filename,
)
from ontoitera.owl_gateway import get_owl, unavailable_response
from projects import utils as project_service
from projects.models import Project
from projects.views import api_login_required
from versioning import editing
from versioning.models import ProjectVersion

from . import services
from .models import QualityEvaluation


logger = logging.getLogger(__name__)


def _get_version(version_id):
    """Busca una version con su proyecto.

    Args:
        version_id: id de la version.

    Returns:
        La ProjectVersion, o None si no existe.
    """
    try:
        return ProjectVersion.objects.select_related("project").get(pk=version_id)
    except ProjectVersion.DoesNotExist:
        return None


def _membership_error(request, version):
    """Exige que quien pide sea miembro del proyecto duenio de esa version.

    Args:
        request: pedido con `user` autenticado.
        version: version sobre la que se consulta.

    Returns:
        None si es miembro, o un JsonResponse 403 si no lo es.
    """
    return _project_membership_error(request, version.project)


def _project_membership_error(request, project):
    """Exige que quien pide sea miembro del proyecto.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto sobre el que se consulta.

    Returns:
        None si es miembro, o un JsonResponse 403 si no lo es.
    """
    if project_service.get_project_member(project, request.user) is None:
        return JsonResponse({"error": "No tenes permiso sobre este proyecto"}, status=403)
    return None


def _json_body(request):
    """Parsea el body JSON del pedido.

    Args:
        request: pedido HTTP.

    Returns:
        El dict parseado, o None si el body no es JSON valido.
    """
    try:
        return json.loads(request.body or "{}")
    except json.JSONDecodeError:
        return None


class OntologyLocked(Exception):
    """Hay una edicion en curso y se pidio medir otra ontologia. Se traduce a 409."""


def _ensure_selectable(project, safe_name):
    """Con una edicion en curso, solo se puede medir la ontologia actual.

    El proyecto tiene una sola ontologia viva en el gateway: cambiarla mientras
    alguien edita le pisaria lo que tiene en memoria.

    Args:
        project: proyecto al que pertenece la ontologia.
        safe_name: nombre del .owl que se quiere medir.

    Returns:
        None.

    Raises:
        OntologyLocked: si hay un lock de edicion vivo y `safe_name` no es la
            ontologia actual del proyecto.
    """
    lock = editing.get_lock(project)
    if lock is None or lock.is_stale:
        return

    current_name = get_current_ontology_filename(project.id)
    if current_name == safe_name:
        return

    raise OntologyLocked(
        f"{lock.user.get_username()} esta editando este proyecto. Mientras haya "
        "una edicion en curso solo se puede evaluar la ontologia actual"
        + (f" ({current_name})." if current_name else ".")
    )


def _evaluate_selected_ontology(project, filename):
    """Evalua un .owl del proyecto sin persistir el resultado.

    Deja la ontologia cargada en el gateway sin restaurar la anterior: solo se
    llega a cambiarla con el lock de edicion libre, y el editor recarga la que
    corresponda cuando lo tome.

    Args:
        project: proyecto al que pertenece la ontologia.
        filename: nombre del .owl, sin ruta.

    Returns:
        El payload de `services.evaluate_current`, con `ontology_file` agregado.

    Raises:
        ValueError: nombre invalido, o el gateway no pudo cargar el archivo.
        FileNotFoundError: el archivo no existe en el proyecto.
        OntologyLocked: hay una edicion en curso sobre otra ontologia.
    """
    safe_name = os.path.basename(filename)
    if not safe_name or safe_name != filename or not safe_name.lower().endswith(".owl"):
        raise ValueError("Ontologia invalida")

    selected_path = get_project_file_path(project.id, safe_name)
    if not os.path.isfile(selected_path):
        raise FileNotFoundError("La ontologia seleccionada no existe en el proyecto")

    _ensure_selectable(project, safe_name)

    owl = get_owl(project.id)
    # Si el gateway ya la tiene cargada no se vuelve a cargar: asi medir la
    # ontologia actual no descarta los cambios en memoria del editor.
    if os.path.normcase(os.path.abspath(owl.getLoadedPath() or "")) != os.path.normcase(
        os.path.abspath(selected_path)
    ):
        # Con la carpeta del proyecto: de ahi salen sus imports, y de ninguna otra.
        load_result = owl.loadOntology(selected_path, get_project_dir(project.id))
        if isinstance(load_result, str) and load_result.startswith("ERROR:"):
            logger.warning("El gateway no pudo abrir %s: %s", selected_path, load_result[6:])
            raise ValueError(UNREADABLE_MESSAGE)

    payload = services.evaluate_current(owl=owl)
    payload["ontology_file"] = safe_name
    return payload


@require_POST
@api_login_required
def evaluate(request, version_id):
    """POST: calcula la calidad al vuelo, sin guardarla.

    Args:
        request: body JSON con `ontology_file` (nombre del .owl del proyecto).
        version_id: version que da el contexto del calculo.

    Returns:
        200 con el payload de metricas;
        400 body o archivo invalido;
        403 no miembro;
        404 version inexistente;
        409 edicion en curso sobre otra ontologia;
        503 gateway no disponible.
    """
    version = _get_version(version_id)
    if version is None:
        return JsonResponse({"error": "Version no encontrada"}, status=404)
    permission_error = _membership_error(request, version)
    if permission_error:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({"error": "Body debe ser JSON"}, status=400)
    filename = str(body.get("ontology_file") or "").strip()
    if not filename:
        return JsonResponse({"error": "ontology_file es obligatorio"}, status=400)

    try:
        payload = _evaluate_selected_ontology(version.project, filename)
    except OntologyLocked as exc:
        return JsonResponse({"error": str(exc)}, status=409)
    except (ValueError, FileNotFoundError) as exc:
        return JsonResponse({"error": str(exc)}, status=400)
    except Exception as exc:
        return unavailable_response(exc)
    payload["project_version_id"] = version.id
    return JsonResponse(payload)


def _evaluation_summary(evaluation):
    """Metadatos de una evaluacion guardada, sin el detalle de las metricas.

    Args:
        evaluation: QualityEvaluation con `project_version` y `commit` cargados.

    Returns:
        dict serializable. `commit_label` y `commit_hash` son None si el commit
        que la origino ya no existe.
    """
    commit = evaluation.commit
    return {
        "id": evaluation.pk,
        "project_version_id": evaluation.project_version_id,
        "version_label": evaluation.project_version.label,
        "version_number": evaluation.project_version.number,
        "status": evaluation.status,
        "error": evaluation.error,
        "overall_score": evaluation.overall_score,
        "calculator_version": evaluation.calculator_version,
        "created_at": evaluation.created_at.isoformat(),
        "ontology_file": commit.ontology_file if commit else "",
        "commit_label": commit.label if commit else None,
        "commit_hash": commit.commit_hash if commit else None,
    }


@require_GET
@api_login_required
def version_evaluation(request, version_id):
    """GET: evaluacion guardada de una version, con el detalle completo.

    Args:
        request: sin parametros.
        version_id: version a consultar.

    Returns:
        200 con los metadatos y `evaluation` (el detalle, None si fallo el calculo);
        403 no miembro;
        404 version inexistente o sin metricas.
    """
    version = _get_version(version_id)
    if version is None:
        return JsonResponse({"error": "Version no encontrada"}, status=404)
    permission_error = _membership_error(request, version)
    if permission_error:
        return permission_error

    evaluation = (
        QualityEvaluation.objects.select_related("project_version", "commit")
        .filter(project_version=version)
        .first()
    )
    if evaluation is None:
        return JsonResponse({"error": "Esta version todavia no tiene metricas"}, status=404)

    summary = _evaluation_summary(evaluation)
    # El detalle se devuelve con la misma forma que el calculo al vuelo, para que
    # el frontend lo dibuje con el mismo componente.
    summary["evaluation"] = (
        {
            **evaluation.payload,
            "project_version_id": evaluation.project_version_id,
            "ontology_file": summary["ontology_file"],
        }
        if evaluation.payload
        else None
    )
    return JsonResponse(summary)


@require_GET
@api_login_required
def project_evaluations(request, project_id):
    """GET: una linea por version del proyecto, para comparar v0, v1, v2...

    Args:
        request: sin parametros.
        project_id: proyecto a consultar.

    Returns:
        200 con `evaluations`, ordenadas por numero de version;
        403 no miembro;
        404 proyecto inexistente.
    """
    try:
        project = Project.objects.get(pk=project_id)
    except Project.DoesNotExist:
        return JsonResponse({"error": "Proyecto no encontrado"}, status=404)

    permission_error = _project_membership_error(request, project)
    if permission_error:
        return permission_error

    evaluations = (
        QualityEvaluation.objects.select_related("project_version", "commit")
        .filter(project_version__project=project)
        .order_by("project_version__number")
    )
    return JsonResponse(
        {"evaluations": [_evaluation_summary(item) for item in evaluations]}
    )
