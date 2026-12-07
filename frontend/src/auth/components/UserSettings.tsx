import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ImagePlus,
  KeyRound,
  Languages,
  Mail,
  SlidersHorizontal,
  SunMoon,
  Trash2,
  Type,
  UserRound,
} from "lucide-react";
import { englishAuthenticationError, englishError, spanishAuthenticationError } from "../../api/serverErrors";
import {
  cancelEmailChange,
  changePassword,
  confirmEmailChange,
  deleteProfileImage,
  requestEmailChange,
  updateProfile,
  uploadProfileImage,
} from "../api/authApi";
import type { AuthUser } from "../api/authApi";
import { Dropdown } from "../../components/Dropdown";
import { PasswordInput } from "../../components/PasswordInput";
import { useLanguage } from "../../i18n/LanguageContext";
import type { Language } from "../../i18n/LanguageContext";
import type { TextSize } from "../../i18n/LanguageContext";
import type { Theme } from "../../i18n/LanguageContext";

/** El usuario a editar, y a quién avisarle cuando cambió. */
type UserSettingsProps = {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
};

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

/** El mensaje de un error de la cuenta: lo que el backend dijo, en el idioma de
 * la interfaz.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no hay un mensaje conocido, ya en ese idioma.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function accountErrorMessage(error: unknown, fallback: string) {
  return document.documentElement.lang === "en"
    ? englishAuthenticationError(error, fallback)
    : spanishAuthenticationError(error, fallback);
}

/**
 * El cambio de email que falta confirmar, arriba de los datos del perfil.
 *
 * Args (props):
 *   user: los datos actuales, con el email nuevo en `pending_email`.
 *   onUserUpdated: a quién avisarle cuando se confirma o se cancela.
 *
 * Returns:
 *   El formulario del código.
 */
function PendingEmailChange({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"" | "confirm" | "resend" | "cancel">("");
  const [error, setError] = useState("");
  const [resent, setResent] = useState(false);

  const run = async (
    action: "confirm" | "resend" | "cancel",
    request: () => Promise<AuthUser>,
    fallback: string,
  ) => {
    setBusy(action);
    setError("");
    setResent(false);
    try {
      onUserUpdated(await request());
      if (action === "resend") {
        setCode("");
        setResent(true);
      }
    } catch (err) {
      setError(accountErrorMessage(err, fallback));
    } finally {
      setBusy("");
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6) {
      setResent(false);
      setError(t("Ingresá los 6 dígitos del código.", "Enter the 6 digits of the code."));
      return;
    }
    void run(
      "confirm",
      () => confirmEmailChange(code),
      t("No se pudo confirmar el email", "The email could not be confirmed"),
    );
  };

  return (
    <form
      className="settings-pending-email"
      aria-label={t("Confirmar el email nuevo", "Confirm the new email")}
      onSubmit={handleSubmit}
      noValidate
    >
      <p>
        {t("Enviamos un código de 6 dígitos a ", "We sent a 6-digit code to ")}
        <strong>{user.pending_email}</strong>
        {user.email
          ? t(
              `. Hasta que lo confirmes, tu email sigue siendo ${user.email}.`,
              `. Until you confirm it, your email is still ${user.email}.`,
            )
          : t(
              ". Hasta que lo confirmes, la cuenta sigue sin email.",
              ". Until you confirm it, the account still has no email.",
            )}
      </p>
      <label className="settings-field">
        <span className="settings-label">{t("Código de verificación", "Verification code")}</span>
        <input
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
        />
      </label>
      {error && <p className="form-error">{error}</p>}
      {resent && <p className="settings-ok">{t("Te enviamos un código nuevo.", "We sent you a new code.")}</p>}
      <div className="settings-pending-email-actions">
        <button className="button-primary" type="submit" disabled={busy !== ""}>
          {busy === "confirm" ? t("Confirmando...", "Confirming...") : t("Confirmar email", "Confirm email")}
        </button>
        <button
          className="button-ghost"
          type="button"
          disabled={busy !== ""}
          onClick={() =>
            void run(
              "resend",
              () => requestEmailChange(user.pending_email),
              t("No se pudo reenviar el código", "The code could not be resent"),
            )
          }
        >
          {busy === "resend" ? t("Enviando...", "Sending...") : t("Reenviar código", "Resend code")}
        </button>
        <button
          className="button-ghost"
          type="button"
          disabled={busy !== ""}
          onClick={() =>
            void run(
              "cancel",
              cancelEmailChange,
              t("No se pudo cancelar el cambio de email", "The email change could not be cancelled"),
            )
          }
        >
          {busy === "cancel" ? t("Cancelando...", "Cancelling...") : t("Cancelar", "Cancel")}
        </button>
      </div>
    </form>
  );
}

/**
 * La tarjeta del perfil: la foto a la izquierda, el nombre y el email a la derecha.
 *
 * Los campos arrancan con lo que ya tiene el usuario y a partir de ahí viven en
 * el estado de este componente: se puede escribir y descartar sin que eso
 * afecte a nadie más. Recién al guardar se avisa hacia arriba con
 * `onUserUpdated`, y ahí la aplicación entera ve el cambio.
 *
 * Ese es el patrón: cada componente maneja lo suyo, y lo que otros necesitan
 * saber sube por una función que le pasaron como prop.
 *
 * El email nuevo no se guarda directamente: se manda un código a esa dirección
 * y el campo vuelve al que sigue valiendo, hasta que se confirme arriba (ver
 * `PendingEmailChange`). Al cambiarlo aparece el campo de la contraseña actual,
 * que se pide por lo mismo que en `PasswordCard`: con el email se recupera la
 * cuenta. Es obligatorio, como al registrarse; solo puede quedar vacío en una
 * cuenta que ya no lo tenía, que igual puede guardar el nombre.
 *
 * Args (props):
 *   user: los datos actuales.
 *   onUserUpdated: a quién avisarle del cambio.
 *
 * Returns:
 *   El formulario de perfil.
 */
function ProfileCard({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  const [fullName, setFullName] = useState(user.full_name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const nextName = fullName.trim();
  const nextEmail = email.trim();
  const nameChanged = nextName !== user.full_name.trim();
  const dirty = nameChanged || nextEmail !== user.email.trim();
  // Cambiarle las mayúsculas no es cambiarlo, y vaciarlo no se puede.
  const emailChanged =
    nextEmail !== "" && nextEmail.toLowerCase() !== user.email.trim().toLowerCase();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    if (!nextEmail && user.email) {
      setError(t("El email es obligatorio.", "Email is required."));
      return;
    }
    if (emailChanged && !password) {
      setError(
        t(
          "Ingresá tu contraseña actual para cambiar el email.",
          "Enter your current password to change the email.",
        ),
      );
      return;
    }
    setStatus("saving");
    setError("");

    try {
      // Primero el email: si la contraseña no es, no queda guardado solo el nombre.
      if (emailChanged) {
        onUserUpdated(await requestEmailChange(nextEmail, password));
        setEmail(user.email);
        setPassword("");
      }
      if (nameChanged || !emailChanged) {
        const caseChanged = !emailChanged && nextEmail !== user.email.trim();
        onUserUpdated(
          await updateProfile({
            full_name: nextName,
            ...(caseChanged ? { email: nextEmail } : {}),
          }),
        );
        setSaved(true);
      }
    } catch (err) {
      setError(
        accountErrorMessage(err, t("No se pudieron guardar los datos", "Your details could not be saved")),
      );
    } finally {
      setStatus("idle");
    }
  };

  const handlePendingEmailUpdated = (updated: AuthUser) => {
    // Si se confirmó, el campo pasa al email nuevo. Reenviar o cancelar no pisan
    // lo que se esté escribiendo.
    if (updated.email !== user.email) {
      setEmail(updated.email);
      setPassword("");
      setError("");
      setSaved(true);
    }
    onUserUpdated(updated);
  };

  return (
    <section className="settings-card" aria-label={t("Datos de perfil", "Profile details")}>
      <div className="settings-card-head">
        <span className="settings-card-icon">
          <UserRound aria-hidden="true" />
        </span>
        <div>
          <h2>{t("Datos de perfil", "Profile details")}</h2>
          <p>{t("Tu foto, nombre y correo. Así te identifican el resto de los equipos.", "Your picture, name and email. This is how other teams identify you.")}</p>
        </div>
      </div>

      <div className="profile-layout">
        <ProfilePhoto user={user} onUserUpdated={onUserUpdated} />

        <div className="profile-details">
          {user.pending_email && (
            // La key la vuelve a montar si el email pendiente pasa a ser otro: el
            // código escrito ya no corresponde.
            <PendingEmailChange
              key={user.pending_email}
              user={user}
              onUserUpdated={handlePendingEmailUpdated}
            />
          )}
          <form className="settings-form" onSubmit={handleSubmit}>
            <label className="settings-field">
              <span className="settings-label">{t("Nombre y apellido", "Full name")}</span>
              <input
                value={fullName}
                onChange={(event) => {
                  setFullName(event.target.value);
                  setSaved(false);
                }}
                placeholder={t("Como querés que te vean", "How you want to be seen")}
                maxLength={150}
              />
            </label>

            <label className="settings-field">
              <span className="settings-label">Email*</span>
              <input
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  // Vacío o con el de siempre, el campo de la contraseña se va, y lo
                  // escrito en él también.
                  const typed = event.target.value.trim().toLowerCase();
                  if (!typed || typed === user.email.trim().toLowerCase()) setPassword("");
                  setSaved(false);
                }}
                placeholder={t("tu@correo.com", "you@example.com")}
              />
              <span className="settings-hint">
                {t(
                  "Si lo cambiás, te mandamos un código al email nuevo para confirmarlo.",
                  "If you change it, we send a code to the new email to confirm it.",
                )}
              </span>
            </label>

            {emailChanged && (
              <div className="settings-field">
                <label className="settings-label" htmlFor="settings-email-password">
                  {t("Contraseña actual", "Current password")}
                </label>
                <PasswordInput
                  id="settings-email-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                />
                <span className="settings-hint">
                  {t("La necesitás para cambiar el email.", "You need it to change the email.")}
                </span>
              </div>
            )}

            <label className="settings-field settings-field-readonly">
              <span className="settings-label">{t("Nombre de usuario", "Username")}</span>
              <input value={user.username} readOnly disabled />
              <span className="settings-hint">
                {t("Es tu identificador de acceso y no se puede cambiar.", "This is your sign-in identifier and it cannot be changed.")}
              </span>
            </label>

            {error && <p className="form-error">{error}</p>}
            {saved && !dirty && <p className="settings-ok">{t("Datos guardados.", "Details saved.")}</p>}

            <div className="settings-actions">
              <button className="button-primary" type="submit" disabled={status === "saving" || !dirty}>
                {status === "saving" ? t("Guardando...", "Saving...") : t("Guardar cambios", "Save changes")}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

/**
 * La tarjeta de cambio de contraseña.
 *
 * No recibe props: no necesita saber quién es el usuario, porque el backend lo
 * saca de la sesión. Tampoco avisa hacia arriba, porque cambiar la contraseña
 * no cambia nada de lo que se ve en pantalla.
 *
 * Pide la contraseña actual como confirmación: sin eso, quien encontrara una
 * sesión abierta podría quedarse con la cuenta.
 *
 * Returns:
 *   El formulario de contraseña.
 */
function PasswordCard() {
  const { t } = useLanguage();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    if (!current || !next) {
      setError(t("Completá la contraseña actual y la nueva.", "Enter your current and new passwords."));
      return;
    }
    if (next !== confirm) {
      setError(t("Las contraseñas nuevas no coinciden.", "The new passwords do not match."));
      return;
    }

    setStatus("saving");
    setError("");
    setSaved(false);

    try {
      await changePassword({
        current_password: current,
        new_password: next,
        new_password_confirm: confirm,
      });
      setSaved(true);
      reset();
    } catch (err) {
      setError(
        accountErrorMessage(err, t("No se pudo cambiar la contraseña", "The password could not be changed")),
      );
    } finally {
      setStatus("idle");
    }
  };

  return (
    <section className="settings-card" aria-label={t("Cambiar contraseña", "Change password")}>
      <div className="settings-card-head">
        <span className="settings-card-icon">
          <KeyRound aria-hidden="true" />
        </span>
        <div>
          <h2>{t("Cambiar contraseña", "Change password")}</h2>
          <p>{t("Necesitás tu contraseña actual para confirmar el cambio.", "You need your current password to confirm this change.")}</p>
        </div>
      </div>

      <form className="settings-form" onSubmit={handleSubmit}>
        <div className="settings-field">
          <label className="settings-label" htmlFor="settings-current-password">
            {t("Contraseña actual", "Current password")}
          </label>
          <PasswordInput
            id="settings-current-password"
            value={current}
            onChange={(event) => {
              setCurrent(event.target.value);
              setSaved(false);
            }}
            autoComplete="current-password"
          />
        </div>

        <div className="settings-field">
          <label className="settings-label" htmlFor="settings-new-password">
            {t("Contraseña nueva", "New password")}
          </label>
          <PasswordInput
            id="settings-new-password"
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              setSaved(false);
            }}
            autoComplete="new-password"
          />
          <span className="settings-hint">
            {t(
              "Usá al menos 8 caracteres; evitá datos personales, contraseñas comunes y claves formadas solo por números.",
              "Use at least 8 characters; avoid personal information, common passwords, and numeric-only passwords.",
            )}
          </span>
        </div>

        <div className="settings-field">
          <label className="settings-label" htmlFor="settings-new-password-confirm">
            {t("Repetir contraseña nueva", "Repeat new password")}
          </label>
          <PasswordInput
            id="settings-new-password-confirm"
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setSaved(false);
            }}
            autoComplete="new-password"
          />
        </div>

        {error && <p className="form-error">{error}</p>}
        {saved && <p className="settings-ok">{t("Contraseña actualizada.", "Password updated.")}</p>}

        <div className="settings-actions">
          <button className="button-primary" type="submit" disabled={status === "saving"}>
            {status === "saving" ? t("Guardando...", "Saving...") : t("Cambiar contraseña", "Change password")}
          </button>
        </div>
      </form>
    </section>
  );
}

/**
 * La foto de perfil, en la columna izquierda de la tarjeta del perfil.
 *
 * La imagen se sube o se borra apenas se elige, sin pasar por "Guardar
 * cambios": la foto y los datos se guardan por separado.
 *
 * Args (props):
 *   user: los datos actuales, de donde sale la foto.
 *   onUserUpdated: a quién avisarle cuando cambia.
 *
 * Returns:
 *   La foto con sus botones.
 */
function ProfilePhoto({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  // Ref a un elemento del DOM: permite abrir el selector de archivos desde otro
  // botón, llamando a `click()` sobre el nodo. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<"" | "saved" | "removed">("");

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setDone("");
    if (!file.type.startsWith("image/")) {
      setError(t("Seleccioná un archivo de imagen.", "Select an image file."));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(t("La imagen no puede superar los 5 MB.", "The image cannot exceed 5 MB."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      onUserUpdated(await uploadProfileImage(file));
      setDone("saved");
    } catch (err) {
      setError(errorMessage(err, t("No se pudo cargar la imagen", "The image could not be uploaded")));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      onUserUpdated(await deleteProfileImage());
      setDone("removed");
    } catch (err) {
      setError(errorMessage(err, t("No se pudo eliminar la imagen", "The image could not be removed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="profile-photo" role="group" aria-label={t("Foto de perfil", "Profile picture")}>
      <span className="profile-image-preview">
        {user.profile_image_url ? (
          <>
            <UserRound aria-hidden="true" />
            <img
              key={user.profile_image_url}
              src={user.profile_image_url}
              alt={t("Foto de perfil actual", "Current profile picture")}
              onError={(event) => { event.currentTarget.hidden = true; }}
            />
          </>
        ) : (
          <UserRound aria-hidden="true" />
        )}
      </span>
      <div className="profile-image-actions">
        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => void handleFile(event.target.files?.[0])}
        />
        <button className="button-primary" type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
          <ImagePlus aria-hidden="true" />
          {busy ? t("Procesando...", "Processing...") : user.profile_image_url ? t("Reemplazar", "Replace") : t("Elegir imagen", "Choose image")}
        </button>
        {user.profile_image_url && (
          <button className="button-ghost" type="button" disabled={busy} onClick={() => void handleDelete()}>
            <Trash2 aria-hidden="true" />
            {t("Eliminar", "Remove")}
          </button>
        )}
      </div>
      <span className="settings-hint">
        {t(
          "JPG, PNG o WebP, hasta 5 MB. La foto se guarda automáticamente al elegirla; no hace falta usar «Guardar cambios».",
          "JPG, PNG, or WebP, up to 5 MB. The picture is saved automatically when selected; you do not need to use “Save changes”.",
        )}
      </span>
      {done && (
        <p className="settings-ok">
          {done === "saved"
            ? t("Foto de perfil guardada.", "Profile picture saved.")
            : t("Foto de perfil eliminada.", "Profile picture removed.")}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/**
 * El idioma de la interfaz, dentro de la tarjeta de preferencias.
 *
 * Se aplica al elegirlo y se guarda en la cuenta; si el guardado falla, vuelve
 * al idioma anterior.
 *
 * Args (props):
 *   onUserUpdated: a quién avisarle cuando se guarda.
 *
 * Returns:
 *   El desplegable con su rótulo.
 */
function LanguageSetting({ onUserUpdated }: Pick<UserSettingsProps, "onUserUpdated">) {
  const { language, setLanguage, t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");

  const handleLanguageChange = async (nextLanguage: Language) => {
    const previousLanguage = language;
    setLanguage(nextLanguage);
    setStatus("saving");
    setError("");
    try {
      const updated = await updateProfile({ language: nextLanguage });
      onUserUpdated(updated);
    } catch (err) {
      setLanguage(previousLanguage);
      setError(errorMessage(err, t("No se pudo guardar el idioma", "The language could not be saved")));
    } finally {
      setStatus("idle");
    }
  };

  return (
    <div className="settings-field settings-pref">
      <span className="settings-label settings-pref-label">
        <Languages aria-hidden="true" />
        {t("Idioma", "Language")}
      </span>
      <Dropdown
        value={language}
        options={[
          { value: "es", label: "Español" },
          { value: "en", label: "English" },
        ]}
        disabled={status === "saving"}
        onChange={(next) => void handleLanguageChange(next as Language)}
        ariaLabel={t("Idioma de la interfaz", "Interface language")}
      />
      <span className="settings-hint">
        {status === "saving"
          ? t("Guardando...", "Saving...")
          : t("Elegí el idioma de los textos de la aplicación.", "Choose the language used throughout the application.")}
      </span>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/**
 * El tamaño del texto de toda la interfaz, dentro de la tarjeta de preferencias.
 *
 * Se aplica al elegirlo y se guarda en la cuenta; si el guardado falla, vuelve
 * al tamaño anterior.
 *
 * Args (props):
 *   onUserUpdated: a quién avisarle cuando se guarda.
 *
 * Returns:
 *   El desplegable con su rótulo.
 */
function TextSizeSetting({ onUserUpdated }: Pick<UserSettingsProps, "onUserUpdated">) {
  const { textSize, setTextSize, t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");

  const handleTextSizeChange = async (nextTextSize: TextSize) => {
    const previousTextSize = textSize;
    setTextSize(nextTextSize);
    setStatus("saving");
    setError("");
    try {
      onUserUpdated(await updateProfile({ text_size: nextTextSize }));
    } catch (err) {
      setTextSize(previousTextSize);
      setError(errorMessage(err, t("No se pudo guardar el tamaño del texto", "The text size could not be saved")));
    } finally {
      setStatus("idle");
    }
  };

  return (
    <div className="settings-field settings-pref">
      <span className="settings-label settings-pref-label">
        <Type aria-hidden="true" />
        {t("Tamaño del texto", "Text size")}
      </span>
      <Dropdown
        value={textSize}
        options={[
          { value: "small", label: t("Pequeño", "Small") },
          { value: "medium", label: t("Estándar", "Standard") },
          { value: "large", label: t("Grande", "Large") },
        ]}
        disabled={status === "saving"}
        onChange={(next) => void handleTextSizeChange(next as TextSize)}
        ariaLabel={t("Escala tipográfica", "Type scale")}
      />
      <span className="settings-hint">
        {status === "saving"
          ? t("Guardando...", "Saving...")
          : t("Ajustá la lectura de toda la interfaz.", "Adjust text throughout the interface.")}
      </span>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/**
 * El tema claro u oscuro, dentro de la tarjeta de preferencias.
 *
 * Se aplica al elegirlo y se guarda en la cuenta; si el guardado falla, vuelve
 * al tema anterior.
 *
 * Args (props):
 *   onUserUpdated: a quién avisarle cuando se guarda.
 *
 * Returns:
 *   El desplegable con su rótulo.
 */
function ThemeSetting({ onUserUpdated }: Pick<UserSettingsProps, "onUserUpdated">) {
  const { theme, setTheme, t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");

  const handleThemeChange = async (nextTheme: Theme) => {
    const previousTheme = theme;
    setTheme(nextTheme);
    setStatus("saving");
    setError("");
    try {
      onUserUpdated(await updateProfile({ theme: nextTheme }));
    } catch (err) {
      setTheme(previousTheme);
      setError(errorMessage(err, t("No se pudo guardar el tema", "The theme could not be saved")));
    } finally {
      setStatus("idle");
    }
  };

  return (
    <div className="settings-field settings-pref">
      <span className="settings-label settings-pref-label">
        <SunMoon aria-hidden="true" />
        {t("Tema visual", "Color theme")}
      </span>
      <Dropdown
        value={theme}
        options={[
          { value: "system", label: t("Usar configuración del sistema", "Use system setting") },
          { value: "light", label: t("Claro", "Light") },
          { value: "dark", label: t("Oscuro", "Dark") },
        ]}
        disabled={status === "saving"}
        onChange={(next) => void handleThemeChange(next as Theme)}
        ariaLabel={t("Apariencia", "Appearance")}
      />
      <span className="settings-hint">
        {status === "saving"
          ? t("Guardando...", "Saving...")
          : t("Conservá la paleta azul con una apariencia clara u oscura.", "Keep the blue palette with a light or dark appearance.")}
      </span>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/** Activa o desactiva la copia por email de las notificaciones internas. */
function EmailNotificationSetting({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  const [enabled, setEnabled] = useState(user.email_notifications_enabled);
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [error, setError] = useState("");

  const handleChange = async (nextEnabled: boolean) => {
    const previousEnabled = enabled;
    setEnabled(nextEnabled);
    setStatus("saving");
    setError("");
    try {
      onUserUpdated(await updateProfile({ email_notifications_enabled: nextEnabled }));
    } catch (err) {
      setEnabled(previousEnabled);
      setError(
        errorMessage(
          err,
          t(
            "No se pudo guardar la preferencia de correo",
            "The email preference could not be saved",
          ),
        ),
      );
    } finally {
      setStatus("idle");
    }
  };

  return (
    <div className="settings-field settings-pref">
      <span className="settings-label settings-pref-label">
        <Mail aria-hidden="true" />
        {t("Notificaciones por email", "Email notifications")}
      </span>
      <label className="settings-email-notifications">
        <input
          type="checkbox"
          checked={enabled}
          disabled={status === "saving" || !user.email}
          onChange={(event) => void handleChange(event.target.checked)}
        />
        <span>
          {t(
            "Recibir por email una copia de las notificaciones de la aplicación",
            "Receive an email copy of application notifications",
          )}
        </span>
      </label>
      <span className="settings-hint">
        {!user.email
          ? t(
              "Agregá un email a tu perfil para activar esta opción.",
              "Add an email to your profile to enable this option.",
            )
          : status === "saving"
            ? t("Guardando...", "Saving...")
            : t(
                "Las notificaciones seguirán apareciendo también en la campana.",
                "Notifications will continue to appear in the bell as well.",
              )}
      </span>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

/**
 * La tarjeta de preferencias: idioma, tamaño del texto y tema.
 *
 * Van juntas porque funcionan igual: un desplegable que se aplica al elegir y
 * se guarda en la cuenta, sin botón de guardar. Cada una maneja su estado.
 *
 * Args (props):
 *   onUserUpdated: a quién avisarle cuando se guarda alguna.
 *
 * Returns:
 *   La tarjeta, con las tres preferencias una al lado de la otra (o una debajo
 *   de la otra cuando la tarjeta es una columna más).
 */
function PreferencesCard({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  return (
    <section className="settings-card settings-card-wide" aria-label={t("Preferencias", "Preferences")}>
      <div className="settings-card-head">
        <span className="settings-card-icon">
          <SlidersHorizontal aria-hidden="true" />
        </span>
        <div>
          <h2>{t("Preferencias", "Preferences")}</h2>
          <p>{t("Se aplican al elegirlas y quedan guardadas en tu cuenta.", "They apply as soon as you choose them and are saved to your account.")}</p>
        </div>
      </div>

      <div className="settings-prefs">
        <LanguageSetting onUserUpdated={onUserUpdated} />
        <TextSizeSetting onUserUpdated={onUserUpdated} />
        <ThemeSetting onUserUpdated={onUserUpdated} />
        <EmailNotificationSetting user={user} onUserUpdated={onUserUpdated} />
      </div>
    </section>
  );
}

/**
 * La pantalla de configuración de la cuenta.
 *
 * Es solo el armazón: cada tarjeta maneja su propio estado. Componer pantallas
 * con componentes chicos es lo que evita que un archivo termine con quince
 * estados que se pisan entre sí.
 *
 * Los dos formularios de la cuenta, el perfil y la contraseña, van uno al lado
 * del otro, y las preferencias abajo a todo el ancho; en una pantalla ancha,
 * las preferencias son una tercera columna.
 *
 * Args (props):
 *   user: los datos actuales.
 *   onUserUpdated: a quién avisarle si cambian.
 *
 * Returns:
 *   Las tres tarjetas.
 */
export function UserSettings({ user, onUserUpdated }: UserSettingsProps) {
  const { t } = useLanguage();
  return (
    <section className="settings-page" aria-label={t("Configuración", "Settings")}>
      <header className="page-header">
        <h1>{t("Configuración", "Settings")}</h1>
        <p>{t("Administrá tus datos, el idioma y el acceso a tu cuenta.", "Manage your details, language, and account access.")}</p>
      </header>

      <div className="settings-grid">
        <ProfileCard user={user} onUserUpdated={onUserUpdated} />
        <PasswordCard />
        <PreferencesCard user={user} onUserUpdated={onUserUpdated} />
      </div>
    </section>
  );
}
