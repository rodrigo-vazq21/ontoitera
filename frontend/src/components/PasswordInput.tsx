import { useState } from "react";
import type { InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLanguage } from "../i18n/LanguageContext";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/** Campo de contraseña con un control accesible para mostrar u ocultar el texto. */
export function PasswordInput({ disabled, ...inputProps }: PasswordInputProps) {
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const actionLabel = visible
    ? t("Ocultar contraseña", "Hide password")
    : t("Mostrar contraseña", "Show password");

  return (
    <span className="password-input">
      <input {...inputProps} disabled={disabled} type={visible ? "text" : "password"} />
      <button
        className="password-visibility"
        type="button"
        disabled={disabled}
        aria-label={actionLabel}
        aria-pressed={visible}
        title={actionLabel}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </span>
  );
}
