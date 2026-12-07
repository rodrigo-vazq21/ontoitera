from dataclasses import dataclass


# Version del catalogo de metricas: codigos, formulas, bandas de puntuacion y el
# mapeo a caracteristicas. Cada evaluacion persistida guarda con que version se
# calculo, porque comparar dos versiones medidas con catalogos distintos es
# comparar cosas distintas, y sin este sello el grafico lo haria en silencio.
#
# Subirla cuando cambie una formula, una banda o el mapeo de caracteristicas.
CALCULATOR_VERSION = "1.0"


@dataclass(frozen=True)
class MetricResult:
    """Una metrica ya calculada, con todo lo que hace falta para explicarla.

    Ademas del valor lleva la formula y los operandos con los que se obtuvo:
    una metrica de calidad que no se puede auditar no le sirve a nadie para
    decidir que corregir.

    Es inmutable porque describe una medicion sobre un estado que ya paso.
    """

    framework: str
    code: str
    name: str
    value: float
    score: int | None
    unit: str
    formula: str
    operands: dict
    interpretation: str


def _number(values, key):
    """Lee una medida base como float.

    Args:
        values: dict de medidas base.
        key: nombre de la medida.

    Returns:
        El valor, o 0.0 si la medida no vino.
    """
    return float(values.get(key, 0.0))


def _divide(numerator, denominator):
    """Division protegida contra denominador cero.

    Args:
        numerator: dividendo.
        denominator: divisor.

    Returns:
        El cociente, o 0.0 si el divisor es cero.
    """
    return numerator / denominator if denominator else 0.0


def _lower_is_better_score(value, limits):
    """Puntua una metrica en la que un valor mas bajo es mejor.

    Args:
        value: valor crudo de la metrica.
        limits: maximos de las bandas 5, 4, 3 y 2, en ese orden.

    Returns:
        Puntaje de 5 a 1 en la escala OQuaRE.
    """
    for score, maximum in zip((5, 4, 3, 2), limits):
        if value <= maximum:
            return score
    return 1


def _percentage_score(value):
    """Puntua una razon creciente expresada entre 0 y 1.

    Args:
        value: razon entre 0 y 1.

    Returns:
        Puntaje de 1 a 5 en la escala OQuaRE.
    """
    if value <= 0.20:
        return 1
    if value <= 0.40:
        return 2
    if value <= 0.60:
        return 3
    if value <= 0.80:
        return 4
    return 5


def calculate_metrics(base):
    """Calcula un subconjunto documentado de OQuaRE y OntoQA.

    Args:
        base: dict de medidas base devuelto por el gateway.

    Returns:
        Lista de MetricResult. Las metricas descriptivas traen `score` en None
        porque su valor deseable depende del dominio.
    """
    classes = _number(base, "classes")
    leaves = _number(base, "leaf_classes")
    individuals = _number(base, "individuals")
    object_properties = _number(base, "object_properties")
    data_properties = _number(base, "data_properties")
    subclass_relations = _number(base, "subclass_relations")
    annotations = _number(base, "annotation_assertions")
    property_usages = _number(base, "property_usages")
    direct_children = _number(base, "total_direct_children")
    direct_parents = _number(base, "total_direct_parents")
    multiple_parents = _number(base, "classes_with_multiple_parents")
    populated_classes = _number(base, "populated_classes")
    depth = _number(base, "maximum_depth")

    noco = _divide(direct_children, classes - leaves)
    cbo2 = _divide(direct_parents, classes)
    pro = _divide(subclass_relations, subclass_relations + property_usages)
    cro = _divide(individuals, classes)
    ano = _divide(annotations, classes)
    tangledness = _divide(multiple_parents, classes - 1)
    rr = _divide(object_properties, object_properties + subclass_relations)
    ar = _divide(data_properties, classes)
    inheritance_richness = _divide(subclass_relations, classes)
    class_richness = _divide(populated_classes, classes)

    return [
        MetricResult("OQUARE", "DITOnto", "Profundidad de la jerarquia", depth,
                     _lower_is_better_score(depth, (2, 4, 6, 8)), "niveles",
                     "max(profundidad de cada clase hoja)",
                     {"maximum_depth": depth},
                     "Jerarquias menos profundas reciben mayor puntuacion estructural."),
        MetricResult("OQUARE", "NOCOnto", "Hijos por clase no hoja", noco,
                     _lower_is_better_score(noco, (3, 6, 8, 12)), "razon",
                     "hijos_directos / (clases - clases_hoja)",
                     {"total_direct_children": direct_children, "classes": classes,
                      "leaf_classes": leaves},
                     "Estima la amplitud media de la jerarquia."),
        MetricResult("OQUARE", "CBOOnto2", "Acoplamiento entre clases", cbo2,
                     None, "razon", "padres_directos / clases",
                     {"total_direct_parents": direct_parents, "classes": classes},
                     "Se conserva como valor descriptivo porque su valor deseable depende del dominio."),
        MetricResult("OQUARE", "PROnto", "Riqueza de propiedades", pro,
                     _percentage_score(pro), "razon",
                     "relaciones_subclase / (relaciones_subclase + usos_propiedades)",
                     {"subclass_relations": subclass_relations,
                      "property_usages": property_usages},
                     "Relaciona la estructura taxonomica con el uso efectivo de propiedades."),
        MetricResult("OQUARE", "CROnto", "Individuos por clase", cro,
                     None, "razon", "individuos / clases",
                     {"individuals": individuals, "classes": classes},
                     "Describe la densidad de poblacion; no siempre un valor alto es mejor."),
        MetricResult("OQUARE", "ANOnto", "Anotaciones por clase", ano,
                     _percentage_score(min(ano, 1.0)), "razon", "anotaciones / clases",
                     {"annotation_assertions": annotations, "classes": classes},
                     "Aproxima el nivel de documentacion de las clases."),
        MetricResult("OQUARE", "TMOnto", "Herencia multiple", tangledness,
                     _lower_is_better_score(tangledness, (0.10, 0.20, 0.30, 0.40)), "razon",
                     "clases_con_varios_padres / (clases - 1)",
                     {"classes_with_multiple_parents": multiple_parents, "classes": classes},
                     "Valores altos representan una taxonomia mas entrelazada."),
        MetricResult("ONTOQA", "RR", "Riqueza de relaciones", rr, None, "razon",
                     "propiedades_objeto / (propiedades_objeto + relaciones_subclase)",
                     {"object_properties": object_properties, "subclass_relations": subclass_relations},
                     "Cerca de 0 predomina la herencia; cerca de 1 predominan otras relaciones."),
        MetricResult("ONTOQA", "AR", "Riqueza de atributos", ar, None, "razon",
                     "propiedades_datos / clases",
                     {"data_properties": data_properties, "classes": classes},
                     "Promedio de atributos declarados por clase."),
        MetricResult("ONTOQA", "IR", "Riqueza de herencia", inheritance_richness,
                     None, "razon", "relaciones_subclase / clases",
                     {"subclass_relations": subclass_relations, "classes": classes},
                     "Describe la distribucion de la taxonomia."),
        MetricResult("ONTOQA", "CR", "Riqueza de clases", class_richness,
                     None, "razon", "clases_pobladas / clases",
                     {"populated_classes": populated_classes, "classes": classes},
                     "Proporcion de clases que tienen al menos un individuo declarado."),
    ]


def calculate_findings(base):
    """Detecta problemas de calidad a partir de las medidas base.

    Args:
        base: dict de medidas base devuelto por el gateway.

    Returns:
        Lista de dicts con code, severity, count, description, recommendation y
        evidence. Solo incluye los problemas cuyo conteo es mayor a cero.
    """
    definitions = [
        ("Q001", "minor", "classes_without_labels", "Clases sin etiqueta",
         "Agregar rdfs:label para mejorar comprensibilidad y presentacion."),
        ("Q002", "important", "object_properties_without_domain",
         "Propiedades de objeto sin dominio",
         "Declarar el dominio cuando sea semanticamente correcto."),
        ("Q003", "important", "object_properties_without_range",
         "Propiedades de objeto sin rango",
         "Declarar el rango cuando sea semanticamente correcto."),
        ("Q004", "important", "data_properties_without_domain",
         "Propiedades de datos sin dominio",
         "Declarar las clases a las que se aplica cada propiedad."),
        ("Q005", "important", "data_properties_without_range",
         "Propiedades de datos sin rango",
         "Declarar el tipo de dato esperado para cada propiedad."),
    ]
    findings = []
    for code, severity, key, description, recommendation in definitions:
        count = int(_number(base, key))
        if count:
            findings.append({"code": code, "severity": severity, "count": count,
                             "description": description, "recommendation": recommendation,
                             "evidence": {key: count}})
    return findings


CHARACTERISTIC_METRICS = {
    # Mapeo reducido del modelo OQuaRE. Solo se incluyen metricas que este MVP
    # implementa; el response informa cuales aportaron al valor.
    "compatibility": {"name": "Compatibilidad", "metrics": ["DITOnto", "NOCOnto"]},
    "functional_adequacy": {
        "name": "Adecuacion funcional", "metrics": ["ANOnto", "PROnto"]
    },
    "maintainability": {
        "name": "Mantenibilidad", "metrics": ["DITOnto", "NOCOnto"]
    },
    "reliability": {"name": "Fiabilidad", "metrics": ["DITOnto"]},
    "structural": {
        "name": "Estructural", "metrics": ["ANOnto", "TMOnto", "PROnto"]
    },
    "operability": {"name": "Operabilidad", "metrics": ["NOCOnto"]},
    "transferability": {"name": "Transferibilidad", "metrics": ["DITOnto"]},
    # OQuaRE no define metricas automaticas para Quality in Use.
    "quality_in_use": {"name": "Calidad en uso", "metrics": []},
}


def calculate_characteristics(metrics):
    """Agrega las metricas en las caracteristicas de calidad OQuaRE.

    Args:
        metrics: lista de metricas ya serializadas a dict.

    Returns:
        Lista de dicts con code, name, score, status y metrics_used. `score` es
        None y `status` "not_evaluated" cuando ninguna metrica de esa
        caracteristica es puntuable.
    """
    by_code = {metric["code"]: metric for metric in metrics}
    result = []
    for code, definition in CHARACTERISTIC_METRICS.items():
        used = [
            by_code[metric_code]
            for metric_code in definition["metrics"]
            if metric_code in by_code and by_code[metric_code]["score"] is not None
        ]
        score = round(sum(item["score"] for item in used) / len(used), 2) if used else None
        result.append({
            "code": code,
            "name": definition["name"],
            "score": score,
            "status": "evaluated" if score is not None else "not_evaluated",
            "metrics_used": [item["code"] for item in used],
        })
    return result


def evaluate_current(owl):
    """Mide la ontologia que el gateway tiene cargada. No persiste nada.

    Args:
        owl: ontologia de un proyecto dentro del gateway Java, la que devuelve
            `ontoitera.owl_gateway.get_owl(project_id)`.

    Returns:
        dict con status, scope, ontology_iri, overall_score, base_measurements,
        characteristics, metrics, findings y findings_summary.

    Raises:
        ValueError: el gateway no tiene ninguna ontologia cargada.
    """
    ontology_iri = str(owl.getOntologyIRI())
    raw_base = dict(owl.getQualityBaseMetrics())
    if not raw_base:
        raise ValueError("No hay una ontologia cargada en el gateway Java")
    base = {str(key): float(value) for key, value in raw_base.items()}
    metric_payloads = [{
        "framework": item.framework,
        "code": item.code,
        "name": item.name,
        "raw_value": item.value,
        "score": item.score,
        "unit": item.unit,
        "formula": item.formula,
        "operands": item.operands,
        "interpretation": item.interpretation,
    } for item in calculate_metrics(base)]
    characteristics = calculate_characteristics(metric_payloads)
    evaluated_scores = [item["score"] for item in characteristics if item["score"] is not None]
    findings = calculate_findings(base)
    summary = {"critical": 0, "important": 0, "minor": 0}
    for finding in findings:
        summary[finding["severity"]] += finding["count"]
    return {
        "status": "completed",
        "scope": "explicit_axioms",
        "ontology_iri": ontology_iri,
        "overall_score": (
            round(sum(evaluated_scores) / len(evaluated_scores), 2)
            if evaluated_scores else None
        ),
        "base_measurements": base,
        "characteristics": characteristics,
        "metrics": metric_payloads,
        "findings_summary": summary,
        "findings": findings,
    }
