/**
 * Proyectos, participantes y roles.
 *
 * Mismo criterio de sesión y CSRF que `auth/api/authApi.ts`, donde está
 * explicado: la sesión viaja en una cookie, y escribir exige pedir antes un
 * token.
 */

import { csrfFailureMessage, failureMessage, fetchServer } from "../../api/serverErrors";
import type { Rendering } from "../../ontology/rendering";
import type { EditingStatus } from "./editorApi";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** Alguien participando de un proyecto.
 *
 * `roles` son los códigos de sus roles en *este* proyecto: la misma persona
 * puede editar en uno y solo mirar en otro. `versions_approver` es aparte de
 * los roles, porque cerrar una versión congela el trabajo de todos.
 */
export type ProjectMember = {
  id: number;
  project_id: number;
  user_id: number;
  username: string;
  full_name: string;
  profile_image_url: string | null;
  roles: string[];
  versions_approver: boolean;
  join_date: string;
};

/** Invitación enviada que todavía no fue aceptada ni rechazada. */
export type ProjectInvitation = {
  id: number;
  project_id: number;
  project_name: string;
  user_id: number;
  username: string;
  full_name: string;
  profile_image_url: string | null;
  role_codes: string[];
  versions_approver: boolean;
  status: "pending";
};

/** Un proyecto con su equipo, tal como lo describe el backend. */
export type Project = {
  id: number;
  name: string;
  description: string;
  owner_id: number;
  owner_username: string;
  creation_date: string;
  members: ProjectMember[];
};

/** Un rol y los permisos que agrupa.
 *
 * Los define el backend y se siembran solos, así que la interfaz los ofrece sin
 * tenerlos escritos en ningún lado.
 */
export type ProjectRole = {
  id: number;
  code: string;
  name: string;
  description: string;
  permissions: string[];
};

/** Lee una cookie del navegador.
 *
 * Args:
 *   name: nombre de la cookie.
 *
 * Returns:
 *   Su valor ya decodificado, o cadena vacía si no está.
 */
function getCookie(name: string) {
  const cookie = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));

  return cookie ? decodeURIComponent(cookie.split("=")[1]) : "";
}

/** El token CSRF de esta sesión, pidiéndolo al backend si hace falta.
 *
 * Se llama antes de cada escritura. Ver `auth/api/authApi.ts` para por qué hace
 * falta y por qué las funciones que escriben son `async`.
 *
 * Returns:
 *   El token.
 *
 * Throws:
 *   Error si el backend no responde.
 */
async function ensureCsrfToken() {
  const response = await fetchServer(`${API_BASE_URL}/api/auth/csrf/`, {
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(await csrfFailureMessage(response));
  }

  const data = (await response.json()) as { csrfToken: string };
  return data.csrfToken || getCookie("csrftoken");
}

/** Hace un pedido y devuelve su JSON, convirtiendo los errores en excepciones.
 *
 * `fetch` no lanza excepción ante un 400 o un 500: devuelve una respuesta con
 * `ok` en false. Esto lo normaliza, así quien llama usa `try/catch` en vez de
 * revisar códigos.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   options: lo que acepta `fetch` (método, cuerpo, encabezados).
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
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    // Lleva el status: 403 y 404 significan que el proyecto ya no es
    // accesible (sacaron al usuario, o lo borraron), y quien llama decide qué
    // hacer con eso sin depender del texto del mensaje.
    const error: ApiError = new Error(failureMessage(data, response.status));
    error.status = response.status;
    throw error;
  }

  return data as T;
}

/** Error de la API que conserva el status HTTP de la respuesta. */
export type ApiError = Error & { status?: number };

/** GET/POST/PATCH/DELETE con CSRF ya resuelto, para las operaciones de escritura. */
async function writeJson<T>(path: string, method: string, body?: unknown) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<T>(path, {
    method,
    headers: { "X-CSRFToken": csrfToken },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Lo que cambia mientras alguien mira un proyecto, en una sola foto.
 *
 * Cada parte es un número o un estado barato: la pantalla lo compara con el que
 * tenía y recién si cambió pide lo suyo. Ver `useProjectPulse`.
 */
export type ProjectPulse = {
  ontology: {
    /** El .owl actual del proyecto, el mismo para todos. */
    file: string | null;
    /**
     * La ontología en uso, más allá de su nombre: si cambia el id es otra, y
     * si cambia solo `file`, se renombró. Null si no hay ninguna en uso; falta
     * con un backend anterior.
     */
    id?: number | null;
    /** Cambia con cada modificación de la ontología en memoria, guardada o
     * no. Vacío si el gateway no la tiene cargada; null si no responde. */
    token: string | null;
    /** Se mueve cuando alguien recalcula un razonador compartido, aunque la
     * ontología no cambie. Null si el gateway no responde. */
    reasoner: number | null;
    gateway_down: boolean;
  };
  lock: EditingStatus;
  /** El id de la última entrada del historial del proyecto. */
  history: { last_id: number | null };
  /** El id de la última medición de calidad guardada. Se mueve recién cuando
   * la medición de un guardado terminó, que es después de su entrada en el
   * historial. */
  quality: { last_id: number | null };
  /** Huella de las preguntas de competencia: cambia si se crea, edita o borra una. */
  questions: { token: string };
  /** Huella de las vistas de grafo guardadas del proyecto. */
  graph_views: { token: string };
  /** Huella de las invitaciones sin responder: cambia al invitar, y cuando
   * alguien acepta, rechaza o cancela. Falta con un backend anterior. */
  invitations?: { token: string };
  /** Huella de las ontologías del proyecto: cambia al crear, cargar,
   * renombrar, eliminar o recuperar cualquiera. Falta con un backend anterior. */
  ontologies?: { token: string };
  version: { id: number; label: string; finish_pending: boolean } | null;
};

/** El pulso del proyecto. Se consulta seguido, así que es barato. */
export async function fetchProjectPulse(projectId: number) {
  return requestJson<ProjectPulse>(`/api/projects/${projectId}/pulse/`);
}

/** Lo que cambia para quien mira fuera de un proyecto. Ver `useAccountPulse`. */
export type AccountPulse = {
  /** Una huella de todo lo que muestra la lista de proyectos: cambia si a uno
   * lo suman o lo sacan, y si en uno de los suyos cambia el nombre, la
   * descripción, quién participa o sus roles. */
  projects: { token: string };
  /** El aviso más nuevo y cuántos hay sin leer. */
  notifications: { latest_id: number | null; unread: number };
};

/** El pulso de la cuenta. Se consulta seguido, así que es barato. */
export async function fetchAccountPulse() {
  return requestJson<AccountPulse>("/api/projects/pulse/");
}

// Preferencias de visualizacion

/**
 * Con que nombre ve este usuario las entidades de este proyecto.
 *
 * Vive aca y no junto al hook que la consume porque es un endpoint de
 * proyectos: escribirla necesita el token CSRF, y eso lo resuelve `writeJson`.
 * Ninguna vista de la API esta exenta de CSRF, asi que un `fetch` a mano que no
 * mande el token se lleva un 403.
 */
export async function fetchDisplayPreference(projectId: number) {
  return requestJson<Rendering>(`/api/projects/${projectId}/display-preference/`);
}

/**
 * Guarda la preferencia. Es del usuario de la sesion, no se manda quien.
 *
 * Devuelve lo que quedo guardado, que puede no ser exactamente lo enviado: el
 * backend pasa `!` a la cadena vacia y descarta los repetidos.
 */
export async function saveDisplayPreference(projectId: number, rendering: Rendering) {
  return writeJson<Rendering>(
    `/api/projects/${projectId}/display-preference/`,
    "PUT",
    rendering,
  );
}

// Proyectos

/** Proyectos en los que el usuario participa (incluye los propios, porque el
 * owner siempre queda como miembro administrador al crear el proyecto). */
export async function fetchMyProjects() {
  const data = await requestJson<{ projects: Project[] }>("/api/projects/member-of/");
  return data.projects;
}

/** Participante que se suma junto con la creacion del proyecto. */
export type NewProjectMember = {
  user_id: number;
  role_codes: string[];
  versions_approver: boolean;
};

/** Crea el proyecto y, en la misma transaccion, suma a los participantes.
 * Si algun participante es invalido no se crea nada, en vez de dejar un
 * proyecto a medio armar. */
export function createProject(payload: {
  name: string;
  description: string;
  members?: NewProjectMember[];
  invite_members?: boolean;
}) {
  return writeJson<Project>("/api/projects/create/", "POST", payload);
}

/** Cambia nombre o descripción de un proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *   payload: los campos a cambiar. Los que no vengan quedan como estaban.
 *
 * Returns:
 *   El proyecto actualizado.
 */
export function updateProject(
  projectId: number,
  payload: { name?: string; description?: string },
) {
  return writeJson<Project>(`/api/projects/${projectId}/update/`, "PATCH", payload);
}

/** Borra un proyecto y sus ontologías.
 *
 * Solo lo puede borrar su dueño, y únicamente cuando ya no queda nadie más en
 * el equipo.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   `{ deleted: true }`.
 *
 * Throws:
 *   Error si quien pide no es el dueño o si todavía quedan participantes.
 */
export function deleteProject(projectId: number) {
  return writeJson<{ deleted: boolean }>(`/api/projects/${projectId}/delete/`, "DELETE");
}

// Miembros

export async function fetchProjectMembers(projectId: number) {
  const data = await requestJson<{ members: ProjectMember[] }>(
    `/api/projects/${projectId}/members/`,
  );
  return data.members;
}

/** Suma a alguien al proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *   payload: a quién, con qué roles, y si puede aprobar cierres de versión.
 *
 * Returns:
 *   La membresía creada.
 */
export function addProjectMember(
  projectId: number,
  payload: { user_id: number; role_codes?: string[]; versions_approver?: boolean },
) {
  return writeJson<ProjectMember>(`/api/projects/${projectId}/members/add/`, "POST", payload);
}

/** Envía una invitación; la membresía aparece recién cuando la aceptan. */
export function inviteProjectMember(
  projectId: number,
  payload: { user_id: number; role_codes?: string[]; versions_approver?: boolean },
) {
  return writeJson<ProjectInvitation>(`/api/projects/${projectId}/invitations/`, "POST", payload);
}

/** Lista las invitaciones que todavía esperan respuesta. */
export async function fetchPendingProjectInvitations(projectId: number) {
  const data = await requestJson<{ invitations: ProjectInvitation[] }>(
    `/api/projects/${projectId}/invitations/`,
  );
  return data.invitations;
}

/** Cancela una invitación pendiente y quita su notificación. */
export function cancelProjectInvitation(invitationId: number) {
  return writeJson<{ cancelled: boolean }>(
    `/api/projects/invitations/${invitationId}/cancel/`,
    "DELETE",
  );
}

/** Deja a un participante exactamente con esos roles.
 *
 * Reemplaza los que tenía, no los suma.
 *
 * Args:
 *   memberId: la membresía.
 *   roleCodes: los roles que le quedan.
 *
 * Returns:
 *   La membresía actualizada.
 *
 * Throws:
 *   Error al intentar quitarle el rol administrador al dueño.
 */
export function setMemberRoles(memberId: number, roleCodes: string[]) {
  return writeJson<ProjectMember>(`/api/projects/members/${memberId}/roles/`, "PATCH", {
    role_codes: roleCodes,
  });
}

/** Da o quita el privilegio de aprobar cierres de versión.
 *
 * Args:
 *   memberId: la membresía.
 *   versionsApprover: si puede aprobar.
 *
 * Returns:
 *   La membresía actualizada.
 */
export function setMemberVersionsApprover(memberId: number, versionsApprover: boolean) {
  return writeJson<ProjectMember>(
    `/api/projects/members/${memberId}/versions-approver/`,
    "PATCH",
    { versions_approver: versionsApprover },
  );
}

/** Saca a alguien del proyecto.
 *
 * Args:
 *   memberId: la membresía.
 *
 * Returns:
 *   `{ deleted: true }`.
 *
 * Throws:
 *   Error al intentar sacar al dueño.
 */
export function removeProjectMember(memberId: number) {
  return writeJson<{ deleted: boolean }>(
    `/api/projects/members/${memberId}/remove/`,
    "DELETE",
  );
}

// Roles

export async function fetchProjectRoles() {
  const data = await requestJson<{ roles: ProjectRole[] }>("/api/projects/roles/");
  return data.roles;
}

// Vistas de grafo

/** Un recorte guardado de la vista de grafo.
 *
 * Guarda los nodos que estaban en el lienzo, no las expansiones que se hicieron
 * para llegar a ellos: las aristas las reconstruye el backend, asi que la vista
 * no depende de por que camino se armo.
 *
 * `is_public` la comparte con todo el proyecto; una privada la ve solo quien la
 * creo.
 */
export type GraphView = {
  id: number;
  name: string;
  description: string;
  ontology_file: string;
  is_public: boolean;
  /** Si es la que abre al entrar *quien esta mirando*. La marca es de cada
   *  uno, asi que la misma vista viaja marcada para quien la eligio y sin
   *  marcar para el resto. Una privada tambien puede ser la propia. */
  is_default: boolean;
  owner_id: number | null;
  owner_display: string | null;
  /** Si la creo quien esta mirando: de eso depende poder cambiar con
   *  quien se comparte. */
  is_mine: boolean;
  /** Si quien esta mirando puede borrarla: la creo el, o administra el
   *  proyecto. Viene resuelto del backend para no ofrecer un boton que va a
   *  terminar en un 403. */
  can_delete: boolean;
  nodes: string[];
  hidden_node_kinds: string[];
  hidden_edge_kinds: string[];
  show_edge_labels: boolean;
  updated_at: string;
};

/** Las vistas de grafo que el usuario puede ver en un proyecto.
 *
 * Las publicas del proyecto mas las privadas propias.
 *
 * Args:
 *   projectId: el proyecto.
 *   ontologyFile: acota a una ontologia. Un recorte de pizza.owl no significa
 *     nada sobre go-basic.
 *
 * Returns:
 *   Las vistas, ordenadas por nombre.
 */
export async function fetchGraphViews(projectId: number, ontologyFile?: string) {
  const query = ontologyFile ? `?file=${encodeURIComponent(ontologyFile)}` : "";
  const data = await requestJson<{ views: GraphView[] }>(
    `/api/projects/${projectId}/graph-views/${query}`,
  );
  return data.views;
}

/** Guarda el lienzo actual como vista, nueva o pisando una existente.
 *
 * Args:
 *   projectId: el proyecto.
 *   payload: el nombre, sobre que ontologia se armo, las IRIs del lienzo, y los
 *     filtros de la pantalla. Con `id` se pisa una vista existente.
 *
 * Returns:
 *   La vista guardada.
 *
 * Throws:
 *   Error si falta el nombre, si el lienzo esta vacio, o si ya hay una vista
 *   publica con ese nombre en esa ontologia.
 */
export function saveGraphView(
  projectId: number,
  payload: {
    id?: number;
    name: string;
    description?: string;
    ontology_file: string;
    nodes: string[];
    is_public?: boolean;
    is_default?: boolean;
    hidden_node_kinds?: string[];
    hidden_edge_kinds?: string[];
    show_edge_labels?: boolean;
  },
) {
  return writeJson<GraphView>(
    `/api/projects/${projectId}/graph-views/save/`,
    "POST",
    payload,
  );
}

/** Abre una vista guardada: la vista y su grafo ya armado.
 *
 * Vienen juntos porque la pantalla necesita las dos cosas para dibujar.
 *
 * Args:
 *   viewId: la vista.
 *
 * Returns:
 *   La vista, el grafo, y `missing` con las IRIs que la ontologia ya no conoce
 *   —una vista sobrevive a que alguien borre una clase, pero conviene avisar
 *   que el lienzo quedo mas chico—.
 */
export function fetchGraphViewContent(viewId: number) {
  return requestJson<{
    view: GraphView;
    graph: { nodes: unknown[]; edges: unknown[] };
    missing: string[];
  }>(`/api/projects/graph-views/${viewId}/content/`);
}

/** Cambia con quien se comparte una vista, si es la predeterminada, o su recorte.
 *
 * Los tres campos son opcionales y lo que no se manda queda como esta, que es
 * lo que un PATCH significa. Cambiar de idea sobre con quien se comparte no
 * obliga a rearmar la vista y guardarla de nuevo.
 *
 * `nodes` esta para un caso puntual: cuando se abre una vista y la ontologia ya
 * no tiene alguno de sus nodos, la pantalla ofrece dejarla al dia con lo que
 * quedo. Se manda solo el recorte, sin tocar el nombre ni las marcas.
 *
 * Quien puede que cosa lo decide el backend: la predeterminada la mueve cada
 * uno para si mismo, la visibilidad solo quien la creo.
 *
 * Args:
 *   viewId: la vista.
 *   payload: lo que cambia. Lo que no va queda como esta.
 *
 * Returns:
 *   La vista ya guardada.
 */
export function updateGraphView(
  viewId: number,
  payload: { is_public?: boolean; is_default?: boolean; nodes?: string[] },
) {
  return writeJson<GraphView>(
    `/api/projects/graph-views/${viewId}/update/`,
    "PATCH",
    payload,
  );
}

/** Borra una vista guardada.
 *
 * Cualquiera del proyecto puede borrar una publica: son de todos. Una privada
 * solo la borra quien la creo.
 *
 * Args:
 *   viewId: la vista.
 *
 * Returns:
 *   `{ deleted: true }`.
 *
 * Throws:
 *   Error si no existe o no es visible para quien pide.
 */
export function deleteGraphView(viewId: number) {
  return writeJson<{ deleted: boolean }>(
    `/api/projects/graph-views/${viewId}/`,
    "DELETE",
  );
}

// Preguntas de competencia

/** Una pregunta que la ontología del proyecto tiene que poder responder. */
export type CompetencyQuestion = {
  id: number;
  text: string;
  /** El orden en que se listan y se exportan: el de alta. */
  position: number;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
};

/** Las preguntas de competencia del proyecto, en orden.
 *
 * Las ve cualquiera que participe del proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   `{ questions }`.
 */
export function fetchCompetencyQuestions(projectId: number) {
  return requestJson<{ questions: CompetencyQuestion[] }>(
    `/api/projects/${projectId}/competency-questions/`,
  );
}

/** Agrega una o varias preguntas al final de la lista.
 *
 * Es todo o nada: si una no sirve —vacía, demasiado larga o repetida— no se
 * agrega ninguna, y el error dice cuál.
 *
 * Args:
 *   projectId: el proyecto.
 *   questions: los textos, en el orden en que se escribieron.
 *
 * Returns:
 *   `{ questions }` con las creadas.
 */
export function createCompetencyQuestions(projectId: number, questions: string[]) {
  return writeJson<{ questions: CompetencyQuestion[] }>(
    `/api/projects/${projectId}/competency-questions/create/`,
    "POST",
    { questions },
  );
}

/** Cambia el texto de una pregunta.
 *
 * Args:
 *   projectId: el proyecto.
 *   questionId: la pregunta.
 *   text: el texto nuevo.
 *   previousText: el texto que había al empezar a editar. Si otra persona lo
 *     cambió mientras tanto, el backend contesta 409 en vez de pisarlo.
 *
 * Returns:
 *   La pregunta guardada.
 */
export function updateCompetencyQuestion(
  projectId: number,
  questionId: number,
  text: string,
  previousText: string,
) {
  return writeJson<CompetencyQuestion>(
    `/api/projects/${projectId}/competency-questions/${questionId}/`,
    "PATCH",
    { text, previous_text: previousText },
  );
}

/** Borra una pregunta.
 *
 * Args:
 *   projectId: el proyecto.
 *   questionId: la pregunta.
 *
 * Returns:
 *   `{ deleted: true }`.
 */
export function deleteCompetencyQuestion(projectId: number, questionId: number) {
  return writeJson<{ deleted: boolean }>(
    `/api/projects/${projectId}/competency-questions/${questionId}/`,
    "DELETE",
  );
}
