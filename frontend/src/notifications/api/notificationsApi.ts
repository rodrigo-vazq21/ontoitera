/**
 * Los avisos dirigidos al usuario conectado.
 *
 * Mismo criterio de sesión y CSRF que `auth/api/authApi.ts`, donde está
 * explicado: la sesión viaja en una cookie, y escribir exige pedir antes un
 * token.
 */

import { csrfFailureMessage, fetchServer } from "../../api/serverErrors";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** Un aviso, tal como lo describe el backend.
 *
 * `alert` dice si además de figurar en la lista tiene que aparecer como alerta
 * visible; lo decidió el backend al crearla, según las preferencias de la
 * persona. `entity_type` y `entity_id` son a qué lleva al hacer clic.
 */
export type NotificationItem = {
  id: number;
  notification_type: string;
  message: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown> | null;
  alert: boolean;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
  actor: string | null;
};

/** La lista de avisos más el total sin leer, que alimenta el contador. */
export type NotificationsListResponse = {
  results: NotificationItem[];
  unread_count: number;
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
    const message = typeof data.error === "string" ? data.error : "Error de notificaciones";
    // Con el status, para distinguir un 404 sin depender del texto.
    const error: ApiError = new Error(message);
    error.status = response.status;
    throw error;
  }

  return data as T;
}

/** Error de la API que conserva el status HTTP de la respuesta. */
export type ApiError = Error & { status?: number };

/** Los avisos del usuario conectado, del más nuevo al más viejo.
 *
 * Returns:
 *   La lista y el total sin leer.
 */
export function fetchNotifications() {
  return requestJson<NotificationsListResponse>("/api/notifications/");
}

/** Marca un aviso como leído.
 *
 * Args:
 *   id: el aviso.
 *
 * Returns:
 *   `{ ok: true }`.
 *
 * Throws:
 *   Error si no existe, no es del usuario, o ya estaba leído.
 */
export async function markNotificationRead(id: number) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<{ ok: boolean }>(`/api/notifications/${id}/read/`, {
    method: "POST",
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Marca como leídos todos los avisos pendientes.
 *
 * Returns:
 *   `{ ok: true }` y cuántos cambiaron de estado.
 */
export async function markAllNotificationsRead() {
  const csrfToken = await ensureCsrfToken();

  return requestJson<{ ok: boolean; updated: number }>("/api/notifications/read-all/", {
    method: "POST",
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Borra un aviso.
 *
 * Args:
 *   id: el aviso.
 *
 * Returns:
 *   `{ ok: true }`.
 *
 * Throws:
 *   Error si no existe o no es del usuario.
 */
export async function deleteNotification(id: number) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<{ ok: boolean }>(`/api/notifications/${id}/`, {
    method: "DELETE",
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Acepta o rechaza una invitación de proyecto recibida en una notificación. */
export async function respondToProjectInvitation(
  invitationId: number,
  response: "accept" | "decline",
) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<{ accepted?: boolean; declined?: boolean }>(
    `/api/projects/invitations/${invitationId}/${response}/`,
    { method: "POST", headers: { "X-CSRFToken": csrfToken } },
  );
}
