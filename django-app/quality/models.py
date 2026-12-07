"""Persistencia de las evaluaciones de calidad de ontologías.

Los modelos viven en esta app y no en `versioning` porque acá vive el ciclo de
vida del dato: el catálogo de métricas —códigos, fórmulas, bandas de puntuación
y el mapeo a características OQuaRE— está entero en `quality.services`, y es
esta app la única que produce un número de calidad. `versioning` no conoce
OQuaRE ni OntoQA; el commit es una dimensión de la evaluación, no su dueño.

Reemplazan al viejo `versioning.VersionMetric`, cuyo esquema
`(metric_type, numeric_value)` no podía representar lo que el cálculo produce:
seis de las once métricas tienen `score` nulo a propósito por ser descriptivas y
no puntuables, y encima quedaban afuera los hallazgos, las fórmulas y las
interpretaciones, que son justamente la parte explicable.
"""

from django.db import models

from versioning.models import ProjectCommit, ProjectVersion


class QualityEvaluation(models.Model):
    """Calidad de la ontología de una versión, al día con su último commit.

    Hay una sola por versión, y se rehace en cada commit: mientras la versión
    está abierta, sus métricas acompañan el trabajo; cuando se cierra, quedan
    congeladas en el estado del commit que la cerró. Así, mirar v0, v1, v2 es
    comparar el resultado de cada iteración.

    `commit` es lo que hace verificable el número: dice sobre qué estado exacto
    de la ontología se calculó, en vez de dejar que se asuma. `ProjectCommit` ya
    guarda el hash, el archivo `.owl`, la etiqueta v0.x y el autor, así que nada
    de eso se duplica acá.

    La medición se hace en el momento de commitear, que es cuando el gateway
    tiene cargada exactamente esa ontología: el número sale de los mismos bytes
    que quedaron en el commit, no de una relectura posterior. Calcular calidad
    sobre cambios sin guardar también se puede, desde el editor, pero eso mide
    un estado que todavía no existe para nadie más y por eso no se persiste.
    """

    class Status(models.TextChoices):
        COMPLETED = "COMPLETED", "Completada"
        FAILED = "FAILED", "Fallida"

    # OneToOne y no ForeignKey: una versión tiene una calidad, la de su estado
    # más reciente. Que lo garantice la base y no el código que la escribe.
    project_version = models.OneToOneField(
        ProjectVersion,
        on_delete=models.CASCADE,
        related_name="quality_evaluation",
    )
    # SET_NULL y no CASCADE: si el commit desapareciera, la medición de la
    # versión sigue siendo un dato válido; lo que se pierde es el ancla.
    commit = models.ForeignKey(
        ProjectCommit,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="quality_evaluations",
    )
    # Cuándo se calcularon estos números. Se rehace en cada commit, así que
    # avanza con la versión en vez de quedarse en la primera medición.
    created_at = models.DateTimeField(auto_now_add=True)

    ontology_iri = models.CharField(max_length=500, blank=True)
    scope = models.CharField(max_length=30, default="explicit_axioms")
    # Versión del catálogo de métricas con el que se calculó. Sin este sello, un
    # gráfico que cruza un cambio de fórmulas compara cosas distintas sin avisar.
    calculator_version = models.CharField(max_length=20)

    # Una evaluación fallida se guarda igual, en vez de no dejar rastro: que el
    # gateway estuviera caído al commitear es información, y sin la fila sería
    # indistinguible de un commit que nunca se midió.
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.COMPLETED
    )
    error = models.TextField(blank=True)

    # Nulo cuando ninguna característica resultó evaluable. Es exactamente lo que
    # el FloatField NOT NULL de VersionMetric no podía representar.
    overall_score = models.FloatField(null=True, blank=True)
    # El resultado completo de `services.evaluate_current()`: medidas base,
    # métricas con fórmula y operandos, características y hallazgos. Es la fuente
    # de verdad; `values` es una proyección para consultar.
    payload = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "quality_evaluations"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.project_version.label}: {self.overall_score}"


class QualityMetricValue(models.Model):
    """Un número suelto de una evaluación, para poder compararlo entre versiones.

    Es redundante con `QualityEvaluation.payload`, a propósito. El JSON conserva
    la explicación completa de cada número, pero la consulta que el proyecto
    necesita —la misma métrica a lo largo de v0, v1, v2— cae sobre una lista
    anidada dentro del JSON, que no se indexa ni se filtra sin SQL crudo. Acá es
    un filter común.

    La redundancia es segura porque estas filas se escriben una sola vez, desde
    un único lugar (`quality.recording`), junto con su evaluación, y nunca se
    actualizan.

    Las tres familias de números (medidas base, métricas y características)
    comparten forma —código y valor—, así que van en una sola tabla con `kind`
    como discriminador en vez de tres tablas idénticas.
    """

    class Kind(models.TextChoices):
        BASE = "BASE", "Medida base"
        METRIC = "METRIC", "Métrica"
        CHARACTERISTIC = "CHARACTERISTIC", "Característica"

    evaluation = models.ForeignKey(
        QualityEvaluation, on_delete=models.CASCADE, related_name="values"
    )
    kind = models.CharField(max_length=20, choices=Kind.choices)
    # "OQUARE" u "ONTOQA" para las métricas; vacío para el resto.
    framework = models.CharField(max_length=10, blank=True)
    code = models.CharField(max_length=50)

    raw_value = models.FloatField(null=True, blank=True)
    # Float y no Integer: las características promedian los puntajes de sus
    # métricas y redondean a dos decimales, así que 4.33 es un valor válido.
    # Nulo en las métricas descriptivas y en las características sin métricas
    # automáticas, que no se puntúan.
    score = models.FloatField(null=True, blank=True)

    class Meta:
        db_table = "quality_metric_values"
        ordering = ["kind", "code"]
        constraints = [
            models.UniqueConstraint(
                fields=["evaluation", "kind", "code"],
                name="unique_value_per_evaluation",
            ),
        ]
        indexes = [
            # Sostiene la consulta de evolución: una métrica puntual a lo largo
            # de todas las versiones de un proyecto.
            models.Index(fields=["kind", "code"], name="qval_kind_code_idx"),
        ]

    def __str__(self):
        return f"{self.code}={self.score if self.score is not None else self.raw_value}"
