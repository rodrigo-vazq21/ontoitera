from django.contrib import admin

from .models import QualityEvaluation, QualityMetricValue


class ReadOnlyAdmin(admin.ModelAdmin):
    """Se puede mirar, no tocar.

    Una evaluación es la medición de un estado congelado: la calculó el backend
    sobre la ontología que el tag de la versión dejó fija, y nunca se recalcula.
    Editar un número a mano lo desalinearía para siempre del commit que la fila
    dice haber medido.
    """

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class QualityMetricValueInline(admin.TabularInline):
    """Las metricas medidas, dentro de la evaluacion a la que pertenecen.

    Solo lectura: una medicion es el resultado de un calculo sobre un commit,
    no un dato que alguien elija.
    """

    model = QualityMetricValue
    extra = 0
    fields = ("kind", "framework", "code", "raw_value", "score")
    readonly_fields = fields
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(QualityEvaluation)
class QualityEvaluationAdmin(ReadOnlyAdmin):
    """La calidad medida de una version, con sus metricas colgando.

    Sirve para diagnosticar: muestra el estado del calculo y, cuando fallo, el
    motivo. Las mediciones las escribe el guardado de una ontologia.
    """

    list_display = (
        "project_version",
        "commit",
        "ontology_file",
        "status",
        "overall_score",
        "calculator_version",
        "created_at",
    )
    list_filter = ("status", "project_version__project")
    search_fields = ("commit__label", "commit__commit_hash", "ontology_iri")
    inlines = [QualityMetricValueInline]

    @admin.display(description="Ontología")
    def ontology_file(self, obj):
        """Que archivo se midio, para poder distinguir varias del proyecto.

        Args:
            obj: la evaluacion que se esta listando.

        Returns:
            El nombre del .owl, o cadena vacia si la evaluacion no llego a
            quedar asociada a un commit.
        """
        return obj.commit.ontology_file if obj.commit else ""


@admin.register(QualityMetricValue)
class QualityMetricValueAdmin(ReadOnlyAdmin):
    """Las mediciones sueltas, para buscar una metrica a traves de versiones.

    El listado dentro de cada evaluacion es la vista normal; esta sirve para
    seguir como evoluciono un mismo indicador.
    """

    list_display = ("evaluation", "kind", "framework", "code", "raw_value", "score")
    list_filter = ("kind", "framework")
    search_fields = ("code",)
