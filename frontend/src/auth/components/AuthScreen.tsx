import { lazy, Suspense, useState } from "react";
import type { FormEvent } from "react";
import { englishAuthenticationError, spanishAuthenticationError } from "../../api/serverErrors";
import authMark from "../../assets/ontoitera-logo.png";
import {
  AuthRequestError,
  loginUser,
  requestPasswordReset,
  resetPasswordWithCode,
  resendEmailVerification,
  registerUser,
  verifyEmail,
} from "../api/authApi";
import type { AuthSession, RegisterPayload } from "../api/authApi";
import { useLanguage } from "../../i18n/LanguageContext";
import { PasswordInput } from "../../components/PasswordInput";

/** Qué está mostrando la pantalla de acceso.
 *
 * Es una sola pantalla con seis caras, y no seis pantallas: lo que se escribió
 * en una se conserva al pasar a otra. El mensaje no, porque es de la que lo
 * mostró; tampoco los datos de la recuperación, que se limpian al salir de ella.
 */
type AuthMode =
  | "welcome"
  | "login"
  | "register"
  | "verify"
  | "forgot"
  | "reset-code";

// Se baja aparte: es WebGL, y solo hace falta antes de entrar.
// `lazy` difiere la carga de un componente: `import()` con paréntesis es una
// importación dinámica, que el build separa en otro archivo y que se descarga
// recién al dibujarlo. Mientras se descarga, React muestra el `fallback` del
// `<Suspense>` que lo envuelve.
const AuthBackground = lazy(() => import("./AuthBackground"));

/** Lo que la pantalla de acceso necesita de quien la usa.
 *
 * Solo una cosa: a quién avisarle cuando alguien entra. La pantalla no guarda
 * la sesión ni decide qué mostrar después; eso es de `App`.
 */
type AuthScreenProps = {
  onAuthenticated: (session: AuthSession) => void;
};

const initialRegister: RegisterPayload = {
  username: "",
  password: "",
  password_confirm: "",
  email: "",
  full_name: "",
};

/**
 * La pantalla de entrada: bienvenida, ingreso y registro.
 *
 * Los formularios son **controlados**: el valor de cada campo vive en un estado
 * de React y el `input` solo lo muestra. Escribir dispara `onChange`, que
 * actualiza el estado, y React vuelve a dibujar con el valor nuevo. Suena a
 * vuelta larga, pero es lo que permite validar o transformar lo que se escribe
 * sin pelear con el DOM.
 *
 * `isSubmitting` apaga los botones mientras el pedido viaja, para que dos
 * clicks no manden dos registros. También los que llevan a otra cara: es uno
 * solo para todas, y la respuesta llegaría a una que no la pidió.
 *
 * Args (props):
 *   onAuthenticated: a quién avisarle cuando la sesión quedó abierta.
 *
 * Returns:
 *   La cara que corresponda según `mode`.
 */
export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const { language, t } = useLanguage();
  const [mode, setMode] = useState<AuthMode>("welcome");
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [registerForm, setRegisterForm] = useState(initialRegister);
  const [verificationUsername, setVerificationUsername] = useState("");
  const [verificationEmail, setVerificationEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetPasswords, setResetPasswords] = useState({ password: "", confirm: "" });
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const showMode = (nextMode: AuthMode) => {
    setMessage("");
    setMode(nextMode);
  };

  /** Pasa a pedir el código de una cuenta.
   *
   * Args:
   *   username: de qué cuenta. Vacío deja el que ya estuviera puesto.
   */
  const openVerification = (username: string) => {
    const nextUsername = username.trim() || verificationUsername;
    if (nextUsername !== verificationUsername) {
      setVerificationUsername(nextUsername);
      setVerificationEmail("");
    }
    setVerificationCode("");
    showMode("verify");
  };

  const clearPasswordResetForm = () => {
    setResetEmail("");
    setResetCode("");
    setResetPasswords({ password: "", confirm: "" });
    setMessage("");
  };

  const startPasswordReset = () => {
    clearPasswordResetForm();
    showMode("forgot");
  };

  const cancelPasswordReset = () => {
    clearPasswordResetForm();
    showMode("login");
  };

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setMessage("");

    try {
      const session = await loginUser(loginForm);
      onAuthenticated(session);
    } catch (error) {
      if (error instanceof AuthRequestError && error.code === "email_not_verified") {
        openVerification(loginForm.username);
      }
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "Could not sign in")
          : spanishAuthenticationError(error, "No se pudo iniciar sesión"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setMessage("");

    try {
      const pending = await registerUser({ ...registerForm, language });
      setVerificationUsername(pending.username);
      setVerificationEmail(registerForm.email);
      setVerificationCode("");
      showMode("verify");
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "Could not create the account")
          : spanishAuthenticationError(error, "No se pudo crear el usuario"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!verificationUsername.trim()) {
      setMessage(t("Ingresá el nombre de usuario.", "Enter the username."));
      return;
    }
    if (verificationCode.length !== 6) {
      setMessage(t("Ingresá los 6 dígitos del código.", "Enter the 6 digits of the code."));
      return;
    }
    setIsSubmitting(true);
    setMessage("");
    try {
      onAuthenticated(await verifyEmail(verificationUsername.trim(), verificationCode));
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "The email could not be verified")
          : spanishAuthenticationError(error, "No se pudo verificar el email"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!verificationUsername.trim()) {
      setMessage(t("Ingresá el nombre de usuario.", "Enter the username."));
      return;
    }
    setIsSubmitting(true);
    setMessage("");
    try {
      await resendEmailVerification(verificationUsername.trim());
      setVerificationCode("");
      setMessage(t("Te enviamos un código nuevo.", "We sent you a new code."));
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "The code could not be resent")
          : spanishAuthenticationError(error, "No se pudo reenviar el código"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setMessage("");
    try {
      await requestPasswordReset(resetEmail.trim());
      setResetCode("");
      setResetPasswords({ password: "", confirm: "" });
      setMode("reset-code");
      setMessage(
        t(
          "Si el email corresponde a una cuenta activa, recibirás un código de recuperación.",
          "If the email belongs to an active account, you will receive a recovery code.",
        ),
      );
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "The recovery code could not be sent")
          : spanishAuthenticationError(error, "No se pudo enviar el código de recuperación"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetConfirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resetPasswords.password !== resetPasswords.confirm) {
      setMessage(t("Las contraseñas nuevas no coinciden.", "The new passwords do not match."));
      return;
    }
    setIsSubmitting(true);
    setMessage("");
    try {
      await resetPasswordWithCode({
        email: resetEmail.trim(),
        code: resetCode,
        newPassword: resetPasswords.password,
      });
      setResetCode("");
      setResetPasswords({ password: "", confirm: "" });
      setMode("login");
      setMessage(
        t(
          "Contraseña actualizada. Ya podés iniciar sesión.",
          "Password updated. You can now sign in.",
        ),
      );
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "The password could not be reset")
          : spanishAuthenticationError(error, "No se pudo restablecer la contraseña"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetResend = async () => {
    setIsSubmitting(true);
    setMessage("");
    try {
      await requestPasswordReset(resetEmail.trim());
      setMessage(
        t(
          "Si el email corresponde a una cuenta activa y ya pasó un minuto, recibirás un código nuevo.",
          "If the email belongs to an active account and one minute has passed, you will receive a new code.",
        ),
      );
    } catch (error) {
      setMessage(
        language === "en"
          ? englishAuthenticationError(error, "The recovery code could not be resent")
          : spanishAuthenticationError(error, "No se pudo reenviar el código de recuperación"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-shell" aria-label={t("Autenticación", "Authentication")}>
      <Suspense fallback={null}>
        <AuthBackground />
      </Suspense>

      {mode === "welcome" && (
        <section className="auth-welcome">
          <div className="auth-brand">
            <img className="auth-mark" src={authMark} alt="" />
          </div>
          <div className="auth-actions">
            <button className="auth-button" type="button" onClick={() => showMode("login")}>
              {t("Iniciar sesión", "Sign in")}
            </button>
            <div className="auth-divider">
              <span />
              <small>{t("o", "or")}</small>
              <span />
            </div>
            <button className="auth-button" type="button" onClick={() => showMode("register")}>
              {t("Registrarme", "Create account")}
            </button>
          </div>
        </section>
      )}

      {mode === "login" && (
        <form className="auth-card auth-card-login" onSubmit={handleLogin}>
          <label>
            {t("Usuario", "Username")}
            <input
              autoComplete="username"
              placeholder="Username"
              value={loginForm.username}
              onChange={(event) => setLoginForm({ ...loginForm, username: event.target.value })}
            />
          </label>
          <div className="auth-field">
            <label htmlFor="login-password">{t("Contraseña", "Password")}</label>
            <PasswordInput
              id="login-password"
              autoComplete="current-password"
              placeholder="************"
              value={loginForm.password}
              onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })}
            />
          </div>
          <button
            className="auth-button"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            type="submit"
          >
            {isSubmitting ? t("Ingresando...", "Signing in...") : t("Iniciar sesión", "Sign in")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={startPasswordReset}
            disabled={isSubmitting}
          >
            {t("Olvidé mi contraseña", "I forgot my password")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={() => openVerification(loginForm.username)}
            disabled={isSubmitting}
          >
            {t("Tengo un código de verificación", "I have a verification code")}
          </button>
          <div className="auth-divider">
            <span />
            <small>{t("o", "or")}</small>
            <span />
          </div>
          <button
            className="auth-button"
            type="button"
            onClick={() => showMode("register")}
            disabled={isSubmitting}
          >
            {t("Registrarme", "Create account")}
          </button>
          {message && <p className="auth-message">{message}</p>}
        </form>
      )}

      {mode === "register" && (
        <form className="auth-card auth-card-register" onSubmit={handleRegister}>
          <label>
            {t("Usuario*", "Username*")}
            <input
              autoComplete="username"
              placeholder="Username"
              value={registerForm.username}
              onChange={(event) => setRegisterForm({ ...registerForm, username: event.target.value })}
            />
          </label>
          <div className="auth-field">
            <label htmlFor="register-password">{t("Contraseña*", "Password*")}</label>
            <PasswordInput
              id="register-password"
              autoComplete="new-password"
              placeholder="************"
              value={registerForm.password}
              onChange={(event) => setRegisterForm({ ...registerForm, password: event.target.value })}
            />
            <small className="auth-hint">
              {t(
                "Usá al menos 8 caracteres; evitá datos personales, contraseñas comunes y claves formadas solo por números.",
                "Use at least 8 characters; avoid personal information, common passwords, and numeric-only passwords.",
              )}
            </small>
          </div>
          <div className="auth-field">
            <label htmlFor="register-password-confirm">
              {t("Repetir contraseña*", "Repeat password*")}
            </label>
            <PasswordInput
              id="register-password-confirm"
              autoComplete="new-password"
              placeholder="************"
              value={registerForm.password_confirm}
              onChange={(event) =>
                setRegisterForm({ ...registerForm, password_confirm: event.target.value })
              }
            />
          </div>
          <label>
            Email*
            <input
              autoComplete="email"
              placeholder={t("usuario@email.com", "user@example.com")}
              type="email"
              value={registerForm.email}
              onChange={(event) => setRegisterForm({ ...registerForm, email: event.target.value })}
            />
          </label>
          <label>
            {t("Nombre completo", "Full name")}
            <input
              autoComplete="name"
              placeholder={t("Nombre del usuario", "User's name")}
              value={registerForm.full_name}
              onChange={(event) =>
                setRegisterForm({ ...registerForm, full_name: event.target.value })
              }
            />
          </label>
          <button
            className="auth-button"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            type="submit"
          >
            {isSubmitting ? t("Creando...", "Creating...") : t("Registrarme", "Create account")}
          </button>
          <div className="auth-divider auth-divider-compact">
            <span />
            <small>{t("o", "or")}</small>
            <span />
          </div>
          <button
            className="auth-button"
            type="button"
            onClick={() => showMode("login")}
            disabled={isSubmitting}
          >
            {t("Iniciar sesión", "Sign in")}
          </button>
          {message && <p className="auth-message">{message}</p>}
        </form>
      )}

      {mode === "verify" && (
        <form className="auth-card auth-card-login" onSubmit={handleVerify} noValidate>
          <h2>{t("Verificá tu email", "Verify your email")}</h2>
          <p className="auth-verification-copy">
            {verificationEmail
              ? t(
                  `Enviamos un código de 6 dígitos a ${verificationEmail}.`,
                  `We sent a 6-digit code to ${verificationEmail}.`,
                )
              : t(
                  "Ingresá el código de 6 dígitos enviado al email de la cuenta.",
                  "Enter the 6-digit code sent to the account email.",
                )}
          </p>
          <label>
            {t("Usuario", "Username")}
            <input
              autoComplete="username"
              placeholder="Username"
              value={verificationUsername}
              onChange={(event) => {
                setVerificationUsername(event.target.value);
                // El email que se mostraba arriba es el de la otra cuenta.
                setVerificationEmail("");
              }}
              autoFocus={!verificationUsername}
            />
          </label>
          <label>
            {t("Código de verificación", "Verification code")}
            <input
              value={verificationCode}
              // Sin `maxLength`: cortaría lo pegado antes de sacarle lo que no
              // son dígitos.
              onChange={(event) =>
                setVerificationCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus={Boolean(verificationUsername)}
            />
          </label>
          <button
            className="auth-button"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            type="submit"
          >
            {isSubmitting ? t("Verificando...", "Verifying...") : t("Verificar y entrar", "Verify and sign in")}
          </button>
          <button className="auth-link" type="button" onClick={handleResend} disabled={isSubmitting}>
            {t("Reenviar código", "Resend code")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={() => showMode("login")}
            disabled={isSubmitting}
          >
            {t("Volver al inicio de sesión", "Back to sign in")}
          </button>
          {message && <p className="auth-message">{message}</p>}
        </form>
      )}

      {mode === "forgot" && (
        <form className="auth-card auth-card-login" onSubmit={handleResetRequest}>
          <h2>{t("Recuperar contraseña", "Recover password")}</h2>
          <p className="auth-verification-copy">
            {t(
              "Ingresá el email de tu cuenta. Te enviaremos un código para verificar que sos vos.",
              "Enter your account email. We will send you a code to verify your identity.",
            )}
          </p>
          <label>
            Email
            <input
              autoComplete="email"
              placeholder={t("usuario@email.com", "user@example.com")}
              type="email"
              value={resetEmail}
              onChange={(event) => setResetEmail(event.target.value)}
              autoFocus
              required
            />
          </label>
          <button
            className="auth-button"
            disabled={isSubmitting || !resetEmail.trim()}
            aria-busy={isSubmitting}
            type="submit"
          >
            {isSubmitting ? t("Enviando...", "Sending...") : t("Enviar código", "Send code")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={cancelPasswordReset}
            disabled={isSubmitting}
          >
            {t("Volver al inicio de sesión", "Back to sign in")}
          </button>
          {message && <p className="auth-message">{message}</p>}
        </form>
      )}

      {mode === "reset-code" && (
        <form className="auth-card auth-card-register" onSubmit={handleResetConfirm}>
          <h2>{t("Restablecé tu contraseña", "Reset your password")}</h2>
          <p className="auth-verification-copy">
            {t(
              `Ingresá el código enviado a ${resetEmail} y elegí una contraseña nueva.`,
              `Enter the code sent to ${resetEmail} and choose a new password.`,
            )}
          </p>
          <label>
            {t("Código de recuperación", "Recovery code")}
            <input
              value={resetCode}
              onChange={(event) =>
                setResetCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
            />
          </label>
          <div className="auth-field">
            <label htmlFor="reset-password">{t("Contraseña nueva", "New password")}</label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              placeholder="************"
              value={resetPasswords.password}
              onChange={(event) =>
                setResetPasswords({ ...resetPasswords, password: event.target.value })
              }
            />
            <small className="auth-hint">
              {t(
                "Usá al menos 8 caracteres; evitá datos personales, contraseñas comunes y claves formadas solo por números.",
                "Use at least 8 characters; avoid personal information, common passwords, and numeric-only passwords.",
              )}
            </small>
          </div>
          <div className="auth-field">
            <label htmlFor="reset-password-confirm">
              {t("Repetir contraseña nueva", "Repeat new password")}
            </label>
            <PasswordInput
              id="reset-password-confirm"
              autoComplete="new-password"
              placeholder="************"
              value={resetPasswords.confirm}
              onChange={(event) =>
                setResetPasswords({ ...resetPasswords, confirm: event.target.value })
              }
            />
          </div>
          <button
            className="auth-button"
            disabled={
              isSubmitting ||
              resetCode.length !== 6 ||
              !resetPasswords.password ||
              !resetPasswords.confirm
            }
            aria-busy={isSubmitting}
            type="submit"
          >
            {isSubmitting
              ? t("Actualizando...", "Updating...")
              : t("Cambiar contraseña", "Change password")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={handleResetResend}
            disabled={isSubmitting}
          >
            {t("Reenviar código", "Resend code")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={startPasswordReset}
            disabled={isSubmitting}
          >
            {t("Usar otro email", "Use another email")}
          </button>
          <button
            className="auth-link"
            type="button"
            onClick={cancelPasswordReset}
            disabled={isSubmitting}
          >
            {t("Cancelar y volver", "Cancel and go back")}
          </button>
          {message && <p className="auth-message">{message}</p>}
        </form>
      )}
    </main>
  );
}
