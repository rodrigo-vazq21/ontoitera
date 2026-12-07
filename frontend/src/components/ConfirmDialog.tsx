import { useLanguage } from "../i18n/LanguageContext";

/**
 * Diálogo de confirmación de la aplicación.
 *
 * Reemplaza a `window.confirm`, que abre un cuadro del navegador: se ve ajeno
 * al resto de la interfaz, no se puede dar contexto más allá de una línea de
 * texto y bloquea la pestaña entera mientras está abierto.
 *
 * Vive acá y no dentro de una pantalla porque lo usan varias; los estilos son
 * los del resto de los modales (`modal-backdrop`, `modal-card`).
 *
 * Un **componente** es una función que recibe un objeto de datos —sus *props*—
 * y devuelve lo que hay que dibujar. No decide nada por su cuenta: el que lo
 * usa le pasa los textos y las dos funciones a llamar, y se queda con el
 * control de qué pasa al confirmar o cancelar.
 *
 * Args (props):
 *   title: encabezado del diálogo.
 *   children: el cuerpo. Es lo que se escribe *entre* las etiquetas al usarlo,
 *     y React lo pasa como una prop más.
 *   confirmLabel: texto del botón de confirmar.
 *   busy: la acción está en curso; apaga los dos botones.
 *   confirmDisabled: apaga solo el de confirmar.
 *   danger: la acción borra o descarta algo; el botón de confirmar va en rojo.
 *   cardClassName: clase extra para la caja, si hace falta otro ancho.
 *   onConfirm: qué hacer al confirmar.
 *   onCancel: qué hacer al cancelar o cerrar.
 *
 * Returns:
 *   El diálogo dibujado sobre el resto de la pantalla.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busy = false,
  confirmDisabled = false,
  danger = false,
  cardClassName = "",
  onConfirm,
  onCancel,
}: {
  title: string;
  /** Cuerpo del diálogo: lo que hay que saber antes de confirmar. */
  children: React.ReactNode;
  confirmLabel: string;
  /** Deshabilita los botones mientras la acción está en curso. */
  busy?: boolean;
  /**
   * Deshabilita solo el botón de confirmar.
   *
   * Aparte de `busy` a propósito: usar `busy` para "no hay nada que confirmar"
   * apagaba también Cancelar y dejaba al usuario encerrado en el diálogo.
   */
  confirmDisabled?: boolean;
  /**
   * La acción borra o descarta algo que no se recupera desde acá: el botón de
   * confirmar va en rojo, para que no se lea como un paso más.
   */
  danger?: boolean;
  /**
   * Clase extra para la caja, cuando un diálogo necesita otro ancho.
   *
   * Sigue la convención de los demás modales (`modal-card-wide`,
   * `modal-card-role`): el ancho por defecto sirve para un texto de
   * confirmación, no para uno que muestre listas.
   */
  cardClassName?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal-card confirm-dialog ${cardClassName}`.trim()}>
        <h2>{title}</h2>
        <div className="confirm-dialog-body">{children}</div>
        <div className="modal-actions">
          <button className="modal-button-ghost" type="button" onClick={onCancel} disabled={busy}>
            {t("Cancelar", "Cancel")}
          </button>
          <button
            className={danger ? "button-primary button-primary-danger" : "button-primary"}
            type="button"
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
          >
            {busy ? t("Procesando…", "Processing…") : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
