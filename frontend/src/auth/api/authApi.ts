/**
 * Todo lo que la aplicación le pide al backend sobre sesiones y cuentas.
 *
 * Los módulos de API son la única parte del frontend que sabe que existe un
 * servidor: los componentes llaman estas funciones y reciben datos ya
 * verificados. Si un endpoint cambia, se toca acá y en ningún otro lado.
 *
 * Dos cosas que se repiten en todos los módulos de API y conviene entender una
 * sola vez:
 *
 * **La sesión viaja en una cookie.** Por eso cada `fetch` lleva
 * `credentials: "include"`: sin eso el navegador no manda la cookie y el
 * backend responde 401 aunque haya sesión abierta.
 *
 * **Escribir exige un token CSRF.** Django rechaza cualquier POST, PATCH o
 * DELETE que no lo traiga. Es una defensa contra que otro sitio haga pedidos en
 * nombre del usuario aprovechando su cookie. Por eso las funciones que escriben
 * son `async` y arrancan pidiendo el token; las que solo leen, no.
 */

// En desarrollo se utiliza una URL relativa para que las solicitudes pasen por el
// proxy de Vite. De esta forma, el navegador las considera de mismo origen y las
// cookies (incluida la de CSRF) se manejan correctamente.
//
// En producción el servidor de Vite no existe, por lo que VITE_API_URL debe
// apuntar a la URL pública del backend.
import { csrfFailureMessage, fetchServer } from "../../api/serverErrors";

// **Promesas.** `fetch` no devuelve la respuesta sino una promesa: un objeto
// que representa una operación en curso y que se resuelve con su resultado o se
// rechaza con un error. `await` suspende la función hasta que se resuelve, y un
// rechazo se convierte en una excepción. Una función `async` devuelve siempre
// una promesa. También se puede encadenar con `.then()` para el resultado,
// `.catch()` para el error y `.finally()` para lo que corre en ambos casos.
//
// **Genéricos.** En `requestJson<T>`, `T` es un parámetro de tipo: quien llama
// indica qué forma tiene la respuesta, y TypeScript lo verifica en el código.
// Solo existe al compilar: en ejecución no se valida nada, y `data as T` le
// indica al compilador que confíe en ese tipo.
//
// `import.meta.env` son las variables de entorno que Vite reemplaza al
// compilar.
const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** El usuario conectado, tal como lo describe el backend.
 *
 * `permissions` son los permisos globales de Django, no los del proyecto: esos
 * dependen del rol que la persona tenga en cada uno.
 */
export type AuthUser = {
  id: number;
  username: string;
  email: string;
  /** El email nuevo que falta confirmar, o vacío. Hasta entonces vale `email`. */
  pending_email: string;
  full_name: string;
  is_staff: boolean;
  is_superuser: boolean;
  permissions: string[];
  language: "es" | "en";
  text_size: "small" | "medium" | "large";
  theme: "system" | "light" | "dark";
  email_notifications_enabled: boolean;
  profile_image_url: string | null;
};

/** Si hay alguien conectado, y quién. */
export type AuthSession = {
  authenticated: boolean;
  user: AuthUser | null;
};

/** El registro quedó creado, pero todavía no puede iniciar sesión. */
export type PendingEmailVerification = {
  verification_required: true;
  username: string;
};

/** Lo que hace falta para entrar. */
type LoginPayload = {
  username: string;
  password: string;
};

/** Lo de entrar, más lo que pide el alta de una cuenta nueva. */
export type RegisterPayload = LoginPayload & {
  password_confirm: string;
  email: string;
  full_name: string;
  /** El idioma en que se está viendo la pantalla: queda como preferencia de la
   *  cuenta, y en él sale el correo con el código. */
  language?: "es" | "en";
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
 * Se llama antes de cada escritura. El backend lo devuelve en el cuerpo y
 * además lo deja en una cookie; se prefiere el del cuerpo y la cookie queda de
 * respaldo.
 *
 * Returns:
 *   El token.
 *
 * Throws:
 *   Error si el backend no responde: sin token no se puede escribir nada.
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

/** Un pedido que el backend rechazó.
 *
 * `code` distingue los casos en que la pantalla hace algo más que mostrar el
 * mensaje, como pedir el código de una cuenta sin verificar.
 */
export class AuthRequestError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** Hace un pedido y devuelve su JSON, convirtiendo los errores en excepciones.
 *
 * `fetch` no lanza excepción ante un 400 o un 500: devuelve una respuesta con
 * `ok` en false. Esta función normaliza eso, así quien llama puede usar
 * `try/catch` y no revisar códigos.
 *
 * El `<T>` es el tipo de lo que se espera recibir. TypeScript no lo verifica en
 * tiempo de ejecución —el backend podría mandar otra cosa—, pero sirve para que
 * el editor sepa qué campos tiene la respuesta.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   options: lo que acepta `fetch` (método, cuerpo, encabezados).
 *
 * Returns:
 *   El cuerpo ya parseado.
 *
 * Throws:
 *   AuthRequestError con el mensaje del backend si la respuesta no fue exitosa.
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
    const message = typeof data.error === "string" ? data.error : "Error de autenticacion";
    throw new AuthRequestError(message, typeof data.code === "string" ? data.code : "");
  }

  return data as T;
}

/** Quién está conectado.
 *
 * Es lo primero que consulta la aplicación al abrir, para decidir si mostrar la
 * pantalla de acceso o el contenido.
 *
 * Returns:
 *   La sesión, con `authenticated` en false si no hay nadie.
 */
export function getSession() {
  return requestJson<AuthSession>("/api/auth/session/");
}

/** Abre sesión.
 *
 * Args:
 *   payload: usuario y contraseña.
 *
 * Returns:
 *   La sesión ya abierta, con los datos del usuario.
 *
 * Throws:
 *   Error si las credenciales no son válidas. Con `code` en
 *   "email_not_verified" si la cuenta todavía no verificó su email.
 */
export async function loginUser(payload: LoginPayload) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<AuthSession>("/api/auth/login/", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "X-CSRFToken": csrfToken,
    },
  });
}

/** Crea una cuenta inactiva y envía el código de verificación por email.
 *
 * Args:
 *   payload: credenciales, repetición de la contraseña, email y nombre.
 *
 * Returns:
 *   La cuenta pendiente y el username que debe acompañar al código.
 *
 * Throws:
 *   Error si faltan datos, si las contraseñas no coinciden, si la nueva no pasa
 *   las reglas, o si el nombre de usuario ya existe.
 */
export async function registerUser(payload: RegisterPayload) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<PendingEmailVerification>("/api/auth/register/", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "X-CSRFToken": csrfToken,
    },
  });
}

/** Verifica el código y abre la sesión de la cuenta activada. */
export async function verifyEmail(username: string, code: string) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<AuthSession>("/api/auth/verify-email/", {
    method: "POST",
    body: JSON.stringify({ username, code }),
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Pide un código nuevo para una cuenta todavía inactiva. */
export async function resendEmailVerification(username: string) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<{ ok: boolean }>("/api/auth/verify-email/resend/", {
    method: "POST",
    body: JSON.stringify({ username }),
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Solicita el código de recuperación. La respuesta no confirma si el email existe. */
export async function requestPasswordReset(email: string) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<{ ok: boolean; message: string }>("/api/auth/forgot-password/", {
    method: "POST",
    body: JSON.stringify({ email }),
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Valida el código y establece la contraseña nueva en una única operación. */
export async function resetPasswordWithCode(payload: {
  email: string;
  code: string;
  newPassword: string;
}) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<{ ok: boolean }>("/api/auth/reset-password/", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "X-CSRFToken": csrfToken },
  });
}

/** Un usuario en un listado, con lo justo para identificarlo y elegirlo.
 *
 * El username funciona como último recurso cuando la persona todavía no cargó
 * nombre ni email. La foto es opcional y sirve para reconocerla en el equipo.
 */
export type UserSearchResult = {
  id: number;
  username: string;
  full_name: string;
  email: string;
  profile_image_url: string | null;
};

/** Busca usuarios activos del sistema.
 *
 * Sin `search` devuelve colaboradores anteriores; con texto busca globalmente
 * por nombre real, email o nombre de usuario. El backend limita la cantidad en
 * ambos casos para que el selector no cargue el padrón completo. */
export async function searchUsers(search = "") {
  const query = search ? `?search=${encodeURIComponent(search)}` : "";
  const data = await requestJson<{ users: UserSearchResult[] }>(`/api/auth/users/${query}`);
  return data.users;
}

/** Cierra la sesión.
 *
 * Returns:
 *   La sesión ya cerrada. Responde bien aunque no hubiera ninguna abierta: el
 *   resultado buscado ya se cumple.
 */
export async function logoutUser() {
  const csrfToken = await ensureCsrfToken();

  return requestJson<AuthSession>("/api/auth/logout/", {
    method: "POST",
    body: JSON.stringify({}),
    headers: {
      "X-CSRFToken": csrfToken,
    },
  });
}

/** Actualiza el perfil y las preferencias. Devuelve el usuario ya actualizado.
 *
 * Por acá el email solo se puede cambiar de mayúsculas: uno nuevo se confirma con
 * un código (ver `requestEmailChange`). */
export async function updateProfile(payload: {
  full_name?: string;
  email?: string;
  language?: "es" | "en";
  text_size?: "small" | "medium" | "large";
  theme?: "system" | "light" | "dark";
  email_notifications_enabled?: boolean;
}) {
  const csrfToken = await ensureCsrfToken();

  const data = await requestJson<{ user: AuthUser }>("/api/auth/profile/", {
    method: "PATCH",
    body: JSON.stringify(payload),
    headers: { "X-CSRFToken": csrfToken },
  });
  return data.user;
}

/** Pide pasar la cuenta a otro email, o reenvía el código de ese pedido.
 *
 * Args:
 *   email: el email nuevo, adonde llega el código.
 *   currentPassword: la contraseña actual. No hace falta para reenviarlo.
 *
 * Returns:
 *   El usuario, con el email nuevo en `pending_email`.
 *
 * Throws:
 *   Error si la contraseña no es la actual, si el email no es válido o es de otra
 *   cuenta, si se pidieron demasiados códigos o si el correo no salió.
 */
export async function requestEmailChange(email: string, currentPassword = "") {
  const csrfToken = await ensureCsrfToken();
  const data = await requestJson<{ user: AuthUser }>("/api/auth/email-change/", {
    method: "POST",
    body: JSON.stringify({ email, current_password: currentPassword }),
    headers: { "X-CSRFToken": csrfToken },
  });
  return data.user;
}

/** Confirma el email nuevo con su código. Devuelve el usuario, ya con él. */
export async function confirmEmailChange(code: string) {
  const csrfToken = await ensureCsrfToken();
  const data = await requestJson<{ user: AuthUser }>("/api/auth/email-change/confirm/", {
    method: "POST",
    body: JSON.stringify({ code }),
    headers: { "X-CSRFToken": csrfToken },
  });
  return data.user;
}

/** Cancela el cambio de email pendiente. Devuelve el usuario, sin él. */
export async function cancelEmailChange() {
  const csrfToken = await ensureCsrfToken();
  const data = await requestJson<{ user: AuthUser }>("/api/auth/email-change/", {
    method: "DELETE",
    headers: { "X-CSRFToken": csrfToken },
  });
  return data.user;
}

/** Carga o reemplaza la foto de perfil. El servidor la normaliza a WebP. */
export async function uploadProfileImage(image: File) {
  const csrfToken = await ensureCsrfToken();
  const body = new FormData();
  body.append("image", image);
  const response = await fetchServer(`${API_BASE_URL}/api/auth/profile/image/`, {
    method: "POST",
    credentials: "include",
    body,
    headers: { "X-CSRFToken": csrfToken },
  });
  const data = (await response.json().catch(() => ({}))) as { user?: AuthUser; error?: string };
  if (!response.ok || !data.user) {
    throw new Error(data.error || "No se pudo cargar la imagen");
  }
  return data.user;
}

/** Elimina la foto y vuelve al avatar predeterminado. */
export async function deleteProfileImage() {
  const csrfToken = await ensureCsrfToken();
  const response = await fetchServer(`${API_BASE_URL}/api/auth/profile/image/`, {
    method: "DELETE",
    credentials: "include",
    headers: { "X-CSRFToken": csrfToken },
  });
  const data = (await response.json().catch(() => ({}))) as { user?: AuthUser; error?: string };
  if (!response.ok || !data.user) {
    throw new Error(data.error || "No se pudo eliminar la imagen");
  }
  return data.user;
}

/** Cambia la contraseña sin cerrar la sesión en curso.
 *
 * Args:
 *   payload: la contraseña actual como confirmación, y la nueva repetida.
 *
 * Returns:
 *   `{ ok: true }`.
 *
 * Throws:
 *   Error si la actual no coincide, si las nuevas no son iguales entre sí, o si
 *   la nueva no pasa las reglas del sistema.
 */
export async function changePassword(payload: {
  current_password: string;
  new_password: string;
  new_password_confirm: string;
}) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<{ ok: boolean }>("/api/auth/password/", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "X-CSRFToken": csrfToken },
  });
}
