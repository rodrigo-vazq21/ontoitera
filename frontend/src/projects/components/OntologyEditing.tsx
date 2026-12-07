// Conceptos de React de este archivo. Los fundamentos están en
// `projects/hooks/useEditingLock.ts` y el contexto en
// `i18n/LanguageContext.tsx`.
//
// Este archivo define muchos componentes, y `OntologyEditing` es el principal.
// Sus estados guardan lo traído del backend y lo que se está viendo. Lo que
// puede calcularse a partir de ellos no se guarda: se deriva en cada render, o
// con `useMemo` si el cálculo es costoso, porque una ontología puede tener
// decenas de miles de entidades.
//
// `useCallback` mantiene la misma función entre renders: importa cuando esa
// función está en las dependencias de un efecto, o cuando se pasa a un hijo.
// `Fragment` agrupa elementos sin agregar un nodo al DOM, y en una lista admite
// `key`, que React usa para identificar cada elemento entre renders.
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Filter,
  Lock,
  LockOpen,
  MoreHorizontal,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from "lucide-react";
import { connectionLostMessage, englishError } from "../../api/serverErrors";
import type { Project } from "../api/projectsApi";
import { ClassDot } from "../../components/ClassDot";
import { EntityGlyph } from "../../components/EntityGlyph";
import { ENTITY_GLYPHS } from "../../components/entityGlyphs";
import type { EntityGlyphKind } from "../../components/entityGlyphs";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import { JustificationField } from "../../components/JustificationField";
import { Dropdown } from "../../components/Dropdown";
import { FormDialog } from "../../components/FormDialog";
import { OntologySpinner } from "../../components/OntologySpinner";
import { RowMenu } from "../../components/RowMenu";
import { matchesEntity } from "../../components/searchRank";
import { ManchesterInput } from "./ManchesterInput";
import type { EntityKind, ManchesterEntity } from "./ManchesterInput";
import {
  expandManchesterText,
  manchesterNames,
  manchesterProblem,
  replaceIris,
  shortenManchesterText,
} from "../manchester";
import { RenderingSelect } from "../../components/RenderingSelect";
import { useDisplayPreference } from "../../hooks/useDisplayPreference";
import { useLanguage } from "../../i18n/LanguageContext";
import { uiText } from "../../i18n/uiText";
import { entityDisplayName, localName } from "../../ontology/iri";
import { readEditorSnapshot, writeEditorSnapshot } from "../editorSnapshot";
import * as auditApi from "../api/auditApi";
import { ChangesTable } from "./auditAxiom";
import { documentOf, mentionedIris, useEntityNames } from "./auditAxiomModel";
import {
  ExplanationDialog,
  InferredChips,
  InferredField,
  InferredPanel,
  ReasonerControls,
  ReasonerNotices,
  ViewToggle,
} from "./reasoner";
import { useInferredAxioms, useInferredHierarchy, useReasoner } from "./useReasoner";
import * as editorApi from "../api/editorApi";
import * as enrichmentApi from "../api/enrichmentApi";
import { EnrichmentReview } from "./EnrichmentReview";
import { OntologyFilesDialog } from "./OntologyFilesDialog";
import type { OntologyFilesChange } from "./OntologyFilesDialog";
import type {
  AnnotationAssertion,
  ClassDetails,
  ClassExpression,
  IndividualDetails,
  OntologyStructure,
  PropertyDetails,
} from "../api/editorApi";

import type { EditingLock } from "../hooks/useEditingLock";
import { usePulse } from "../hooks/useProjectPulse";
import {
  AXIOM_TYPES,
  AXIOM_TYPE_MAP,
  CATEGORY_DOT_COLOR,
  CATEGORY_FILTER_OPTIONS,
  LIST_FIELD_TYPES,
  mapAxiomsResponse,
  type AxiomCategory,
  type AxiomExample,
} from "../data/axioms";

/** La clase vacía: en la jerarquía inferida, de ella cuelgan las insatisfacibles. */
const OWL_NOTHING = "http://www.w3.org/2002/07/owl#Nothing";

/**
 * Pestaña "Edición" de un proyecto: explorador de clases/propiedades/
 * individuos/anotaciones de la ontología, conectado al backend real
 * (`/api/editor/<project_id>/...`, ver editorApi.ts).
 *
 * La ontología completa (clases, propiedades, individuos y sus relaciones)
 * se trae de una sola vez (`/structure/`) y la mayoría de la UI se deriva de
 * esa foto en el cliente. El dominio/rango/características de cada
 * propiedad no viaja en esa foto (para no sobrecargarla) y se pide aparte,
 * bajo demanda, al seleccionar una propiedad.
 */

const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";

const XSD_DATATYPES: { value: string; label: string }[] = [
  { value: "http://www.w3.org/2001/XMLSchema#string", label: "Texto (string)" },
  { value: "http://www.w3.org/2001/XMLSchema#integer", label: "Entero (integer)" },
  { value: "http://www.w3.org/2001/XMLSchema#decimal", label: "Decimal" },
  { value: "http://www.w3.org/2001/XMLSchema#boolean", label: "Booleano" },
  { value: "http://www.w3.org/2001/XMLSchema#date", label: "Fecha" },
  { value: "http://www.w3.org/2001/XMLSchema#dateTime", label: "Fecha y hora" },
  { value: "http://www.w3.org/2001/XMLSchema#float", label: "Real simple (float)" },
  { value: "http://www.w3.org/2001/XMLSchema#double", label: "Real doble (double)" },
  { value: "http://www.w3.org/2001/XMLSchema#anyURI", label: "IRI (anyURI)" },
];

/** Si una IRI es de un vocabulario estándar —XSD, RDF, RDFS, OWL—: un tipo de
 *  esos lo define el estándar y no se edita. */
function isStandardIri(iri: string) {
  return /^http:\/\/www\.w3\.org\/(2001\/XMLSchema#|1999\/02\/22-rdf-syntax-ns#|2000\/01\/rdf-schema#|2002\/07\/owl#)/.test(
    iri,
  );
}

/** Qué hace cada refactorización, como se lee en el menú y en el diálogo. */
const CLASS_REFACTORS: {
  id: editorApi.ClassRefactor;
  label: string;
  hint: string;
}[] = [
  {
    id: "disjoint_subclasses",
    label: "Hacer disjuntas a sus subclases",
    hint: "Ningún individuo puede pertenecer a dos de sus subclases directas.",
  },
  {
    id: "covering",
    label: "Agregar axioma de cobertura",
    hint: "Todo lo que es de esta clase es de alguna de sus subclases.",
  },
  {
    id: "closure",
    label: "Agregar axiomas de clausura",
    hint:
      "Se crea un axioma «only» con la unión de cada axioma «some».",
  },
  {
    id: "to_defined",
    label: "Convertir en clase definida",
    hint:
      "Sus condiciones necesarias pasan a ser necesarias y suficientes",
  },
  {
    id: "to_primitive",
    label: "Convertir en clase primitiva",
    hint: "Sus condiciones necesarias y suficientes pasan a ser solo necesarias",
  },
];

/**
 * Cómo se nombra una entidad en el modo elegido ("Mostrar como").
 *
 * En un contexto y no como prop: lo necesita la tabla de anotaciones, que está
 * adentro de cinco componentes distintos, y pasarlo por cada uno solo para
 * esto ensuciaba todas las firmas. Sin proveedor, el final de la IRI.
 */
const EntityNameContext = createContext<(iri: string) => string>(localName);

/** Una IRI entre `<…>` dentro de un texto: solo las de verdad, con esquema,
 *  para no tocar un `<b>` o un `<nota>` de un comentario. */
const IRI_IN_TEXT = /<((?:https?|urn|file|ftp):[^<>\s]+)>/g;

/**
 * El texto de una anotación con las IRIs que menciona por su nombre.
 *
 * Un comentario puede citar entidades en sintaxis funcional —el que deja una
 * fusión dice `DisjointClasses(<https://…#PizzaBase>)`—, y leído crudo es una
 * pared de IRIs. Solo cambia lo que se ve: al editar, el texto es el original.
 *
 * Args:
 *   text: el valor de la anotación.
 *   nameOf: cómo nombrar una entidad.
 *
 * Returns:
 *   El texto para mostrar.
 */
function withEntityNames(text: string, nameOf: (iri: string) => string) {
  return text.replace(IRI_IN_TEXT, (_match, iri: string) => nameOf(iri));
}

/** Cómo se nombra cada tipo de propiedad en su panel. */
const PROPERTY_KIND_LABELS = {
  object: "Propiedad de objeto",
  data: "Propiedad de datos",
  annotation: "Propiedad de anotación",
} as const;

/** El tipo de un texto con idioma: `"Anita"@es`. */
const RDF_LANG_STRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** Los tipos que se ofrecen para un valor: los de rango, y el texto con idioma,
 *  que solo tiene sentido como valor. */
const VALUE_DATATYPES = [...XSD_DATATYPES, { value: RDF_LANG_STRING, label: "Texto con idioma" }];

/** Las siete características que OWL 2 define para una propiedad de objeto.
 *
 * Estaban cuatro. Las tres que faltaban no son un detalle: irreflexiva es lo
 * que dice que nada se relaciona consigo mismo —`esPadreDe`—, y reflexiva e
 * inversa funcional cambian lo que un razonador puede deducir. Se podían
 * escribir desde la pestaña de axiomas, pero no desde la propiedad.
 */
const OBJECT_CHARACTERISTICS: { value: string; label: string }[] = [
  { value: "functional", label: "Funcional" },
  { value: "inverse_functional", label: "Inversa funcional" },
  { value: "transitive", label: "Transitiva" },
  { value: "symmetric", label: "Simétrica" },
  { value: "asymmetric", label: "Asimétrica" },
  { value: "reflexive", label: "Reflexiva" },
  { value: "irreflexive", label: "Irreflexiva" },
];

function axiomCategoryLabel(category: AxiomCategory | "all") {
  const english: Record<AxiomCategory | "all", string> = {
    all: "All categories",
    class: "Classes",
    objectProperty: "Object properties",
    dataProperty: "Data properties",
    individual: "Individuals",
    other: "Other",
  };
  const spanish = CATEGORY_FILTER_OPTIONS.find((option) => option.value === category)?.label ?? category;
  return uiText(spanish, english[category]);
}

function axiomFieldLabel(label: string) {
  const english: Record<string, string> = {
    "Clase hija (subclase)": "Child class (subclass)",
    "Clase padre (superclase)": "Parent class (superclass)",
    "Clase A": "Class A",
    "Clase B (equivalente)": "Class B (equivalent)",
    "Clase B (disjunta)": "Class B (disjoint)",
    Clase: "Class",
    "Subclases (unión disjunta)": "Subclasses (disjoint union)",
    "Propiedad hija": "Child property",
    "Propiedad padre": "Parent property",
    "Propiedad A": "Property A",
    "Propiedad B (equivalente)": "Property B (equivalent)",
    "Propiedad B (disjunta)": "Property B (disjoint)",
    Propiedad: "Property",
    "Propiedad inversa": "Inverse property",
    "Dominio (clase)": "Domain (class)",
    "Rango (clase)": "Range (class)",
    "Rango (tipo de dato)": "Range (datatype)",
    Individuo: "Individual",
    "Individuo origen": "Source individual",
    "Individuo destino": "Target individual",
    "Individuo destino (negado)": "Target individual (negated)",
    "Valor literal": "Literal value",
    "Valor literal (negado)": "Literal value (negated)",
    "Individuo A": "Individual A",
    "Individuo B": "Individual B",
    "Individuo B (distinto)": "Individual B (different)",
    "Propiedades clave": "Key properties",
    "Clases equivalentes": "Equivalent classes",
    "Clases disjuntas": "Disjoint classes",
    "Propiedades equivalentes": "Equivalent properties",
    "Propiedades disjuntas": "Disjoint properties",
    "Individuos iguales": "Same individuals",
    "Individuos distintos": "Different individuals",
  };
  return uiText(label, english[label] ?? label);
}

/** Las pestañas del editor.
 *
 * Cada una corresponde a una parte de la ontología, y cada parte se pide al
 * backend por separado: una ontología grande no entra de una.
 */
type EditingSubTab =
  | "ontology"
  | "classes"
  | "properties"
  | "individuals"
  | "datatypes"
  | "annotations"
  | "axioms";

// Las anotaciones no entran acá: se piden paginadas y filtradas por el gateway,
// con su propio efecto, porque traerlas todas son decenas de MB.
type CachedSection = Exclude<editorApi.StructureSection, "annotations">;

// Secciones de la estructura que necesita cada pestaña, además del núcleo, que
// se carga siempre porque el árbol y los selectores de clase están en todas.
//
// No coincide con el nombre de la pestaña: el panel de un individuo ofrece
// agregar aserciones, y para eso necesita los listados de propiedades.
const TAB_SECTIONS: Record<EditingSubTab, CachedSection[]> = {
  // La ficha se pide entera al gateway y no sale de la estructura.
  ontology: [],
  // El panel de una clase ofrece describirla —equivalencias, condiciones,
  // disjunciones—, y eso se escribe nombrando propiedades e individuos. Sin
  // estas dos secciones los desplegables de restricción salen vacíos, y una
  // expresión escrita a mano llega al parser con el nombre corto sin resolver:
  // "hasTopping" no es ninguna entidad que el gateway conozca, y el error que
  // devuelve no tiene nada que ver con lo que el usuario hizo mal.
  classes: ["properties", "individuals"],
  properties: ["properties"],
  individuals: ["individuals", "properties"],
  // Los tipos viajan con las propiedades: son su rango.
  datatypes: ["properties"],
  annotations: [],
  // Los formularios de axiomas ofrecen todas las entidades de la ontología.
  axioms: ["individuals", "properties"],
};

// Cuánto se espera antes de avisar que algo está cargando.
//
// Si la sección está en caché la respuesta es inmediata, y un aviso que
// aparece y desaparece en 20 ms se lee como un parpadeo. Por debajo de este
// umbral no se muestra nada.
const LOADING_HINT_MS = 150;
const LIST_LIMIT = 200;

const ALL_SECTIONS: CachedSection[] = ["core", "individuals", "properties"];

/** Marca una entidad como obsoleta, y una clase obsoleta sale del árbol. */
const OWL_DEPRECATED = "http://www.w3.org/2002/07/owl#deprecated";

const SECTION_FETCHERS: Record<
  CachedSection,
  (projectId: number) => Promise<editorApi.SectionCommon>
> = {
  core: editorApi.fetchOntologyCore,
  individuals: editorApi.fetchOntologyIndividuals,
  properties: editorApi.fetchOntologyProperties,
};

const SUB_TABS: { id: EditingSubTab; label: [string, string]; glyphs?: EntityGlyphKind[] }[] = [
  { id: "ontology", label: ["Ontología", "Ontology"] },
  { id: "classes", label: ["Clases", "Classes"], glyphs: ["class"] },
  // Las tres clases de propiedad: la pestaña las lista a todas.
  { id: "properties", label: ["Propiedades", "Properties"], glyphs: ["object", "data", "annotation"] },
  { id: "individuals", label: ["Individuos", "Individuals"], glyphs: ["individual"] },
  { id: "datatypes", label: ["Tipos de datos", "Datatypes"], glyphs: ["datatype"] },
  { id: "annotations", label: ["Anotaciones", "Annotations"] },
  { id: "axioms", label: ["Axiomas", "Axioms"] },
];

/** El prefijo con el que se arman las IRIs nuevas de esta ontología.
 *
 * Cuando alguien crea una clase escribe solo el nombre; la IRI completa se arma
 * pegándole este prefijo, para que todo lo nuevo quede en el espacio de nombres
 * de la ontología y no suelto.
 *
 * Args:
 *   ontologyIri: la IRI de la ontología abierta.
 *
 * Returns:
 *   El prefijo, terminado en `#` o `/`.
 */
function baseIri(ontologyIri: string | null) {
  if (!ontologyIri) return "";
  return ontologyIri.endsWith("#") || ontologyIri.endsWith("/") ? ontologyIri : `${ontologyIri}#`;
}

/** Si un texto termina con uno de los separadores de una IRI. */
const TRAILING_SEPARATOR = /[#/:]$/;

/**
 * El separador que corresponde cuando no se eligió ninguno: el que trae la
 * IRI de la ontología, o `#` si no trae.
 */
function separatorOf(ontologyIri: string | null): "#" | "/" | ":" {
  const lastChar = ontologyIri?.slice(-1);
  return lastChar === "/" || lastChar === ":" ? lastChar : "#";
}

/**
 * Inicio + separador: lo que va antes del nombre de una entidad nueva.
 *
 * El mismo criterio que el gateway: el inicio pierde el separador con el que
 * termine y lleva el elegido. Sin política, el espacio de la ontología, que
 * es como se nombraba antes de poder configurarlo.
 *
 * Args:
 *   policy: la política, o null si todavía no se leyó.
 *   ontologyIri: la IRI de la ontología abierta.
 *
 * Returns:
 *   El espacio de nombres, o "" si no hay de dónde sacarlo.
 */
function namingNamespace(policy: editorApi.NamingPolicy | null, ontologyIri: string | null) {
  if (!policy || (policy.iri_start === "ontology" && !policy.separator)) {
    return baseIri(ontologyIri);
  }
  const start = policy.iri_start === "specified" ? policy.iri_base.trim() : (ontologyIri ?? "");
  if (!start) return "";
  const separator = policy.separator || separatorOf(start);
  return `${start.replace(TRAILING_SEPARATOR, "")}${separator}`;
}

/** La IRI sin su nombre local: el espacio de nombres donde vive la entidad. */
function namespaceOfIri(iri: string) {
  return iri.slice(0, iri.length - localName(iri).length);
}

// Nombre local válido para una clase/propiedad/individuo nuevo: sin
// espacios ni caracteres que obliguen a percent-encodear la IRI (si se
// permitiera "patata padre", la IRI resultante terminaría mostrándose como
// "patata%20padre" cada vez que se releyera del archivo .owl).
const VALID_LOCAL_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

// Una IRI absoluta: un esquema, dos puntos y el resto, sin espacios ni los
// caracteres que una IRI no admite. El gateway lo verifica igual, pero su mensaje
// está solo en español.
const ABSOLUTE_IRI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|\\^`]+$/;

/** Revisa que un nombre sirva para armar una IRI.
 *
 * Se valida antes de mandarlo: una IRI con espacios o caracteres raros la
 * rechaza el gateway, y es mejor decirlo mientras se escribe.
 *
 * Args:
 *   name: lo que escribió la persona.
 *
 * Returns:
 *   El mensaje del problema, o null si está bien.
 */
function validateLocalName(name: string): string | null {
  if (!VALID_LOCAL_NAME.test(name)) {
    return uiText(
      'El nombre no puede tener espacios ni símbolos raros: empezá con una letra o "_" y seguí solo con letras, números, "_", "-" o ".".',
      'The name cannot contain spaces or special symbols: start with a letter or "_" and continue only with letters, numbers, "_", "-", or ".".',
    );
  }
  return null;
}

/** El nombre legible de un tipo de dato.
 *
 * Los tipos son IRIs de XML Schema (`http://…#string`), y en un formulario
 * tienen que verse como "texto".
 *
 * Args:
 *   iri: la IRI del tipo.
 *
 * Returns:
 *   Su nombre corto.
 */
function datatypeLabel(iri: string, language?: "es" | "en") {
  const option = XSD_DATATYPES.find((d) => d.value === iri);
  if (!option) return prefixedDatatype(iri);
  const english: Record<string, string> = {
    string: "Text (string)",
    integer: "Integer",
    decimal: "Decimal",
    boolean: "Boolean",
    date: "Date",
    dateTime: "Date and time",
    float: "Single-precision number (float)",
    double: "Double-precision number (double)",
    anyURI: "IRI (anyURI)",
  };
  const englishLabel = english[localName(iri)] ?? option.label;
  return language ? (language === "en" ? englishLabel : option.label) : uiText(option.label, englishLabel);
}

function datatypeOptions(options: { value: string; label: string }[], language?: "es" | "en") {
  return options.map((option) => ({
    ...option,
    label:
      option.value === RDF_LANG_STRING
        ? language
          ? language === "en" ? "Language-tagged text" : option.label
          : uiText(option.label, "Language-tagged text")
        : isStandardIri(option.value)
          ? datatypeLabel(option.value, language)
          : option.label,
  }));
}

function characteristicLabel(value: string) {
  const spanish = OBJECT_CHARACTERISTICS.find((option) => option.value === value)?.label ?? value;
  const english: Record<string, string> = {
    functional: "Functional",
    inverse_functional: "Inverse functional",
    transitive: "Transitive",
    symmetric: "Symmetric",
    asymmetric: "Asymmetric",
    reflexive: "Reflexive",
    irreflexive: "Irreflexive",
  };
  return uiText(spanish, english[value] ?? spanish);
}

/** Los vocabularios de los tipos estándar, con el prefijo con que se nombran. */
const STANDARD_PREFIXES: [string, string][] = [
  ["http://www.w3.org/2001/XMLSchema#", "xsd:"],
  ["http://www.w3.org/1999/02/22-rdf-syntax-ns#", "rdf:"],
  ["http://www.w3.org/2000/01/rdf-schema#", "rdfs:"],
  ["http://www.w3.org/2002/07/owl#", "owl:"],
];

/** Un tipo estándar como lo nombra todo el mundo: `xsd:nonNegativeInteger`. */
function prefixedDatatype(iri: string) {
  const vocabulary = STANDARD_PREFIXES.find(([namespace]) => iri.startsWith(namespace));
  return vocabulary ? `${vocabulary[1]}${iri.slice(vocabulary[0].length)}` : localName(iri);
}

/** Identidad estable de una anotación, para marcar cuál está seleccionada.
 *
 * Las anotaciones llegan como objetos nuevos en cada carga de la estructura, así
 * que compararlas con `===` no funciona: hay que comparar por contenido. Se
 * serializa en vez de concatenar para que un valor con separadores adentro no
 * pueda colisionar con otra anotación. */
/**
 * Identifica una anotacion dentro de la lista.
 *
 * Incluye idioma y tipo porque son parte del axioma: sin ellos, un `"Casa"@es`
 * y un `"Casa"@pt` daban la misma clave, y elegir uno seleccionaba al otro.
 */
/** Una clave única para una anotación, para poder listarlas.
 *
 * React necesita identificar cada elemento de una lista para saber cuál es cuál
 * al redibujar. Las anotaciones no traen id propio, así que se arma una con lo
 * que las distingue.
 *
 * Args:
 *   annotation: la anotación.
 *
 * Returns:
 *   Una clave estable.
 */
function annotationKey(annotation: AnnotationAssertion) {
  return JSON.stringify([
    annotation.subject,
    annotation.property,
    annotation.value,
    annotation.lang ?? "",
    annotation.datatype ?? "",
  ]);
}

/** Una IRI mostrada por su nombre corto, con la completa al pasar el mouse.
 *
 * Args (props):
 *   iri: la IRI a mostrar.
 *
 * Returns:
 *   La fila.
 */
function IriRow({ iri, imported = false }: { iri: string; imported?: boolean }) {
  return (
    <p className="oe-iri">
      <span className="oe-iri-label">IRI</span>
      <span className="oe-iri-value">{iri}</span>
      <CopyIriButton iri={iri} label={uiText("Copiar IRI", "Copy IRI")} />
      {imported && <ImportedTag />}
    </p>
  );
}

/**
 * La marca de lo que viene de un import.
 *
 * Se muestra porque es parte de lo que la ontología dice, pero no se edita:
 * vive en otro archivo, y cada guardado escribe solo el que está abierto.
 *
 * Returns:
 *   La etiqueta.
 */
function ImportedTag() {
  return (
    <span
      className="oe-imported-tag"
      title={uiText("Viene de una ontología importada. Se ve, pero se edita en ese archivo.", "Comes from an imported ontology. It is visible here but must be edited in that file.")}
    >
      {uiText("importada", "imported")}
    </span>
  );
}

/** El botón que copia una IRI al portapapeles, con su acuse.
 *
 * Suelto y no dentro de `IriRow` porque la ficha muestra varias IRIs en una
 * lista de definiciones, no en la fila de una entidad.
 *
 * Args (props):
 *   iri: qué se copia.
 *   label: qué dice el botón para el lector de pantalla. Con más de una IRI
 *     en la misma pantalla, "Copiar IRI" no alcanza para saber cuál.
 *
 * Returns:
 *   El botón.
 */
function CopyIriButton({ iri, label }: { iri: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(iri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Portapapeles no disponible: se ignora.
    }
  };

  return (
    <>
      <button className="oe-icon-button" type="button" onClick={handleCopy} aria-label={label}>
        <Copy aria-hidden="true" />
      </button>
      {copied && <span className="oe-iri-copied">{uiText("Copiado", "Copied")}</span>}
    </>
  );
}

/** Formulario inline chico: un input de texto + confirmar/cancelar. Se usa
 * para crear clases, propiedades, individuos, anotaciones y para renombrar. */
/** Un campo de texto que aparece en el lugar, para crear algo rápido.
 *
 * Args (props):
 *   placeholder: qué se espera que escriban.
 *   onSubmit: qué hacer con lo escrito.
 *   onCancel: cerrar sin crear nada.
 *
 * Returns:
 *   El formulario.
 */
/**
 * El pie de un formulario de edición: confirmar y cancelar, en ese orden.
 *
 * Existe para que los formularios del editor terminen todos igual. Antes cada
 * uno resolvía su pie: unos con los dos botones escritos, otros con el de
 * confirmar y una X sin texto al lado del campo. Una X apretada contra un
 * combo no se lee como «cancelar» —parece borrar lo escrito— y además dejaba
 * la acción a la derecha en unas pantallas y abajo en otras.
 *
 * Va siempre en su propio renglón: la hoja le da el ancho completo, así que
 * cae abajo dentro de una pila (`oe-inline-form-stack`) sin que haya que
 * tocar el contenedor. Los formularios que van en diálogo no lo usan: ahí los
 * botones los pone `FormDialog`.
 *
 * Args (props):
 *   submitLabel: qué dice el botón de confirmar. Sin esto solo se dibuja
 *     Cancelar, que es lo que corresponde cuando no hay nada que confirmar
 *     —un formulario que avisa que falta crear algo antes—.
 *   onCancel: cerrar sin hacer nada.
 *   submitDisabled: apaga confirmar; lo que falte, lo sabe cada formulario.
 *   cancelDisabled: apaga cancelar mientras la operación está en curso.
 *
 * Returns:
 *   El pie.
 */
function FormActions({
  submitLabel,
  onCancel,
  submitDisabled = false,
  cancelDisabled = false,
}: {
  submitLabel?: string;
  onCancel: () => void;
  submitDisabled?: boolean;
  cancelDisabled?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className="oe-form-actions">
      {submitLabel !== undefined && (
        <button className="button-primary" type="submit" disabled={submitDisabled}>
          {submitLabel}
        </button>
      )}
      <button className="button-ghost" type="button" onClick={onCancel} disabled={cancelDisabled}>
        {t("Cancelar", "Cancel")}
      </button>
    </div>
  );
}

function InlineTextForm({
  title,
  label,
  hint,
  invalid = false,
  placeholder,
  submitLabel,
  error = null,
  busy = false,
  onSubmit,
  onCancel,
  autoFocus = true,
  initialValue = "",
}: {
  /** El encabezado del diálogo. */
  title: string;
  /** Qué se está escribiendo. Por defecto, lo mismo que el placeholder. */
  label?: string;
  /** Una línea extra debajo del campo, cuando hace falta aclarar algo. */
  hint?: string;
  /** El valor escrito fue rechazado: se marca el campo, sin repetir el
   *  mensaje, que ya está en el aviso del diálogo. */
  invalid?: boolean;
  placeholder: string;
  submitLabel: string;
  error?: string | null;
  busy?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
  autoFocus?: boolean;
  initialValue?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [autoFocus]);

  return (
    <FormDialog
      title={title}
      submitLabel={submitLabel}
      submitDisabled={!value.trim()}
      error={error}
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => onSubmit(value.trim())}
    >
      <label className="oe-form-field">
        <span>{label ?? placeholder}</span>
        <input
          ref={inputRef}
          type="text"
          className={invalid ? "oe-input-invalid" : undefined}
          aria-invalid={invalid || undefined}
          value={value}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {hint && <p className="oe-form-hint">{hint}</p>}
    </FormDialog>
  );
}

/**
 * Alta de una etiqueta desde la pestaña de anotaciones: sobre qué entidad y
 * qué dice, en un mismo diálogo.
 *
 * Antes el sujeto era un campo suelto al lado del diálogo del valor, y quedaba
 * detrás de su fondo: no se lo podía escribir, y el alta no se podía completar.
 * Se elige de la lista en vez de escribir la IRI, como en el resto de las altas.
 *
 * Args (props):
 *   subjects: las entidades que se pueden anotar.
 *   busy: hay una operación en curso.
 *   onSubmit: agregarla, con la IRI elegida y el valor.
 *   onCancel: cerrar sin agregar.
 *
 * Returns:
 *   El diálogo.
 */
function NewGlobalAnnotationForm({
  subjects,
  busy = false,
  onSubmit,
  onCancel,
}: {
  subjects: { value: string; label: string }[];
  busy?: boolean;
  onSubmit: (subject: string, value: string) => void;
  onCancel: () => void;
}) {
  const [subject, setSubject] = useState("");
  const [value, setValue] = useState("");

  return (
    <FormDialog
      title={uiText("Agregar etiqueta", "Add label")}
      submitLabel={uiText("Agregar", "Add")}
      submitDisabled={!subject || !value.trim()}
      busy={busy}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() => onSubmit(subject, value.trim())}
    >
      <label className="oe-form-field">
        <span>{uiText("Entidad", "Entity")}</span>
        <CatalogSelect
          value={subject}
          options={subjects}
          onChange={setSubject}
          placeholder={uiText("Elegí qué se anota", "Choose what to annotate")}
          ariaLabel={uiText("Entidad que se anota", "Annotated entity")}
        />
      </label>
      <label className="oe-form-field">
        <span>{uiText("Valor de rdfs:label", "rdfs:label value")}</span>
        <input
          type="text"
          placeholder={uiText("Cómo se llama", "Label")}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
    </FormDialog>
  );
}

/**
 * Un desplegable para elegir una entidad de la ontología (clases, individuos,
 * propiedades).
 *
 * Es el desplegable de la aplicación: con muchas opciones trae su buscador y
 * dibuja solo las primeras que coinciden, que es lo que hace falta sobre
 * go-basic —52.000 clases—.
 *
 * Args (props):
 *   options: las entidades entre las que elegir.
 *   value: la elegida.
 *   onChange: avisar el cambio.
 *   placeholder: primera opción, para los combos donde no elegir nada es válido.
 *
 * Returns:
 *   El selector.
 */
function CatalogSelect({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}) {
  return (
    <Dropdown
      className="oe-catalog-select"
      value={value}
      options={placeholder !== undefined ? [{ value: "", label: placeholder }, ...options] : options}
      onChange={onChange}
      placeholder={placeholder ?? uiText("Elegí una…", "Choose one…")}
      ariaLabel={ariaLabel}
    />
  );
}

/** Las entidades que coinciden con lo buscado.
 *
 * Con el criterio de `matchesEntity`: el nombre que se ve o el final de la IRI.
 * Uno busca por lo que lee, pero también por el identificador cuando lo conoce.
 * Sin texto, devuelve la lista tal cual, sin copiarla.
 *
 * Args:
 *   iris: las entidades, ya ordenadas.
 *   search: lo escrito en el buscador.
 *   nameOf: con qué texto se nombra cada una.
 *
 * Returns:
 *   Las que coinciden, en el mismo orden.
 */
function filterByName(
  iris: string[],
  search: string,
  nameOf: (iri: string) => string,
): string[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return iris;
  return iris.filter((iri) => matchesEntity(iri, nameOf(iri), needle));
}

/** IRIs ordenadas y con su nombre local, que es la forma que usan los combos. */
/** Convierte una lista de IRIs en opciones para un desplegable.
 *
 * `nameOf` decide cómo se muestra cada una; por defecto, su nombre corto.
 * Pasarle otra función permite mostrar etiquetas en el idioma elegido.
 *
 * Args:
 *   iris: las entidades.
 *   nameOf: cómo nombrar cada una.
 *
 * Returns:
 *   Las opciones, con su valor y su texto.
 */
function toOptions(iris: string[] | undefined, nameOf: (iri: string) => string = localName) {
  return withQualifiers(
    (iris ?? [])
      .map((iri) => ({ value: iri, label: nameOf(iri) }))
      // Por lo que se muestra: ordenar por IRI deja "GO_0000001" antes que
      // "acid phosphatase activity", que no es el orden que el usuario lee.
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
}

/**
 * Marca las opciones cuyo nombre se repite con lo que las distingue.
 *
 * Dos entidades pueden tener la misma etiqueta: en la pizza, FourSeasons y
 * QuattroFormaggi se llaman las dos "QuatroQueijos" en portugués. En un
 * desplegable eran dos opciones idénticas, y elegir una era adivinar. Ahora
 * cada una lleva el final de su IRI, que el desplegable muestra en gris; si
 * también ese se repite —o es el mismo nombre que ya se ve—, la IRI entera.
 *
 * Args:
 *   options: las opciones, con la IRI en `value` y el nombre en `label`.
 *
 * Returns:
 *   Las mismas, en el mismo orden; las de nombre repetido, con `qualifier`.
 */
function withQualifiers<T extends { value: string; label: string }>(
  options: T[],
): (T & { qualifier?: string })[] {
  const byName = new Map<string, number>();
  for (const option of options) {
    byName.set(option.label, (byName.get(option.label) ?? 0) + 1);
  }
  if (options.every((option) => byName.get(option.label) === 1)) return options;

  // El final de la IRI sirve si no lo comparte otra opción del mismo nombre.
  const byLocalName = new Map<string, number>();
  for (const option of options) {
    if ((byName.get(option.label) ?? 0) < 2) continue;
    const key = `${option.label}\n${localName(option.value)}`;
    byLocalName.set(key, (byLocalName.get(key) ?? 0) + 1);
  }
  return options.map((option) => {
    if ((byName.get(option.label) ?? 0) < 2) return option;
    const final = localName(option.value);
    const useful = final !== option.label && byLocalName.get(`${option.label}\n${final}`) === 1;
    return { ...option, qualifier: useful ? final : option.value };
  });
}

/** Un desplegable que aparece en el lugar, para elegir una entidad existente.
 *
 * El par de `InlineTextForm`: ese crea algo nuevo, este elige algo que ya está.
 *
 * Args (props):
 *   options: entre qué elegir.
 *   onSubmit: qué hacer con lo elegido.
 *   onCancel: cerrar sin elegir.
 *
 * Returns:
 *   El formulario.
 */
function InlinePickForm({
  title,
  label,
  options,
  onSubmit,
  onCancel,
  emptyLabel,
  submitLabel = "Vincular",
  busy = false,
}: {
  /** El encabezado del diálogo. */
  title: string;
  /** Qué se está eligiendo. */
  label?: string;
  options: { value: string; label: string }[];
  onSubmit: (value: string) => void;
  onCancel: () => void;
  emptyLabel: string;
  submitLabel?: string;
  busy?: boolean;
}) {
  const [value, setValue] = useState(options[0]?.value ?? "");

  // Sin nada entre qué elegir, el diálogo dice por qué y solo deja cerrar.
  if (options.length === 0) {
    return (
      <FormDialog title={title} onCancel={onCancel} onSubmit={onCancel}>
        <p className="oe-placeholder-note">{emptyLabel}</p>
      </FormDialog>
    );
  }

  // Sobre una ontología con decenas de miles de clases, el desplegable trae su
  // buscador y dibuja solo las primeras que coinciden.
  return (
    <FormDialog
      title={title}
      submitLabel={submitLabel}
      submitDisabled={!value}
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => onSubmit(value)}
    >
      <label className="oe-form-field">
        <span>{label ?? uiText("Elegí una", "Choose one")}</span>
        <Dropdown value={value} options={options} onChange={setValue} ariaLabel={label ?? uiText("Elegí una", "Choose one")} />
      </label>
    </FormDialog>
  );
}

/** Botón de lápiz que se convierte en un InlineTextForm prefilled con el
 * nombre actual. Se usa para renombrar clases, propiedades e individuos. */
/** El control para cambiarle la IRI a una entidad.
 *
 * Renombrar reescribe todo axioma que la mencione, así que no es un cambio
 * local: se hace del lado del gateway, en una sola operación.
 *
 * Args (props):
 *   iri: la entidad a renombrar.
 *   onRename: aplicar el cambio.
 *
 * Returns:
 *   El control.
 */
function RenameControl({
  currentLocalName,
  onRename,
  disabled,
}: {
  currentLocalName: string;
  onRename: (newLocalName: string) => void;
  disabled?: boolean;
}) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <InlineTextForm
        title={uiText("Renombrar", "Rename")}
        label={uiText("Nombre nuevo", "New name")}
        hint={uiText("Se reescribe cada axioma que la mencione. El resto de la IRI no cambia.", "Every axiom that mentions it is rewritten. The rest of the IRI does not change.")}
        placeholder={uiText("Nuevo nombre", "New name")}
        submitLabel={uiText("Renombrar", "Rename")}
        initialValue={currentLocalName}
        onSubmit={(value) => {
          setEditing(false);
          if (value !== currentLocalName) onRename(value);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }

  return (
    <button
      className="button-ghost oe-action-button"
      type="button"
      onClick={() => setEditing(true)}
      disabled={disabled}
    >
      <Pencil aria-hidden="true" />
      {uiText("Renombrar", "Rename")}
    </button>
  );
}

/** Formulario para crear una propiedad de objeto: nombre + dominio/rango
 * (ambos opcionales, eligiendo entre las clases existentes) + características. */
/** El formulario para crear una propiedad de objeto con su dominio y rango.
 *
 * Args (props):
 *   classes: entre qué clases elegir dominio y rango.
 *   onSubmit: crear la propiedad.
 *   onCancel: cerrar.
 *
 * Returns:
 *   El formulario.
 */
function NewObjectPropertyForm({
  error = null,
  busy = false,
  idHint = null,
  classOptions,
  onSubmit,
  onCancel,
}: {
  /** Qué salió mal al intentar crearla, o null. Marca el campo y se muestra. */
  error?: string | null;
  /** Si el proyecto nombra por identificador, qué se le explica a quien crea.
   *  Con esto el campo pide una etiqueta y no un nombre. */
  idHint?: string | null;
  /** Hay una operación en curso: apaga los botones para no mandarla dos veces. */
  busy?: boolean;
  classOptions: { value: string; label: string }[];
  onSubmit: (data: { name: string; domain: string; range: string; characteristics: string[] }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [range, setRange] = useState("");
  const [characteristics, setCharacteristics] = useState<string[]>([]);

  const toggleCharacteristic = (value: string) => {
    setCharacteristics((current) =>
      current.includes(value) ? current.filter((c) => c !== value) : [...current, value],
    );
  };

  return (
    <FormDialog
      title={uiText("Nueva propiedad de objeto", "New object property")}
      submitLabel={uiText("Crear", "Create")}
      submitDisabled={!name.trim()}
      error={error}
      busy={busy}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() => onSubmit({ name: name.trim(), domain, range, characteristics })}
    >
      <label className="oe-form-field">
        <span>{idHint ? uiText("Etiqueta", "Label") : uiText("Nombre", "Name")}</span>
        <input
          type="text"
          className={error ? "oe-input-invalid" : undefined}
          aria-invalid={error ? true : undefined}
          placeholder={idHint ? uiText("Ej.: tiene parte", "E.g.: has part") : uiText("Nombre de la propiedad", "Property name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
      </label>
      {idHint && <p className="oe-form-hint">{idHint}</p>}
      <div className="oe-form-row">
        <label className="oe-form-field">
          <span>{uiText("Dominio", "Domain")}</span>
          <CatalogSelect
            value={domain}
            options={classOptions}
            onChange={setDomain}
            placeholder={uiText("(sin especificar)", "(not specified)")}
          />
        </label>
        <label className="oe-form-field">
          <span>{uiText("Rango", "Range")}</span>
          <CatalogSelect
            value={range}
            options={classOptions}
            onChange={setRange}
            placeholder={uiText("(sin especificar)", "(not specified)")}
          />
        </label>
      </div>
      <fieldset className="oe-characteristics-fieldset">
        <legend>{uiText("Características", "Characteristics")}</legend>
        {OBJECT_CHARACTERISTICS.map((option) => (
          <label key={option.value} className="oe-checkbox-row">
            <input
              type="checkbox"
              checked={characteristics.includes(option.value)}
              onChange={() => toggleCharacteristic(option.value)}
            />
            {characteristicLabel(option.value)}
          </label>
        ))}
      </fieldset>
    </FormDialog>
  );
}

/** Formulario para crear una propiedad de datos: nombre + dominio (clase) +
 * rango (datatype XSD) + si es funcional. */
/** El formulario para crear una propiedad de datos con su tipo.
 *
 * Args (props):
 *   classes: entre qué clases elegir el dominio.
 *   onSubmit: crear la propiedad.
 *   onCancel: cerrar.
 *
 * Returns:
 *   El formulario.
 */
function NewDataPropertyForm({
  error = null,
  busy = false,
  idHint = null,
  classOptions,
  onSubmit,
  onCancel,
}: {
  /** Qué salió mal al intentar crearla, o null. Marca el campo y se muestra. */
  error?: string | null;
  /** Si el proyecto nombra por identificador: el campo pide una etiqueta. */
  idHint?: string | null;
  /** Hay una operación en curso: apaga los botones para no mandarla dos veces. */
  busy?: boolean;
  classOptions: { value: string; label: string }[];
  onSubmit: (data: { name: string; domain: string; range: string; functional: boolean }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [range, setRange] = useState("");
  const [functional, setFunctional] = useState(false);

  return (
    <FormDialog
      title={uiText("Nueva propiedad de datos", "New data property")}
      submitLabel={uiText("Crear", "Create")}
      submitDisabled={!name.trim()}
      error={error}
      busy={busy}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() => onSubmit({ name: name.trim(), domain, range, functional })}
    >
      <label className="oe-form-field">
        <span>{idHint ? uiText("Etiqueta", "Label") : uiText("Nombre", "Name")}</span>
        <input
          type="text"
          className={error ? "oe-input-invalid" : undefined}
          aria-invalid={error ? true : undefined}
          placeholder={idHint ? uiText("Ej.: tiene parte", "E.g.: has part") : uiText("Nombre de la propiedad", "Property name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
      </label>
      {idHint && <p className="oe-form-hint">{idHint}</p>}
      <div className="oe-form-row">
        <label className="oe-form-field">
          <span>{uiText("Dominio", "Domain")}</span>
          <CatalogSelect
            value={domain}
            options={classOptions}
            onChange={setDomain}
            placeholder={uiText("(sin especificar)", "(not specified)")}
          />
        </label>
        <label className="oe-form-field">
          <span>{uiText("Rango (tipo de dato)", "Range (datatype)")}</span>
          <Dropdown
            value={range}
            options={[{ value: "", label: uiText("(sin especificar)", "(not specified)") }, ...datatypeOptions(XSD_DATATYPES)]}
            onChange={setRange}
            ariaLabel={uiText("Rango", "Range")}
          />
        </label>
      </div>
      <label className="oe-checkbox-row">
        <input type="checkbox" checked={functional} onChange={(event) => setFunctional(event.target.checked)} />
        {uiText("Funcional (un solo valor por individuo)", "Functional (one value per individual)")}
      </label>
    </FormDialog>
  );
}

/** Formulario para vincular al individuo seleccionado con otro a través de
 * una propiedad de objeto (ej: "Juan" -[tieneMascota]-> "Firulais"). */
/** El formulario para relacionar dos individuos con una propiedad.
 *
 * Args (props):
 *   properties: las propiedades de objeto disponibles.
 *   individuals: los individuos disponibles.
 *   onSubmit: crear la aserción.
 *   onCancel: cerrar.
 *
 * Returns:
 *   El formulario.
 */
function AddObjectAssertionForm({
  propertyOptions,
  individualOptions,
  onSubmit,
  onCancel,
  busy = false,
  title = uiText("Agregar relación", "Add relationship"),
  error = null,
}: {
  propertyOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
  onSubmit: (property: string, target: string) => void;
  onCancel: () => void;
  busy?: boolean;
  /** El encabezado: la misma forma sirve para afirmar y para negar. */
  title?: string;
  /** Qué falló al intentar. Va adentro porque el aviso de la pantalla queda
   *  detrás del fondo del diálogo. */
  error?: string | null;
}) {
  const [property, setProperty] = useState(propertyOptions[0]?.value ?? "");
  const [target, setTarget] = useState(individualOptions[0]?.value ?? "");

  if (propertyOptions.length === 0 || individualOptions.length === 0) {
    return (
      <FormDialog title={title} onCancel={onCancel} onSubmit={onCancel}>
        <p className="oe-placeholder-note">
          {uiText("Hace falta al menos una propiedad de objeto y otro individuo.", "At least one object property and another individual are required.")}
        </p>
      </FormDialog>
    );
  }

  return (
    <FormDialog
      title={title}
      submitLabel={uiText("Agregar", "Add")}
      busy={busy}
      error={error}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() => onSubmit(property, target)}
    >
      <label className="oe-form-field">
        <span>{uiText("Propiedad", "Property")}</span>
        <Dropdown
          value={property}
          options={propertyOptions}
          onChange={setProperty}
          placeholder={uiText("Elegí una…", "Choose one…")}
          ariaLabel={uiText("Propiedad", "Property")}
        />
      </label>
      <label className="oe-form-field">
        <span>{uiText("Individuo", "Individual")}</span>
        <CatalogSelect
          value={target}
          options={individualOptions}
          onChange={setTarget}
          ariaLabel={uiText("Individuo relacionado", "Related individual")}
        />
      </label>
    </FormDialog>
  );
}

const XSD_BOOLEAN = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_INTEGER = "http://www.w3.org/2001/XMLSchema#integer";
const XSD_DECIMAL = "http://www.w3.org/2001/XMLSchema#decimal";
const XSD_DATE = "http://www.w3.org/2001/XMLSchema#date";
const XSD_DATETIME = "http://www.w3.org/2001/XMLSchema#dateTime";

/** Formulario para asignarle al individuo seleccionado un valor de una
 * propiedad de datos (ej: "Juan" -[edad]-> "30"). El campo de valor se
 * adapta al rango (datatype) de la propiedad elegida: si es xsd:boolean se
 * ofrece un select true/false en vez de dejar escribir cualquier texto. */
/** El formulario para darle un valor a un individuo.
 *
 * El tipo del valor sale del rango de la propiedad elegida, que por eso viaja
 * junto con la estructura y no se pide aparte.
 *
 * Args (props):
 *   properties: las propiedades de datos disponibles.
 *   ranges: el rango de cada una.
 *   onSubmit: crear la aserción.
 *   onCancel: cerrar.
 *
 * Returns:
 *   El formulario.
 */
function AddDataAssertionForm({
  propertyOptions,
  propertyRanges,
  extraDatatypes = [],
  onSubmit,
  onCancel,
  busy = false,
  title = uiText("Agregar valor", "Add value"),
  error = null,
}: {
  propertyOptions: { value: string; label: string }[];
  propertyRanges: Record<string, string>;
  /** Los tipos propios de la ontología, que también se pueden elegir. */
  extraDatatypes?: { value: string; label: string }[];
  onSubmit: (property: string, value: string, type?: editorApi.DataValueType) => void;
  onCancel: () => void;
  busy?: boolean;
  /** El encabezado: la misma forma sirve para afirmar y para negar. */
  title?: string;
  /** Qué falló al intentar. */
  error?: string | null;
}) {
  const [property, setProperty] = useState(propertyOptions[0]?.value ?? "");
  const [value, setValue] = useState("");
  const [lang, setLang] = useState("");
  const initialRange = propertyRanges[propertyOptions[0]?.value ?? ""] ?? "";
  const [datatype, setDatatype] = useState(initialRange || XSD_STRING);
  const [syncedFor, setSyncedFor] = useState(property);

  if (propertyOptions.length === 0) {
    return (
      <FormDialog title={title} onCancel={onCancel} onSubmit={onCancel}>
        <p className="oe-placeholder-note">{uiText("Todavía no hay propiedades de datos creadas.", "There are no data properties yet.")}</p>
      </FormDialog>
    );
  }

  const range = propertyRanges[property] ?? "";

  // Al cambiar de propiedad el tipo vuelve a su rango: es lo que casi siempre
  // se quiere, y el valor cargado deja de tener sentido. Patrón "ajustar
  // estado durante el render".
  if (property !== syncedFor) {
    setSyncedFor(property);
    setDatatype(range || XSD_STRING);
    setValue(range === XSD_BOOLEAN ? "true" : "");
  }

  // Un rango propio —un tipo definido en la ontología— también se ofrece.
  const withOwn = [...datatypeOptions(VALUE_DATATYPES), ...extraDatatypes];
  const datatypes =
    range && !withOwn.some((option) => option.value === range)
      ? [...withOwn, { value: range, label: localName(range) }]
      : withOwn;

  const isBoolean = datatype === XSD_BOOLEAN;
  const isInteger = datatype === XSD_INTEGER;
  const isDecimal = datatype === XSD_DECIMAL;
  const isDate = datatype === XSD_DATE;
  const isDateTime = datatype === XSD_DATETIME;
  const hasLanguage = datatype === RDF_LANG_STRING;

  // El control del navegador da "2024-05-01T10:30", y xsd:dateTime pide los
  // segundos: sin ellos el valor no es válido.
  const finalValue = isDateTime && /T\d{2}:\d{2}$/.test(value.trim()) ? `${value.trim()}:00` : value.trim();

  return (
    <FormDialog
      title={title}
      submitLabel={uiText("Agregar", "Add")}
      submitDisabled={!value.trim() || (hasLanguage && !lang.trim())}
      busy={busy}
      error={error}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() =>
        onSubmit(property, finalValue, {
          datatype: hasLanguage ? "" : datatype,
          lang: hasLanguage ? lang.trim() : "",
        })
      }
    >
      <label className="oe-form-field">
        <span>{uiText("Propiedad", "Property")}</span>
        <Dropdown
          value={property}
          options={propertyOptions}
          onChange={setProperty}
          placeholder={uiText("Elegí una…", "Choose one…")}
          ariaLabel={uiText("Propiedad", "Property")}
        />
      </label>
      <div className="oe-form-row">
        <label className="oe-form-field">
          <span>{uiText("Tipo", "Type")}</span>
          <Dropdown
            value={datatype}
            options={datatypes}
            onChange={(next) => {
              setDatatype(next);
              setValue(next === XSD_BOOLEAN ? "true" : "");
            }}
            ariaLabel={uiText("Tipo", "Type")}
          />
        </label>
        {hasLanguage && (
          <label className="oe-form-field">
            <span>{uiText("Idioma", "Language")}</span>
            <input
              type="text"
              placeholder="es, en…"
              value={lang}
              onChange={(event) => setLang(event.target.value)}
            />
          </label>
        )}
      </div>
      <label className="oe-form-field">
        <span>{uiText("Valor", "Value")}</span>
        {isBoolean ? (
          <Dropdown
            value={value || "true"}
            options={[
              { value: "true", label: "true" },
              { value: "false", label: "false" },
            ]}
            onChange={setValue}
            ariaLabel={uiText("Valor", "Value")}
          />
        ) : (
          <input
            type={isInteger || isDecimal ? "number" : isDate ? "date" : isDateTime ? "datetime-local" : "text"}
            step={isInteger ? "1" : isDecimal ? "any" : isDateTime ? "1" : undefined}
            placeholder={uiText("Valor", "Value")}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </label>
      {range && (
        <p className="oe-form-hint">
          {datatype === range
            ? uiText(
                `El tipo sigue al rango declarado de la propiedad: ${datatypeLabel(range)}.`,
                `The type follows the property's declared range: ${datatypeLabel(range)}.`,
              )
            : uiText(
                `El rango declarado de la propiedad es ${datatypeLabel(range)}; este valor va como ${datatypeLabel(datatype)}.`,
                `The property's declared range is ${datatypeLabel(range)}; this value is stored as ${datatypeLabel(datatype)}.`,
              )}
        </p>
      )}
    </FormDialog>
  );
}

/**
 * Cómo se lee un valor de datos en una fila: el texto y, aparte, su tipo o su
 * idioma. El texto plano no lleva marca: es el caso de siempre.
 *
 * Args (props):
 *   row: el valor.
 *
 * Returns:
 *   El valor.
 */
function DataValue({ row }: { row: editorApi.DataPropertyAssertion }) {
  const marker = row.lang
    ? row.lang
    : row.datatype && row.datatype !== XSD_STRING
      ? datatypeLabel(row.datatype)
      : null;
  return (
    <>
      {row.value}
      {marker && (
        <span className="oe-annotation-lang oe-value-type" title={row.datatype || undefined}>
          {marker}
        </span>
      )}
    </>
  );
}

/**
 * El diálogo de una refactorización de clase: qué entra, qué sale, y aplicar.
 *
 * Se muestra antes de aplicar porque varias cambian lo que la ontología dice
 * de toda una rama: la clausura o convertir en definida alteran qué se puede
 * deducir, y verlo en axiomas es la forma de saber si es lo que se quiere.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   action: cuál.
 *   classIri: la clase.
 *   nameOf: cómo nombrar las entidades en los axiomas.
 *   busy: hay una operación en curso.
 *   onApply: aplicarla; devuelve qué falló, o null.
 *   onClose: cerrar.
 *
 * Returns:
 *   El diálogo.
 */
function ClassRefactorDialog({
  projectId,
  action,
  classIri,
  nameOf,
  busy,
  onApply,
  onClose,
}: {
  projectId: number;
  action: editorApi.ClassRefactor;
  classIri: string;
  nameOf: (iri: string) => string;
  busy: boolean;
  onApply: (properties?: string[]) => Promise<string | null>;
  onClose: () => void;
}) {
  const meta = CLASS_REFACTORS.find((refactor) => refactor.id === action) ?? CLASS_REFACTORS[0];
  const metaEnglish: Record<editorApi.ClassRefactor, { label: string; hint: string }> = {
    disjoint_subclasses: {
      label: "Make its subclasses disjoint",
      hint: "No individual can belong to two of its direct subclasses.",
    },
    covering: {
      label: "Add covering axiom",
      hint: "Every instance of this class belongs to one of its subclasses.",
    },
    closure: {
      label: "Add closure axioms",
      hint: "Creates an ‘only’ axiom with the union of the fillers in each ‘some’ axiom.",
    },
    to_defined: {
      label: "Convert to defined class",
      hint: "Its necessary conditions become necessary and sufficient.",
    },
    to_primitive: {
      label: "Convert to primitive class",
      hint: "Its necessary and sufficient conditions become necessary only.",
    },
  };
  const [plan, setPlan] = useState<editorApi.RefactorPlan | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Para la clausura: cuáles cerrar. Null es todas, hasta que se toque una.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // "Todas" y "ninguna" tienen que dar claves distintas: con las dos vacías,
  // desmarcar la última casilla no volvía a pedir la vista previa y el
  // diálogo seguía mostrando lo de antes.
  const key = chosen === null ? "*" : `=${chosen.join(",")}`;
  useEffect(() => {
    let cancelled = false;
    editorApi
      .previewClassRefactor(projectId, action, classIri, chosen ?? undefined)
      .then((response) => {
        if (!cancelled) {
          setPlan(response);
          setFailure(null);
        }
      })
      .catch((problem: unknown) => {
        if (!cancelled) {
          setFailure(
            uiText(problem instanceof Error ? problem.message : "No se pudo armar.", englishError(problem, "The preview could not be prepared.")),
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // `chosen` entra por su clave: un arreglo nuevo con lo mismo no vuelve a pedir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, action, classIri, key]);

  const display = (text: string) => shortenManchesterText(text, nameOf, { quote: true });
  const candidates = plan?.candidates ?? [];
  const checked = chosen ?? candidates.map((candidate) => candidate.property);
  const nothingToChange = plan !== null && plan.add.length === 0 && plan.remove.length === 0;

  return (
    <FormDialog
      title={uiText(meta.label, metaEnglish[action].label)}
      subtitle={nameOf(classIri)}
      submitLabel={uiText("Aplicar", "Apply")}
      submitDisabled={!plan || nothingToChange || failure !== null}
      busy={busy}
      error={error}
      cardClassName="modal-card-wide"
      onCancel={onClose}
      onSubmit={async () => {
        const problem = await onApply(action === "closure" ? checked : undefined);
        if (problem) setError(problem);
        else onClose();
      }}
    >
      <p className="oe-form-hint">{uiText(meta.hint, metaEnglish[action].hint)}</p>

      {failure ? (
        <p className="oe-placeholder-note">{failure}</p>
      ) : !plan ? (
        <p className="oe-placeholder-note">
          <OntologySpinner size="small" /> {uiText("Armando…", "Preparing…")}
        </p>
      ) : (
        <>
          {action === "closure" && candidates.length > 0 && (
            <fieldset className="oe-naming-group">
              <legend>{uiText("Propiedades a cerrar", "Properties to close")}</legend>
              {candidates.map((candidate) => (
                <label className="oe-checkbox-row oe-naming-option" key={candidate.property}>
                  <input
                    type="checkbox"
                    checked={checked.includes(candidate.property)}
                    onChange={(event) =>
                      setChosen(
                        event.target.checked
                          ? [...checked, candidate.property]
                          : checked.filter((iri) => iri !== candidate.property),
                      )
                    }
                  />
                  <span className="oe-naming-option-text">
                    {nameOf(candidate.property)}
                    <span className="oe-naming-option-detail">
                      some {candidate.fillers.map(display).join(", some ")}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {nothingToChange ? (
            <p className="oe-placeholder-note">{uiText("No hay nada que cambiar.", "There is nothing to change.")}</p>
          ) : (
            <>
              {plan.add.length > 0 && (
                <div className="oe-refactor-list">
                  <span className="oe-refactor-label oe-refactor-add">{uiText("Se agrega", "Added")}</span>
                  {plan.add.map((axiom) => (
                    <code key={axiom}>{display(axiom)}</code>
                  ))}
                </div>
              )}
              {plan.remove.length > 0 && (
                <div className="oe-refactor-list">
                  <span className="oe-refactor-label oe-refactor-remove">{uiText("Se quita", "Removed")}</span>
                  {plan.remove.map((axiom) => (
                    <code key={axiom}>{display(axiom)}</code>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </FormDialog>
  );
}

/**
 * Los espacios de nombres de las entidades propias, en la ficha.
 *
 * Mudar uno es renombrar cada entidad que tiene: lo que en Protégé es
 * "Change entity IRIs". Se ve cuántas entidades tiene cada espacio antes de
 * mudarlo, porque es una operación sobre toda la ontología.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   refreshTick: cambia con cada edición, para volver a contar.
 *   canEdit, busy: permiso y operación en curso.
 *   onChange: mudar un espacio; recibe el error si falla.
 *
 * Returns:
 *   La tarjeta.
 */
function NamespacesCard({
  projectId,
  refreshTick,
  canEdit,
  busy,
  onChange,
}: {
  projectId: number;
  refreshTick: number;
  canEdit: boolean;
  busy: boolean;
  onChange: (
    oldNamespace: string,
    newNamespace: string,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
}) {
  const [rows, setRows] = useState<{ namespace: string; count: number }[]>([]);
  const [moving, setMoving] = useState<{ namespace: string; count: number } | null>(null);
  const [newNamespace, setNewNamespace] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchNamespaces(projectId)
      .then((found) => {
        if (!cancelled) setRows(found);
      })
      .catch(() => {
        // Un bloque accesorio: sin él la ficha se ve igual.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshTick]);

  if (rows.length === 0) return null;

  const close = () => {
    setMoving(null);
    setError(null);
  };

  return (
    <section className="oe-overview-card">
      <SectionHead title={uiText("Espacios de nombres", "Namespaces")} count={rows.length} />
      <p className="oe-form-hint">{uiText("Dónde viven las entidades propias, y cuántas hay en cada uno.", "Where local entities live and how many each namespace contains.")}</p>

      {moving && (
        <FormDialog
          title={uiText("Cambiar espacio de nombres", "Change namespace")}
          subtitle={`${moving.count.toLocaleString(uiText("es", "en"))} ${uiText(moving.count === 1 ? "entidad" : "entidades", moving.count === 1 ? "entity" : "entities")}`}
          submitLabel={uiText("Cambiar", "Change")}
          submitDisabled={!newNamespace.trim() || newNamespace.trim() === moving.namespace}
          busy={busy}
          error={error}
          cardClassName="modal-card-role"
          onCancel={close}
          onSubmit={async () => {
            if (await onChange(moving.namespace, newNamespace.trim(), setError)) close();
          }}
        >
          <label className="oe-form-field">
            <span>{uiText("Actual", "Current")}</span>
            <input type="text" value={moving.namespace} readOnly />
          </label>
          <label className="oe-form-field">
            <span>{uiText("Nuevo", "New")}</span>
            <input
              type="text"
              value={newNamespace}
              onChange={(event) => setNewNamespace(event.target.value)}
              spellCheck={false}
              autoFocus
            />
          </label>
          <p className="oe-form-hint">
            {uiText(
              "Se renombra cada entidad propia de este espacio, y los prefijos que lo abreviaban pasan al nuevo. Si alguna IRI nueva ya existe, no se cambia nada.",
              "Every local entity in this namespace is renamed, and prefixes that abbreviated it are moved to the new one. If any new IRI already exists, nothing is changed.",
            )}
          </p>
        </FormDialog>
      )}

      <div className="oe-bound-list">
        {rows.map((row) => (
          <div className="oe-bound-row" key={row.namespace}>
            <span className="oe-import-main">
              <span className="oe-bound-value" title={row.namespace}>
                {row.namespace}
              </span>
              <span className="oe-import-source">
                {row.count.toLocaleString(uiText("es", "en"))} {uiText(row.count === 1 ? "entidad" : "entidades", row.count === 1 ? "entity" : "entities")}
              </span>
            </span>
            {canEdit && (
              <RowMenu
                label={`${uiText("Opciones del espacio", "Namespace options")}: ${row.namespace}`}
                disabled={busy}
                items={[
                  {
                    label: uiText("Cambiar…", "Change…"),
                    onSelect: () => {
                      setMoving(row);
                      setNewNamespace(row.namespace);
                      setError(null);
                    },
                  },
                ]}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Las definiciones de un tipo de dato, en su panel.
 *
 * Un tipo propio se define como un rango de datos: un tipo con facetas
 * —`xsd:integer[>= 18]`—, una enumeración —`{"rojo", "verde"}`— o una
 * combinación. Es la pestaña de datatypes de Protégé.
 *
 * Args (props):
 *   definitions: las que tiene.
 *   entities: lo que se puede nombrar al escribir una, para el autocompletado.
 *   nameOf: cómo nombrar las entidades de una definición.
 *   canEdit, busy: permiso y operación en curso.
 *   onAdd: agregar una, ya expandida; devuelve qué falló, o null.
 *   onRemove: quitar una, por su texto tal como llegó.
 *
 * Returns:
 *   La sección.
 */
function DatatypeDefinitionSection({
  definitions,
  entities,
  nameOf,
  canEdit,
  busy,
  onAdd,
  onRemove,
}: {
  definitions: editorApi.DatatypeDefinition[];
  entities: ManchesterEntity[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onAdd: (expression: string) => Promise<string | null>;
  onRemove: (expression: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setText(null);
    setError(null);
  };

  return (
    <div className="oe-section">
      <SectionHead
        title={uiText("Definición", "Definition")}
        count={definitions.length}
        action={
          canEdit && text === null
            ? { label: uiText("Agregar definición", "Add definition"), onSelect: () => setText(""), disabled: busy }
            : null
        }
      />
      <p className="oe-form-hint">{uiText("Qué valores son de este tipo.", "Which values belong to this datatype.")}</p>

      {text !== null && (
        <FormDialog
          title={uiText("Agregar definición", "Add definition")}
          submitLabel={uiText("Agregar", "Add")}
          submitDisabled={!text.trim()}
          busy={busy}
          error={error}
          cardClassName="modal-card-role"
          onCancel={close}
          onSubmit={async () => {
            const typed = text.trim();
            // Lo que se ve en lo escrito se dice antes de mandar, con las
            // palabras de quien lo escribió.
            const problem =
              manchesterProblem(typed, entities, { expressionOnly: true }) ??
              (await onAdd(expandManchesterText(typed, entities)));
            if (problem) setError(problem);
            else close();
          }}
        >
          <label className="oe-form-field">
            <span>{uiText("Rango de datos (Manchester)", "Data range (Manchester)")}</span>
            <ManchesterInput
              value={text}
              onChange={setText}
              entities={entities}
              rows={2}
              placeholder="xsd:integer[>= 18]"
              autoFocus
            />
          </label>
          <div className="oe-form-hint oe-datatype-examples">
            <span>{uiText("Ejemplos:", "Examples:")}</span>
            <code>xsd:integer[&gt;= 0, &lt;= 150]</code>
            <code>xsd:string[pattern &quot;[A-Z]{"{3}"}&quot;]</code>
            <code>{'{"rojo", "verde", "azul"}'}</code>
            <code>xsd:decimal or xsd:integer</code>
          </div>
        </FormDialog>
      )}

      {definitions.length === 0 ? (
        <p className="oe-placeholder-note">
          {uiText(
            canEdit ? "Sin definición: vale cualquier valor." : "Sin definición.",
            canEdit ? "No definition: any value is allowed." : "No definition.",
          )}
        </p>
      ) : (
        <div className="oe-bound-list">
          {definitions.map((row) => (
            <div className="oe-bound-row" key={row.expression}>
              <code className="oe-bound-value oe-description-expression" title={row.expression}>
                {shortenManchesterText(row.expression, nameOf, { quote: true })}
              </code>
              {row.imported && <ImportedTag />}
              {canEdit && row.removable && (
                <RowMenu
                  label={uiText("Opciones de la definición", "Definition options")}
                  disabled={busy}
                  items={[{ label: uiText("Eliminar", "Delete"), danger: true, onSelect: () => onRemove(row.expression) }]}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Las cadenas de una propiedad de objeto, en su panel.
 *
 * `tieneMadre ∘ tieneHermano` implica `tieneTia`: seguir esas propiedades una
 * tras otra lleva a lo mismo que esta. Es la sección "SubProperty Of (Chain)"
 * de Protégé. Se escribía desde la pestaña Axiomas, pero no se veía donde se
 * está mirando la propiedad.
 *
 * Args (props):
 *   property: la propiedad implicada.
 *   chains: sus cadenas.
 *   options: las propiedades de objeto, para armar una nueva.
 *   nameOf: cómo nombrar una propiedad.
 *   canEdit, busy: permiso y operación en curso.
 *   onAdd: agregar una cadena; devuelve qué falló, o null.
 *   onRemove: quitar una.
 *
 * Returns:
 *   La sección.
 */
function PropertyChainSection({
  property,
  chains,
  options,
  nameOf,
  canEdit,
  busy,
  onAdd,
  onRemove,
}: {
  property: string;
  chains: editorApi.PropertyChain[];
  options: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onAdd: (chain: string[]) => Promise<string | null>;
  onRemove: (chain: string[]) => void;
}) {
  const [links, setLinks] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Una sección vacía que además no se puede editar no aporta nada.
  if (chains.length === 0 && !canEdit) return null;

  const close = () => {
    setLinks(null);
    setError(null);
  };
  const change = (index: number, value: string) =>
    setLinks((previous) =>
      previous ? previous.map((current, i) => (i === index ? value : current)) : previous,
    );
  const display = (chain: string[]) => chain.map((iri) => nameOf(iri)).join(" ∘ ");

  return (
    <div className="oe-section">
      <SectionHead
        title={uiText("Cadenas de propiedades", "Property chains")}
        count={chains.length}
        action={
          canEdit && links === null
            ? { label: uiText("Agregar cadena", "Add chain"), onSelect: () => setLinks(["", ""]), disabled: busy }
            : null
        }
      />
      <p className="oe-form-hint">
        {uiText("Seguir estas propiedades una tras otra lleva a lo mismo que", "Following these properties in sequence is equivalent to")} {nameOf(property)}.
      </p>

      {links !== null && (
        <FormDialog
          title={uiText("Agregar cadena", "Add chain")}
          subtitle={`${uiText("Implica", "Implies")} ${nameOf(property)}`}
          submitLabel={uiText("Agregar", "Add")}
          submitDisabled={links.some((link) => !link)}
          busy={busy}
          error={error}
          cardClassName="modal-card-role"
          onCancel={close}
          onSubmit={async () => {
            const failure = await onAdd(links);
            if (failure) setError(failure);
            else close();
          }}
        >
          <p className="oe-form-hint">
            {uiText(
              "En orden: la primera sale del individuo de partida, y cada una sigue desde donde llegó la anterior. Por ejemplo, tieneMadre ∘ tieneHermano implica tieneTia.",
              "In order: the first property starts at the source individual and each next property continues where the previous one ended. For example, hasMother ∘ hasBrother implies hasAunt.",
            )}
          </p>
          {links.map((link, index) => (
            <div className="oe-chain-link" key={index}>
              <span className="oe-chain-step">{index + 1}</span>
              <label className="oe-form-field">
                <CatalogSelect
                  value={link}
                  options={options}
                  onChange={(value) => change(index, value)}
                  ariaLabel={`${uiText("Propiedad", "Property")} ${index + 1} ${uiText("de la cadena", "in the chain")}`}
                  placeholder={uiText("Elegí una propiedad", "Choose a property")}
                />
              </label>
              {links.length > 2 && (
                <button
                  className="oe-chip-remove"
                  type="button"
                  onClick={() =>
                    setLinks((previous) => previous?.filter((_, i) => i !== index) ?? null)
                  }
                  aria-label={`${uiText("Quitar la propiedad", "Remove property")} ${index + 1}`}
                  title={`${uiText("Quitar la propiedad", "Remove property")} ${index + 1}`}
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          <button
            className="oe-link"
            type="button"
            onClick={() => setLinks((previous) => (previous ? [...previous, ""] : previous))}
          >
            <Plus aria-hidden="true" />
            {uiText("Agregar otra propiedad a la cadena", "Add another property to the chain")}
          </button>
          {links.every(Boolean) && (
            <p className="oe-naming-preview">
              <code>
                {display(links)} → {nameOf(property)}
              </code>
            </p>
          )}
        </FormDialog>
      )}

      {chains.length === 0 ? (
        <p className="oe-placeholder-note">{uiText("(sin cadenas)", "(no chains)")}</p>
      ) : (
        <div className="oe-bound-list">
          {chains.map((row) => (
            <div className="oe-bound-row" key={row.chain.join(" ")}>
              <span className="oe-bound-value" title={row.chain.join(" ∘ ")}>
                {display(row.chain)}
              </span>
              {row.imported && <ImportedTag />}
              {canEdit && row.removable && (
                <RowMenu
                  label={`${uiText("Opciones de la cadena", "Chain options")} ${display(row.chain)}`}
                  disabled={busy}
                  items={[{ label: uiText("Eliminar", "Delete"), danger: true, onSelect: () => onRemove(row.chain) }]}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Un nodo del árbol de clases, con sus hijos.
 *
 * Es **recursivo**: se dibuja a sí mismo para cada hijo. Así el árbol sale de
 * una función corta en vez de un recorrido explícito, y funciona a cualquier
 * profundidad.
 *
 * Los hijos se dibujan solo si el nodo está expandido: una ontología grande
 * tiene decenas de miles de clases, y dibujarlas todas colgaría la pestaña.
 *
 * Args (props):
 *   iri: la clase de este nodo.
 *   children: sus subclases.
 *   expanded: si está desplegado.
 *   onToggle: desplegar o plegar.
 *   onSelect: seleccionarla.
 *
 * Returns:
 *   El nodo y, si está expandido, sus hijos.
 */
/** Marca de una entidad que propuso la API de enriquecimiento (sin guardar). */
function ApiTag() {
  const { t } = useLanguage();
  return (
    <span
      className="oe-tree-tag oe-tree-tag-api"
      title={t(
        "Sugerida por la API de enriquecimiento: todavía no se guardó. Revisala en el panel de sugerencias.",
        "Suggested by the enrichment API: not saved yet. Review it in the suggestions panel.",
      )}
    >
      API
    </span>
  );
}

/** Los nodos de primer nivel no vienen de ningún lado. Constante para no crear
 * un array nuevo en cada render del árbol. */
const EMPTY_ANCESTORS: string[] = [];

/**
 * El círculo que precede a cada clase del árbol.
 *
 * Con `defined`, lleva las barras de equivalencia adentro, como en Protégé: la
 * clase no cuelga de su padre por un axioma `SubClassOf` sino por su propia
 * definición. Va dibujado y no como carácter suelto para que el símbolo quede
 * contenido en el círculo y ocupe lo mismo en los dos casos, y así los nombres
 * del árbol siguen alineados.
 */
function EntityTreeNode({
  iri,
  depth,
  childrenById,
  derivedEdges,
  glyph,
  ancestors,
  expanded,
  onToggle,
  selectedId,
  onSelect,
  nameOf,
  importedIds,
  unsatisfiable,
  isInferredEdge,
  suggestedByApi,
  searchMatches,
}: {
  iri: string;
  depth: number;
  childrenById: Map<string, string[]>;
  /** Entidades que propuso la API de enriquecimiento y siguen sin guardar. */
  suggestedByApi?: Set<string>;
  /** Coincidencias directas. Los demás nodos visibles son ancestros de contexto. */
  searchMatches?: Set<string>;
  /** Las que vienen de un import: se dibujan apagadas. */
  importedIds?: Set<string>;
  /** Las que el razonador encontró insatisfacibles: llevan su marca. */
  unsatisfiable?: Set<string>;
  /** En la jerarquía inferida, si la arista desde el padre la aporta el
   *  razonador. Sin padre, la clase es una raíz. */
  isInferredEdge?: (parent: string | undefined, iri: string) => boolean;
  /** Aristas `padre>hijo` que salen de una equivalencia y no de un SubClassOf.
   *  Solo las clases las tienen: una jerarquía de propiedades sale siempre de
   *  un `SubPropertyOf` escrito. */
  derivedEdges?: Set<string>;
  /** El dibujo de otro tipo de entidad, en lugar del círculo de clase: el
   *  árbol de propiedades usa el mismo nodo. */
  glyph?: EntityGlyphKind;
  /** Las clases por las que se viene bajando, para no repetirlas en un ciclo. */
  ancestors: string[];
  expanded: Set<string>;
  onToggle: (id: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Nombre a mostrar: la etiqueta si la hay, el final de la IRI si no. */
  nameOf: (iri: string) => string;
}) {
  // Una clase que ya es ancestro no se vuelve a dibujar: dos clases definidas
  // una en términos de la otra son subclase mutua, y sin esto la rama se
  // expandiría sin fin. Es lo que hace Protégé: al expandir la segunda vez, la
  // clase por la que se venía ya no aparece y la rama termina.
  const children = (childrenById.get(iri) ?? []).filter(
    (child) => !ancestors.includes(child),
  );
  const hasChildren = children.length > 0;
  const isOpen = expanded.has(iri);
  const parent = ancestors[ancestors.length - 1];
  const isDerived =
    parent !== undefined && (derivedEdges?.has(`${parent}>${iri}`) ?? false);
  const isUnsatisfiable = unsatisfiable?.has(iri) ?? false;
  const inferredHere = isInferredEdge?.(parent, iri) ?? false;

  return (
    <>
      <div
        className={[
          "oe-tree-row",
          selectedId === iri ? "oe-tree-row-active" : "",
          inferredHere ? "oe-tree-row-inferred" : "",
          isUnsatisfiable ? "oe-tree-row-unsatisfiable" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ paddingLeft: 12 + depth * 20 }}
      >
        <button
          className="oe-tree-toggle"
          type="button"
          onClick={() => hasChildren && onToggle(iri)}
          aria-label={hasChildren ? (isOpen ? uiText("Contraer", "Collapse") : uiText("Expandir", "Expand")) : undefined}
          tabIndex={hasChildren ? 0 : -1}
        >
          {hasChildren ? isOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" /> : null}
        </button>
        <button
          className={`oe-tree-label ${importedIds?.has(iri) ? "oe-tree-label-imported" : ""}`}
          type="button"
          onClick={() => onSelect(iri)}
          // El nombre primero: en un árbol angosto es lo que se corta.
          title={`${nameOf(iri)}\n${iri}${
            importedIds?.has(iri) ? `\n${uiText("Viene de una ontología importada", "Comes from an imported ontology")}` : ""
          }`}
        >
          {glyph ? (
            <EntityGlyph kind={glyph} />
          ) : (
            <ClassDot
              defined={isDerived}
              color={ENTITY_GLYPHS.class.color}
              title={
                isDerived
                  ? `${uiText("Hereda de", "Inherits from")} ${nameOf(parent)} ${uiText("por su definición, no por un axioma SubClassOf", "through its definition, not through a SubClassOf axiom")}`
                  : undefined
              }
            />
          )}
          {/* En su propio span para que lo que se corte sea el nombre y no
              las marcas de al lado. */}
          <span className="oe-tree-name">{nameOf(iri)}</span>
          {isUnsatisfiable && (
            <span
              className="oe-tree-tag oe-tree-tag-unsatisfiable"
              title={uiText("El razonador la considera insatisfacible: equivale a owl:Nothing", "The reasoner considers it unsatisfiable: it is equivalent to owl:Nothing")}
            >
              {uiText("insatisfacible", "unsatisfiable")}
            </span>
          )}
          {inferredHere && (
            <span className="oe-tree-tag oe-tree-tag-inferred" title={uiText("Relación deducida por el razonador, no asertada", "Relationship inferred by the reasoner, not asserted")}>
              {uiText("inferido", "inferred")}
            </span>
          )}
          {searchMatches && !searchMatches.has(iri) && (
            <span
              className="oe-tree-tag"
              title={uiText("Se muestra para ubicar una clase que sí coincide", "Shown as the path to a matching class")}
            >
              {uiText("ruta", "path")}
            </span>
          )}
          {suggestedByApi?.has(iri) && <ApiTag />}
        </button>
      </div>
      {hasChildren &&
        isOpen &&
        children.map((childIri) => (
          <EntityTreeNode
            nameOf={nameOf}
            key={childIri}
            iri={childIri}
            depth={depth + 1}
            childrenById={childrenById}
            derivedEdges={derivedEdges}
            glyph={glyph}
            importedIds={importedIds}
            unsatisfiable={unsatisfiable}
            isInferredEdge={isInferredEdge}
            suggestedByApi={suggestedByApi}
            searchMatches={searchMatches}
            ancestors={[...ancestors, iri]}
            expanded={expanded}
            onToggle={onToggle}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        ))}
    </>
  );
}

/** Un texto con los símbolos lógicos de OWL resaltados.
 *
 * Una expresión como `Pizza and (hasTopping some Cheese)` se lee mejor con los
 * operadores diferenciados del resto.
 *
 * Args (props):
 *   text: la expresión.
 *
 * Returns:
 *   El texto con formato.
 */
/** Cuántas filas puede tener el árbol para que una búsqueda lo abra sola. */
const SEARCH_OPEN_ROWS = 300;

const EMPTY_IDS: ReadonlySet<string> = new Set();

/** Si el árbol, abierto en esas clases, entra en una cantidad de filas.
 *
 * Cuenta como dibuja `EntityTreeNode`: una clase que cuelga de varias ocupa una
 * fila por camino, y la que ya es ancestro no se repite. Corta apenas se pasa,
 * así que cuesta lo mismo en una ontología grande.
 *
 * Args:
 *   limit: cuántas filas como mucho.
 *   roots: las clases del primer nivel.
 *   childrenById: las hijas de cada una.
 *   open: las que están abiertas.
 *
 * Returns:
 *   `true` si entra.
 */
function treeFitsIn(
  limit: number,
  roots: string[],
  childrenById: Map<string, string[]>,
  open: ReadonlySet<string>,
) {
  let rows = 0;
  const fits = (iri: string, ancestors: string[]): boolean => {
    rows += 1;
    if (rows > limit) return false;
    if (!open.has(iri)) return true;
    const path = [...ancestors, iri];
    return (childrenById.get(iri) ?? []).every(
      (child) => ancestors.includes(child) || fits(child, path),
    );
  };
  return roots.every((root) => fits(root, []));
}

type ClassTab = "summary" | "axioms" | "individuals" | "history";

const CLASS_TABS: { id: ClassTab; label: string; countKey?: ClassTab }[] = [
  { id: "summary", label: "Resumen" },
  { id: "axioms", label: "Axiomas", countKey: "axioms" },
  { id: "individuals", label: "Individuos", countKey: "individuals" },
  { id: "history", label: "Historial" },
];

/**
 * Las pestañas del detalle de una clase.
 *
 * El panel era un scroll largo donde las anotaciones, la definición lógica, la
 * jerarquía y los individuos competían por el mismo espacio. Separados, cada
 * cosa se lee entera.
 *
 * "Historial" no lleva número: contarlo cuesta una consulta, y el resto de las
 * pestañas ya tienen el dato en la mano.
 */
/**
 * El nombre de una clase dentro de un chip de «Clases padre» o «Clases hijas».
 *
 * Si la clase está en el árbol, el nombre es un botón que la abre, igual que
 * los nombres de clase de la sección de axiomas. El chip entero no puede ser el
 * botón porque adentro lleva la X de quitar, y un botón no puede contener otro.
 * owl:Thing es padre de las raíces que lo declaran, pero no tiene ficha propia:
 * se muestra como texto.
 *
 * Args (props):
 *   iri: la clase.
 *   name: cómo se la nombra.
 *   navigable: si se la puede abrir.
 *   onSelect: abrirla.
 *
 * Returns:
 *   Un botón con el nombre, o el nombre suelto.
 */
function ClassChipName({
  iri,
  name,
  navigable,
  onSelect,
}: {
  iri: string;
  name: string;
  navigable: boolean;
  onSelect: (iri: string) => void;
}) {
  if (!navigable) return <>{name}</>;
  return (
    <button className="oe-chip-link-inline" type="button" onClick={() => onSelect(iri)}>
      {name}
    </button>
  );
}

/**
 * Dónde vive la clase elegida, de una raíz hasta ella.
 *
 * Reemplaza al rótulo fijo «Clase seleccionada», que decía siempre lo mismo.
 * Cada ancestro se puede abrir con un clic, así que sirve para subir tanto
 * como para ubicarse.
 *
 * Un camino profundo se recorta por el medio: en GO hay ramas de más de diez
 * niveles y el encabezado ocuparía varios renglones. Se conservan la raíz y
 * los dos últimos, que son los que ubican; los del medio quedan en el `title`
 * de los puntos suspensivos en vez de desaparecer sin dejar rastro.
 *
 * Args (props):
 *   steps: el camino, de la raíz a la clase, con cuántos padres se dejaron
 *     sin mostrar en cada paso.
 *   nameOf: cómo se nombra cada clase.
 *   onSelect: abrir un ancestro.
 *
 * Returns:
 *   El breadcrumb.
 */
function ClassBreadcrumb({
  steps,
  nameOf,
  onSelect,
}: {
  steps: { iri: string; alternatives: number }[];
  nameOf: (iri: string) => string;
  onSelect: (iri: string) => void;
}) {
  const VISIBLE_STEPS = 3;
  const truncated = steps.length > VISIBLE_STEPS + 1;
  const hidden = truncated ? steps.slice(1, steps.length - VISIBLE_STEPS + 1) : [];
  const shown = truncated
    ? [steps[0], ...steps.slice(steps.length - VISIBLE_STEPS + 1)]
    : steps;

  return (
    <nav className="oe-breadcrumb" aria-label={uiText("Ubicación de la clase", "Class location")}>
      {shown.map((step, index) => {
        const lastChar = index === shown.length - 1;
        return (
          <Fragment key={step.iri}>
            {index > 0 && (
              <span className="oe-breadcrumb-sep" aria-hidden="true">
                ›
              </span>
            )}
            {/* Los del medio se resumen despues de la raiz, que es donde se
                corto el camino. */}
            {truncated && index === 1 && (
              <>
                <span
                  className="oe-breadcrumb-more"
                  title={hidden.map((hiddenStep) => nameOf(hiddenStep.iri)).join(" › ")}
                >
                  …
                </span>
                <span className="oe-breadcrumb-sep" aria-hidden="true">
                  ›
                </span>
              </>
            )}
            {lastChar ? (
              <span className="oe-breadcrumb-current">{nameOf(step.iri)}</span>
            ) : (
              <button
                className="oe-breadcrumb-link"
                type="button"
                onClick={() => onSelect(step.iri)}
                title={step.iri}
              >
                {nameOf(step.iri)}
              </button>
            )}
            {/* Cuelga de mas de un padre: se muestra uno y se avisa que hay
                otros, en vez de elegir en silencio. */}
            {step.alternatives > 0 && (
              <span
                className="oe-breadcrumb-alt"
                title={uiText(
                  `También depende de ${step.alternatives} clase${step.alternatives === 1 ? "" : "s"} más por otro camino`,
                  `It also belongs under ${step.alternatives} more class${step.alternatives === 1 ? "" : "es"} through another path`,
                )}
              >
                +{step.alternatives}
              </span>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

function ClassTabs({
  value,
  onChange,
  counts,
}: {
  value: ClassTab;
  onChange: (tab: ClassTab) => void;
  counts: Partial<Record<ClassTab, number>>;
}) {
  return (
    <div className="oe-class-tabs" role="tablist" aria-label={uiText("Detalle de la clase", "Class details")}>
      {CLASS_TABS.map((tab) => {
        const count = tab.countKey ? counts[tab.countKey] : undefined;
        return (
          <button
            key={tab.id}
            className={`oe-class-tab ${value === tab.id ? "is-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={value === tab.id}
            onClick={() => onChange(tab.id)}
          >
            {uiText(tab.label, ({ summary: "Summary", axioms: "Axioms", individuals: "Individuals", history: "History" } as Record<ClassTab, string>)[tab.id])}
            {count !== undefined && <span className="oe-class-tab-count">{count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Un cambio del historial de una entidad, con la forma de uno de la auditoría.
 *
 * Así se dibuja con las mismas palabras que el detalle del evento: el mismo
 * cambio no tiene que leerse distinto según dónde se lo mire. Con un backend
 * anterior, que no manda el valor entero, se arma con lo que haya.
 */
function asHistoryChange(change: auditApi.EntityChange): auditApi.HistoryChange {
  return {
    id: change.id,
    axiom_type: change.axiom_type,
    axiom_type_label: change.axiom_type_label,
    change_type: change.change_type as auditApi.HistoryChange["change_type"],
    entity_type: change.entity_type,
    entity_type_label: change.entity_type_label,
    entity_name: change.entity_name ?? "",
    canonical_axiom: change.canonical_axiom,
    value: change.value ?? {
      type: change.axiom_type,
      manchester: change.manchester || change.canonical_axiom,
      old_iri: change.old_iri,
      new_iri: change.new_iri,
    },
  };
}

/** Cómo se aclara, en el historial de una entidad, de qué operación fue parte. */
const OPERATION_NOTES: Record<string, string> = {
  NamespaceChange: "por un cambio de espacio de nombres",
};

/** La hora desde la que alguien tiene el modo edición; con la fecha si no es de hoy. */
function formatLockTime(iso: string) {
  const date = new Date(iso);
  const isToday = date.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat("es-UY", {
    ...(isToday ? {} : { day: "2-digit", month: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** Fecha y hora de un guardado, como en la lista de la auditoría. */
function formatSavedAt(iso: string) {
  return new Intl.DateTimeFormat(uiText("es-UY", "en-US"), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * Lo que un guardado le hizo a la entidad: la nota de quien guardó y la tabla
 * de la auditoría —acción, tipo, sujeto, relación y objeto—.
 *
 * La línea corta de antes decía poco al lado de la auditoría, y el espacio
 * estaba. Va en su propio componente para pedir los prefijos de las IRIs solo
 * al desplegar, como el historial del proyecto. Los nombres son los del
 * editor, para que se lean igual que el resto del panel.
 */
function EntityHistoryChanges({
  projectId,
  entry,
  nameOf,
}: {
  projectId: number;
  entry: auditApi.EntityHistoryEntry;
  nameOf: (iri: string) => string;
}) {
  const changes = useMemo(() => entry.changes.map(asHistoryChange), [entry.changes]);
  const fetched = useEntityNames(
    projectId,
    changes.flatMap((change) => mentionedIris(change)),
    documentOf(entry.document),
  );
  const namer = useMemo(() => ({ nameOf, prefixed: fetched.prefixed }), [nameOf, fetched]);
  const operationOf = useMemo(
    () => new Map(entry.changes.map((change) => [change.id, change.operation ?? ""])),
    [entry.changes],
  );

  return (
    <>
      {entry.justification && (
        <p className="oe-history-note">
          <span className="oe-history-note-label">{uiText("Nota del guardado", "Save note")}</span>
          {entry.justification}
        </p>
      )}
      <ChangesTable
        changes={changes}
        namer={namer}
        noteOf={(change) => {
          const note = OPERATION_NOTES[operationOf.get(change.id) ?? ""];
          return note ? uiText(note, "from a namespace change") : undefined;
        }}
        compact
      />
    </>
  );
}

/**
 * Qué le fue pasando a esta entidad, guardado por guardado.
 *
 * Es la auditoría leída al revés: en vez de «qué cambió este guardado», «qué
 * cambió esta clase». Sale de la misma tabla que el historial del proyecto, sin
 * recalcular ni abrir ninguna ontología.
 *
 * Se agrupa por guardado porque los cambios que entraron juntos se explican
 * entre sí: los treinta axiomas de una restauración son un evento, no treinta.
 * Suelta, la lista no dejaba ver dónde terminaba una edición y empezaba otra.
 *
 * Se pagina en los dos niveles, porque los dos desbordan por su cuenta: hay
 * clases con muchos guardados, y guardados con muchísimos cambios.
 */
function EntityHistory({
  projectId,
  iri,
  refreshTick,
  nameOf,
  onOpenAuditEntry,
}: {
  projectId: number;
  iri: string | null;
  /** Cambia después de cada edición, para volver a pedir el historial. */
  refreshTick: number;
  /** Cómo nombrar cada entidad, según el modo que eligió quien mira. */
  nameOf: (iri: string) => string;
  /** Ir al evento en la auditoría, con todos sus cambios y no solo los de
   *  esta entidad. */
  onOpenAuditEntry?: (entryId: number) => void;
}) {
  const [entries, setEntries] = useState<auditApi.EntityHistoryEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!iri) return;
    let cancelled = false;
    setError(null);
    setEntries(null);
    setOpen(new Set());
    auditApi
      .fetchEntityHistory(projectId, iri)
      .then((data) => {
        if (cancelled) return;
        setEntries(data.results);
        setTotal(data.count);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(uiText(e instanceof Error ? e.message : "No se pudo leer el historial", englishError(e, "History could not be loaded.")));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, iri, refreshTick]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Los guardados anteriores se agregan al final en vez de reemplazar la
  // página: una historia se lee hacia atrás sin perder de vista lo ya leído.
  const loadMoreEntries = () => {
    if (!iri || !entries) return;
    setBusy(true);
    auditApi
      .fetchEntityHistory(projectId, iri, undefined, entries.length)
      .then((data) => setEntries([...entries, ...data.results]))
      .catch((e: unknown) =>
        setError(uiText(e instanceof Error ? e.message : "No se pudo leer el historial", englishError(e, "History could not be loaded."))),
      )
      .finally(() => setBusy(false));
  };

  const loadMoreChanges = (entry: auditApi.EntityHistoryEntry) => {
    if (!iri || !entries) return;
    setBusy(true);
    auditApi
      .fetchEntityChanges(projectId, iri, entry.history_id, entry.changes.length)
      .then((data) =>
        setEntries(
          entries.map((current) =>
            current.history_id === entry.history_id
              ? { ...current, changes: [...current.changes, ...data.results] }
              : current,
          ),
        ),
      )
      .catch((e: unknown) =>
        setError(uiText(e instanceof Error ? e.message : "No se pudieron leer los cambios", englishError(e, "Changes could not be loaded."))),
      )
      .finally(() => setBusy(false));
  };

  const toggle = (historyId: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(historyId)) next.delete(historyId);
      else next.add(historyId);
      return next;
    });

  if (error) return <p className="oe-placeholder-note">{error}</p>;
  if (!entries) return <p className="oe-placeholder-note">{uiText("Cargando historial…", "Loading history…")}</p>;

  if (entries.length === 0) {
    return (
      <div className="oe-section">
        <p className="oe-placeholder-note">
          {uiText("Sin cambios en los axiomas vinculados a esta entidad.", "No changes to axioms linked to this entity.")}
        </p>
      </div>
    );
  }

  return (
    <div className="oe-section">
      <h4 className="oe-section-title">
        {uiText("Guardados que afectaron la entidad", "Saves that affected this entity")} <span className="oe-class-tab-count">{total}</span>
      </h4>

      <ol className="oe-history-entries">
        {entries.map((entry) => {
          const isOpen = open.has(entry.history_id);
          const missing = entry.changes_count - entry.changes.length;
          return (
            <li className="oe-history-entry" key={entry.history_id}>
              {/* En una línea: la versión, y al costado cuándo y quién. Uno
                  abajo del otro, cada guardado ocupaba el doble de alto. */}
              <button
                className="oe-history-entry-head"
                type="button"
                onClick={() => toggle(entry.history_id)}
                aria-expanded={isOpen}
              >
                {isOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                <span className="oe-history-entry-title">{entry.commit_label || uiText(entry.event_label, "Saved changes")}</span>
                <span className="oe-history-meta">
                  {formatSavedAt(entry.recorded_at)} · {entry.user_display}
                </span>
                <span className="oe-history-entry-count">
                  {entry.changes_count} {uiText(entry.changes_count === 1 ? "cambio" : "cambios", entry.changes_count === 1 ? "change" : "changes")}
                </span>
              </button>

              {isOpen && (
                <div className="oe-history-entry-body">
                  <EntityHistoryChanges projectId={projectId} entry={entry} nameOf={nameOf} />
                  {missing > 0 && (
                    <button
                      className="oe-link"
                      type="button"
                      onClick={() => loadMoreChanges(entry)}
                      disabled={busy}
                    >
                      {uiText(`Ver ${missing} cambio${missing === 1 ? "" : "s"} más`, `View ${missing} more change${missing === 1 ? "" : "s"}`)}
                    </button>
                  )}
                  {onOpenAuditEntry && (
                    <button
                      className="oe-history-audit-link"
                      type="button"
                      onClick={() => onOpenAuditEntry(entry.history_id)}
                    >
                      {uiText("Ir a detalles del evento", "Open event details")}
                      <ArrowRight aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {entries.length < total && (
        <button className="oe-link" type="button" onClick={loadMoreEntries} disabled={busy}>
          {uiText("Ver guardados anteriores", "View earlier saves")} ({total - entries.length})
        </button>
      )}
    </div>
  );
}

/** Cuántos chips se muestran antes de pedir que se despliegue el resto. */
const VISIBLE_CHIPS = 15;

/**
 * Una lista de chips que no crece sin fin.
 *
 * Una clase de GO puede tener cientos de hijas, y dibujarlas todas empuja fuera
 * de la pantalla lo que viene después. Se muestran las primeras y el resto queda
 * a un clic, con el total siempre a la vista para que no parezca que faltan.
 *
 * Args (props):
 *   items: las IRIs a mostrar.
 *   renderItem: cómo se dibuja cada una.
 *   emptyNote: qué decir cuando no hay ninguna.
 */
function ChipList({
  items,
  renderItem,
  emptyNote,
}: {
  items: string[];
  renderItem: (iri: string) => ReactNode;
  emptyNote?: ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? items : items.slice(0, VISIBLE_CHIPS);
  const hiddenCount = items.length - visible.length;

  return (
    <>
      <div className="oe-chip-list">
        {items.length === 0 && emptyNote}
        {visible.map(renderItem)}
      </div>
      {(hiddenCount > 0 || showAll) && (
        <button className="oe-link" type="button" onClick={() => setShowAll(!showAll)}>
          {showAll ? uiText("Mostrar menos", "Show less") : uiText(`Mostrar ${hiddenCount} más`, `Show ${hiddenCount} more`)}
        </button>
      )}
    </>
  );
}

/**
 * Lo que define a una clase, agrupado como en Protégé.
 *
 * El panel mostraba padres, hijas, individuos y anotaciones: todo lo que se
 * puede decir con dos nombres. Pero una clase definida se define con una
 * expresión —`Pizza and (hasTopping some MeatTopping)`— y eso no entraba en
 * ningún chip, así que no se veía en el editor.
 *
 * Las secciones vacías no se dibujan: una clase suele tener una sola de las
 * cuatro, y cuatro títulos con "ninguno" debajo ocupan más que lo que dicen.
 *
 * Args (props):
 *   details: el detalle de la clase, o null mientras se está pidiendo.
 *   nameOf: cómo mostrar el nombre de una clase.
 *   onSelect: a dónde ir al hacer clic en una clase nombrada.
 *   onShowAxiom: abrir un axioma en la pestaña Axiomas, donde se ve entero y
 *     se edita; es lo que ofrecen las filas de un axioma entre varias clases,
 *     que no se pueden quitar desde acá.
 */
type DescriptionGroup = {
  key: "equivalent_to" | "subclass_of" | "disjoint_with" | "disjoint_union_of";
  title: string;
  hint: string;
  /** El tipo OWL, que el endpoint de axiomas necesita junto al texto. */
  typeId: string;
  /** La palabra clave Manchester con la que se arma el axioma. */
  keyword: string;
  /** Si desde acá se puede agregar y quitar. */
  editable: boolean;
  /** Qué dice el botón de agregar.
   *
   * No es el título del grupo: «+ Equivalente a» se lee como un rótulo
   * repetido y no como una acción, sobre todo ahora que el título está al lado
   * en la misma fila. */
  addLabel: string;
  /** Qué modos ofrece el formulario de este grupo. */
  modes: DescriptionMode[];
};

const DESCRIPTION_GROUPS: DescriptionGroup[] = [
  {
    key: "equivalent_to",
    title: "Equivalente a",
    hint: "Condiciones necesarias y suficientes: definen a la clase, y de acá sale su herencia.",
    typeId: "EquivalentClasses",
    addLabel: "Agregar equivalente",
    keyword: "EquivalentTo",
    editable: true,
    modes: ["expression", "class", "object", "data"],
  },
  {
    key: "subclass_of",
    title: "Subclase de",
    hint: "Condiciones necesarias. Las que son una clase con nombre también se ven en «Clases padre».",
    typeId: "SubClassOf",
    addLabel: "Agregar subclase",
    keyword: "SubClassOf",
    editable: true,
    // Sin "Elegir clase": una superclase con nombre se agrega desde "Clases
    // padre".
    modes: ["expression", "object", "data"],
  },
  {
    key: "disjoint_with",
    title: "Disjunta con",
    hint: "Clases con las que no comparte ningún individuo.",
    typeId: "DisjointClasses",
    addLabel: "Agregar clase disjunta",
    keyword: "DisjointWith",
    // Agregar es siempre una disjunción entre estas dos, así que no tiene
    // ambigüedad. Quitar sí la tiene cuando el axioma está escrito entre varias
    // clases, y eso lo resuelve `shared` fila por fila: ahí no se ofrece la X.
    //
    // Lo común es disjunta de otra clase; una expresión es válida pero rara, así
    // que va segunda.
    editable: true,
    modes: ["class", "expression"],
  },
  {
    key: "disjoint_union_of",
    title: "Unión disjunta de",
    hint: "La partición completa de la clase.",
    typeId: "DisjointUnion",
    addLabel: "Agregar unión disjunta",
    keyword: "DisjointUnionOf",
    editable: false,
    modes: [],
  },
];

const DESCRIPTION_GROUPS_EN: Record<DescriptionGroup["key"], Pick<DescriptionGroup, "title" | "hint" | "addLabel">> = {
  equivalent_to: {
    title: "Equivalent to",
    hint: "Necessary and sufficient conditions that define the class and determine its inheritance.",
    addLabel: "Add equivalent",
  },
  subclass_of: {
    title: "Subclass of",
    hint: "Necessary conditions. Those that are a named class also appear under ‘Parent classes’.",
    addLabel: "Add subclass",
  },
  disjoint_with: {
    title: "Disjoint with",
    hint: "Classes with which it shares no individuals.",
    addLabel: "Add disjoint class",
  },
  disjoint_union_of: {
    title: "Disjoint union of",
    hint: "The complete partition of the class.",
    addLabel: "Add disjoint union",
  },
};

/**
 * Cómo se escribe cada sección del panel de una propiedad como axioma.
 *
 * El `$` se reemplaza por `ObjectProperty` o `DataProperty` según qué
 * propiedad se esté mirando. Los campos no siguen una convención única porque
 * cada tipo de axioma nombra los suyos: una subpropiedad tiene hijo y padre,
 * una equivalencia tiene dos lados sin orden, y una inversa tiene la
 * propiedad y su inversa.
 */
const PROPERTY_RELATIONS = {
  domain: { type: "$Domain", fields: (a: string, b: string) => ({ prop: a, domain: b }) },
  range: { type: "$Range", fields: (a: string, b: string) => ({ prop: a, range: b }) },
  super: { type: "Sub$Of", fields: (a: string, b: string) => ({ child: a, parent: b }) },
  equivalent: {
    type: "Equivalent$s",
    fields: (a: string, b: string) => ({ propA: a, propB: b }),
  },
  // La única que no cambia de nombre: OWL no tiene inversa de una propiedad de
  // datos, porque un literal no apunta a nadie.
  inverse: {
    type: "InverseObjectProperties",
    fields: (a: string, b: string) => ({ prop: a, inverse: b }),
  },
  disjoint: {
    type: "Disjoint$s",
    fields: (a: string, b: string) => ({ propA: a, propB: b }),
  },
} as const;

/** Los cuantificadores de una restricción, y si llevan un número. */
const QUANTIFIERS: { value: string; label: string; cardinality: boolean }[] = [
  { value: "some", label: "some — alguno", cardinality: false },
  { value: "only", label: "only — solo", cardinality: false },
  { value: "min", label: "min — al menos", cardinality: true },
  { value: "max", label: "max — a lo sumo", cardinality: true },
  { value: "exactly", label: "exactly — exactamente", cardinality: true },
  { value: "value", label: "value — este valor", cardinality: false },
];

/**
 * El constructor de restricciones: propiedad, cuantificador y relleno.
 *
 * Son las otras dos pestañas del diálogo de Protégé, una para propiedades de
 * objeto y otra para las de datos. No le piden nada nuevo al gateway: arman
 * texto Manchester y entran por el mismo camino que el modo libre.
 *
 * El relleno cambia según qué se esté construyendo, y por eso el formulario lo
 * cambia solo en vez de dejar elegir cualquier cosa: `value` sobre una
 * propiedad de objeto apunta a un individuo, sobre una de datos a un literal, y
 * el resto apunta a una clase o a un tipo de dato. Una cardinalidad además
 * puede ir sin relleno —`hasTopping min 3`—, que es una forma distinta y no un
 * campo sin completar.
 *
 * Args (props):
 *   kind: "object" para propiedades de objeto, "data" para las de datos.
 *   propertyOptions: las propiedades del tipo correspondiente.
 *   classOptions / individualOptions: rellenos posibles para `kind` "object".
 *   onSubmit: recibe la expresión Manchester ya armada, con IRIs enteras.
 */
function RestrictionBuilder({
  kind,
  nameOf,
  propertyOptions,
  classOptions,
  individualOptions,
  onSubmit,
  onCancel,
}: {
  kind: "object" | "data";
  /** Con qué texto se nombra cada entidad en la vista previa. */
  nameOf: (iri: string) => string;
  propertyOptions: { value: string; label: string }[];
  classOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
  onSubmit: (expression: string) => void;
  onCancel: () => void;
}) {
  const [property, setProperty] = useState(propertyOptions[0]?.value ?? "");
  const [quantifier, setQuantifier] = useState("some");
  const [cardinality, setCardinality] = useState("1");
  const [filler, setFiller] = useState("");
  const [literal, setLiteral] = useState("");

  const current = QUANTIFIERS.find((option) => option.value === quantifier);
  const isValue = quantifier === "value";
  const takesNumber = current?.cardinality ?? false;

  // Qué se puede poner del otro lado, que depende de las dos elecciones.
  const fillerOptions =
    kind === "data"
      ? datatypeOptions(XSD_DATATYPES)
      : isValue
        ? individualOptions
        : classOptions;

  const ready =
    property !== "" &&
    (isValue
      ? kind === "data"
        ? literal.trim() !== ""
        : filler !== ""
      : takesNumber || filler !== "");

  const build = () => {
    const base = `<${property}> ${quantifier}`;
    if (isValue) {
      return kind === "data"
        ? `${base} ${asManchesterLiteral(literal.trim())}`
        : `${base} <${filler}>`;
    }
    // Una cardinalidad sin relleno es legítima: "al menos 3, de lo que sea".
    const cardinalityText = takesNumber ? ` ${cardinality.trim() || "1"}` : "";
    const fillerText = filler ? ` <${filler}>` : "";
    return `${base}${cardinalityText}${fillerText}`;
  };

  if (propertyOptions.length === 0) {
    return (
      <div className="oe-description-form">
        <p className="oe-placeholder-note">
          {uiText(
            kind === "object"
              ? "La ontología no tiene propiedades de objeto todavía."
              : "La ontología no tiene propiedades de datos todavía.",
            kind === "object"
              ? "The ontology does not have any object properties yet."
              : "The ontology does not have any data properties yet.",
          )}
        </p>
        <FormActions onCancel={onCancel} />
      </div>
    );
  }

  return (
    <form
      className="oe-restriction-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSubmit(build());
      }}
    >
      <div className="oe-restriction-fields">
        <label className="oe-form-field">
          <span>{uiText("Propiedad", "Property")}</span>
          <Dropdown
            value={property}
            options={propertyOptions}
            onChange={setProperty}
            placeholder={uiText("Elegí una…", "Choose one…")}
            ariaLabel={uiText("Propiedad", "Property")}
          />
        </label>

        <label className="oe-form-field">
          <span>{uiText("Cuantificador", "Quantifier")}</span>
          <Dropdown
            value={quantifier}
            options={QUANTIFIERS.map((option) => ({
              ...option,
              label: uiText(
                option.label,
                ({
                  some: "some — at least one",
                  only: "only — only",
                  min: "min — at least",
                  max: "max — at most",
                  exactly: "exactly — exactly",
                  value: "value — this value",
                } as Record<string, string>)[option.value] ?? option.label,
              ),
            }))}
            onChange={(next) => {
              setQuantifier(next);
              // El relleno de antes puede no valer para el nuevo cuantificador:
              // un individuo no es una clase.
              setFiller("");
            }}
            ariaLabel={uiText("Cuantificador", "Quantifier")}
          />
        </label>

        {takesNumber && (
          <label className="oe-form-field oe-restriction-number">
            <span>{uiText("Cantidad", "Quantity")}</span>
            <input
              type="number"
              min={0}
              value={cardinality}
              onChange={(event) => setCardinality(event.target.value)}
            />
          </label>
        )}

        {isValue && kind === "data" ? (
          <label className="oe-form-field">
            <span>{uiText("Valor", "Value")}</span>
            <input
              type="text"
              value={literal}
              onChange={(event) => setLiteral(event.target.value)}
              placeholder={uiText("3, true, o un texto", "3, true, or text")}
            />
          </label>
        ) : (
          <label className="oe-form-field">
            <span>
              {uiText(
                kind === "data" ? "Tipo de dato" : isValue ? "Individuo" : "Clase",
                kind === "data" ? "Datatype" : isValue ? "Individual" : "Class",
              )}
              {takesNumber && uiText(" (opcional)", " (optional)")}
            </span>
            <Dropdown
              value={filler}
              options={takesNumber ? [{ value: "", label: uiText("Sin especificar", "Not specified") }, ...fillerOptions] : fillerOptions}
              onChange={setFiller}
              placeholder={takesNumber ? uiText("Sin especificar", "Not specified") : uiText("Elegí una…", "Choose one…")}
              ariaLabel={uiText(kind === "data" ? "Tipo de dato" : isValue ? "Individuo" : "Clase", kind === "data" ? "Datatype" : isValue ? "Individual" : "Class")}
            />
          </label>
        )}
      </div>

      <p className="oe-description-help">
        {uiText("Queda como:", "Result:")} <code>{ready ? shortenManchesterText(build(), nameOf, { quote: true }) : "…"}</code>
      </p>

      <FormActions submitLabel={uiText("Agregar", "Add")} submitDisabled={!ready} onCancel={onCancel} />
    </form>
  );
}

/**
 * Un valor de datos escrito como literal Manchester.
 *
 * Un número y un booleano van tal cual; cualquier otra cosa entre comillas. Sin
 * esto, escribir `hola` se parsearía como el nombre de una entidad y el error
 * hablaría de nombres desconocidos en vez de decir que falta comillarlo.
 *
 * Adentro se escapan la barra y la comilla, en ese orden: un valor que
 * terminaba en barra (`ruta\`) escapaba la comilla de cierre y el literal
 * quedaba abierto.
 */
function asManchesterLiteral(value: string): string {
  if (/^-?\d+(\.\d+)?$/.test(value)) return value;
  if (value === "true" || value === "false") return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * El formulario para agregar algo a un grupo de la descripción.
 *
 * Los cuatro modos del diálogo de Protégé: escribir la expresión, elegir una
 * clase, y los dos constructores de restricciones. Los cuatro producen texto
 * Manchester, así que del otro lado es un solo camino.
 *
 * Lo que se escribe es **la expresión**, no el axioma: el sujeto y la palabra
 * clave los pone el formulario. Si no, alguien podría escribir cualquier axioma
 * desde la sección "Equivalente a" y quedaría guardado sin relación con ella.
 */
type DescriptionMode = "expression" | "class" | "object" | "data";

function DescriptionForm({
  keyword,
  nameOf,
  modes,
  classOptions,
  objectPropertyOptions,
  dataPropertyOptions,
  individualOptions,
  knownEntities,
  busy = false,
  onSubmit,
  onCancel,
  manyClasses,
}: {
  keyword: string;
  /** Con qué texto se nombra cada entidad, para la vista previa. */
  nameOf: (iri: string) => string;
  /** Qué modos ofrece este grupo; el primero es el que abre. */
  modes: DescriptionMode[];
  classOptions: { value: string; label: string }[];
  objectPropertyOptions: { value: string; label: string }[];
  dataPropertyOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
  /** Todas las entidades, para autocompletar y para volver los nombres a IRIs. */
  knownEntities: ManchesterEntity[];
  /** Hay una operación en curso: no se manda dos veces lo mismo. */
  busy?: boolean;
  /** Devuelve qué falló, o null si salió bien. */
  onSubmit: (expression: string) => Promise<string | null>;
  onCancel: () => void;
  /**
   * Si «Elegir clase» acepta varias a la vez, y qué hacer con ellas.
   *
   * Es lo de "Disjunta con": varias clases son un solo axioma entre todas, que
   * no se arma con la palabra clave y una expresión, así que lo arma quien lo
   * pide. `hint` explica qué significa elegir varias.
   */
  manyClasses?: {
    hint: string;
    onSubmit: (classIris: string[]) => Promise<string | null>;
  };
}) {
  const [mode, setMode] = useState<DescriptionMode>(modes[0]);
  const [text, setText] = useState("");
  /** La clase elegida en el modo «Elegir clase». */
  const [classIri, setClassIri] = useState("");
  /** Las clases elegidas cuando se aceptan varias, separadas por ", ". */
  const [classList, setClassList] = useState("");
  const chosenClasses = classList
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  /** Qué rechazó el gateway del último intento.
   *
   * El estado es del formulario y no de la pantalla: al cerrarse se va con él,
   * así el mensaje de un intento viejo no reaparece al abrirlo de nuevo. */
  const [error, setError] = useState<string | null>(null);

  /** Manda la expresión y se queda con lo que haya fallado. */
  const submit = async (expression: string) => {
    setError(await onSubmit(expression));
  };

  const labels: Record<DescriptionMode, string> = {
    expression: uiText("Escribir expresión", "Write expression"),
    class: uiText("Elegir clase", "Choose class"),
    object: uiText("Restricción de objeto", "Object restriction"),
    data: uiText("Restricción de datos", "Data restriction"),
  };

  return (
    <div className="oe-description-form">
      {/* Acá arriba y no junto a los botones: el mensaje explica qué no se
          entendió de lo escrito, y se lee antes de volver a intentar. */}
      {error && <p className="oe-error-text">{error}</p>}

      <div className="oe-description-modes" role="tablist">
        {modes.map((value) => (
          <button
            key={value}
            className={`oe-description-mode ${mode === value ? "is-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => setMode(value)}
          >
            {labels[value]}
          </button>
        ))}
      </div>

      {mode === "object" || mode === "data" ? (
        <RestrictionBuilder
          kind={mode}
          nameOf={nameOf}
          propertyOptions={mode === "object" ? objectPropertyOptions : dataPropertyOptions}
          classOptions={classOptions}
          individualOptions={individualOptions}
          onSubmit={submit}
          onCancel={onCancel}
        />
      ) : mode === "expression" ? (
        <form
          className="oe-description-expression-form"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = text.trim();
            if (!trimmed) return;
            // Antes de mandar, lo que se ve en lo escrito: un axioma entero
            // donde va solo la expresión, algo entre < >, una comilla sin
            // cerrar. El gateway recibe el texto ya convertido y no lo
            // podría explicar con estas palabras.
            const problem = manchesterProblem(trimmed, knownEntities, { expressionOnly: true });
            if (problem) {
              setError(problem);
              return;
            }
            // Los nombres cortos se devuelven a IRIs enteras antes de mandar:
            // el parser no resuelve nombres locales, y un nombre que dos
            // entidades comparten se deja como está para que falle en vez de
            // resolverse a la equivocada.
            submit(expandManchesterText(trimmed, knownEntities));
          }}
        >
          <label className="oe-description-prefix" htmlFor="oe-description-input">
            {uiText("Esta clase", "This class")} <strong>{keyword}</strong>…
          </label>
          <ManchesterInput
            id="oe-description-input"
            className="oe-description-input"
            value={text}
            onChange={setText}
            entities={knownEntities}
            placeholder="Pizza and (hasTopping some MeatTopping)"
            rows={2}
          />
          <FormActions
            submitLabel={uiText("Agregar", "Add")}
            submitDisabled={busy || !text.trim()}
            cancelDisabled={busy}
            onCancel={onCancel}
          />
        </form>
      ) : (
        <form
          className="oe-description-expression-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (manyClasses) {
              if (chosenClasses.length > 0) setError(await manyClasses.onSubmit(chosenClasses));
            } else if (classIri) {
              submit(`<${classIri}>`);
            }
          }}
        >
          <p className="oe-description-prefix">
            {uiText("Esta clase", "This class")} <strong>{keyword}</strong>…
          </p>
          {classOptions.length === 0 ? (
            <p className="oe-description-help">{uiText("No hay otras clases para elegir.", "There are no other classes to choose from.")}</p>
          ) : manyClasses ? (
            <>
              <EntityListField
                label={uiText("Clases", "Classes")}
                value={classList}
                options={classOptions}
                onChange={setClassList}
              />
              <p className="oe-description-help">{manyClasses.hint}</p>
            </>
          ) : (
            <CatalogSelect
              value={classIri}
              options={classOptions}
              onChange={setClassIri}
              placeholder={uiText("Elegí una…", "Choose one…")}
              ariaLabel={uiText("Clase", "Class")}
            />
          )}
          <FormActions
            submitLabel={uiText("Agregar", "Add")}
            submitDisabled={busy || (manyClasses ? chosenClasses.length === 0 : !classIri)}
            cancelDisabled={busy}
            onCancel={onCancel}
          />
        </form>
      )}
    </div>
  );
}

/**
 * Las filas de un grupo de la descripción, juntas por axioma.
 *
 * Un axioma entre varias clases —`DisjointClasses(A, B, C, D)` en el panel de
 * A— llega como una fila por cada una de las otras, todas con la misma clave.
 * Se dibujan como una sola, con un solo `@`: las anotaciones son del axioma, no
 * de cada clase. El orden es el de las filas, así que cada axioma queda donde
 * cae su primer miembro.
 *
 * Args:
 *   rows: las filas del grupo, ya ordenadas.
 *
 * Returns:
 *   Un arreglo por axioma, con sus filas.
 */
function groupDescriptionRows(rows: ClassExpression[]): ClassExpression[][] {
  const byKey = new Map<string, ClassExpression[]>();
  const axioms: ClassExpression[][] = [];
  for (const row of rows) {
    const existing = row.axiomKey ? byKey.get(row.axiomKey) : undefined;
    if (existing) {
      existing.push(row);
      continue;
    }
    const members = [row];
    if (row.axiomKey) byKey.set(row.axiomKey, members);
    axioms.push(members);
  }
  return axioms;
}

/**
 * Cuántos axiomas describen a la clase: uno entre varias clases cuenta una vez.
 *
 * Es la cuenta de la sección "Axiomas" y de la pastilla de su pestaña, sacada
 * de un solo lugar para que no puedan discrepar.
 *
 * Args:
 *   details: el detalle de la clase, o null mientras se pide.
 *
 * Returns:
 *   La cantidad de axiomas.
 */
function describedAxiomCount(details: ClassDetails | null): number {
  return DESCRIPTION_GROUPS.reduce(
    (sum, group) =>
      sum + groupDescriptionRows((details?.[group.key] as ClassExpression[] | undefined) ?? []).length,
    0,
  );
}

function ClassDescription({
  details,
  classIri,
  nameOf,
  onSelect,
  classOptions,
  objectPropertyOptions,
  dataPropertyOptions,
  individualOptions,
  knownEntities,
  canEdit,
  busy,
  isNavigable,
  onAdd,
  onRemove,
  onAnnotateAxiom,
  onShowAxiom,
}: {
  details: ClassDetails | null;
  classIri: string | null;
  nameOf: (iri: string) => string;
  onSelect: (iri: string) => void;
  /** Si una clase se puede abrir. owl:Thing, por ejemplo, no tiene ficha. */
  isNavigable: (iri: string) => boolean;
  classOptions: { value: string; label: string }[];
  objectPropertyOptions: { value: string; label: string }[];
  dataPropertyOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
  /** Todas las entidades, para autocompletar y para volver los nombres a IRIs. */
  knownEntities: ManchesterEntity[];
  canEdit: boolean;
  busy: boolean;
  /** Devuelve qué falló, o null si salió bien. El formulario se cierra solo
   *  con null y se queda abierto con el mensaje en cualquier otro caso. */
  onAdd: (typeId: string, axiom: string) => Promise<string | null>;
  /** Abrir las anotaciones de un axioma de la descripción. */
  onAnnotateAxiom?: (target: AxiomTarget) => void;
  /** Abrir la pestaña Axiomas en ese axioma, por su clave. */
  onShowAxiom?: (axiomKey: string) => void;
  onRemove: (typeId: string, axiom: string) => void;
}) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  // Por lo que se lee en cada fila: el nombre de la clase o la expresión, con
  // los nombres del modo elegido.
  const displayOf = (row: ClassExpression) =>
    row.iri ? nameOf(row.iri) : shortenManchesterText(row.expression, nameOf, { quote: true });
  const rowsOf = (group: DescriptionGroup) =>
    [...((details?.[group.key] as ClassExpression[] | undefined) ?? [])].sort((a, b) =>
      displayOf(a).localeCompare(displayOf(b)),
    );

  // Con permiso de edición se muestran también los grupos vacíos que se pueden
  // llenar: si "Equivalente a" no aparece hasta que exista, no hay por dónde
  // crear la primera. Sin permiso, un grupo vacío no dice nada y no se dibuja.
  const visible = DESCRIPTION_GROUPS.filter(
    (group) => rowsOf(group).length > 0 || (canEdit && group.editable),
  );
  if (visible.length === 0 || !classIri) return null;

  const total = describedAxiomCount(details);

  return (
    <div className="oe-section">
      <h4 className="oe-section-title oe-axioms-title">
        {uiText("Axiomas", "Axioms")} <span className="oe-count-pill">{total}</span>
      </h4>
      {visible.map((group) => {
        const rows = rowsOf(group);
        const editing = canEdit && group.editable && openGroup === group.key;
        return (
          <div className="oe-description-group" key={group.key}>
            {/* El título va en su propia columna y no encima del contenido: en
                una fila por grupo se lee de un vistazo qué dice cada uno, y las
                tres secciones quedan alineadas entre sí. */}
            <h5 className="oe-description-label" title={uiText(group.hint, DESCRIPTION_GROUPS_EN[group.key].hint)}>
              {uiText(group.title, DESCRIPTION_GROUPS_EN[group.key].title)}
            </h5>

            <div className="oe-description-body">
              {rows.length === 0 && !editing ? (
                <p className="oe-placeholder-note">{uiText("Sin condiciones todavía.", "No conditions yet.")}</p>
              ) : (
                // Una misma regla en todas las secciones: lo que es una entidad se
                // dibuja como chip —igual que en «Clases padre», y se puede seguir
                // con un clic—, y lo que es una expresión va en monoespaciada,
                // porque se lee como fórmula. Las dos son el mismo chip y crecen
                // con su contenido: una expresión larga se lleva el renglón sola,
                // sin que haya que reservárselo.
                <ul className="oe-description-list">
                  {groupDescriptionRows(rows).map((members, index) => {
                    // Las filas de un axioma comparten todo lo que es del
                    // axioma —clave, anotaciones, si es importado o compartido—:
                    // se lee de la primera.
                    const [row] = members;
                    const shared = row.shared === "true";
                    // `display` viene resuelto por el gateway con su etiqueta
                    // preferida, asi que ignoraba el modo elegido: en «Nombre
                    // del IRI» seguía mostrando la etiqueta. `expression` trae
                    // las IRIs enteras y se resuelve acá, que es lo mismo que
                    // ya hace la auditoría.
                    // Como se escribe: un nombre con espacios o que coincide
                    // con una palabra de Manchester va entre comillas, igual que
                    // en Protégé y que en el campo donde se edita.
                    const texts = members.map((member) =>
                      shortenManchesterText(member.expression, nameOf, { quote: true }),
                    );
                    const text = texts.join(", ");
                    return (
                      <li
                        className="oe-chip"
                        key={row.axiomKey || `${row.expression}-${index}`}
                      >
                        {/* Los miembros van juntos y bajan de renglón si no
                            entran; el @ y la flecha quedan al final, una vez. La
                            coma va pegada a cada nombre y no suelta, o el
                            espacio entre elementos la separaría de él. */}
                        <span className="oe-description-members">
                          {members.map((member, position) => (
                            <span className="oe-description-member" key={`${member.expression}-${position}`}>
                              {member.iri && !isNavigable(member.iri) ? (
                                <span title={member.iri}>{nameOf(member.iri)}</span>
                              ) : member.iri ? (
                                <button
                                  className="oe-chip-link-inline"
                                  type="button"
                                  onClick={() => onSelect(member.iri)}
                                  title={member.iri}
                                >
                                  {nameOf(member.iri)}
                                </button>
                              ) : (
                                <code className="oe-description-expression">{texts[position]}</code>
                              )}
                              {position < members.length - 1 && ","}
                            </span>
                          ))}
                        </span>
                        {/* El @ de Protégé: las anotaciones del axioma, una vez
                            aunque nombre a varias clases. Con permiso se ofrece
                            siempre, para poder agregar; sin permiso solo si hay
                            algo que mirar. */}
                        {onAnnotateAxiom &&
                          row.axiomKey &&
                          classIri &&
                          ((canEdit && row.imported !== "true") ||
                            Number(row.annotationCount ?? "0") > 0) && (
                            <AxiomAnnotationBadge
                              count={Number(row.annotationCount ?? "0")}
                              onClick={() =>
                                onAnnotateAxiom({
                                  subject: classIri,
                                  key: row.axiomKey ?? "",
                                  text: `${group.keyword} ${members
                                    .map((member, position) => (member.iri ? nameOf(member.iri) : texts[position]))
                                    .join(", ")}`,
                                })
                              }
                            />
                          )}
                        {row.imported === "true" && <ImportedTag />}
                        {/* A la pestaña Axiomas, donde el axioma se ve entero y
                            se edita. Lo importado no está en esa lista: vive en
                            otro archivo. */}
                        {onShowAxiom && row.axiomKey && row.imported !== "true" && (
                          <button
                            className="oe-chip-action"
                            type="button"
                            onClick={() => onShowAxiom(row.axiomKey ?? "")}
                            title={
                              shared && canEdit && group.editable
                                ? uiText(
                                    "Ver en Axiomas.",
                                    "View in Axioms.",
                                  )
                                : uiText("Ver en Axiomas", "Show in the Axioms")
                            }
                            aria-label={uiText("Ver en Axiomas", "Show in the Axioms")}
                          >
                            <ArrowUpRight aria-hidden="true" />
                          </button>
                        )}
                        {/* Quitar una fila de un axioma entre varias clases se
                            llevaría también a las demás: esas no llevan X. */}
                        {canEdit && group.editable && row.imported !== "true" && !shared && (
                          <button
                            className="oe-chip-remove"
                            type="button"
                            onClick={() => onRemove(group.typeId, row.axiom)}
                            aria-label={`${uiText("Quitar", "Remove")} ${text}`}
                            title={`${uiText("Quitar", "Remove")} ${text}`}
                            disabled={busy}
                          >
                            <X aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* El formulario se abre acá abajo y no en la columna del botón,
                  que es angosta: necesita el ancho del contenido para que el
                  texto Manchester se pueda leer mientras se escribe. */}
              {editing && (
                <DescriptionForm
                  keyword={group.keyword}
                  nameOf={nameOf}
                  modes={group.modes}
                  classOptions={classOptions}
                  objectPropertyOptions={objectPropertyOptions}
                  dataPropertyOptions={dataPropertyOptions}
                  individualOptions={individualOptions}
                  knownEntities={knownEntities}
                  busy={busy}
                  onCancel={() => setOpenGroup(null)}
                  onSubmit={async (expression) => {
                    const failure = await onAdd(
                      group.typeId,
                      `<${classIri}> ${group.keyword} ${expression}`,
                    );
                    if (!failure) setOpenGroup(null);
                    return failure;
                  }}
                  // Disjunta con varias a la vez es un solo axioma entre
                  // todas, como en Protégé: quedan disjuntas también entre sí.
                  // Con una sola es la disjunción de a dos de siempre.
                  manyClasses={
                    group.key === "disjoint_with"
                      ? {
                          hint: uiText(
                            "Con varias, todas quedan disjuntas entre sí, en un solo axioma, como en Protégé.",
                            "With several, they all become disjoint with each other, in a single axiom, as in Protégé.",
                          ),
                          onSubmit: async (chosen) => {
                            const failure = await onAdd(
                              group.typeId,
                              chosen.length === 1
                                ? `<${classIri}> ${group.keyword} <${chosen[0]}>`
                                : `DisjointClasses: ${[classIri, ...chosen].map((iri) => `<${iri}>`).join(", ")}`,
                            );
                            if (!failure) setOpenGroup(null);
                            return failure;
                          },
                        }
                      : undefined
                  }
                />
              )}
            </div>

            {/* La celda entera y no solo el boton: un div vacio con relleno
                deja una tercera columna de aire cuando no hay nada que poner
                —sin permiso de edicion, o con el formulario abierto—. */}
            {canEdit && group.editable && !editing && (
              <div className="oe-description-action">
                <button className="oe-link" type="button" onClick={() => setOpenGroup(group.key)}>
                  <Plus aria-hidden="true" />
                  {uiText(group.addLabel, DESCRIPTION_GROUPS_EN[group.key].addLabel)}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Symbolic({ text }: { text: string }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <>
      {parts.map((part, index) => {
        const match = part.match(/^\{\{([^}]+)\}\}$/);
        if (match) {
          return (
            <span className="oe-ax-entity" key={index}>
              {match[1]}
            </span>
          );
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

/** Campo para elegir VARIOS elementos (clases, propiedades…) de una lista
 * de opciones: se usa para los campos de lista (`LIST_FIELD_TYPES`), como los
 * miembros de una disjunción entre varias clases o las propiedades clave de un
 * HasKey. El valor se sigue guardando como un único string, con los nombres
 * separados por ", ". */
function EntityListField({
  value,
  onChange,
  options,
  disabled,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  label: string;
}) {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const availableOptions = options.filter((option) => !items.includes(option.value));

  const addItem = (item: string) => {
    const trimmed = item.trim();
    if (!trimmed || items.includes(trimmed)) return;
    onChange([...items, trimmed].join(", "));
  };

  const removeItem = (item: string) => {
    onChange(items.filter((current) => current !== item).join(", "));
  };

  const labelFor = (item: string) => options.find((option) => option.value === item)?.label ?? item;

  return (
    <div className="oe-ax-list-field">
      {items.length > 0 && (
        <div className="oe-chip-list oe-ax-list-field-chips">
          {items.map((item) => (
            <span className="oe-chip" key={item} title={item}>
              {labelFor(item)}
              {!disabled && (
                <button
                  className="oe-chip-remove"
                  type="button"
                  onClick={() => removeItem(item)}
                  aria-label={`${uiText("Quitar", "Remove")} ${labelFor(item)}`}
                  title={`${uiText("Quitar", "Remove")} ${labelFor(item)}`}
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {!disabled && (
        <Dropdown
          className="oe-ax-list-field-select"
          value=""
          options={availableOptions}
          onChange={(next) => {
            if (next) addItem(next);
          }}
          disabled={availableOptions.length === 0}
          placeholder={availableOptions.length === 0 ? uiText("(no hay más opciones)", "(no more options)") : `${uiText("+ agregar", "+ add")} ${label.toLowerCase()}…`}
          ariaLabel={`${uiText("Agregar a", "Add to")} ${label.toLowerCase()}`}
        />
      )}
    </div>
  );
}

/**
 * La fila de un campo del formulario de axiomas: el rótulo y el control.
 *
 * Un campo suelto va en un `<label>`, que hace clickeable el rótulo. Uno de
 * lista no: un `<label>` le pasa los clics al primer control que tiene adentro,
 * y en una lista ese control es la X del primer chip, así que tocar el rótulo o
 * el borde del campo sacaba un miembro (y al pasar el mouse esa X se marcaba).
 * Va en un grupo con nombre, que es lo que corresponde a varios controles
 * juntos.
 *
 * Args (props):
 *   label: el rótulo, ya traducido.
 *   list: si el campo es una lista de entidades.
 *   children: el control, y lo que vaya al lado.
 */
function AxiomFieldRow({ label, list, children }: { label: string; list: boolean; children: ReactNode }) {
  if (list) {
    return (
      <div className="oe-form-field" role="group" aria-label={label}>
        <span>{label}</span>
        {children}
      </div>
    );
  }
  return (
    <label className="oe-form-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Campo de un axioma (clase/propiedad/individuo/lista/texto libre), según
 * `fieldType`: mismo criterio que el resto de los formularios del editor,
 * eligiendo de una lista cuando hay opciones conocidas en vez de forzar a
 * tipear un IRI a mano. */
function AxiomFieldInput({
  fieldType,
  label,
  value,
  onChange,
  disabled,
  classOptions,
  objectPropertyOptions,
  dataPropertyOptions,
  individualOptions,
}: {
  fieldType: string | undefined;
  label: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  classOptions: { value: string; label: string }[];
  objectPropertyOptions: { value: string; label: string }[];
  dataPropertyOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
}) {
  const options = (() => {
    switch (fieldType) {
      case "class":
      case "classList":
        return classOptions;
      case "objectProperty":
      case "objectPropertyList":
        return objectPropertyOptions;
      case "dataProperty":
      case "dataPropertyList":
        return dataPropertyOptions;
      case "propertyList":
        return [...objectPropertyOptions, ...dataPropertyOptions];
      case "individual":
      case "individualList":
        return individualOptions;
      default:
        return [];
    }
  })();

  if (fieldType && LIST_FIELD_TYPES.has(fieldType)) {
    return <EntityListField label={label} value={value} options={options} disabled={disabled} onChange={onChange} />;
  }

  if (options.length > 0) {
    return (
      <Dropdown
        value={value}
        options={[{ value: "", label: `(${uiText("seleccionar", "select")} ${label.toLowerCase()})` }, ...options]}
        onChange={onChange}
        disabled={disabled}
        placeholder={`(${uiText("seleccionar", "select")} ${label.toLowerCase()})`}
        ariaLabel={label}
      />
    );
  }

  return <input type="text" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} />;
}

/** Toggle de dos posiciones para elegir el editor de un axioma (estructurado
 * o Manchester escrito a mano). Se usa tanto para dar de alta un axioma nuevo
 * como para editar uno existente: el backend acepta ambos formatos para
 * cualquier tipo de axioma, así que no hace falta restringir el modo
 * Manchester a los axiomas complejos. */
function AxiomEditorToggle({
  value,
  onChange,
  disabled,
  disableStructured,
}: {
  value: "structured" | "manchester";
  onChange: (next: "structured" | "manchester") => void;
  disabled?: boolean;
  /** El tipo actual no tiene forma estructurada (p. ej. una cadena de
   * propiedades): no tiene sentido ofrecer ese modo. */
  disableStructured?: boolean;
}) {
  return (
    <div className="oe-ax-editor-toggle" role="group" aria-label={uiText("Modo de edición del axioma", "Axiom editing mode")}>
      <button
        type="button"
        className={`oe-ax-editor-toggle-btn ${value === "structured" ? "oe-ax-editor-toggle-btn-active" : ""}`}
        onClick={() => onChange("structured")}
        disabled={disabled || disableStructured}
        title={disableStructured ? uiText("Este tipo de axioma no tiene editor estructurado", "This axiom type has no structured editor") : undefined}
      >
        {uiText("Estructurado", "Structured")}
      </button>
      <button
        type="button"
        className={`oe-ax-editor-toggle-btn ${value === "manchester" ? "oe-ax-editor-toggle-btn-active" : ""}`}
        onClick={() => onChange("manchester")}
        disabled={disabled}
      >
        Manchester
      </button>
    </div>
  );
}

/** Formulario de alta de un axioma nuevo: elegís el tipo (agrupado por
 * categoría) y se generan los campos correspondientes, igual criterio que
 * `NewObjectPropertyForm`/`AddDataAssertionForm` más abajo.
 *
 * También se puede pasar a modo Manchester para escribir directamente
 * cualquier axioma (simple o complejo) en esa sintaxis; `type` sigue
 * viajando igual, para mantener el contrato con el backend, pero ya no
 * determina los campos a completar. */
function NewAxiomForm({
  onSubmit,
  onSubmitManchester,
  onCancel,
  classOptions,
  objectPropertyOptions,
  dataPropertyOptions,
  individualOptions,
  knownEntities,
  error = null,
  busy = false,
}: {
  onSubmit: (typeId: string, fields: Record<string, string>) => void;
  onSubmitManchester: (typeId: string, manchester: string) => void;
  onCancel: () => void;
  classOptions: { value: string; label: string }[];
  objectPropertyOptions: { value: string; label: string }[];
  dataPropertyOptions: { value: string; label: string }[];
  individualOptions: { value: string; label: string }[];
  /** Todas las entidades, para autocompletar y para volver los nombres a IRIs. */
  knownEntities: ManchesterEntity[];
  /** Qué salió mal al intentar crearlo, o null. */
  error?: string | null;
  /** Hay una operación en curso: apaga los botones para no mandarla dos veces. */
  busy?: boolean;
}) {
  const [mode, setMode] = useState<"structured" | "manchester">("structured");
  const [typeId, setTypeId] = useState<string>(AXIOM_TYPES[0].id);
  const [fields, setFields] = useState<Record<string, string>>({});
  // Se guarda el texto tal como se escribe, con los nombres visibles, y se
  // convierte a IRIs recién al mandar. Guardando las IRIs y mostrando el
  // nombre, cada tecla rehacía el texto: al terminar de escribir el nombre de
  // una IRI la línea se reescribía sola con la etiqueta y el cursor saltaba.
  const [manchesterText, setManchesterText] = useState("");
  // Lo que se encontró en el texto antes de mandarlo. Va aparte del error del
  // gateway, que llega por `error`, y se borra al seguir escribiendo.
  const [textProblem, setTextProblem] = useState<string | null>(null);

  const meta = AXIOM_TYPE_MAP[typeId];
  const groups = CATEGORY_FILTER_OPTIONS.filter(
    (option): option is { value: AxiomCategory; label: string } => option.value !== "all",
  );

  return (
    <FormDialog
      title={uiText("Nuevo axioma", "New axiom")}
      submitLabel={uiText("Crear", "Create")}
      submitDisabled={mode === "manchester" && !manchesterText.trim()}
      error={(mode === "manchester" ? textProblem : null) ?? error}
      busy={busy}
      // El más ancho de los tres: el editor estructurado llega a cuatro campos
      // y el de Manchester es un área de texto con su lista de sugerencias.
      cardClassName="modal-card-wide"
      onCancel={onCancel}
      onSubmit={() => {
        if (mode === "manchester") {
          const trimmed = manchesterText.trim();
          if (!trimmed) return;
          const problem = manchesterProblem(trimmed, knownEntities);
          setTextProblem(problem);
          if (problem) return;
          onSubmitManchester(typeId, expandManchesterText(trimmed, knownEntities));
        } else {
          onSubmit(typeId, fields);
        }
      }}
    >
      <AxiomEditorToggle value={mode} onChange={setMode} />

      {mode === "manchester" ? (
        <label className="oe-form-field">
          <span>{uiText("Sintaxis Manchester", "Manchester syntax")}</span>
          <ManchesterInput
            value={manchesterText}
            onChange={(next) => {
              setManchesterText(next);
              setTextProblem(null);
            }}
            entities={knownEntities}
            placeholder={uiText("Ej.: Class: Person SubClassOf: hasParent some Person and Happy (también se acepta: Person SubClassOf hasParent some Person and Happy)", "E.g.: Class: Person SubClassOf: hasParent some Person and Happy (Person SubClassOf hasParent some Person and Happy is also accepted)")}
            autoFocus
          />
        </label>
      ) : (
        <>
          <label className="oe-form-field">
          <span>{uiText("Tipo de axioma", "Axiom type")}</span>
            <Dropdown
              value={typeId}
              options={groups.flatMap((group) =>
                AXIOM_TYPES.filter((t) => t.category === group.value).map((t) => ({
                  value: t.id,
                  label: t.label,
                  group: axiomCategoryLabel(group.value),
                })),
              )}
              onChange={(next) => {
                setTypeId(next);
                setFields({});
              }}
              ariaLabel={uiText("Tipo de axioma", "Axiom type")}
            />
          </label>

          {(meta?.fields ?? []).map((field) => (
            <AxiomFieldRow
              key={field.key}
              label={axiomFieldLabel(field.label)}
              list={!!field.fieldType && LIST_FIELD_TYPES.has(field.fieldType)}
            >
              <AxiomFieldInput
                fieldType={field.fieldType}
                label={axiomFieldLabel(field.label)}
                value={fields[field.key] ?? ""}
                onChange={(next) => setFields((current) => ({ ...current, [field.key]: next }))}
                classOptions={classOptions}
                objectPropertyOptions={objectPropertyOptions}
                dataPropertyOptions={dataPropertyOptions}
                individualOptions={individualOptions}
              />
            </AxiomFieldRow>
          ))}
        </>
      )}

    </FormDialog>
  );
}

/**
 * El editor de ontologías: el corazón de la aplicación.
 *
 * Es el archivo más grande porque cubre las cinco pestañas —clases,
 * propiedades, individuos, anotaciones y axiomas— y todas comparten el mismo
 * estado: qué ontología está abierta, qué hay seleccionado, y si hay cambios
 * sin guardar.
 *
 * Tres cosas que conviene entender para leer el resto:
 *
 * **Los cambios no van al archivo.** Cada edición modifica la ontología que el
 * gateway Java tiene en memoria. Recién `saveOntology` la escribe al disco y la
 * commitea. Por eso existe `dirty`: hay trabajo que se perdería.
 *
 * **La estructura se cachea.** Traerla es caro, así que se guarda y se descarta
 * por secciones: al agregar una clase se invalida el núcleo, pero no las
 * anotaciones, que no cambiaron.
 *
 * **Todo pasa por `runAction`.** Ese ayudante centraliza lo que se repite en
 * cada edición: apagar los botones mientras dura, marcar que hay cambios sin
 * guardar, refrescar lo que corresponda, y mostrar el error si algo falla. Sin
 * eso, cada uno de los cincuenta manejadores tendría que acordarse de las cinco
 * cosas.
 *
 * Args (props):
 *   project: el proyecto cuya ontología se edita.
 *   editing: el estado del modo edición, que viene del escritorio.
 *
 * Returns:
 *   El editor completo.
 */
export function OntologyEditing({
  project,
  canEdit: hasEditPermission,
  canJustify = false,
  canDelete = false,
  canManageParticipants = false,
  editingLock,
  onOpenAuditEntry,
  onOpenRoleManagement,
  onLoadingChange,
}: {
  project: Project;
  canEdit: boolean;
  /** Permiso JUSTIFY_CHANGES: con él, guardar pregunta antes por una
   *  justificación opcional para la auditoría. */
  canJustify?: boolean;
  /** Permiso DELETE_ONTOLOGY: eliminar ontologías del proyecto, además de
   *  tener el modo edición. */
  canDelete?: boolean;
  /** Permiso MANAGE_PARTICIPANTS: permite cambiar los roles propios. */
  canManageParticipants?: boolean;
  /** Viene de arriba a proposito: el modo edicion tiene que sobrevivir a que
   *  este componente se desmonte al cambiar de pestania. Ver useEditingLock. */
  editingLock: EditingLock;
  /** Ir al detalle de un evento en la auditoría, que es otra pantalla del
   *  proyecto. Sin él, el historial de una entidad no ofrece el enlace. */
  onOpenAuditEntry?: (entryId: number) => void;
  /** Abre la gestión del rol propio o, sin permiso, la lista de integrantes. */
  onOpenRoleManagement?: () => void;
  /** Avisa qué ontología se empieza a cargar, y null al terminar. El aviso lo
   *  muestra el escritorio, arriba de todas las pestañas: sigue a la vista
   *  aunque la persona se vaya del editor mientras carga. */
  onLoadingChange?: (file: string | null) => void;
}) {
  const { language, t } = useLanguage();
  // El permiso habilita a editar, pero el modo edicion ademas es exclusivo: hay
  // que tenerlo tomado. Todo el resto del componente sigue usando `canEdit`,
  // que ahora combina las dos condiciones.
  // `editingLock` es una prop: el objeto que devuelve `useEditingLock`, que se
  // llama en `ProjectDashboard`. Este archivo solo importa su tipo, con `import
  // type`, que no genera código.
  const canEdit = hasEditPermission && editingLock.holdsLock;

  // Con qué texto se nombran las entidades. Es la preferencia del usuario para
  // el proyecto y la comparte con el grafo: elegir un idioma acá lo cambia
  // también allá, que es lo que se espera de algo que es de la ontología y no
  // de la pantalla.
  const {
    rendering,
    loaded: renderingLoaded,
    setRendering,
    saveError: renderingError,
  } = useDisplayPreference(project.id);

  const [structure, setStructure] = useState<OntologyStructure | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  // Carga de una pestaña, distinta de `loading`: esa reemplaza la pantalla
  // entera y solo corresponde la primera vez. Al cambiar de pestaña se
  // mantiene el marco y se avisa dentro del panel, para que la espera no
  // parezca que la aplicación no respondió al clic.
  const [sectionLoading, setSectionLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  // Aviso de la ultima carga de ontologia (imports que no resolvieron). Es
  // estado aparte de `actionError` porque no es un error: la ontologia se cargo.
  const [loadWarning, setLoadWarning] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Dónde había quedado el usuario la última vez que salió de este editor.
  //
  // Se lee una sola vez, al montar: el componente lleva el id del proyecto en
  // su `key`, así que cambiar de proyecto lo monta de nuevo y el id no cambia
  // mientras vive. Cada estado de abajo arranca en lo guardado y cae a su
  // default si no hay nada o si lo guardado ya no vale.
  const [start] = useState(() => readEditorSnapshot(project.id));

  // Sin nada guardado abre en la ficha: antes de tocar una clase conviene saber
  // qué ontología está abierta, y con qué IRI, que es lo que distingue una
  // versión de otra.
  const [subTab, setSubTab] = useState<EditingSubTab>(() =>
    SUB_TABS.some((tab) => tab.id === start.subTab)
      ? (start.subTab as EditingSubTab)
      : "ontology",
  );
  const [search, setSearch] = useState(start.classSearch);
  const [propertySearch, setPropertySearch] = useState(start.propertySearch);
  const [individualSearch, setIndividualSearch] = useState(start.individualSearch);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(start.expandedClasses));
  const [selectedClass, setSelectedClass] = useState<string | null>(start.selectedClass);
  // Se mantiene al cambiar de clase: quien está mirando historiales suele mirar
  // varios seguidos, y volver a "Resumen" en cada clic obliga a rehacer el
  // camino cada vez.
  const [classTab, setClassTab] = useState<ClassTab>(() =>
    CLASS_TABS.some((tab) => tab.id === start.classTab)
      ? (start.classTab as ClassTab)
      : "summary",
  );
  /** El renombre que choco con una IRI ocupada, esperando confirmacion. */
  const [mergeTarget, setMergeTarget] = useState<{
    oldIri: string;
    newIri: string;
  } | null>(null);

  /** Si se pidió salir del modo edición teniendo trabajo sin guardar. */
  const [pendingExit, setPendingExit] = useState(false);
  // El diálogo de guardar, con su justificación opcional para la auditoría.
  const [pendingSave, setPendingSave] = useState(false);
  const [saveJustification, setSaveJustification] = useState("");

  /**
   * La carga de ontología pedida con trabajo sin guardar, esperando
   * confirmación: un archivo nuevo, o uno de los que ya tiene el proyecto.
   */
  const [pendingLoad, setPendingLoad] = useState<
    { kind: "upload"; file: File } | { kind: "select"; filename: string } | null
  >(null);

  /** Si está abierto el diálogo de exportar. */
  const [showExport, setShowExport] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  /** La ventana de las ontologías del proyecto, y con qué abre. */
  const [ontologyFilesDialog, setOntologyFilesDialog] = useState<"list" | "create" | null>(null);
  /**
   * Que otra persona eliminó la ontología que se estaba mirando. Va aparte de
   * `loadWarning` porque se muestra en la pantalla de "sin ontología", que es
   * la que queda.
   */
  const [goneNotice, setGoneNotice] = useState<string | null>(null);

  /** La entidad cuyos usos se están mirando, o null. */
  const [usageTarget, setUsageTarget] = useState<string | null>(null);

  /** El axioma cuyas anotaciones se están mirando, o null. */
  const [axiomTarget, setAxiomTarget] = useState<AxiomTarget | null>(null);

  /** Cómo se nombran las entidades nuevas; null mientras se carga. */
  const [namingPolicy, setNamingPolicy] = useState<editorApi.NamingPolicy | null>(null);

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchNamingPolicy(project.id)
      .then((policy) => {
        if (!cancelled) setNamingPolicy(policy);
      })
      .catch(() => {
        // Sin política legible se crea por nombre, que es como funcionaba.
      });
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  // Por identificador, los diálogos de alta piden una etiqueta y no un nombre.
  const byId = namingPolicy?.mode === "id";
  const idHint = byId
    ? (namingPolicy?.id_kind === "uuid"
        ? t("Se le asigna un identificador único", "A unique identifier is assigned")
        : t(
            `Se le asigna el siguiente identificador ${namingPolicy?.id_prefix ?? ""}…`,
            `The next identifier ${namingPolicy?.id_prefix ?? ""}… is assigned`,
          )) +
      t(
        " y esto va como su etiqueta: puede tener espacios, y corregirla después no cambia la IRI.",
        " and this becomes its label: it may contain spaces, and correcting it later does not change the IRI.",
      )
    : null;

  /** La clase que se está por borrar, con qué se llevaría y cómo. `null` = sin diálogo. */
  const [deleteTarget, setDeleteTarget] = useState<{
    iri: string;
    /** `null` mientras se consulta; lista ya resuelta después. */
    descendants: string[] | null;
    mode: "only" | "cascade";
  } | null>(null);
  /**
   * Una eliminación simple esperando confirmación: qué se pregunta y qué se
   * hace al confirmar. Para lo que no necesita más que un sí o un no; borrar
   * una clase tiene su propio diálogo, porque ofrece qué hacer con las hijas.
   */
  const [pendingRemoval, setPendingRemoval] = useState<{
    title: string;
    message: string;
    run: () => void;
  } | null>(null);
  const [selectedPropertyKind, setSelectedPropertyKind] = useState<"object" | "data" | "annotation">(
    start.propertyKind ?? "object",
  );
  const [selectedProperty, setSelectedProperty] = useState<string | null>(start.selectedProperty);
  const [expandedProperties, setExpandedProperties] = useState<Set<string>>(
    () => new Set(start.expandedProperties),
  );
  const [selectedIndividual, setSelectedIndividual] = useState<string | null>(
    start.selectedIndividual,
  );

  const [propertyDetails, setPropertyDetails] = useState<PropertyDetails | null>(null);
  const [propertyDetailsLoading, setPropertyDetailsLoading] = useState(false);
  // Lo que muestra el panel de la derecha para la clase o el individuo
  // elegido. Antes salía de índices armados sobre las listas completas de
  // aserciones y anotaciones de toda la ontología; ahora lo sirve el gateway
  // por entidad, que es lo que hace que esas listas no tengan que viajar.
  const [annotationProperties, setAnnotationProperties] = useState<
    editorApi.AnnotationProperty[]
  >([]);
  const [classDetails, setClassDetails] = useState<ClassDetails | null>(null);
  const [classDetailsLoadingFor, setClassDetailsLoadingFor] = useState<string | null>(null);
  const [individualDetails, setIndividualDetails] = useState<IndividualDetails | null>(null);

  const [showNewClassForm, setShowNewClassForm] = useState(false);
  const [showAddParentForm, setShowAddParentForm] = useState(false);
  const [showAddChildForm, setShowAddChildForm] = useState(false);
  const [showNewObjectPropertyForm, setShowNewObjectPropertyForm] = useState(false);
  const [showNewDataPropertyForm, setShowNewDataPropertyForm] = useState(false);
  const [showNewAnnotationPropertyForm, setShowNewAnnotationPropertyForm] = useState(false);
  const [refactorAction, setRefactorAction] = useState<editorApi.ClassRefactor | null>(null);
  const [selectedDatatype, setSelectedDatatype] = useState<string | null>(null);
  const [datatypeSearch, setDatatypeSearch] = useState("");
  const [datatypeDetails, setDatatypeDetails] = useState<editorApi.DatatypeDetails | null>(null);
  const [showNewDatatypeForm, setShowNewDatatypeForm] = useState(false);
  const [showNewIndividualForm, setShowNewIndividualForm] = useState(false);
  /** Alta de un individuo desde la pestaña «Individuos» de una clase. */
  const [showNewClassIndividualForm, setShowNewClassIndividualForm] = useState(false);
  const [showAddClassAssertionForm, setShowAddClassAssertionForm] = useState(false);
  const [showNewGlobalAnnotationForm, setShowNewGlobalAnnotationForm] = useState(false);
  const [selectedAnnotationKey, setSelectedAnnotationKey] = useState<string | null>(null);
  /**
   * Clave de la anotacion que se esta editando, o null si ninguna.
   *
   * Se guarda la clave y no un booleano para que elegir otra fila salga del
   * modo edicion sola: alcanza con compararla con la seleccionada, sin un
   * efecto que la limpie.
   */
  const [annotationEditKey, setAnnotationEditKey] = useState<string | null>(null);
  const [annotationSearch, setAnnotationSearch] = useState("");
  // Lo que efectivamente se consultó, que va un instante detrás de lo que el
  // usuario escribe: sin eso cada tecla dispara un pedido.
  const [annotationQuery, setAnnotationQuery] = useState("");
  const [annotationsPage, setAnnotationsPage] = useState<editorApi.OntologyAnnotations | null>(
    null,
  );
  const [annotationsLoading, setAnnotationsLoading] = useState(false);

  const [axioms, setAxioms] = useState<AxiomExample[]>([]);
  const [axiomsLoading, setAxiomsLoading] = useState(false);
  const [axiomSearch, setAxiomSearch] = useState("");
  // Lo que efectivamente se consultó, que va un instante detrás de lo que se
  // escribe: el filtro lo hace el servidor y así no se pide una página por tecla.
  const [axiomQuery, setAxiomQuery] = useState("");
  // Cuántos coinciden en total; la lista trae una página.
  const [axiomsTotal, setAxiomsTotal] = useState(0);
  const [axiomsPageSize, setAxiomsPageSize] = useState(100);
  const [axiomCategory, setAxiomCategory] = useState<AxiomCategory | "all">("all");
  // La página que se mira, atada a la búsqueda y la categoría con que se
  // eligió: si cambian, se vuelve a la primera sin un efecto que la resetee.
  const [axiomPage, setAxiomPage] = useState({ key: "", offset: 0 });
  // La pestaña abierta desde el panel de una clase, con el botón de una fila
  // de "Axiomas": muestra los axiomas que nombran a esa clase, con el elegido
  // primero. Mientras está, la búsqueda y la categoría no aplican; escribir o
  // elegir una categoría vuelve a la lista completa.
  const [axiomFocus, setAxiomFocus] = useState<{ subject: string; key: string } | null>(null);
  const axiomPageKey = `${axiomQuery}|${axiomCategory}|${axiomFocus?.subject ?? ""}|${axiomFocus?.key ?? ""}`;
  const axiomOffset = axiomPage.key === axiomPageKey ? axiomPage.offset : 0;

  const reasoner = useReasoner(
    project.id,
    editingLock.lockedByOther ? editingLock.lockedByName : null,
  );
  // Las dos vistas de clases y de axiomas: lo escrito, o lo que deduce el
  // razonador. Son excluyentes, como en Protégé.
  const [classHierarchyView, setClassHierarchyView] = useState<"asserted" | "inferred">("asserted");
  const [axiomsView, setAxiomsView] = useState<"asserted" | "inferred">("asserted");
  const [explanationOpen, setExplanationOpen] = useState(false);
  const inferredHierarchy = useInferredHierarchy(
    project.id,
    reasoner.usable && classHierarchyView === "inferred",
    reasoner.resultsKey,
  );
  const inferred = useInferredAxioms(
    project.id,
    reasoner.usable && axiomsView === "inferred",
    reasoner.resultsKey,
  );
  // Sin el razonador usable, las vistas inferidas no tienen qué mostrar.
  const effectiveClassView = reasoner.usable ? classHierarchyView : "asserted";
  const effectiveAxiomsView = reasoner.usable ? axiomsView : "asserted";
  const { applyStatus: applyReasonerStatus } = reasoner;
  // Los detalles traen lo inferido solo con el razonador usable: se vuelven a
  // pedir cada vez que cambia la foto calculada.
  const reasonerKey = `${reasoner.usable}:${reasoner.resultsKey}`;
  const [selectedAxiomId, setSelectedAxiomId] = useState<string | null>(start.selectedAxiom);
  const [showNewAxiomForm, setShowNewAxiomForm] = useState(false);
  const [axiomDraftType, setAxiomDraftType] = useState<string>(AXIOM_TYPES[0].id);
  const [axiomDraftFields, setAxiomDraftFields] = useState<Record<string, string>>({});
  // Modo de edición del panel de detalle: cualquier axioma se puede pasar a este
  // modo para reescribirlo a mano en sintaxis Manchester.
  const [axiomDraftEditor, setAxiomDraftEditor] = useState<"structured" | "manchester">("structured");
  const [axiomDraftManchester, setAxiomDraftManchester] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sugerencias de la API de enriquecimiento cargadas en el editor y sin
  // guardar: el panel de revisión y las marcas "API" del árbol y las listas.
  const [enrichmentReview, setEnrichmentReview] = useState<enrichmentApi.Review | null>(null);
  // La corrida cargada sin guardar, que se sabe antes que el detalle de sus
  // sugerencias: calcular el estado de cada una sobre una ontología grande
  // tarda, y mientras tanto se avisa en vez de que el panel aparezca de golpe.
  const [pendingReviewRun, setPendingReviewRun] = useState<enrichmentApi.EnrichmentRun | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);

  // Lo que sugirió la API y sigue cargado sin guardar. Se vuelve a pedir con
  // cada cambio (refreshTick) y al guardar o descartar (dirty): el estado de
  // cada sugerencia se calcula contra la ontología cargada.
  //
  // Primero se pregunta, barato, si hay algo cargado; solo entonces se pide el
  // detalle, que es lo que tarda.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pending = await enrichmentApi.fetchPendingReview(project.id);
        if (cancelled) return;
        setPendingReviewRun(pending);
        if (!pending) {
          setEnrichmentReview(null);
          return;
        }
        setReviewLoading(true);
        const review = await enrichmentApi.fetchReview(project.id);
        if (!cancelled) setEnrichmentReview(review);
      } catch {
        // Sin revisión el editor funciona igual; se reintenta en el próximo cambio.
      } finally {
        if (!cancelled) setReviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.id, refreshTick, dirty]);

  const apiSuggested = useMemo(
    () => new Set(Object.keys(enrichmentReview?.entities ?? {})),
    [enrichmentReview],
  );

  /**
   * Trae las secciones pedidas y las mezcla con lo que ya está cargado.
   *
   * Cada una reusa su última respuesta si la ontología no cambió: el editor se
   * desmonta al cambiar de pestaña, y reconstruirla para volver a mostrar lo
   * mismo cuesta segundos sobre una ontología grande.
   */
  const loadSections = useCallback(
    async (sections: CachedSection[]) => {
      const hintTimer = window.setTimeout(() => setSectionLoading(true), LOADING_HINT_MS);
      try {
        // Una sola consulta para todas: si la ontología cambió desde afuera,
        // descarta lo guardado antes de reusarlo.
        const state = await editorApi.syncStructureCache(project.id);

        const [parts, filesData] = await Promise.all([
          Promise.all(sections.map((section) => SECTION_FETCHERS[section](project.id))),
          editorApi.fetchOntologyFiles(project.id),
        ]);

        setStructure((previousStructure) =>
          parts.reduce(
            (accumulated, part) => ({ ...accumulated, ...part }),
            previousStructure ?? ({} as editorApi.OntologyStructure),
          ),
        );
        setFiles(filesData.files);
        // El editor se desmonta al cambiar de pestania, asi que el estado de
        // "sin guardar" se recupera del backend en vez de recordarse aca.
        setDirty(state.has_unsaved_changes);
        setLoadError(null);
      } catch (error) {
        setLoadError(uiText(error instanceof Error ? error.message : "No se pudo cargar la ontología", englishError(error, "The ontology could not be loaded.")));
      } finally {
        window.clearTimeout(hintTimer);
        setLoading(false);
        setSectionLoading(false);
      }
    },
    [project.id],
  );

  // El núcleo más lo que pida la pestaña abierta.
  const loadAll = useCallback(
    () => loadSections(["core", ...TAB_SECTIONS[subTab]]),
    [loadSections, subTab],
  );

  // Carga inicial estándar: loadAll pide datos async y recién ahí actualiza
  // el estado, igual que el fetch de sesión en App.tsx. Se desactiva esta
  // regla puntual porque su análisis no distingue ese caso de un setState
  // realmente síncrono dentro del efecto.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    loadAll();
  }, [loadAll]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchAnnotationProperties(project.id)
      .then((properties) => {
        if (!cancelled) setAnnotationProperties(properties);
      })
      .catch(() => {
        // Sin catálogo el formulario cae a las estándar; no vale cortar la
        // pantalla por esto.
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, refreshTick]);

  // Refresco para quien NO está editando: ve los cambios en curso del que sí,
  // aunque todavía no los haya guardado.
  //
  // Se entera por el pulso del proyecto, que trae el token de la ontología en
  // memoria sin pasar por el candado del gateway, y solo si cambió se pide la
  // estructura completa, que no es barata. El que edita queda excluido a
  // propósito: ya refresca con cada acción, y volver a pedir todo le agregaría
  // trabajo sin darle nada.
  //
  // El razonador es aparte y vale también para quien edita: las corridas son
  // compartidas, así que otra persona puede recalcular lo que uno ve sin que la
  // ontología cambie.
  // `{ subscribe: subscribePulse }` toma el campo `subscribe` y lo guarda con
  // otro nombre. Devuelve la función que cancela la suscripción: el efecto de
  // abajo la devuelve tal cual, y React la ejecuta como limpieza.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== project.id) return;

        const ontologyChanged = snapshot.ontologyToken !== previous.ontologyToken;
        const reasonerChanged =
          snapshot.pulse.ontology.reasoner !== previous.pulse.ontology.reasoner;

        if (ontologyChanged || reasonerChanged) {
          // Una edición de quien edita deja viejo el razonador de quien mira.
          editorApi
            .fetchOntologyRevision(project.id)
            .then(({ reasoner: reasonerStatus }) => applyReasonerStatus(reasonerStatus))
            .catch(() => {
              // Gateway caído: el próximo cambio lo vuelve a intentar, sin
              // molestar con un error por esto.
            });
        }
        if (ontologyChanged && !canEdit) loadAll();

        const now = snapshot.pulse;
        const before = previous.pulse;
        const fileChanged = now.ontology.file !== before.ontology.file;
        // Renombrar la que está en uso no mueve el token: el contenido es el
        // mismo. Lo guardado de la estructura lleva el nombre viejo.
        if (fileChanged && !ontologyChanged && !canEdit) {
          editorApi.invalidateStructureCache();
          loadAll();
        }
        // Otra persona eliminó la que se estaba mirando: la pantalla queda sin
        // ontología, y hay que decir por qué.
        if (before.ontology.file && !now.ontology.file && !canEdit) {
          setGoneNotice(before.ontology.file);
        }
        if (now.ontology.file) setGoneNotice(null);
        // La lista del selector: crear, cargar, renombrar o eliminar cualquiera.
        if (fileChanged || now.ontologies?.token !== before.ontologies?.token) {
          editorApi
            .fetchOntologyFiles(project.id)
            .then((filesData) => setFiles(filesData.files))
            .catch(() => {
              // Se queda con la lista que tenía; el próximo cambio la vuelve a pedir.
            });
        }
      }),
    [canEdit, project.id, loadAll, applyReasonerStatus, subscribePulse],
  );

  // Ejecuta una mutación contra el backend, refresca lo que esa operación pudo
  // haber cambiado y marca que hay cambios sin guardar. Centraliza el manejo de
  // errores y del estado "ocupado" para no repetirlo en cada handler.
  //
  // `affected` es lo que evita reconstruir la ontología entera por cada
  // edición: anotar una clase no cambia el árbol, y agregar una aserción no
  // cambia ninguna sección, solo el detalle del individuo. Por defecto se
  // invalida todo, que es más lento pero nunca deja la pantalla desactualizada.
  //
  // Devuelve si la operación salió bien. Quien abre un formulario lo necesita
  // para no cerrarlo cuando falla: cerrarlo igual borra lo que la persona
  // escribió y la obliga a tipearlo de nuevo para leer qué estuvo mal.
  // Qué secciones del cache deja viejas un cambio en estas anotaciones.
  //
  // Las tres llevan los nombres ya resueltos (`class_labels` y compañía), así
  // que si se nombra por anotación y la propiedad es una de la lista de
  // "Mostrar como", agregar, sacar o cambiar un valor puede cambiar el nombre
  // de la entidad: borrar la etiqueta que se veía tiene que dejar ver la
  // siguiente. `owl:deprecated` además saca una clase del árbol. Cualquier otra
  // anotación no toca ninguna, y no vale la pena rearmar el núcleo por ella: en
  // go-basic son segundos.
  const sectionsTouchedBy = useCallback(
    (...properties: string[]): CachedSection[] => {
      const byAnnotation =
        rendering.mode === "annotation" || rendering.mode === "prefixed_annotation";
      const mentions = properties.some(
        (property) =>
          byAnnotation && rendering.annotations.some((annotation) => annotation.iri === property),
      );
      if (mentions) return ALL_SECTIONS;
      return properties.includes(OWL_DEPRECATED) ? ["core"] : [];
    },
    [rendering],
  );

  // Con un modo que lleva prefijo, cambiar un prefijo cambia los nombres de
  // todo lo que vive en su espacio de nombres.
  const sectionsTouchedByPrefixes = (): CachedSection[] =>
    rendering.mode === "prefixed" || rendering.mode === "prefixed_annotation"
      ? ALL_SECTIONS
      : [];

  const runAction = useCallback(
    async (
      action: () => Promise<unknown>,
      successMessage?: string,
      affected: CachedSection[] = ALL_SECTIONS,
      /**
       * Quién se hace cargo de mostrar el error.
       *
       * Sin esto va al aviso de la pantalla, que es lo que corresponde cuando
       * la operación no tiene formulario abierto —quitar un axioma, por
       * ejemplo—. Cuando sí lo tiene, el formulario lo muestra junto al campo
       * y publicarlo además arriba de todo es el mismo texto dos veces.
       */
      onError?: (message: string) => void,
    ) => {
      setBusy(true);
      setActionError(null);
      try {
        await action();
        setDirty(true);

        // La revisión cambió por nuestra propia edición, así que se acepta el
        // número nuevo: lo que no está en `affected` sigue siendo válido.
        const { revision, reasoner: reasonerStatus } = await editorApi.fetchOntologyRevision(project.id);
        editorApi.invalidateStructureCache(affected);
        editorApi.acceptStructureRevision(project.id, revision);

        // Cualquier cambio deja viejo lo que calculó el razonador: la
        // pantalla lo marca y ofrece sincronizar.
        applyReasonerStatus(reasonerStatus);

        await loadAll();
        setRefreshTick((tick) => tick + 1);
        if (successMessage) {
          setStatusMessage(successMessage);
          window.setTimeout(() => setStatusMessage(null), 2500);
        }
        return true;
      } catch (error) {
        const message = uiText(error instanceof Error ? error.message : "Ocurrió un error inesperado", englishError(error, "An unexpected error occurred."));
        if (onError) onError(message);
        else setActionError(message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [loadAll, project.id, applyReasonerStatus],
  );

  // Valida un nombre local antes de mandarlo al backend; si es inválido,
  // muestra el error en el banner de acciones y no hace ningún pedido.
  const checkValidLocalName = useCallback((name: string) => {
    const error = validateLocalName(name);
    if (error) {
      setActionError(error);
      return false;
    }
    return true;
  }, []);



  // El nombre que ve el usuario, para cualquier entidad. La ontología puede no
  // traer etiqueta para todo, así que el final de la IRI queda como respaldo.
  //
  // Uno solo para las tres clases de entidad: el mismo nombre tiene que salir
  // en el árbol, en un combo y adentro de un axioma. Antes solo las clases
  // tenían mapa y las propiedades e individuos caían siempre a la IRI, así que
  // en una ontología OBO la misma lista mezclaba "molecular_function" con
  // "GO_0003674".
  const classLabels = structure?.class_labels;
  const propertyLabels = structure?.property_labels;
  const individualLabels = structure?.individual_labels;
  const entityNameOf = useMemo(() => {
    const labelMaps = [classLabels, propertyLabels, individualLabels];
    return (iri: string) => {
      for (const labelMap of labelMaps) {
        const label = labelMap?.[iri];
        if (label) return label;
      }
      return entityDisplayName(iri);
    };
  }, [classLabels, propertyLabels, individualLabels]);

  // Por el nombre que se ve, y otra vez al cambiar "Mostrar como". El gateway
  // manda primero los SubClassOf escritos y después los que salen de una
  // definición, cada tanda por IRI: el árbol y las fichas mostraban primero
  // las primitivas y después las definidas, y en portugués "QuatroQueijos"
  // quedaba donde va "FourSeasons".
  const byName = useCallback(
    (a: string, b: string) => entityNameOf(a).localeCompare(entityNameOf(b)),
    [entityNameOf],
  );

  const classParentsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    (structure?.subclass_relations ?? []).forEach(({ sub, super: sup }) => {
      if (!sub || !sup) return;
      const list = map.get(sub) ?? [];
      list.push(sup);
      map.set(sub, list);
    });
    map.forEach((list) => list.sort(byName));
    return map;
  }, [structure, byName]);

  const classChildrenMap = useMemo(() => {
    const map = new Map<string, string[]>();
    (structure?.subclass_relations ?? []).forEach(({ sub, super: sup }) => {
      if (!sub || !sup) return;
      const list = map.get(sup) ?? [];
      list.push(sub);
      map.set(sup, list);
    });
    map.forEach((list) => list.sort(byName));
    return map;
  }, [structure, byName]);

  // Las relaciones que no declara ningún axioma, sino la definición de la clase:
  // `MeatyPizza EquivalentTo Pizza and (...)` dice que es una Pizza sin escribir
  // ninguna superclase. El árbol las marca para que se entienda de dónde sale
  // esa rama, y para que nadie espere poder borrarlas desde acá.
  // Lo que viene de un import: se muestra, pero no se renombra ni se borra.
  const importedEntities = useMemo(
    () => new Set(structure?.imported_entities ?? []),
    [structure?.imported_entities],
  );

  // Las aristas `padre>hijo` que afirma un import: se dibujan, no se quitan.
  const importedEdges = useMemo(() => {
    const edges = new Set<string>();
    (structure?.subclass_relations ?? []).forEach(({ sub, super: sup, imported }) => {
      if (sub && sup && imported === "true") edges.add(`${sup}>${sub}`);
    });
    return edges;
  }, [structure]);

  const derivedEdges = useMemo(() => {
    const edges = new Set<string>();
    (structure?.subclass_relations ?? []).forEach(({ sub, super: sup, origin }) => {
      if (sub && sup && origin === "equivalence") edges.add(`${sup}>${sub}`);
    });
    return edges;
  }, [structure]);

  // Las clases que dibuja el árbol. owl:Thing no está entre ellas: es la raíz
  // misma, el encabezado del árbol, y no una clase más que cuelgue de algo.
  const treeClassSet = useMemo(() => new Set(structure?.classes ?? []), [structure]);

  const rootClasses = useMemo(() => {
    const classes = structure?.classes ?? [];
    // Un padre que no está en el árbol no cuenta. `Alimento SubClassOf
    // owl:Thing` es un axioma real —el panel lo muestra y deja quitarlo—, pero
    // colgar de owl:Thing es justamente ser raíz.
    const parentless = new Set(
      classes.filter(
        (iri) => !(classParentsMap.get(iri) ?? []).some((parent) => treeClassSet.has(parent)),
      ),
    );

    // Tener padre no alcanza para colgar de algún lado: si A y B se declaran
    // superclase una de la otra —cada una definida en términos de la otra—,
    // ninguna queda sin padre y ninguna es alcanzable desde una raíz, así que
    // las dos desaparecían del árbol. Se las sube al primer nivel: mostrarlas
    // donde se las puede encontrar es mejor que no mostrarlas.
    const reachable = new Set<string>();
    const pending = [...parentless];
    while (pending.length > 0) {
      const current = pending.pop() as string;
      if (reachable.has(current)) continue;
      reachable.add(current);
      pending.push(...(classChildrenMap.get(current) ?? []));
    }

    return classes
      .filter((iri) => parentless.has(iri) || !reachable.has(iri))
      .sort((a, b) => entityNameOf(a).localeCompare(entityNameOf(b)));
  }, [structure, treeClassSet, classParentsMap, classChildrenMap, entityNameOf]);

  // La jerarquía según el razonador, armada igual que la asertada pero desde
  // las relaciones inferidas.
  const inferredParentsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    inferredHierarchy.relations.forEach(({ sub, super: sup }) => {
      if (!sub || !sup) return;
      map.set(sub, [...(map.get(sub) ?? []), sup]);
    });
    return map;
  }, [inferredHierarchy.relations]);

  const inferredChildrenMap = useMemo(() => {
    const map = new Map<string, string[]>();
    inferredHierarchy.relations.forEach(({ sub, super: sup }) => {
      if (!sub || !sup) return;
      map.set(sup, [...(map.get(sup) ?? []), sub]);
    });
    map.forEach((children) => children.sort((a, b) => entityNameOf(a).localeCompare(entityNameOf(b))));
    return map;
  }, [inferredHierarchy.relations, entityNameOf]);

  const inferredRootClasses = useMemo(
    () =>
      (structure?.classes ?? [])
        .filter((iri) => (inferredParentsMap.get(iri) ?? []).length === 0)
        .sort((a, b) => entityNameOf(a).localeCompare(entityNameOf(b))),
    [structure, inferredParentsMap, entityNameOf],
  );

  // Lo que aporta el razonador: una arista que no está en la jerarquía
  // asertada (ni por SubClassOf ni por una definición). Una raíz cuenta como
  // hija de owl:Thing. Bajo owl:Nothing no se marca: colgar de ahí ya es lo
  // que dice «insatisfacible», y repetirlo en cada fila le quitaba lugar al
  // nombre.
  const rootClassSet = useMemo(() => new Set(rootClasses), [rootClasses]);
  const isInferredEdge = useCallback(
    (parent: string | undefined, iri: string) =>
      iri === OWL_NOTHING || parent === OWL_NOTHING
        ? false
        : parent === undefined
          ? !rootClassSet.has(iri)
          : !(classChildrenMap.get(parent) ?? []).includes(iri),
    [rootClassSet, classChildrenMap],
  );
  // owl:Nothing es un nodo del árbol inferido y no una clase de la ontología:
  // no abre un detalle.
  const selectInferredClass = useCallback((iri: string) => {
    if (iri !== OWL_NOTHING) setSelectedClass(iri);
  }, []);

  const normalizedSearch = search.trim().toLowerCase();
  // Los padres del árbol que se está mirando: en la jerarquía inferida una
  // clase puede colgar de otro lado que en la asertada, y el buscador y el
  // camino hasta la elegida tienen que seguir al árbol que se ve.
  const treeParentsMap = effectiveClassView === "inferred" ? inferredParentsMap : classParentsMap;

  const directClassMatches = useMemo(() => {
    if (!normalizedSearch) return null;
    return new Set(
      (structure?.classes ?? []).filter((iri) =>
        matchesEntity(iri, entityNameOf(iri), normalizedSearch),
      ),
    );
  }, [structure, normalizedSearch, entityNameOf]);

  const matchingClassIds = useMemo(() => {
    if (!directClassMatches) return null;
    const ids = new Set<string>();
    directClassMatches.forEach((iri) => {
      ids.add(iri);
      let parents = treeParentsMap.get(iri) ?? [];
      // Se marcan los ancestros para que el resultado quede visible en el árbol.
      const seen = new Set<string>();
      while (parents.length > 0) {
        const next: string[] = [];
        parents.forEach((parentIri) => {
          if (seen.has(parentIri)) return;
          seen.add(parentIri);
          ids.add(parentIri);
          next.push(...(treeParentsMap.get(parentIri) ?? []));
        });
        parents = next;
      }
    });
    return ids;
  }, [directClassMatches, treeParentsMap]);

  // Con búsqueda, cada rama contiene solo coincidencias directas y sus
  // ancestros. Sin filtrar los hijos, al abrir la ruta hasta «Estudiante» se
  // veían también sus hermanos (por ejemplo «Profesor») y parecían resultados.
  const visibleClassChildrenMap = useMemo(() => {
    const source = effectiveClassView === "inferred" ? inferredChildrenMap : classChildrenMap;
    if (!matchingClassIds) return source;
    const visible = new Map<string, string[]>();
    source.forEach((children, parent) => {
      const kept = children.filter((iri) => matchingClassIds.has(iri));
      if (kept.length > 0) visible.set(parent, kept);
    });
    return visible;
  }, [effectiveClassView, inferredChildrenMap, classChildrenMap, matchingClassIds]);

  // La anotacion elegida se busca en la pagina que se esta mostrando, que es la
  // misma lista sobre la que se hizo clic.
  //
  // La estructura no sirve de fuente: las anotaciones no viajan en ella. Se
  // piden aparte y paginadas -en go-basic son 78 MB de JSON-, y `CachedSection`
  // las excluye a proposito. Buscarlas ahi no encontraba nunca nada, asi que
  // elegir una de la lista dejaba el panel pidiendo que se eligiera una.
  //
  // Se guarda la clave y no la fila porque la pagina se rehace en cada carga
  // -al buscar, y despues de cada mutacion-, y una referencia guardada quedaria
  // apuntando a un objeto que ya no se dibuja.
  const selectedAnnotation = useMemo(
    () =>
      selectedAnnotationKey === null
        ? null
        : (annotationsPage?.annotation_assertions ?? []).find(
            (entry) => annotationKey(entry) === selectedAnnotationKey,
          ) ?? null,
    [annotationsPage, selectedAnnotationKey],
  );

  // Dónde se crean las entidades nuevas: el espacio que diga la política.
  // El inicio lo decide el gateway, que es el que crea: es la IRI de la ontología
  // o, si es anónima, una generada para el proyecto.
  const base = namingNamespace(namingPolicy, structure?.entity_iri_start ?? structure?.iri ?? null);

  // Selección "resuelta": si lo elegido por el usuario ya no existe (por
  // ejemplo, se eliminó la clase), se cae al primer elemento disponible.
  // Se calcula en cada render en lugar de sincronizarse con un efecto, para
  // no arrastrar un estado que puede quedar desactualizado.
  // Un Set y no `includes`: la comprobación de abajo corre en cada render y la
  // lista son decenas de miles de clases.
  const classSet = useMemo(() => new Set(structure?.classes ?? []), [structure?.classes]);

  // Guarda dónde está el usuario, para volver al mismo lugar si sale del
  // editor. Se guarda lo que eligió y no lo resuelto: si la clase no existe
  // en este momento —la ontología todavía está cargando— tiene que seguir
  // guardada para cuando llegue.
  useEffect(() => {
    writeEditorSnapshot(project.id, {
      subTab,
      classSearch: search,
      selectedClass,
      classTab,
      expandedClasses: [...expanded],
      propertyKind: selectedPropertyKind,
      propertySearch,
      selectedProperty,
      expandedProperties: [...expandedProperties],
      individualSearch,
      selectedIndividual,
      selectedAxiom: selectedAxiomId,
    });
  }, [
    project.id,
    subTab,
    search,
    selectedClass,
    classTab,
    expanded,
    selectedPropertyKind,
    propertySearch,
    selectedProperty,
    expandedProperties,
    individualSearch,
    selectedIndividual,
    selectedAxiomId,
  ]);

  const resolvedSelectedClass = useMemo(() => {
    // Al abrir no se elige nada: caer en la primera clase ordenada por IRI
    // abría el árbol en un término cualquiera (en GO, GO_0000001). El panel ya
    // sabe pedir que se elija una.
    //
    // La comprobación sigue haciendo falta para cuando lo elegido deja de
    // existir, por ejemplo si otro usuario lo borró.
    return selectedClass && classSet.has(selectedClass) ? selectedClass : null;
  }, [selectedClass, classSet]);
  const currentPropertyList = useMemo(() => {
    if (!structure) return [];
    const list =
      selectedPropertyKind === "object"
        ? structure.object_properties
        : selectedPropertyKind === "data"
          ? structure.data_properties
          : structure.annotation_properties;
    // Puede no haber llegado todavía: la sección se pide al abrir la pestaña.
    return list ?? [];
  }, [structure, selectedPropertyKind]);

  const resolvedSelectedProperty = useMemo(() => {
    if (selectedProperty && currentPropertyList.includes(selectedProperty)) return selectedProperty;
    return currentPropertyList[0] ?? null;
  }, [selectedProperty, currentPropertyList]);

  // Los propios primero y después los de XSD que usa: los propios son los
  // que se editan.
  const sortedDatatypes = useMemo(() => {
    const all = structure?.datatypes ?? [];
    return [...all].sort((a, b) => {
      const byStandard = Number(isStandardIri(a)) - Number(isStandardIri(b));
      if (byStandard !== 0) return byStandard;
      return isStandardIri(a) ? prefixedDatatype(a).localeCompare(prefixedDatatype(b)) : byName(a, b);
    });
  }, [structure?.datatypes, byName]);

  const resolvedSelectedDatatype = useMemo(() => {
    if (selectedDatatype && sortedDatatypes.includes(selectedDatatype)) return selectedDatatype;
    return sortedDatatypes[0] ?? null;
  }, [selectedDatatype, sortedDatatypes]);

  const resolvedSelectedIndividual = useMemo(() => {
    if (selectedIndividual && (structure?.individuals ?? []).includes(selectedIndividual)) {
      return selectedIndividual;
    }
    return structure?.individuals?.[0] ?? null;
  }, [selectedIndividual, structure]);

  // El texto de cada axioma del listado, con los nombres en el modo elegido.
  // `symbolicIris` trae las IRIs sin resolver; `symbolic` es el respaldo para
  // un gateway anterior a que ese campo existiera.
  //
  // Se resuelven todos de una vez y no al dibujar cada fila: el buscador
  // también compara contra este texto, y resolver miles de axiomas en cada
  // tecla es una sustitución con callback por axioma y por pulsación.
  const axiomTexts = useMemo(() => {
    const texts = new Map<string, string>();
    [...axioms, ...inferred.axioms].forEach((axiom) => {
      texts.set(
        axiom.id,
        axiom.symbolicIris
          ? shortenManchesterText(axiom.symbolicIris, entityNameOf)
          : axiom.symbolic,
      );
    });
    return texts;
  }, [axioms, inferred.axioms, entityNameOf]);

  const axiomText = useCallback(
    (axiom: AxiomExample) => axiomTexts.get(axiom.id) ?? axiom.symbolic,
    [axiomTexts],
  );

  // Los asertados ya llegan filtrados y paginados del servidor. Los inferidos
  // llegan enteros y se filtran acá, con el mismo criterio.
  const filteredAxioms = useMemo(() => {
    if (effectiveAxiomsView === "asserted") return axioms;
    const normalizedSearch = axiomQuery.toLowerCase();
    return inferred.axioms.filter((axiom) => {
      if (axiomCategory !== "all" && axiom.category !== axiomCategory) return false;
      if (!normalizedSearch) return true;
      // Se busca también por el texto que se ve: con el modo en etiqueta, la
      // IRI de `manchester` dice `MeatTopping` mientras la pantalla muestra
      // `CoberturaDeCarne`, y escribir lo que uno lee no encontraba nada. Las
      // IRIs se siguen mirando, para poder buscar por ellas igual.
      return (
        (axiomTexts.get(axiom.id) ?? "").toLowerCase().includes(normalizedSearch) ||
        axiom.manchester.toLowerCase().includes(normalizedSearch) ||
        axiom.typeId.toLowerCase().includes(normalizedSearch)
      );
    });
  }, [effectiveAxiomsView, axioms, inferred.axioms, axiomQuery, axiomCategory, axiomTexts]);

  const resolvedSelectedAxiomId = useMemo(() => {
    if (selectedAxiomId && filteredAxioms.some((axiom) => axiom.id === selectedAxiomId)) {
      return selectedAxiomId;
    }
    return filteredAxioms[0]?.id ?? null;
  }, [selectedAxiomId, filteredAxioms]);

  const selectedAxiom = useMemo(
    () => filteredAxioms.find((axiom) => axiom.id === resolvedSelectedAxiomId) ?? null,
    [filteredAxioms, resolvedSelectedAxiomId],
  );

  // El borrador de "Detalles" arranca de nuevo desde los valores guardados
  // cada vez que cambia el axioma seleccionado, igual que el resto de
  // formularios de edición puntual del editor.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setAxiomDraftType(selectedAxiom?.typeId ?? AXIOM_TYPES[0].id);
    setAxiomDraftFields(selectedAxiom?.fields ?? {});
    // El axioma puede venir marcado como "manchester" desde el backend
    // (porque no tiene forma estructurada posible) o como "structured": en
    // ambos casos arrancamos el borrador en el mismo modo que ya tiene, y
    // recién ahí el usuario puede pasarlo manualmente a Manchester.
    setAxiomDraftEditor(selectedAxiom?.editor ?? "structured");
    setAxiomDraftManchester(manchesterVisible(selectedAxiom?.manchester ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAxiom?.id]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // `axiomDraftMeta` puede no existir: hay tipos OWL (p. ej. cadenas de
  // propiedades, definiciones de datatype) que no tienen catálogo
  // estructurado en el frontend. Esos axiomas sólo se pueden editar en modo
  // Manchester, así que el resto del panel tiene que tolerar que esto sea
  // `undefined` en vez de asumir que todo axioma tiene campos estructurados.
  const axiomDraftMeta = AXIOM_TYPE_MAP[axiomDraftType];

  // Al buscar, el árbol se abre hasta cada coincidencia, por un solo camino: el
  // mismo que muestra el breadcrumb. Abrirlos todos la repetiría una vez por
  // camino, y en una ontología grande una sola clase puede tener cientos. Los
  // demás quedan cerrados, a la vista, para abrirlos a mano.
  const searchOpen = useMemo(() => {
    if (!directClassMatches || !matchingClassIds) return null;
    // Cada coincidencia ocupa al menos una fila.
    if (directClassMatches.size > SEARCH_OPEN_ROWS) return { ids: EMPTY_IDS, tooMany: true };

    const onPath = new Set<string>();
    directClassMatches.forEach((iri) => {
      const seen = new Set([iri]);
      for (let current = iri; ; ) {
        const parent = (treeParentsMap.get(current) ?? [])
          .filter((candidate) => !seen.has(candidate) && treeClassSet.has(candidate))
          .sort(byName)[0];
        if (!parent) break;
        seen.add(parent);
        onPath.add(parent);
        current = parent;
      }
    });

    const roots = (effectiveClassView === "inferred" ? inferredRootClasses : rootClasses).filter(
      (iri) => matchingClassIds.has(iri),
    );
    const fits = treeFitsIn(SEARCH_OPEN_ROWS, roots, visibleClassChildrenMap, onPath);
    return { ids: fits ? onPath : EMPTY_IDS, tooMany: !fits };
  }, [
    directClassMatches,
    matchingClassIds,
    treeParentsMap,
    treeClassSet,
    byName,
    effectiveClassView,
    inferredRootClasses,
    rootClasses,
    visibleClassChildrenMap,
  ]);

  // Lo que se cerró a mano de lo que abrió la búsqueda. Lleva la búsqueda para
  // que otra empiece con todo abierto, sin tener que limpiarlo.
  const [searchClosed, setSearchClosed] = useState({ search: "", ids: EMPTY_IDS });
  const closedInSearch = searchClosed.search === normalizedSearch ? searchClosed.ids : EMPTY_IDS;

  const toggleClassNode = (id: string) => {
    const flip = (ids: ReadonlySet<string>) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    };
    // Lo que abrió la búsqueda no está en `expanded`, que guarda lo abierto a
    // mano: al borrar la búsqueda, el árbol vuelve a como estaba.
    if (searchOpen?.ids.has(id)) {
      setSearchClosed({ search: normalizedSearch, ids: flip(closedInSearch) });
    } else {
      setExpanded(flip);
    }
  };

  // Nodos que deben verse expandidos: los que el usuario abrió a mano, más
  // el camino hacia la clase seleccionada (para que siempre quede visible), más
  // los que abre la búsqueda.
  const effectiveExpanded = useMemo(() => {
    const next = new Set(expanded);
    if (resolvedSelectedClass) {
      let parents = treeParentsMap.get(resolvedSelectedClass) ?? [];
      const seen = new Set<string>();
      while (parents.length > 0) {
        const nextParents: string[] = [];
        parents.forEach((parentIri) => {
          if (seen.has(parentIri)) return;
          seen.add(parentIri);
          next.add(parentIri);
          nextParents.push(...(treeParentsMap.get(parentIri) ?? []));
        });
        parents = nextParents;
      }
    }
    searchOpen?.ids.forEach((iri) => next.add(iri));
    closedInSearch.forEach((iri) => next.delete(iri));
    return next;
  }, [expanded, resolvedSelectedClass, treeParentsMap, searchOpen, closedInSearch]);

  // Al borrar la búsqueda vuelve a aparecer el resto del árbol, y la clase elegida
  // quedaba fuera de la vista. Se mueve solo el árbol y no la página. Con
  // `useLayoutEffect`, para que no se alcance a ver el árbol arriba de todo.
  const classTreeRef = useRef<HTMLDivElement>(null);
  const wasSearchingRef = useRef(false);
  useLayoutEffect(() => {
    const isSearching = normalizedSearch !== "";
    const cleared = wasSearchingRef.current && !isSearching;
    wasSearchingRef.current = isSearching;
    if (!cleared) return;

    const tree = classTreeRef.current;
    const row = tree?.querySelector(".oe-tree-row-active");
    if (!tree || !row) return;
    const treeBox = tree.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top >= treeBox.top && rowBox.bottom <= treeBox.bottom) return;
    tree.scrollTop += rowBox.top - treeBox.top - (tree.clientHeight - rowBox.height) / 2;
  }, [normalizedSearch]);

  // El detalle del tipo de dato elegido, como el de una propiedad: se pide al
  // elegirlo y después de cada edición.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (subTab !== "datatypes" || !resolvedSelectedDatatype) {
      setDatatypeDetails(null);
      return;
    }
    let cancelled = false;
    editorApi
      .fetchDatatypeDetails(project.id, resolvedSelectedDatatype)
      .then((data) => {
        if (!cancelled) setDatatypeDetails(data);
      })
      .catch(() => {
        if (!cancelled) setDatatypeDetails(null);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, resolvedSelectedDatatype, project.id, refreshTick]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // El dominio/rango/características de la propiedad seleccionada no viene
  // en la foto general: se pide aparte cuando cambia la selección (o el
  // tipo objeto/datos) o después de cualquier mutación relevante. Mismo
  // criterio que el efecto de carga inicial de más arriba.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (subTab !== "properties" || !resolvedSelectedProperty) {
      setPropertyDetails(null);
      setPropertyDetailsLoading(false);
      return;
    }
    let cancelled = false;
    setPropertyDetailsLoading(true);
    editorApi
      .fetchPropertyDetails(project.id, resolvedSelectedProperty, selectedPropertyKind)
      .then((data) => {
        if (!cancelled) setPropertyDetails(data);
      })
      .catch(() => {
        if (!cancelled) setPropertyDetails(null);
      })
      .finally(() => {
        if (!cancelled) setPropertyDetailsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, resolvedSelectedProperty, selectedPropertyKind, project.id, refreshTick, reasonerKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // El buscador de anotaciones consulta al servidor, así que se espera a que el
  // usuario deje de escribir en vez de pedir una página por tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => setAnnotationQuery(annotationSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [annotationSearch]);

  // La página de anotaciones: al abrir la pestaña, al cambiar la búsqueda y
  // después de cualquier mutación.
  useEffect(() => {
    if (subTab !== "annotations") return;
    let cancelled = false;
    const hintTimer = window.setTimeout(() => {
      if (!cancelled) setAnnotationsLoading(true);
    }, LOADING_HINT_MS);
    editorApi
      .fetchAnnotationAssertions(project.id, { query: annotationQuery })
      .then((data) => {
        if (!cancelled) setAnnotationsPage(data);
      })
      .catch(() => {
        if (!cancelled) setAnnotationsPage(null);
      })
      .finally(() => {
        window.clearTimeout(hintTimer);
        if (!cancelled) setAnnotationsLoading(false);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(hintTimer);
    };
  }, [subTab, annotationQuery, project.id, refreshTick]);

  // Igual que el de propiedades: la clase seleccionada pide sus individuos y
  // anotaciones cuando cambia la selección o después de una mutación.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (subTab !== "classes" || !resolvedSelectedClass) {
      setClassDetails(null);
      setClassDetailsLoadingFor(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setClassDetails(null);
    setClassDetailsLoadingFor(resolvedSelectedClass);
    editorApi
      .fetchClassDetails(project.id, resolvedSelectedClass, controller.signal)
      .then((data) => {
        if (!cancelled) setClassDetails(data);
      })
      .catch(() => {
        if (!cancelled) setClassDetails(null);
      })
      .finally(() => {
        if (!cancelled) setClassDetailsLoadingFor(null);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [subTab, resolvedSelectedClass, project.id, refreshTick, reasonerKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Lo mismo para el individuo: sus clases, sus aserciones y sus anotaciones.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (subTab !== "individuals" || !resolvedSelectedIndividual) {
      setIndividualDetails(null);
      return;
    }
    let cancelled = false;
    editorApi
      .fetchIndividualDetails(project.id, resolvedSelectedIndividual)
      .then((data) => {
        if (!cancelled) setIndividualDetails(data);
      })
      .catch(() => {
        if (!cancelled) setIndividualDetails(null);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, resolvedSelectedIndividual, project.id, refreshTick, reasonerKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // El buscador de axiomas consulta al servidor igual que el de anotaciones.
  useEffect(() => {
    const timer = window.setTimeout(() => setAxiomQuery(axiomSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [axiomSearch]);

  // Una página de axiomas: se pide sólo mientras la pestaña "Axiomas" está
  // abierta, al cambiar la búsqueda o la categoría, y después de cualquier
  // mutación (refreshTick). El filtro y el corte los hace el servidor sobre la
  // ontología entera: mandar todos los axiomas de una ontología grande no
  // escala, igual que no escalaba con las anotaciones.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (subTab !== "axioms") {
      return;
    }
    let cancelled = false;
    setAxiomsLoading(true);
    editorApi
      .fetchAxioms(project.id, {
        query: axiomQuery,
        category: axiomCategory,
        offset: axiomOffset,
        subject: axiomFocus?.subject,
        key: axiomFocus?.key,
      })
      .then((axiomsData) => {
        if (!cancelled) {
          setAxioms(mapAxiomsResponse(axiomsData.axioms as unknown[]));
          setAxiomsTotal(axiomsData.total ?? 0);
          if (axiomsData.limit) setAxiomsPageSize(axiomsData.limit);
        }
      })
      .catch(() => {
        // se mantiene lo que ya había, igual que antes
      })
      .finally(() => {
        if (!cancelled) setAxiomsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, axiomQuery, axiomCategory, axiomOffset, axiomFocus, project.id, refreshTick]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // --- Handlers: ontología (subir / elegir / guardar) ---

  // Va a un banner fijo y no al toast de exito: la ontologia quedo incompleta,
  // y eso el usuario lo tiene que poder leer con calma en vez de perderselo en
  // dos segundos y medio.
  //
  // Al agregar un import el aviso se suma al que hubiera: lo que faltaba al
  // abrir la ontología sigue faltando.
  const reportMissingImports = useCallback((missing: string[], afterAddingImport = false) => {
    if (missing.length === 0) return;
    const text =
      uiText(
        afterAddingImport
          ? `El import se agregó, pero ${missing.length} de los que trae a su vez no se pudieron resolver, así que sus axiomas no están: `
          : `No se pudieron resolver ${missing.length} import(s) de la ontología. Se cargó sin ellos, así que los axiomas que venían de ahí no están: `,
        afterAddingImport
          ? `The import was added, but ${missing.length} nested import(s) could not be resolved, so their axioms are unavailable: `
          : `${missing.length} ontology import(s) could not be resolved. The ontology was loaded without them, so their axioms are unavailable: `,
      ) + missing.join(", ");
    setLoadWarning((current) => (afterAddingImport && current ? `${current} ${text}` : text));
  }, []);

  const enterEditingFor = async (action: () => void) => {
    if (canEdit) {
      action();
      return;
    }
    if (await editingLock.acquire(loadAll)) action();
  };

  const handleUploadClick = () => {
    void enterEditingFor(() => fileInputRef.current?.click());
  };

  const handleCreateOntologyClick = () => {
    void enterEditingFor(() => setOntologyFilesDialog("create"));
  };

  // El aviso empieza al elegir el archivo y no cuando el servidor lo anuncia en
  // el pulso: una ontología grande tarda en subir, y hasta que no llega entera
  // el servidor no empezó a cargarla.
  const uploadOntologyFile = (file: File) => {
    setLoadWarning(null);
    runAction(async () => {
      onLoadingChange?.(file.name);
      try {
        const result = await editorApi.uploadOntology(project.id, file);
        setDirty(false);
        setSelectedClass(null);
        reportMissingImports(result.missing_imports);
      } finally {
        onLoadingChange?.(null);
      }
    }, t(`"${file.name}" cargado`, `"${file.name}" uploaded`));
  };

  const selectOntologyFile = (filename: string) => {
    setLoadWarning(null);
    runAction(async () => {
      onLoadingChange?.(filename);
      try {
        // Cambiar de ontologia la vuelve a cargar en el gateway, asi que los
        // imports rotos aparecen de nuevo y hay que volver a avisarlos.
        const result = await editorApi.selectOntology(project.id, filename);
        setDirty(false);
        setSelectedClass(null);
        reportMissingImports(result.missing_imports);
      } finally {
        onLoadingChange?.(null);
      }
    });
  };

  // Cargar o cambiar de ontología reemplaza la que el gateway tiene en memoria,
  // y lo editado desde el último guardado vive solo ahí: con trabajo pendiente
  // se pregunta antes, igual que al salir del modo edición. Se pregunta después
  // de elegir el archivo y no antes de abrir el selector, para poder nombrarlo
  // y para no molestar si al final no se elige nada.
  const handleFileChosen = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // Sin ontología cargada no hay nada que perder, y esa pantalla tampoco
    // dibuja el diálogo: preguntar ahí dejaría la carga trabada.
    if (dirty && structure?.has_ontology) {
      setPendingLoad({ kind: "upload", file });
      return;
    }
    uploadOntologyFile(file);
  };

  /**
   * Pone el editor al día después de crear, renombrar o eliminar una ontología
   * desde su ventana.
   *
   * Crear deja abierta la nueva, así que la ventana se cierra. Renombrar y
   * eliminar la dejan abierta, para seguir ordenando: si la eliminada era la
   * abierta, detrás queda la pantalla de "sin ontología".
   */
  const handleOntologyFilesChange = (change: OntologyFilesChange) => {
    const label = change.label ? ` (${change.label})` : "";
    let message: string;
    if (change.kind === "created") {
      setOntologyFilesDialog(null);
      setDirty(false);
      setSelectedClass(null);
      setLoadWarning(null);
      setGoneNotice(null);
      message = t(`Se creó ${change.file}${label}`, `${change.file} created${label}`);
    } else if (change.kind === "renamed") {
      message = t(
        `${change.previous} pasó a llamarse ${change.file}${label}`,
        `${change.previous} renamed to ${change.file}${label}`,
      );
    } else {
      if (change.wasCurrent) {
        setDirty(false);
        setSelectedClass(null);
      }
      message = t(`Se eliminó ${change.file}${label}`, `${change.file} deleted${label}`);
    }

    // Lo guardado de la estructura lleva el nombre del archivo de antes.
    editorApi.invalidateStructureCache();
    void loadAll().then(() => setRefreshTick((tick) => tick + 1));
    editorApi
      .fetchOntologyRevision(project.id)
      .then(({ reasoner: reasonerStatus }) => applyReasonerStatus(reasonerStatus))
      .catch(() => {
        // Sin ontología abierta, o gateway caído: el razonador se ve al volver.
      });
    setStatusMessage(message);
    window.setTimeout(() => setStatusMessage(null), 2500);
  };

  const handleSelectOntologyFile = (filename: string) => {
    if (filename === structure?.current_file) return;
    void enterEditingFor(() => {
      if (dirty) {
        setPendingLoad({ kind: "select", filename });
        return;
      }
      selectOntologyFile(filename);
    });
  };

  // No pasa por `runAction` a propósito: ese helper marca dirty en true después
  // de cada acción, que es lo correcto para una edición pero justo lo contrario
  // de lo que hace guardar. Además guardar no cambia la estructura, así que se
  // ahorra el refetch completo.
  const handleSave = async (justification?: string) => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await editorApi.saveOntology(
        project.id,
        structure?.current_file ?? undefined,
        justification,
      );
      setDirty(false);
      setStatusMessage(
        result.commit
          ? t(`Guardado como ${result.commit.label}`, `Saved as ${result.commit.label}`)
          : t("No había cambios para guardar", "There were no changes to save"),
      );
      window.setTimeout(() => setStatusMessage(null), 2500);
    } catch (error) {
      // El backend rechaza guardar cuando la ontología quedó igual que en el
      // último commit: se editó y se deshizo, que para el modelo es no haber
      // editado. No es una falla, así que va como aviso, y deja de figurar
      // como pendiente porque no hay nada pendiente.
      if ((error as editorApi.ApiError)?.code === "no_changes") {
        setDirty(false);
        setStatusMessage(t("No hay cambios para guardar", "There are no changes to save"));
        window.setTimeout(() => setStatusMessage(null), 2500);
      } else {
        setActionError(uiText(error instanceof Error ? error.message : "Ocurrió un error inesperado", englishError(error, "An unexpected error occurred.")));
      }
    } finally {
      setBusy(false);
    }
  };

  // Quien puede justificar ve primero el diálogo, para escribir la
  // justificación del guardado sin tener que ir después a la auditoría. Quien
  // no puede, guarda directo.
  const requestSave = () => {
    if (!canJustify) {
      handleSave();
      return;
    }
    setSaveJustification("");
    setPendingSave(true);
  };

  // --- Handlers: clases ---

  /** Crea con identificador y etiqueta; devuelve la IRI para seguir. */
  const createById = async (
    kind: "class" | "object" | "data" | "annotation" | "datatype" | "individual",
    label: string,
  ) => (await editorApi.createEntityWithId(project.id, kind, label)).iri;

  const handleAddRootClass = async (name: string) => {
    if (byId) {
      const ok = await runAction(() => createById("class", name), undefined, ["core"]);
      if (ok) setShowNewClassForm(false);
      return;
    }
    if (!checkValidLocalName(name)) return;
    const ok = await runAction(
      () => editorApi.addClass(project.id, `${base}${name}`), undefined, ["core"]);
    if (ok) setShowNewClassForm(false);
  };

  const handleAddParent = (parentIri: string) => {
    setShowAddParentForm(false);
    if (!resolvedSelectedClass) return;
    runAction(() => editorApi.addSubclass(project.id, resolvedSelectedClass, parentIri), undefined, ["core"]);
  };

  const handleRemoveParent = (parentIri: string) => {
    if (!resolvedSelectedClass) return;
    runAction(() => editorApi.removeSubclass(project.id, resolvedSelectedClass, parentIri), undefined, ["core"]);
  };

  const handleAddChild = (childIri: string) => {
    setShowAddChildForm(false);
    if (!resolvedSelectedClass) return;
    runAction(() => editorApi.addSubclass(project.id, childIri, resolvedSelectedClass), undefined, ["core"]);
  };

  const handleRemoveChild = (childIri: string) => {
    if (!resolvedSelectedClass) return;
    runAction(() => editorApi.removeSubclass(project.id, childIri, resolvedSelectedClass), undefined, ["core"]);
  };

  // Borrar una clase abre el diálogo de la aplicación, siempre: son dos
  // operaciones distintas —sola, o con todo lo que cuelga de ella— y cuál se
  // quiere no se puede adivinar. Las descendientes se piden al abrirlo, para
  // poder decir exactamente cuántas se irían.
  const handleRemoveClass = () => {
    if (!resolvedSelectedClass) return;
    const iri = resolvedSelectedClass;
    setDeleteTarget({ iri, descendants: null, mode: "only" });
    editorApi
      .fetchClassDescendants(project.id, iri)
      .then(({ descendants }) => {
        setDeleteTarget((current) =>
          current && current.iri === iri ? { ...current, descendants } : current,
        );
      })
      .catch(() => {
        // Sin la lista se ofrece igual la opción en cascada, pero sin prometer
        // un número que no se pudo averiguar.
        setDeleteTarget((current) =>
          current && current.iri === iri ? { ...current, descendants: [] } : current,
        );
      });
  };

  const confirmRemoveClass = () => {
    if (!deleteTarget) return;
    const { iri, mode } = deleteTarget;
    setDeleteTarget(null);
    runAction(async () => {
      await editorApi.removeClass(project.id, iri, mode === "cascade");
      setSelectedClass(null);
    });
  };

  // Renombrar sobre una IRI ocupada no renombra: fusiona las dos entidades en
  // una sola. El backend lo rechaza con un codigo, y eso es lo que permite
  // ofrecer la confirmacion en vez de mostrar un error y dejar a la persona sin
  // saber que hacer.
  const renameClass = (oldIri: string, newIri: string, allowMerge: boolean) =>
    runAction(async () => {
      await editorApi.renameEntity(project.id, oldIri, newIri, allowMerge);
      setSelectedClass(newIri);
    });

  const handleRenameClass = (newLocalName: string) => {
    if (!resolvedSelectedClass) return;
    if (!checkValidLocalName(newLocalName)) return;
    const oldIri = resolvedSelectedClass;
    // En su propio espacio de nombres: renombrar no la muda de lugar.
    const newIri = `${namespaceOfIri(oldIri)}${newLocalName}`;

    // Se intenta sin fusionar. Si choca, se pregunta; no se fusiona nunca sin
    // que alguien lo pida sabiendo lo que implica.
    //
    // La colision se atrapa adentro de `runAction` y no se vuelve a lanzar: no
    // es un error que haya que mostrar, es una pregunta que hay que hacer.
    runAction(async () => {
      try {
        await editorApi.renameEntity(project.id, oldIri, newIri, false);
        setSelectedClass(newIri);
      } catch (error) {
        if ((error as editorApi.ApiError)?.code === "IRI_EN_USO") {
          setMergeTarget({ oldIri, newIri });
          return;
        }
        throw error;
      }
    });
  };

  const handleAddAnnotation = (
    subject: string,
    property: string,
    value: string,
    lang = "",
  ) => {
    const known = annotationProperties.some((row) => row.iri === property);
    runAction(async () => {
      // Una propiedad que la ontología no declara se declara ahora: si no, la
      // anotación queda colgando de algo que no existe como entidad y no se
      // puede volver a elegir desde la lista.
      if (!known) {
        await editorApi.addAnnotationProperty(project.id, property);
      }
      await editorApi.addAnnotationAssertion(project.id, subject, property, value, lang);
    }, undefined, sectionsTouchedBy(property));
  };

  /**
   * Quita una anotacion.
   *
   * Recibe la anotacion entera y no sus campos sueltos: el idioma y el tipo son
   * parte de lo que identifica al axioma, y con tres strings posicionales era
   * cuestion de tiempo que algun llamador se los olvidara.
   */
  const handleRemoveAnnotation = (annotation: AnnotationAssertion) => {
    runAction(
      () =>
        editorApi.removeAnnotationAssertion(
          project.id,
          annotation.subject,
          annotation.property,
          annotation.value,
          annotation.lang ?? "",
          annotation.datatype ?? "",
        ),
      undefined,
      sectionsTouchedBy(annotation.property),
    );
  };

  // --- Handlers: propiedades ---

  const handleAddObjectProperty = async (data: {
    name: string;
    domain: string;
    range: string;
    characteristics: string[];
  }) => {
    if (byId) {
      // Ya existe al crearla, así que el dominio y el rango van como axiomas
      // sueltos: la ruta de siempre la crea de nuevo y chocaría con la IRI.
      const ok = await runAction(async () => {
        const iri = await createById("object", data.name);
        if (data.domain) {
          await editorApi.addAxiom(project.id, "ObjectPropertyDomain", {
            prop: iri,
            domain: data.domain,
          });
        }
        if (data.range) {
          await editorApi.addAxiom(project.id, "ObjectPropertyRange", {
            prop: iri,
            range: data.range,
          });
        }
        for (const characteristic of data.characteristics) {
          await editorApi.addPropertyCharacteristic(project.id, iri, characteristic);
        }
        setSelectedPropertyKind("object");
        setSelectedProperty(iri);
      }, undefined, ["properties"]);
      if (ok) setShowNewObjectPropertyForm(false);
      return;
    }
    if (!checkValidLocalName(data.name)) return;
    const iri = `${base}${data.name}`;
    const ok = await runAction(async () => {
      await editorApi.addObjectPropertyWithDetails(project.id, iri, data.domain || undefined, data.range || undefined);
      for (const characteristic of data.characteristics) {
        await editorApi.addPropertyCharacteristic(project.id, iri, characteristic);
      }
      setSelectedPropertyKind("object");
      setSelectedProperty(iri);
    }, undefined, ["properties"]);
    if (ok) setShowNewObjectPropertyForm(false);
  };

  const handleAddDataProperty = async (data: { name: string; domain: string; range: string; functional: boolean }) => {
    if (!byId && !checkValidLocalName(data.name)) return;
    const ok = await runAction(async () => {
      // Por identificador se crea con su etiqueta; por nombre, como siempre.
      const iri = byId ? await createById("data", data.name) : `${base}${data.name}`;
      if (!byId) await editorApi.addDataProperty(project.id, iri);
      if (data.domain || data.range || data.functional) {
        await editorApi.configDataProperty(project.id, iri, {
          domain: data.domain || undefined,
          range: data.range || undefined,
          functional: data.functional || undefined,
        });
      }
      setSelectedPropertyKind("data");
      setSelectedProperty(iri);
    }, undefined, ["properties"]);
    if (ok) setShowNewDataPropertyForm(false);
  };

  const handleRemoveProperty = () => {
    if (!resolvedSelectedProperty) return;
    const iri = resolvedSelectedProperty;
    const kind = selectedPropertyKind;
    const name = entityNameOf(iri);
    // Quitar una propiedad de anotación se lleva sus valores: si se nombra por
    // ella, cambian también los nombres de clases e individuos.
    const affected = new Set<CachedSection>(["properties"]);
    if (kind === "annotation") sectionsTouchedBy(iri).forEach((section) => affected.add(section));
    setPendingRemoval({
      title: t("Eliminar propiedad", "Delete property"),
      message: t(`¿Eliminar la propiedad "${name}"?`, `Delete the property "${name}"?`),
      run: () =>
        runAction(async () => {
          if (kind === "object") {
            await editorApi.removeObjectProperty(project.id, iri);
          } else if (kind === "data") {
            await editorApi.removeDataProperty(project.id, iri);
          } else {
            await editorApi.removeAnnotationProperty(project.id, iri);
          }
          setSelectedProperty(null);
        }, undefined, [...affected]),
    });
  };

  const handleAddAnnotationProperty = async (name: string) => {
    if (!byId && !checkValidLocalName(name)) return;
    const ok = await runAction(async () => {
      // Por identificador se crea con su etiqueta; por nombre, como siempre.
      const iri = byId ? await createById("annotation", name) : `${base}${name}`;
      if (!byId) await editorApi.addAnnotationProperty(project.id, iri);
      setSelectedPropertyKind("annotation");
      setSelectedProperty(iri);
    }, undefined, ["properties"]);
    if (ok) setShowNewAnnotationPropertyForm(false);
  };

  // --- Handlers: refactorizaciones y tipos de datos ---

  const handleApplyRefactor = (properties?: string[]) =>
    resolvedSelectedClass && refactorAction
      ? runInForm(
          () =>
            editorApi.applyClassRefactor(project.id, refactorAction, resolvedSelectedClass, properties),
          ["core"],
        )
      : Promise.resolve(null);

  const handleAddDatatype = async (name: string) => {
    if (!byId && !checkValidLocalName(name)) return;
    const ok = await runAction(async () => {
      const iri = byId ? await createById("datatype", name) : `${base}${name}`;
      if (!byId) await editorApi.editDatatype(project.id, { action: "add", iri });
      setSelectedDatatype(iri);
    }, undefined, ["properties"]);
    if (ok) setShowNewDatatypeForm(false);
  };

  const handleRemoveDatatype = () => {
    if (!resolvedSelectedDatatype) return;
    const iri = resolvedSelectedDatatype;
    const name = entityNameOf(iri);
    setPendingRemoval({
      title: t("Eliminar tipo de dato", "Delete datatype"),
      message: t(
        `¿Eliminar el tipo de dato "${name}"? Se van también los valores de ese tipo.`,
        `Delete the datatype "${name}"? Values of that type are removed too.`,
      ),
      run: () =>
        runAction(async () => {
          await editorApi.editDatatype(project.id, { action: "remove", iri });
          setSelectedDatatype(null);
        }, undefined, ["properties"]),
    });
  };

  const handleRenameDatatype = (newLocalName: string) => {
    if (!resolvedSelectedDatatype) return;
    if (!checkValidLocalName(newLocalName)) return;
    const oldIri = resolvedSelectedDatatype;
    const newIri = `${namespaceOfIri(oldIri)}${newLocalName}`;
    runAction(async () => {
      await editorApi.renameEntity(project.id, oldIri, newIri);
      setSelectedDatatype(newIri);
    }, undefined, ["properties"]);
  };

  const handleAddDatatypeDefinition = (expression: string) =>
    resolvedSelectedDatatype
      ? runInForm(
          () =>
            editorApi.editDatatype(project.id, {
              action: "define",
              iri: resolvedSelectedDatatype,
              expression,
            }),
          ["properties"],
        )
      : Promise.resolve(null);

  const handleRemoveDatatypeDefinition = (expression: string) => {
    if (!resolvedSelectedDatatype) return;
    const iri = resolvedSelectedDatatype;
    runAction(
      () => editorApi.editDatatype(project.id, { action: "undefine", iri, expression }),
      undefined,
      ["properties"],
    );
  };

  const handleAddPropertyChain = (chain: string[]) =>
    resolvedSelectedProperty
      ? runInForm(
          () => editorApi.addPropertyChain(project.id, chain, resolvedSelectedProperty),
          ["properties"],
        )
      : Promise.resolve(null);

  const handleRemovePropertyChain = (chain: string[]) => {
    if (!resolvedSelectedProperty) return;
    const iri = resolvedSelectedProperty;
    runAction(() => editorApi.removePropertyChain(project.id, chain, iri), undefined, ["properties"]);
  };

  const handleRenameProperty = (newLocalName: string) => {
    if (!resolvedSelectedProperty) return;
    if (!checkValidLocalName(newLocalName)) return;
    const oldIri = resolvedSelectedProperty;
    // En su propio espacio de nombres: renombrar no la muda de lugar.
    const newIri = `${namespaceOfIri(oldIri)}${newLocalName}`;
    runAction(async () => {
      await editorApi.renameEntity(project.id, oldIri, newIri);
      setSelectedProperty(newIri);
    });
  };

  // Las seis secciones del panel de una propiedad van por el endpoint generico
  // de axiomas y no por los `config*` de la propiedad: son axiomas sueltos
  // —una propiedad puede tener varios de cada uno— y esas otras rutas asignan
  // un valor, no agregan a una lista.
  //
  // Cada tipo nombra sus campos a su manera, y el nombre del tipo depende de
  // si la propiedad es de objeto o de datos: el $ se reemplaza por cuál es.
  const runPropertyRelation = (
    relation: keyof typeof PROPERTY_RELATIONS,
    value: string,
    remove: boolean,
  ) => {
    if (!resolvedSelectedProperty) return;
    const entity =
      selectedPropertyKind === "object"
        ? "ObjectProperty"
        : selectedPropertyKind === "data"
          ? "DataProperty"
          : "AnnotationProperty";
    const { type, fields } = PROPERTY_RELATIONS[relation];
    const typeId = type.replace("$", entity);
    const payload = fields(resolvedSelectedProperty, value);
    runAction(
      () =>
        remove
          ? editorApi.removeAxiom(project.id, typeId, payload)
          : editorApi.addAxiom(project.id, typeId, payload),
      undefined,
      ["properties"],
    );
  };

  const handleAddCharacteristic = (characteristic: string) => {
    if (!resolvedSelectedProperty) return;
    const iri = resolvedSelectedProperty;
    runAction(async () => {
      if (selectedPropertyKind === "object") {
        await editorApi.addPropertyCharacteristic(project.id, iri, characteristic);
      } else {
        await editorApi.configDataProperty(project.id, iri, { functional: true });
      }
    }, undefined, ["properties"]);
  };

  // --- Handlers: individuos ---

  const handleAddIndividual = async (name: string) => {
    if (!byId && !checkValidLocalName(name)) return;
    const ok = await runAction(
      () =>
        byId
          ? createById("individual", name)
          : editorApi.addIndividual(project.id, `${base}${name}`),
      undefined,
      ["individuals"],
    );
    if (ok) setShowNewIndividualForm(false);
  };

  // Crear un individuo ya perteneciendo a la clase que se está mirando. Son
  // dos operaciones —crearlo y declarar que es de esta clase—, pero una sola
  // intención: sin esto había que ir a la pestaña de individuos, crearlo,
  // abrirlo, agregarle la clase y volver.
  const handleAddIndividualToClass = async (name: string) => {
    if (!resolvedSelectedClass) return;
    if (!byId && !checkValidLocalName(name)) return;
    const owlClass = resolvedSelectedClass;
    const ok = await runAction(async () => {
      let iri = `${base}${name}`;
      if (byId) iri = await createById("individual", name);
      else await editorApi.addIndividual(project.id, iri);
      await editorApi.addClassAssertion(project.id, iri, owlClass);
    }, undefined, ["individuals"]);
    if (ok) setShowNewClassIndividualForm(false);
  };

  const handleRemoveIndividual = () => {
    if (!resolvedSelectedIndividual) return;
    const iri = resolvedSelectedIndividual;
    const name = entityNameOf(iri);
    setPendingRemoval({
      title: t("Eliminar individuo", "Delete individual"),
      message: t(`¿Eliminar el individuo "${name}"?`, `Delete the individual "${name}"?`),
      run: () =>
        runAction(async () => {
          await editorApi.removeIndividual(project.id, iri);
          setSelectedIndividual(null);
        }, undefined, ["individuals"]),
    });
  };

  const handleRenameIndividual = (newLocalName: string) => {
    if (!resolvedSelectedIndividual) return;
    if (!checkValidLocalName(newLocalName)) return;
    const oldIri = resolvedSelectedIndividual;
    // En su propio espacio de nombres: renombrar no la muda de lugar.
    const newIri = `${namespaceOfIri(oldIri)}${newLocalName}`;
    runAction(async () => {
      await editorApi.renameEntity(project.id, oldIri, newIri);
      setSelectedIndividual(newIri);
    });
  };

  // El formulario se cierra recién cuando la operación salió bien. Cerrándolo
  // antes, un axioma rechazado —un nombre mal escrito, una expresión que no
  // parsea— se llevaba lo escrito y había que empezar de cero, que es
  // justamente cuando menos ganas hay de reescribir una expresión larga.
  const handleAddAxiom = async (typeId: string, fields: Record<string, string>) => {
    const ok = await runAction(() => editorApi.addAxiom(project.id, typeId, fields));
    if (ok) setShowNewAxiomForm(false);
  };

  const handleAddManchesterAxiom = async (typeId: string, manchester: string) => {
    const ok = await runAction(() =>
      editorApi.addManchesterAxiom(project.id, typeId, manchester),
    );
    if (ok) setShowNewAxiomForm(false);
  };

  // Un axioma tal cual está guardado, con el editor con el que se lo cargó
  // (estructurado o Manchester): son dos formas de identificar el mismo
  // OWLAxiom del lado del backend, y hay que usar la que corresponde.
  const existingAxiomPayload = (axiom: AxiomExample): editorApi.AxiomPayload =>
    axiom.editor === "manchester"
      ? { type: axiom.typeId, editor: "manchester", manchester: axiom.manchester }
      : { type: axiom.typeId, editor: "structured", fields: axiom.fields };

  const removeExistingAxiom = (axiom: AxiomExample) => {
    if (axiom.editor === "manchester") {
      return editorApi.removeManchesterAxiom(project.id, axiom.typeId, axiom.manchester);
    }
    return editorApi.removeAxiom(project.id, axiom.typeId, axiom.fields);
  };

  /**
   * Aplica lo editado en el panel de detalle.
   *
   * Es un reemplazo en una sola operación del servidor: sale el de antes,
   * entra el nuevo, y el nuevo se queda con las anotaciones del de antes, como
   * en Protégé. Si el nuevo no entra —un error de sintaxis, un nombre que no
   * existe—, el servidor deja el de antes tal cual y llega el error.
   *
   * La única forma de perder las anotaciones es que el nuevo ya estuviera en
   * la ontología: queda el que estaba, y se avisa.
   */
  const handleApplyAxiomChanges = () => {
    if (!selectedAxiom) return;
    const previousAxiom = selectedAxiom;
    if (axiomDraftEditor === "manchester") {
      const problem = manchesterProblem(axiomDraftManchester.trim(), knownAxiomEntities);
      if (problem) {
        setActionError(problem);
        return;
      }
    }
    const next: editorApi.AxiomPayload =
      axiomDraftEditor === "manchester"
        ? {
            type: axiomDraftType,
            editor: "manchester",
            manchester: expandManchesterText(axiomDraftManchester.trim(), knownAxiomEntities),
          }
        : { type: axiomDraftType, editor: "structured", fields: axiomDraftFields };
    let annotationsLost = false;
    void runAction(async () => {
      const result = await editorApi.replaceAxiom(project.id, existingAxiomPayload(previousAxiom), next);
      annotationsLost = result.carried > 0 && result.annotated === 0;
      setSelectedAxiomId(null);
    }).then((ok) => {
      if (ok && annotationsLost) {
        setActionError(
          uiText(
            "El axioma nuevo ya estaba en la ontología: quedó el que existía, sin las anotaciones del que editaste.",
            "The new axiom already existed in the ontology: the existing one was kept, without the annotations of the one you edited.",
          ),
        );
      }
    });
  };

  const handleCancelAxiomChanges = () => {
    if (!selectedAxiom) return;
    setAxiomDraftType(selectedAxiom.typeId);
    setAxiomDraftFields(selectedAxiom.fields);
    setAxiomDraftEditor(selectedAxiom.editor);
    setAxiomDraftManchester(manchesterVisible(selectedAxiom.manchester));
  };

  const handleDeleteAxiom = () => {
    if (!selectedAxiom) return;
    runAction(async () => {
      await removeExistingAxiom(selectedAxiom);
      setSelectedAxiomId(null);
    });
  };

  // Un axioma inferido ya trae su texto Manchester: guardarlo es asertar ese
  // texto. Como cualquier edición deja viejo el razonador; acá se lo
  // sincroniza enseguida, porque quien lo hace está trabajando con las
  // inferencias y la lista tiene que dejar de ofrecer lo que ya agregó.
  const handleAssertInferredAxiom = async () => {
    if (!selectedAxiom?.inferred) return;
    const axiom = selectedAxiom;
    const ok = await runAction(async () => {
      await editorApi.addManchesterAxiom(project.id, axiom.typeId, axiom.manchester);
      setSelectedAxiomId(null);
    }, t("Axioma inferido agregado a la ontología", "Inferred axiom added to the ontology"));
    if (ok) await reasoner.sync();
  };

  // Se confirma antes: son muchos axiomas de una vez, y deshacerlo es
  // borrarlos de a uno.
  const [confirmMaterialize, setConfirmMaterialize] = useState(false);

  const handleMaterializeInferredAxioms = async () => {
    setConfirmMaterialize(false);
    if (!reasoner.usable || reasoner.stale || inferred.axioms.length === 0) return;
    let added = 0;
    const ok = await runAction(async () => {
      const result = await editorApi.materializeInferredAxioms(project.id);
      added = result.added_count;
    });
    if (!ok) return;
    setStatusMessage(
      added === 1 ? t("Se agregó 1 axioma inferido", "1 inferred axiom added") : t(`Se agregaron ${added} axiomas inferidos`, `${added} inferred axioms added`),
    );
    window.setTimeout(() => setStatusMessage(null), 2500);
    await reasoner.sync();
  };

  const handleAddClassAssertion = (owlClass: string) => {
    setShowAddClassAssertionForm(false);
    if (!resolvedSelectedIndividual) return;
    runAction(() => editorApi.addClassAssertion(project.id, resolvedSelectedIndividual, owlClass), undefined, []);
  };

  const handleRemoveClassAssertion = (owlClass: string) => {
    if (!resolvedSelectedIndividual) return;
    runAction(() => editorApi.removeClassAssertion(project.id, resolvedSelectedIndividual, owlClass), undefined, []);
  };

  /**
   * Corre una operación cuyo error lo muestra un formulario abierto.
   *
   * Lo devuelve en vez de publicarlo en el aviso de la pantalla, que queda
   * detrás del fondo de un diálogo: sin esto un alta rechazada no mostraba
   * nada y parecía que el botón no andaba.
   *
   * Returns:
   *   Qué falló, o null si salió bien.
   */
  const runInForm = async (
    action: () => Promise<unknown>,
    affected: CachedSection[] = [],
  ) => {
    // Un objeto y no una variable suelta: TypeScript no sigue lo que una
    // función asigna adentro de otra, y daría el mensaje por siempre nulo.
    const captured: { failure: string | null } = { failure: null };
    const ok = await runAction(action, undefined, affected, (message) => {
      captured.failure = message;
    });
    return ok ? null : captured.failure ?? t("Ocurrió un error inesperado", "An unexpected error occurred");
  };

  // Nota: antes las relaciones se validaban contra el dominio declarado de la
  // propiedad y se bloqueaban si el individuo no pertenecía a él. OWL no lo
  // prohíbe —no es un error sintáctico, y ni Protégé lo restringe—, así que
  // se agregan directamente. Lo mismo vale para los valores.
  const handleAddObjectAssertion = (property: string, target: string) =>
    resolvedSelectedIndividual
      ? runInForm(() =>
          editorApi.addObjectPropertyAssertion(
            project.id,
            resolvedSelectedIndividual,
            property,
            target,
          ),
        )
      : Promise.resolve(null);

  const handleRemoveObjectAssertion = (property: string, target: string) => {
    if (!resolvedSelectedIndividual) return;
    runAction(() =>
      editorApi.removeObjectPropertyAssertion(project.id, resolvedSelectedIndividual, property, target),
    );
  };

  const handleAddDataAssertion = (property: string, value: string, type?: editorApi.DataValueType) =>
    resolvedSelectedIndividual
      ? runInForm(() =>
          editorApi.addDataPropertyAssertion(project.id, resolvedSelectedIndividual, property, value, type),
        )
      : Promise.resolve(null);

  const handleRemoveDataAssertion = (row: editorApi.DataPropertyAssertion) => {
    if (!resolvedSelectedIndividual) return;
    runAction(
      () =>
        editorApi.removeDataPropertyAssertion(project.id, resolvedSelectedIndividual, row.property, row.value, {
          datatype: row.datatype ?? "",
          lang: row.lang ?? "",
        }),
      undefined,
      [],
    );
  };

  // Lo que se afirma que NO pasa, y con quién es el mismo o distinto. Van por
  // el endpoint genérico de axiomas, que ya los sabía escribir desde la
  // pestaña Axiomas.
  /** Agrega un axioma del individuo; devuelve qué falló, o null. */
  const addIndividualAxiom = (typeId: string, fields: Record<string, string>) =>
    runInForm(() => editorApi.addAxiom(project.id, typeId, fields));

  /** Quita un axioma del individuo. Sin formulario abierto: el error va al
   *  aviso de la pantalla. */
  const removeIndividualAxiom = (typeId: string, fields: Record<string, string>) => {
    runAction(() => editorApi.removeAxiom(project.id, typeId, fields), undefined, []);
  };

  // Cada tipo de axioma nombra sus campos a su manera: son los que declara el
  // catálogo de `editor/utils.py`.
  const negativeObjectFields = (property: string, target: string) => ({
    subject: resolvedSelectedIndividual ?? "",
    prop: property,
    object: target,
  });
  const negativeDataFields = (property: string, value: string, type?: editorApi.DataValueType) => ({
    individual: resolvedSelectedIndividual ?? "",
    prop: property,
    value,
    datatype: type?.datatype ?? "",
    lang: type?.lang ?? "",
  });
  const identityFields = (other: string) => ({
    indA: resolvedSelectedIndividual ?? "",
    indB: other,
  });

  // --- Handlers: anotaciones globales ---

  const handleAddGlobalAnnotation = (subject: string, value: string) => {
    setShowNewGlobalAnnotationForm(false);
    runAction(() => editorApi.addAnnotationAssertion(project.id, subject, RDFS_LABEL, value));
  };

  /**
   * Aplica los cambios de una anotacion.
   *
   * Una anotacion es un axioma y no se muta: se saca la vieja y se agrega la
   * nueva, las dos dentro de la misma accion, igual que la edicion de axiomas.
   *
   * El sujeto no se toca. Cambiarlo no seria editar la anotacion, seria moverla
   * a otra entidad, y para eso esta el detalle de esa entidad.
   */
  const handleUpdateAnnotation = (property: string, value: string, lang: string) => {
    if (!selectedAnnotation) return;
    setAnnotationEditKey(null);
    handleEditAnnotation(selectedAnnotation, property, value, lang);
  };

  /**
   * Reemplaza una anotación por otra.
   *
   * Recibe la anterior en vez de leerla de la selección, para que la puedan
   * usar también los paneles de clase, propiedad e individuo: ahí no hay
   * ninguna anotación "seleccionada", se edita la fila donde se hizo clic.
   *
   * No hay un endpoint de editar: se quita y se agrega. Por eso importa que
   * los cinco campos de la que se quita coincidan.
   */
  const handleEditAnnotation = (
    original: AnnotationAssertion & { subject: string },
    property: string,
    value: string,
    lang: string,
  ) => {
    // Guardar sin haber cambiado nada no tiene por que costar dos viajes ni
    // ensuciar la auditoria con una edicion que no edito nada.
    if (
      original.property === property &&
      original.value === value &&
      (original.lang ?? "") === lang
    ) {
      return;
    }

    // Si se le saca el idioma, el tipo se va con el: un rdf:langString sin
    // etiqueta no es un literal valido. Queda en xsd:string plano. Cuando hay
    // idioma el tipo no importa, porque el gateway le da prioridad.
    const datatype = !lang && original.lang ? "" : original.datatype ?? "";

    runAction(
      async () => {
        await editorApi.editAnnotationAssertion(
          project.id,
          original.subject,
          {
            property: original.property,
            value: original.value,
            lang: original.lang ?? "",
            datatype: original.datatype ?? "",
          },
          { property, value, lang, datatype },
        );

        // La clave sale del contenido, asi que al cambiarlo la anterior deja de
        // existir: se apunta la seleccion a la nueva para que el panel siga
        // mostrando la anotacion que se acaba de editar en vez de vaciarse.
        setSelectedAnnotationKey(
          annotationKey({ subject: original.subject, property, value, lang, datatype }),
        );
      },
      t("Anotación actualizada", "Annotation updated"),
      // Las anotaciones no viven en el cache de secciones, pero los nombres sí:
      // cuentan la que sale y la que entra, que pueden ser de dos propiedades.
      sectionsTouchedBy(original.property, property),
    );
  };

  // Botón de entrar/salir del modo edición. Se arma acá porque aparece tanto en
  // la barra del editor como en la pantalla del proyecto sin ontología: sin el
  // modo tomado no se puede ni importar el primer .owl.
  // Salir descarta lo que no se haya guardado, así que con trabajo pendiente se
  // pregunta antes. `versioning.editing.release` lo da por hecho —"el frontend
  // tiene que avisar antes de llamar acá"— y no se estaba haciendo: un clic al
  // lado del botón de Guardar se llevaba la sesión entera sin decir nada.
  const handleReleaseEditing = () => {
    if (dirty) {
      setPendingExit(true);
      return;
    }
    editingLock.release();
  };

  const editingModeControl = !hasEditPermission ? null : editingLock.holdsLock ? (
    <button
      className="button-ghost"
      type="button"
      onClick={handleReleaseEditing}
      disabled={editingLock.busy || busy}
      title={
        dirty
          ? t("Suelta el modo edición. Los cambios sin guardar se descartan.", "Leave editing mode. Unsaved changes will be discarded.")
          : t("Suelta el modo edición para que otra persona pueda editar.", "Leave editing mode so someone else can edit.")
      }
    >
      {t("Salir de edición", "Leave editing")}
    </button>
  ) : (
    <button
      className="button-primary"
      type="button"
      // Quien miraba estaba viendo los cambios de la sesión vencida, que se
      // acaban de descartar. El pulso no lo refresca: con el modo tomado no
      // recarga, porque ahí los cambios son los propios.
      onClick={() => editingLock.acquire(loadAll)}
      disabled={editingLock.busy || !editingLock.canAcquire}
      title={
        editingLock.finishPending
          ? t("Hay un cierre de versión esperando aprobación", "A version closure is awaiting approval")
          : editingLock.lockedByOther
            ? t(`${editingLock.lockedByName} está editando`, `${editingLock.lockedByName} is editing`)
            : t("Tomar el modo edición de este proyecto", "Enter editing mode for this project")
      }
    >
      {t("Editar", "Edit")}
    </button>
  );

  // La pestaña lista las anotaciones de toda la ontología, y en una grande son
  // cientos de miles: 78 MB de JSON medidos sobre go-basic. El gateway filtra y
  // corta antes de serializar, así que acá llega solo la página que se muestra.
  const visibleAnnotations = annotationsPage?.annotation_assertions ?? [];
  const annotationTotal = annotationsPage?.total ?? 0;

  // Solo se edita si la clave marcada es la que esta seleccionada: elegir otra
  // fila cierra el formulario sin tener que acordarse de limpiarlo.
  const editingAnnotation =
    annotationEditKey !== null && annotationEditKey === selectedAnnotationKey;

  // Los otros dos listados de la izquierda tienen el mismo problema en una
  // ontología con muchos individuos o propiedades, solo que menos frecuente.
  const sortedIndividuals = useMemo(
    () => (structure?.individuals ?? []).slice().sort(byName),
    [structure?.individuals, byName],
  );
  const matchingIndividuals = useMemo(
    () => filterByName(sortedIndividuals, individualSearch, entityNameOf),
    [sortedIndividuals, individualSearch, entityNameOf],
  );

  const visibleIndividuals = useMemo(
    () => matchingIndividuals.slice(0, LIST_LIMIT),
    [matchingIndividuals],
  );

  // Nunca se dejan visibles los datos de la selección anterior mientras el
  // pedido nuevo está en vuelo, aunque React todavía no haya corrido el efecto.
  const visibleClassDetails =
    classDetails?.iri === resolvedSelectedClass ? classDetails : null;
  const selectedClassAnnotations = visibleClassDetails?.annotations ?? [];
  const selectedPropertyAnnotations = propertyDetails?.annotations ?? [];
  const selectedIndividualAnnotations = individualDetails?.annotations ?? [];
  const selectedClassParents = useMemo(
    () => (resolvedSelectedClass ? classParentsMap.get(resolvedSelectedClass) ?? [] : []),
    [resolvedSelectedClass, classParentsMap],
  );
  const selectedClassChildren = useMemo(
    () => (resolvedSelectedClass ? classChildrenMap.get(resolvedSelectedClass) ?? [] : []),
    [resolvedSelectedClass, classChildrenMap],
  );
  /**
   * El camino desde una raíz hasta la clase elegida, para el breadcrumb.
   *
   * Se sube por los padres, que es la posición real de la clase y no por
   * dónde se pasó para llegar: abrirla desde el árbol o desde un chip tiene
   * que decir lo mismo.
   *
   * La jerarquía es un DAG y no un árbol —una clase puede colgar de varias—,
   * así que en cada paso se elige un padre y se anota cuántos quedaron sin
   * mostrar. El elegido es el primero por nombre visible, para que el camino
   * no cambie solo entre dos cargas.
   *
   * El `seen` no es una precaución de más: dos clases definidas una en
   * términos de la otra son superclase mutua, y sin él subir no termina nunca.
   */
  const classPath = useMemo(() => {
    if (!resolvedSelectedClass) return [];

    const steps = [{ iri: resolvedSelectedClass, alternatives: 0 }];
    const seen = new Set([resolvedSelectedClass]);
    let current = resolvedSelectedClass;

    for (;;) {
      // owl:Thing no es un paso del camino: es la raíz del árbol, no una clase
      // que se pueda abrir.
      const parents = (classParentsMap.get(current) ?? [])
        .filter((parent) => !seen.has(parent) && treeClassSet.has(parent))
        .sort((a, b) => entityNameOf(a).localeCompare(entityNameOf(b)));
      const next = parents[0];
      if (!next) break;
      seen.add(next);
      steps.unshift({ iri: next, alternatives: parents.length - 1 });
      current = next;
    }

    return steps;
  }, [resolvedSelectedClass, classParentsMap, treeClassSet, entityNameOf]);

  const annotationNameOf = useMemo(() => {
    const names = new Map(annotationProperties.map((row) => [row.iri, row.label]));
    return (iri: string) => names.get(iri) ?? localName(iri);
  }, [annotationProperties]);

  // Una propiedad de anotación se nombra como en el diálogo de anotar: las
  // estándar con su prefijo —`rdfs:label`, `owl:versionInfo`—, como Protégé.
  // Por el final de la IRI, `rdfs:label` y una propia llamada `label` serían
  // indistinguibles.
  const propertyNameOf = useCallback(
    (iri: string) =>
      selectedPropertyKind === "annotation" ? annotationNameOf(iri) : entityNameOf(iri),
    [selectedPropertyKind, entityNameOf, annotationNameOf],
  );

  const sortedProperties = useMemo(
    () =>
      currentPropertyList
        .slice()
        .sort((a, b) => propertyNameOf(a).localeCompare(propertyNameOf(b))),
    [currentPropertyList, propertyNameOf],
  );

  const matchingProperties = useMemo(
    () => filterByName(sortedProperties, propertySearch, propertyNameOf),
    [sortedProperties, propertySearch, propertyNameOf],
  );

  const visibleProperties = useMemo(
    () => matchingProperties.slice(0, LIST_LIMIT),
    [matchingProperties],
  );

  const annotationPropertyOptions = useMemo(
    () =>
      withQualifiers(
        annotationProperties
          .map((property) => ({
            value: property.iri,
            label: property.label,
          }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      ),
    [annotationProperties],
  );


  const selectedClassIndividuals = useMemo(
    () => (visibleClassDetails?.individuals ?? []).slice().sort(byName),
    [visibleClassDetails?.individuals, byName],
  );
  // Lo que deduce el razonador para la entidad elegida, ya sin lo asertado.
  // Solo con el razonador usable: si no, el detalle no lo trae.
  const classInferred = reasoner.usable ? visibleClassDetails?.inferred ?? null : null;
  const classDetailsLoading = classDetailsLoadingFor === resolvedSelectedClass;
  const propertyInferred = reasoner.usable ? propertyDetails?.inferred ?? null : null;
  const individualInferred = reasoner.usable ? individualDetails?.inferred ?? null : null;

  // Ordenar y mapear 44.000 IRIs en cada render se nota: React vuelve a
  // renderizar ante cualquier cambio de estado, incluida cada tecla del buscador.
  const allClassOptions = useMemo(
    () => toOptions(structure?.classes, entityNameOf),
    [structure?.classes, entityNameOf],
  );

  // El rango de una propiedad de anotación es una IRI cualquiera: casi siempre
  // un tipo de dato, a veces una clase cuando el valor apunta a entidades.
  const annotationRangeOptions = useMemo(
    () => [...datatypeOptions(XSD_DATATYPES, language), ...allClassOptions],
    [allClassOptions, language],
  );

  // Los tipos propios de la ontología: se ofrecen como rango y como tipo de
  // un valor, además de los de XSD.
  const customDatatypeOptions = useMemo(
    () =>
      withQualifiers(
        (structure?.datatypes ?? [])
          .filter((iri) => !isStandardIri(iri))
          .map((iri) => ({ value: iri, label: entityNameOf(iri) })),
      ),
    [structure?.datatypes, entityNameOf],
  );
  // El resto de los de OWL 2, después de los de uso diario: están todos, como
  // en Protégé, pero `xsd:unsignedShort` no va arriba de `xsd:string`.
  const otherStandardDatatypeOptions = useMemo(
    () =>
      (structure?.datatypes ?? [])
        .filter(
          (iri) =>
            isStandardIri(iri) &&
            iri !== RDF_LANG_STRING &&
            !XSD_DATATYPES.some((datatype) => datatype.value === iri),
        )
        .map((iri) => ({ value: iri, label: prefixedDatatype(iri) })),
    [structure?.datatypes],
  );
  const extraValueDatatypes = useMemo(
    () => [...customDatatypeOptions, ...otherStandardDatatypeOptions],
    [customDatatypeOptions, otherStandardDatatypeOptions],
  );
  const dataRangeOptions = useMemo(
    () => [...datatypeOptions(XSD_DATATYPES, language), ...extraValueDatatypes],
    [extraValueDatatypes, language],
  );
  const dataRangeNameOf = useCallback(
    (iri: string) => (isStandardIri(iri) ? datatypeLabel(iri, language) : entityNameOf(iri)),
    [entityNameOf, language],
  );
  const annotationRangeNameOf = useCallback(
    (iri: string) =>
      XSD_DATATYPES.some((datatype) => datatype.value === iri) ? datatypeLabel(iri, language) : entityNameOf(iri),
    [entityNameOf, language],
  );

  // Opciones simples para el panel de axiomas (sin filtros, solo todas las disponibles)
  const allObjectPropertyOptions = useMemo(
    () => toOptions(structure?.object_properties, entityNameOf),
    [structure?.object_properties, entityNameOf],
  );

  const allDataPropertyOptions = useMemo(
    () => toOptions(structure?.data_properties, entityNameOf),
    [structure?.data_properties, entityNameOf],
  );

  // La jerarquía de propiedades, del mismo modo que la de clases. Se filtra
  // por la clase de propiedad que se esté mirando: el explorador muestra una
  // por vez, y una de objeto nunca es subpropiedad de una de datos.
  const propertyHierarchy = useMemo(() => {
    const classProperties = new Set(currentPropertyList);
    const parents = new Map<string, string[]>();
    const children = new Map<string, string[]>();

    (structure?.subproperty_relations ?? []).forEach(({ sub, super: sup }) => {
      if (!sub || !sup || !classProperties.has(sub) || !classProperties.has(sup)) return;
      parents.set(sub, [...(parents.get(sub) ?? []), sup]);
      children.set(sup, [...(children.get(sup) ?? []), sub]);
    });

    // Las hijas en el orden en que se leen, como las raíces: venían en el de
    // los axiomas, que no dice nada.
    children.forEach((childList) =>
      childList.sort((a, b) => propertyNameOf(a).localeCompare(propertyNameOf(b))),
    );

    return { parents, children };
  }, [structure?.subproperty_relations, currentPropertyList, propertyNameOf]);

  const rootProperties = useMemo(() => {
    const parentless = new Set(
      currentPropertyList.filter(
        (iri) => (propertyHierarchy.parents.get(iri) ?? []).length === 0,
      ),
    );

    // Lo mismo que en el árbol de clases: dos propiedades declaradas
    // subpropiedad una de la otra no dejan a ninguna sin padre, y ninguna
    // sería alcanzable desde una raíz. Se las sube al primer nivel antes que
    // hacerlas desaparecer.
    const reachable = new Set<string>();
    const pending = [...parentless];
    while (pending.length > 0) {
      const current = pending.pop() as string;
      if (reachable.has(current)) continue;
      reachable.add(current);
      pending.push(...(propertyHierarchy.children.get(current) ?? []));
    }

    // Por el nombre que se ve, como Protégé: en las de anotación es el nombre
    // con prefijo, así las owl: van juntas y antes que las rdfs:. Por el final
    // de la IRI quedaban mezcladas.
    return currentPropertyList
      .filter((iri) => parentless.has(iri) || !reachable.has(iri))
      .sort((a, b) => propertyNameOf(a).localeCompare(propertyNameOf(b)));
  }, [currentPropertyList, propertyHierarchy, propertyNameOf]);

  /**
   * Elige una propiedad y abre las ramas que llevan hasta ella.
   *
   * Sin esto, elegir desde los resultados de la búsqueda y después limpiarla
   * dejaba la seleccionada escondida dentro de una rama cerrada: el panel de
   * la derecha mostraba una propiedad que en el árbol no se veía por ningún
   * lado.
   */
  const selectProperty = useCallback(
    (iri: string) => {
      setSelectedProperty(iri);
      setExpandedProperties((expandedNow) => {
        const nextExpanded = new Set(expandedNow);
        // Se sube por los padres marcando cada uno. `seen` corta un ciclo:
        // dos propiedades subpropiedad una de la otra darían una subida sin fin.
        const seen = new Set<string>();
        let level = propertyHierarchy.parents.get(iri) ?? [];
        while (level.length > 0) {
          const next: string[] = [];
          for (const parent of level) {
            if (seen.has(parent)) continue;
            seen.add(parent);
            nextExpanded.add(parent);
            next.push(...(propertyHierarchy.parents.get(parent) ?? []));
          }
          level = next;
        }
        return nextExpanded;
      });
    },
    [propertyHierarchy],
  );

  /**
   * Va a una entidad desde otra pantalla: cambia de pestaña y la elige.
   *
   * Una clase se muestra además en el árbol, abriendo las ramas que llevan a
   * ella: sin eso el panel mostraba una clase que en el árbol no se veía.
   *
   * Args:
   *   iri: la entidad.
   *   kind: qué es, como lo nombra la auditoría (`OntologyClass`, …).
   */
  const goToEntity = (iri: string, kind: string) => {
    setUsageTarget(null);
    if (kind === "OntologyClass") {
      setSubTab("classes");
      setSelectedClass(iri);
      setExpanded((expandedNow) => {
        const nextExpanded = new Set(expandedNow);
        const visited = new Set<string>();
        let level = classParentsMap.get(iri) ?? [];
        while (level.length > 0) {
          const next: string[] = [];
          for (const parent of level) {
            if (visited.has(parent)) continue;
            visited.add(parent);
            nextExpanded.add(parent);
            next.push(...(classParentsMap.get(parent) ?? []));
          }
          level = next;
        }
        return nextExpanded;
      });
    } else if (kind === "ObjectProperty" || kind === "DataProperty" || kind === "AnnotationProperty") {
      setSubTab("properties");
      setSelectedPropertyKind(
        kind === "ObjectProperty" ? "object" : kind === "DataProperty" ? "data" : "annotation",
      );
      setSelectedProperty(iri);
    } else if (kind === "Individual") {
      setSubTab("individuals");
      setSelectedIndividual(iri);
    } else if (kind === "Datatype") {
      setSubTab("datatypes");
      setSelectedDatatype(iri);
    }
  };

  /**
   * Abre la pestaña Axiomas en un axioma del panel de la clase elegida.
   *
   * La lista pasa a ser la de los axiomas que nombran a la clase, con ese
   * primero. No se lo selecciona por su ID: la lista se vacía hasta que llega
   * la página nueva, y sin selección la pestaña elige el primero, que es él.
   * Se arranca de la vista asertada, sin búsqueda ni categoría, para que "Ver
   * todos" vuelva a la lista completa y no a un filtro de antes.
   *
   * Args:
   *   axiomKey: la clave del axioma, la misma que usan sus anotaciones.
   */
  const showAxiomInTab = (axiomKey: string) => {
    if (!resolvedSelectedClass) return;
    setAxiomFocus({ subject: resolvedSelectedClass, key: axiomKey });
    setAxioms([]);
    setAxiomSearch("");
    setAxiomQuery("");
    setAxiomCategory("all");
    setAxiomsView("asserted");
    setShowNewAxiomForm(false);
    setSelectedAxiomId(null);
    setSubTab("axioms");
  };

  // --- Revisión de sugerencias de enriquecimiento ---

  const handleReviewAction = useCallback(
    async (action: "reject" | "accept", ids: number[] | "all") => {
      let failed = 0;
      await runAction(async () => {
        const result = await enrichmentApi.reviewAction(project.id, action, ids);
        setEnrichmentReview(result.review);
        failed = result.failed ?? 0;
      });
      // Las demás sí se aplicaron, así que no es un error de toda la acción:
      // se avisa después, cuando la pantalla ya muestra cómo quedó.
      if (failed > 0) {
        if (language === "en") {
          const verb = action === "reject" ? "rejected" : "restored";
          setActionError(
            failed === 1
              ? `One suggestion could not be ${verb}: the server could not read its axiom. It was left unchanged.`
              : `${failed} suggestions could not be ${verb}: the server could not read their axioms. They were left unchanged.`,
          );
        } else {
          const verb = action === "reject" ? "rechazar" : "volver a aceptar";
          setActionError(
            failed === 1
              ? `Una sugerencia no se pudo ${verb}: el servidor no pudo leer su axioma. Quedó como estaba.`
              : `${failed} sugerencias no se pudieron ${verb}: el servidor no pudo leer sus axiomas. Quedaron como estaban.`,
          );
        }
      }
    },
    [project.id, runAction, language],
  );

  // Lleva una entidad sugerida a la pestaña donde se la edita y la selecciona.
  // Lo que no es una entidad con pestaña propia se busca entre los axiomas.
  const handleSelectSuggestedEntity = (iri: string, entityType: string) => {
    const has = (list: string[] | undefined) => (list ?? []).includes(iri);
    if (has(structure?.classes) || entityType === "OntologyClass" || entityType === "Class") {
      setClassHierarchyView("asserted");
      setSearch("");
      goToEntity(iri, "OntologyClass");
    } else if (has(structure?.individuals) || entityType === "Individual") {
      goToEntity(iri, "Individual");
    } else if (has(structure?.object_properties) || entityType === "ObjectProperty") {
      goToEntity(iri, "ObjectProperty");
    } else if (has(structure?.data_properties) || entityType === "DataProperty") {
      goToEntity(iri, "DataProperty");
    } else if (entityType === "AnnotationProperty") {
      goToEntity(iri, "AnnotationProperty");
    } else {
      setSubTab("axioms");
      setAxiomSearch(localName(iri));
    }
  };

  // Con qué otra propiedad se puede relacionar la que se está mirando: las del
  // mismo tipo, menos ella misma. Una propiedad de objeto no puede ser
  // subpropiedad de una de datos ni al revés, y nadie es inversa de sí mismo.
  const propertyOptionsOfSameKind = useMemo(() => {
    // Las de anotación del catálogo, que incluye las estándar: ser subpropiedad
    // de rdfs:label es de lo más común.
    const all =
      selectedPropertyKind === "object"
        ? allObjectPropertyOptions
        : selectedPropertyKind === "data"
          ? allDataPropertyOptions
          : annotationPropertyOptions;
    return all.filter((option) => option.value !== resolvedSelectedProperty);
  }, [
    selectedPropertyKind,
    allObjectPropertyOptions,
    allDataPropertyOptions,
    annotationPropertyOptions,
    resolvedSelectedProperty,
  ]);

  const allIndividualOptions = useMemo(
    () => toOptions(structure?.individuals, entityNameOf),
    [structure?.individuals, entityNameOf],
  );

  // Todas las entidades conocidas de la ontología, usadas para "expandir"
  // nombres locales de vuelta a IRIs completas al editar un axioma en
  // Manchester a mano (ver expandManchesterText).
  // El vocabulario de los campos Manchester: con qué tipo es cada entidad,
  // que la lista de sugerencias muestra y usa para ordenar.
  //
  // Los tipos de dato entran acá y antes no: sin ellos, escribir
  // `tieneEdad some integer` dejaba `integer` sin resolver y el error del
  // parser hablaba de una entidad desconocida.
  const knownAxiomEntities = useMemo<ManchesterEntity[]>(() => {
    const withKind = (kind: EntityKind) => (option: { value: string; label: string }) => ({
      ...option,
      kind,
    });
    return [
      ...allClassOptions.map(withKind("class")),
      ...allObjectPropertyOptions.map(withKind("object")),
      ...allDataPropertyOptions.map(withKind("data")),
      ...allIndividualOptions.map(withKind("individual")),
      ...datatypeOptions(XSD_DATATYPES, language).map(withKind("datatype")),
      ...customDatatypeOptions.map(withKind("datatype")),
    ];
  }, [
    allClassOptions,
    allObjectPropertyOptions,
    allDataPropertyOptions,
    allIndividualOptions,
    customDatatypeOptions,
    language,
  ]);

  // Cómo se escribe cada entidad en Manchester sin ambigüedad: su nombre
  // visible, o el final de su IRI cuando otra comparte ese nombre —en la
  // pizza, FourSeasons y QuattroFormaggi se llaman las dos "QuatroQueijos" en
  // portugués—. Sin esto, editar un axioma que nombra a una de las dos
  // mostraba un nombre que después no se podía guardar.
  // Lo que distingue a cada entidad cuyo nombre comparte otra del mismo tipo,
  // para las fichas y las listas: el mismo que muestran los desplegables.
  const entityQualifiers = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of [
      ...allClassOptions,
      ...allObjectPropertyOptions,
      ...allDataPropertyOptions,
      ...allIndividualOptions,
    ]) {
      if (option.qualifier) map.set(option.value, option.qualifier);
    }
    return map;
  }, [allClassOptions, allObjectPropertyOptions, allDataPropertyOptions, allIndividualOptions]);

  const axiomNames = useMemo(() => manchesterNames(knownAxiomEntities), [knownAxiomEntities]);

  // De IRIs al texto que se escribe y se lee. Lo comparten el arranque del
  // borrador de axioma, su comparación de "sin cambios" y el campo: los tres
  // tienen que hablar del mismo texto o el botón de guardar se enciende solo.
  const manchesterVisible = useCallback(
    (withIris: string) => replaceIris(withIris, (iri) => axiomNames.tokenFor(iri, entityNameOf(iri))),
    [axiomNames, entityNameOf],
  );

  // Cambiar "Mostrar como" cambia el texto del axioma abierto. Si el borrador
  // no se tocó, se rehace con los nombres nuevos. Antes quedaba con los del
  // modo anterior —que pueden no existir en este— y "Aplicar cambios" se
  // encendía solo, sin que nadie hubiera editado nada.
  const previousVisible = useRef<string | null>(null);
  useEffect(() => {
    const visible = selectedAxiom ? manchesterVisible(selectedAxiom.manchester) : null;
    const previousStructure = previousVisible.current;
    previousVisible.current = visible;
    if (
      visible !== null &&
      previousStructure !== null &&
      previousStructure !== visible &&
      axiomDraftManchester.trim() === previousStructure.trim()
    ) {
      setAxiomDraftManchester(visible);
    }
    // Solo cuando cambia el texto que corresponde: no cada vez que se escribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manchesterVisible, selectedAxiom?.manchester]);

  const isAxiomDraftDirty =
    !!selectedAxiom &&
    (axiomDraftEditor !== selectedAxiom.editor ||
      (axiomDraftEditor === "manchester"
        ? axiomDraftManchester.trim() !== manchesterVisible(selectedAxiom.manchester).trim()
        : axiomDraftType !== selectedAxiom.typeId ||
          (axiomDraftMeta?.fields ?? []).some(
            (field) => (axiomDraftFields[field.key] ?? "") !== (selectedAxiom.fields[field.key] ?? ""),
          )));

  const parentPickOptions = useMemo(
    () =>
      allClassOptions.filter(
        (option) => option.value !== resolvedSelectedClass && !selectedClassParents.includes(option.value),
      ),
    [allClassOptions, resolvedSelectedClass, selectedClassParents],
  );

  const classTabCounts = useMemo(
    () => ({
      axioms: describedAxiomCount(visibleClassDetails),
      individuals: visibleClassDetails?.individuals?.length ?? 0,
    }),
    [visibleClassDetails],
  );

  // Para la descripción sirve cualquier clase menos ella misma: una clase no se
  // define en términos de sí misma, pero sí puede ser equivalente a una que ya
  // es su padre o su hija.
  const descriptionPickOptions = useMemo(
    () => allClassOptions.filter((option) => option.value !== resolvedSelectedClass),
    [allClassOptions, resolvedSelectedClass],
  );

  /** Lo último que falló al describir una clase.
   *
   * En una ref y no en estado: solo hace falta para devolvérselo a quien
   * llamó, y guardarlo en estado dispararía un render de más por cada intento
   * fallido. */
  const descriptionError = useRef<string | null>(null);

  /** Agrega una condición a la descripción de la clase.
   *
   * Devuelve qué falló, o null si salió bien. El formulario se cierra solo con
   * null, y muestra el mensaje junto al campo: una expresión rechazada tiene
   * que quedar en pantalla para poder corregirla.
   */
  const handleAddDescription = async (typeId: string, axiom: string) => {
    descriptionError.current = null;
    const ok = await runAction(
      () => editorApi.addManchesterAxiom(project.id, typeId, axiom),
      undefined,
      ["core"],
      (message) => {
        descriptionError.current = message;
      },
    );
    return ok ? null : descriptionError.current;
  };

  const handleRemoveDescription = (typeId: string, axiom: string) => {
    runAction(() => editorApi.removeManchesterAxiom(project.id, typeId, axiom), undefined, ["core"]);
  };

  const childPickOptions = useMemo(
    () =>
      allClassOptions.filter(
        (option) => option.value !== resolvedSelectedClass && !selectedClassChildren.includes(option.value),
      ),
    [allClassOptions, resolvedSelectedClass, selectedClassChildren],
  );

  // Quién tiene el modo edición, al lado del botón: llega con el pulso del
  // proyecto, así que aparece en cuanto alguien lo toma y se va en cuanto lo
  // suelta. Es información y no un aviso: no tapa nada ni pide nada a quien
  // edita, que no la ve.
  const editingModeStatus = editingLock.lockedByOther ? (
    <span
      className="oe-lock-chip"
      role="status"
      title={t(
        "Se libera cuando sale del modo edición, o sola tras 10 minutos sin actividad.",
        "It is released when they leave editing mode, or by itself after 10 minutes of inactivity.",
      )}
    >
      <Lock aria-hidden="true" />
      <span className="oe-lock-chip-text">
        {t(`${editingLock.lockedByName} está editando`, `${editingLock.lockedByName} is editing`)}
      </span>
      {editingLock.lockedSince && (
        <span className="oe-lock-chip-since">
          · {t("desde", "since")} {formatLockTime(editingLock.lockedSince)}
        </span>
      )}
    </span>
  ) : editingLock.finishPending ? (
    <span className="oe-lock-chip" role="status">
      <Lock aria-hidden="true" />
      <span className="oe-lock-chip-text">
        {t("Cierre de versión pendiente de aprobación", "Version closure awaiting approval")}
      </span>
    </span>
  ) : editingLock.justFreed && hasEditPermission ? (
    <span className="oe-lock-chip oe-lock-chip-free" role="status">
      <LockOpen aria-hidden="true" />
      <span className="oe-lock-chip-text">{t("Modo edición disponible", "Editing mode available")}</span>
    </span>
  ) : null;

  if (loading) {
    return (
      <section className="oe-page oe-page-loading" aria-label={t(`Edición de ${project.name}`, `Editing ${project.name}`)}>
        <OntologySpinner />
        <p>{t("Cargando la ontología del proyecto…", "Loading the project ontology…")}</p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="oe-page oe-page-loading" aria-label={t(`Edición de ${project.name}`, `Editing ${project.name}`)}>
        <ErrorBanner>{loadError}</ErrorBanner>
        <button
          className="button-ghost"
          type="button"
          onClick={() => {
            // Se descarta lo guardado: si la carga falló, reintentar tiene que
            // pedir todo de nuevo y no devolver una foto vieja.
            editorApi.invalidateStructureCache();
            loadAll();
          }}
        >
          {t("Reintentar", "Retry")}
        </button>
      </section>
    );
  }

  if (!structure) return null;

  // La confirmación de salir del modo edición con trabajo sin guardar. Va en
  // las dos pantallas, la del editor y la de "sin ontología": en esa también se
  // puede salir, y sin el diálogo el botón no hacía nada.
  const pendingExitDialog = pendingExit && (
    <ConfirmDialog
      danger
      title={t("Hay cambios sin guardar", "There are unsaved changes")}
      confirmLabel={t("Salir y descartar", "Exit and discard")}
      busy={editingLock.busy || busy}
      onCancel={() => setPendingExit(false)}
      onConfirm={() => {
        setPendingExit(false);
        editingLock.release();
      }}
    >
      <p>{t("Salir del modo edición descarta lo que editaste desde el último guardado. La ontología vuelve al estado del último guardado.", "Leaving editing mode discards everything edited since the last save. The ontology returns to the latest saved state.")}</p>
      <p>
        {/* El trabajo sin guardar vive en la memoria del gateway, no en el
            archivo: soltar el modo lo suelta a él tambien, y no queda de
            donde recuperarlo. */}
        <strong>{t("No se puede deshacer.", "This cannot be undone.")}</strong>{" "}
        {t("Si querés conservarlo, cancelá y usá Guardar antes de salir.", "To keep these changes, cancel and use Save before leaving.")}
      </p>
    </ConfirmDialog>
  );

  // La ventana de las ontologías del proyecto. Se dibuja también sobre la
  // pantalla de "sin ontología", que es donde queda quien elimina la abierta.
  const ontologyFilesDialogElement = ontologyFilesDialog !== null && (
    <OntologyFilesDialog
      projectId={project.id}
      projectName={project.name}
      canEdit={canEdit}
      canDelete={canDelete}
      canJustify={canJustify}
      dirty={dirty && structure.has_ontology}
      initialMode={ontologyFilesDialog}
      onUpload={() => {
        setOntologyFilesDialog(null);
        handleUploadClick();
      }}
      onOpen={(filename) => {
        setOntologyFilesDialog(null);
        handleSelectOntologyFile(filename);
      }}
      onChanged={handleOntologyFilesChange}
      onClose={() => setOntologyFilesDialog(null)}
    />
  );

  if (!structure.has_ontology) {
    // Sin ninguna abierta puede ser que el proyecto no tenga ninguna, o que la
    // que estaba abierta se haya eliminado y queden otras para elegir.
    const hasOthers = files.length > 0;
    return (
      <section className="oe-page oe-page-empty" aria-label={t(`Edición de ${project.name}`, `Editing ${project.name}`)}>
        {/* Salir del modo edición, donde está en el encabezado del editor:
            sin esto, quien llegaba acá con el modo tomado —por ejemplo,
            después de eliminar la ontología abierta— solo podía soltarlo
            yéndose del proyecto o cerrando la pestaña. */}
        {canEdit && <div className="oe-empty-edit">{editingModeControl}</div>}
        <UploadCloud className="oe-empty-icon" aria-hidden="true" />
        {goneNotice && (
          <p className="of-notice" role="status">
            {t(`Se eliminó ${goneNotice} del proyecto.`, `${goneNotice} was deleted from the project.`)}
          </p>
        )}
        <h2>
          {hasOthers
            ? t("No hay ninguna ontología abierta", "No ontology is open")
            : t("Este proyecto todavía no tiene una ontología cargada", "This project does not have an ontology yet")}
        </h2>
        <p>
          {hasOthers
            ? t(
                "Abrí una de las ontologías del proyecto, creá una nueva o cargá un archivo .owl o .ttl.",
                "Open one of the project's ontologies, create a new one, or upload an .owl or .ttl file.",
              )
            : t(
                "Creá una ontología nueva o subí un archivo .owl o .ttl para empezar a editarlo.",
                "Create a new ontology or upload an .owl or .ttl file to start editing.",
              )}
        </p>
        {!hasEditPermission ? (
          <div className="oe-permission-guidance">
            <p className="oe-error-text">
              {t(
                "Para cargar una ontología necesitás el rol Ingeniero de Ontología.",
                "To upload an ontology, you need the Ontology Engineer role.",
              )}
            </p>
            {!canManageParticipants && (
              <p className="oe-permission-note">
                {t(
                  "No tenés el rol Administrador del Proyecto, necesario para cambiar roles. Solicitale a un administrador que te asigne el rol Ingeniero de Ontología.",
                  "You do not have the Project Administrator role required to change roles. Ask an administrator to assign you the Ontology Engineer role.",
                )}
              </p>
            )}
            {onOpenRoleManagement && (
              <button className="button-ghost" type="button" onClick={onOpenRoleManagement}>
                <ArrowRight aria-hidden="true" />
                {canManageParticipants
                  ? t("Cambiar mi rol", "Change my role")
                  : t("Ver integrantes", "View members")}
              </button>
            )}
          </div>
        ) : canEdit ? (
          <div className="of-empty-actions">
            <button className="button-primary" type="button" onClick={() => setOntologyFilesDialog("create")} disabled={busy}>
              <FilePlus2 aria-hidden="true" />
              {t("Crear ontología", "Create ontology")}
            </button>
            <button className="button-ghost" type="button" onClick={handleUploadClick} disabled={busy}>
              <Upload aria-hidden="true" />
              {t("Cargar ontología", "Upload ontology")}
            </button>
            {hasOthers && (
              <button className="button-ghost" type="button" onClick={() => setOntologyFilesDialog("list")} disabled={busy}>
                <FileText aria-hidden="true" />
                {t("Ontologías del proyecto…", "Project ontologies…")}
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".owl,.ttl"
              className="oe-hidden-input"
              onChange={handleFileChosen}
            />
          </div>
        ) : (
          <>
            {editingModeStatus}
            {editingModeControl}
          </>
        )}
        {editingLock.error && <ErrorBanner onClose={editingLock.clearError}>{editingLock.error}</ErrorBanner>}
        {actionError && <ErrorBanner onClose={() => setActionError(null)}>{actionError}</ErrorBanner>}
        {ontologyFilesDialogElement}
        {pendingExitDialog}
      </section>
    );
  }


  // Por el nombre que se ve: la propiedad y después a qué apunta.
  const selectedIndividualClasses = (individualDetails?.classes ?? []).slice().sort(byName);
  const selectedIndividualObjectAssertions = (individualDetails?.object_property_assertions ?? [])
    .slice()
    .sort((a, b) => byName(a.property, b.property) || byName(a.object, b.object));
  const selectedIndividualDataAssertions = (individualDetails?.data_property_assertions ?? [])
    .slice()
    .sort((a, b) => byName(a.property, b.property));

  const classPickOptionsForIndividual = allClassOptions.filter(
    (option) => !selectedIndividualClasses.includes(option.value),
  );

  // Nota: antes se filtraban las propiedades cuyo dominio no coincidia con
  // las clases del individuo, y las propiedades funcionales que ya tenian
  // un valor asignado. OWL no prohibe ninguna de las dos cosas a nivel de
  // axioma (una aserción con un dominio no declarado, o una segunda
  // aserción de una propiedad funcional, son perfectamente validas
  // sintacticamente; a lo sumo un razonador podria marcarlas como
  // logicamente inconsistentes, igual que en Protégé), asi que se muestran
  // siempre todas las propiedades disponibles.
  const objectPropertyOptionsForAssertion = resolvedSelectedIndividual
    ? toOptions(structure.object_properties, entityNameOf)
    : [];

  const dataPropertyOptionsForAssertion = resolvedSelectedIndividual
    ? toOptions(structure.data_properties, entityNameOf)
    : [];

  const individualOptionsForAssertion = toOptions(
    (structure.individuals ?? []).filter((iri) => iri !== resolvedSelectedIndividual),
    entityNameOf,
  );

  const missingCharacteristics = OBJECT_CHARACTERISTICS.filter(
    (option) => !(propertyDetails?.characteristics ?? []).includes(option.value),
  );
  const propertyAlreadyFunctional = (propertyDetails?.characteristics ?? []).includes("functional");

  return (
    <EntityNameContext.Provider value={entityNameOf}>
    <section className="oe-page" aria-label={t(`Edición de ${project.name}`, `Editing ${project.name}`)}>
      {axiomTarget && (
        <AxiomAnnotationsDialog
          key={`${axiomTarget.subject}-${axiomTarget.key}`}
          projectId={project.id}
          target={axiomTarget}
          properties={annotationPropertyOptions}
          nameOf={annotationNameOf}
          canEdit={canEdit}
          busy={busy}
          onSave={(annotations) =>
            runInForm(() =>
              editorApi.setAxiomAnnotations(
                project.id,
                axiomTarget.subject,
                axiomTarget.key,
                annotations,
              ),
            )
          }
          onClose={() => setAxiomTarget(null)}
        />
      )}

      {usageTarget && (
        <UsageDialog
          key={usageTarget}
          projectId={project.id}
          iri={usageTarget}
          nameOf={entityNameOf}
          onGoTo={goToEntity}
          onClose={() => setUsageTarget(null)}
        />
      )}

      {refactorAction && resolvedSelectedClass && (
        <ClassRefactorDialog
          key={`${refactorAction}-${resolvedSelectedClass}`}
          projectId={project.id}
          action={refactorAction}
          classIri={resolvedSelectedClass}
          nameOf={entityNameOf}
          busy={busy}
          onApply={handleApplyRefactor}
          onClose={() => setRefactorAction(null)}
        />
      )}

      {ontologyFilesDialogElement}

      {showPreferences && namingPolicy && (
        <PreferencesDialog
          projectId={project.id}
          ontologyIri={structure.iri ?? ""}
          policy={namingPolicy}
          canEdit={canEdit}
          onSaved={(saved) => {
            setShowPreferences(false);
            setNamingPolicy(saved);
            setStatusMessage(t("Preferencias guardadas", "Preferences saved"));
            window.setTimeout(() => setStatusMessage(null), 2500);
          }}
          onCancel={() => setShowPreferences(false)}
        />
      )}

      {showExport && (
        <ExportDialog
          projectId={project.id}
          hasUnsavedChanges={dirty}
          onClose={() => setShowExport(false)}
        />
      )}

      {/* Dos niveles: arriba el documento que se edita y el estado de la
          edición, que es lo que se mira antes de tocar nada; abajo las
          herramientas: el razonador, cómo se muestran los nombres y lo que se
          usa de vez en cuando. */}
      <header className="oe-header">
        <div className="oe-header-doc">
          <div className="oe-header-identity">
            <span className="oe-header-icon" aria-hidden="true">
              <FileText />
            </span>
            <div className="oe-header-titles">
              {structure.ontology_label && (
                <strong className="oe-header-label" title={structure.ontology_label}>
                  {structure.ontology_label}
                </strong>
              )}
              <Dropdown
                className={`oe-header-file ${structure.ontology_label ? "oe-header-file-secondary" : ""}`}
                triggerClassName="oe-header-file-pick"
                value={structure.current_file ?? ""}
                options={[
                  ...(structure.current_file && !files.includes(structure.current_file)
                    ? [structure.current_file]
                    : []),
                  ...files,
                ].map((file) => ({ value: file, label: file }))}
                onChange={handleSelectOntologyFile}
                disabled={busy || !hasEditPermission || files.length < 2}
                showChevron={hasEditPermission && files.length > 1}
                ariaLabel={t("Ontología", "Ontology")}
                title={
                  canEdit
                    ? files.length < 2
                      ? t("Es la única ontología del proyecto", "This is the project's only ontology")
                      : t("Cambiar de ontología", "Change ontology")
                    : hasEditPermission
                      ? t("Al elegir otra ontología se activará el modo edición", "Choosing another ontology will enter editing mode")
                      : t("Necesitás el rol Ingeniero de Ontología para cambiarla", "You need the Ontology Engineer role to change it")
                }
              />
              {structure.iri && (
                <span className="oe-header-iri">
                  <span className="oe-header-iri-text" title={structure.iri}>
                    {structure.iri}
                  </span>
                  <CopyIriButton iri={structure.iri} label={t("Copiar la IRI de la ontología", "Copy ontology IRI")} />
                </span>
              )}
            </div>
          </div>

          <div className="oe-header-edit">
            {statusMessage && <span className="oe-status-toast">{statusMessage}</span>}
            {editingModeStatus}
            {dirty && (
              <span className="oe-unsaved">
                <span className="oe-unsaved-dot" aria-hidden="true" />
                {t("Cambios no guardados", "Unsaved changes")}
              </span>
            )}
            {editingLock.notice && (
              <span className="oe-lock-chip oe-lock-chip-notice" role="status" title={editingLock.notice}>
                <CircleAlert aria-hidden="true" />
                <span className="oe-lock-chip-text">{editingLock.notice}</span>
              </span>
            )}
            {editingModeControl}
            {canEdit && (
              <button className="button-primary" type="button" onClick={requestSave} disabled={!dirty || busy}>
                {busy ? <OntologySpinner size="small" /> : <Save aria-hidden="true" />}
                {t("Guardar cambios", "Save changes")}
              </button>
            )}
          </div>
        </div>

        <div className="oe-header-tools">
          {/* Para todos: razonar no cambia la ontología. Va primero porque es
              lo único de esta fila que tiene estado. */}
          <ReasonerControls reasoner={reasoner} />

          <div className="oe-tools-end">
            <div className="oe-tool-field">
              <span className="oe-tool-label" aria-hidden="true">{t("Mostrar como", "Display as")}</span>
              {/*
                Cambiar el modo obliga a recargar: los nombres los resuelve el
                gateway al armar cada sección, así que lo que está en pantalla
                se armó con el modo anterior. Se espera a que quede guardada,
                porque el backend lee la preferencia y no lo que diga el pedido.
                La lista de axiomas también se vuelve a pedir: su búsqueda
                compara contra los nombres que se ven.
              */}
              <RenderingSelect
                projectId={project.id}
                value={rendering}
                onChange={async (next) => {
                  const savedRendering = await setRendering(next);
                  if (savedRendering) {
                    await loadAll();
                    setRefreshTick((tick) => tick + 1);
                  }
                  return savedRendering;
                }}
                disabled={busy || !renderingLoaded}
                refreshKey={`${structure.current_file ?? ""}|${refreshTick}`}
              />
            </div>

            {/* Lo que se usa de vez en cuando, en un menú: las ontologías del
                proyecto (crearlas, renombrarlas y eliminarlas pide el modo
                edición), cargar otra, exportar la versión guardada y las
                preferencias de nombres, que cualquiera puede leer. */}
            <button
              className="button-ghost"
              type="button"
              onClick={() => setShowExport(true)}
              disabled={busy || !structure.current_file}
            >
              <Download aria-hidden="true" />
              {t("Exportar OWL", "Export OWL")}
            </button>
            <RowMenu
              label={t("Más acciones de la ontología", "More ontology actions")}
              disabled={busy}
              trigger={{
                className: "button-ghost oe-tools-more",
                content: <MoreHorizontal aria-hidden="true" />,
              }}
              items={[
                {
                  label: t("Ontologías del proyecto…", "Project ontologies…"),
                  onSelect: () => setOntologyFilesDialog("list"),
                },
                ...(hasEditPermission
                  ? [
                      {
                        label: t("Nueva ontología…", "New ontology…"),
                        onSelect: handleCreateOntologyClick,
                      },
                      { label: t("Cargar ontología…", "Upload ontology…"), onSelect: handleUploadClick },
                    ]
                  : []),
                {
                  label: t("Exportar…", "Export…"),
                  onSelect: () => setShowExport(true),
                  disabled: !structure.current_file,
                },
                {
                  label: t("Preferencias…", "Preferences…"),
                  onSelect: () => setShowPreferences(true),
                  disabled: !namingPolicy,
                },
              ]}
            />
            {hasEditPermission && (
              <input
                ref={fileInputRef}
                type="file"
                accept=".owl,.ttl"
                className="oe-hidden-input"
                onChange={handleFileChosen}
              />
            )}
          </div>
        </div>
      </header>

      {editingLock.connectionLost && <ErrorBanner>{connectionLostMessage()}</ErrorBanner>}

      {editingLock.error && <ErrorBanner onClose={editingLock.clearError}>{editingLock.error}</ErrorBanner>}

      {/* Si la preferencia no quedó guardada hay que decirlo: al volver al
          proyecto la vista sería otra y nadie sabría por qué. */}
      {renderingError && <ErrorBanner>{renderingError}</ErrorBanner>}

      {actionError && <ErrorBanner onClose={() => setActionError(null)}>{actionError}</ErrorBanner>}

      {loadWarning && <ErrorBanner onClose={() => setLoadWarning(null)}>{loadWarning}</ErrorBanner>}

      <ReasonerNotices reasoner={reasoner} onExplain={() => setExplanationOpen(true)} />

      {confirmMaterialize && (
        <ConfirmDialog
          title={t("Agregar los axiomas inferidos", "Add inferred axioms")}
          confirmLabel={t(`Agregar ${inferred.axioms.length}`, `Add ${inferred.axioms.length}`)}
          busy={busy}
          onCancel={() => setConfirmMaterialize(false)}
          onConfirm={() => void handleMaterializeInferredAxioms()}
        >
          <p>
            {t("Se van a agregar a la ontología", "The ontology will receive")} <strong>{inferred.axioms.length}</strong>{" "}
            {t("axiomas que dedujo el razonador", "axioms inferred by the reasoner")}.
            {" "}{t(
              "Pasan a ser axiomas asertados: si después sobra alguno, hay que quitarlo a mano.",
              "They become asserted axioms; if one is no longer needed later, it must be removed manually.",
            )}
          </p>
        </ConfirmDialog>
      )}

      {explanationOpen && (
        <ExplanationDialog
          projectId={project.id}
          nameOf={(text) => shortenManchesterText(text, entityNameOf, { quote: true })}
          onClose={() => setExplanationOpen(false)}
        />
      )}

      {/* Las pestañas van en su propia franja, a todo el ancho. Adentro de la
          columna del explorador cambiaban según la pestaña: en la ficha de la
          ontología, que ocupa el ancho entero, iban en una fila, y en las demás,
          con el detalle al lado, se partían en dos. */}
      <div className="card oe-sub-tabs oe-sub-tabs-bar" role="tablist" aria-label={t("Elementos de la ontología", "Ontology elements")}>
        {SUB_TABS.map((item) => (
          <button
            key={item.id}
            className={`oe-sub-tab ${subTab === item.id ? "oe-sub-tab-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={subTab === item.id}
            onClick={() => setSubTab(item.id)}
          >
            {item.glyphs && (
              <span className="oe-tab-glyphs">
                {item.glyphs.map((kind) => (
                  <EntityGlyph key={kind} kind={kind} />
                ))}
              </span>
            )}
            {t(item.label[0], item.label[1])}
          </button>
        ))}
      </div>

      {enrichmentReview ? (
        <EnrichmentReview
          review={enrichmentReview}
          canEdit={canEdit}
          busy={busy}
          refreshing={reviewLoading}
          onAction={handleReviewAction}
          onSelectEntity={handleSelectSuggestedEntity}
          nameOf={entityNameOf}
        />
      ) : (
        pendingReviewRun && (
          <section className="er-panel er-panel-loading" role="status">
            <div className="er-head">
              <span className="er-icon" aria-hidden="true">
                <OntologySpinner size="small" />
              </span>
              <div className="er-head-text">
                <strong>
                  {t(
                    "Preparando los cambios sugeridos por la API de enriquecimiento",
                    "Preparing the changes suggested by the enrichment API",
                  )}{" "}
                  · #{pendingReviewRun.id}
                </strong>
                <p>
                  {t(
                    "Se está comparando cada sugerencia con la ontología cargada. En ontologías grandes puede tardar unos segundos; mientras tanto podés seguir mirando el editor.",
                    "Each suggestion is being compared with the loaded ontology. With large ontologies it can take a few seconds; meanwhile you can keep browsing the editor.",
                  )}
                </p>
              </div>
            </div>
          </section>
        )
      )}

      <div className={`oe-body ${subTab === "ontology" ? "oe-body-single" : ""}`.trim()}>
        <section className="card oe-explorer">
          {(sectionLoading || annotationsLoading) && (
            <p className="oe-section-loading" role="status">
              <OntologySpinner size="small" />
              {t("Cargando…", "Loading…")}
            </p>
          )}

          {subTab === "ontology" && (
            <OntologyOverviewPanel
              projectId={project.id}
              refreshTick={refreshTick}
              properties={annotationPropertyOptions}
              nameOf={annotationNameOf}
              canEdit={canEdit}
              busy={busy}
              onRun={(action, affected = []) => runAction(action, undefined, affected)}
              onChangeNamespace={(oldNamespace, newNamespace, onError) =>
                runAction(
                  () => editorApi.changeNamespace(project.id, oldNamespace, newNamespace),
                  t("Espacio de nombres cambiado", "Namespace changed"),
                  ALL_SECTIONS,
                  onError,
                )
              }
              onEditPrefix={(change, onError) =>
                // Un prefijo no mueve ninguna IRI, pero en un modo con prefijo
                // cambia cómo se nombra todo lo de su espacio de nombres.
                runAction(
                  () => editorApi.editPrefix(project.id, change),
                  undefined,
                  sectionsTouchedByPrefixes(),
                  onError,
                )
              }
              onEditImport={(action, iri, onError) =>
                runAction(
                  async () => {
                    const result = await editorApi.editImport(project.id, action, iri);
                    // Lo que el import trae a su vez y no se pudo cargar se
                    // avisa con el mismo cartel que al abrir la ontología.
                    reportMissingImports(result.missing_imports ?? [], true);
                  },
                  action === "add" ? t("Import agregado", "Import added") : t("Import quitado", "Import removed"),
                  ALL_SECTIONS,
                  onError,
                )
              }
            />
          )}

          {subTab === "classes" && (
            <>
              <ViewToggle
                label={t("Jerarquía de clases", "Class hierarchy")}
                value={effectiveClassView}
                onChange={setClassHierarchyView}
                assertedLabel={t("Jerarquía asertada", "Asserted hierarchy")}
                inferredLabel={t("Jerarquía inferida", "Inferred hierarchy")}
                inferredEnabled={reasoner.usable}
                loading={effectiveClassView === "inferred" && inferredHierarchy.loading}
              />

              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar clase...", "Search classes...")}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    aria-label={t("Buscar clase", "Search classes")}
                  />
                </label>
                <button className="oe-icon-button oe-search-filter" type="button" aria-label={t("Filtrar", "Filter")} disabled>
                  <Filter aria-hidden="true" />
                </button>
              </div>

              {effectiveClassView === "asserted" && canEdit &&
                (showNewClassForm ? (
                  <InlineTextForm
                    title={t("Nueva clase", "New class")}
                    label={byId ? t("Etiqueta", "Label") : t("Nombre", "Name")}
                    placeholder={byId ? t("Ej.: transporte de iones", "E.g.: ion transport") : t("Nombre de la clase", "Class name")}
                    hint={idHint ?? undefined}
                    submitLabel={t("Crear", "Create")}
                    busy={busy}
                    // El error va adentro: el aviso de la pantalla queda detrás
                    // del fondo del diálogo.
                    error={actionError}
                    invalid={actionError !== null}
                    onSubmit={handleAddRootClass}
                    onCancel={() => setShowNewClassForm(false)}
                  />
                ) : (
                  <button className="oe-new-class" type="button" onClick={() => {
                      setActionError(null);
                      setShowNewClassForm(true);
                    }} disabled={busy}>
                    <Plus aria-hidden="true" />
                    {t("Nueva clase", "New class")}
                  </button>
                ))}

              {(structure.deprecated_classes ?? 0) > 0 && (
                <p className="oe-placeholder-note">
                  {t(
                    `${structure.deprecated_classes} clases obsoletas no se muestran en el árbol.`,
                    `${structure.deprecated_classes} deprecated classes are not shown in the tree.`,
                  )}
                </p>
              )}

              {effectiveClassView === "inferred" && inferredHierarchy.loading ? (
                <p className="oe-section-loading" role="status">
                  <OntologySpinner size="small" />
                  {t("Calculando la jerarquía inferida… en ontologías grandes puede tardar unos segundos.", "Calculating the inferred hierarchy… this may take a few seconds for large ontologies.")}
                </p>
              ) : (
                <div
                  ref={classTreeRef}
                  className="oe-tree"
                  role="tree"
                  aria-label={
                    effectiveClassView === "inferred" ? t("Árbol de clases (inferida)", "Class tree (inferred)") : t("Árbol de clases", "Class tree")
                  }
                >
                  <div className="oe-tree-row oe-tree-row-root">
                    <span className="oe-tree-toggle" aria-hidden="true">
                      <ChevronDown aria-hidden="true" />
                    </span>
                    <span className="oe-tree-label oe-tree-label-root">
                      <ClassDot />
                      owl:Thing
                    </span>
                  </div>
                  {/* En la inferida, las insatisfacibles cuelgan de owl:Nothing,
                      al final, como en Protégé: no de cada hoja. */}
                  {(effectiveClassView === "inferred"
                    ? [
                        ...inferredRootClasses,
                        ...(inferredChildrenMap.has(OWL_NOTHING) && !matchingClassIds ? [OWL_NOTHING] : []),
                      ]
                    : rootClasses
                  )
                    .filter((iri) => iri === OWL_NOTHING || !matchingClassIds || matchingClassIds.has(iri))
                    .map((iri) => (
                      <EntityTreeNode
                        key={iri}
                        iri={iri}
                        depth={1}
                        nameOf={entityNameOf}
                        childrenById={visibleClassChildrenMap}
                        derivedEdges={effectiveClassView === "inferred" ? undefined : derivedEdges}
                        importedIds={importedEntities}
                        unsatisfiable={reasoner.unsatisfiable}
                        isInferredEdge={effectiveClassView === "inferred" ? isInferredEdge : undefined}
                        suggestedByApi={apiSuggested}
                        searchMatches={directClassMatches ?? undefined}
                        ancestors={EMPTY_ANCESTORS}
                        expanded={effectiveExpanded}
                        onToggle={toggleClassNode}
                        selectedId={resolvedSelectedClass}
                        onSelect={effectiveClassView === "inferred" ? selectInferredClass : setSelectedClass}
                      />
                    ))}
                </div>
              )}
              {directClassMatches?.size === 0 && (
                <p className="oe-placeholder-note">
                  {t("Ninguna clase coincide con la búsqueda.", "No classes match the search.")}
                </p>
              )}
              {searchOpen?.tooMany && (
                <p className="oe-placeholder-note">
                  {t("Hay demasiadas coincidencias para abrir el árbol. Escribí algo más para acotar la búsqueda.", "There are too many matches to open the tree. Type more to narrow the search.")}
                </p>
              )}
              {directClassMatches && directClassMatches.size > 0 && matchingClassIds && matchingClassIds.size > directClassMatches.size && (
                <p className="oe-placeholder-note">
                  {t("Las clases marcadas como «ruta» se muestran solo para ubicar las coincidencias en la jerarquía.", "Classes marked as “path” are shown only to locate matches in the hierarchy.")}
                </p>
              )}
            </>
          )}

          {subTab === "properties" && (
            <div className="oe-simple-list">
              <div className="oe-segmented" role="tablist" aria-label={t("Tipo de propiedad", "Property type")}>
                <button
                  type="button"
                  className={`oe-segmented-option ${selectedPropertyKind === "object" ? "oe-segmented-option-active" : ""}`}
                  onClick={() => setSelectedPropertyKind("object")}
                >
                  <EntityGlyph kind="object" />
                  {t("De objeto", "Object")}
                </button>
                <button
                  type="button"
                  className={`oe-segmented-option ${selectedPropertyKind === "data" ? "oe-segmented-option-active" : ""}`}
                  onClick={() => setSelectedPropertyKind("data")}
                >
                  <EntityGlyph kind="data" />
                  {t("De datos", "Data")}
                </button>
                <button
                  type="button"
                  className={`oe-segmented-option ${selectedPropertyKind === "annotation" ? "oe-segmented-option-active" : ""}`}
                  onClick={() => setSelectedPropertyKind("annotation")}
                >
                  <EntityGlyph kind="annotation" />
                  {t("De anotación", "Annotation")}
                </button>
              </div>

              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar propiedad", "Search properties")}
                    value={propertySearch}
                    onChange={(event) => setPropertySearch(event.target.value)}
                    aria-label={t("Buscar propiedad", "Search properties")}
                  />
                </label>
              </div>

              {canEdit &&
                (selectedPropertyKind === "annotation" ? (
                  showNewAnnotationPropertyForm ? (
                    <InlineTextForm
                      title={t("Nueva propiedad de anotación", "New annotation property")}
                      label={byId ? t("Etiqueta", "Label") : t("Nombre", "Name")}
                      placeholder={byId ? t("Ej.: sinónimo exacto", "E.g.: exact synonym") : t("Nombre de la propiedad", "Property name")}
                      hint={idHint ?? undefined}
                      submitLabel={t("Crear", "Create")}
                      busy={busy}
                      error={actionError}
                      invalid={actionError !== null}
                      onSubmit={handleAddAnnotationProperty}
                      onCancel={() => setShowNewAnnotationPropertyForm(false)}
                    />
                  ) : (
                    <button
                      className="oe-new-class"
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        setShowNewAnnotationPropertyForm(true);
                      }}
                      disabled={busy}
                    >
                      <Plus aria-hidden="true" />
                      {t("Nueva propiedad de anotación", "New annotation property")}
                    </button>
                  )
                ) : selectedPropertyKind === "object" ? (
                  showNewObjectPropertyForm ? (
                    <NewObjectPropertyForm
                      error={actionError}
                      idHint={idHint}
                      busy={busy}
                      classOptions={allClassOptions}
                      onSubmit={handleAddObjectProperty}
                      onCancel={() => setShowNewObjectPropertyForm(false)}
                    />
                  ) : (
                    <button
                      className="oe-new-class"
                      type="button"
                      onClick={() => {
                      setActionError(null);
                      setShowNewObjectPropertyForm(true);
                    }}
                      disabled={busy}
                    >
                      <Plus aria-hidden="true" />
                      {t("Nueva propiedad de objeto", "New object property")}
                    </button>
                  )
                ) : showNewDataPropertyForm ? (
                  <NewDataPropertyForm
                    error={actionError}
                    idHint={idHint}
                    busy={busy}
                    classOptions={allClassOptions}
                    onSubmit={handleAddDataProperty}
                    onCancel={() => setShowNewDataPropertyForm(false)}
                  />
                ) : (
                  <button
                    className="oe-new-class"
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setShowNewDataPropertyForm(true);
                    }}
                    disabled={busy}
                  >
                    <Plus aria-hidden="true" />
                    {t("Nueva propiedad de datos", "New data property")}
                  </button>
                ))}

              {/* Buscando se lista plano: lo que importa es encontrar la
                  propiedad, y colgarla de su rama la escondería bajo un padre
                  que no coincide con lo buscado. Sin búsqueda, el árbol. */}
              {propertySearch.trim() ? (
                visibleProperties.map((iri) => (
                  <button
                    key={iri}
                    className={`oe-simple-item ${resolvedSelectedProperty === iri ? "oe-simple-item-active" : ""}`}
                    type="button"
                    onClick={() => selectProperty(iri)}
                    title={iri}
                  >
                    <EntityGlyph kind={selectedPropertyKind} />
                    {propertyNameOf(iri)}
                    {apiSuggested.has(iri) && <ApiTag />}
                  </button>
                ))
              ) : (
                <div className="oe-tree" role="tree" aria-label={t("Árbol de propiedades", "Property tree")}>
                  {rootProperties.map((iri) => (
                    <EntityTreeNode
                      key={iri}
                      iri={iri}
                      depth={0}
                      childrenById={propertyHierarchy.children}
                      importedIds={importedEntities}
                      glyph={selectedPropertyKind}
                      suggestedByApi={apiSuggested}
                      ancestors={EMPTY_ANCESTORS}
                      expanded={expandedProperties}
                      onToggle={(id) =>
                        setExpandedProperties((expandedNow) => {
                          const nextExpanded = new Set(expandedNow);
                          if (nextExpanded.has(id)) nextExpanded.delete(id);
                          else nextExpanded.add(id);
                          return nextExpanded;
                        })
                      }
                      selectedId={resolvedSelectedProperty}
                      onSelect={selectProperty}
                      nameOf={propertyNameOf}
                    />
                  ))}
                </div>
              )}
              {currentPropertyList.length === 0 && (
                <p className="oe-placeholder-note">
                  {t(
                    selectedPropertyKind === "object"
                      ? "Todavía no hay propiedades de objeto."
                      : selectedPropertyKind === "data"
                        ? "Todavía no hay propiedades de datos."
                        : "La ontología no declara ni usa propiedades de anotación.",
                    selectedPropertyKind === "object"
                      ? "There are no object properties yet."
                      : selectedPropertyKind === "data"
                        ? "There are no data properties yet."
                        : "The ontology neither declares nor uses annotation properties.",
                  )}
                </p>
              )}
              {matchingProperties.length === 0 && currentPropertyList.length > 0 && (
                <p className="oe-placeholder-note">{t("Ninguna coincide con la búsqueda.", "No properties match the search.")}</p>
              )}
              {propertySearch.trim() && matchingProperties.length > visibleProperties.length && (
                <p className="oe-placeholder-note">
                  {t(`Mostrando ${visibleProperties.length} de ${matchingProperties.length}.`, `Showing ${visibleProperties.length} of ${matchingProperties.length}.`)}
                </p>
              )}
            </div>
          )}

          {subTab === "datatypes" && (
            <div className="oe-simple-list">
              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar tipo de dato", "Search datatypes")}
                    value={datatypeSearch}
                    onChange={(event) => setDatatypeSearch(event.target.value)}
                    aria-label={t("Buscar tipo de dato", "Search datatypes")}
                  />
                </label>
              </div>

              {canEdit &&
                (showNewDatatypeForm ? (
                  <InlineTextForm
                    title={t("Nuevo tipo de dato", "New datatype")}
                    label={byId ? t("Etiqueta", "Label") : t("Nombre", "Name")}
                    busy={busy}
                    placeholder={byId ? t("Ej.: edad adulta", "E.g.: adult age") : t("Nombre del tipo", "Datatype name")}
                    hint={idHint ?? undefined}
                    submitLabel={t("Crear", "Create")}
                    error={actionError}
                    invalid={actionError !== null}
                    onSubmit={handleAddDatatype}
                    onCancel={() => setShowNewDatatypeForm(false)}
                  />
                ) : (
                  <button
                    className="oe-new-class"
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setShowNewDatatypeForm(true);
                    }}
                    disabled={busy}
                  >
                    <Plus aria-hidden="true" />
                    {t("Nuevo tipo de dato", "New datatype")}
                  </button>
                ))}

              {(() => {
                const needle = datatypeSearch.trim().toLowerCase();
                const matches = (iri: string) =>
                  (isStandardIri(iri) ? prefixedDatatype(iri) : entityNameOf(iri))
                    .toLowerCase()
                    .includes(needle);
                const item = (iri: string) => (
                  <button
                    key={iri}
                    className={`oe-simple-item ${resolvedSelectedDatatype === iri ? "oe-simple-item-active" : ""}`}
                    type="button"
                    onClick={() => setSelectedDatatype(iri)}
                    title={iri}
                  >
                    <EntityGlyph kind="datatype" />
                    {isStandardIri(iri) ? prefixedDatatype(iri) : entityNameOf(iri)}
                  </button>
                );
                const own = sortedDatatypes.filter((iri) => !isStandardIri(iri) && matches(iri));
                const byStandard = sortedDatatypes.filter((iri) => isStandardIri(iri) && matches(iri));
                return (
                  <>
                    <p className="oe-list-group">{t("De la ontología", "From the ontology")}</p>
                    {own.length === 0 ? (
                      <p className="oe-placeholder-note">
                        {needle ? t("Ninguno coincide.", "No datatypes match.") : t("Todavía no hay tipos propios.", "There are no custom datatypes yet.")}
                      </p>
                    ) : (
                      own.map(item)
                    )}
                    {byStandard.length > 0 && (
                      <>
                        <p className="oe-list-group">{t("Del estándar (OWL 2)", "From the standard (OWL 2)")}</p>
                        {byStandard.map(item)}
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {subTab === "individuals" && (
            <div className="oe-simple-list">
              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar individuo", "Search individuals")}
                    value={individualSearch}
                    onChange={(event) => setIndividualSearch(event.target.value)}
                    aria-label={t("Buscar individuo", "Search individuals")}
                  />
                </label>
              </div>

              {canEdit &&
                (showNewIndividualForm ? (
                  <InlineTextForm
                    title={t("Nuevo individuo", "New individual")}
                    label={byId ? t("Etiqueta", "Label") : t("Nombre", "Name")}
                    busy={busy}
                    placeholder={byId ? t("Ej.: mi pizza", "E.g.: my pizza") : t("Nombre del individuo", "Individual name")}
                    hint={idHint ?? undefined}
                    submitLabel={t("Crear", "Create")}
                    error={actionError}
                    invalid={actionError !== null}
                    onSubmit={handleAddIndividual}
                    onCancel={() => setShowNewIndividualForm(false)}
                  />
                ) : (
                  <button
                    className="oe-new-class"
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      setShowNewIndividualForm(true);
                    }}
                    disabled={busy}
                  >
                    <Plus aria-hidden="true" />
                    {t("Nuevo individuo", "New individual")}
                  </button>
                ))}

              {visibleIndividuals.map((iri) => (
                <button
                  key={iri}
                  className={`oe-simple-item ${resolvedSelectedIndividual === iri ? "oe-simple-item-active" : ""}`}
                  type="button"
                  onClick={() => setSelectedIndividual(iri)}
                  title={iri}
                >
                  <EntityGlyph kind="individual" />
                  {entityNameOf(iri)}
                  {apiSuggested.has(iri) && <ApiTag />}
                  {entityQualifiers.get(iri) && (
                    <span className="oe-chip-qualifier">{entityQualifiers.get(iri)}</span>
                  )}
                </button>
              ))}
              {(structure.individuals ?? []).length === 0 && (
                <p className="oe-placeholder-note">{t("Todavía no hay individuos.", "There are no individuals yet.")}</p>
              )}
              {matchingIndividuals.length === 0 && sortedIndividuals.length > 0 && (
                <p className="oe-placeholder-note">{t("Ninguno coincide con la búsqueda.", "No individuals match the search.")}</p>
              )}
              {matchingIndividuals.length > visibleIndividuals.length && (
                <p className="oe-placeholder-note">
                  {t(`Mostrando ${visibleIndividuals.length} de ${matchingIndividuals.length}.`, `Showing ${visibleIndividuals.length} of ${matchingIndividuals.length}.`)}
                </p>
              )}
            </div>
          )}

          {subTab === "annotations" && (
            <div className="oe-simple-list">
              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar anotación...", "Search annotations...")}
                    value={annotationSearch}
                    onChange={(event) => setAnnotationSearch(event.target.value)}
                    aria-label={t("Buscar anotación", "Search annotations")}
                  />
                </label>
              </div>

              {canEdit &&
                (showNewGlobalAnnotationForm ? (
                  <NewGlobalAnnotationForm
                    subjects={[
                      ...allClassOptions,
                      ...allObjectPropertyOptions,
                      ...allDataPropertyOptions,
                      ...allIndividualOptions,
                    ]}
                    busy={busy}
                    onSubmit={handleAddGlobalAnnotation}
                    onCancel={() => setShowNewGlobalAnnotationForm(false)}
                  />
                ) : (
                  <button
                    className="oe-new-class"
                    type="button"
                    onClick={() => setShowNewGlobalAnnotationForm(true)}
                    disabled={busy}
                  >
                    <Plus aria-hidden="true" />
                    {t("Nueva anotación", "New annotation")}
                  </button>
                ))}
              <p className="oe-placeholder-note">
                {annotationTotal > visibleAnnotations.length
                  ? t(`Mostrando ${visibleAnnotations.length} de ${annotationTotal} anotaciones. Buscá para acotar.`, `Showing ${visibleAnnotations.length} of ${annotationTotal} annotations. Search to narrow the results.`)
                  : t(`${annotationTotal} anotaciones en la ontología.`, `${annotationTotal} annotations in the ontology.`)}
              </p>
              <div className="oe-annotation-flat-list">
                {visibleAnnotations.map((entry, index) => {
                  const { subject, property, value } = entry;
                  const key = annotationKey(entry);
                  return (
                    <div
                      className={`oe-annotation-flat-item ${
                        selectedAnnotationKey === key ? "oe-annotation-flat-item-active" : ""
                      }`}
                      key={`${key}-${index}`}
                    >
                      <button
                        className="oe-annotation-flat-main"
                        type="button"
                        onClick={() => setSelectedAnnotationKey(key)}
                      >
                        <span className="oe-annotation-flat-subject">{entityNameOf(subject)}</span>
                        <span className="oe-annotation-flat-property">{annotationNameOf(property)}</span>
                        <span className="oe-annotation-flat-value">{value}</span>
                      </button>
                      {canEdit && (
                        <button
                          className="oe-icon-button"
                          type="button"
                          onClick={() => {
                            if (selectedAnnotationKey === key) setSelectedAnnotationKey(null);
                            handleRemoveAnnotation(entry);
                          }}
                          aria-label={t("Quitar anotación", "Remove annotation")}
                          title={t("Quitar anotación", "Remove annotation")}
                          disabled={busy}
                        >
                          <X aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {subTab === "axioms" && (
            <div className="oe-ax-list-panel">
              <ViewToggle
                label={t("Vista de axiomas", "Axiom view")}
                value={effectiveAxiomsView}
                onChange={(view) => {
                  setShowNewAxiomForm(false);
                  setAxiomsView(view);
                }}
                assertedLabel={t("Axiomas asertados", "Asserted axioms")}
                inferredLabel={t("Axiomas inferidos", "Inferred axioms")}
                inferredEnabled={reasoner.usable}
                loading={effectiveAxiomsView === "inferred" && inferred.loading}
              />

              <div className="oe-ax-list-heading">
                <h3 className="oe-ax-count">
                  {effectiveAxiomsView === "inferred"
                    ? t(`Axiomas inferidos (${filteredAxioms.length})`, `Inferred axioms (${filteredAxioms.length})`)
                    : t(`Axiomas asertados (${axiomsTotal})`, `Asserted axioms (${axiomsTotal})`)}
                  {(effectiveAxiomsView === "inferred" ? inferred.loading : axiomsLoading) && (
                    <OntologySpinner size="small" />
                  )}
                </h3>
                {effectiveAxiomsView === "inferred" && canEdit && (
                  <button
                    className="button-ghost"
                    type="button"
                    onClick={() => setConfirmMaterialize(true)}
                    disabled={busy || reasoner.stale || inferred.loading || inferred.axioms.length === 0}
                    title={reasoner.stale ? t("Sincronizá el razonador antes de agregarlos", "Synchronize the reasoner before adding them") : undefined}
                  >
                    <UploadCloud aria-hidden="true" />
                    {t("Agregar todos a la ontología", "Add all to ontology")}
                  </button>
                )}
              </div>

              <div className="oe-search-row">
                <label className="oe-search">
                  <Search aria-hidden="true" />
                  <input
                    type="text"
                    placeholder={t("Buscar axioma...", "Search axioms...")}
                    value={axiomSearch}
                    onChange={(event) => {
                      setAxiomSearch(event.target.value);
                      setAxiomFocus(null);
                    }}
                    aria-label={t("Buscar axioma", "Search axioms")}
                  />
                </label>
                <button className="oe-icon-button oe-search-filter" type="button" aria-label={t("Filtrar", "Filter")} disabled>
                  <Filter aria-hidden="true" />
                </button>
              </div>

              {/* Llegó desde el panel de una clase: se dice qué se está viendo y
                  cómo volver a la lista completa. */}
              {axiomFocus && effectiveAxiomsView === "asserted" && (
                <div className="oe-ax-focus">
                  <span>
                    {t("Axiomas que nombran a", "Axioms that mention")} <strong>{entityNameOf(axiomFocus.subject)}</strong>
                  </span>
                  <button className="oe-link" type="button" onClick={() => setAxiomFocus(null)}>
                    {t("Ver todos", "Show all")}
                  </button>
                </div>
              )}

              <p className="oe-placeholder-note">
                {effectiveAxiomsView === "inferred"
                  ? t("Axiomas deducidos por el razonador que todavía no están guardados en la ontología.", "Axioms inferred by the reasoner that have not yet been saved in the ontology.")
                  : axiomsTotal > axioms.length
                    ? t(`Mostrando ${axiomOffset + 1}–${axiomOffset + axioms.length} de ${axiomsTotal} axiomas.`, `Showing ${axiomOffset + 1}–${axiomOffset + axioms.length} of ${axiomsTotal} axioms.`)
                    : t(`${axiomsTotal} axiomas${axiomQuery || axiomCategory !== "all" || axiomFocus ? " con ese filtro" : " en la ontología"}.`, `${axiomsTotal} axioms${axiomQuery || axiomCategory !== "all" || axiomFocus ? " with this filter" : " in the ontology"}.`)}
              </p>

              {effectiveAxiomsView === "asserted" && canEdit &&
                (showNewAxiomForm ? (
                  <NewAxiomForm
                    onCancel={() => setShowNewAxiomForm(false)}
                    onSubmit={handleAddAxiom}
                    onSubmitManchester={handleAddManchesterAxiom}
                    classOptions={allClassOptions}
                    objectPropertyOptions={allObjectPropertyOptions}
                    dataPropertyOptions={allDataPropertyOptions}
                    individualOptions={allIndividualOptions}
                    knownEntities={knownAxiomEntities}
                    error={actionError}
                    busy={busy}
                  />
                ) : (
                  <button
                    className="oe-new-class"
                    type="button"
                    onClick={() => setShowNewAxiomForm(true)}
                    disabled={busy}
                  >
                    <Plus aria-hidden="true" />
                    {t("Agregar axioma", "Add axiom")}
                  </button>
                ))}

              <Dropdown
                className="oe-ax-category-select"
                value={axiomCategory}
                options={CATEGORY_FILTER_OPTIONS.map((option) => ({ ...option, label: axiomCategoryLabel(option.value) }))}
                onChange={(next) => {
                  setAxiomCategory(next as AxiomCategory | "all");
                  setAxiomFocus(null);
                }}
                ariaLabel={t("Categoría de axiomas", "Axiom category")}
              />

              <div className="oe-ax-list" role="listbox" aria-label={t("Lista de axiomas", "Axiom list")}>
                {filteredAxioms.map((axiom) => (
                  <button
                    key={axiom.id}
                    type="button"
                    role="option"
                    aria-selected={resolvedSelectedAxiomId === axiom.id}
                    className={[
                      "oe-ax-item",
                      resolvedSelectedAxiomId === axiom.id ? "oe-ax-item-active" : "",
                      axiom.inferred ? "oe-ax-item-inferred" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => setSelectedAxiomId(axiom.id)}
                    title={shortenManchesterText(axiom.manchester, entityNameOf, { quote: true })}
                  >
                    <span
                      className="oe-ax-item-dot"
                      style={{ background: CATEGORY_DOT_COLOR[axiom.category] }}
                      aria-hidden="true"
                    />
                    <span className="oe-ax-item-text">
                      <Symbolic text={axiomText(axiom)} />
                    </span>
                    <span className="oe-ax-item-badges">
                      {axiom.inferred && (
                        <span
                          className="oe-ax-badge oe-ax-badge-inferred"
                          title={t("Deducido por el razonador, todavía no está guardado en la ontología", "Inferred by the reasoner and not yet saved in the ontology")}
                        >
                          {t("inferido", "inferred")}
                        </span>
                      )}
                      {axiom.restrictionTag && (
                        <span className="oe-ax-badge oe-ax-badge-soft">{axiom.restrictionTag}</span>
                      )}
                      <span className="oe-ax-badge">{axiom.typeId}</span>
                    </span>
                  </button>
                ))}
                {filteredAxioms.length === 0 &&
                  !(effectiveAxiomsView === "inferred" && inferred.loading) && (
                    <p className="oe-placeholder-note">
                      {effectiveAxiomsView === "inferred"
                        ? t("El razonador no dedujo axiomas nuevos con este filtro.", "The reasoner did not infer any new axioms with this filter.")
                        : t("No se encontraron axiomas con ese filtro.", "No axioms were found with this filter.")}
                    </p>
                  )}
              </div>

              {/* Los asertados llegan de a una página: el resto se recorre
                  acá, sin tener que adivinar qué buscar para llegar. */}
              {effectiveAxiomsView === "asserted" && axiomsTotal > axiomsPageSize && (
                <div className="oe-ax-pager">
                  <button
                    className="button-ghost"
                    type="button"
                    disabled={axiomsLoading || axiomOffset === 0}
                    onClick={() =>
                      setAxiomPage({ key: axiomPageKey, offset: Math.max(axiomOffset - axiomsPageSize, 0) })
                    }
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t("Anterior", "Previous")}
                  </button>
                  <span className="oe-ax-pager-range">
                    {axiomOffset + 1}–{Math.min(axiomOffset + axiomsPageSize, axiomsTotal)} {t("de", "of")} {axiomsTotal}
                  </span>
                  <button
                    className="button-ghost"
                    type="button"
                    disabled={axiomsLoading || axiomOffset + axiomsPageSize >= axiomsTotal}
                    onClick={() => setAxiomPage({ key: axiomPageKey, offset: axiomOffset + axiomsPageSize })}
                  >
                    {t("Siguiente", "Next")}
                    <ChevronRight aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {subTab === "classes" && (
          <section className="card oe-detail">
            <h2 className="oe-detail-title">
              {resolvedSelectedClass ? (
                <ClassBreadcrumb
                  steps={classPath}
                  nameOf={entityNameOf}
                  onSelect={setSelectedClass}
                />
              ) : (
                t("Clase seleccionada", "Selected class")
              )}
            </h2>
            {!resolvedSelectedClass ? (
              <p className="oe-placeholder-note">{t("Elegí una clase del árbol para ver su detalle.", "Choose a class from the tree to view its details.")}</p>
            ) : (
              <>
                <div className="oe-detail-head">
                  <span className="oe-class-icon oe-class-icon-class" aria-hidden="true">
                    <EntityGlyph kind="class" />
                  </span>
                  <div className="oe-detail-identity">
                    <h3 className="oe-class-name">
                      {entityNameOf(resolvedSelectedClass)}
                      {apiSuggested.has(resolvedSelectedClass) && <ApiTag />}
                      {reasoner.unsatisfiable.has(resolvedSelectedClass) && (
                        <span
                          className="oe-tree-tag oe-tree-tag-unsatisfiable"
                          title={t("El razonador la considera insatisfacible: equivale a owl:Nothing", "The reasoner considers it unsatisfiable: it is equivalent to owl:Nothing")}
                        >
                          {t("insatisfacible", "unsatisfiable")}
                        </span>
                      )}
                    </h3>
                    <p className="oe-class-kind">{t("Clase OWL", "OWL class")}</p>
                  </div>
                  <div className="oe-detail-actions">
                    {/* Para todos y no solo para quien edita: mirar dónde se usa
                        no cambia nada. */}
                    <button
                      className="button-ghost oe-action-button"
                      type="button"
                      onClick={() => setUsageTarget(resolvedSelectedClass)}
                    >
                      <Search aria-hidden="true" />
                      {t("Usos", "Uses")}
                    </button>
                    {canEdit && !importedEntities.has(resolvedSelectedClass) && (
                      <RowMenu
                        label={t("Refactorizar la clase", "Refactor class")}
                        disabled={busy}
                        trigger={{
                          className: "button-ghost oe-action-button",
                          content: (
                            <>
                              {t("Refactorizar", "Refactor")}
                              <ChevronDown aria-hidden="true" />
                            </>
                          ),
                        }}
                        items={CLASS_REFACTORS.map((refactor) => ({
                          label: uiText(refactor.label, ({
                            disjoint_subclasses: "Make its subclasses disjoint",
                            covering: "Add covering axiom",
                            closure: "Add closure axioms",
                            to_defined: "Convert to defined class",
                            to_primitive: "Convert to primitive class",
                          } as Record<editorApi.ClassRefactor, string>)[refactor.id]),
                          onSelect: () => setRefactorAction(refactor.id),
                        }))}
                      />
                    )}
                    {canEdit && !importedEntities.has(resolvedSelectedClass) && (
                      <>
                        <RenameControl
                          currentLocalName={localName(resolvedSelectedClass)}
                          onRename={handleRenameClass}
                          disabled={busy}
                        />
                        <button
                          className="button-ghost oe-action-button oe-action-danger"
                          type="button"
                          onClick={handleRemoveClass}
                          disabled={busy}
                        >
                          <Trash2 aria-hidden="true" />
                          {t("Eliminar", "Delete")}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <IriRow iri={resolvedSelectedClass} imported={importedEntities.has(resolvedSelectedClass)} />

                <ClassTabs value={classTab} onChange={setClassTab} counts={classTabCounts} />

                {classDetailsLoading && (
                  <p className="oe-section-loading" role="status">
                    <OntologySpinner size="small" />
                    {t("Cargando el detalle de la clase…", "Loading class details…")}
                  </p>
                )}

                {classTab === "summary" && (
                <>
                <EntityAnnotations
                  subject={resolvedSelectedClass}
                  annotations={selectedClassAnnotations}
                  properties={annotationPropertyOptions}
                  nameOf={annotationNameOf}
                  canEdit={canEdit}
                  busy={busy}
                  onAdd={handleAddAnnotation}
                  onEdit={handleEditAnnotation}
                  onRemove={handleRemoveAnnotation}
                  onAnnotateAxiom={setAxiomTarget}
                />

                </>
                )}

                {classTab === "axioms" && (
                <ClassDescription
                  key={`description-${resolvedSelectedClass ?? ""}`}
                  details={visibleClassDetails}
                  classIri={resolvedSelectedClass}
                  nameOf={entityNameOf}
                  onSelect={setSelectedClass}
                  isNavigable={(iri) => treeClassSet.has(iri)}
                  classOptions={descriptionPickOptions}
                  objectPropertyOptions={allObjectPropertyOptions}
                  dataPropertyOptions={allDataPropertyOptions}
                  individualOptions={allIndividualOptions}
                  knownEntities={knownAxiomEntities}
                  canEdit={canEdit}
                  busy={busy}
                  onAdd={handleAddDescription}
                  onRemove={handleRemoveDescription}
                  onAnnotateAxiom={setAxiomTarget}
                  onShowAxiom={showAxiomInTab}
                />
                )}

                {classTab === "summary" && (
                <div className="oe-relations">
                  <div className="oe-relations-col">
                    <h4 className="oe-section-title">{t("Clases padre", "Parent classes")}</h4>
                    <ChipList
                      key={`parents-${resolvedSelectedClass ?? ""}`}
                      items={selectedClassParents}
                      emptyNote={<p className="oe-placeholder-note">owl:Thing</p>}
                      renderItem={(iri) => {
                        // Sin axioma SubClassOf detrás no hay nada que quitar: la
                        // herencia está adentro de la equivalencia y se cambia
                        // editando esa. Ofrecer la X llevaba a un error seguro.
                        const inheritedByDefinition =
                          resolvedSelectedClass !== null &&
                          derivedEdges.has(`${iri}>${resolvedSelectedClass}`);
                        return (
                          <span
                            className={`oe-chip ${inheritedByDefinition ? "oe-chip-defined" : ""}`}
                            key={iri}
                            title={
                              inheritedByDefinition
                                ? `${iri}\n${t("Hereda por su definición, no por un axioma SubClassOf", "Inherited through its definition, not through a SubClassOf axiom")}`
                                : iri
                            }
                          >
                            {inheritedByDefinition && <ClassDot defined />}
                            <ClassChipName
                              iri={iri}
                              name={entityNameOf(iri)}
                              navigable={treeClassSet.has(iri)}
                              onSelect={setSelectedClass}
                            />
                            {entityQualifiers.get(iri) && (
                              <span className="oe-chip-qualifier">{entityQualifiers.get(iri)}</span>
                            )}
                            {canEdit &&
                              !inheritedByDefinition &&
                              !importedEdges.has(`${iri}>${resolvedSelectedClass}`) && (
                              <button
                                className="oe-chip-remove"
                                type="button"
                                onClick={() => handleRemoveParent(iri)}
                                aria-label={t(`Quitar ${entityNameOf(iri)} como padre`, `Remove ${entityNameOf(iri)} as parent`)}
                                title={t(`Quitar ${entityNameOf(iri)} como padre`, `Remove ${entityNameOf(iri)} as parent`)}
                                disabled={busy}
                              >
                                <X aria-hidden="true" />
                              </button>
                            )}
                          </span>
                        );
                      }}
                    />
                    {/* Superclases que solo salen del razonador, acá mismo y
                        marcadas, como en Protégé. */}
                    {classInferred && (
                      <InferredChips
                        values={classInferred.superclasses}
                        nameOf={entityNameOf}
                        onSelect={setSelectedClass}
                      />
                    )}
                    {canEdit &&
                      (showAddParentForm ? (
                        <InlinePickForm
                          title={t("Agregar clase padre", "Add parent class")}
                          label={t("Clase", "Class")}
                          busy={busy}
                          options={parentPickOptions}
                          onSubmit={handleAddParent}
                          onCancel={() => setShowAddParentForm(false)}
                          emptyLabel={t("No hay otras clases para vincular", "There are no other classes to link")}
                        />
                      ) : (
                        <button className="oe-link" type="button" onClick={() => setShowAddParentForm(true)}>
                          <Plus aria-hidden="true" />
                          {t("Agregar clase padre", "Add parent class")}
                        </button>
                      ))}
                  </div>

                  <div className="oe-relations-col">
                    <h4 className="oe-section-title">
                      {t("Clases hijas", "Child classes")} ({selectedClassChildren.length}
                      {(classInferred?.subclasses.length ?? 0) > 0
                        ? t(` + ${classInferred?.subclasses.length} inferidas`, ` + ${classInferred?.subclasses.length} inferred`)
                        : ""}
                      )
                    </h4>
                    <ChipList
                      key={`children-${resolvedSelectedClass ?? ""}`}
                      items={selectedClassChildren}
                      renderItem={(iri) => {
                        // La hija que llega por su propia definición no se quita
                        // desde acá, igual que del lado de los padres.
                        const inheritedByDefinition =
                          resolvedSelectedClass !== null &&
                          derivedEdges.has(`${resolvedSelectedClass}>${iri}`);
                        return (
                          <span
                            className={`oe-chip ${inheritedByDefinition ? "oe-chip-defined" : ""}`}
                            key={iri}
                            title={
                              inheritedByDefinition
                                ? `${iri}\n${t("Hereda por su definición, no por un axioma SubClassOf", "Inherited through its definition, not through a SubClassOf axiom")}`
                                : iri
                            }
                          >
                            {inheritedByDefinition && <ClassDot defined />}
                            <ClassChipName
                              iri={iri}
                              name={entityNameOf(iri)}
                              navigable={treeClassSet.has(iri)}
                              onSelect={setSelectedClass}
                            />
                            {entityQualifiers.get(iri) && (
                              <span className="oe-chip-qualifier">{entityQualifiers.get(iri)}</span>
                            )}
                            {canEdit &&
                              !inheritedByDefinition &&
                              !importedEdges.has(`${resolvedSelectedClass}>${iri}`) && (
                              <button
                                className="oe-chip-remove"
                                type="button"
                                onClick={() => handleRemoveChild(iri)}
                                aria-label={t(`Quitar ${entityNameOf(iri)} como hija`, `Remove ${entityNameOf(iri)} as child`)}
                                title={t(`Quitar ${entityNameOf(iri)} como hija`, `Remove ${entityNameOf(iri)} as child`)}
                                disabled={busy}
                              >
                                <X aria-hidden="true" />
                              </button>
                            )}
                          </span>
                        );
                      }}
                    />
                    {classInferred && (
                      <InferredChips
                        values={classInferred.subclasses}
                        nameOf={entityNameOf}
                        onSelect={setSelectedClass}
                      />
                    )}
                    {canEdit &&
                      (showAddChildForm ? (
                        <InlinePickForm
                          title={t("Agregar clase hija", "Add child class")}
                          label={t("Clase", "Class")}
                          busy={busy}
                          options={childPickOptions}
                          onSubmit={handleAddChild}
                          onCancel={() => setShowAddChildForm(false)}
                          emptyLabel={t("No hay otras clases para vincular", "There are no other classes to link")}
                        />
                      ) : (
                        <button className="oe-link" type="button" onClick={() => setShowAddChildForm(true)}>
                          <Plus aria-hidden="true" />
                          {t("Agregar clase hija", "Add child class")}
                        </button>
                      ))}
                  </div>
                </div>

                )}

                {/* Lo que no tiene sección propia: padres e hijas inferidas ya
                    están arriba, en sus columnas. */}
                {classTab === "summary" &&
                  classInferred &&
                  classInferred.equivalent_classes.length > 0 && (
                    <InferredPanel>
                      <InferredField
                        label={t("Clases equivalentes", "Equivalent classes")}
                        values={classInferred.equivalent_classes}
                        nameOf={entityNameOf}
                      />
                    </InferredPanel>
                  )}

                {classTab === "individuals" && (
                <div className="oe-section">
                  <h4 className="oe-section-title">
                    {t("Individuos de esta clase", "Individuals in this class")} ({selectedClassIndividuals.length}
                    {(classInferred?.individuals.length ?? 0) > 0
                      ? t(` + ${classInferred?.individuals.length} inferidos`, ` + ${classInferred?.individuals.length} inferred`)
                      : ""}
                    )
                  </h4>
                  {classInferred && (
                    <InferredChips
                      values={classInferred.individuals}
                      nameOf={entityNameOf}
                      onSelect={(iri) => {
                        setSubTab("individuals");
                        setSelectedIndividual(iri);
                      }}
                    />
                  )}
                  {selectedClassIndividuals.length > 0 ? (
                    <ChipList
                      key={`individuals-${resolvedSelectedClass ?? ""}`}
                      items={selectedClassIndividuals}
                      renderItem={(iri) => (
                        <button
                          key={iri}
                          className="oe-chip oe-chip-link"
                          type="button"
                          title={iri}
                          onClick={() => {
                            setSubTab("individuals");
                            setSelectedIndividual(iri);
                          }}
                        >
                          {entityNameOf(iri)}
                          {entityQualifiers.get(iri) && (
                            <span className="oe-chip-qualifier">{entityQualifiers.get(iri)}</span>
                          )}
                        </button>
                      )}
                    />
                  ) : (classInferred?.individuals.length ?? 0) > 0 ? null : (
                    <p className="oe-placeholder-note">{t("Sin individuos asignados todavía.", "No individuals assigned yet.")}</p>
                  )}
                  {canEdit &&
                    (showNewClassIndividualForm ? (
                      <InlineTextForm
                        title={t("Nuevo individuo", "New individual")}
                        label={byId ? t("Etiqueta", "Label") : t("Nombre", "Name")}
                        busy={busy}
                        placeholder={byId ? t("Ej.: mi pizza", "E.g.: my pizza") : t("Nombre del individuo", "Individual name")}
                        hint={idHint ?? undefined}
                        submitLabel={t("Crear", "Create")}
                        error={actionError}
                        invalid={actionError !== null}
                        onSubmit={handleAddIndividualToClass}
                        onCancel={() => setShowNewClassIndividualForm(false)}
                      />
                    ) : (
                      <button
                        className="oe-link"
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setShowNewClassIndividualForm(true);
                        }}
                        disabled={busy}
                      >
                        <Plus aria-hidden="true" />
                        {t("Nuevo individuo", "New individual")}
                      </button>
                    ))}
                </div>
                )}

                {classTab === "history" && (
                  <EntityHistory
                    key={`history-${resolvedSelectedClass ?? ""}`}
                    projectId={project.id}
                    iri={resolvedSelectedClass}
                    refreshTick={refreshTick}
                    nameOf={entityNameOf}
                    onOpenAuditEntry={onOpenAuditEntry}
                  />
                )}
              </>
            )}
          </section>
        )}

        {subTab === "properties" && (
          <section className="card oe-detail">
            <h2 className="oe-detail-title">
              {resolvedSelectedProperty ? (
                <button
                  className="oe-detail-back"
                  type="button"
                  onClick={() => setSelectedProperty(null)}
                >
                  <ChevronLeft aria-hidden="true" />
                  {t("Propiedad seleccionada", "Selected property")}
                </button>
              ) : (
                t("Propiedad seleccionada", "Selected property")
              )}
            </h2>
            {!resolvedSelectedProperty ? (
              <p className="oe-placeholder-note">{t("Elegí una propiedad de la lista para ver su detalle.", "Choose a property from the list to view its details.")}</p>
            ) : (
              <>
                <div className="oe-detail-head">
                  <span
                    className={`oe-class-icon oe-class-icon-${selectedPropertyKind}`}
                    aria-hidden="true"
                  >
                    <EntityGlyph kind={selectedPropertyKind} />
                  </span>
                  <div className="oe-detail-identity">
                    <h3 className="oe-class-name">
                      {propertyNameOf(resolvedSelectedProperty)}
                      {apiSuggested.has(resolvedSelectedProperty) && <ApiTag />}
                    </h3>
                    <p className="oe-class-kind">{t(PROPERTY_KIND_LABELS[selectedPropertyKind], ({ object: "Object property", data: "Data property", annotation: "Annotation property" } as const)[selectedPropertyKind])}</p>
                  </div>
                  <div className="oe-detail-actions">
                    {/* Para todos y no solo para quien edita: mirar dónde se usa
                        no cambia nada. */}
                    <button
                      className="button-ghost oe-action-button"
                      type="button"
                      onClick={() => setUsageTarget(resolvedSelectedProperty)}
                    >
                      <Search aria-hidden="true" />
                      {t("Usos", "Uses")}
                    </button>
                    {/* Las de OWL y RDFS las define el estándar: no se
                        renombran ni se borran. */}
                    {canEdit &&
                      !importedEntities.has(resolvedSelectedProperty) &&
                      !isStandardIri(resolvedSelectedProperty) && (
                      <>
                        <RenameControl
                          currentLocalName={localName(resolvedSelectedProperty)}
                          onRename={handleRenameProperty}
                          disabled={busy}
                        />
                        <button
                          className="button-ghost oe-action-button oe-action-danger"
                          type="button"
                          onClick={handleRemoveProperty}
                          disabled={busy}
                        >
                          <Trash2 aria-hidden="true" />
                          {t("Eliminar", "Delete")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <IriRow iri={resolvedSelectedProperty} imported={importedEntities.has(resolvedSelectedProperty)} />

                {propertyDetailsLoading ? (
                  <p className="oe-placeholder-note">
                    <OntologySpinner size="small" /> {t("Cargando detalle...", "Loading details...")}
                  </p>
                ) : (
                  <>
                    {/* Primero: la etiqueta y el comentario son lo que dice
                        qué es la propiedad, y se leen antes que de dónde sale
                        y a dónde llega. */}
                    <EntityAnnotations
                      subject={resolvedSelectedProperty}
                      annotations={selectedPropertyAnnotations}
                      properties={annotationPropertyOptions}
                      nameOf={annotationNameOf}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={handleAddAnnotation}
                      onEdit={handleEditAnnotation}
                      onRemove={handleRemoveAnnotation}
                      onAnnotateAxiom={setAxiomTarget}
                    />

                    <RelationSection
                      title={selectedPropertyKind === "annotation" ? t("Dominio", "Domain") : t("Dominio (intersección)", "Domain (intersection)")}
                      hint={
                        selectedPropertyKind === "annotation"
                          ? t("Sobre qué se anota con ella. Documenta el uso: OWL no razona con esto.", "What it annotates. This documents usage; OWL does not reason with it.")
                          : t("De qué clases salen las relaciones. Con varias, el dominio es la intersección.", "The classes from which relationships originate. With several classes, the domain is their intersection.")
                      }
                      bounds={propertyDetails?.domains ?? []}
                      options={allClassOptions}
                      nameOf={entityNameOf}
                      addLabel={t("Agregar dominio", "Add domain")}
                      emptyLabel={t("Primero creá alguna clase", "Create a class first")}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={(value) => runPropertyRelation("domain", value, false)}
                      onRemove={(value) => runPropertyRelation("domain", value, true)}
                    />
                    {propertyInferred && (
                      <InferredChips values={propertyInferred.domains} nameOf={entityNameOf} />
                    )}

                    <RelationSection
                      title={selectedPropertyKind === "annotation" ? t("Rango", "Range") : t("Rango (intersección)", "Range (intersection)")}
                      hint={
                        selectedPropertyKind === "object"
                          ? t("A qué clases llegan las relaciones. Con varias, el rango es la intersección.", "The classes that relationships point to. With several classes, the range is their intersection.")
                          : selectedPropertyKind === "data"
                            ? t("De qué tipo son los valores.", "The datatype of its values.")
                            : t("Qué valores lleva: un tipo de dato, o una clase si apunta a entidades.", "The values it accepts: a datatype, or a class when it points to entities.")
                      }
                      bounds={propertyDetails?.ranges ?? []}
                      options={
                        selectedPropertyKind === "object"
                          ? allClassOptions
                          : selectedPropertyKind === "data"
                            ? dataRangeOptions
                            : annotationRangeOptions
                      }
                      nameOf={
                        selectedPropertyKind === "object"
                          ? entityNameOf
                          : selectedPropertyKind === "data"
                            ? dataRangeNameOf
                            : annotationRangeNameOf
                      }
                      addLabel={t("Agregar rango", "Add range")}
                      emptyLabel={t("No hay opciones disponibles", "No options available")}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={(value) => runPropertyRelation("range", value, false)}
                      onRemove={(value) => runPropertyRelation("range", value, true)}
                    />
                    {propertyInferred && selectedPropertyKind === "object" && (
                      <InferredChips values={propertyInferred.ranges ?? []} nameOf={entityNameOf} />
                    )}

                    <RelationSection
                      title={t("Subpropiedad de", "Subproperty of")}
                      hint={t("Toda relación de esta propiedad lo es también de la de arriba.", "Every relationship of this property is also a relationship of the property above.")}
                      bounds={propertyDetails?.super_properties ?? []}
                      options={propertyOptionsOfSameKind}
                      nameOf={entityNameOf}
                      addLabel={t("Agregar superpropiedad", "Add superproperty")}
                      emptyLabel={t("No hay otra propiedad del mismo tipo", "There is no other property of the same type")}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={(value) => runPropertyRelation("super", value, false)}
                      onRemove={(value) => runPropertyRelation("super", value, true)}
                    />

                    {selectedPropertyKind === "object" && (
                      <RelationSection
                        title={t("Inversa de", "Inverse of")}
                        hint={t("Si A se relaciona con B por esta, B se relaciona con A por la inversa.", "If A is related to B by this property, B is related to A by its inverse.")}
                        bounds={propertyDetails?.inverse_properties ?? []}
                        options={propertyOptionsOfSameKind}
                        nameOf={entityNameOf}
                        addLabel={t("Agregar inversa", "Add inverse")}
                        emptyLabel={t("No hay otra propiedad de objeto", "There is no other object property")}
                        canEdit={canEdit}
                        busy={busy}
                        onAdd={(value) => runPropertyRelation("inverse", value, false)}
                        onRemove={(value) => runPropertyRelation("inverse", value, true)}
                      />
                    )}

                    {selectedPropertyKind === "object" && (
                      <PropertyChainSection
                        property={resolvedSelectedProperty}
                        chains={propertyDetails?.property_chains ?? []}
                        options={allObjectPropertyOptions}
                        nameOf={entityNameOf}
                        canEdit={canEdit}
                        busy={busy}
                        onAdd={handleAddPropertyChain}
                        onRemove={handleRemovePropertyChain}
                      />
                    )}

                    {selectedPropertyKind !== "annotation" && (
                    <>
                    <RelationSection
                      title={t("Equivalente a", "Equivalent to")}
                      hint={t("Relacionan exactamente lo mismo: una vale donde vale la otra.", "They represent exactly the same relationships: one applies wherever the other does.")}
                      bounds={propertyDetails?.equivalent_properties ?? []}
                      options={propertyOptionsOfSameKind}
                      nameOf={entityNameOf}
                      addLabel={t("Agregar equivalente", "Add equivalent")}
                      emptyLabel={t("No hay otra propiedad del mismo tipo", "There is no other property of the same type")}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={(value) => runPropertyRelation("equivalent", value, false)}
                      onRemove={(value) => runPropertyRelation("equivalent", value, true)}
                    />

                    <RelationSection
                      title={t("Disjunta con", "Disjoint with")}
                      hint={t("Ningún par de individuos puede estar relacionado por las dos.", "No pair of individuals can be related by both properties.")}
                      bounds={propertyDetails?.disjoint_properties ?? []}
                      options={propertyOptionsOfSameKind}
                      nameOf={entityNameOf}
                      addLabel={t("Agregar disjunta", "Add disjoint property")}
                      emptyLabel={t("No hay otra propiedad del mismo tipo", "There is no other property of the same type")}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={(value) => runPropertyRelation("disjoint", value, false)}
                      onRemove={(value) => runPropertyRelation("disjoint", value, true)}
                    />

                    <div className="oe-section">
                      <h4 className="oe-section-title">{t("Características", "Characteristics")}</h4>
                      <div className="oe-chip-list">
                        {(propertyDetails?.characteristics ?? []).length === 0 && (
                          <p className="oe-placeholder-note">{t("Ninguna característica lógica asignada.", "No logical characteristics assigned.")}</p>
                        )}
                        {(propertyDetails?.characteristics ?? []).map((c) => (
                          <span className="oe-chip oe-chip-static" key={c}>
                            {characteristicLabel(c)}
                          </span>
                        ))}
                      </div>
                      {canEdit && selectedPropertyKind === "object" && missingCharacteristics.length > 0 && (
                        <div className="oe-characteristics-add">
                          {missingCharacteristics.map((option) => (
                            <button
                              key={option.value}
                              className="oe-link"
                              type="button"
                              onClick={() => handleAddCharacteristic(option.value)}
                              disabled={busy}
                            >
                              <Plus aria-hidden="true" />
                              {characteristicLabel(option.value)}
                            </button>
                          ))}
                        </div>
                      )}
                      {canEdit &&
                        selectedPropertyKind === "data" &&
                        !propertyAlreadyFunctional && (
                          <button
                            className="oe-link"
                            type="button"
                            onClick={() => handleAddCharacteristic("functional")}
                            disabled={busy}
                          >
                            <Plus aria-hidden="true" />
                            {t("Funcional", "Functional")}
                          </button>
                        )}
                    </div>

                    {/* Dominios y rangos inferidos ya están arriba, en sus
                        secciones. */}
                    {propertyInferred &&
                      (propertyInferred.equivalent_properties.length > 0 ||
                        propertyInferred.superproperties.length > 0 ||
                        (propertyInferred.inverse_properties ?? []).length > 0) && (
                        <InferredPanel>
                          <InferredField
                            label={t("Propiedades equivalentes", "Equivalent properties")}
                            values={propertyInferred.equivalent_properties}
                            nameOf={entityNameOf}
                          />
                          <InferredField
                            label={t("Superpropiedades", "Superproperties")}
                            values={propertyInferred.superproperties}
                            nameOf={entityNameOf}
                          />
                          <InferredField
                            label={t("Propiedades inversas", "Inverse properties")}
                            values={propertyInferred.inverse_properties ?? []}
                            nameOf={entityNameOf}
                          />
                        </InferredPanel>
                      )}
                    </>
                    )}

                  </>
                )}
              </>
            )}
          </section>
        )}

        {subTab === "datatypes" && (
          <section className="card oe-detail">
            <h2 className="oe-detail-title">
              {resolvedSelectedDatatype ? (
                <button
                  className="oe-detail-back"
                  type="button"
                  onClick={() => setSelectedDatatype(null)}
                >
                  <ChevronLeft aria-hidden="true" />
                  {t("Tipo de dato seleccionado", "Selected datatype")}
                </button>
              ) : (
                t("Tipo de dato seleccionado", "Selected datatype")
              )}
            </h2>
            {!resolvedSelectedDatatype ? (
              <p className="oe-placeholder-note">{t("Elegí un tipo de dato de la lista para ver su detalle.", "Choose a datatype from the list to view its details.")}</p>
            ) : (
              <>
                <div className="oe-detail-head">
                  <span className="oe-class-icon oe-class-icon-datatype" aria-hidden="true">
                    <EntityGlyph kind="datatype" />
                  </span>
                  <div className="oe-detail-identity">
                    <h3 className="oe-class-name">
                      {isStandardIri(resolvedSelectedDatatype)
                        ? prefixedDatatype(resolvedSelectedDatatype)
                        : entityNameOf(resolvedSelectedDatatype)}
                    </h3>
                    <p className="oe-class-kind">
                      {isStandardIri(resolvedSelectedDatatype) ? t("Tipo de dato estándar", "Standard datatype") : t("Tipo de dato", "Datatype")}
                    </p>
                  </div>
                  <div className="oe-detail-actions">
                    <button
                      className="button-ghost oe-action-button"
                      type="button"
                      onClick={() => setUsageTarget(resolvedSelectedDatatype)}
                    >
                      <Search aria-hidden="true" />
                      {t("Usos", "Uses")}
                    </button>
                    {canEdit &&
                      !isStandardIri(resolvedSelectedDatatype) &&
                      !importedEntities.has(resolvedSelectedDatatype) && (
                        <>
                          <RenameControl
                            currentLocalName={localName(resolvedSelectedDatatype)}
                            onRename={handleRenameDatatype}
                            disabled={busy}
                          />
                          <button
                            className="button-ghost oe-action-button oe-action-danger"
                            type="button"
                            onClick={handleRemoveDatatype}
                            disabled={busy}
                          >
                            <Trash2 aria-hidden="true" />
                            {t("Eliminar", "Delete")}
                          </button>
                        </>
                      )}
                  </div>
                </div>
                <IriRow
                  iri={resolvedSelectedDatatype}
                  imported={importedEntities.has(resolvedSelectedDatatype)}
                />

                {isStandardIri(resolvedSelectedDatatype) ? (
                  <p className="oe-placeholder-note">
                    {t("Lo define el estándar: la ontología lo usa, pero no lo describe.", "It is defined by the standard: the ontology uses it but does not describe it.")}
                  </p>
                ) : (
                  <>
                    <EntityAnnotations
                      subject={resolvedSelectedDatatype}
                      annotations={datatypeDetails?.annotations ?? []}
                      properties={annotationPropertyOptions}
                      nameOf={annotationNameOf}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={handleAddAnnotation}
                      onEdit={handleEditAnnotation}
                      onRemove={handleRemoveAnnotation}
                      onAnnotateAxiom={setAxiomTarget}
                    />
                    <DatatypeDefinitionSection
                      definitions={datatypeDetails?.definitions ?? []}
                      // Un rango de datos solo nombra tipos de datos: ofrecer
                      // clases o individuos invita a escribir algo que el parser
                      // rechaza. Sin el propio tipo, que OWL 2 no deja definir
                      // en términos de sí mismo.
                      entities={knownAxiomEntities.filter(
                        (entity) => entity.kind === "datatype" && entity.value !== resolvedSelectedDatatype,
                      )}
                      nameOf={dataRangeNameOf}
                      canEdit={canEdit}
                      busy={busy}
                      onAdd={handleAddDatatypeDefinition}
                      onRemove={handleRemoveDatatypeDefinition}
                    />
                  </>
                )}
              </>
            )}
          </section>
        )}

        {subTab === "individuals" && (
          <section className="card oe-detail">
            <h2 className="oe-detail-title">
              {resolvedSelectedIndividual ? (
                <button
                  className="oe-detail-back"
                  type="button"
                  onClick={() => setSelectedIndividual(null)}
                >
                  <ChevronLeft aria-hidden="true" />
                  {t("Individuo seleccionado", "Selected individual")}
                </button>
              ) : (
                t("Individuo seleccionado", "Selected individual")
              )}
            </h2>
            {!resolvedSelectedIndividual ? (
              <p className="oe-placeholder-note">{t("Elegí un individuo de la lista para ver su detalle.", "Choose an individual from the list to view its details.")}</p>
            ) : (
              <>
                <div className="oe-detail-head">
                  <span className="oe-class-icon oe-class-icon-individual" aria-hidden="true">
                    <EntityGlyph kind="individual" />
                  </span>
                  <div className="oe-detail-identity">
                    <h3 className="oe-class-name">
                      {entityNameOf(resolvedSelectedIndividual)}
                      {apiSuggested.has(resolvedSelectedIndividual) && <ApiTag />}
                    </h3>
                    <p className="oe-class-kind">{t("Individuo", "Individual")}</p>
                  </div>
                  <div className="oe-detail-actions">
                    {/* Para todos y no solo para quien edita: mirar dónde se usa
                        no cambia nada. */}
                    <button
                      className="button-ghost oe-action-button"
                      type="button"
                      onClick={() => setUsageTarget(resolvedSelectedIndividual)}
                    >
                      <Search aria-hidden="true" />
                      {t("Usos", "Uses")}
                    </button>
                    {canEdit && !importedEntities.has(resolvedSelectedIndividual) && (
                      <>
                        <RenameControl
                          currentLocalName={localName(resolvedSelectedIndividual)}
                          onRename={handleRenameIndividual}
                          disabled={busy}
                        />
                        <button
                          className="button-ghost oe-action-button oe-action-danger"
                          type="button"
                          onClick={handleRemoveIndividual}
                          disabled={busy}
                        >
                          <Trash2 aria-hidden="true" />
                          {t("Eliminar", "Delete")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <IriRow iri={resolvedSelectedIndividual} imported={importedEntities.has(resolvedSelectedIndividual)} />

                <EntityAnnotations
                  subject={resolvedSelectedIndividual}
                  annotations={selectedIndividualAnnotations}
                  properties={annotationPropertyOptions}
                  nameOf={annotationNameOf}
                  canEdit={canEdit}
                  busy={busy}
                  onAdd={handleAddAnnotation}
                  onEdit={handleEditAnnotation}
                  onRemove={handleRemoveAnnotation}
                  onAnnotateAxiom={setAxiomTarget}
                />

                <div className="oe-section">
                  <h4 className="oe-section-title">
                    {t("Clases", "Classes")} ({selectedIndividualClasses.length}
                    {(individualInferred?.types.length ?? 0) > 0
                      ? t(` + ${individualInferred?.types.length} inferidas`, ` + ${individualInferred?.types.length} inferred`)
                      : ""}
                    )
                  </h4>
                  <div className="oe-chip-list">
                    {selectedIndividualClasses.map((iri) => (
                      <span className="oe-chip" key={iri} title={iri}>
                        {entityNameOf(iri)}
                        {entityQualifiers.get(iri) && (
                          <span className="oe-chip-qualifier">{entityQualifiers.get(iri)}</span>
                        )}
                        {canEdit && !(individualDetails?.imported_classes ?? []).includes(iri) && (
                          <button
                            className="oe-chip-remove"
                            type="button"
                            onClick={() => handleRemoveClassAssertion(iri)}
                            aria-label={t(`Quitar clase ${entityNameOf(iri)}`, `Remove class ${entityNameOf(iri)}`)}
                            title={t(`Quitar clase ${entityNameOf(iri)}`, `Remove class ${entityNameOf(iri)}`)}
                            disabled={busy}
                          >
                            <X aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {individualInferred && (
                    <InferredChips
                      values={individualInferred.types}
                      nameOf={entityNameOf}
                      onSelect={(iri) => {
                        setSubTab("classes");
                        setSelectedClass(iri);
                      }}
                    />
                  )}
                  {canEdit &&
                    (showAddClassAssertionForm ? (
                      <InlinePickForm
                        title={t("Agregar clase", "Add class")}
                        label={t("Clase a la que pertenece", "Class it belongs to")}
                        busy={busy}
                        options={classPickOptionsForIndividual}
                        onSubmit={handleAddClassAssertion}
                        onCancel={() => setShowAddClassAssertionForm(false)}
                        emptyLabel={t("No hay clases disponibles para vincular", "No classes are available to link")}
                      />
                    ) : (
                      <button className="oe-link" type="button" onClick={() => setShowAddClassAssertionForm(true)}>
                        <Plus aria-hidden="true" />
                        {t("Agregar clase", "Add class")}
                      </button>
                    ))}
                </div>

                <RelationSection
                  title={t("Mismo individuo que", "Same individual as")}
                  bounds={individualDetails?.same_as ?? []}
                  options={individualOptionsForAssertion}
                  nameOf={entityNameOf}
                  addLabel={t("Agregar", "Add")}
                  emptyLabel={t("No hay otro individuo", "There is no other individual")}
                  canEdit={canEdit}
                  busy={busy}
                  onAdd={(value) => addIndividualAxiom("SameIndividual", identityFields(value))}
                  onRemove={(value) =>
                    removeIndividualAxiom("SameIndividual", identityFields(value))
                  }
                />

                <RelationSection
                  title={t("Distinto de", "Different from")}
                  bounds={individualDetails?.different_from ?? []}
                  options={individualOptionsForAssertion}
                  nameOf={entityNameOf}
                  addLabel={t("Agregar", "Add")}
                  emptyLabel={t("No hay otro individuo", "There is no other individual")}
                  canEdit={canEdit}
                  busy={busy}
                  onAdd={(value) =>
                    addIndividualAxiom("DifferentIndividuals", identityFields(value))
                  }
                  onRemove={(value) =>
                    removeIndividualAxiom("DifferentIndividuals", identityFields(value))
                  }
                />

                <AssertionSection
                  title={t("Relaciones con otros individuos", "Relationships with other individuals")}
                  rows={selectedIndividualObjectAssertions}
                  propertyOf={(row) => entityNameOf(row.property)}
                  valueOf={(row) => entityNameOf(row.object)}
                  emptyNote={t("Sin relaciones registradas.", "No relationships recorded.")}
                  addLabel={t("Agregar relación", "Add relationship")}
                  canEdit={canEdit}
                  busy={busy}
                  onRemove={(row) => handleRemoveObjectAssertion(row.property, row.object)}
                  onAdd={handleAddObjectAssertion}
                  renderForm={(form) => (
                    <AddObjectAssertionForm
                      busy={busy}
                      propertyOptions={objectPropertyOptionsForAssertion}
                      individualOptions={individualOptionsForAssertion}
                      {...form}
                    />
                  )}
                />

                <AssertionSection
                  title={t("Valores de propiedades de datos", "Data property values")}
                  rows={selectedIndividualDataAssertions}
                  propertyOf={(row) => entityNameOf(row.property)}
                  valueOf={(row) => <DataValue row={row} />}
                  emptyNote={t("Sin valores registrados.", "No values recorded.")}
                  addLabel={t("Agregar valor", "Add value")}
                  canEdit={canEdit}
                  busy={busy}
                  onRemove={handleRemoveDataAssertion}
                  onAdd={handleAddDataAssertion}
                  renderForm={(form) => (
                    <AddDataAssertionForm
                      busy={busy}
                      propertyOptions={dataPropertyOptionsForAssertion}
                      propertyRanges={structure.data_property_ranges ?? {}}
                      extraDatatypes={extraValueDatatypes}
                      {...form}
                    />
                  )}
                />

                <AssertionSection
                  title={t("Relaciones negativas", "Negative relationships")}
                  rows={individualDetails?.negative_object_property_assertions ?? []}
                  propertyOf={(row) => entityNameOf(row.property)}
                  valueOf={(row) => entityNameOf(row.object)}
                  emptyNote={t("Sin relaciones negadas.", "No negated relationships.")}
                  addLabel={t("Agregar relación negativa", "Add negative relationship")}
                  canEdit={canEdit}
                  busy={busy}
                  onRemove={(row) =>
                    removeIndividualAxiom(
                      "NegativeObjectPropertyAssertion",
                      negativeObjectFields(row.property, row.object),
                    )
                  }
                  onAdd={(property, target) =>
                    addIndividualAxiom(
                      "NegativeObjectPropertyAssertion",
                      negativeObjectFields(property, target),
                    )
                  }
                  renderForm={(form) => (
                    <AddObjectAssertionForm
                      title={t("Agregar relación negativa", "Add negative relationship")}
                      busy={busy}
                      propertyOptions={objectPropertyOptionsForAssertion}
                      individualOptions={individualOptionsForAssertion}
                      {...form}
                    />
                  )}
                />

                <AssertionSection
                  title={t("Valores negativos", "Negative values")}
                  rows={individualDetails?.negative_data_property_assertions ?? []}
                  propertyOf={(row) => entityNameOf(row.property)}
                  valueOf={(row) => <DataValue row={row} />}
                  emptyNote={t("Sin valores negados.", "No negated values.")}
                  addLabel={t("Agregar valor negativo", "Add negative value")}
                  canEdit={canEdit}
                  busy={busy}
                  onRemove={(row) =>
                    removeIndividualAxiom(
                      "NegativeDataPropertyAssertion",
                      negativeDataFields(row.property, row.value, {
                        datatype: row.datatype ?? "",
                        lang: row.lang ?? "",
                      }),
                    )
                  }
                  onAdd={(property, value, type) =>
                    addIndividualAxiom(
                      "NegativeDataPropertyAssertion",
                      negativeDataFields(property, value, type),
                    )
                  }
                  renderForm={(form) => (
                    <AddDataAssertionForm
                      title={t("Agregar valor negativo", "Add negative value")}
                      busy={busy}
                      propertyOptions={dataPropertyOptionsForAssertion}
                      propertyRanges={structure.data_property_ranges ?? {}}
                      extraDatatypes={extraValueDatatypes}
                      {...form}
                    />
                  )}
                />

                {/* Los tipos inferidos ya están arriba, en "Clases". */}
                {individualInferred &&
                  (individualInferred.same_individuals.length > 0 ||
                    individualInferred.object_property_assertions.length > 0 ||
                    individualInferred.data_property_assertions.length > 0) && (
                    <InferredPanel>
                      <InferredField
                        label={t("Mismo individuo que", "Same individual as")}
                        values={individualInferred.same_individuals}
                        nameOf={entityNameOf}
                      />
                      {individualInferred.object_property_assertions.length > 0 && (
                        <div className="oe-inferred-field">
                          <span className="oe-inferred-field-label">{t("Relaciones inferidas", "Inferred relationships")}</span>
                          <div className="oe-annotations">
                            {individualInferred.object_property_assertions.map((row, index) => (
                              <div className="oe-annotation-row oe-annotation-row-inferred" key={`${row.property}-${index}`}>
                                <span className="oe-annotation-key">{entityNameOf(row.property)}</span>
                                <span className="oe-annotation-static-value">{entityNameOf(row.object)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {individualInferred.data_property_assertions.length > 0 && (
                        <div className="oe-inferred-field">
                          <span className="oe-inferred-field-label">{t("Valores inferidos", "Inferred values")}</span>
                          <div className="oe-annotations">
                            {individualInferred.data_property_assertions.map((row, index) => (
                              <div className="oe-annotation-row oe-annotation-row-inferred" key={`${row.property}-${index}`}>
                                <span className="oe-annotation-key">{entityNameOf(row.property)}</span>
                                <span className="oe-annotation-static-value">{row.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </InferredPanel>
                  )}
              </>
            )}
          </section>
        )}

        {subTab === "annotations" && (
          <section className="card oe-detail">
            <h2 className="oe-detail-title">{t("Anotación seleccionada", "Selected annotation")}</h2>
            {!selectedAnnotation ? (
              <p className="oe-placeholder-note">
                {t(
                  "Elegí una anotación de la lista para verla completa. Acá se listan todas las anotaciones de la ontología (de clases, propiedades e individuos) en un solo lugar. Para anotar un elemento puntual también podés hacerlo desde su propia pestaña de detalle (por ejemplo, la Descripción de una clase).",
                  "Choose an annotation from the list to view it in full. This list brings together every ontology annotation for classes, properties, and individuals. You can also annotate a specific element from its own details tab, such as a class description.",
                )}
              </p>
            ) : (
              (() => {
                const { subject, property, value } = selectedAnnotation;
                return (
                  <>
                    <div className="oe-detail-head">
                      {/* El nombre va en el mismo bloque que en los paneles de
                          clase, propiedad e individuo: es el que lleva
                          `flex: 1` y empuja los botones al borde derecho. Sin
                          él quedaban pegados al nombre. */}
                      <div className="oe-detail-identity">
                        <h3 className="oe-class-name">{entityNameOf(subject)}</h3>
                        <p className="oe-class-kind">{t("Entidad anotada", "Annotated entity")}</p>
                      </div>
                      {canEdit && (
                        <div className="oe-detail-actions">
                          {/*
                            Sin tipo de dato el valor no es un literal: es una
                            IRI o un nodo anonimo. No se puede rearmar con los
                            endpoints de anotacion, asi que no se ofrece editar
                            algo que despues no se va a poder guardar.
                          */}
                          {!editingAnnotation && (selectedAnnotation.datatype ?? "") !== "" && (
                            <button
                              className="button-ghost oe-action-button"
                              type="button"
                              onClick={() => setAnnotationEditKey(selectedAnnotationKey)}
                              disabled={busy}
                            >
                              <Pencil aria-hidden="true" />
                              {t("Editar", "Edit")}
                            </button>
                          )}
                          <button
                            className="button-ghost oe-action-button oe-action-danger"
                            type="button"
                            onClick={() => {
                              setSelectedAnnotationKey(null);
                              handleRemoveAnnotation(selectedAnnotation);
                            }}
                            disabled={busy}
                          >
                            <Trash2 aria-hidden="true" />
                            {t("Eliminar", "Delete")}
                          </button>
                        </div>
                      )}
                    </div>
                    <IriRow iri={subject} />

                    {canEdit && editingAnnotation ? (
                      <AnnotationDialog
                        // Remonta al cambiar de anotacion, asi los campos
                        // arrancan siempre con lo que hay guardado.
                        key={selectedAnnotationKey ?? ""}
                        title={t("Modificar anotación", "Edit annotation")}
                        submitLabel={t("Guardar cambios", "Save changes")}
                        annotation={selectedAnnotation}
                        properties={annotationPropertyOptions}
                        busy={busy}
                        onSubmit={handleUpdateAnnotation}
                        onCancel={() => setAnnotationEditKey(null)}
                      />
                    ) : (
                      <>
                        <div className="oe-section">
                          <h4 className="oe-section-title">{t("Propiedad", "Property")}</h4>
                          <p className="oe-annotation-detail-property">{property}</p>
                        </div>

                        <div className="oe-section">
                          <h4 className="oe-section-title">{t("Valor", "Value")}</h4>
                          <p className="oe-annotation-detail-value">{value}</p>
                        </div>

                        {selectedAnnotation.lang ? (
                          <div className="oe-section">
                            <h4 className="oe-section-title">{t("Idioma", "Language")}</h4>
                            <p className="oe-annotation-detail-property">
                              {selectedAnnotation.lang}
                            </p>
                          </div>
                        ) : null}
                      </>
                    )}
                  </>
                );
              })()
            )}
          </section>
        )}

        {subTab === "axioms" && (
          <section className="card oe-detail">
            {!selectedAxiom ? (
              <>
                <h2 className="oe-detail-title">{t("Axioma seleccionado", "Selected axiom")}</h2>
                <p className="oe-placeholder-note">
                  {t("Elegí un axioma de la lista para ver su representación en sintaxis Manchester y sus detalles.", "Choose an axiom from the list to view its Manchester syntax and details.")}
                </p>
              </>
            ) : (
              <>
                <div className="oe-detail-head oe-ax-detail-head">
                  <h2 className="oe-ax-detail-heading">
                    <Symbolic text={axiomText(selectedAxiom)} />
                    {selectedAxiom.inferred && (
                      <span
                        className="oe-ax-badge oe-ax-badge-inferred"
                        title={t("Deducido por el razonador, todavía no está guardado en la ontología", "Inferred by the reasoner and not yet saved in the ontology")}
                      >
                        {t("inferido", "inferred")}
                      </span>
                    )}
                  </h2>
                  {canEdit && (
                    <div className="oe-detail-actions">
                      {selectedAxiom.inferred ? (
                        <button
                          className="button-ghost oe-action-button"
                          type="button"
                          onClick={() => void handleAssertInferredAxiom()}
                          disabled={busy}
                          title={t("Lo guarda en la ontología: deja de ser inferido y pasa a ser un axioma más", "Save it in the ontology so it becomes an asserted axiom")}
                        >
                          <Plus aria-hidden="true" />
                          {t("Agregar a la ontología", "Add to ontology")}
                        </button>
                      ) : (
                        <button
                          className="button-ghost oe-action-button oe-action-danger"
                          type="button"
                          onClick={handleDeleteAxiom}
                          disabled={busy}
                        >
                          <Trash2 aria-hidden="true" />
                          {t("Eliminar axioma", "Delete axiom")}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {selectedAxiom.inferred ? (
                <div className="oe-section">
                  <h4 className="oe-section-title">{t("Detalles", "Details")}</h4>
                  <p className="oe-placeholder-note">
                    {t("Este axioma lo dedujo el razonador. Con «Agregar a la ontología» se guarda y pasa a la lista de axiomas asertados.", "This axiom was inferred by the reasoner. Use ‘Add to ontology’ to save it and move it to the asserted axioms list.")}
                  </p>
                  <div className="oe-ax-fields-grid oe-ax-manchester-edit">
                    <label className="oe-form-field oe-ax-manchester-edit-field">
                      <span>{t("Sintaxis Manchester", "Manchester syntax")}</span>
                      <textarea
                        className="oe-ax-manchester-textarea"
                        value={manchesterVisible(selectedAxiom.manchester)}
                        disabled
                        readOnly
                        rows={4}
                      />
                    </label>
                  </div>
                </div>
                ) : (
                <div className="oe-section">
                  <h4 className="oe-section-title">{t("Detalles", "Details")}</h4>

                  {canEdit && (
                    <AxiomEditorToggle
                      value={axiomDraftEditor}
                      disableStructured={selectedAxiom?.editor === "manchester"}
                      onChange={(next) => {
                        // Si el axioma original no tiene forma estructurada
                        // posible (p. ej. una cadena de propiedades, o un
                        // SubClassOf con una expresión de clase compleja),
                        // no tiene sentido ofrecer "Estructurado": no hay
                        // campos que puedan representarlo.
                        if (next === "structured" && selectedAxiom?.editor === "manchester") return;
                        setAxiomDraftEditor(next);
                      }}
                    />
                  )}

                  {axiomDraftEditor === "manchester" ? (
                    <div className="oe-ax-fields-grid oe-ax-manchester-edit">
                      <label className="oe-form-field oe-ax-manchester-edit-field">
                        <span>{t("Sintaxis Manchester", "Manchester syntax")}</span>
                        <ManchesterInput
                          value={axiomDraftManchester}
                          onChange={setAxiomDraftManchester}
                          entities={knownAxiomEntities}
                          disabled={!canEdit}
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="oe-ax-fields-grid">
                      <label className="oe-form-field">
                        <span>{t("Tipo de axioma", "Axiom type")}</span>
                        {/* El tipo no se puede cambiar acá: cambiar la
                            estructura de un axioma existente equivale a
                            definir uno nuevo, así que esa acción vive en
                            "Eliminar axioma" + el botón de alta, no acá. Sólo
                            se muestra a modo informativo. */}
                        <input
                          className="oe-ax-type-readonly"
                          type="text"
                          value={AXIOM_TYPE_MAP[axiomDraftType]?.label ?? axiomDraftType}
                          disabled
                          readOnly
                        />
                      </label>

                      {(axiomDraftMeta?.fields ?? []).map((field) => {
                        const isListField = !!field.fieldType && LIST_FIELD_TYPES.has(field.fieldType);
                        return (
                          <AxiomFieldRow key={field.key} label={axiomFieldLabel(field.label)} list={isListField}>
                            <span className="oe-ax-field-value">
                              <AxiomFieldInput
                                fieldType={field.fieldType}
                                label={axiomFieldLabel(field.label)}
                                value={axiomDraftFields[field.key] ?? ""}
                                onChange={(next) =>
                                  setAxiomDraftFields((current) => ({ ...current, [field.key]: next }))
                                }
                                disabled={!canEdit}
                                classOptions={allClassOptions}
                                objectPropertyOptions={allObjectPropertyOptions}
                                dataPropertyOptions={allDataPropertyOptions}
                                individualOptions={allIndividualOptions}
                              />
                              {!isListField && canEdit && axiomDraftFields[field.key] && (
                                <button
                                  className="oe-icon-button oe-ax-field-clear"
                                  type="button"
                                  aria-label={`${t("Vaciar", "Clear")} ${axiomFieldLabel(field.label)}`}
                                  title={`${t("Vaciar", "Clear")} ${axiomFieldLabel(field.label)}`}
                                  onClick={() =>
                                    setAxiomDraftFields((current) => ({ ...current, [field.key]: "" }))
                                  }
                                >
                                  <X aria-hidden="true" />
                                </button>
                              )}
                            </span>
                          </AxiomFieldRow>
                        );
                      })}
                    </div>
                  )}

                  {canEdit && (
                    <div className="oe-ax-form-actions">
                      <button
                        className="button-ghost"
                        type="button"
                        onClick={handleCancelAxiomChanges}
                        disabled={!isAxiomDraftDirty || busy}
                      >
                        {t("Cancelar", "Cancel")}
                      </button>
                      <button
                        className="button-primary"
                        type="button"
                        onClick={handleApplyAxiomChanges}
                        disabled={
                          !isAxiomDraftDirty ||
                          busy ||
                          (axiomDraftEditor === "manchester" && !axiomDraftManchester.trim())
                        }
                      >
                        {t("Aplicar cambios", "Apply changes")}
                      </button>
                    </div>
                  )}
                </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
      <footer className="oe-status-bar">
        <span className="oe-status-ready">
          <span className={`oe-status-dot ${busy ? "oe-status-dot-busy" : ""}`} aria-hidden="true" />
          {busy ? t("Guardando…", "Saving…") : t("Listo", "Ready")}
        </span>
        <span className="oe-status-meta">© {new Date().getFullYear()} OntoIera · v1.0.0</span>
      </footer>

      {mergeTarget && (
        <ConfirmDialog
          title={t("Esa IRI ya está en uso", "That IRI is already in use")}
          confirmLabel={t("Fusionar igual", "Merge anyway")}
          busy={busy}
          onCancel={() => setMergeTarget(null)}
          onConfirm={() => {
            const { oldIri, newIri } = mergeTarget;
            setMergeTarget(null);
            renameClass(oldIri, newIri, true);
          }}
        >
          <p>
            <strong>{entityNameOf(mergeTarget.newIri)}</strong>{" "}
            {t(
              "ya existe en la ontología. Si continuás, las dos entidades se fusionan en una sola: todo lo que decía",
              "already exists in the ontology. If you continue, both entities will be merged into one: everything that referred to",
            )}{" "}
            <strong>{entityNameOf(mergeTarget.oldIri)}</strong>{" "}{t("va a decir", "will refer to")}{" "}
            <strong>{entityNameOf(mergeTarget.newIri)}</strong>.
          </p>
          <p>
            {/* Decirlo importa: la persona esta decidiendo con la idea de que
                renombrar es reversible, y una fusion no lo es. */}
            <strong>{t("Esto no se deshace renombrando de vuelta.", "Renaming it back will not undo this.")}</strong>{" "}
            {t("Se pierde qué axiomas eran de cada una, así que para volver atrás habría que restaurar una versión anterior.", "The association between each entity and its axioms is lost, so reverting requires restoring an earlier version.")}
          </p>
        </ConfirmDialog>
      )}

      {pendingSave && (
        <ConfirmDialog
          title={t("Guardar cambios", "Save changes")}
          confirmLabel={t("Guardar", "Save")}
          busy={busy}
          onCancel={() => setPendingSave(false)}
          onConfirm={async () => {
            await handleSave(saveJustification.trim() || undefined);
            setPendingSave(false);
          }}
        >
          <p>
            {t(
              "Lo editado desde el último guardado queda registrado como un nuevo punto en la historia de la ontología.",
              "Everything edited since the last save is recorded as a new point in the ontology's history.",
            )}
          </p>
          <JustificationField value={saveJustification} onChange={setSaveJustification} disabled={busy} />
        </ConfirmDialog>
      )}

      {pendingExitDialog}

      {pendingLoad && (
        <ConfirmDialog
          danger
          title={t("Hay cambios sin guardar", "There are unsaved changes")}
          confirmLabel={
            pendingLoad.kind === "upload" ? t("Cargar y descartar", "Upload and discard") : t("Cambiar y descartar", "Switch and discard")
          }
          busy={busy}
          onCancel={() => setPendingLoad(null)}
          onConfirm={() => {
            const requested = pendingLoad;
            setPendingLoad(null);
            if (requested.kind === "upload") uploadOntologyFile(requested.file);
            else selectOntologyFile(requested.filename);
          }}
        >
          <p>
            {pendingLoad.kind === "upload" ? t("Cargar", "Uploading") : t("Cambiar a", "Switching to")}{" "}
            <strong>
              {pendingLoad.kind === "upload" ? pendingLoad.file.name : pendingLoad.filename}
            </strong>{" "}
            {t("descarta lo que editaste en", "discards what you edited in")}{" "}
            <strong>{structure.current_file ?? t("la ontología actual", "the current ontology")}</strong>{" "}
            {t("desde el último guardado. Ese archivo queda como estaba en el último guardado.", "since the last save. That file returns to the latest saved state.")}
          </p>
          <p>
            <strong>{t("No se puede deshacer.", "This cannot be undone.")}</strong>{" "}
            {t("Si querés conservarlo, cancelá y usá Guardar antes de", "To keep these changes, cancel and use Save before")}{" "}
            {pendingLoad.kind === "upload" ? t("cargar", "uploading") : t("cambiar", "switching")}.
          </p>
        </ConfirmDialog>
      )}

      {pendingRemoval && (
        <ConfirmDialog
          danger
          title={pendingRemoval.title}
          confirmLabel={t("Eliminar", "Delete")}
          busy={busy}
          onCancel={() => setPendingRemoval(null)}
          onConfirm={() => {
            // Se cierra antes de correr: el error, si lo hay, se ve en el editor.
            const { run } = pendingRemoval;
            setPendingRemoval(null);
            run();
          }}
        >
          <p>{pendingRemoval.message}</p>
        </ConfirmDialog>
      )}

      {deleteTarget && (
        <ConfirmDialog
          danger
          title={t("Eliminar clase", "Delete class")}
          confirmLabel={t("Eliminar", "Delete")}
          busy={busy}
          confirmDisabled={deleteTarget.descendants === null}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmRemoveClass}
        >
          {/* El nombre una sola vez, acá: el título dice qué se hace y las
              opciones, cuánto se lleva. Repetirlo en cada lugar hacía que el
              diálogo dijera cuatro veces lo mismo. */}
          <p>
            <strong>{entityNameOf(deleteTarget.iri)}</strong>{" "}
            {t("se quita de la ontología, junto con todos los axiomas que la mencionan.", "will be removed from the ontology along with every axiom that mentions it.")}
          </p>
          <DeleteClassOptions
            target={deleteTarget}
            nameOf={entityNameOf}
            onModeChange={(mode) =>
              setDeleteTarget((current) => (current ? { ...current, mode } : current))
            }
          />
        </ConfirmDialog>
      )}
    </section>
    </EntityNameContext.Provider>
  );
}

/**
 * Las dos formas de eliminar una clase.
 *
 * No hay una que sirva siempre: sacar solo la clase deja a sus hijas colgando
 * de owl:Thing —que a veces es justo lo que se quiere, al borrar un nivel
 * intermedio— y sacarla con sus descendientes se lleva el subárbol entero. Por
 * eso se pregunta cada vez y no hay una opción de "no volver a preguntar":
 * cuál corresponde depende del caso, no de la persona.
 *
 * Las descendientes se listan con nombre y no solo contadas: "y sus 23 clases
 * descendientes" no alcanza para decidir si eso es lo que uno quiere.
 *
 * Args (props):
 *   target: la clase, sus descendientes y la opción elegida.
 *   nameOf: cómo mostrar el nombre de una clase.
 *   onModeChange: qué hacer al cambiar de opción.
 */
function DeleteClassOptions({
  target,
  nameOf,
  onModeChange,
}: {
  target: { descendants: string[] | null; mode: "only" | "cascade" };
  nameOf: (iri: string) => string;
  onModeChange: (mode: "only" | "cascade") => void;
}) {
  const [showAll, setShowAll] = useState(false);

  if (target.descendants === null) {
    return <p className="oe-placeholder-note">{uiText("Buscando qué cuelga de esta clase…", "Checking what depends on this class…")}</p>;
  }

  const total = target.descendants.length;
  // Sin descendientes no hay nada que elegir: las dos opciones harían lo
  // mismo, y mostrar una apagada solo agregaba ruido.
  if (total === 0) return null;

  // En grilla entran unas cuantas por fila, así que mostrar solo ocho dejaba
  // medio recuadro vacío y el "Ver las N" apretado arriba.
  const visible = showAll ? target.descendants : target.descendants.slice(0, 15);

  return (
    <div className="oe-delete-options">
      <label className="oe-delete-option">
        <input
          type="radio"
          name="oe-delete-mode"
          checked={target.mode === "only"}
          onChange={() => onModeChange("only")}
        />
        <span>
          <strong>{uiText("Solo esta clase", "Only this class")}</strong>
          <span className="oe-delete-hint">
            {total === 1
              ? uiText("Su descendiente queda en la ontología.", "Its descendant remains in the ontology.")
              : uiText(`Sus ${total} descendientes quedan en la ontología.`, `Its ${total} descendants remain in the ontology.`)}
          </span>
        </span>
      </label>

      <label className="oe-delete-option">
        <input
          type="radio"
          name="oe-delete-mode"
          checked={target.mode === "cascade"}
          onChange={() => onModeChange("cascade")}
        />
        <span>
          <strong>
            {total === 1 ? uiText("Esta clase y su descendiente", "This class and its descendant") : uiText(`Esta clase y sus ${total} descendientes`, `This class and its ${total} descendants`)}
          </strong>
          <span className="oe-delete-hint">{uiText(`Se eliminan ${total + 1} clases en total.`, `${total + 1} classes will be deleted in total.`)}</span>
        </span>
      </label>

      {target.mode === "cascade" && (
        <div className="oe-delete-list">
          <span className="oe-delete-hint">{uiText("También se eliminan:", "Also deleted:")}</span>
          <ul>
            {visible.map((iri) => (
              <li key={iri} title={iri}>
                {nameOf(iri)}
              </li>
            ))}
          </ul>
          {total > visible.length && (
            <button className="oe-link" type="button" onClick={() => setShowAll(true)}>
              {uiText(`Ver las ${total}`, `View all ${total}`)}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Una sección de un panel de detalle: listar, agregar y quitar entidades.
 *
 * Sirve para las seis de una propiedad que tiene Protégé —dominios, rangos,
 * superpropiedades, equivalentes, inversa y disjuntas— y para las dos de un
 * individuo —mismo que y distinto de—, porque todas son lo mismo: una lista
 * de entidades con nombre. En OWL cada una puede tener varias y valen todas
 * a la vez; el dominio efectivo, por ejemplo, es la intersección.
 *
 * Una fila que no se puede quitar desde acá —una expresión anónima, o un
 * miembro de una disjunción escrita entre tres— se muestra igual, sin el
 * menú: esconderla sería mentir sobre lo que la ontología dice. Para esas
 * está la pestaña de axiomas, que es donde se escriben.
 *
 * Args (props):
 *   title: cómo se llama la sección.
 *   bounds: lo que hay declarado.
 *   options: entre qué se puede elegir para agregar.
 *   nameOf: cómo se nombra cada valor en pantalla.
 *   addLabel: qué dice el botón de agregar.
 *   emptyLabel: qué decir cuando no hay opciones entre las que elegir.
 *   canEdit, busy: permiso y operación en curso.
 *   onAdd, onRemove: qué hacer con el valor elegido.
 *
 * Returns:
 *   La sección.
 */
function RelationSection({
  title,
  hint,
  bounds,
  options,
  nameOf,
  addLabel,
  emptyLabel,
  canEdit,
  busy,
  onAdd,
  onRemove,
}: {
  title: string;
  /** Una línea que dice qué significa la sección, cuando no es obvio. */
  hint?: string;
  bounds: editorApi.PropertyBound[];
  options: { value: string; label: string }[];
  nameOf: (value: string) => string;
  addLabel: string;
  emptyLabel: string;
  canEdit: boolean;
  busy: boolean;
  onAdd: (value: string) => void;
  onRemove: (value: string) => void;
}) {
  const [adding, setAdding] = useState(false);

  // Una sección vacía que además no se puede editar no aporta nada.
  if (bounds.length === 0 && !canEdit) return null;

  return (
    <div className="oe-section">
      <SectionHead
        title={title}
        count={bounds.length}
        action={
          canEdit && !adding
            ? { label: addLabel, onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />
      {hint && <p className="oe-form-hint">{hint}</p>}

      {adding && (
        <InlinePickForm
          title={addLabel}
          label={title}
          busy={busy}
          options={options}
          onSubmit={(value) => {
            setAdding(false);
            onAdd(value);
          }}
          onCancel={() => setAdding(false)}
          emptyLabel={emptyLabel}
          submitLabel={uiText("Agregar", "Add")}
        />
      )}

      {bounds.length === 0 ? (
        <p className="oe-placeholder-note">{uiText("(sin especificar)", "(not specified)")}</p>
      ) : (
        <div className="oe-bound-list">
          {/* Las entidades por el nombre que se ve; las expresiones, al final. */}
          {[...bounds]
            .sort((a, b) =>
              a.named !== b.named
                ? Number(b.named) - Number(a.named)
                : (a.named ? nameOf(a.value) : a.value).localeCompare(b.named ? nameOf(b.value) : b.value),
            )
            .map((bound) => (
            <div className="oe-bound-row" key={bound.value}>
              <span className="oe-bound-value" title={bound.value}>
                {bound.named ? nameOf(bound.value) : bound.value}
              </span>
              {bound.imported && <ImportedTag />}
              {canEdit && bound.removable && (
                <RowMenu
                  label={`${uiText("Opciones de", "Options for")} ${nameOf(bound.value)}`}
                  disabled={busy}
                  items={[
                    { label: uiText("Eliminar", "Delete"), danger: true, onSelect: () => onRemove(bound.value) },
                  ]}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Una sección de aserciones de un individuo: relaciones o valores, afirmados o
 * negados.
 *
 * Las cuatro son la misma forma —una propiedad y a qué apunta— y antes eran
 * dos bloques copiados en el panel. Con las negativas iban a ser cuatro.
 *
 * El diálogo de alta se cierra recién cuando la operación salió bien, y si
 * falla muestra el error adentro: el aviso de la pantalla queda detrás del
 * fondo del diálogo, así que un alta rechazada se veía como que el botón no
 * hacía nada.
 *
 * Args (props):
 *   title, hint: cómo se llama y qué significa.
 *   rows: las aserciones.
 *   propertyOf, valueOf: qué mostrar de cada una.
 *   emptyNote: qué decir si no hay ninguna.
 *   addLabel: el botón de agregar.
 *   canEdit, busy: permiso y operación en curso.
 *   onRemove: quitar una.
 *   renderForm: el formulario de alta, con cómo enviarlo, cerrarlo y el error.
 *
 * Returns:
 *   La sección.
 */
function AssertionSection<T extends { imported?: string }>({
  title,
  hint,
  rows,
  propertyOf,
  valueOf,
  emptyNote,
  addLabel,
  canEdit,
  busy,
  onRemove,
  onAdd,
  renderForm,
}: {
  title: string;
  hint?: string;
  rows: T[];
  propertyOf: (row: T) => string;
  valueOf: (row: T) => ReactNode;
  emptyNote: string;
  addLabel: string;
  canEdit: boolean;
  busy: boolean;
  onRemove: (row: T) => void;
  /** Devuelve qué falló, o null si salió bien. `type` lo mandan los valores
   *  de datos. */
  onAdd: (property: string, target: string, type?: editorApi.DataValueType) => Promise<string | null>;
  renderForm: (form: {
    onSubmit: (property: string, target: string, type?: editorApi.DataValueType) => void;
    onCancel: () => void;
    error: string | null;
  }) => ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Una sección vacía que además no se puede editar no aporta nada.
  if (rows.length === 0 && !canEdit) return null;

  const close = () => {
    setAdding(false);
    setError(null);
  };

  return (
    <div className="oe-section">
      <SectionHead
        title={title}
        count={rows.length}
        action={
          canEdit && !adding
            ? { label: addLabel, onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />
      {hint && <p className="oe-form-hint">{hint}</p>}

      {adding &&
        renderForm({
          onSubmit: async (property, target, type) => {
            const failure = await onAdd(property, target, type);
            if (failure) setError(failure);
            else close();
          },
          onCancel: close,
          error,
        })}

      {rows.length === 0 ? (
        <p className="oe-placeholder-note">{emptyNote}</p>
      ) : (
        <div className="oe-annotations">
          {rows.map((row, index) => (
            <div className="oe-annotation-row" key={`${propertyOf(row)}-${index}`}>
              <span className="oe-annotation-key">{propertyOf(row)}</span>
              <span className="oe-annotation-static-value">
                {valueOf(row)}
                {row.imported === "true" && <ImportedTag />}
              </span>
              <span className="oe-annotation-actions">
                {canEdit && row.imported !== "true" && (
                  <RowMenu
                    label={`${uiText("Opciones de", "Options for")} ${propertyOf(row)}`}
                    disabled={busy}
                    items={[{ label: uiText("Eliminar", "Delete"), danger: true, onSelect: () => onRemove(row) }]}
                  />
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Una anotación mostrada en la tabla. Sirve para las de una entidad y para
 *  las de la ontología, que tienen los mismos cuatro campos. */
type AnnotationRow = {
  property: string;
  value: string;
  lang?: string;
  datatype?: string;
  /** Si la anotación es un axioma que se puede anotar, su clave. */
  axiomKey?: string;
  /** Si viene de un import, como texto: se ve pero no se edita. */
  imported?: string;
  /** Cuántas lleva encima. */
  annotationCount?: string;
};

/**
 * Las anotaciones en una tabla de tres columnas, con su menú por fila.
 *
 * Una sola para las de una entidad y las del documento. Antes eran dos listas
 * distintas y ninguna decía qué era cada cosa: la propiedad, el valor y el
 * idioma iban uno detrás del otro en el mismo renglón, y con una definición
 * larga no se sabía dónde terminaba el valor y empezaba el idioma.
 *
 * Editar y quitar van en un menú y no en dos íconos sueltos: en una fila de
 * texto corrido esos íconos quedan pegados al valor y se aprietan por error.
 *
 * Args (props):
 *   rows: las anotaciones, en el orden en que se muestran.
 *   properties: con qué se puede anotar, para el desplegable de la edición.
 *   nameOf: cómo se nombra una propiedad en pantalla.
 *   canEdit, busy: permiso y operación en curso.
 *   onEdit, onRemove: qué hacer con la fila elegida.
 *   emptyNote: qué decir cuando no hay ninguna.
 *
 * Returns:
 *   La tabla, o el aviso de que está vacía.
 */
function AnnotationTable({
  rows,
  properties,
  nameOf,
  canEdit,
  busy,
  onEdit,
  onRemove,
  onAnnotate,
  emptyNote,
}: {
  rows: AnnotationRow[];
  properties: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onEdit: (row: AnnotationRow, property: string, value: string, lang: string) => void;
  onRemove: (row: AnnotationRow) => void;
  /** Abrir las anotaciones de la anotación. Sin esto no se ofrece: las de la
   *  ontología no son axiomas. */
  onAnnotate?: (row: AnnotationRow) => void;
  emptyNote: string;
}) {
  const entityName = useContext(EntityNameContext);
  const [editing, setEditing] = useState<number | null>(null);

  if (rows.length === 0) {
    return <p className="oe-placeholder-note">{emptyNote}</p>;
  }

  return (
    <div className="oe-annotation-table">
      <div className="oe-annotation-head" aria-hidden="true">
        <span>{uiText("Propiedad", "Property")}</span>
        <span>{uiText("Valor", "Value")}</span>
        <span>{uiText("Idioma", "Language")}</span>
        <span />
      </div>

      {rows.map((row, index) => {
        // Por índice y no por contenido: una ontología puede declarar dos veces
        // la misma propiedad con valores distintos, y hasta el mismo valor en
        // dos idiomas.
        const key = `${row.property}-${index}`;

        if (editing === index) {
          return (
            <AnnotationDialog
              key={key}
              title={uiText("Modificar anotación", "Edit annotation")}
              submitLabel={uiText("Guardar cambios", "Save changes")}
              annotation={row}
              properties={properties}
              busy={busy}
              onSubmit={(property, value, lang) => {
                setEditing(null);
                onEdit(row, property, value, lang);
              }}
              onCancel={() => setEditing(null)}
            />
          );
        }

        // Solo los literales: un valor que es una IRI o un nodo anónimo se
        // muestra tal cual.
        const legible = row.datatype ? withEntityNames(row.value, entityName) : row.value;

        return (
          <div className="oe-annotation-row" key={key}>
            <span className="oe-annotation-key" title={row.property}>
              {nameOf(row.property)}
            </span>
            <span
              className="oe-annotation-static-value"
              title={legible !== row.value ? row.value : undefined}
            >
              {legible}
              {/* Lo que la anotación lleva encima —los xrefs de una definición—
                  se anuncia acá, y se ve con un clic. Lo ve cualquiera: mirarlo
                  no cambia nada. */}
              {onAnnotate && row.axiomKey && Number(row.annotationCount ?? "0") > 0 && (
                <AxiomAnnotationBadge
                  count={Number(row.annotationCount)}
                  onClick={() => onAnnotate(row)}
                />
              )}
              {row.imported === "true" && <ImportedTag />}
            </span>
            <span className="oe-annotation-lang-cell">
              {row.lang ? <span className="oe-annotation-lang">{row.lang}</span> : "—"}
            </span>
            <span className="oe-annotation-actions">
              {canEdit && row.imported !== "true" && (
                <RowMenu
                  label={`${uiText("Opciones de la anotación", "Annotation options")} ${nameOf(row.property)}`}
                  disabled={busy}
                  items={[
                    { label: uiText("Modificar", "Edit"), onSelect: () => setEditing(index) },
                    ...(onAnnotate && row.axiomKey
                      ? [{ label: uiText("Anotaciones de esta anotación", "Annotations on this annotation"), onSelect: () => onAnnotate(row) }]
                      : []),
                    { label: uiText("Eliminar", "Delete"), danger: true, onSelect: () => onRemove(row) },
                  ]}
                />
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * El encabezado de una sección: el título, cuántas cosas tiene y qué se puede
 * hacer con ella.
 *
 * Args (props):
 *   title: cómo se llama la sección.
 *   count: cuántas filas tiene; se omite cuando no viene.
 *   action: el botón de la derecha, o null si no hay.
 *
 * Returns:
 *   La fila del encabezado.
 */
function SectionHead({
  title,
  count,
  action,
}: {
  title: string;
  count?: number;
  action?: {
    label: string;
    onSelect: () => void;
    disabled?: boolean;
    /** El ícono del botón. Por defecto el de agregar, que es lo que hace casi
     *  toda sección; modificar la cabecera no agrega nada. */
    icon?: "add" | "edit";
  } | null;
}) {
  return (
    <div className="oe-section-head">
      <h4 className="oe-section-title">
        {title}
        {count !== undefined && <span className="oe-count-pill">{count}</span>}
      </h4>
      {action && (
        <button
          className="oe-link"
          type="button"
          onClick={action.onSelect}
          disabled={action.disabled}
        >
          {action.icon === "edit" ? (
            <Pencil aria-hidden="true" />
          ) : (
            <Plus aria-hidden="true" />
          )}
          {action.label}
        </button>
      )}
    </div>
  );
}

/**
 * Las anotaciones de una entidad: listarlas, editarlas, quitarlas y agregar.
 *
 * Uno solo para clase, propiedad e individuo. Los tres tenían el mismo bloque
 * copiado, y editar no estaba en ninguno: desde el panel de una entidad solo
 * se podía borrar y volver a escribir. Editar existía únicamente en la pestaña
 * de anotaciones, donde hay que encontrar la fila entre miles.
 *
 * Args (props):
 *   subject: la entidad anotada.
 *   annotations: sus anotaciones.
 *   properties: con qué se puede anotar.
 *   nameOf: cómo se nombra cada propiedad.
 *   canEdit, busy: permiso y operación en curso.
 *   onAdd, onEdit, onRemove: qué hacer en cada caso.
 *
 * Returns:
 *   La sección con su tabla y sus formularios.
 */
function EntityAnnotations({
  subject,
  annotations,
  properties,
  nameOf,
  canEdit,
  busy,
  onAdd,
  onEdit,
  onRemove,
  onAnnotateAxiom,
}: {
  subject: string;
  annotations: AnnotationAssertion[];
  properties: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onAdd: (subject: string, property: string, value: string, lang: string) => void;
  onEdit: (
    original: AnnotationAssertion & { subject: string },
    property: string,
    value: string,
    lang: string,
  ) => void;
  onRemove: (annotation: AnnotationAssertion & { subject: string }) => void;
  /** Abrir las anotaciones de una anotación. */
  onAnnotateAxiom?: (target: AxiomTarget) => void;
}) {
  const [adding, setAdding] = useState(false);

  // La fila de la tabla no sabe de qué entidad es; el sujeto se le vuelve a
  // pegar acá, que es lo que esperan `onEdit` y `onRemove`.
  const withSubject = (row: AnnotationRow) => ({ ...(row as AnnotationAssertion), subject });

  return (
    <div className="oe-section">
      <SectionHead
        title={uiText("Anotaciones", "Annotations")}
        count={annotations.length}
        action={
          canEdit && !adding
            ? { label: uiText("Agregar anotación", "Add annotation"), onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />

      {adding && (
        <AnnotationDialog
          title={uiText("Agregar anotación", "Add annotation")}
          submitLabel={uiText("Agregar", "Add")}
          properties={properties}
          busy={busy}
          onSubmit={(property, value, lang) => {
            setAdding(false);
            onAdd(subject, property, value, lang);
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <AnnotationTable
        rows={annotations}
        properties={properties}
        nameOf={nameOf}
        canEdit={canEdit}
        busy={busy}
        onEdit={(row, property, value, lang) => onEdit(withSubject(row), property, value, lang)}
        onRemove={(row) => onRemove(withSubject(row))}
        onAnnotate={
          onAnnotateAxiom
            ? (row) =>
                onAnnotateAxiom({
                  subject,
                  key: row.axiomKey ?? "",
                  text: `${nameOf(row.property)}: ${row.value}`,
                })
            : undefined
        }
        emptyNote={uiText("Sin anotaciones registradas.", "No annotations recorded.")}
      />
    </div>
  );
}

/**
 * Edición de la IRI de la ontología y de su IRI de versión.
 *
 * Es lo que en Protégé se edita en la pestaña de la ontología activa. No toca
 * ninguna entidad: las clases y las propiedades conservan sus IRIs, porque el
 * espacio de nombres de una entidad no tiene por qué ser el de su documento.
 *
 * Las dos van en el mismo formulario y en una sola operación porque en OWL son
 * un solo dato: la versión dice cuál de las varias de *esa* ontología es, así
 * que sin IRI no puede haber versión.
 *
 * Args (props):
 *   iri: la IRI que tiene ahora, o vacío si es anónima.
 *   versionIri: la de versión, o vacío.
 *   busy: hay una operación en curso.
 *   onSubmit: qué hacer con el par nuevo.
 *   onCancel: cerrar sin cambiar nada.
 *
 * Returns:
 *   El formulario.
 */
function OntologyIdForm({
  iri,
  versionIri,
  busy,
  onSubmit,
  onCancel,
}: {
  iri: string;
  versionIri: string;
  busy: boolean;
  onSubmit: (iri: string, versionIri: string) => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const [value, setValue] = useState(iri);
  const [version, setVersion] = useState(versionIri);

  const trimmed = value.trim();
  const trimmedVersion = version.trim();
  // Una ontología anónima no puede declarar versión. El gateway lo rechaza
  // igual, pero avisarlo acá evita mandar algo que ya se sabe que no va.
  const versionWithoutIri = !trimmed && !!trimmedVersion;
  const invalidIri = [trimmed, trimmedVersion].some((text) => text && !ABSOLUTE_IRI.test(text));
  const unchanged = trimmed === iri && trimmedVersion === versionIri;

  return (
    <form
      className="oe-inline-form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || unchanged || versionWithoutIri || invalidIri) return;
        onSubmit(trimmed, trimmedVersion);
      }}
    >
      <label className="oe-form-field">
        <span>{t("IRI de la ontología", "Ontology IRI")}</span>
        <input
          className="oe-textarea"
          type="text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t("http://ejemplo.org/mi-ontologia (vacío: anónima)", "http://example.org/my-ontology (empty: anonymous)")}
          spellCheck={false}
          autoFocus
        />
      </label>

      <label className="oe-form-field">
        <span>{t("IRI de versión", "Version IRI")}</span>
        <input
          className="oe-textarea"
          type="text"
          value={version}
          onChange={(event) => setVersion(event.target.value)}
          placeholder={t("http://ejemplo.org/mi-ontologia/1.0 (vacío: sin versión)", "http://example.org/my-ontology/1.0 (empty: no version)")}
          spellCheck={false}
        />
      </label>

      {versionWithoutIri && (
        <p className="oe-error-text">
          {t("Una ontología sin IRI no puede declarar una versión.", "An ontology without an IRI cannot declare a version.")}
        </p>
      )}

      {invalidIri && (
        <p className="oe-error-text">
          {t("La IRI tiene que ser absoluta, por ejemplo http://ejemplo.org/mi-ontologia.", "The IRI must be absolute, for example http://example.org/my-ontology.")}
        </p>
      )}

      <p className="oe-form-hint">
        {t(
          "Cambiar esto no renombra ninguna clase ni propiedad: cada entidad conserva su propia IRI.",
          "Changing this does not rename any class or property: each entity keeps its own IRI.",
        )}
      </p>

      <FormActions
        submitLabel={t("Guardar cambios", "Save changes")}
        submitDisabled={busy || unchanged || versionWithoutIri || invalidIri}
        cancelDisabled={busy}
        onCancel={onCancel}
      />
    </form>
  );
}

/** Qué entidades se cuentan en la ficha, cómo se llaman y con qué ícono.
 *
 * La lista es fija y ordenada: el gateway puede agregar conteos sin que esto
 * cambie, y los que no reconoce no se dibujan. Una ficha que crece sola con lo
 * que devuelva el backend deja de ser una ficha.
 */
const OVERVIEW_ENTITIES: { key: string; label: string; kind: EntityGlyphKind }[] = [
  { key: "classes", label: "Clases", kind: "class" },
  { key: "object_properties", label: "Propiedades de objeto", kind: "object" },
  { key: "data_properties", label: "Propiedades de datos", kind: "data" },
  { key: "annotation_properties", label: "Propiedades de anotación", kind: "annotation" },
  { key: "individuals", label: "Individuos", kind: "individual" },
  { key: "datatypes", label: "Tipos de datos", kind: "datatype" },
];

/** Los totales de arriba: lo primero que se lee del tamaño de una ontología. */
const OVERVIEW_AXIOM_TOTALS: { key: string; label: string }[] = [
  { key: "axioms", label: "axiomas en total" },
  { key: "logical_axioms", label: "axiomas lógicos" },
  { key: "declarations", label: "declaraciones" },
  { key: "annotation_assertions", label: "anotaciones" },
];

/**
 * Los tipos de axioma agrupados por lo que describen, como en las métricas de
 * la ontología de Protégé. Cada tipo va por su nombre en la OWL API; la
 * etiqueta dice qué afirma.
 *
 * `general` no es un tipo sino un subconjunto: los axiomas de clase cuyo lado
 * izquierdo no es una clase con nombre, que no aparecen en ningún panel.
 */
const OVERVIEW_AXIOM_GROUPS: {
  title: string;
  types: { type: string; label: string; general?: boolean }[];
}[] = [
  {
    title: "Clases",
    types: [
      { type: "SubClassOf", label: "Subclase de" },
      { type: "EquivalentClasses", label: "Equivalentes" },
      { type: "DisjointClasses", label: "Disjuntas" },
      { type: "DisjointUnion", label: "Unión disjunta" },
      { type: "HasKey", label: "Claves" },
      { type: "general_class_axioms", label: "De clase general", general: true },
    ],
  },
  {
    title: "Propiedades de objeto",
    types: [
      { type: "SubObjectPropertyOf", label: "Subpropiedad de" },
      { type: "EquivalentObjectProperties", label: "Equivalentes" },
      { type: "InverseObjectProperties", label: "Inversas" },
      { type: "DisjointObjectProperties", label: "Disjuntas" },
      { type: "ObjectPropertyDomain", label: "Dominio" },
      { type: "ObjectPropertyRange", label: "Rango" },
      { type: "SubPropertyChainOf", label: "Cadenas" },
      { type: "FunctionalObjectProperty", label: "Funcional" },
      { type: "InverseFunctionalObjectProperty", label: "Inversa funcional" },
      { type: "TransitiveObjectProperty", label: "Transitiva" },
      { type: "SymmetricObjectProperty", label: "Simétrica" },
      { type: "AsymmetricObjectProperty", label: "Asimétrica" },
      { type: "ReflexiveObjectProperty", label: "Reflexiva" },
      { type: "IrreflexiveObjectProperty", label: "Irreflexiva" },
    ],
  },
  {
    title: "Propiedades de datos",
    types: [
      { type: "SubDataPropertyOf", label: "Subpropiedad de" },
      { type: "EquivalentDataProperties", label: "Equivalentes" },
      { type: "DisjointDataProperties", label: "Disjuntas" },
      { type: "DataPropertyDomain", label: "Dominio" },
      { type: "DataPropertyRange", label: "Rango" },
      { type: "FunctionalDataProperty", label: "Funcional" },
      { type: "DatatypeDefinition", label: "Definición de tipo" },
    ],
  },
  {
    title: "Individuos",
    types: [
      { type: "ClassAssertion", label: "Pertenencia a clase" },
      { type: "ObjectPropertyAssertion", label: "Relaciones" },
      { type: "DataPropertyAssertion", label: "Valores" },
      { type: "NegativeObjectPropertyAssertion", label: "Relaciones negadas" },
      { type: "NegativeDataPropertyAssertion", label: "Valores negados" },
      { type: "SameIndividual", label: "Mismo individuo" },
      { type: "DifferentIndividuals", label: "Individuos distintos" },
    ],
  },
  {
    title: "Anotaciones",
    types: [
      { type: "AnnotationAssertion", label: "Anotaciones" },
      { type: "SubAnnotationPropertyOf", label: "Subpropiedad de" },
      { type: "AnnotationPropertyDomain", label: "Dominio" },
      { type: "AnnotationPropertyRangeOf", label: "Rango" },
    ],
  },
];

const OVERVIEW_LABELS_EN: Record<string, string> = {
  "Clases": "Classes",
  "Propiedades de objeto": "Object properties",
  "Propiedades de datos": "Data properties",
  "Propiedades de anotación": "Annotation properties",
  "Individuos": "Individuals",
  "Tipos de datos": "Datatypes",
  "axiomas en total": "total axioms",
  "axiomas lógicos": "logical axioms",
  "declaraciones": "declarations",
  "anotaciones": "annotations",
  "Subclase de": "Subclass of",
  "Equivalentes": "Equivalent",
  "Disjuntas": "Disjoint",
  "Unión disjunta": "Disjoint union",
  "Claves": "Keys",
  "De clase general": "General class",
  "Subpropiedad de": "Subproperty of",
  "Inversas": "Inverse",
  "Dominio": "Domain",
  "Rango": "Range",
  "Cadenas": "Chains",
  "Funcional": "Functional",
  "Inversa funcional": "Inverse functional",
  "Transitiva": "Transitive",
  "Simétrica": "Symmetric",
  "Asimétrica": "Asymmetric",
  "Reflexiva": "Reflexive",
  "Irreflexiva": "Irreflexive",
  "Definición de tipo": "Datatype definition",
  "Pertenencia a clase": "Class assertion",
  "Relaciones": "Relations",
  "Valores": "Values",
  "Relaciones negadas": "Negative relations",
  "Valores negados": "Negative values",
  "Mismo individuo": "Same individual",
  "Individuos distintos": "Different individuals",
  "Anotaciones": "Annotations",
};

/** Los números con separador de miles, que es como se leen 38.000 clases. */
function withThousands(value: number, locale: "es" | "en" = "es") {
  return value.toLocaleString(locale === "en" ? "en-US" : "es-UY");
}

/**
 * El desglose del total que lista la pestaña de una ficha.
 *
 * El número grande ya es el total visible. Debajo se separa lo propio de lo
 * que traen imports y estándares, y se aclara lo que queda fuera del árbol.
 *
 * Args:
 *   extras: lo que mandó el gateway para ese tipo de entidad.
 *
 * Returns:
 *   Las partes a mostrar; vacía si la pestaña lista lo mismo que dice el número.
 */
function overviewTileNotes(
  own: number,
  extras: editorApi.OntologyEntityExtras | undefined,
  language: "es" | "en",
) {
  const notes: string[] = [];
  if (extras?.imported || extras?.standard || extras?.deprecated) {
    notes.push(
      `${withThousands(own, language)} ${language === "en" ? "own" : own === 1 ? "propia" : "propias"}`,
    );
  }
  if (extras?.imported) notes.push(`${withThousands(extras.imported, language)} ${language === "en" ? "from imports" : "de imports"}`);
  if (extras?.standard) notes.push(`${withThousands(extras.standard, language)} ${language === "en" ? "from the standard" : "del estándar"}`);
  if (extras?.deprecated) {
    notes.push(
      language === "en"
        ? `${withThousands(extras.deprecated, language)} deprecated, outside the tree`
        : `${withThousands(extras.deprecated, language)} ${extras.deprecated === 1 ? "obsoleta" : "obsoletas"}, fuera del árbol`,
    );
  }
  return notes;
}

/**
 * La ficha de la ontología abierta: qué documento es y qué tiene adentro.
 *
 * Es la pestaña que abre primero. Antes de tocar una clase conviene saber
 * sobre qué se está trabajando, y eso no estaba en ninguna parte: la IRI
 * completa —lo único que distingue una versión de otra— solo se veía como
 * prefijo de las entidades, y las anotaciones del documento estaban dentro de
 * la pestaña de anotaciones, mezcladas con las de cada entidad.
 *
 * Los conteos vienen de `fetchOntologyOverview`, que cuenta sobre las firmas y
 * sobre los índices por tipo de axioma. Cada número de entidades es el total
 * que lista la pestaña, y debajo se desglosan las propias, importadas, estándar
 * y las que quedan afuera (ver `overviewTileNotes`). No son las métricas de calidad: esas
 * recorren cada clase leyendo etiquetas, dominios y rangos, y se piden cuando
 * alguien las quiere.
 *
 * Args (props):
 *   projectId: el proyecto abierto.
 *   refreshTick: cambia después de cada edición, y vuelve a pedir la ficha.
 *   properties: con qué se puede anotar la ontología.
 *   nameOf: cómo nombrar una propiedad de anotación en pantalla.
 *   canEdit, busy: si se puede escribir y si hay algo en curso.
 *   onRun: cómo ejecutar una edición, con las secciones que deja viejas. Por
 *     defecto ninguna: casi nada de esta ficha sale de la estructura.
 *
 * Returns:
 *   El panel.
 */
function OntologyOverviewPanel({
  projectId,
  refreshTick,
  properties,
  nameOf,
  canEdit,
  busy,
  onRun,
  onEditImport,
  onEditPrefix,
  onChangeNamespace,
}: {
  projectId: number;
  refreshTick: number;
  /** Muda un espacio de nombres entero; recarga todo, porque cambian las IRIs. */
  onChangeNamespace: (
    oldNamespace: string,
    newNamespace: string,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
  /** Agrega, cambia o quita un prefijo; el error va al diálogo abierto. */
  onEditPrefix: (
    change: Parameters<typeof editorApi.editPrefix>[1],
    onError?: (message: string) => void,
  ) => Promise<boolean>;
  /** Agrega o quita un import. Recarga todo, porque cambia lo que se ve; el
   *  error va a quien lo pide, que tiene el diálogo abierto. */
  onEditImport: (
    action: "add" | "remove",
    iri: string,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
  properties: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onRun: (action: () => Promise<unknown>, affected?: CachedSection[]) => void;
}) {
  const { language, t } = useLanguage();
  const overviewLabel = (label: string) => t(label, OVERVIEW_LABELS_EN[label] ?? label);
  const [overview, setOverview] = useState<editorApi.OntologyOverview | null>(null);
  const [failure, setFailure] = useState(false);
  const [editingId, setEditingId] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // El aviso de error se limpia al llegar la ficha nueva y no antes de
    // pedirla: escribir estado en el cuerpo del efecto encadena un render de
    // más por cada edición, y esto se vuelve a pedir en cada una.
    editorApi
      .fetchOntologyOverview(projectId)
      .then((found) => {
        if (cancelled) return;
        setOverview(found);
        setFailure(false);
      })
      .catch(() => {
        if (!cancelled) setFailure(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshTick]);

  if (failure) {
    return <p className="oe-placeholder-note">{t("No se pudo leer la ficha de la ontología.", "The ontology summary could not be loaded.")}</p>;
  }

  if (!overview) {
    return (
      <p className="oe-section-loading" role="status">
        <OntologySpinner size="small" />
        {t("Cargando…", "Loading…")}
      </p>
    );
  }

  if (!overview.has_ontology) {
    return <p className="oe-placeholder-note">{t("No hay ninguna ontología abierta.", "There is no open ontology.")}</p>;
  }

  const entities = OVERVIEW_ENTITIES.filter((row) => row.key in overview.entity_counts);
  const totals = OVERVIEW_AXIOM_TOTALS.filter((row) => row.key in overview.axiom_counts);
  // Cada grupo con sus tipos presentes; los que están en cero no se listan,
  // pero el grupo se muestra igual para que se vea que no hay.
  const groups = OVERVIEW_AXIOM_GROUPS.map((group) => {
    const rows = group.types.map((datatype) => ({
      ...datatype,
      count: (datatype.general ? overview.axiom_counts[datatype.type] : overview.axioms_by_type[datatype.type]) ?? 0,
    }));
    return {
      title: overviewLabel(group.title),
      // Los de clase general ya están contados en su tipo: no suman al total.
      total: rows.filter((row) => !row.general).reduce((sum, row) => sum + row.count, 0),
      rows: rows.filter((row) => row.count > 0),
    };
  });
  const hasBreakdown = Object.keys(overview.axioms_by_type).length > 0;
  const prefixes = Object.entries(overview.prefixes);

  return (
    <div className="oe-overview">
      {overview.stale_gateway && (
        <ErrorBanner>
          {t("La ficha llegó incompleta: el gateway que está respondiendo tiene las clases de antes de recompilar. Reinicialo para ver los prefijos y los conteos.", "The summary is incomplete because the responding gateway is still using classes from before the rebuild. Restart it to view prefixes and counts.")}
        </ErrorBanner>
      )}

      <section className="oe-overview-card">
        <SectionHead
          title={t("Identificación", "Identification")}
          action={
            canEdit && !editingId
              ? {
                  label: t("Modificar", "Edit"),
                  icon: "edit",
                  onSelect: () => setEditingId(true),
                  disabled: busy,
                }
              : null
          }
        />
        {editingId ? (
          <OntologyIdForm
            iri={overview.iri}
            versionIri={overview.version_iri}
            busy={busy}
            onSubmit={(iri, version) => {
              setEditingId(false);
              // El núcleo trae la IRI: con el viejo, el encabezado seguiría
              // mostrando la anterior y las entidades nuevas se armarían sobre ella.
              onRun(() => editorApi.setOntologyId(projectId, iri, version), ["core"]);
            }}
            onCancel={() => setEditingId(false)}
          />
        ) : (
        <dl className="oe-fact-list">
          <div className="oe-fact">
            <dt>{t("IRI de la ontología", "Ontology IRI")}</dt>
            <dd>
              {overview.iri ? (
                <>
                  <span className="oe-fact-value">{overview.iri}</span>
                  <CopyIriButton iri={overview.iri} label={t("Copiar la IRI de la ontología", "Copy ontology IRI")} />
                </>
              ) : (
                // Una ontologia sin IRI es legal y no es lo mismo que un error:
                // el archivo no declara con que nombre se la referencia.
                <span className="oe-fact-empty">{t("Anónima: no declara IRI.", "Anonymous: no IRI is declared.")}</span>
              )}
            </dd>
          </div>
          <div className="oe-fact">
            <dt>{t("IRI de versión", "Version IRI")}</dt>
            <dd>
              {overview.version_iri ? (
                <>
                  <span className="oe-fact-value">{overview.version_iri}</span>
                  <CopyIriButton iri={overview.version_iri} label={t("Copiar la IRI de versión", "Copy version IRI")} />
                </>
              ) : (
                <span className="oe-fact-empty">{t("Sin versión declarada.", "No version is declared.")}</span>
              )}
            </dd>
          </div>
        </dl>
        )}
      </section>

      <section className="oe-overview-card">
        <SectionHead title={t("Información general", "General information")} />

        {totals.length > 0 && (
          <div className="oe-overview-summary">
            {totals.map(({ key, label }) => (
              <div className="oe-overview-figure" key={key}>
                <strong>{withThousands(overview.axiom_counts[key], language)}</strong>
                <span>{overviewLabel(label)}</span>
              </div>
            ))}
          </div>
        )}

        {entities.length > 0 && (
          <>
            <h5 className="oe-overview-group">{t("Entidades", "Entities")}</h5>
            <div className="oe-overview-tiles">
              {entities.map(({ key, label, kind }) => {
                const own = overview.entity_counts[key];
                const extras = overview.entity_extras[key];
                const visibleTotal = Math.max(
                  0,
                  own + (extras?.imported ?? 0) + (extras?.standard ?? 0) - (extras?.deprecated ?? 0),
                );
                const notes = overviewTileNotes(own, extras, language);
                return (
                  <div className="oe-tile" key={key}>
                    <span className="oe-tile-label">
                      <EntityGlyph kind={kind} />
                      {overviewLabel(label)}
                    </span>
                    <strong>{withThousands(visibleTotal, language)}</strong>
                    {notes.length > 0 && (
                      <span
                        className="oe-tile-note"
                        title={t("El número grande es el total que se puede consultar en la pestaña; debajo se explica de dónde sale.", "The large number is the total available in the tab; the breakdown below explains where it comes from.")}
                      >
                        {notes.join(" · ")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {hasBreakdown && (
          <>
            <h5 className="oe-overview-group">{t("Axiomas por tipo", "Axioms by type")}</h5>
            <div className="oe-axiom-groups">
              {groups.map((group) => (
                <section className="oe-axiom-group" key={group.title}>
                  <header>
                    <h6>{group.title}</h6>
                    <span>{withThousands(group.total, language)}</span>
                  </header>
                  {group.rows.length === 0 ? (
                    <p className="oe-axiom-group-empty">{t("Ninguno.", "None.")}</p>
                  ) : (
                    <dl>
                      {group.rows.map((row) => (
                        <div className="oe-axiom-group-row" key={row.type} title={row.general ? undefined : row.type}>
                          <dt>{overviewLabel(row.label)}</dt>
                          <dd>{withThousands(row.count, language)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="oe-overview-card">
        <OntologyAnnotations
          projectId={projectId}
          refreshTick={refreshTick}
          properties={properties}
          nameOf={nameOf}
          canEdit={canEdit}
          busy={busy}
          onRun={onRun}
        />
      </section>

      {(overview.imports.length > 0 || canEdit) && (
        <ImportsCard
          imports={overview.imports}
          canEdit={canEdit}
          busy={busy}
          onEdit={onEditImport}
        />
      )}

      <PrefixesCard
        prefixes={prefixes}
        canEdit={canEdit}
        busy={busy}
        onEdit={onEditPrefix}
      />

      <NamespacesCard
        projectId={projectId}
        refreshTick={refreshTick}
        canEdit={canEdit}
        busy={busy}
        onChange={onChangeNamespace}
      />
    </div>
  );
}

/**
 * Los prefijos del documento, en la ficha.
 *
 * Se agregan, se cambian y se quitan como en Protégé. No cambian ninguna IRI:
 * solo cómo se abrevian al escribir el archivo.
 *
 * Args (props):
 *   prefixes: los declarados, como pares nombre (con los dos puntos) e IRI.
 *   canEdit, busy: permiso y operación en curso.
 *   onEdit: aplicar un cambio.
 *
 * Returns:
 *   La tarjeta.
 */
function PrefixesCard({
  prefixes,
  canEdit,
  busy,
  onEdit,
}: {
  prefixes: [string, string][];
  canEdit: boolean;
  busy: boolean;
  onEdit: (
    change: Parameters<typeof editorApi.editPrefix>[1],
    onError?: (message: string) => void,
  ) => Promise<boolean>;
}) {
  // null: cerrado. Con `original` null es uno nuevo.
  const [dialog, setDialog] = useState<{ original: string | null } | null>(null);
  const [name, setName] = useState("");
  const [iri, setIri] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Sin los dos puntos, que es como se escribe y como viaja.
  const withoutColon = (withColon: string) => withColon.replace(/:$/, "");

  const open = (original: [string, string] | null) => {
    setDialog({ original: original ? withoutColon(original[0]) : null });
    setName(original ? withoutColon(original[0]) : "");
    setIri(original ? original[1] : "");
    setError(null);
  };
  const close = () => setDialog(null);

  const original = dialog?.original ?? null;
  const originalIri =
    original === null ? "" : (prefixes.find(([n]) => withoutColon(n) === original)?.[1] ?? "");
  const unchanged =
    original !== null && name.trim() === original && iri.trim() === originalIri;

  return (
    <section className="oe-overview-card">
      <SectionHead
        title={uiText("Prefijos", "Prefixes")}
        count={prefixes.length}
        action={
          canEdit
            ? { label: uiText("Agregar prefijo", "Add prefix"), onSelect: () => open(null), disabled: busy }
            : null
        }
      />

      {dialog && (
        <FormDialog
          title={original === null ? uiText("Agregar prefijo", "Add prefix") : uiText("Modificar prefijo", "Edit prefix")}
          submitLabel={original === null ? uiText("Agregar", "Add") : uiText("Guardar cambios", "Save changes")}
          submitDisabled={!iri.trim() || unchanged}
          busy={busy}
          error={error}
          cardClassName="modal-card-role"
          onCancel={close}
          onSubmit={async () => {
            const change =
              original === null
                ? { action: "add" as const, name: name.trim(), iri: iri.trim() }
                : {
                    action: "edit" as const,
                    oldName: original,
                    name: name.trim(),
                    iri: iri.trim(),
                  };
            if (await onEdit(change, setError)) close();
          }}
        >
          <label className="oe-form-field">
            <span>{uiText("Nombre", "Name")}</span>
            <input
              type="text"
              placeholder="foaf"
              value={name}
              onChange={(event) => setName(event.target.value)}
              spellCheck={false}
              autoFocus
            />
          </label>
          <label className="oe-form-field">
            <span>{uiText("Espacio de nombres", "Namespace")}</span>
            <input
              type="text"
              placeholder="http://xmlns.com/foaf/0.1/"
              value={iri}
              onChange={(event) => setIri(event.target.value)}
              spellCheck={false}
            />
          </label>
          <p className="oe-form-hint">
            {uiText("Vacío, el nombre es el prefijo por defecto. Cambiar un prefijo no cambia ninguna IRI: solo cómo se abrevian al guardar el archivo.", "Leave the name empty for the default prefix. Changing a prefix does not change any IRI; it only changes how IRIs are abbreviated when the file is saved.")}
          </p>
        </FormDialog>
      )}

      {prefixes.length === 0 ? (
        // Un formato sin prefijos no es un error: OBO, por ejemplo, no los
        // tiene.
        <p className="oe-placeholder-note">{uiText("El documento no declara prefijos: las IRIs se escriben enteras.", "The document declares no prefixes, so IRIs are written in full.")}</p>
      ) : (
        <dl className="oe-fact-list oe-prefix-list">
          {prefixes.map(([prefix, namespace]) => (
            <div className="oe-fact" key={prefix}>
              <dt>
                <code>{prefix}</code>
              </dt>
              <dd>
                <span className="oe-fact-value">{namespace}</span>
                <CopyIriButton iri={namespace} label={`${uiText("Copiar el espacio de nombres", "Copy namespace")} ${prefix}`} />
                {canEdit && (
                  <RowMenu
                    label={`${uiText("Opciones del prefijo", "Prefix options")} ${prefix}`}
                    disabled={busy}
                    items={[
                      { label: uiText("Modificar", "Edit"), onSelect: () => open([prefix, namespace]) },
                      {
                        label: uiText("Eliminar", "Delete"),
                        danger: true,
                        onSelect: () => {
                          void onEdit({ action: "remove", oldName: withoutColon(prefix) });
                        },
                      },
                    ]}
                  />
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** Cómo se dice de dónde se cargó un import. */
const IMPORT_SOURCES: Record<editorApi.OntologyImport["source"], string> = {
  project: "Del proyecto",
  web: "De la web",
  missing: "No se pudo cargar",
};

/**
 * Los owl:imports de la ontología, en la ficha.
 *
 * Cada uno dice de dónde se cargó. Importa saberlo: lo del proyecto queda
 * versionado con él, lo de la web no —si la fuente cambia, el mismo commit se
 * ve distinto— y lo que falta no aporta nada hasta que se suba el archivo.
 *
 * Args (props):
 *   imports: los declarados, con su origen.
 *   canEdit, busy: permiso y operación en curso.
 *   onEdit: agregar o quitar uno.
 *
 * Returns:
 *   La tarjeta.
 */
function ImportsCard({
  imports,
  canEdit,
  busy,
  onEdit,
}: {
  imports: editorApi.OntologyImport[];
  canEdit: boolean;
  busy: boolean;
  onEdit: (
    action: "add" | "remove",
    iri: string,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [iri, setIri] = useState("");
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setAdding(false);
    setIri("");
    setError(null);
  };

  return (
    <section className="oe-overview-card">
      <SectionHead
        title={uiText("Importa", "Imports")}
        count={imports.length}
        action={
          canEdit
            ? { label: uiText("Agregar import", "Add import"), onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />

      {adding && (
        <FormDialog
          title={uiText("Importar una ontología", "Import an ontology")}
          submitLabel={uiText("Importar", "Import")}
          submitDisabled={!iri.trim()}
          busy={busy}
          error={error}
          cardClassName="modal-card-role"
          onCancel={close}
          onSubmit={async () => {
            // El diálogo queda abierto si falla: el error dice por qué, y la
            // IRI escrita sigue ahí para corregirla.
            if (await onEdit("add", iri.trim(), setError)) close();
          }}
        >
          <label className="oe-form-field">
            <span>{uiText("IRI de la ontología", "Ontology IRI")}</span>
            <input
              type="text"
              placeholder="http://purl.obolibrary.org/obo/bfo.owl"
              value={iri}
              onChange={(event) => setIri(event.target.value)}
              spellCheck={false}
              autoFocus
            />
          </label>
          <p className="oe-form-hint">
            {uiText("Se busca primero entre los archivos del proyecto —el que declare esa IRI— y, si no está, se baja de la IRI. Lo importado se ve en el editor pero no se edita: vive en su propio archivo.", "Project files are checked first for one that declares this IRI; otherwise it is downloaded from the IRI. Imported content is visible in the editor but cannot be edited here because it lives in its own file.")}
          </p>
        </FormDialog>
      )}

      {imports.length === 0 ? (
        <p className="oe-placeholder-note">{uiText("La ontología no importa otras.", "The ontology does not import any others.")}</p>
      ) : (
        <div className="oe-bound-list">
          {imports.map((row) => (
            <div className="oe-bound-row oe-import-row" key={row.iri}>
              <span className="oe-import-main">
                <span className="oe-bound-value" title={row.iri}>
                  {row.iri}
                </span>
                <span
                  className={`oe-import-source oe-import-source-${row.source}`}
                  title={row.document || undefined}
                >
                  {uiText(
                    IMPORT_SOURCES[row.source] ?? row.source,
                    ({ project: "From the project", web: "From the web", missing: "Could not be loaded" } as const)[row.source] ?? row.source,
                  )}
                  {row.source === "project" && row.document ? ` · ${row.document}` : ""}
                </span>
              </span>
              {canEdit && (
                <RowMenu
                  label={`${uiText("Opciones del import", "Import options")} ${row.iri}`}
                  disabled={busy}
                  items={[
                    {
                      label: uiText("Quitar", "Remove"),
                      danger: true,
                      onSelect: () => {
                        void onEdit("remove", row.iri);
                      },
                    },
                  ]}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * El final de una IRI de ejemplo, para mostrar cómo quedan las entidades.
 *
 * Args:
 *   policy: la política.
 *
 * Returns:
 *   El final: el nombre, o el identificador con la parte variable marcada.
 */
function NamingEnding({ policy }: { policy: editorApi.NamingPolicy }) {
  if (policy.mode === "name") {
    return <span className="oe-naming-part-end">...</span>;
  }
  return (
    <span className="oe-naming-part-end">
      {policy.id_prefix}
      <span className="oe-naming-digits">
        {policy.id_kind === "uuid"
          ? "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          : "N".repeat(Math.max(policy.id_digits, 1))}
      </span>
      {policy.id_suffix}
    </span>
  );
}

/**
 * Una IRI partida en sus tres partes, con cada una de su color.
 *
 * Args (props):
 *   namespace: inicio y separador juntos.
 *   ending: el final.
 *
 * Returns:
 *   La IRI.
 */
function NamingExample({ namespace, ending }: { namespace: string; ending: ReactNode }) {
  const separator = TRAILING_SEPARATOR.test(namespace) ? namespace.slice(-1) : "";
  const start = separator ? namespace.slice(0, -1) : namespace;
  return (
    <code className="oe-naming-example">
      <span className="oe-naming-part-start">{start || "…"}</span>
      <span className="oe-naming-part-sep">{separator}</span>
      {ending}
    </code>
  );
}

/**
 * Una opción de un grupo de radios, con su texto.
 *
 * Args (props):
 *   name: el grupo.
 *   checked, onChange: el estado.
 *   disabled: si el grupo no aplica.
 *   children: el texto, y lo que acompañe a la opción.
 *
 * Returns:
 *   La opción.
 */
function RadioOption({
  name,
  checked,
  onChange,
  disabled = false,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="oe-checkbox-row oe-naming-option">
      <input type="radio" name={name} checked={checked} onChange={onChange} disabled={disabled} />
      {children}
    </label>
  );
}

/** Las pestañas de las preferencias. Una por ahora; el diálogo ya las
 *  dibuja como lista para que sumar otra no cambie su forma. */
const PREFERENCE_TABS = [{ id: "entities", label: "Entidades nuevas" }] as const;

/**
 * Las preferencias del proyecto, desde el encabezado del editor.
 *
 * Como el diálogo de preferencias de Protégé, por pestañas. Son del proyecto
 * y no de quien las mira: valen para todos los que editan.
 *
 * La de entidades nuevas tiene los mismos tres grupos que "New entities": la
 * IRI de la entidad, la etiqueta y el identificador generado. Los dos últimos
 * solo aplican cuando la IRI termina con un identificador, y se apagan si no.
 *
 * Arriba muestra cómo quedaría la próxima entidad mientras se configura, que
 * es lo que evita descubrir una base mal escrita después de crear. Y ofrece
 * lo que sugiere la ontología —en go-basic, `…/obo` + `/` + `GO_` + 7
 * cifras— sin aplicarlo solo: la política es del equipo.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   ontologyIri: la IRI de la ontología.
 *   policy: la política vigente.
 *   canEdit: si se pueden cambiar.
 *   onSaved: avisar la política guardada.
 *   onCancel: cerrar sin guardar.
 *
 * Returns:
 *   El diálogo.
 */
function PreferencesDialog({
  projectId,
  ontologyIri,
  policy,
  canEdit,
  onSaved,
  onCancel,
}: {
  projectId: number;
  ontologyIri: string;
  policy: editorApi.NamingPolicy;
  /** Sin permiso se ven pero no se cambian. */
  canEdit: boolean;
  onSaved: (policy: editorApi.NamingPolicy) => void;
  onCancel: () => void;
}) {
  const { language, t } = useLanguage();
  const [tab, setTab] = useState<(typeof PREFERENCE_TABS)[number]["id"]>("entities");
  const [draft, setDraft] = useState<editorApi.NamingPolicy>(() => ({
    ...policy,
    // Sin política guardada el separador es "el de la ontología"; en el
    // diálogo se muestra cuál es, para que se pueda elegir otro.
    separator: policy.separator || separatorOf(ontologyIri),
  }));
  const [otherProperty, setOtherProperty] = useState(policy.label_property !== "");
  const [suggestion, setSuggestion] = useState<editorApi.NamingSuggestion | null>(null);
  const [nextIri, setNextIri] = useState<{ namespace?: string; iri?: string; error?: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const change = <K extends keyof editorApi.NamingPolicy>(key: K, value: editorApi.NamingPolicy[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const byId = draft.mode === "id";
  const numeric = draft.id_kind === "numeric";
  const effectivePolicy: editorApi.NamingPolicy = {
    ...draft,
    label_property: otherProperty ? draft.label_property : "",
  };

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchNamingSuggestion(projectId)
      .then((found) => {
        if (!cancelled) setSuggestion(found);
      })
      .catch(() => {
        // Sin sugerencia se configura igual, a mano.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Cómo quedaría, mientras se configura. Con un respiro, para no pedirlo en
  // cada tecla. Lo arma el gateway, con las mismas reglas con las que crea.
  const previousKey = JSON.stringify(effectivePolicy);
  useEffect(() => {
    let cancelled = false;
    const debounce = window.setTimeout(() => {
      editorApi
        .previewNextEntityIri(projectId, JSON.parse(previousKey) as editorApi.NamingPolicy)
        .then((response) => {
          if (!cancelled) setNextIri(response);
        })
        .catch((failure: unknown) => {
          if (!cancelled) {
            setNextIri({ error: language === "en" ? englishError(failure, "This configuration is not valid.") : failure instanceof Error ? failure.message : "No sirve." });
          }
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(debounce);
    };
  }, [projectId, previousKey, language]);

  const applySuggestion = () => {
    if (!suggestion) return;
    setDraft((current) => ({
      ...current,
      mode: suggestion.mode,
      iri_start: suggestion.iri_start,
      iri_base: suggestion.iri_base,
      separator: suggestion.separator || current.separator,
      id_kind: "numeric",
      id_prefix: suggestion.id_prefix,
      id_suffix: "",
      id_digits: suggestion.id_digits,
      label_lang: suggestion.label_lang,
    }));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(await editorApi.saveNamingPolicy(projectId, effectivePolicy));
    } catch (failure) {
      setError(language === "en" ? englishError(failure, "Preferences could not be saved.") : failure instanceof Error ? failure.message : "No se pudo guardar.");
      setSaving(false);
    }
  };

  const final = nextIri?.iri && nextIri.namespace ? nextIri.iri.slice(nextIri.namespace.length) : null;

  return (
    <FormDialog
      title={t("Preferencias", "Preferences")}
      subtitle={t("Las preferencias se aplican a todos en el proyecto.", "Preferences apply to everyone in the project.")}
      submitLabel={t("Guardar", "Save")}
      cancelLabel={canEdit ? undefined : t("Cancelar", "Cancel")}
      submitDisabled={!canEdit}
      busy={saving}
      error={error}
      cardClassName="modal-card-wide"
      onCancel={onCancel}
      onSubmit={save}
    >
      <div className="oe-sub-tabs" role="tablist" aria-label={t("Preferencias", "Preferences")}>
        {PREFERENCE_TABS.map((item) => (
          <button
            key={item.id}
            className={`oe-sub-tab ${tab === item.id ? "oe-sub-tab-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {t(item.label, item.id === "entities" ? "New entities" : item.label)}
          </button>
        ))}
      </div>

      {tab === "entities" && (
      <fieldset className="oe-preferences-panel" disabled={!canEdit}>

      {canEdit && suggestion?.mode === "id" && (
        <p className="oe-naming-suggestion">
          {suggestion.matching.toLocaleString(language === "es" ? "es" : "en")} {t("de", "of")} {suggestion.total.toLocaleString(language === "es" ? "es" : "en")}{" "}
          {t("clases de esta ontología se nombran como", "classes in this ontology are named like")}{" "}
          <code>
            {suggestion.iri_base}
            {suggestion.separator}
            {suggestion.id_prefix}
            {"N".repeat(suggestion.id_digits)}
          </code>
          .{" "}
          <button className="oe-link" type="button" onClick={applySuggestion}>
            {t("Usar eso", "Use this")}
          </button>
        </p>
      )}

      <div className="oe-naming-preview">
        {nextIri?.error ? (
          <span className="oe-error-text">{nextIri.error}</span>
        ) : nextIri?.namespace ? (
          <NamingExample
            namespace={nextIri.namespace}
            ending={
              final !== null ? (
                <span className="oe-naming-part-end">{final}</span>
              ) : (
                <NamingEnding policy={effectivePolicy} />
              )
            }
          />
        ) : (
          <span className="oe-fact-empty">…</span>
        )}
        {byId && !numeric && (
          <span className="oe-form-hint">{t("El UUID es de ejemplo: cada entidad lleva uno distinto.", "The UUID is an example; each entity receives a different one.")}</span>
        )}
      </div>

      <fieldset className="oe-naming-group">
        <legend>{t("IRI de la entidad", "Entity IRI")}</legend>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Empieza con", "Starts with")}</span>
          <div className="oe-naming-options oe-naming-options-stacked">
            <RadioOption
              name="inicio"
              checked={draft.iri_start === "ontology"}
              onChange={() => change("iri_start", "ontology")}
            >
              <span className="oe-naming-option-text">
                {t("La IRI de la ontología", "The ontology IRI")}
                <span className="oe-naming-option-detail">
                  {ontologyIri || t("Esta ontología no tiene IRI: se usa una generada para el proyecto.", "This ontology has no IRI: one generated for the project is used.")}
                </span>
              </span>
            </RadioOption>
            <RadioOption
              name="inicio"
              checked={draft.iri_start === "specified"}
              onChange={() => change("iri_start", "specified")}
            >
              <span>{t("Una IRI especificada:", "A specified IRI:")}</span>
            </RadioOption>
            <label className="oe-form-field oe-naming-indented">
              <input
                type="text"
                value={draft.iri_base}
                onChange={(event) => change("iri_base", event.target.value)}
                onFocus={() => change("iri_start", "specified")}
                placeholder="http://purl.obolibrary.org/obo"
                spellCheck={false}
                aria-label={t("IRI especificada", "Specified IRI")}
              />
            </label>
          </div>
        </div>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Seguido de", "Followed by")}</span>
          <div className="oe-naming-options">
            {(["#", "/", ":"] as const).map((separatorChar) => (
              <RadioOption
                key={separatorChar}
                name="separador"
                checked={draft.separator === separatorChar}
                onChange={() => change("separator", separatorChar)}
              >
                <code>{separatorChar}</code>
              </RadioOption>
            ))}
          </div>
        </div>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Termina con", "Ends with")}</span>
          <div className="oe-naming-options oe-naming-options-stacked">
            <RadioOption name="final" checked={!byId} onChange={() => change("mode", "name")}>
              <span className="oe-naming-option-text">
                {t("El nombre que se escribe al crear", "The name entered when creating it")}
                <span className="oe-naming-option-detail">{t("Como en pizza: …#Margherita", "As in pizza: …#Margherita")}</span>
              </span>
            </RadioOption>
            <RadioOption name="final" checked={byId} onChange={() => change("mode", "id")}>
              <span className="oe-naming-option-text">
                {t("Un identificador generado", "A generated identifier")}
                <span className="oe-naming-option-detail">{t("Como en OBO: …/GO_0099999", "As in OBO: …/GO_0099999")}</span>
              </span>
            </RadioOption>
          </div>
        </div>
      </fieldset>

      <fieldset className="oe-naming-group" disabled={!byId}>
        <legend>{t("Etiqueta (con identificador generado)", "Label (with generated identifier)")}</legend>
        <p className="oe-form-hint">
          {t("La IRI ya no dice qué es la entidad: lo que se escribe al crear va como etiqueta, donde puede tener espacios y corregirse sin cambiar la IRI.", "The IRI no longer describes the entity. The text entered when creating it becomes a label, which may contain spaces and can be corrected without changing the IRI.")}
        </p>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Propiedad", "Property")}</span>
          <div className="oe-naming-options oe-naming-options-stacked">
            <RadioOption
              name="etiqueta"
              checked={!otherProperty}
              onChange={() => setOtherProperty(false)}
              disabled={!byId}
            >
              <code>rdfs:label</code>
            </RadioOption>
            <RadioOption
              name="etiqueta"
              checked={otherProperty}
              onChange={() => setOtherProperty(true)}
              disabled={!byId}
            >
              <span>{t("Otra:", "Other:")}</span>
            </RadioOption>
            <label className="oe-form-field oe-naming-indented">
              <input
                type="text"
                value={draft.label_property}
                onChange={(event) => change("label_property", event.target.value)}
                onFocus={() => setOtherProperty(true)}
                placeholder="http://www.w3.org/2004/02/skos/core#prefLabel"
                spellCheck={false}
                aria-label={t("Otra propiedad para la etiqueta", "Other label property")}
              />
            </label>
          </div>
        </div>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Idioma", "Language")}</span>
          <label className="oe-form-field oe-naming-short">
            <input
              type="text"
              value={draft.label_lang}
              onChange={(event) => change("label_lang", event.target.value)}
              placeholder={t("es, en… (vacío: sin idioma)", "en, es… (empty: no language)")}
              aria-label={t("Idioma de la etiqueta", "Label language")}
            />
          </label>
        </div>
      </fieldset>

      <fieldset className="oe-naming-group" disabled={!byId}>
        <legend>{t("Identificador generado", "Generated identifier")}</legend>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label">{t("Tipo", "Type")}</span>
          <div className="oe-naming-options oe-naming-options-stacked">
            <RadioOption
              name="tipo"
              checked={numeric}
              onChange={() => change("id_kind", "numeric")}
              disabled={!byId}
            >
              <span className="oe-naming-option-text">
                {t("Numérico correlativo", "Sequential number")}
                <span className="oe-naming-option-detail">{t("El siguiente al mayor en uso: 0000123, 0000124…", "The next number after the highest one in use: 0000123, 0000124…")}</span>
              </span>
            </RadioOption>
            <RadioOption
              name="tipo"
              checked={!numeric}
              onChange={() => change("id_kind", "uuid")}
              disabled={!byId}
            >
              <span className="oe-naming-option-text">
                {t("Único global (UUID)", "Globally unique (UUID)")}
                <span className="oe-naming-option-detail">{t("Al azar, sin riesgo de repetirse entre editores", "Random, with no risk of duplication across editors")}</span>
              </span>
            </RadioOption>
          </div>
        </div>

        <div className="oe-naming-line">
          <span className="oe-naming-line-label oe-naming-line-label-top">{t("Forma", "Format")}</span>
          <div className="oe-naming-options oe-naming-options-stacked">
            <div className="oe-naming-id-parts">
              <label className="oe-form-field">
                <span>{t("Prefijo", "Prefix")}</span>
                <input
                  type="text"
                  value={draft.id_prefix}
                  onChange={(event) => change("id_prefix", event.target.value)}
                  placeholder="GO_"
                  spellCheck={false}
                />
              </label>
              {numeric && (
                <label className="oe-form-field oe-naming-digits-field">
                  <span>{t("Cifras", "Digits")}</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={draft.id_digits}
                    onChange={(event) => change("id_digits", Number(event.target.value) || 0)}
                  />
                </label>
              )}
              <label className="oe-form-field">
                <span>{t("Sufijo", "Suffix")}</span>
                <input
                  type="text"
                  value={draft.id_suffix}
                  onChange={(event) => change("id_suffix", event.target.value)}
                  placeholder={t("(ninguno)", "(none)")}
                  spellCheck={false}
                />
              </label>
            </div>
            {numeric && (
              <span className="oe-form-hint">
                {t("El número se completa con ceros a la izquierda hasta las cifras pedidas: con 7, el 123 queda", "The number is padded with leading zeros to the requested length: with 7 digits, 123 becomes")} <code>0000123</code>.
              </span>
            )}
          </div>
        </div>

        {numeric && (
          <div className="oe-naming-line">
            <span className="oe-naming-line-label">{t("Rango", "Range")}</span>
            <div className="oe-naming-options oe-naming-options-stacked">
              <div className="oe-naming-range">
                <span>{t("del", "from")}</span>
                <label className="oe-form-field">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.range_start}
                    onChange={(event) => change("range_start", event.target.value)}
                    placeholder={t("sin mínimo", "no minimum")}
                    aria-label={t("Primer número del rango", "First number in the range")}
                  />
                </label>
                <span>{t("al", "to")}</span>
                <label className="oe-form-field">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.range_end}
                    onChange={(event) => change("range_end", event.target.value)}
                    placeholder={t("sin máximo", "no maximum")}
                    aria-label={t("Último número del rango", "Last number in the range")}
                  />
                </label>
              </div>
              <span className="oe-form-hint">
                {t("Opcional. En OBO cada editor tiene un rango de números asignado, para que dos personas no generen el mismo por separado.", "Optional. In OBO, each editor receives an assigned number range so two people cannot independently generate the same identifier.")}
              </span>
            </div>
          </div>
        )}
      </fieldset>
      </fieldset>
      )}
    </FormDialog>
  );
}

/** Qué axioma se está anotando: de qué entidad es, su clave y cómo se lee. */
type AxiomTarget = { subject: string; key: string; text: string };

/**
 * El `@` de una fila: cuántas anotaciones tiene el axioma, y la entrada a ellas.
 *
 * Args (props):
 *   count: cuántas tiene.
 *   onClick: abrirlas.
 *
 * Returns:
 *   El botón.
 */
function AxiomAnnotationBadge({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button
      className={`oe-axiom-badge ${count > 0 ? "oe-axiom-badge-full" : ""}`.trim()}
      type="button"
      onClick={onClick}
      title={
        count === 0
          ? uiText("Anotaciones", "Annotations")
          : count === 1
            ? uiText("1 anotación sobre este axioma", "1 annotation on this axiom")
            : uiText(`${count} anotaciones sobre este axioma`, `${count} annotations on this axiom`)
      }
      aria-label={count === 0 ? uiText("Anotar este axioma", "Annotate this axiom") : uiText(`Ver las ${count} anotaciones del axioma`, `View the ${count} axiom annotations`)}
    >
      @{count > 0 && <span>{count}</span>}
    </button>
  );
}

/**
 * Las anotaciones de un axioma: verlas, agregar, editar y quitar.
 *
 * Es el `@` que Protégé pone en cada fila. En OBO es donde viven los
 * `hasDbXref` de una definición y la procedencia de un SubClassOf. Ya se
 * conservaban al editar, pero no había forma de verlas.
 *
 * Cada cambio arma la lista nueva y la manda entera: el backend reemplaza las
 * del axioma de una vez. Si falla, el mensaje queda acá adentro.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   target: el axioma.
 *   properties: con qué se puede anotar.
 *   nameOf: cómo se nombra cada propiedad.
 *   canEdit, busy: permiso y operación en curso.
 *   onSave: guardar la lista nueva; devuelve qué falló, o null.
 *   onClose: cerrarlo.
 *
 * Returns:
 *   El diálogo.
 */
function AxiomAnnotationsDialog({
  projectId,
  target,
  properties,
  nameOf,
  canEdit,
  busy,
  onSave,
  onClose,
}: {
  projectId: number;
  target: AxiomTarget;
  properties: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onSave: (annotations: editorApi.AxiomAnnotation[]) => Promise<string | null>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<editorApi.AxiomAnnotation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Cambia después de cada guardado, y con eso se vuelven a pedir: la lista
  // que vale es la que quedó en el backend, no la que se mandó.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchAxiomAnnotations(projectId, target.subject, target.key)
      .then((found) => {
        if (!cancelled) setRows(found);
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setError(uiText(failure instanceof Error ? failure.message : "No se pudieron leer.", englishError(failure, "Annotations could not be loaded.")));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, target.subject, target.key, version]);

  const save = async (nextAnnotations: editorApi.AxiomAnnotation[]) => {
    const failure = await onSave(nextAnnotations);
    setError(failure);
    if (!failure) setVersion((current) => current + 1);
  };

  /** Una anotación nueva o editada: sin tipo, como las que crea el editor. */
  const saved = (property: string, value: string, lang: string) => ({
    property,
    value,
    lang,
    datatype: "",
  });

  return (
    <FormDialog
      title={uiText("Anotaciones del axioma", "Axiom annotations")}
      cancelLabel={uiText("Cerrar", "Close")}
      cardClassName="modal-card-wide"
      error={error}
      onCancel={onClose}
      onSubmit={onClose}
    >
      <p className="oe-axiom-target">
        <code>{target.text}</code>
      </p>

      <SectionHead
        title={uiText("Anotaciones", "Annotations")}
        count={rows?.length}
        action={
          canEdit && !adding && rows
            ? { label: uiText("Agregar anotación", "Add annotation"), onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />

      {adding && rows && (
        <AnnotationDialog
          title={uiText("Anotar el axioma", "Annotate axiom")}
          submitLabel={uiText("Agregar", "Add")}
          properties={properties}
          busy={busy}
          onSubmit={(property, value, lang) => {
            setAdding(false);
            save([...rows, saved(property, value, lang)]);
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      {!rows ? (
        !error && (
          <p className="oe-section-loading" role="status">
            <OntologySpinner size="small" />
            {uiText("Cargando…", "Loading…")}
          </p>
        )
      ) : (
        <AnnotationTable
          rows={rows}
          properties={properties}
          nameOf={nameOf}
          canEdit={canEdit}
          busy={busy}
          // Se edita la fila y se devuelven las demás tal como llegaron: así el
          // backend las reconoce y las reusa sin rearmarlas.
          onEdit={(row, property, value, lang) =>
            save(rows.map((item) => (item === row ? saved(property, value, lang) : item)))
          }
          onRemove={(row) => save(rows.filter((item) => item !== row))}
          emptyNote={uiText("El axioma no tiene anotaciones.", "The axiom has no annotations.")}
        />
      )}
    </FormDialog>
  );
}

/** Cómo se dice qué es quien usa a la entidad. */
const USAGE_KINDS: Record<string, string> = {
  OntologyClass: "clase",
  ObjectProperty: "propiedad de objeto",
  DataProperty: "propiedad de datos",
  AnnotationProperty: "propiedad de anotación",
  Individual: "individuo",
  // Un tipo propio que se define con otro: `edadAdulta` usa xsd:integer.
  Datatype: "tipo de dato",
};

/**
 * Dónde se usa una entidad: los axiomas de otras que la nombran.
 *
 * Es la vista "Usage" de Protégé, y la que hace falta antes de borrar o
 * renombrar. No trae los axiomas propios de la entidad, que ya están en su
 * panel: lo que muestra es lo que no se ve mirándola a ella.
 *
 * Va agrupado por quién la usa, y ese nombre lleva a esa entidad, que es donde
 * hay que ir para cambiar el axioma.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   iri: la entidad.
 *   nameOf: cómo se nombra cada entidad en pantalla.
 *   onGoTo: ir a la entidad que la usa.
 *   onClose: cerrarlo.
 *
 * Returns:
 *   El diálogo.
 */
function UsageDialog({
  projectId,
  iri,
  nameOf,
  onGoTo,
  onClose,
}: {
  projectId: number;
  iri: string;
  nameOf: (iri: string) => string;
  onGoTo: (iri: string, kind: string) => void;
  onClose: () => void;
}) {
  const [usages, setUsages] = useState<editorApi.EntityUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  // El diálogo se monta de nuevo por entidad, así que no hay nada que limpiar
  // antes de pedir: arranca vacío.
  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchEntityUsage(projectId, iri)
      .then((found) => {
        if (!cancelled) setUsages(found);
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setError(uiText(failure instanceof Error ? failure.message : "No se pudieron leer los usos.", englishError(failure, "Uses could not be loaded.")));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, iri]);

  // Por el nombre que se ve, no por la IRI: es como se busca con la vista.
  // Los axiomas generales, que no son de nadie, al final.
  const groups = useMemo(
    () =>
      [...(usages?.groups ?? [])].sort((a, b) => {
        if (!a.subject) return 1;
        if (!b.subject) return -1;
        return nameOf(a.subject).localeCompare(nameOf(b.subject));
      }),
    [usages, nameOf],
  );
  const described = groups.reduce((sum, group) => sum + group.axioms.length, 0);

  return (
    <FormDialog
      title={`${uiText("Dónde se usa", "Where it is used")}: ${nameOf(iri)}`}
      cancelLabel={uiText("Cerrar", "Close")}
      cardClassName="modal-card-wide"
      error={error}
      onCancel={onClose}
      onSubmit={onClose}
    >
      {!usages && !error && (
        <p className="oe-section-loading" role="status">
          <OntologySpinner size="small" />
          {uiText("Buscando…", "Searching…")}
        </p>
      )}

      {usages && usages.total === 0 && (
        <p className="oe-placeholder-note">{uiText("Ninguna otra entidad la usa. Solo aparece en sus propios axiomas, que están en su panel.", "No other entity uses it. It only appears in its own axioms, which are shown in its panel.")}</p>
      )}

      {usages && usages.total > 0 && (
        <>
          <p className="oe-form-hint">
            {usages.total === 1
              ? uiText("Un axioma de otra entidad la nombra.", "One axiom from another entity mentions it.")
              : uiText(`${usages.total} axiomas de otras entidades la nombran.`, `${usages.total} axioms from other entities mention it.`)}{" "}
            {uiText("No se cuentan los propios.", "Its own axioms are not counted.")}
          </p>

          <div className="oe-usage-list">
            {groups.map((group) => {
              const isNavigable = group.kind in USAGE_KINDS;
              return (
                <section className="oe-usage-group" key={group.subject || "general"}>
                  <h4 className="oe-usage-owner">
                    {!group.subject ? (
                      <span>{uiText("Axiomas generales", "General axioms")}</span>
                    ) : isNavigable ? (
                      <button
                        className="oe-link"
                        type="button"
                        onClick={() => onGoTo(group.subject, group.kind)}
                        title={group.subject}
                      >
                        {nameOf(group.subject)}
                      </button>
                    ) : (
                      <span title={group.subject}>{nameOf(group.subject)}</span>
                    )}
                    {USAGE_KINDS[group.kind] && (
                      <span className="oe-usage-kind">{uiText(
                        USAGE_KINDS[group.kind],
                        ({ OntologyClass: "class", ObjectProperty: "object property", DataProperty: "data property", AnnotationProperty: "annotation property", Individual: "individual", Datatype: "datatype" } as Record<string, string>)[group.kind] ?? USAGE_KINDS[group.kind],
                      )}</span>
                    )}
                    <span className="oe-count-pill">{group.axioms.length}</span>
                  </h4>
                  <ul className="oe-usage-axioms">
                    {group.axioms.map((axiom, index) => (
                      <li key={`${axiom.manchesterIris}-${index}`}>
                        <code title={axiom.manchesterIris}>
                          {shortenManchesterText(axiom.manchesterIris, nameOf, { quote: true })}
                        </code>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          {usages.truncated && (
            <p className="oe-form-hint">
              {uiText(`Se muestran ${described} de ${usages.total}.`, `Showing ${described} of ${usages.total}.`)}
            </p>
          )}
        </>
      )}
    </FormDialog>
  );
}

/**
 * El diálogo para exportar la ontología en otra sintaxis.
 *
 * Exporta la última versión guardada, no lo que hay en pantalla. En un proyecto
 * compartido, lo que hay en memoria incluye el trabajo sin guardar de quien
 * esté editando; lo guardado es además lo que tiene número de versión, así
 * que un archivo exportado se puede decir de qué versión es.
 *
 * Se cierra recién cuando la descarga arrancó: si la conversión falla, el
 * mensaje queda en el diálogo con la sintaxis elegida, para reintentar o
 * elegir otra.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   hasUnsavedChanges: si hay cambios que la exportación no va a incluir.
 *   onClose: cerrarlo.
 *
 * Returns:
 *   El diálogo.
 */
function ExportDialog({
  projectId,
  hasUnsavedChanges,
  onClose,
}: {
  projectId: number;
  hasUnsavedChanges: boolean;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<editorApi.ExportFormat>("rdfxml");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runExport = async () => {
    setExporting(true);
    setError(null);
    try {
      await editorApi.downloadOntologyExport(projectId, format);
      onClose();
    } catch (failure) {
      setError(uiText(failure instanceof Error ? failure.message : "No se pudo exportar.", englishError(failure, "The ontology could not be exported.")));
      setExporting(false);
    }
  };

  return (
    <FormDialog
      title={uiText("Exportar ontología", "Export ontology")}
      submitLabel={uiText("Descargar", "Download")}
      busy={exporting}
      error={error}
      onCancel={onClose}
      onSubmit={runExport}
    >
      <label className="oe-form-field">
        <span>{uiText("Sintaxis", "Syntax")}</span>
        <Dropdown
          value={format}
          options={editorApi.EXPORT_FORMATS}
          onChange={(next) => setFormat(next as editorApi.ExportFormat)}
          ariaLabel={uiText("Sintaxis", "Syntax")}
        />
      </label>
      <p className="oe-form-hint">
        {uiText("Se exporta la última versión guardada.", "The latest saved version is exported.")}
        {hasUnsavedChanges &&
          uiText(" Los cambios sin guardar no se incluyen: guardá antes si los querés.", " Unsaved changes are not included; save first if you want to export them.")}
      </p>
    </FormDialog>
  );
}

/**
 * Las anotaciones del documento: título, versión, autoría, licencia.
 *
 * Args (props):
 *   projectId: el proyecto abierto.
 *   refreshTick: cambia con cada edición, y con eso se vuelven a pedir.
 *   properties: con qué se puede anotar.
 *   nameOf: cómo se nombra cada propiedad.
 *   canEdit, busy: permiso y operación en curso.
 *   onRun: cómo ejecutar una edición, con las secciones que deja viejas. Por
 *     defecto ninguna: casi nada de esta ficha sale de la estructura.
 *
 * Returns:
 *   La sección con su tabla y su alta.
 */
function OntologyAnnotations({
  projectId,
  refreshTick,
  properties,
  nameOf,
  canEdit,
  busy,
  onRun,
}: {
  projectId: number;
  refreshTick: number;
  properties: { value: string; label: string }[];
  nameOf: (iri: string) => string;
  canEdit: boolean;
  busy: boolean;
  onRun: (action: () => Promise<unknown>, affected?: CachedSection[]) => void;
}) {
  const [rows, setRows] = useState<editorApi.OntologyAnnotation[]>([]);
  const [adding, setAdding] = useState(false);

  // El título del editor es el `rdfs:label` de la ontología, y llega con el
  // núcleo. Con cualquier otra anotación no hace falta volver a pedirlo.
  const touchedBy = (...touched: string[]): CachedSection[] =>
    touched.includes(RDFS_LABEL) ? ["core"] : [];

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchOntologyAnnotations(projectId)
      .then((found) => {
        if (!cancelled) setRows(found);
      })
      .catch(() => {
        // Sin esto la pantalla entera se caería por un bloque accesorio.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshTick]);

  return (
    <div className="oe-ontology-annotations">
      <SectionHead
        title={uiText("Anotaciones de la ontología", "Ontology annotations")}
        count={rows.length}
        action={
          canEdit && !adding
            ? { label: uiText("Agregar anotación", "Add annotation"), onSelect: () => setAdding(true), disabled: busy }
            : null
        }
      />

      {adding && (
        <AnnotationDialog
          title={uiText("Anotar la ontología", "Annotate ontology")}
          submitLabel={uiText("Agregar", "Add")}
          properties={properties}
          busy={busy}
          onSubmit={(property, value, lang) => {
            setAdding(false);
            onRun(
              () => editorApi.addOntologyAnnotation(projectId, property, value, { lang }),
              touchedBy(property),
            );
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <AnnotationTable
        rows={rows}
        properties={properties}
        nameOf={nameOf}
        canEdit={canEdit}
        busy={busy}
        onEdit={(row, property, value, lang) =>
          onRun(
            () =>
              editorApi.editOntologyAnnotation(
                projectId,
                { property: row.property, value: row.value, lang: row.lang, datatype: row.datatype },
                { property, value, lang },
              ),
            touchedBy(row.property, property),
          )
        }
        onRemove={(row) =>
          onRun(
            () =>
              editorApi.removeOntologyAnnotation(projectId, row.property, row.value, {
                lang: row.lang,
                datatype: row.datatype,
              }),
            touchedBy(row.property),
          )
        }
        emptyNote={uiText("La ontología no declara título, versión ni licencia.", "The ontology declares no title, version, or license.")}
      />
    </div>
  );
}

/**
 * El diálogo con el que se escribe una anotación, nueva o existente.
 *
 * Uno solo para las dos cosas: los campos son los mismos y antes eran dos
 * formularios casi idénticos. Va en diálogo y no en la columna, por lo mismo
 * que las altas de entidades: el valor de una anotación es un texto de varios
 * renglones —una definición, un comentario— y el selector de propiedad elige
 * entre cientos, y nada de eso entra en el ancho del explorador.
 *
 * La propiedad se elige de la lista o se escribe entera. Lo segundo hace falta
 * para los vocabularios que la ontología todavía no declara: en OBO la
 * definición es `IAO_0000115`.
 *
 * Args (props):
 *   title: qué dice el encabezado.
 *   submitLabel: qué dice el botón que confirma.
 *   properties: con qué se puede anotar.
 *   annotation: la que se está editando, o nada si es nueva. Cuando viene, su
 *     propiedad entra al desplegable aunque no esté en el catálogo: una
 *     anotación cargada con un vocabulario que después se quitó tiene que
 *     poder editarse igual.
 *   busy: hay una operación en curso.
 *   onSubmit: qué hacer con la propiedad, el valor y el idioma.
 *   onCancel: cerrar sin escribir nada.
 *
 * Returns:
 *   El diálogo.
 */
function AnnotationDialog({
  title,
  submitLabel,
  properties,
  annotation,
  busy = false,
  onSubmit,
  onCancel,
}: {
  title: string;
  submitLabel: string;
  properties: { value: string; label: string }[];
  annotation?: { property: string; value: string; lang?: string };
  busy?: boolean;
  onSubmit: (property: string, value: string, lang: string) => void;
  onCancel: () => void;
}) {
  const [property, setProperty] = useState(annotation?.property ?? RDFS_LABEL);
  const [value, setValue] = useState(annotation?.value ?? "");
  const [lang, setLang] = useState(annotation?.lang ?? "");
  const [other, setOther] = useState(false);
  const [otherIri, setOtherIri] = useState("");

  const options = useMemo(() => {
    const current = annotation?.property;
    if (!current || properties.some((row) => row.value === current)) {
      return properties;
    }
    return [{ value: current, label: localName(current) }, ...properties];
  }, [properties, annotation?.property]);

  const chosenProperty = other ? otherIri.trim() : property;
  const trimmed = value.trim();
  const language = lang.trim();

  // Editar y no cambiar nada no es un cambio: sin esto se mandaba una edición
  // que el gateway resuelve igual pero que deja una fila en la auditoría.
  const unchanged =
    annotation !== undefined &&
    chosenProperty === annotation.property &&
    trimmed === annotation.value &&
    language === (annotation.lang ?? "");

  return (
    <FormDialog
      title={title}
      submitLabel={submitLabel}
      submitDisabled={!chosenProperty || !trimmed || unchanged}
      busy={busy}
      cardClassName="modal-card-role"
      onCancel={onCancel}
      onSubmit={() => onSubmit(chosenProperty, trimmed, language)}
    >
      <label className="oe-form-field">
        <span>{uiText("Propiedad", "Property")}</span>
        {other ? (
          <input
            type="text"
            placeholder="http://example.org/definition"
            value={otherIri}
            onChange={(event) => setOtherIri(event.target.value)}
            spellCheck={false}
            autoFocus
          />
        ) : (
          <CatalogSelect
            value={property}
            options={options}
            onChange={setProperty}
            ariaLabel={uiText("Propiedad de anotación", "Annotation property")}
          />
        )}
      </label>

      <button
        className="oe-link oe-form-aside"
        type="button"
        onClick={() => setOther((current) => !current)}
      >
        {other ? uiText("Elegir de la lista", "Choose from the list") : uiText("Usar otra propiedad…", "Use another property…")}
      </button>

      <label className="oe-form-field">
        <span>{uiText("Valor", "Value")}</span>
        {/* Un textarea y no un input: una definición o un comentario son varios
            renglones, y en un input hay que recorrerlo a ciegas para leerlo. */}
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          rows={5}
          autoFocus={!other}
        />
      </label>

      {/* Toda la aplicación gira alrededor de con qué idioma se nombran las
          entidades, y sin esto una etiqueta quedaba sin marca y el selector de
          idioma no la veía. */}
      <label className="oe-form-field">
        <span>{uiText("Idioma (opcional)", "Language (optional)")}</span>
        {/* Texto libre y no una lista: se puede querer estrenar una traducción
            en un idioma que la ontología todavía no tiene. */}
        <input
          type="text"
          placeholder={uiText("es, pt, en… (vacío: sin idioma)", "en, es, pt… (empty: no language)")}
          value={lang}
          onChange={(event) => setLang(event.target.value)}
        />
      </label>
    </FormDialog>
  );
}

