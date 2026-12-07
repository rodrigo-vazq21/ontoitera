// Un cambio de auditoría leído como sujeto, relación y objeto: los datos.
//
// Los cambios en OWL son axiomas, y un axioma relaciona varias cosas. Una tabla
// centrada en "la entidad" mostraba un solo lado: `Food EquivalentTo Hot or
// Medium or Mild` quedaba con "Food" de nombre, la IRI vacía para el otro lado
// y todo lo demás amontonado en un "Detalle" que cambiaba de formato según la
// fila. Acá cada cambio se lleva a las mismas partes, que significan lo mismo
// en todas las filas. El dibujo está en `auditAxiom.tsx`.
import { useEffect, useMemo, useState } from "react";

import type { HistoryChange } from "../api/auditApi";
import { fetchEntityNames } from "../api/editorApi";
import type { EntityGlyphKind } from "../../components/entityGlyphs";
import { entityDisplayName } from "../../ontology/iri";
import { describeChange } from "./auditFormat";

// ---------------------------------------------------------------------------
// Qué es cada parte
// ---------------------------------------------------------------------------

/** Una parte de un axioma, como la describe el gateway. */
export type AxiomPart =
  | { kind: "entity"; iri: string; entityKind: EntityGlyphKind }
  | { kind: "iri"; iri: string }
  | { kind: "literal"; value: string; lang?: string; datatype?: string }
  | { kind: "expression"; text: string; exprType?: string }
  | { kind: "keyword"; key: string }
  /** Un valor que no es parte de un axioma: un espacio de nombres, un prefijo. */
  | { kind: "text"; text: string; hint?: string };

/**
 * A qué nivel afecta un cambio.
 *
 * - `ontology`: al documento —su IRI, su versión, un import, un prefijo—, o a
 *   todas sus entidades a la vez, como mudar un espacio de nombres.
 * - `entity`: a una entidad entera: se la declara, se la renombra, se la
 *   fusiona con otra. Borrarla también, porque se va su declaración.
 * - `axiom`: lo que se dice de una o varias entidades —que una es subclase de
 *   otra, que dos son equivalentes, una etiqueta—. Es un axioma, no un cambio
 *   de la entidad: ella sigue existiendo igual.
 * - `general`: un axioma sin entidad dueña, cuyo sujeto es una expresión
 *   (`Pizza and (hasTopping some Meat) SubClassOf MeatyPizza`). No es de nadie,
 *   y no se lo encuentra mirando ninguna entidad.
 */
export type Scope = "ontology" | "entity" | "axiom" | "general";

export const SCOPE_LABELS: Record<Scope, string> = {
  ontology: "Ontología",
  entity: "Entidad",
  axiom: "Axioma",
  general: "Axioma general",
};

/** Un cambio leído como sujeto, relación y objeto. */
export type RowView = {
  scope: Scope;
  subject: AxiomPart | null;
  relation: AxiomPart;
  objects: AxiomPart[];
  /** Una aserción negativa: "no se relaciona con". */
  negated: boolean;
  /** Lo que había antes, cuando el cambio es una modificación. */
  before: AxiomPart[] | null;
  /** Las anotaciones del axioma (el "@"), si tiene. */
  annotations?: AxiomAnnotation[];
  /** Lo que cambió en ellas, cuando eso es todo lo que le cambió al axioma. */
  annotationChanges?: { added: AxiomAnnotation[]; removed: AxiomAnnotation[] };
};

/**
 * Una anotación de un axioma —lo que en el editor se agrega con "@"—: la
 * propiedad y el valor. Un valor que no es un literal llega como la IRI entre
 * ángulos.
 */
export type AxiomAnnotation = { property: string; value: string; lang?: string };

/** La IRI de un valor de anotación que apunta a un recurso, o null si es un literal. */
export function annotationValueIri(annotation: AxiomAnnotation): string | null {
  const match = /^<(http[^>]+)>$/.exec(annotation.value);
  return match ? match[1] : null;
}

/** Las anotaciones de una lista que vino del servidor, descartando lo que no lo es. */
function annotationList(raw: unknown): AxiomAnnotation[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is AxiomAnnotation =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as AxiomAnnotation).property === "string" &&
      typeof (item as AxiomAnnotation).value === "string",
  );
}

/**
 * Qué tipo de cambio es uno que no es un axioma.
 *
 * Un renombre o un cambio de la cabecera no tienen tipo de axioma, y caer en el
 * tipo de la entidad decía "Clase" donde se renombró una clase.
 */
export const CHANGE_KIND_LABELS: Record<string, string> = {
  // Es un axioma, pero no está en el vocabulario de la auditoría: caía en el
  // tipo de la entidad, y la fila decía "Clase" tres veces.
  Declaration: "Declaración",
  Rename: "Renombre",
  Merge: "Fusión de entidades",
  NamespaceChange: "Espacio de nombres",
  OntologyHeader: "Cabecera de la ontología",
  AnnotationEdit: "Anotación",
  AxiomAnnotationEdit: "Anotaciones del axioma",
};

/** Cómo se dice cada relación. */
export const RELATION_LABELS: Record<string, string> = {
  subClassOf: "subclase de",
  equivalentTo: "equivalente a",
  equivalentAll: "equivalentes entre sí",
  disjointWith: "disjunta con",
  disjointAll: "disjuntas entre sí",
  disjointUnionOf: "unión disjunta de",
  subPropertyOf: "subpropiedad de",
  inverseOf: "inversa de",
  domain: "tiene dominio",
  range: "tiene rango",
  chainOf: "cadena de",
  is: "es",
  type: "instancia de",
  sameAs: "mismo individuo que",
  sameAll: "mismos individuos",
  differentFrom: "distinto de",
  differentAll: "distintos entre sí",
  hasKey: "tiene clave",
  declaredAs: "declarada como",
  renamedTo: "renombrada a",
  mergedInto: "fusionada en",
  movedTo: "pasa a",
  imported: "importada",
  created: "creada",
  deleted: "eliminada",
  recovered: "recuperada",
  "header:ontology_iri": "IRI de la ontología",
  "header:version_iri": "IRI de versión",
  "header:annotation": "anotación de la ontología",
  "header:import": "importa",
  "header:prefix": "prefijo",
};

/** Cómo se dice una palabra clave que va de objeto. */
export const KEYWORD_LABELS: Record<string, string> = {
  functional: "Funcional",
  inverseFunctional: "Funcional inversa",
  transitive: "Transitiva",
  symmetric: "Simétrica",
  asymmetric: "Asimétrica",
  reflexive: "Reflexiva",
  irreflexive: "Irreflexiva",
  // Lo que se declaró, en una declaración.
  class: "Clase",
  object: "Propiedad de objeto",
  data: "Propiedad de datos",
  annotation: "Propiedad de anotación",
  individual: "Individuo",
  datatype: "Tipo de dato",
};

/** El término del estándar de cada palabra clave, para quien lo conozca. */
export const KEYWORD_TERMS: Record<string, string> = {
  functional: "owl:FunctionalProperty",
  inverseFunctional: "owl:InverseFunctionalProperty",
  transitive: "owl:TransitiveProperty",
  symmetric: "owl:SymmetricProperty",
  asymmetric: "owl:AsymmetricProperty",
  reflexive: "owl:ReflexiveProperty",
  irreflexive: "owl:IrreflexiveProperty",
  class: "owl:Class",
  object: "owl:ObjectProperty",
  data: "owl:DatatypeProperty",
  annotation: "owl:AnnotationProperty",
  individual: "owl:NamedIndividual",
  datatype: "rdfs:Datatype",
};

/**
 * Un símbolo por acción, para que no dependa solo del color: "Agregado" y
 * "Eliminado" conviven en la misma tabla, y en verde y rojo no los distingue
 * todo el mundo.
 */
export const ACTION_SYMBOLS: Record<string, string> = {
  ADDED: "+",
  DELETED: "−",
  MODIFIED: "~",
  RENAMED: "⇄",
  MERGED: "⇉",
  MOVED: "↦",
  IMPORTED: "↓",
};

/** Las letras con que se marca el tipo de una entidad, como en Protégé. */
export const ENTITY_KIND_LETTERS: Record<EntityGlyphKind, string> = {
  class: "C",
  object: "OP",
  data: "DP",
  annotation: "AP",
  individual: "I",
  datatype: "DT",
};

/** El tipo de cada entidad, para el `title` de su dibujo. */
export const ENTITY_KIND_LABELS: Record<EntityGlyphKind, string> = {
  class: "Clase",
  object: "Propiedad de objeto",
  data: "Propiedad de datos",
  annotation: "Propiedad de anotación",
  individual: "Individuo",
  datatype: "Tipo de dato",
};

/** Qué forma tiene una expresión anónima, con el nombre de la OWL API. */
export const EXPRESSION_LABELS: Record<string, string> = {
  ObjectUnionOf: "expresión de clase (unión)",
  ObjectIntersectionOf: "expresión de clase (intersección)",
  ObjectComplementOf: "expresión de clase (complemento)",
  ObjectOneOf: "expresión de clase (enumeración)",
  ObjectSomeValuesFrom: "restricción existencial",
  ObjectAllValuesFrom: "restricción universal",
  ObjectHasValue: "restricción de valor",
  ObjectHasSelf: "restricción reflexiva",
  ObjectMinCardinality: "restricción de cardinalidad",
  ObjectMaxCardinality: "restricción de cardinalidad",
  ObjectExactCardinality: "restricción de cardinalidad",
  DataSomeValuesFrom: "restricción existencial",
  DataAllValuesFrom: "restricción universal",
  DataHasValue: "restricción de valor",
  DataMinCardinality: "restricción de cardinalidad",
  DataMaxCardinality: "restricción de cardinalidad",
  DataExactCardinality: "restricción de cardinalidad",
  DataUnionOf: "rango de datos (unión)",
  DataIntersectionOf: "rango de datos (intersección)",
  DataComplementOf: "rango de datos (complemento)",
  DataOneOf: "rango de datos (enumeración)",
  DatatypeRestriction: "rango de datos (con facetas)",
  ObjectInverseOf: "propiedad inversa",
  AnonymousIndividual: "individuo anónimo",
};

/** El tipo de entidad que guarda la auditoría, con el nombre de su dibujo. */
const AUDIT_KIND_TO_GLYPH: Record<string, EntityGlyphKind> = {
  OntologyClass: "class",
  ObjectProperty: "object",
  DataProperty: "data",
  AnnotationProperty: "annotation",
  Individual: "individual",
  Datatype: "datatype",
};

/** Los tipos de entidad de la auditoría que hablan del documento y no de una entidad. */
const DOCUMENT_KINDS = ["OntologyHeader", "OntologyFile"];

// ---------------------------------------------------------------------------
// Cada cambio, como sujeto, relación y objeto
// ---------------------------------------------------------------------------

function keyword(key: string): AxiomPart {
  return { kind: "keyword", key };
}

function text(value: string, hint?: string): AxiomPart {
  return { kind: "text", text: value, hint };
}

/** Una entidad de la que la auditoría guardó la IRI y el tipo. */
function entityOf(iri: string, auditKind: string): AxiomPart {
  const glyph = AUDIT_KIND_TO_GLYPH[auditKind];
  return glyph ? { kind: "entity", iri, entityKind: glyph } : { kind: "iri", iri };
}

/**
 * El ámbito de un axioma: la declaración es la entidad misma; lo demás es lo
 * que se dice de ella, salvo que no tenga una entidad de sujeto.
 */
function scopeOf(axiomType: string, subject: AxiomPart | null): Scope {
  if (axiomType === "Declaration") return "entity";
  return subject?.kind === "expression" ? "general" : "axiom";
}

/**
 * Un cambio leído como sujeto, relación y objeto.
 *
 * Los axiomas guardados desde que existe esta vista traen las tres partes ya
 * resueltas por el gateway. Lo demás se arma acá: un renombre, una fusión, un
 * cambio de espacio de nombres o de la cabecera son también "algo pasa a ser
 * otra cosa". Una fila anterior a esta vista, sin las partes, conserva su
 * descripción de siempre en la columna del objeto.
 *
 * Args:
 *   change: el cambio.
 *
 * Returns:
 *   Sus partes y su ámbito.
 */
export function rowView(change: HistoryChange): RowView {
  const value = (change.value ?? {}) as Record<string, unknown>;
  const view = axiomView(change);
  const annotations = annotationList(value.annotations);

  // Al axioma solo le cambiaron las anotaciones: se lee el axioma como
  // siempre, y aparte qué anotaciones entraron y cuáles salieron.
  if (value.type === "AxiomAnnotationEdit") {
    return {
      ...view,
      annotations,
      annotationChanges: {
        added: annotationList(value.annotations_added),
        removed: annotationList(value.annotations_removed),
      },
    };
  }
  return annotations.length > 0 ? { ...view, annotations } : view;
}

/** `rowView` sin las anotaciones del axioma: sus tres partes y su ámbito. */
function axiomView(change: HistoryChange): RowView {
  const value = (change.value ?? {}) as Record<string, unknown>;
  const type = String(value.type ?? "");
  // El ámbito de una operación sobre las anotaciones es el de su axioma: el de
  // una declaración anotada sigue siendo la entidad.
  const axiomType = type === "AxiomAnnotationEdit" ? String(value.axiom_type ?? "") : type;
  const sro = value.sro as
    | { subject: AxiomPart | null; relation: AxiomPart; objects: AxiomPart[]; negated?: boolean }
    | undefined;

  if (type === "AnnotationEdit" && sro) {
    return {
      scope: scopeOf(type, sro.subject),
      subject: sro.subject,
      relation: sro.relation,
      objects: [value.after as AxiomPart],
      negated: false,
      before: [value.before as AxiomPart],
    };
  }
  if (sro && sro.relation) {
    return {
      scope: scopeOf(axiomType, sro.subject),
      subject: sro.subject,
      relation: sro.relation,
      objects: sro.objects ?? [],
      negated: Boolean(sro.negated),
      before: null,
    };
  }
  if (type === "Rename" || type === "Merge") {
    return {
      scope: "entity",
      subject: entityOf(String(value.old_iri ?? ""), change.entity_type),
      relation: keyword(type === "Rename" ? "renamedTo" : "mergedInto"),
      objects: [entityOf(String(value.new_iri ?? ""), change.entity_type)],
      negated: false,
      before: null,
    };
  }
  if (type === "NamespaceChange") {
    const renamed = Number(value.renamed ?? 0);
    return {
      // Toca a todas las entidades del espacio a la vez: es del documento.
      scope: "ontology",
      subject: text(String(value.old_namespace ?? ""), "espacio de nombres"),
      relation: keyword("movedTo"),
      objects: [
        text(
          String(value.new_namespace ?? ""),
          `${renamed} ${renamed === 1 ? "entidad renombrada" : "entidades renombradas"}`,
        ),
      ],
      negated: false,
      before: null,
    };
  }
  if (type === "OntologyHeader") {
    const before = String(value.before ?? "");
    const after = String(value.after ?? "");
    return {
      scope: "ontology",
      subject: text("Ontología", "el documento"),
      relation: keyword(`header:${String(value.kind ?? "")}`),
      objects: [text(after || before)],
      negated: false,
      before: before && after ? [text(before)] : null,
    };
  }
  if (change.change_type === "IMPORTED" || change.entity_type === "OntologyFile") {
    // El archivo que cambió de nombre: el de antes es el sujeto y el de ahora,
    // el objeto, como se lee el renombre de una entidad.
    if (change.change_type === "RENAMED") {
      return {
        scope: "ontology",
        subject: text(String(value.from ?? ""), "archivo de ontología"),
        relation: keyword("renamedTo"),
        objects: [text(change.entity_name, "archivo de ontología")],
        negated: false,
        before: null,
      };
    }
    // Lo demás es el archivo entero que entró o salió del proyecto.
    const relation =
      change.change_type === "DELETED"
        ? "deleted"
        : change.change_type === "ADDED"
          ? value.recovered ? "recovered" : "created"
          : "imported";
    return {
      scope: "ontology",
      subject: text(change.entity_name, "archivo de ontología"),
      relation: keyword(relation),
      objects: [],
      negated: false,
      before: null,
    };
  }

  // Una fila guardada antes de esta vista: sin partes, se describe como antes.
  return {
    scope: DOCUMENT_KINDS.includes(change.entity_type)
      ? "ontology"
      : type === "Declaration"
        ? "entity"
        : "axiom",
    subject: change.entity_name.startsWith("http")
      ? entityOf(change.entity_name, change.entity_type)
      : text(change.entity_name),
    relation: keyword("unknown"),
    objects: [text(describeChange(change))],
    negated: false,
    before: null,
  };
}

// ---------------------------------------------------------------------------
// Nombres
// ---------------------------------------------------------------------------

/** Prefijos que se reconocen aunque el documento no los declare. */
const STANDARD_PREFIXES: Record<string, string> = {
  "rdf:": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  "rdfs:": "http://www.w3.org/2000/01/rdf-schema#",
  "owl:": "http://www.w3.org/2002/07/owl#",
  "xsd:": "http://www.w3.org/2001/XMLSchema#",
  "skos:": "http://www.w3.org/2004/02/skos/core#",
  "dc:": "http://purl.org/dc/elements/1.1/",
  "dcterms:": "http://purl.org/dc/terms/",
};

/** Cómo se nombra una IRI en pantalla. */
export type Namer = {
  /** El nombre con el modo "Mostrar como": etiqueta o final de la IRI. */
  nameOf: (iri: string) => string;
  /**
   * La IRI con un prefijo con nombre (`pizza:Food`), o null si el documento no
   * declara ninguno que le sirva y hay que mostrarla entera.
   */
  prefixed: (iri: string) => string | null;
};

/**
 * El nombre corto de una ontología, para usarlo de prefijo: el último tramo de
 * su IRI sin la extensión. `…/pizza.owl` da `pizza`.
 */
function ontologyShortName(ontologyIri: string) {
  const segment = ontologyIri.replace(/[#/]+$/, "").split(/[#/]/).pop() ?? "";
  const name = segment.replace(/\.[A-Za-z0-9]+$/, "").replace(/[^A-Za-z0-9_-]/g, "");
  return name || "onto";
}

function makeNamer(
  names: Record<string, string>,
  prefixes: Record<string, string>,
  ontologyIri: string,
): Namer {
  // El prefijo vacío no se usa: `:prueba` no dice a qué espacio apunta, y era
  // justamente el problema que la IRI con prefijo venía a resolver.
  const known = Object.entries({ ...STANDARD_PREFIXES, ...prefixes })
    .filter(([prefix]) => prefix.replace(/:$/, "") !== "")
    // El más largo primero: el espacio más específico es el que la nombra.
    .sort((a, b) => b[1].length - a[1].length);

  // Las entidades propias se nombran con el nombre de la ontología aunque el
  // documento no les declare un prefijo con nombre: son la mayoría de las
  // filas, y la IRI larga se reserva para lo que viene de otro lado, que es
  // cuando importa distinguirlas. El espacio propio es el de la IRI de la
  // ontología, o el que use el prefijo vacío.
  const own = ontologyShortName(ontologyIri);
  const ownSpaces = [
    ...(ontologyIri ? [`${ontologyIri}#`, `${ontologyIri}/`] : []),
    ...(prefixes[":"] ? [prefixes[":"]] : []),
  ];

  return {
    nameOf: (iri) => names[iri] ?? entityDisplayName(iri),
    prefixed: (iri) => {
      for (const [prefix, namespace] of known) {
        if (namespace && iri.startsWith(namespace) && iri.length > namespace.length) {
          return `${prefix}${iri.slice(namespace.length)}`;
        }
      }
      for (const space of ownSpaces) {
        const rest = iri.slice(space.length);
        if (iri.startsWith(space) && rest && !/[#/]/.test(rest)) {
          return `${own}:${rest}`;
        }
      }
      return null;
    },
  };
}

/**
 * Una IRI larga recortada desde la izquierda, conservando el último tramo.
 *
 * El principio (`https://raw.githubusercontent…`) es el mismo en todas las
 * filas y no distingue nada; lo que identifica es el final: el archivo y el
 * nombre (`…/pizza.owl#DomainConcept`).
 */
export function tailTruncate(iri: string, max = 48) {
  if (iri.length <= max) return iri;
  const cut = iri.lastIndexOf("/", iri.length - 2);
  const tail = cut > 0 ? iri.slice(cut) : iri.slice(-max);
  return tail.length + 1 <= max ? `…${tail}` : `…${iri.slice(-(max - 1))}`;
}

/** Todas las IRIs que nombra un cambio, incluidas las de adentro de una expresión. */
export function mentionedIris(change: HistoryChange): string[] {
  const found = new Set<string>();
  const add = (iri: unknown) => {
    if (typeof iri === "string" && iri.startsWith("http")) found.add(iri);
  };
  for (const match of (change.canonical_axiom ?? "").matchAll(/<(http[^>]+)>/g)) add(match[1]);
  const value = (change.value ?? {}) as Record<string, unknown>;
  add(value.old_iri);
  add(value.new_iri);
  add(change.entity_name);
  for (const key of ["annotations", "annotations_added", "annotations_removed"]) {
    for (const annotation of annotationList(value[key])) {
      add(annotation.property);
      add(annotationValueIri(annotation));
    }
  }
  const view = rowView(change);
  for (const part of [view.subject, view.relation, ...view.objects, ...(view.before ?? [])]) {
    if (!part) continue;
    if (part.kind === "entity" || part.kind === "iri") add(part.iri);
    if (part.kind === "expression") {
      for (const match of part.text.matchAll(/<(http[^>]+)>/g)) add(match[1]);
    }
    if (part.kind === "literal") add(part.datatype);
  }
  return [...found];
}

/**
 * Los prefijos del documento de un guardado, tal como se guardaron con su
 * entrada del historial (`metadata.document`).
 */
export type EntryDocument = {
  /** Nombre de prefijo, con sus dos puntos, a IRI. */
  prefixes: Record<string, string>;
  ontology_iri: string;
};

/**
 * El documento guardado con una entrada del historial, si lo tiene.
 *
 * Las entradas de antes de guardarlo no lo traen: con esas se abrevia solo con
 * los prefijos de la ontología cargada ahora.
 *
 * Args:
 *   metadata: la `metadata` de la entrada, o el `document` que ya la trae
 *     desarmada (el historial de una entidad).
 *
 * Returns:
 *   El documento, o null.
 */
export function documentOf(metadata: unknown): EntryDocument | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = "document" in metadata ? (metadata as { document?: unknown }).document : metadata;
  if (!raw || typeof raw !== "object") return null;
  const { prefixes, ontology_iri: ontologyIri } = raw as Partial<EntryDocument>;
  if (!prefixes && !ontologyIri) return null;
  return {
    prefixes: prefixes && typeof prefixes === "object" ? prefixes : {},
    ontology_iri: typeof ontologyIri === "string" ? ontologyIri : "",
  };
}

/**
 * Los nombres de estas IRIs, como los ve este usuario en el editor.
 *
 * Mientras no llegan —o si el proyecto no tiene la ontología cargada— cada IRI
 * se nombra por su final, que es lo que mostraría el editor sin etiquetas.
 *
 * Los prefijos salen de la ontología cargada ahora. Con `document`, los del
 * guardado van primero: son los que tenía el documento cuando se hizo el
 * cambio, y sirven aunque hoy esté cargada otra ontología.
 *
 * Args:
 *   projectId: el proyecto.
 *   iris: las IRIs a nombrar.
 *   document: los prefijos guardados con la entrada, si los tiene.
 *
 * Returns:
 *   Cómo nombrar cada una.
 */
export function useEntityNames(
  projectId: number,
  iris: string[],
  document: EntryDocument | null = null,
): Namer {
  const key = [...new Set(iris)].sort().join("\n");
  const [data, setData] = useState<{
    names: Record<string, string>;
    prefixes: Record<string, string>;
    ontologyIri: string;
  }>({ names: {}, prefixes: {}, ontologyIri: "" });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetchEntityNames(projectId, key.split("\n"))
      .then((found) => {
        if (cancelled) return;
        // Se acumulan: la pantalla de una operación pide de a páginas.
        setData((previous) => ({
          names: { ...previous.names, ...found.names },
          prefixes: { ...previous.prefixes, ...found.prefixes },
          ontologyIri: found.ontology_iri || previous.ontologyIri,
        }));
      })
      .catch(() => {
        // Sin nombres se ve el final de cada IRI: la tabla sigue sirviendo.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, key]);

  // Por su texto y no por el objeto: quien llama lo arma en cada render, y el
  // nombrador tiene que ser el mismo mientras no cambie lo que dice.
  const documentKey = document ? JSON.stringify(document) : "";

  return useMemo(() => {
    if (!documentKey) return makeNamer(data.names, data.prefixes, data.ontologyIri);
    const saved = JSON.parse(documentKey) as EntryDocument;
    // Los del guardado primero; los de la ontología cargada, de respaldo.
    const prefixes = { ...saved.prefixes };
    for (const [name, iri] of Object.entries(data.prefixes)) {
      if (!(name in prefixes)) prefixes[name] = iri;
    }
    return makeNamer(data.names, prefixes, saved.ontology_iri || data.ontologyIri);
  }, [data, documentKey]);
}
