// En qué pantalla estaba el usuario, para que recargar no lo saque de ahí.
//
// Lo abierto vivía solo en la memoria de la página, así que recargar volvía a la
// lista de proyectos. Lo de adentro del editor lo recuerda `editorSnapshot.ts`, y
// esto va con el mismo criterio: `sessionStorage`, porque es la posición de una
// sesión de trabajo y se olvida al cerrar la pestaña.
//
// Una clave por usuario: quien entra después en la misma pestaña no hereda lo
// que tenía abierto el anterior.

// `sessionStorage` guarda texto por pestaña y por sitio: sobrevive a recargar,
// no se comparte con otras pestañas y se borra al cerrar la pestaña. `import
// type` importa solo un tipo de TypeScript: no genera código al compilar.
import type { AppSection } from "./components/AppLayout";
import type { ProjectNav } from "./components/ProjectSidebar";

/** La pantalla guardada. */
export type NavigationSnapshot = {
  section: AppSection;
  projectId: number | null;
  projectNav: ProjectNav;
};

const START: NavigationSnapshot = { section: "projects", projectId: null, projectNav: "general" };

const SECTIONS: readonly string[] = ["projects", "create", "help", "settings"];

const PROJECT_NAVS: readonly string[] = [
  "general",
  "graph",
  "metrics",
  "editing",
  "audit",
  "enrichment",
  "help",
];

/** La clave, una por usuario. */
function storageKey(userId: number) {
  return `ontoitera:navigation:${userId}`;
}

/**
 * Lee en qué pantalla había quedado el usuario.
 *
 * Lo guardado se valida campo por campo, como en `readEditorSnapshot`. Que el
 * proyecto ya no sea accesible no es asunto de acá: lo resuelve quien tiene la
 * lista de proyectos.
 *
 * Args:
 *   userId: el usuario conectado.
 *
 * Returns:
 *   La pantalla guardada, o la de inicio si no hay o no se puede leer.
 */
export function readNavigationSnapshot(userId: number): NavigationSnapshot {
  try {
    const raw = window.sessionStorage.getItem(storageKey(userId));
    if (!raw) return START;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return START;
    const { section, projectId, projectNav } = parsed as Record<string, unknown>;

    return {
      section: typeof section === "string" && SECTIONS.includes(section) ? (section as AppSection) : START.section,
      projectId: typeof projectId === "number" ? projectId : null,
      projectNav:
        typeof projectNav === "string" && PROJECT_NAVS.includes(projectNav)
          ? (projectNav as ProjectNav)
          : START.projectNav,
    };
  } catch {
    // Sin almacenamiento o con algo que no es JSON: se abre en el inicio.
    return START;
  }
}

/**
 * Guarda en qué pantalla está el usuario.
 *
 * Args:
 *   userId: el usuario conectado.
 *   snapshot: la pantalla actual.
 */
export function writeNavigationSnapshot(userId: number, snapshot: NavigationSnapshot) {
  try {
    window.sessionStorage.setItem(storageKey(userId), JSON.stringify(snapshot));
  } catch {
    // Sin almacenamiento la aplicación anda igual: solo recarga en el inicio.
  }
}

/**
 * Olvida la pantalla guardada: cerrar sesión es terminar, no pausar.
 *
 * Args:
 *   userId: el usuario que sale.
 */
export function clearNavigationSnapshot(userId: number) {
  try {
    window.sessionStorage.removeItem(storageKey(userId));
  } catch {
    // Sin almacenamiento no había nada guardado.
  }
}
