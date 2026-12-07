// Dónde estaba el usuario dentro del editor de un proyecto.
//
// El editor se desmonta cada vez que se cambia de sección —ir a Métricas y
// volver—, y con él se iba todo: la pestaña, la clase elegida, las ramas
// abiertas del árbol. Volver obligaba a rehacer el camino desde la raíz.
//
// Va en `sessionStorage` y no en `localStorage` ni en el servidor: es la
// posición dentro de una sesión de trabajo, no una preferencia. Sobrevive a
// cambiar de sección y a recargar la pestaña, y se olvida al cerrarla, que es
// cuando deja de tener sentido volver al mismo lugar.

/** La posición guardada. Cada campo puede faltar: se completa con el default. */
export type EditorSnapshot = {
  subTab: string | null;
  classSearch: string;
  selectedClass: string | null;
  classTab: string | null;
  expandedClasses: string[];
  propertyKind: "object" | "data" | "annotation" | null;
  propertySearch: string;
  selectedProperty: string | null;
  expandedProperties: string[];
  individualSearch: string;
  selectedIndividual: string | null;
  selectedAxiom: string | null;
};

const EMPTY: EditorSnapshot = {
  subTab: null,
  classSearch: "",
  selectedClass: null,
  classTab: null,
  expandedClasses: [],
  propertyKind: null,
  propertySearch: "",
  selectedProperty: null,
  expandedProperties: [],
  individualSearch: "",
  selectedIndividual: null,
  selectedAxiom: null,
};

/** La clave, una por proyecto: cada uno recuerda su propio lugar. */
function storageKey(projectId: number) {
  return `ontoitera:editor:${projectId}`;
}

/** Un texto, o null si lo guardado no lo es. */
function asText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Una lista de textos, descartando lo que no lo sea. */
function asTexts(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Lee dónde había quedado el usuario en el editor de este proyecto.
 *
 * Lo guardado se valida campo por campo y no se confía en su forma: puede
 * venir de una versión anterior del editor, o haberlo tocado cualquiera desde
 * la consola. Un campo que no tiene la forma esperada vale su default, y el
 * resto se aprovecha.
 *
 * Que una IRI guardada ya no exista —la borró otro usuario, se cargó otro
 * archivo— no es asunto de acá: el editor resuelve cada selección contra la
 * ontología cargada y cae a "nada elegido".
 *
 * Args:
 *   projectId: el proyecto cuyo editor se abre.
 *
 * Returns:
 *   La posición guardada, o una vacía si no hay o no se puede leer.
 */
export function readEditorSnapshot(projectId: number): EditorSnapshot {
  try {
    const raw = window.sessionStorage.getItem(storageKey(projectId));
    if (!raw) return EMPTY;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return EMPTY;
    const fields = parsed as Record<string, unknown>;

    const propertyKind = fields.propertyKind;
    return {
      subTab: asText(fields.subTab),
      classSearch: asText(fields.classSearch) ?? "",
      selectedClass: asText(fields.selectedClass),
      classTab: asText(fields.classTab),
      expandedClasses: asTexts(fields.expandedClasses),
      propertyKind: propertyKind === "object" || propertyKind === "data" || propertyKind === "annotation" ? propertyKind : null,
      propertySearch: asText(fields.propertySearch) ?? "",
      selectedProperty: asText(fields.selectedProperty),
      expandedProperties: asTexts(fields.expandedProperties),
      individualSearch: asText(fields.individualSearch) ?? "",
      selectedIndividual: asText(fields.selectedIndividual),
      selectedAxiom: asText(fields.selectedAxiom),
    };
  } catch {
    // Sin almacenamiento —ventana privada, datos bloqueados— o con algo que
    // no es JSON: se abre como siempre, en la ficha y sin nada elegido.
    return EMPTY;
  }
}

/**
 * Guarda dónde está el usuario en el editor de este proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *   snapshot: la posición actual.
 */
export function writeEditorSnapshot(projectId: number, snapshot: EditorSnapshot) {
  try {
    window.sessionStorage.setItem(storageKey(projectId), JSON.stringify(snapshot));
  } catch {
    // Sin almacenamiento o con la cuota llena el editor anda igual: solo no
    // recuerda dónde estaba al volver.
  }
}
