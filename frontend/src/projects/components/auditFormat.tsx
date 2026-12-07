// Presentacion compartida entre la tabla de auditoria y el detalle de una
// entrada: etiquetas, colores y como se lee un cambio de ontologia.
import type { HistoryChange, HistoryEntry } from "../api/auditApi";
import { entityDisplayName, localName } from "../../ontology/iri";
import { manchesterToken, replaceIris } from "../manchester";
import type { Language } from "../../i18n/LanguageContext";

const pick = (language: Language, spanish: string, english: string) =>
  language === "en" ? english : spanish;

/** Familia visual de cada evento. Los tiles usan los mismos tonos. */
export const EVENT_TONE: Record<string, "good" | "bad" | "warning" | "info" | "project"> = {
  PROJECT_CREATED: "good",
  MEMBER_ADDED: "good",
  // Los tres eventos de versión comparten el verde del tile "Versiones", salvo
  // el rechazo, que es una negativa.
  VERSION_FINISH_REQUESTED: "good",
  VERSION_FINISH_APPROVED: "good",
  VERSION_FINISH_REJECTED: "bad",
  PROJECT_DELETED: "bad",
  MEMBER_REMOVED: "bad",
  ROLES_CHANGED: "warning",
  APPROVER_CHANGED: "warning",
  // La configuración del proyecto tiene su violeta, el del tile "Proyecto":
  // elegir cuál es la ontología activa es una decisión que alcanza a todos,
  // pero no cambia su contenido. En azul se leía como un guardado más.
  PROJECT_UPDATED: "project",
  ONTOLOGY_SELECTED: "project",
  // Restaurar toca la ontologia, asi que comparte el azul del resto de lo que
  // le pasa a la ontologia. Lo que la distingue es el nombre del evento.
  ONTOLOGY_REVERTED: "info",
  COMMIT: "info",
  // Crear y renombrar son cosas que le pasan a la ontología, como un guardado.
  // Eliminarla saca un archivo entero del proyecto: va en rojo, como las demás
  // bajas.
  ONTOLOGY_CREATED: "good",
  ONTOLOGY_RENAMED: "info",
  ONTOLOGY_DELETED: "bad",
};

export const CHANGE_TONE: Record<string, "good" | "bad" | "warning" | "info"> = {
  ADDED: "good",
  DELETED: "bad",
  MODIFIED: "warning",
  RENAMED: "warning",
  MOVED: "warning",
  // Azul, el mismo tono que los eventos de ontología: importar no es un axioma
  // más, reemplaza el archivo entero.
  IMPORTED: "info",
  MERGED: "warning",
};

export const CHANGE_LABELS: Record<string, string> = {
  ADDED: "Agregado",
  MODIFIED: "Modificado",
  DELETED: "Eliminado",
  RENAMED: "Renombrado",
  MOVED: "Movido",
  IMPORTED: "Importado",
  MERGED: "Fusionado",
};

const CHANGE_LABELS_EN: Record<string, string> = {
  ADDED: "Added", MODIFIED: "Modified", DELETED: "Deleted", RENAMED: "Renamed",
  MOVED: "Moved", IMPORTED: "Imported", MERGED: "Merged",
};

export function changeLabel(type: string, language: Language) {
  return (language === "en" ? CHANGE_LABELS_EN : CHANGE_LABELS)[type] ?? type;
}

const EVENT_LABELS_EN: Record<string, string> = {
  PROJECT_CREATED: "Project created", PROJECT_UPDATED: "Project updated",
  PROJECT_DELETED: "Project deleted", MEMBER_ADDED: "Member added",
  MEMBER_REMOVED: "Member removed", ROLES_CHANGED: "Roles changed",
  APPROVER_CHANGED: "Version approver changed", COMMIT: "Changes saved",
  ONTOLOGY_SELECTED: "Ontology selected", ONTOLOGY_REVERTED: "Ontology restored",
  ONTOLOGY_CREATED: "Ontology created", ONTOLOGY_RENAMED: "Ontology renamed",
  ONTOLOGY_DELETED: "Ontology deleted",
  VERSION_FINISH_REQUESTED: "Version closure requested",
  VERSION_FINISH_APPROVED: "Version closed",
  VERSION_FINISH_REJECTED: "Version closure rejected", OTHER: "Other",
};

export function eventLabel(type: string, fallback: string, language: Language) {
  return language === "en" ? EVENT_LABELS_EN[type] ?? fallback : fallback;
}

export function eventMessage(entry: HistoryEntry, language: Language) {
  if (language === "es") return entry.message;
  const actor = entry.user_display;
  const messages: Record<string, string> = {
    PROJECT_CREATED: `${actor} created the project.`,
    PROJECT_UPDATED: `${actor} updated the project.`,
    PROJECT_DELETED: `${actor} deleted the project.`,
    MEMBER_ADDED: `${actor} added a member to the project.`,
    MEMBER_REMOVED: `${actor} removed a member from the project.`,
    ROLES_CHANGED: `${actor} changed a member's roles.`,
    APPROVER_CHANGED: `${actor} changed a version approver.`,
    COMMIT: `${actor} saved changes to the ontology.`,
    ONTOLOGY_SELECTED: `${actor} selected the project's active ontology.`,
    ONTOLOGY_REVERTED: `${actor} restored an earlier ontology state.`,
    ONTOLOGY_CREATED: `${actor} created an ontology.`,
    ONTOLOGY_RENAMED: `${actor} renamed an ontology file.`,
    ONTOLOGY_DELETED: `${actor} deleted an ontology.`,
    VERSION_FINISH_REQUESTED: `${actor} requested to close the current version.`,
    VERSION_FINISH_APPROVED: `${actor} closed the version.`,
    VERSION_FINISH_REJECTED: `${actor} rejected the version closure request.`,
  };
  return messages[entry.event_type] ?? entry.message;
}

/**
 * Desde dónde vino un evento.
 *
 * "Ontología" no decía nada al lado de la columna Ámbito. Lo que importa es qué
 * lo disparó: alguien editando, un archivo que se cargó, una restauración, o un
 * cambio del proyecto que no toca la ontología.
 */
export function originLabel(entry: HistoryEntry, language: Language = "es") {
  if (!entry.commit_hash) return pick(language, "Gestión del proyecto", "Project management");
  if (entry.event_type === "ONTOLOGY_REVERTED") return pick(language, "Restauración", "Restore");
  if (["ONTOLOGY_CREATED", "ONTOLOGY_RENAMED", "ONTOLOGY_DELETED"].includes(entry.event_type)) {
    return pick(language, "Ontologías del proyecto", "Project ontologies");
  }
  if (entry.changes.some((change) => change.change_type === "IMPORTED")) {
    return pick(language, "Carga de archivo", "File upload");
  }
  return pick(language, "Editor de ontología", "Ontology editor");
}

export const TARGET_LABELS: Record<string, string> = {
  Project: "Proyecto",
  ProjectMember: "Participante",
  ProjectVersion: "Versión",
  EnrichmentRun: "Enriquecimiento",
};

const TARGET_LABELS_EN: Record<string, string> = {
  Project: "Project", ProjectMember: "Member", ProjectVersion: "Version",
};

export function targetLabel(type: string | null, language: Language) {
  if (!type) return "—";
  return (language === "en" ? TARGET_LABELS_EN : TARGET_LABELS)[type] ?? type;
}

/** Nombre de cada campo del valor de un cambio, en el orden en que se lee. */
const FIELD_LABELS: Record<string, string> = {
  sub: "Subclase",
  super: "Superclase",
  class_a: "Clase",
  class_b: "Equivalente a",
  target: "Clase",
  components: "Componentes",
  iris: "Clases",
  individual: "Individuo",
  class: "Clase",
  subject: "Sujeto",
  property: "Propiedad",
  object: "Objeto",
  value: "Valor",
  domain: "Dominio",
  range: "Rango",
  characteristic: "Característica",
  chain: "Cadena",
  relation: "Relación",
  ind_a: "Individuo",
  ind_b: "Relacionado con",
  iri: "IRI",
  imported: "Importada",

  // Editor genérico de axiomas: los nombres los declara `editor/utils.py`.
  child: "Hijo",
  parent: "Padre",
  classA: "Clase A",
  classB: "Clase B",
  cls: "Clase",
  propA: "Propiedad A",
  propB: "Propiedad B",
  prop: "Propiedad",
  inverse: "Inversa",
  indA: "Individuo A",
  indB: "Individuo B",
  members: "Miembros",
  keys: "Claves",
  manchester: "Expresión Manchester",
  // Las anotaciones de un axioma: la procedencia de un SubClassOf, los xrefs
  // de una definición. Es lo único que distingue un axioma de su versión
  // anotada, porque el Manchester no las muestra.
  annotations: "Anotaciones",
  lang: "Idioma",
};

const FIELD_LABELS_EN: Record<string, string> = {
  sub: "Subclass", super: "Superclass", class_a: "Class", class_b: "Equivalent to",
  target: "Class", components: "Components", iris: "Classes", individual: "Individual",
  class: "Class", subject: "Subject", property: "Property", object: "Object", value: "Value",
  domain: "Domain", range: "Range", characteristic: "Characteristic", chain: "Chain",
  relation: "Relation", ind_a: "Individual", ind_b: "Related to", iri: "IRI", imported: "Imported",
  child: "Child", parent: "Parent", classA: "Class A", classB: "Class B", cls: "Class",
  propA: "Property A", propB: "Property B", prop: "Property", inverse: "Inverse",
  indA: "Individual A", indB: "Individual B", members: "Members", keys: "Keys",
  manchester: "Manchester expression", annotations: "Annotations", lang: "Language",
};

const fieldLabel = (key: string, language: Language) =>
  (language === "en" ? FIELD_LABELS_EN : FIELD_LABELS)[key] ?? key;

/** Claves que no aportan: ya se ven en otra columna, o son detalle interno. */
const FIELD_HIDDEN = [
  // Duplica la columna "Entidad".
  "type",
  // Con qué editor se escribió el axioma, no qué dice el axioma.
  "editor",
  // De dónde vino el cambio: se muestra aparte, como marca.
  "origin",
  "enrichment_run",
  // Sujeto, relación y objeto: los dibuja la tabla de cambios, no esta lista.
  "sro",
];

/** Si un valor es un objeto común y no un arreglo ni null.
 *
 * `typeof null` da `"object"` en JavaScript, y los arreglos también, así que
 * hay que descartarlos a mano.
 *
 * El `value is ...` del tipo de retorno le avisa a TypeScript que si esto da
 * true, el valor se puede tratar como objeto de ahí en adelante.
 *
 * Args:
 *   value: lo que se quiere clasificar.
 *
 * Returns:
 *   True si es un objeto común.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Si el valor es una IRI y no un nombre suelto o una expresión. */
export function isIri(value: string) {
  return value.startsWith("http");
}

/** Un axioma Manchester con las IRIs reemplazadas por su nombre.
 *
 * La auditoría guarda el axioma con las IRIs enteras, para que el nombre se
 * resuelva al dibujarlo y no quede congelado el del momento en que ocurrió.
 * Esto es ese paso de resolución.
 *
 * Un texto sin IRIs no se toca, así que sirve igual para las filas viejas, que
 * se guardaron con los nombres ya puestos.
 *
 * Args:
 *   text: el axioma, con o sin IRIs entre ángulos.
 *   nameOf: cómo nombrar cada entidad. Por defecto el final de la IRI; quien
 *     tenga las etiquetas a mano pasa el que respeta el modo elegido.
 *
 * Returns:
 *   El axioma legible.
 */
export function shortenAxiomText(
  text: string,
  nameOf: (iri: string) => string = localName,
) {
  // Sin tocar los literales: su texto es un valor, aunque contenga una IRI. Un
  // nombre con espacios o que coincide con una palabra de Manchester va entre
  // comillas, como en el editor: `'has part' some 'value'` y no
  // `has part some value`.
  return replaceIris(text, (iri, whole) =>
    iri.startsWith("http") ? manchesterToken(nameOf(iri)) : whole,
  );
}

/** IRI acortada dejando el final del namespace, para que quepa en una celda. */
export function shortIri(value: string) {
  if (!value.startsWith("http")) return value;
  const separator = Math.max(value.lastIndexOf("#"), value.lastIndexOf("/"));
  if (separator < 0) return value;
  const namespace = value.slice(0, separator);
  const tail = namespace.split("/").filter(Boolean).pop() ?? namespace;
  return `${tail}${value.slice(separator)}`;
}

/** Un valor cualquiera convertido a algo que se pueda leer en pantalla.
 *
 * Los valores de un cambio vienen del backend como JSON, así que puede tocar
 * cualquier cosa: texto, número, lista, o un objeto anidado. Mostrar
 * `[object Object]` sería peor que no mostrar nada.
 *
 * Se llama a sí misma para las listas y los objetos, así que un valor anidado
 * se resuelve entero.
 *
 * Args:
 *   value: lo que hay que mostrar.
 *
 * Returns:
 *   Su representación legible.
 */
function readable(value: unknown, language: Language = "es"): string {
  if (Array.isArray(value)) return value.map((item) => readable(item, language)).join(", ");
  if (isPlainObject(value)) {
    return Object.entries(value)
      .map(([key, item]) => `${fieldLabel(key, language)}: ${readable(item, language)}`)
      .join(" · ");
  }
  if (typeof value === "boolean") return value ? pick(language, "sí", "yes") : "no";
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  // Solo se acortan las IRIs: un texto libre con barras no hay que recortarlo.
  if (isIri(text)) return entityDisplayName(text);
  // Sin tocar los literales: su texto es un valor, aunque contenga una IRI.
  return replaceIris(text, (iri, whole) => {
    if (!iri.startsWith("http")) return whole;
    // Las palabras reservadas de OWL van sin ángulos, como en Manchester.
    const name = entityDisplayName(iri);
    return name === localName(iri) ? `<${name}>` : name;
  });
}

/**
 * Campos del cambio, en pares legibles.
 *
 * Es lo que hace que una relación se lea entera: un SubClassOf tiene dos
 * extremos, y mostrar solo el nombre de la entidad deja la mitad afuera.
 */
function flatten(value: Record<string, unknown>): [string, unknown][] {
  return Object.entries(value).flatMap(([key, item]): [string, unknown][] => {
    if (FIELD_HIDDEN.includes(key)) return [];
    if (item === null || item === undefined || item === "") return [];
    if (Array.isArray(item) && item.length === 0) return [];
    // El editor de axiomas anida los campos reales bajo `fields`.
    if (isPlainObject(item)) return flatten(item);
    return [[key, item]];
  });
}

/** Los campos de un cambio, listos para mostrar como filas con etiqueta.
 *
 * Args:
 *   change: el cambio a describir.
 *
 * Returns:
 *   Una fila por campo, con su etiqueta traducida y su valor legible.
 */
export function changeFields(change: HistoryChange, language: Language = "es") {
  // Una fila lleva un valor solo, porque cada axioma es el suyo. Si describe
  // un alta o una baja lo dice `change_type`.
  const value = change.value ?? {};

  // Un axioma con campos estructurados se lee mejor por sus campos. El
  // Manchester viaja igual en la fila —lo necesita la vista previa de una
  // restauracion— pero aca seria repetir lo mismo en una linea menos legible.
  const shown = value.fields
    ? Object.fromEntries(
        Object.entries(value).filter(([key]) => key !== "manchester"),
      )
    : value;
  return flatten(shown).map(([key, item]) => ({
    key,
    label: fieldLabel(key, language),
    value: readable(item, language),
    raw: typeof item === "object" ? JSON.stringify(item) : String(item),
  }));
}

/** Qué dato de la cabecera cambió, dicho como se lee. */
const HEADER_KINDS: Record<string, string> = {
  ontology_iri: "IRI de la ontología",
  version_iri: "IRI de versión",
  annotation: "Anotación",
  import: "Import",
  prefix: "Prefijo",
};

const HEADER_KINDS_EN: Record<string, string> = {
  ontology_iri: "Ontology IRI", version_iri: "Version IRI", annotation: "Annotation",
  import: "Import", prefix: "Prefix",
};

/** Un cambio que es pasar de un valor a otro, listo para dibujar como tal. */
export type ChangeTransition = {
  /** Qué cambió, cuando la fila no lo dice ya. */
  label: string | null;
  /** El valor de antes, como se lee. Vacío si no había. */
  before: string;
  /** El valor de después, como se lee. Vacío si ya no hay. */
  after: string;
  /** Los dos valores enteros, para el `title`: la IRI completa no entra. */
  title: string;
};

/**
 * Un cambio que es un antes y un después, dicho como tal.
 *
 * Un renombre y un cambio de cabecera no son un axioma con campos: son un
 * valor que pasó a ser otro. Como pares de clave y valor se leían al revés —la
 * base guarda el JSON como `jsonb`, que ordena las claves, y `new_iri` quedaba
 * antes que `old_iri`— y con las claves crudas del JSON como etiqueta. Es lo
 * mismo que el diálogo de restaurar ya mostraba como `Pizza → Pizza2`.
 *
 * Args:
 *   change: el cambio a describir.
 *
 * Returns:
 *   La transición, o null si el cambio no es de este tipo y se describe por
 *   sus campos.
 */
export function changeTransition(change: HistoryChange, language: Language = "es"): ChangeTransition | null {
  const value = change.value ?? {};

  if (value.type === "Rename") {
    const before = String(value.old_iri ?? "");
    const after = String(value.new_iri ?? "");
    // Si solo cambió el espacio de nombres, el nombre local es el mismo y
    // `hasSpiciness → hasSpiciness` parecía no haber cambiado nada. Ahí se
    // muestra la parte de la IRI que sí cambió.
    const sameName = Boolean(before && after) && localName(before) === localName(after);
    return {
      label: null,
      before: before ? (sameName ? shortIri(before) : localName(before)) : "",
      after: after ? (sameName ? shortIri(after) : localName(after)) : "",
      title: `${before} → ${after}`,
    };
  }

  if (value.type === "NamespaceChange") {
    const before = String(value.old_namespace ?? "");
    const after = String(value.new_namespace ?? "");
    const renamed = Number(value.renamed ?? 0);
    return {
      label: `${pick(language, "Cambio de espacio de nombres", "Namespace change")} · ${renamed} ${renamed === 1 ? pick(language, "entidad", "entity") : pick(language, "entidades", "entities")}`,
      // Enteros: el final de un espacio de nombres no lo identifica, y es
      // justamente lo que cambió.
      before,
      after,
      title: `${before} → ${after}`,
    };
  }

  if (value.type === "Merge") {
    const before = String(value.old_iri ?? "");
    const after = String(value.new_iri ?? "");
    return {
      label: pick(language, "Fusión de entidades", "Entity merge"),
      before: before ? entityDisplayName(before) : "",
      after: after ? entityDisplayName(after) : "",
      title: `${before} → ${after}`,
    };
  }

  if (value.type === "OntologyHeader") {
    const before = String(value.before ?? "");
    const after = String(value.after ?? "");
    return {
      label: (language === "en" ? HEADER_KINDS_EN : HEADER_KINDS)[String(value.kind)] ?? String(value.kind ?? ""),
      // Una IRI de ontología se muestra entera: su final no la identifica, y
      // es justamente lo que cambió.
      before,
      after,
      title: `${before || "—"} → ${after || "—"}`,
    };
  }

  return null;
}

/** Nombre de cada clave de `metadata`, para no mostrar el JSON crudo. */
const METADATA_LABELS: Record<string, string> = {
  name: "Nombre",
  description: "Descripción",
  initial_version: "Versión inicial",
  filename: "Archivo",
  member_user_id: "Usuario",
  removed_user: "Usuario eliminado",
  role_codes: "Roles",
  previous_roles: "Roles anteriores",
  new_roles: "Roles nuevos",
  previous: "Valor anterior",
  new: "Valor nuevo",
  versions_approver: "Aprueba versiones",
  requested_by: "Solicitado por",
  requested_by_id: "Solicitado por (id)",
  auto: "Aprobado automáticamente",
  project_id: "Proyecto",
  project_name: "Proyecto",
};

const METADATA_LABELS_EN: Record<string, string> = {
  name: "Name", description: "Description", initial_version: "Initial version", filename: "File",
  member_user_id: "User", removed_user: "Removed user", role_codes: "Roles",
  previous_roles: "Previous roles", new_roles: "New roles", previous: "Previous value",
  new: "New value", versions_approver: "Approves versions", requested_by: "Requested by",
  requested_by_id: "Requested by (id)", auto: "Automatically approved", project_id: "Project",
  project_name: "Project",
};

/**
 * Claves que no son para leer: un id que ya se muestra con nombre, el
 * enriquecimiento (que tiene su propio bloque) y los prefijos del documento,
 * que se guardan para abreviar las IRIs de los cambios y no dicen nada del
 * evento.
 */
const METADATA_HIDDEN = [
  "requested_by_id", "member_user_id", "removed_user_id", "project_id", "enrichment", "document",
];

/** Claves cuyo contenido son códigos de rol, que se muestran por su nombre. */
const ROLE_FIELDS = ["role_codes", "previous_roles", "new_roles"];

/** Un dato del evento ya listo para mostrar.
 *
 * `items` es una lista porque algunos datos son varios —los roles de alguien—,
 * y así la pantalla los dibuja igual venga uno o vengan cinco.
 */
export type MetadataField = {
  key: string;
  label: string;
  /** Valores ya legibles. Más de uno cuando el dato era una lista. */
  items: string[];
  isList: boolean;
};

/**
 * Campos legibles de `metadata`, en vez del JSON crudo.
 *
 * `resolveRole` traduce un código de rol a su nombre; por defecto deja el
 * código, para quien no tenga el catálogo a mano.
 */
export function metadataFields(
  metadata: Record<string, unknown> | null,
  resolveRole: (code: string) => string = (code) => code,
  language: Language = "es",
): MetadataField[] {
  if (!metadata) return [];

  return Object.entries(metadata)
    .filter(([key]) => !METADATA_HIDDEN.includes(key))
    .map(([key, value]) => {
      const isList = Array.isArray(value);
      const raw = isList ? (value as unknown[]) : [value];
      const items = ROLE_FIELDS.includes(key)
        ? raw.map((item) => resolveRole(String(item)))
        : raw.map((item) => readable(item, language));

      return {
        key,
        label: (language === "en" ? METADATA_LABELS_EN : METADATA_LABELS)[key] ?? key,
        items: items.length > 0 ? items : ["—"],
        isList,
      };
    });
}

/** Resumen de una línea de lo que hizo el cambio. */
export function describeChange(change: HistoryChange, language: Language = "es") {
  // Un renombre, una operación o un dato de la cabecera se leen como un valor
  // que pasó a ser otro, igual que en el detalle del evento.
  const transition = changeTransition(change, language);
  if (transition) {
    const values = `${transition.before || "—"} → ${transition.after || "—"}`;
    return transition.label ? `${transition.label}: ${values}` : values;
  }
  const fields = changeFields(change, language);
  if (fields.length === 0) return "—";
  return fields.map((field) => `${field.label}: ${field.value}`).join(" · ");
}

/** Si el cambio lo sugirió la API de enriquecimiento (y la persona lo aceptó). */
export function isFromEnrichment(change: HistoryChange) {
  return change.value?.origin === "enrichment";
}

/** Una sugerencia que la persona rechazó al revisar. */
export type RejectedSuggestion = {
  change_type: string;
  entity_type: string;
  entity_name: string;
  manchester: string;
  /** Solo si lo rechazado fue un prefijo del documento (no es un axioma). */
  prefix?: { name: string; before: string | null; after: string | null };
};

/** Lo que el historial guarda de un enriquecimiento: de qué corrida salió y
 * cómo quedó la revisión. Solo en commits con sugerencias y en los eventos de
 * enriquecimiento. */
export type EnrichmentMetadata = {
  run_id: number;
  mode: string;
  ontology_file?: string;
  corpus_files?: string[];
  /** Cada documento enviado, con su tamaño y su hash (desde la biblioteca de
   * documentos del proyecto). */
  corpus?: { name: string; size: number; sha256: string }[];
  /** En una sugerencia sobre una sesión: lo que la sesión ya tenía. */
  session_corpus_files?: string[];
  started_by?: string | null;
  /** Modelo y parámetros registrados al iniciar la corrida (opcionales). */
  model_name?: string;
  model_parameters?: string;
  suggested?: number;
  accepted?: number;
  rejected?: number;
  user_changes?: number;
  rejected_items?: RejectedSuggestion[];
  rejected_truncated?: boolean;
};

export function enrichmentMetadata(
  metadata: Record<string, unknown> | null,
): EnrichmentMetadata | null {
  const value = metadata?.enrichment;
  return isPlainObject(value) && typeof value.run_id === "number"
    ? (value as unknown as EnrichmentMetadata)
    : null;
}
