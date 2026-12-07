"""Escritura de las evaluaciones de calidad.

Único lugar del proyecto donde se crean filas de `QualityEvaluation` y
`QualityMetricValue`, lo que hace segura la redundancia entre `payload` y la
tabla de valores: se derivan juntos y no se actualizan nunca.

No habla con el gateway Java ni con HTTP: recibe un payload ya calculado por
`quality.services` y lo guarda.
"""

from django.db import transaction

from .models import QualityEvaluation, QualityMetricValue
from .services import CALCULATOR_VERSION


@transaction.atomic
def record_completed(*, commit, payload):
    """Guarda la evaluación de un commit junto con su proyección escalar.

    Args:
        commit: ProjectCommit medido. Su versión es la que queda evaluada.
        payload: resultado de `services.evaluate_current`.

    Returns:
        La QualityEvaluation creada.
    """
    evaluation = _create(
        commit=commit,
        status=QualityEvaluation.Status.COMPLETED,
        payload=payload,
        ontology_iri=payload.get("ontology_iri") or "",
        scope=payload.get("scope") or "explicit_axioms",
        overall_score=payload.get("overall_score"),
    )
    QualityMetricValue.objects.bulk_create(list(_scalar_values(evaluation, payload)))
    return evaluation


@transaction.atomic
def record_failed(*, commit, error):
    """Deja constancia de que el commit no se pudo medir.

    Guardar la fila distingue "no se pudo medir, y este fue el motivo" de
    "todavía no se midió".

    Args:
        commit: ProjectCommit que se intentó medir.
        error: causa del fallo; se guarda como texto.

    Returns:
        La QualityEvaluation creada, sin valores escalares.
    """
    return _create(
        commit=commit,
        status=QualityEvaluation.Status.FAILED,
        error=str(error),
    )


def _create(*, commit, **fields):
    """Reemplaza la evaluación de la versión a la que pertenece el commit.

    Se borra y se vuelve a crear en lugar de actualizar para que `created_at`
    diga cuándo se calcularon estos números. El borrado se lleva los valores
    por cascada.

    Args:
        commit: ProjectCommit medido.
        **fields: campos propios de la evaluación (status, payload, error...).

    Returns:
        La QualityEvaluation creada.
    """
    QualityEvaluation.objects.filter(project_version=commit.project_version).delete()

    return QualityEvaluation.objects.create(
        project_version=commit.project_version,
        commit=commit,
        calculator_version=CALCULATOR_VERSION,
        **fields,
    )


def _scalar_values(evaluation, payload):
    """Aplana el payload a filas de QualityMetricValue.

    Los hallazgos no entran: no son código-a-número, son descripciones con
    severidad y evidencia, y viven solo en el payload.

    Args:
        evaluation: QualityEvaluation a la que pertenecen los valores.
        payload: resultado de `services.evaluate_current`.

    Yields:
        QualityMetricValue sin guardar, uno por medida base, métrica y
        característica.
    """
    for code, value in (payload.get("base_measurements") or {}).items():
        yield QualityMetricValue(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.BASE,
            code=code,
            raw_value=value,
            score=None,
        )

    for metric in payload.get("metrics") or []:
        yield QualityMetricValue(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.METRIC,
            framework=metric.get("framework") or "",
            code=metric["code"],
            raw_value=metric.get("raw_value"),
            score=metric.get("score"),
        )

    for characteristic in payload.get("characteristics") or []:
        yield QualityMetricValue(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.CHARACTERISTIC,
            code=characteristic["code"],
            # Una característica es el promedio de los puntajes de sus métricas.
            raw_value=None,
            score=characteristic.get("score"),
        )
