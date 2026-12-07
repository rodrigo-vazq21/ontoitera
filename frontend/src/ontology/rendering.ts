// "Mostrar como": con qué texto se nombra cada entidad.
//
// Vive acá y no en una pantalla porque lo usan el editor, el grafo y el
// desplegable de los dos. Quien resuelve los nombres es el gateway
// (`EntityRendering`); acá están la forma de la configuración y las
// operaciones del desplegable sobre ella.

/**
 * Los cuatro modos de Protégé.
 *
 * - `short`: el final de la IRI.
 * - `prefixed`: `pizza:Margherita`.
 * - `annotation`: el valor de una propiedad de anotación, la primera de la
 *   lista que tenga uno en un idioma aceptado.
 * - `prefixed_annotation`: lo mismo, con el prefijo de la entidad adelante.
 */
export type RenderMode = "short" | "prefixed" | "annotation" | "prefixed_annotation";

/**
 * Una propiedad de anotación y en qué idiomas se la acepta, en orden.
 *
 * La cadena vacía son los valores sin marca de idioma —lo que Protégé escribe
 * `!`—, y una lista vacía acepta cualquier idioma. Las marcas se guardan como
 * se escribieron (`es-ES`); al comparar no importan las mayúsculas.
 */
export type RenderingAnnotation = { iri: string; languages: string[] };

/** La preferencia entera, como la guarda el backend. */
export type Rendering = { mode: RenderMode; annotations: RenderingAnnotation[] };

export const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
export const SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel";

/**
 * El orden de idiomas con que arranca toda propiedad, el de Protégé.
 *
 * Protégé lo arma con el idioma del sistema, su variante regional, los valores
 * sin idioma y el inglés. Acá el idioma es el de la interfaz. Después se edita
 * en "Personalizar…".
 */
export const DEFAULT_LANGUAGES: readonly string[] = ["es", "es-ES", "", "en"];

/** Lo que ve quien nunca eligió: el nombre corto, con las propiedades de Protégé de reserva. */
export const DEFAULT_RENDERING: Rendering = {
  mode: "short",
  annotations: [
    { iri: RDFS_LABEL, languages: [...DEFAULT_LANGUAGES] },
    { iri: SKOS_PREF_LABEL, languages: [...DEFAULT_LANGUAGES] },
  ],
};

/**
 * Si dos listas de idiomas son la misma, sin mirar mayúsculas.
 *
 * Args:
 *   a: una lista.
 *   b: la otra.
 *
 * Returns:
 *   true si tienen los mismos códigos en el mismo orden.
 */
export function sameLanguages(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((code, i) => code.toLowerCase() === b[i].toLowerCase());
}

/** Una propiedad de anotación que la ontología usa, con cuántos valores tiene por idioma. */
export type RenderingProperty = {
  iri: string;
  /** Con prefijo: `rdfs:label`, `skos:prefLabel`. */
  name: string;
  /** Cuántos valores de texto tiene en total. */
  count: number;
  languages: { code: string; count: number }[];
};

/** Lo que la ontología ofrece para nombrar. */
export type RenderingOptions = {
  /** `rdfs:label` y `skos:prefLabel` primero, aunque no se usen; el resto por nombre. */
  properties: RenderingProperty[];
  /** Nombre del prefijo, con sus dos puntos, a su espacio de nombres. */
  prefixes: Record<string, string>;
};

/**
 * La misma configuración con `iri` como primera propiedad.
 *
 * Es lo que hacen los atajos del desplegable: la elegida pasa adelante y el
 * resto queda detrás, como reserva, en el orden que tenía.
 *
 * Args:
 *   rendering: la configuración actual.
 *   iri: la propiedad que pasa a ser la primera.
 *   languages: sus idiomas. Sin decirlo conserva los que tenía; si es nueva,
 *     arranca con el orden por defecto, como toda propiedad nueva.
 *
 * Returns:
 *   Una configuración nueva, en modo por anotación.
 */
export function withFirstAnnotation(
  rendering: Rendering,
  iri: string,
  languages?: string[],
): Rendering {
  const previous = rendering.annotations.find((annotation) => annotation.iri === iri);
  const rest = rendering.annotations.filter((annotation) => annotation.iri !== iri);
  const resolvedLanguages = languages ?? previous?.languages ?? DEFAULT_LANGUAGES;
  return {
    mode: "annotation",
    annotations: [{ iri, languages: [...resolvedLanguages] }, ...rest],
  };
}

/**
 * Los idiomas como se escriben en el campo: `pt, !, en`.
 *
 * Args:
 *   languages: los códigos; la cadena vacía es "sin idioma".
 *
 * Returns:
 *   El texto, con `!` en lugar de la cadena vacía, como en Protégé.
 */
export function languagesToText(languages: string[]): string {
  return languages.map((code) => code || "!").join(", ");
}

/**
 * El camino inverso: del texto del campo a la lista.
 *
 * Args:
 *   text: códigos separados por comas o espacios; `!` es "sin idioma".
 *
 * Returns:
 *   Los códigos como se escribieron, en el orden escrito y sin repetir: dos que
 *   solo difieren en mayúsculas son el mismo.
 */
export function textToLanguages(text: string): string[] {
  const codes: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    if (!raw) continue;
    const code = raw === "!" ? "" : raw;
    if (!codes.some((seen) => seen.toLowerCase() === code.toLowerCase())) {
      codes.push(code);
    }
  }
  return codes;
}

/** Los códigos que no son una marca de idioma válida, para avisarlos antes de guardar. */
export function invalidLanguages(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .filter((raw) => raw && raw !== "!" && !/^[A-Za-z0-9-]{1,32}$/.test(raw));
}

/** Quien nombra los idiomas, uno por idioma de la interfaz; null si el navegador no sabe. */
const languageNamers = new Map<string, Intl.DisplayNames | null>();

function languageNamer(locale: string) {
  if (!languageNamers.has(locale)) {
    let namer: Intl.DisplayNames | null;
    try {
      namer = new Intl.DisplayNames([locale], { type: "language" });
    } catch {
      namer = null;
    }
    languageNamers.set(locale, namer);
  }
  return languageNamers.get(locale) ?? null;
}

/**
 * El nombre de un idioma, a partir de su código, en el idioma de la interfaz.
 *
 * El archivo trae códigos (`pt`, `es`), y la pantalla tiene que mostrar
 * "Portugués". Lo traduce el propio navegador; si el código no es válido, se
 * muestra tal cual en vez de romper.
 *
 * Args:
 *   code: código de idioma del archivo, por ejemplo `pt`.
 *   locale: el idioma de la interfaz, en el que se nombra; por defecto español.
 *   noLanguage: cómo se dice "sin idioma" en ese idioma.
 *
 * Returns:
 *   El nombre del idioma, `noLanguage` para la cadena vacía, o el código si no
 *   se pudo traducir.
 */
export function languageName(code: string, locale = "es", noLanguage = "Sin idioma"): string {
  if (!code) {
    return noLanguage;
  }
  let name = code;
  try {
    name = languageNamer(locale)?.of(code) ?? code;
  } catch {
    // Un código que no sea BCP-47 hace tirar a `of`.
  }
  return name.charAt(0).toUpperCase() + name.slice(1);
}
