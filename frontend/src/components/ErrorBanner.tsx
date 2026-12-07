import type { ReactNode } from "react";
import { CircleAlert, X } from "lucide-react";

import { useLanguage } from "../i18n/LanguageContext";

/**
 * Un error que ocupa una pantalla o una tarjeta.
 *
 * Vive acá para que todas las pestañas lo muestren igual, con el icono de
 * alerta. Los errores de un formulario o de un diálogo no van acá: van junto a
 * lo que hay que corregir.
 *
 * Args (props):
 *   children: el mensaje.
 *   onClose: qué hacer al cerrarlo. Sin esto no lleva la X, para los errores
 *     que se van solos o que no se pueden descartar.
 *
 * Returns:
 *   El aviso.
 */
export function ErrorBanner({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  // Los parámetros de arriba son las props, destructuradas: `{ children,
  // onClose }` toma esos campos del objeto que recibe el componente. `onClose?`
  // indica que es opcional. El tipo `ReactNode` admite cualquier cosa que React
  // pueda dibujar: texto, números, elementos o listas de ellos.
  const { t } = useLanguage();

  // `{onClose && (...)}` es renderizado condicional: si `onClose` no existe, la
  // expresión da `undefined`, que React no dibuja. `role="alert"` hace que los
  // lectores de pantalla anuncien el mensaje al aparecer.
  return (
    <p className="oe-error-text oe-error-banner" role="alert">
      <CircleAlert aria-hidden="true" />
      <span>{children}</span>
      {onClose && (
        <button
          className="oe-icon-button"
          type="button"
          onClick={onClose}
          aria-label={t("Cerrar", "Close")}
          title={t("Cerrar", "Close")}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </p>
  );
}
