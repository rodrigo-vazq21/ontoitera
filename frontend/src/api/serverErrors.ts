/**
 * Qué decirle al usuario cuando el servidor falla.
 *
 * Cada módulo de `api/` muestra el `error` que manda el backend. Esto cubre lo
 * que ese mensaje no resuelve: que no venga ninguno, porque Django no contestó,
 * y que esté en español con la interfaz en inglés. Está en un solo lugar para
 * que la misma falla se lea igual en todas las pantallas.
 */
import { uiText } from "../i18n/uiText";

/** El mensaje para cuando no se pudo llegar al servidor.
 *
 * Returns:
 *   El mensaje, en el idioma de la interfaz.
 */
export function connectionLostMessage() {
  return uiText(
    "Se perdió la conexión con el servidor. Si el problema persiste, contacte a un administrador del sistema.",
    "The connection to the server was lost. If the problem persists, contact a system administrator.",
  );
}

/** `fetch`, con la falta de respuesta ya traducida.
 *
 * `fetch` rechaza su promesa solo cuando no hubo respuesta: no se pudo llegar al
 * servidor. Una respuesta de error, como un 500, no la rechaza. Sin esto el
 * usuario ve el "Failed to fetch" del navegador, que está en inglés y no dice qué
 * pasó.
 *
 * Args:
 *   url: la dirección del pedido.
 *   init: las opciones de `fetch`.
 *
 * Returns:
 *   La respuesta.
 *
 * Throws:
 *   Error con `connectionLostMessage` si no hubo respuesta.
 */
export async function fetchServer(url: string, init?: RequestInit) {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(connectionLostMessage());
  }
}

/** El mensaje en inglés para cuando no responde el gateway Java. */
const GATEWAY_UNAVAILABLE_EN =
  "The ontology server is not available right now. If the problem persists, contact a system administrator.";

/** El mensaje en inglés para cuando el gateway contestó pero la operación falló en él. */
const GATEWAY_FAILED_EN =
  "The ontology server could not complete the operation. If the problem persists, contact a system administrator.";

/** El mensaje en inglés para un archivo importado que no es una ontología válida. */
const INVALID_ONTOLOGY_EN = "The imported ontology could not be parsed. Check its format.";

/** El mensaje para un error del que el servidor no dio detalle.
 *
 * Returns:
 *   El mensaje, en el idioma de la interfaz.
 */
function unexpectedErrorMessage() {
  return uiText(
    "Ocurrió un error inesperado. Si el problema persiste, contacte a un administrador del sistema.",
    "An unexpected error occurred. If the problem persists, contact a system administrator.",
  );
}

/** El mensaje para una respuesta que no trajo `error`.
 *
 * 502, 503 y 504 los da quien está delante de Django —nginx, o el proxy de Vite
 * en desarrollo— cuando no puede llegar a él. El código no se muestra: a quien
 * usa la aplicación no le dice nada, y quien desarrolla lo ve en la pestaña de
 * red del navegador.
 *
 * Args:
 *   status: código HTTP de la respuesta.
 *
 * Returns:
 *   El mensaje, en el idioma de la interfaz.
 */
export function serverFailureMessage(status: number) {
  if (status === 502 || status === 503 || status === 504) {
    return connectionLostMessage();
  }

  return unexpectedErrorMessage();
}

/** El mensaje de una respuesta fallida.
 *
 * Django manda el error como texto en unos casos y como lista en otros
 * —`ValidationError` produce lo segundo—, así que hay que contemplar los dos.
 * Las caídas de la base y del gateway, una operación que falló en el gateway y
 * un archivo importado inválido se reconocen por su código y no por su texto,
 * que está solo en español.
 *
 * Args:
 *   data: el cuerpo de la respuesta ya parseado.
 *   status: código HTTP de la respuesta.
 *
 * Returns:
 *   El mensaje para mostrar.
 */
export function failureMessage(data: { error?: unknown; code?: unknown }, status: number) {
  if (data.code === "database_unavailable") return connectionLostMessage();
  // En español se usa el del backend, que a veces es más específico.
  if (data.code === "gateway_unavailable" && typeof data.error === "string") {
    return uiText(data.error, GATEWAY_UNAVAILABLE_EN);
  }
  if (data.code === "gateway_failed" && typeof data.error === "string") {
    return uiText(data.error, GATEWAY_FAILED_EN);
  }
  if (data.code === "invalid_ontology" && typeof data.error === "string") {
    return uiText(data.error, INVALID_ONTOLOGY_EN);
  }
  if (typeof data.error === "string") return data.error;
  if (Array.isArray(data.error) && data.error.length > 0) return String(data.error[0]);
  return serverFailureMessage(status);
}

/** Por qué no se pudo conseguir el token CSRF.
 *
 * Se lee la respuesta porque Django puede explicarlo: con la base caída contesta
 * un 503 con su propio mensaje. Si no contestó él, llega sin cuerpo útil.
 *
 * Args:
 *   response: la respuesta fallida de `/api/auth/csrf/`.
 *
 * Returns:
 *   El mensaje para mostrar.
 */
export async function csrfFailureMessage(response: Response) {
  const data = (await response.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
  return failureMessage(data, response.status);
}

/** Qué mostrar en inglés para un error que pudo venir del backend.
 *
 * El backend escribe solo en español, así que en inglés cada pantalla usa un
 * texto propio. Los mensajes comunes ya están traducidos y dicen lo que pasó de
 * verdad: esos no se tapan, para que la misma falla se lea igual en todas.
 *
 * Args:
 *   error: lo que se atrapó.
 *   text: el texto propio de la pantalla.
 *
 * Returns:
 *   El mensaje común si lo es, y si no, el texto de la pantalla.
 */
export function englishError(error: unknown, text: string) {
  const message = error instanceof Error ? error.message : "";
  const common = [
    connectionLostMessage(),
    unexpectedErrorMessage(),
    GATEWAY_UNAVAILABLE_EN,
    GATEWAY_FAILED_EN,
    INVALID_ONTOLOGY_EN,
  ];
  return common.includes(message) ? message : text;
}

/** Errores de autenticación que el backend escribe directamente en español. */
const AUTH_ERROR_ENGLISH: Record<string, string> = {
  "Body debe ser JSON": "The request body must be JSON",
  "Usuario, contrasena y repeticion son obligatorios":
    "Username, password, and password confirmation are required",
  "Las contrasenas no coinciden": "Passwords do not match",
  "Ese usuario ya existe": "That username is already taken",
  "Ese nombre de usuario no esta disponible": "That username is not available",
  "Usuario o contrasena incorrectos": "Incorrect username or password",
  "La contrasena actual es incorrecta": "The current password is incorrect",
  "La contrasena actual es obligatoria": "The current password is required",
  "Las contrasenas nuevas no coinciden": "The new passwords do not match",
  "Usuario, email, contrasena y repeticion son obligatorios":
    "Username, email, password, and password confirmation are required",
  "Ese email ya esta registrado": "That email address is already registered",
  "No se pudo enviar el codigo de verificacion. Intenta nuevamente.":
    "The verification code could not be sent. Try again.",
  "Usuario y codigo son obligatorios": "Username and verification code are required",
  "No hay una verificacion pendiente para esa cuenta":
    "There is no pending verification for that account",
  "El codigo vencio. Solicita uno nuevo": "The code expired. Request a new one",
  "Demasiados intentos. Solicita un codigo nuevo":
    "Too many attempts. Request a new code",
  "El codigo de verificacion es incorrecto": "The verification code is incorrect",
  "No se pudo reenviar el codigo": "The code could not be resent",
  "La cuenta todavia no fue verificada. Ingresa el codigo enviado por email":
    "The account has not been verified yet. Enter the code sent by email",
  "La cuenta esta desactivada. Contacte a un administrador del sistema":
    "The account is disabled. Contact a system administrator.",
  "El email es obligatorio": "Email is required",
  "Email y codigo son obligatorios": "Email and recovery code are required",
  "El codigo es invalido o vencio. Solicita uno nuevo":
    "The code is invalid or expired. Request a new one",
  "Email, token, contrasena y repeticion son obligatorios":
    "Email, reset authorization, password, and password confirmation are required",
  "El restablecimiento es invalido o vencio. Solicita un codigo nuevo":
    "The password reset authorization is invalid or expired. Request a new code",
  "No se pudo enviar el codigo de recuperacion. Intenta nuevamente.":
    "The recovery code could not be sent. Try again.",
  "Codigo incorrecto o vencido.": "Incorrect or expired code.",
  "Demasiadas solicitudes. Intenta nuevamente mas tarde.":
    "Too many requests. Try again later.",
  "La contrasena nueva es obligatoria": "The new password is required",
  "El email no es valido": "The email address is not valid",
  "Ese ya es el email de la cuenta": "That is already the account email",
  "El codigo es obligatorio": "The code is required",
  "No hay un cambio de email pendiente": "There is no pending email change",
  "Llegaste al limite de codigos por hoy. Intenta nuevamente manana.":
    "You reached today's code limit. Try again tomorrow.",
};

/** Los mensajes propios del backend, normalizados con tildes para español. */
const AUTH_ERROR_SPANISH: Record<string, string> = {
  "Body debe ser JSON": "La solicitud no tiene un formato válido.",
  "Usuario, contrasena y repeticion son obligatorios":
    "El usuario, la contraseña y su confirmación son obligatorios.",
  "Las contrasenas no coinciden": "Las contraseñas no coinciden.",
  "Ese usuario ya existe": "Ese usuario ya existe.",
  "Ese nombre de usuario no esta disponible": "Ese nombre de usuario no está disponible.",
  "Usuario o contrasena incorrectos": "El usuario o la contraseña son incorrectos.",
  "La contrasena actual es incorrecta": "La contraseña actual es incorrecta.",
  "La contrasena actual es obligatoria": "La contraseña actual es obligatoria.",
  "Las contrasenas nuevas no coinciden": "Las contraseñas nuevas no coinciden.",
  "Usuario, email, contrasena y repeticion son obligatorios":
    "El usuario, el email, la contraseña y su confirmación son obligatorios.",
  "Ese email ya esta registrado": "Ese email ya está registrado.",
  "No se pudo enviar el codigo de verificacion. Intenta nuevamente.":
    "No se pudo enviar el código de verificación. Intentá nuevamente.",
  "Usuario y codigo son obligatorios": "El usuario y el código son obligatorios.",
  "No hay una verificacion pendiente para esa cuenta":
    "No hay una verificación pendiente para esa cuenta.",
  "El codigo vencio. Solicita uno nuevo": "El código venció. Solicitá uno nuevo.",
  "Demasiados intentos. Solicita un codigo nuevo":
    "Demasiados intentos. Solicitá un código nuevo.",
  "El codigo de verificacion es incorrecto": "El código de verificación es incorrecto.",
  "No se pudo reenviar el codigo": "No se pudo reenviar el código.",
  "La cuenta todavia no fue verificada. Ingresa el codigo enviado por email":
    "La cuenta todavía no fue verificada. Ingresá el código enviado por email.",
  "La cuenta esta desactivada. Contacte a un administrador del sistema":
    "La cuenta está desactivada. Contacte a un administrador del sistema.",
  "El email es obligatorio": "El email es obligatorio.",
  "Email y codigo son obligatorios": "El email y el código son obligatorios.",
  "El codigo es invalido o vencio. Solicita uno nuevo":
    "El código es inválido o venció. Solicitá uno nuevo.",
  "Email, token, contrasena y repeticion son obligatorios":
    "El email, la autorización, la contraseña y su confirmación son obligatorios.",
  "El restablecimiento es invalido o vencio. Solicita un codigo nuevo":
    "El restablecimiento es inválido o venció. Solicitá un código nuevo.",
  "No se pudo enviar el codigo de recuperacion. Intenta nuevamente.":
    "No se pudo enviar el código de recuperación. Intentá nuevamente.",
  "Codigo incorrecto o vencido.": "Código incorrecto o vencido.",
  "Demasiadas solicitudes. Intenta nuevamente mas tarde.":
    "Demasiadas solicitudes. Intentá nuevamente más tarde.",
  "La contrasena nueva es obligatoria": "La contraseña nueva es obligatoria.",
  "El email no es valido": "El email no es válido.",
  "Ese ya es el email de la cuenta": "Ese ya es el email de la cuenta.",
  "El codigo es obligatorio": "El código es obligatorio.",
  "No hay un cambio de email pendiente": "No hay un cambio de email pendiente.",
  "Llegaste al limite de codigos por hoy. Intenta nuevamente manana.":
    "Llegaste al límite de códigos por hoy. Intentá nuevamente mañana.",
};

/** Traduce al español los validadores estándar de contraseña de Django. */
function djangoPasswordErrorInSpanish(message: string) {
  let translated = message;
  let found = false;

  translated = translated.replace(
    /The password is too similar to the ([^.]+)\./g,
    (_match, rawAttribute: string) => {
      found = true;
      const attributes: Record<string, string> = {
        username: "nombre de usuario",
        "first name": "nombre",
        "last name": "apellido",
        "email address": "correo electrónico",
      };
      const attribute = attributes[rawAttribute];
      return attribute
        ? `La contraseña es demasiado similar al ${attribute}.`
        : "La contraseña es demasiado similar a los datos de la cuenta.";
    },
  );
  translated = translated.replace(
    /This password is too short\. It must contain at least (\d+) characters\./g,
    (_match, minimum: string) => {
      found = true;
      return `La contraseña es demasiado corta. Debe contener al menos ${minimum} caracteres.`;
    },
  );
  translated = translated.replace(/This password is too common\./g, () => {
    found = true;
    return "La contraseña es demasiado común.";
  });
  translated = translated.replace(/This password is entirely numeric\./g, () => {
    found = true;
    return "La contraseña no puede contener solamente números.";
  });

  return found ? translated : null;
}

/** Si el mensaje corresponde a un validador estándar de contraseña de Django.
 *
 * Algunos mensajes incluyen datos variables y Django puede concatenar varios
 * criterios incumplidos. Por eso se reconocen por su forma y no mediante una
 * lista de textos exactos.
 */
function isDjangoPasswordError(message: string) {
  return djangoPasswordErrorInSpanish(message) !== null;
}

/** Qué mostrar en español cuando falla algo de la cuenta: el ingreso, el
 * registro, o un cambio de clave o de email. */
export function spanishAuthenticationError(error: unknown, text: string) {
  const message = error instanceof Error ? error.message : "";
  const ownMessage = AUTH_ERROR_SPANISH[message];
  if (ownMessage) return ownMessage;
  const resendWait = message.match(/^Espera (\d+) segundos antes de reenviar el codigo$/);
  if (resendWait) return `Esperá ${resendWait[1]} segundos antes de reenviar el código.`;
  const passwordMessage = djangoPasswordErrorInSpanish(message);
  if (passwordMessage) return passwordMessage;
  // Los demás mensajes del backend ya están en español y antes se mostraban
  // completos; se conservan para no esconder, por ejemplo, un email inválido.
  return message || text;
}

/** Qué mostrar en inglés cuando falla el ingreso o el registro.
 *
 * A diferencia de otros endpoints, autenticación combina mensajes propios en
 * español con los validadores de contraseña de Django, que responden en inglés.
 * Se traducen los primeros y se conservan completos los segundos para no tapar
 * la causa concreta con un genérico como "Could not create the account".
 *
 * Args:
 *   error: lo que se atrapó.
 *   text: texto de respaldo si el error no es uno de autenticación conocido.
 *
 * Returns:
 *   El detalle traducido o conservado, o el respaldo seguro.
 */
export function englishAuthenticationError(error: unknown, text: string) {
  const message = error instanceof Error ? error.message : "";
  const translated = AUTH_ERROR_ENGLISH[message];
  if (translated) return translated;
  const resendWait = message.match(/^Espera (\d+) segundos antes de reenviar el codigo$/);
  if (resendWait) return `Wait ${resendWait[1]} seconds before resending the code.`;
  if (isDjangoPasswordError(message)) return message;
  return englishError(error, text);
}
