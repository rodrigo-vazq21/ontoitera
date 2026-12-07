// Paleta y etiquetas del grafo, en un solo lugar para que el dibujo (D3) y la
// leyenda/filtros (React) no se desincronicen. Los colores siguen la paleta de
// la app: azul #0877dc, violeta #7c4dd6 y verde #1a7f47.
import type { OntologyEdgeKind, OntologyNodeKind } from "../api/ontologyGraphApi";

/** Cómo se dibuja cada clase de nodo: color, radio y forma. */
export type NodeKindStyle = {
  /** Plural, para la leyenda ("Clases"). */
  label: string;
  /** Singular, para el panel de detalle de un nodo ("Clase"). */
  singular: string;
  /** Relleno del circulo. */
  fill: string;
  /** Borde, un tono mas oscuro que el relleno. */
  stroke: string;
  /** Color del texto dentro del circulo. */
  text: string;
};

/** Cómo se dibuja cada clase de arista: color, grosor y si va punteada. */
export type EdgeKindStyle = {
  label: string;
  color: string;
  /** `stroke-dasharray`, vacio para linea continua. */
  dash: string;
};

/*
 * El color dice que relacion es.
 *
 * Todas van en linea llena y se distinguen por color. Antes tres tipos iban
 * punteados con tres patrones distintos, sin nada en comun entre ellos: el
 * trazo no significaba nada y solo agregaba ruido. Ademas cada arista lleva su
 * nombre escrito encima, asi que el color es la pista rapida y la etiqueta es
 * la que manda.
 */

export const NODE_KIND_STYLES: Record<OntologyNodeKind, NodeKindStyle> = {
  class: {
    label: "Clases",
    singular: "Clase",
    fill: "#0877dc",
    stroke: "#0a5fae",
    text: "#ffffff",
  },
  individual: {
    label: "Individuos",
    singular: "Individuo",
    fill: "#7c4dd6",
    stroke: "#6337bb",
    text: "#ffffff",
  },
  literal: {
    label: "Literales",
    singular: "Literal",
    fill: "#e6f5ec",
    stroke: "#1a7f47",
    text: "#14532d",
  },
  datatype: {
    label: "Tipos de dato",
    singular: "Tipo de dato",
    fill: "#fdeccb",
    stroke: "#b45309",
    text: "#7c3d05",
  },
};

export const EDGE_KIND_STYLES: Record<OntologyEdgeKind, EdgeKindStyle> = {
  subclass_of: { label: "subClassOf", color: "#0877dc", dash: "" },
  instance_of: { label: "type", color: "#7c4dd6", dash: "" },
  object_property: { label: "Object properties", color: "#5e6874", dash: "" },
  data_property: { label: "Data properties", color: "#1a7f47", dash: "" },
  equivalent_class: { label: "equivalentClass", color: "#0e8ba8", dash: "" },
  disjoint_with: { label: "disjointWith", color: "#c0392b", dash: "" },
};

/** Orden fijo para la leyenda y los filtros (no el de `Object.keys`). */
export const NODE_KIND_ORDER: OntologyNodeKind[] = [
  "class",
  "individual",
  "literal",
  "datatype",
];

export const EDGE_KIND_ORDER: OntologyEdgeKind[] = [
  "subclass_of",
  "instance_of",
  "object_property",
  "data_property",
  "equivalent_class",
  "disjoint_with",
];

/**
 * Radio del circulo de un nodo.
 *
 * Se toma el mayor entre dos necesidades:
 * - el grado, para que los nodos mas conectados se vean mas grandes (como en
 *   GraphDB) y el ojo encuentre los conceptos centrales;
 * - el largo de la etiqueta, para que el nombre entre adentro del circulo en
 *   dos o tres renglones en vez de quedar recortado.
 *
 * Las dos crecen con raiz cuadrada y estan topeadas: un hub con 30 aristas o un
 * nombre larguisimo no tienen que tapar la pantalla.
 */
export function nodeRadius(degree: number, kind: OntologyNodeKind, labelLength: number) {
  const forLabel = 13 + Math.sqrt(labelLength) * 5.2;

  // Los literales son datos, no conceptos: se mantienen chicos y, si el valor
  // es largo, se recorta la etiqueta (el valor completo esta en el detalle).
  if (kind === "literal" || kind === "datatype") {
    return Math.max(18, Math.min(32, forLabel));
  }

  const forDegree = 22 + Math.sqrt(degree) * 5;
  return Math.min(50, Math.max(forDegree, forLabel));
}
