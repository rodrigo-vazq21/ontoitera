/**
 * El historial de un proyecto, el cierre de versiones y la restauración.
 *
 * Mismo criterio de sesión y CSRF que `auth/api/authApi.ts`, donde está
 * explicado.
 */
import { csrfFailureMessage, failureMessage, fetchServer } from "../../api/serverErrors";
import type { ProjectVersion } from "./qualityApi";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** Lee una cookie del navegador.
 *
 * Args:
 *   name: nombre de la cookie.
 *
 * Returns:
 *   Su valor ya decodificado, o cadena vacía si no está.
 */
function getCookie(name: string) {
  const cookie = document.cookie.split("; ").find((row) => row.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.split("=")[1]) : "";
}

/** El token CSRF de esta sesión. Ver `auth/api/authApi.ts`.
 *
 * Returns:
 *   El token.
 *
 * Throws:
 *   Error si el backend no responde.
 */
async function ensureCsrfToken() {
  const response = await fetchServer(`${API_BASE_URL}/api/auth/csrf/`, { credentials: "include" });
  if (!response.ok) throw new Error(await csrfFailureMessage(response));
  const data = (await response.json()) as { csrfToken: string };
  return data.csrfToken || getCookie("csrftoken");
}

/** Hace un pedido y devuelve su JSON, convirtiendo los errores en excepciones.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   options: lo que acepta `fetch`.
 *
 * Returns:
 *   El cuerpo ya parseado.
 *
 * Throws:
 *   Error con el mensaje del backend si la respuesta no fue exitosa.
 */
async function requestJson<T>(path: string, options: RequestInit = {}) {
  const response = await fetchServer(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Arrastra el `code` si vino: los mensajes del backend están solo en
    // español, y el código es lo que permite mostrar el motivo en inglés.
    const error: Error & { code?: string } = new Error(failureMessage(data, response.status));
    if (typeof data.code === "string") error.code = data.code;
    throw error;
  }
  return data as T;
}

/** Como `requestJson`, pero para los pedidos que escriben.
 *
 * Consigue el token CSRF antes, que es lo único que los distingue de una
 * lectura. Por eso es `async` y `requestJson` no.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   method: verbo HTTP.
 *   body: lo que va en el cuerpo, si va algo.
 *
 * Returns:
 *   El cuerpo de la respuesta ya parseado.
 *
 * Throws:
 *   Error con el mensaje del backend si la respuesta no fue exitosa.
 */
async function writeJson<T>(path: string, method = "POST", body?: unknown) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<T>(path, {
    method,
    headers: { "X-CSRFToken": csrfToken },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Un axioma que entró o salió en un guardado.
 *
 * Lleva las dos caras del cambio y sirven para cosas distintas:
 * `canonical_axiom` es qué *es* el axioma —su identidad, estable en el tiempo—
 * y `value` es cómo se veía cuando ocurrió. Volver a renderizarlo hoy daría los
 * nombres de hoy, así que la presentación se guarda tal como fue.
 */
export type HistoryChange = {
  /** Para pedir los cambios de una operación. Falta con un backend anterior. */
  id?: number;
  /** Cuántos cambios agrupa: solo una operación tiene —un cambio de espacio
   *  de nombres, una fusión—, y se ven aparte, con `fetchChangeChildren`. */
  children_count?: number;
  /** El tipo del axioma en OWL (`SubClassOf`), y cómo se llama en pantalla.
   *  Vacíos si el cambio no es un axioma o el backend es anterior. */
  axiom_type?: string;
  axiom_type_label?: string;
  change_type: "ADDED" | "MODIFIED" | "DELETED" | "RENAMED" | "MOVED" | "IMPORTED" | "MERGED";
  /** Un código: `OntologyClass`, `SubClassOf`. Para mostrar va `entity_type_label`. */
  entity_type: string;
  /** El nombre en pantalla: "Clase", "Relación de herencia". Falta en
   *  respuestas de un backend anterior a que existiera. */
  entity_type_label?: string;
  entity_name: string;
  /** El axioma en forma canonica: su identidad. Vacio si el cambio no es un axioma. */
  canonical_axiom: string;
  /** Como se presento el cambio cuando ocurrio. Cual lado era lo dice `change_type`. */
  value: Record<string, unknown> | null;
};

/** Una entrada del historial: algo que pasó en el proyecto.
 *
 * Puede ser un guardado —y entonces trae sus cambios de axiomas— o un evento
 * que no toca la ontología, como sumar a alguien al equipo.
 */
export type HistoryEntry = {
  /** El guardado anterior del mismo archivo. Solo en el detalle de un guardado,
   *  y null si es el primero. */
  previous_commit?: { entry_id: number; label: string } | null;
  /** El guardado siguiente del mismo archivo, o null si es el último. */
  next_commit?: { entry_id: number; label: string } | null;
  /** Cuántos guardados posteriores tiene el mismo archivo: lo que se deshace
   *  al restaurar este estado. */
  later_commits_count?: number;
  id: number;
  event_type: string;
  /** Etiqueta del evento ya traducida por el backend. */
  event_label: string;
  message: string;
  justification: string;
  recorded_at: string;
  user_id: number | null;
  username: string | null;
  /** Nombre completo, o el de usuario si no lo cargó. */
  user_display: string;
  /** Foto del usuario que realizó la acción, si configuró una. */
  user_profile_image_url: string | null;
  /** Id del guardado, que es por donde se lo restaura. */
  commit_id: number | null;
  /** Hash interno del guardado en git. No se muestra como tal. */
  commit_hash: string | null;
  /** Etiqueta del guardado (v0.2), que es como lo nombra el usuario. */
  commit_label: string | null;
  /**
   * De qué ontología es el guardado y cómo está hoy. Null si no es un guardado;
   * falta con un backend anterior.
   */
  ontology?: EntryOntology | null;
  /** La versión a la que pertenece: un guardado por su commit, un evento de
   *  versión por la que nombra, el resto por la fecha. Solo en la lista. */
  version?: { id: number; number: number; label: string } | null;
  target_type: string;
  target_id: string;
  metadata: Record<string, unknown> | null;
  /** Total real de cambios, aunque `changes` venga recortado. */
  changes_count: number;
  changes: HistoryChange[];
};

/** La ontología de un guardado: con qué nombre se guardó y cómo está hoy. */
export type EntryOntology = {
  /** Null si no se sabe de qué ontología es. */
  id: number | null;
  /** El nombre del archivo en ese guardado. */
  file_at_commit: string;
  /** El nombre de hoy, o el último que tuvo si se eliminó. */
  filename: string;
  /** Si ya no está en el proyecto: restaurar el guardado la recupera. */
  deleted: boolean;
};

/** Un tramo del historial, con el total para poder paginar. */
export type HistoryPage = {
  count: number;
  limit: number;
  offset: number;
  results: HistoryEntry[];
};

/** Los valores que de verdad aparecen en el historial de este proyecto.
 *
 * Los pide la barra de filtros para ofrecer solo lo que existe: un proyecto sin
 * restauraciones no tiene por qué ofrecer ese filtro.
 */
/** Una versión del proyecto, para separar el historial y filtrarlo. */
export type VersionSummary = {
  id: number;
  number: number;
  label: string;
  description: string;
  /** `open` en curso, `pending` con el cierre esperando aprobación, `closed` cerrada. */
  status: "open" | "pending" | "closed";
  /** La que está abierta: la del trabajo de ahora. */
  is_current: boolean;
  start_date: string;
  finish_date: string | null;
  requested_by: string | null;
  approved_by: string | null;
  /** Cuántos guardados tiene. */
  commits: number;
};

export type HistoryFilters = {
  event_types: { value: string; label: string; count: number }[];
  users: { id: number; username: string; display: string; count: number }[];
  /** De la más nueva a la más vieja. */
  versions: VersionSummary[];
  summary: {
    total: number;
    commits: number;
    project_events: number;
    /** Ediciones individuales de axiomas, que es lo que agrupa un commit. */
    changes: number;
  };
};

/** Los filtros con los que se pide el historial. Todos opcionales. */
export type HistoryQuery = {
  eventTypes?: string[];
  userId?: number | null;
  from?: string;
  to?: string;
  q?: string;
  /** El número de una versión: solo lo que pertenece a ella. */
  version?: number | null;
  limit?: number;
  offset?: number;
};

/** Arma la query string del historial, salteando lo que esté vacío.
 *
 * Mandar un filtro vacío no es lo mismo que no mandarlo: el backend lo
 * interpretaría como "coincide con la cadena vacía".
 *
 * Args:
 *   query: los filtros elegidos.
 *
 * Returns:
 *   Los parámetros listos para pegar a la URL.
 */
function historyParams(query: HistoryQuery) {
  const params = new URLSearchParams();
  (query.eventTypes ?? []).forEach((type) => params.append("event_type", type));
  if (query.userId) params.set("user_id", String(query.userId));
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.q) params.set("q", query.q);
  if (query.version !== undefined && query.version !== null) {
    params.set("version", String(query.version));
  }
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  return params.toString();
}

/** Un tramo del historial del proyecto, filtrado.
 *
 * Args:
 *   projectId: el proyecto.
 *   query: filtros y paginación.
 *
 * Returns:
 *   Las entradas del tramo y el total que hay con esos filtros.
 */
export function fetchProjectHistory(projectId: number, query: HistoryQuery = {}) {
  return requestJson<HistoryPage>(
    `/api/audit/projects/${projectId}/history/?${historyParams(query)}`,
  );
}

/** Una entrada del historial con *todos* sus cambios.
 *
 * El listado los recorta para no traer cientos por entrada; esto trae la
 * entrada completa, que es lo que muestra el detalle.
 *
 * Args:
 *   projectId: el proyecto.
 *   entryId: la entrada.
 *
 * Returns:
 *   La entrada con sus cambios enteros.
 */
export function fetchHistoryEntry(projectId: number, entryId: number) {
  return requestJson<HistoryEntry>(`/api/audit/projects/${projectId}/history/${entryId}/`);
}

/** Los cambios de una operación, una página por vez. */
export type ChangeChildren = {
  /** La operación: la fila que se ve en el evento. */
  change: HistoryChange;
  /** Cuántos coinciden con la búsqueda. */
  count: number;
  limit: number;
  offset: number;
  results: HistoryChange[];
};

/** Los cambios que forman una operación: los renombres de un cambio de
 *  espacio de nombres, los axiomas que movió una fusión.
 *
 * Args:
 *   projectId: el proyecto.
 *   entryId: el evento del historial.
 *   changeId: la fila de la operación.
 *   options: búsqueda y página.
 *
 * Returns:
 *   La operación y una página de sus cambios.
 */
export function fetchChangeChildren(
  projectId: number,
  entryId: number,
  changeId: number,
  options: { q?: string; limit?: number; offset?: number } = {},
) {
  const params = new URLSearchParams();
  if (options.q) params.set("q", options.q);
  if (options.limit) params.set("limit", String(options.limit));
  if (options.offset) params.set("offset", String(options.offset));
  const query = params.toString();
  return requestJson<ChangeChildren>(
    `/api/audit/projects/${projectId}/history/${entryId}/changes/${changeId}/${query ? `?${query}` : ""}`,
  );
}

/** Qué valores ofrecer en la barra de filtros de este proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   Los tipos de evento y las personas que aparecen en su historial.
 */
export function fetchHistoryFilters(projectId: number) {
  return requestJson<HistoryFilters>(`/api/audit/projects/${projectId}/history/filters/`);
}

/** Justifica un evento entero. Un commit se justifica completo, no por cambio. */
export function updateJustification(
  projectId: number,
  entryId: number,
  justification: string,
) {
  return writeJson<HistoryEntry>(
    `/api/audit/projects/${projectId}/history/${entryId}/justification/`,
    "PATCH",
    { justification },
  );
}

/** URL del CSV con el historial filtrado. La descarga la hace el navegador. */
export function historyExportUrl(projectId: number, query: HistoryQuery = {}) {
  return `${API_BASE_URL}/api/audit/projects/${projectId}/history/export/?${historyParams(query)}`;
}

// Cierre de version. El backend responde 409 si otro ya resolvio la solicitud.

/** Pide cerrar una versión.
 *
 * Lo puede pedir cualquiera del equipo. Si quien pide además es aprobador, el
 * cierre se resuelve en el acto.
 *
 * Args:
 *   versionId: la versión.
 *
 * Returns:
 *   La versión y si quedó cerrada.
 *
 * Throws:
 *   Error si hay alguien editando o si quedan cambios sin guardar.
 */
export function requestVersionFinish(versionId: number, justification = "") {
  // La justificación es opcional y queda en la entrada de la auditoría.
  return writeJson<ProjectVersion>(
    `/api/versioning/versions/${versionId}/request-finish/`,
    "POST",
    { justification },
  );
}

/** Aprueba un cierre pendiente: congela la versión y abre la siguiente.
 *
 * Args:
 *   versionId: la versión.
 *
 * Returns:
 *   La versión ya cerrada.
 *
 * Throws:
 *   Error si falta el privilegio, o si otra persona ya resolvió la solicitud.
 */
export function approveVersionFinish(versionId: number, justification = "") {
  return writeJson<ProjectVersion>(
    `/api/versioning/versions/${versionId}/approve-finish/`,
    "POST",
    { justification },
  );
}

/** Rechaza un cierre pendiente: la versión vuelve a quedar editable.
 *
 * Args:
 *   versionId: la versión.
 *
 * Returns:
 *   La versión.
 *
 * Throws:
 *   Error si falta el privilegio, o si otra persona ya resolvió la solicitud.
 */
export function rejectVersionFinish(versionId: number, justification = "") {
  return writeJson<ProjectVersion>(
    `/api/versioning/versions/${versionId}/reject-finish/`,
    "POST",
    { justification },
  );
}


/** Un axioma del diff, con la misma forma que el listado del editor. */
export type DiffRow = {
  typeId: string;
  editor: string;
  logic: string;
  manchester: string;
  /** El mismo axioma con las IRIs enteras. Solo cuando el diff sale de
   *  comparar archivos; armado desde la auditoría, `manchester` ya las trae. */
  manchesterIris?: string;
  canonical?: string;
  subject?: string;
  subjectKind?: string;
  /** Sujeto, relación y objeto, como los muestra la auditoría. */
  sro?: unknown;
};

/** Un cambio de la cabecera que se deshace al restaurar: de cómo está a cómo estaba. */
export type RevertHeaderRow = { kind: string; before: string; after: string };

/** Un tramo de lo que cambiaria al restaurar un estado anterior.
 *
 * Los totales son los reales y no cambian al buscar: son lo que de verdad va a
 * pasar. `*_matched` es cuantas filas encontro la busqueda, y `added`/`removed`
 * son las de la pagina pedida.
 */
/** Una entidad que cambia de nombre al restaurar. */
export type RevertRename = { old_iri: string; new_iri: string };

/** Varios renombres que, juntos, mudan entidades de un espacio de nombres a otro. */
export type RevertRenameGroup = {
  old_namespace: string;
  new_namespace: string;
  /** Cuántas entidades se mudan. */
  count: number;
};

export type RevertDiff = {
  added_total: number;
  removed_total: number;
  /** Cuántas entidades se renombran en total, agrupadas o sueltas. No cambia al buscar. */
  renames_total: number;
  added_matched: number;
  removed_matched: number;
  /** Cuántos renombres sueltos pasan el filtro. */
  renames_matched: number;
  added: DiffRow[];
  removed: DiffRow[];
  /**
   * Los renombres sueltos de esta página, que **se aplican despues** de las
   * altas y bajas.
   *
   * No son axiomas sino substituciones sobre todos los que mencionan la
   * entidad. El orden importa: al reves, una entidad renombrada podria chocar
   * con otra que todavia no se quito.
   */
  renames?: RevertRename[];
  /** Los cambios de espacio de nombres, calculados sobre todos los renombres. */
  rename_groups?: RevertRenameGroup[];
  /** Lo que cambia en la cabecera: IRI, prefijos, imports, anotaciones. */
  header?: RevertHeaderRow[];
  offset: number;
  limit: number;
  query: string;
};

/**
 * Que cambiaria al restaurar ese guardado, sin tocar nada.
 *
 * Se lee con `git show`, asi que abrir la confirmacion no altera el proyecto:
 * si el usuario cancela, no paso nada.
 *
 * `withDiff` en false devuelve solo que archivos entran, que es inmediato. El
 * diff puede costar segundos, asi que se pide aparte.
 *
 * El detalle esta completo del lado del servidor: `page` elige que tramo viaja
 * y `q` filtra. Los totales que vuelven son siempre los reales, asi que la
 * pantalla puede decir cuanto se va a mover aunque muestre unas pocas filas.
 */
export async function previewRevert(
  commitId: number,
  scope: "file" | "all" = "file",
  withDiff = true,
  page: { q?: string; offset?: number; limit?: number } = {},
) {
  const params = new URLSearchParams({
    scope,
    diff: withDiff ? "1" : "0",
  });
  if (page.q) params.set("q", page.q);
  if (page.offset) params.set("offset", String(page.offset));
  if (page.limit) params.set("limit", String(page.limit));

  return requestJson<RevertPreview>(
    `/api/versioning/commits/${commitId}/revert/preview/?${params}`,
  );
}

/**
 * Restaura ese estado con un commit nuevo.
 *
 * No devuelve al guardado viejo: crea uno nuevo con su contenido. La historia
 * no se toca, asi que los tags y la auditoria anteriores siguen siendo ciertos.
 */
export async function revertToCommit(
  commitId: number,
  scope: "file" | "all" = "file",
  description = "",
  filename?: string,
) {
  return writeJson<{ commit: { label: string } | null; diff: RevertDiff }>(
    `/api/versioning/commits/${commitId}/revert/`,
    "POST",
    { scope, description, ...(filename ? { filename } : {}) },
  );
}

/** Lo que dice la vista previa de una restauración. */
export type RevertPreview = {
  label: string;
  paths: string[];
  diff: RevertDiff | null;
  /**
   * Si la ontología de ese guardado se eliminó: restaurarlo la recupera, con
   * el nombre que tenía salvo que hoy lo use otra. Null si sigue en el proyecto.
   */
  recovery?: { filename: string; name_taken: boolean } | null;
  /** Si ese guardado es una eliminación: se vuelve al estado de antes. */
  before_deletion?: boolean;
};

/** Un axioma que entró o salió, dentro del guardado que lo agrupa. */
export type EntityChange = {
  change_type: string;
  entity_type: string;
  /**
   * El texto tal como se presentó cuando ocurrió.
   *
   * Puede traer IRIs enteras entre ángulos —una anotación las escribe así— y
   * nombres resueltos con las etiquetas de ese momento. La pantalla lo acorta
   * al modo de nombre que eligió quien mira.
   */
  manchester: string;
  /** El axioma con las IRIs enteras. Es de donde salen los nombres a mostrar. */
  canonical_axiom: string;
  axiom_type: string;
  /**
   * Los dos nombres de un renombre. Vacios en cualquier otro cambio.
   *
   * Un renombre no tiene axioma que mostrar: no describe uno, describe una
   * substitucion sobre todos los que mencionan la entidad.
   */
  old_iri: string;
  new_iri: string;
  /** Lo que sigue falta con un backend anterior. */
  id?: number;
  entity_name?: string;
  /** Los nombres del tipo de cambio, los mismos de la tabla de la auditoría. */
  axiom_type_label?: string;
  entity_type_label?: string;
  /** El valor entero, para dibujarlo con las palabras de la auditoría. */
  value?: Record<string, unknown> | null;
  /** La operación de la que fue parte, si quedó suelta: `NamespaceChange`. */
  operation?: string;
};

/** Un guardado, con los cambios que le tocaron a la entidad. */
export type EntityHistoryEntry = {
  history_id: number;
  recorded_at: string;
  user_display: string;
  event_type: string;
  event_label: string;
  message: string;
  /** Lo que escribió quien guardó; vacío si no escribió nada. Falta con un
   *  backend anterior. */
  justification?: string;
  commit_label: string;
  commit_id: number | null;
  /** Los prefijos del documento al guardar; null en las entradas de antes. */
  document?: { prefixes: Record<string, string>; ontology_iri: string } | null;
  /** Cuántos cambios tiene en total, aunque `changes` venga recortado. */
  changes_count: number;
  changes: EntityChange[];
};

export type EntityHistoryPage = {
  iri: string;
  /** Cuántos guardados hay en total. La paginación es sobre guardados. */
  count: number;
  limit: number;
  offset: number;
  results: EntityHistoryEntry[];
};

/** Un tramo de los cambios de un guardado. */
export type EntityChangesPage = {
  iri: string;
  history_id: number;
  count: number;
  limit: number;
  offset: number;
  results: EntityChange[];
};

/** Qué le fue pasando a una entidad, agrupado por guardado.
 *
 * Es la auditoría leída al revés: en vez de "qué cambió este guardado", "qué
 * cambió esta clase". Sale de la misma tabla, sin recalcular nada.
 *
 * Args:
 *   projectId: el proyecto.
 *   iri: la IRI entera de la entidad.
 *   limit: cuántos guardados traer.
 *   offset: desde cuál.
 *
 * Returns:
 *   Los guardados, del más nuevo al más viejo, con el total real.
 */
export function fetchEntityHistory(
  projectId: number,
  iri: string,
  limit?: number,
  offset?: number,
) {
  const params = new URLSearchParams({ iri });
  if (limit) params.set("limit", String(limit));
  if (offset) params.set("offset", String(offset));
  return requestJson<EntityHistoryPage>(
    `/api/audit/projects/${projectId}/entity-history/?${params}`,
  );
}

/** Los cambios de un guardado, de a tramos.
 *
 * Hace falta porque un guardado puede tener muchísimos: una restauración deja
 * en uno solo todos los axiomas que movió.
 *
 * Args:
 *   projectId: el proyecto.
 *   iri: la entidad.
 *   historyId: el guardado.
 *   offset: desde cuál seguir.
 *
 * Returns:
 *   El tramo pedido, con el total real del guardado.
 */
export function fetchEntityChanges(
  projectId: number,
  iri: string,
  historyId: number,
  offset: number,
) {
  const params = new URLSearchParams({
    iri,
    history_id: String(historyId),
    offset: String(offset),
  });
  return requestJson<EntityChangesPage>(
    `/api/audit/projects/${projectId}/entity-history/?${params}`,
  );
}
