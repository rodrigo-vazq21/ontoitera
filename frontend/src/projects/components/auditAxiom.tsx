// La tabla de cambios de la auditoría: ámbito, acción, tipo de axioma, sujeto,
// relación y objeto. Los datos —qué es cada parte, cómo se nombra— están en
// `auditAxiomModel.ts`.
import { Fragment, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Search } from "lucide-react";

import type { HistoryChange } from "../api/auditApi";
import { ENTITY_GLYPHS } from "../../components/entityGlyphs";
import type { EntityGlyphKind } from "../../components/entityGlyphs";
import { CHANGE_TONE, changeLabel, isFromEnrichment, shortenAxiomText } from "./auditFormat";
import type { Language } from "../../i18n/LanguageContext";
import { replaceIris } from "../manchester";
import {
  ACTION_SYMBOLS,
  CHANGE_KIND_LABELS,
  ENTITY_KIND_LABELS,
  ENTITY_KIND_LETTERS,
  EXPRESSION_LABELS,
  KEYWORD_LABELS,
  KEYWORD_TERMS,
  RELATION_LABELS,
  SCOPE_LABELS,
  annotationValueIri,
  mentionedIris,
  rowView,
  tailTruncate,
} from "./auditAxiomModel";
import type { AxiomAnnotation, AxiomPart, Namer, RowView } from "./auditAxiomModel";
import { useLanguage } from "../../i18n/LanguageContext";

const AUDIT_TEXT_EN: Record<string, string> = {
  "Ontología": "Ontology", Entidad: "Entity", Axioma: "Axiom", "Axioma general": "General axiom",
  "Declaración": "Declaration", Renombre: "Rename", "Fusión de entidades": "Entity merge",
  "Espacio de nombres": "Namespace", "Cabecera de la ontología": "Ontology header",
  "Anotación": "Annotation", Clase: "Class", "Propiedad de objeto": "Object property",
  "Propiedad de datos": "Data property", "Propiedad de anotación": "Annotation property",
  Individuo: "Individual", "Tipo de dato": "Datatype", "subclase de": "subclass of",
  "equivalente a": "equivalent to", "equivalentes entre sí": "mutually equivalent",
  "disjunta con": "disjoint with", "disjuntas entre sí": "mutually disjoint",
  "unión disjunta de": "disjoint union of", "subpropiedad de": "subproperty of",
  "inversa de": "inverse of", "tiene dominio": "has domain", "tiene rango": "has range",
  "cadena de": "chain of", es: "is", "instancia de": "instance of",
  "mismo individuo que": "same individual as", "mismos individuos": "same individuals",
  "distinto de": "different from", "distintos entre sí": "mutually different",
  "tiene clave": "has key", "declarada como": "declared as", "renombrada a": "renamed to",
  "fusionada en": "merged into", "pasa a": "changes to", importada: "imported",
  creada: "created", eliminada: "deleted", recuperada: "recovered",
  "IRI de la ontología": "Ontology IRI", "IRI de versión": "Version IRI",
  "anotación de la ontología": "ontology annotation", importa: "imports", prefijo: "prefix",
  Funcional: "Functional", "Funcional inversa": "Inverse functional", Transitiva: "Transitive",
  "Simétrica": "Symmetric", "Asimétrica": "Asymmetric", Reflexiva: "Reflexive",
  Irreflexiva: "Irreflexive", "expresión": "expression",
  "expresión de clase (unión)": "class expression (union)",
  "expresión de clase (intersección)": "class expression (intersection)",
  "expresión de clase (complemento)": "class expression (complement)",
  "expresión de clase (enumeración)": "class expression (enumeration)",
  "restricción existencial": "existential restriction", "restricción universal": "universal restriction",
  "restricción de valor": "value restriction", "restricción reflexiva": "self restriction",
  "restricción de cardinalidad": "cardinality restriction", "propiedad inversa": "inverse property",
  "individuo anónimo": "anonymous individual",
};
const auditText = (value: string, language: Language) => language === "en" ? AUDIT_TEXT_EN[value] ?? value : value;

const AXIOM_LABELS_EN: Record<string, string> = {
  OntologyClass: "Class", ObjectProperty: "Object property", DataProperty: "Data property",
  AnnotationProperty: "Annotation property", Datatype: "Datatype", Individual: "Individual",
  SubClassOf: "Inheritance relation", EquivalentClasses: "Equivalent classes",
  DisjointClasses: "Disjoint classes", DisjointUnion: "Disjoint union",
  SubObjectPropertyOf: "Object subproperty", EquivalentObjectProperties: "Equivalent object properties",
  DisjointObjectProperties: "Disjoint object properties", InverseObjectProperties: "Inverse object properties",
  ObjectPropertyDomain: "Object property domain", ObjectPropertyRange: "Object property range",
  FunctionalObjectProperty: "Functional object property", InverseFunctionalObjectProperty: "Inverse functional object property",
  TransitiveObjectProperty: "Transitive object property", SymmetricObjectProperty: "Symmetric object property",
  AsymmetricObjectProperty: "Asymmetric object property", ReflexiveObjectProperty: "Reflexive object property",
  IrreflexiveObjectProperty: "Irreflexive object property", SubDataPropertyOf: "Data subproperty",
  EquivalentDataProperties: "Equivalent data properties", DisjointDataProperties: "Disjoint data properties",
  DataPropertyDomain: "Data property domain", DataPropertyRange: "Data property range",
  FunctionalDataProperty: "Functional data property", SubAnnotationPropertyOf: "Annotation subproperty",
  AnnotationPropertyDomain: "Annotation property domain", AnnotationPropertyRange: "Annotation property range",
  DatatypeDefinition: "Datatype definition", ClassAssertion: "Class membership",
  ObjectPropertyAssertion: "Object assertion", NegativeObjectPropertyAssertion: "Negative object assertion",
  DataPropertyAssertion: "Data assertion", NegativeDataPropertyAssertion: "Negative data assertion",
  AnnotationAssertion: "Annotation", SameIndividual: "Same individuals",
  DifferentIndividuals: "Different individuals", HasKey: "Class key",
  PropertyCharacteristic: "Property characteristic", PropertyChain: "Property chain",
  PropertyDomainRange: "Domain or range", IndividualIdentity: "Individual identity",
  Entity: "Entity", OntologyFile: "Ontology file", OntologyHeader: "Ontology", Axiom: "Axiom",
};

function axiomTypeLabel(change: HistoryChange, language: Language, fallback: string) {
  if (language === "en") {
    return AXIOM_LABELS_EN[change.axiom_type ?? ""] ?? AXIOM_LABELS_EN[change.entity_type] ?? auditText(fallback, language);
  }
  return fallback;
}

/** Qué es un literal: su idioma o su tipo. */
function literalHint(part: { lang?: string; datatype?: string }, namer: Namer) {
  if (part.lang) return `literal · @${part.lang}`;
  const datatype = part.datatype ?? "";
  // Un literal sin tipo declarado es un xsd:string o un rdf:PlainLiteral: no
  // vale la pena decirlo.
  if (!datatype || /#(string|PlainLiteral|langString)$/.test(datatype)) return "literal";
  return `literal · ${namer.prefixed(datatype) ?? tailTruncate(datatype, 32)}`;
}

/** Desde cuántos cambios se ofrece buscar: con menos se leen de un vistazo. */
const SEARCH_FROM = 7;

/**
 * El axioma en sintaxis funcional con las IRIs abreviadas por prefijo.
 *
 * Con las IRIs enteras, dos ya llegaban al borde y una expresión compleja no
 * entraba. Lo que no tiene prefijo queda entera, entre ángulos.
 */
function prefixedFunctional(text: string, namer: Namer) {
  // Sin tocar los literales: su texto es un valor, aunque contenga una IRI.
  return replaceIris(text, (iri, whole) =>
    iri.startsWith("http") ? namer.prefixed(iri) ?? whole : whole,
  );
}

/**
 * El tipo de una entidad, en letras: C, OP, DP, AP, I, DT.
 *
 * El color solo no alcanzaba —no tiene leyenda y no lo distingue todo el
 * mundo—; las letras se leen, y el color queda como refuerzo, el mismo del
 * editor para cada tipo.
 */
function EntityBadge({ kind }: { kind: EntityGlyphKind }) {
  const { language } = useLanguage();
  const { color, tint } = ENTITY_GLYPHS[kind];
  return (
    <abbr
      className="pa-entity-badge"
      style={{ color, background: tint, borderColor: color }}
      title={auditText(ENTITY_KIND_LABELS[kind], language)}
    >
      {ENTITY_KIND_LETTERS[kind]}
    </abbr>
  );
}

/**
 * La IRI de una parte, debajo de su nombre.
 *
 * Con un prefijo (`pizza:Food`) va así: los del documento, o el nombre de la
 * ontología para sus propias entidades. Lo que viene de otro lado va con la IRI
 * recortada desde la izquierda (`…/pizza.owl#Food`), con la completa al pasar
 * el mouse y un botón para copiarla. Un prefijo vacío (`:Food`) no decía de
 * dónde era.
 */
function IriLine({ iri, namer }: { iri: string; namer: Namer }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const prefixed = namer.prefixed(iri);
  if (prefixed) {
    return (
      <small className="pa-part-sub" title={iri}>
        {prefixed}
      </small>
    );
  }
  const copy = () => {
    navigator.clipboard
      .writeText(iri)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        // Sin permiso para el portapapeles queda el tooltip con la IRI entera.
      });
  };
  return (
    <small className="pa-part-sub pa-iri-line" title={iri}>
      <span>{tailTruncate(iri)}</span>
      <button
        className="pa-copy"
        type="button"
        onClick={copy}
        aria-label={copied ? t("IRI copiada", "IRI copied") : t("Copiar la IRI", "Copy IRI")}
        title={copied ? t("Copiada", "Copied") : t("Copiar la IRI", "Copy IRI")}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </small>
  );
}

/**
 * Una parte del axioma: qué es y cómo se llama.
 *
 * Una entidad lleva el dibujo de su tipo, su nombre y debajo la IRI con
 * prefijo, así nunca queda vacía sin explicación. Lo que no es una entidad
 * dice qué es en su lugar: "expresión de clase (unión)", "literal · @en".
 */
export function PartView({ part, namer }: { part: AxiomPart; namer: Namer }) {
  const { language } = useLanguage();
  if (part.kind === "entity" || part.kind === "iri") {
    return (
      <span className="pa-part">
        <span className="pa-part-main">
          {part.kind === "entity" && <EntityBadge kind={part.entityKind} />}
          {namer.nameOf(part.iri)}
        </span>
        <IriLine iri={part.iri} namer={namer} />
      </span>
    );
  }
  if (part.kind === "literal") {
    return (
      <span className="pa-part">
        <span className="pa-part-main pa-part-literal">“{part.value}”</span>
        <small className="pa-part-sub">{literalHint(part, namer)}</small>
      </span>
    );
  }
  if (part.kind === "expression") {
    return (
      <span className="pa-part">
        <code className="pa-part-main pa-part-expression" title={part.text}>
          {shortenAxiomText(part.text, namer.nameOf)}
        </code>
        <small className="pa-part-sub">
          {auditText(EXPRESSION_LABELS[part.exprType ?? ""] ?? "expresión", language)}
        </small>
      </span>
    );
  }
  if (part.kind === "keyword") {
    return (
      <span className="pa-part">
        <span className="pa-part-main">{auditText(KEYWORD_LABELS[part.key] ?? part.key, language)}</span>
        {KEYWORD_TERMS[part.key] && <small className="pa-part-sub">{KEYWORD_TERMS[part.key]}</small>}
      </span>
    );
  }
  return (
    <span className="pa-part">
      <span className="pa-part-main pa-part-text" title={part.text}>
        {part.text}
      </span>
      {part.hint && <small className="pa-part-sub">{part.hint}</small>}
    </span>
  );
}

/** La relación: una palabra, o la propiedad misma en una aserción o una anotación. */
function RelationView({ view, namer }: { view: RowView; namer: Namer }) {
  const { language, t } = useLanguage();
  const { relation, negated } = view;
  if (relation.kind === "keyword") {
    const label = RELATION_LABELS[relation.key] ?? (relation.key === "unknown" ? "—" : relation.key);
    return <span className="pa-relation">{auditText(label, language)}</span>;
  }
  return (
    <span className="pa-relation">
      {negated && <small className="pa-relation-negated">{t("no", "not")}</small>}
      <PartView part={relation} namer={namer} />
    </span>
  );
}

/**
 * Una IRI con su prefijo (`rdfs:label`), o por su nombre si no tiene uno
 * conocido.
 *
 * En una línea no entra el nombre arriba y la IRI abajo, como en las columnas
 * de la tabla, y `label` solo no dice de qué vocabulario es.
 */
function prefixedName(iri: string, namer: Namer) {
  return namer.prefixed(iri) ?? namer.nameOf(iri);
}

/** Una anotación del axioma: la propiedad y su valor, en una línea. */
function AnnotationView({ annotation, namer }: { annotation: AxiomAnnotation; namer: Namer }) {
  const iri = annotationValueIri(annotation);
  return (
    <span className="pa-annotation">
      <span className="pa-annotation-property" title={annotation.property}>
        <EntityBadge kind="annotation" />
        {prefixedName(annotation.property, namer)}
      </span>
      {iri ? (
        <span title={iri}>{prefixedName(iri, namer)}</span>
      ) : (
        <span className="pa-part-literal">
          “{annotation.value}”{annotation.lang && <small>@{annotation.lang}</small>}
        </span>
      )}
    </span>
  );
}

/**
 * Lo que le cambió al "@" de un axioma: las anotaciones que entraron y las que
 * salieron, tachadas. Va debajo del axioma, que se lee como siempre.
 */
function AnnotationChangesView({
  changes,
  namer,
}: {
  changes: NonNullable<RowView["annotationChanges"]>;
  namer: Namer;
}) {
  return (
    <span className="pa-annotation-changes">
      {changes.added.map((annotation, index) => (
        <span key={`+${index}`} className="pa-annotation-change pa-annotation-added">
          <span aria-label="agregada">+</span>
          <AnnotationView annotation={annotation} namer={namer} />
        </span>
      ))}
      {changes.removed.map((annotation, index) => (
        <span key={`-${index}`} className="pa-annotation-change pa-annotation-removed">
          <span aria-label="quitada">−</span>
          <s>
            <AnnotationView annotation={annotation} namer={namer} />
          </s>
        </span>
      ))}
    </span>
  );
}

/** Los objetos; si es una modificación, lo de antes tachado y lo de ahora. */
function ObjectsView({ view, namer }: { view: RowView; namer: Namer }) {
  const { t } = useLanguage();
  if (view.objects.length === 0 && !view.before) return <>—</>;
  const objects = (
    <span className="pa-objects">
      {view.objects.map((part, index) => (
        <PartView key={index} part={part} namer={namer} />
      ))}
    </span>
  );
  if (!view.before) return objects;
  return (
    <span className="pa-modification">
      <span className="pa-modification-before">
        {view.before.map((part, index) => (
          <PartView key={index} part={part} namer={namer} />
        ))}
      </span>
      <span className="pa-transition-arrow" aria-label={t("pasa a", "changes to")}>
        →
      </span>
      {objects}
    </span>
  );
}

/**
 * Una parte en una línea: el nombre, sin la IRI abajo. La IRI va en el `title`.
 *
 * Con `showIri` va la IRI recortada en vez del nombre: un renombre que solo
 * cambió el espacio de nombres tiene el mismo nombre a los dos lados.
 */
function InlinePart({
  part,
  nameOf,
  showIri = false,
}: {
  part: AxiomPart;
  nameOf: (iri: string) => string;
  showIri?: boolean;
}) {
  if (part.kind === "entity" || part.kind === "iri") {
    return showIri ? (
      <code title={part.iri}>{tailTruncate(part.iri)}</code>
    ) : (
      <strong title={part.iri}>{nameOf(part.iri)}</strong>
    );
  }
  if (part.kind === "literal") {
    return (
      <span className="pa-line-literal">
        “{part.value}”{part.lang && <small>@{part.lang}</small>}
      </span>
    );
  }
  if (part.kind === "expression") {
    return <code title={part.text}>{shortenAxiomText(part.text, nameOf)}</code>;
  }
  if (part.kind === "keyword") return <span>{KEYWORD_LABELS[part.key] ?? part.key}</span>;
  return <code title={part.text}>{part.text}</code>;
}

/**
 * Un cambio en una línea, con las mismas palabras que la tabla de la auditoría.
 *
 * Es para los lugares angostos donde la tabla no entra —el historial de una
 * entidad en el editor, la vista previa de una restauración—. Antes ahí se
 * leía el texto Manchester con otros nombres, y el mismo cambio parecía otro
 * según dónde se lo mirara.
 *
 * Args (props):
 *   change: el cambio.
 *   nameOf: cómo nombrar cada IRI, con el modo "Mostrar como".
 *   note: una aclaración al final, como de qué operación fue parte.
 *
 * Returns:
 *   La línea.
 */
export function ChangeLine({
  change,
  nameOf,
  note,
}: {
  change: HistoryChange;
  nameOf: (iri: string) => string;
  note?: string;
}) {
  const { language } = useLanguage();
  const view = rowView(change);
  const symbol = ACTION_SYMBOLS[change.change_type] ?? "•";
  const relation =
    view.relation.kind === "keyword"
      ? RELATION_LABELS[view.relation.key] ?? (view.relation.key === "unknown" ? "" : view.relation.key)
      : null;
  // Un renombre o una fusión con el mismo nombre a los dos lados: lo que
  // cambió está en la IRI, y es eso lo que hay que mostrar.
  const named = (part: AxiomPart | null | undefined) =>
    part && (part.kind === "entity" || part.kind === "iri") ? nameOf(part.iri) : null;
  const showIri =
    view.relation.kind === "keyword" &&
    ["renamedTo", "mergedInto"].includes(view.relation.key) &&
    named(view.subject) !== null &&
    named(view.subject) === named(view.objects[0]);
  const objects = (parts: AxiomPart[]) =>
    parts.map((part, index) => (
      <Fragment key={index}>
        {index > 0 && ", "}
        <InlinePart part={part} nameOf={nameOf} showIri={showIri} />
      </Fragment>
    ));

  return (
    <span className="pa-line" title={String(change.value?.manchester ?? "") || undefined}>
      <span
        className={`pa-line-action pa-action-${CHANGE_TONE[change.change_type] ?? "warning"}`}
        title={changeLabel(change.change_type, language)}
        aria-label={changeLabel(change.change_type, language)}
      >
        {symbol}
      </span>
      <span className="pa-line-text">
        {view.subject && <InlinePart part={view.subject} nameOf={nameOf} showIri={showIri} />}{" "}
        {view.negated && <em>{language === "en" ? "not " : "no "}</em>}
        {relation !== null ? (
          relation && <span className="pa-line-relation">{auditText(relation, language)} </span>
        ) : (
          <>
            <InlinePart part={view.relation} nameOf={nameOf} />{" "}
          </>
        )}
        {view.before && (
          <>
            <s className="pa-line-before">{objects(view.before)}</s> →{" "}
          </>
        )}
        {objects(view.objects)}
        {view.annotationChanges && (
          <small className="pa-line-note">
            {" · @ "}
            {[
              ...view.annotationChanges.added.map((annotation) => `+${nameOf(annotation.property)}`),
              ...view.annotationChanges.removed.map((annotation) => `−${nameOf(annotation.property)}`),
            ].join(", ")}
          </small>
        )}
        {note && <small className="pa-line-note"> · {note}</small>}
      </span>
    </span>
  );
}

/** El texto en el que se busca: nombres, IRIs con y sin prefijo, valores. */
function searchText(change: HistoryChange, view: RowView, namer: Namer) {
  const words: string[] = [
    SCOPE_LABELS[view.scope],
    changeLabel(change.change_type, "es"),
    changeLabel(change.change_type, "en"),
    change.axiom_type_label ?? "",
    change.entity_type_label ?? "",
  ];
  for (const iri of mentionedIris(change)) {
    words.push(iri, namer.nameOf(iri), namer.prefixed(iri) ?? "");
  }
  for (const part of [view.subject, view.relation, ...view.objects, ...(view.before ?? [])]) {
    if (!part) continue;
    if (part.kind === "literal") words.push(part.value);
    if (part.kind === "text") words.push(part.text);
    if (part.kind === "keyword") words.push(KEYWORD_LABELS[part.key] ?? "", RELATION_LABELS[part.key] ?? "");
  }
  return words.join(" ").toLowerCase();
}

/**
 * La tabla de cambios: ámbito, acción, tipo de axioma, sujeto, relación y objeto.
 *
 * Cada fila se puede abrir para ver el axioma tal como es —Manchester y
 * sintaxis funcional—, que es lo que busca quien conoce el estándar y no la
 * vista principal.
 *
 * Args (props):
 *   changes: los cambios a mostrar.
 *   namer: cómo nombrar cada IRI.
 *   searchable: si ofrece buscar entre ellos. La pantalla de una operación
 *     busca del lado del servidor, porque los trae de a páginas.
 *   onOpen: ver los cambios de una operación.
 *   noteOf: una aclaración bajo el tipo de cambio, como de qué operación fue
 *     parte un renombre en el historial de una entidad.
 *   compact: para un lugar angosto como el panel del editor. Acción y tipo van
 *     en una sola columna y no va el ámbito, que al mirar una entidad dice
 *     poco; con las siete columnas el objeto quedaba fuera de la vista.
 *
 * Returns:
 *   La tabla, o un aviso si la búsqueda no deja ninguno.
 */
/** La marca de un cambio que sugirió la API de enriquecimiento. */
function ApiOriginTag() {
  const { t } = useLanguage();
  return (
    <span
      className="pa-origin-api"
      title={t("Sugerido por la API de enriquecimiento", "Suggested by the enrichment API")}
    >
      API
    </span>
  );
}

export function ChangesTable({
  changes,
  namer,
  searchable = false,
  onOpen,
  noteOf,
  compact = false,
}: {
  changes: HistoryChange[];
  namer: Namer;
  searchable?: boolean;
  onOpen?: (change: HistoryChange) => void;
  noteOf?: (change: HistoryChange) => string | undefined;
  compact?: boolean;
}) {
  const { language, t } = useLanguage();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<number>>(new Set());
  // Las filas cuya sintaxis funcional se ve con las IRIs enteras.
  const [fullIris, setFullIris] = useState<Set<number>>(new Set());

  // `useMemo` guarda el resultado y lo recalcula solo si cambia `changes`.
  const rows = useMemo(
    () => changes.map((change, index) => ({ change, index, view: rowView(change) })),
    [changes],
  );
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? rows.filter(({ change, view }) => searchText(change, view, namer).includes(needle))
    : rows;

  const flip = (index: number) => (current: Set<number>) => {
    const next = new Set(current);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  };
  const toggle = (index: number) => setOpen(flip(index));

  return (
    <>
      {searchable && rows.length >= SEARCH_FROM && (
        <div className="pa-changes-search">
          <label className="oe-search">
            <Search aria-hidden="true" />
            <input
              type="text"
              placeholder={t("Buscar una entidad, una IRI o un valor", "Search for an entity, IRI, or value")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("Buscar en los cambios", "Search changes")}
            />
          </label>
          {needle && (
            <small>
              {visible.length} {t("de", "of")} {rows.length}
            </small>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="pa-empty-line pa-operation-status">{t("Ningún cambio coincide con la búsqueda.", "No changes match your search.")}</p>
      ) : (
        <div className="pa-table-scroll">
          <table className={`pa-table pa-axiom-table ${compact ? "is-compact" : ""}`.trim()}>
            {/* Las tres primeras son etiquetas cortas y van fijas y angostas;
                el espacio que queda es para sujeto, relación y objeto, que
                son las que crecen con IRIs y expresiones. */}
            <colgroup>
              {compact ? (
                <col className="pa-col-change" />
              ) : (
                <>
                  <col className="pa-col-scope" />
                  <col className="pa-col-action" />
                  <col className="pa-col-type" />
                </>
              )}
              <col className="pa-col-subject" />
              <col className="pa-col-relation" />
              <col className="pa-col-object" />
              <col className="pa-col-toggle" />
            </colgroup>
            <thead>
              <tr>
                {compact ? (
                  <th>{t("Cambio", "Change")}</th>
                ) : (
                  <>
                    <th>{t("Ámbito", "Scope")}</th>
                    <th>{t("Acción", "Action")}</th>
                    <th>{t("Tipo de cambio", "Change type")}</th>
                  </>
                )}
                <th>{t("Sujeto", "Subject")}</th>
                <th>{t("Relación", "Relation")}</th>
                <th>{t("Objeto", "Object")}</th>
                <th aria-label={t("Vista técnica", "Technical view")} />
              </tr>
            </thead>
            <tbody>
              {visible.map(({ change, index, view }) => {
                const value = (change.value ?? {}) as Record<string, unknown>;
                const manchester = String(value.manchester ?? "");
                const technical = Boolean(manchester || change.canonical_axiom);
                const expanded = open.has(index);
                // Los prefijos salen de la ontología cargada ahora (y de los
                // vocabularios estándar). Si el cambio es de otra, o sus IRIs no
                // tienen prefijo, la versión con prefijos es la misma que la
                // completa: no hay nada que alternar.
                const prefixedAxiom = change.canonical_axiom
                  ? prefixedFunctional(change.canonical_axiom, namer)
                  : "";
                const hasPrefixes = prefixedAxiom !== change.canonical_axiom;
                const children = change.children_count ?? 0;
                const note = noteOf?.(change);
                const action = (
                  <>
                    <span className={`pa-action pa-action-${CHANGE_TONE[change.change_type] ?? "warning"}`}>
                      <span aria-hidden="true">{ACTION_SYMBOLS[change.change_type] ?? "•"}</span>
                      {changeLabel(change.change_type, language)}
                    </span>
                    {isFromEnrichment(change) && (
                      <>
                        {" "}
                        <ApiOriginTag />
                      </>
                    )}
                  </>
                );
                const typeFallback =
                  change.axiom_type_label ||
                  CHANGE_KIND_LABELS[String(value.type ?? "")] ||
                  change.entity_type_label ||
                  change.entity_type;
                const type = axiomTypeLabel(change, language, typeFallback);
                return (
                  <Fragment key={change.id ?? `${change.entity_name}-${index}`}>
                    <tr>
                      {compact ? (
                        <td>
                          {action}
                          <span className="pa-change-type">{type}</span>
                          {note && <small className="pa-type-note">{note}</small>}
                        </td>
                      ) : (
                        <>
                          <td>
                            <span className={`pa-scope pa-scope-${view.scope}`}>
                              {auditText(SCOPE_LABELS[view.scope], language)}
                            </span>
                          </td>
                          <td>{action}</td>
                          <td>
                            {type}
                            {note && <small className="pa-type-note">{note}</small>}
                          </td>
                        </>
                      )}
                      <td>{view.subject ? <PartView part={view.subject} namer={namer} /> : "—"}</td>
                      <td>
                        <RelationView view={view} namer={namer} />
                      </td>
                      <td>
                        <ObjectsView view={view} namer={namer} />
                        {view.annotationChanges ? (
                          <AnnotationChangesView changes={view.annotationChanges} namer={namer} />
                        ) : (
                          (view.annotations?.length ?? 0) > 0 && (
                            <span
                              className="pa-annotation-count"
                              title={(view.annotations ?? [])
                                .map((annotation) => `${prefixedName(annotation.property, namer)}: ${annotation.value}`)
                                .join("\n")}
                            >
                              @ {view.annotations?.length}{" "}
                              {view.annotations?.length === 1
                                ? t("anotación", "annotation")
                                : t("anotaciones", "annotations")}
                            </span>
                          )
                        )}
                        {onOpen && children > 0 && change.id && (
                          <button
                            className="pa-open-operation"
                            type="button"
                            onClick={() => onOpen(change)}
                          >
                            {children === 1 ? t("Ver el cambio", "View change") : `${t("Ver los", "View")} ${children} ${t("cambios", "changes")}`}
                            <ChevronRight aria-hidden="true" />
                          </button>
                        )}
                      </td>
                      <td className="pa-cell-toggle">
                        {technical && (
                          <button
                            className="oe-icon-button"
                            type="button"
                            onClick={() => toggle(index)}
                            aria-expanded={expanded}
                            aria-label={expanded ? t("Ocultar el axioma", "Hide axiom") : t("Ver el axioma en Manchester y funcional", "View axiom in Manchester and functional syntax")}
                            title={expanded ? t("Ocultar el axioma", "Hide axiom") : t("Ver el axioma en Manchester y funcional", "View axiom in Manchester and functional syntax")}
                          >
                            {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                          </button>
                        )}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="pa-tech-row">
                        <td colSpan={compact ? 5 : 7}>
                          <dl className="pa-tech">
                            {/* Primero lo que dice el axioma, que se lee sin saber
                                OWL; después las dos escrituras, juntas. El
                                Manchester no trae el "@", y el funcional lo trae
                                adentro del axioma. */}
                            {(view.annotations?.length ?? 0) > 0 && (
                              <>
                                <dt>{t("Anotaciones del axioma", "Axiom annotations")}</dt>
                                <dd className="pa-tech-annotations">
                                  {view.annotations?.map((annotation, at) => (
                                    <AnnotationView key={at} annotation={annotation} namer={namer} />
                                  ))}
                                </dd>
                              </>
                            )}
                            {manchester && (
                              <>
                                <dt>Manchester</dt>
                                <dd>
                                  <code>{shortenAxiomText(manchester, namer.nameOf)}</code>
                                </dd>
                              </>
                            )}
                            {change.canonical_axiom && (
                              <>
                                <dt>{t("Funcional", "Functional")}</dt>
                                <dd className="pa-tech-functional">
                                  <code>
                                    {fullIris.has(index) || !hasPrefixes
                                      ? change.canonical_axiom
                                      : prefixedAxiom}
                                  </code>
                                  <button
                                    className="pa-link-inline"
                                    type="button"
                                    onClick={() => setFullIris(flip(index))}
                                    disabled={!hasPrefixes}
                                    title={
                                      hasPrefixes
                                        ? undefined
                                        : t(
                                            "Estas IRIs no tienen un prefijo conocido. Los prefijos se toman de la ontología cargada ahora, y este cambio puede ser de otra.",
                                            "These IRIs have no known prefix. Prefixes come from the ontology loaded now, and this change may belong to another one.",
                                          )
                                    }
                                  >
                                    {fullIris.has(index) || !hasPrefixes
                                      ? t("Ver con prefijos", "View with prefixes")
                                      : t("Ver las IRIs completas", "View full IRIs")}
                                  </button>
                                </dd>
                              </>
                            )}
                          </dl>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
