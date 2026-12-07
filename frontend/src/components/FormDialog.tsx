import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useLanguage } from "../i18n/LanguageContext";

/**
 * Diálogo con un formulario adentro.
 *
 * Hermano de `ConfirmDialog` y con la misma carcasa: lo que cambia es que el
 * cuerpo va dentro de un `<form>`. Confirmar un aviso es apretar un botón;
 * crear algo es llenar campos, y eso trae dos cosas que un diálogo de botones
 * no da: Enter envía, y la validación del navegador corre antes de enviar.
 *
 * Existe porque las altas de varios campos no entran en la columna del
 * explorador. Esa columna mide 340px y está dimensionada para una lista; un
 * formulario con nombre, dominio, rango y características quedaba con los
 * desplegables en cuarenta píxeles, justo los que eligen entre decenas de
 * miles de clases.
 *
 * Args (props):
 *   title: encabezado del diálogo.
 *   subtitle: una línea bajo el título que dice sobre qué se está
 *     trabajando —la entidad que se edita, el axioma que se anota—. Opcional.
 *   children: los campos.
 *   submitLabel: texto del botón que confirma. Sin él no hay botón: pasa
 *     cuando el diálogo no ofrece nada que hacer, como un selector que se
 *     abre sobre un catálogo vacío.
 *   busy: la operación está en curso; apaga los dos botones.
 *   submitDisabled: apaga solo el de confirmar, cuando falta algo.
 *   error: qué salió mal al intentar. Va adentro del diálogo porque el aviso
 *     de la pantalla queda detrás del fondo oscuro: sin esto, un alta
 *     rechazada no mostraba nada y parecía que el botón no hacía nada.
 *   cardClassName: clase extra para la caja, si hace falta otro ancho.
 *   cancelLabel: texto del botón que cierra. "Cancelar" por defecto; un
 *     diálogo que solo muestra algo dice "Cerrar", porque no hay nada que
 *     cancelar.
 *   danger: confirmar borra algo; el botón va en rojo.
 *   onSubmit: qué hacer al enviar.
 *   onCancel: cerrar sin crear nada.
 *
 * Se cierra como cualquier ventana: con la ✕ de arriba, con Escape o con un
 * clic afuera. Mientras hay una operación en curso no se cierra, igual que
 * el botón de cancelar.
 *
 * El título y los botones quedan fijos y lo que se desplaza es el cuerpo: con
 * la caja entera desplazable, la barra se dibujaba sobre el borde redondeado y
 * al bajar se perdían de vista el título y el botón de confirmar.
 *
 * Se dibuja con un portal, al final del documento, y no donde se lo monta.
 * Un diálogo puede abrir otro —las anotaciones de un axioma abren el de
 * agregar una—, y los dos son un `<form>`: uno dentro de otro no es HTML
 * válido, el navegador ignora el de adentro, y confirmar ahí enviaba el de
 * afuera. El portal los separa en el documento.
 *
 * Returns:
 *   El diálogo dibujado sobre el resto de la pantalla.
 */
export function FormDialog({
  title,
  subtitle,
  children,
  submitLabel,
  busy = false,
  submitDisabled = false,
  error = null,
  cardClassName = "",
  cancelLabel,
  danger = false,
  onSubmit,
  onCancel,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  submitLabel?: string;
  busy?: boolean;
  submitDisabled?: boolean;
  error?: string | null;
  /** Confirmar borra algo: el botón va en rojo, como en `ConfirmDialog`. */
  danger?: boolean;
  /**
   * Clase extra para la caja, cuando el formulario necesita otro ancho.
   *
   * Sigue la convención de los demás modales (`modal-card-wide`,
   * `modal-card-role`): el ancho por defecto sirve para un texto de
   * confirmación, no para dos desplegables uno al lado del otro.
   */
  cardClassName?: string;
  cancelLabel?: string;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  // `backdrop` es un ref a un elemento: el atributo `ref={backdrop}` hace que
  // React guarde en `backdrop.current` el nodo del DOM al montar.
  // `backdropClick` es un ref común: un valor que persiste entre renders y que
  // no se dibuja. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const backdrop = useRef<HTMLDivElement>(null);
  // Dónde empezó el clic: cerrar solo si empezó y terminó en el fondo. Sin
  // esto, seleccionar texto de un campo y soltar afuera cerraba el diálogo.
  const backdropClick = useRef(false);

  useEffect(() => {
    // El listener va en un efecto porque es externo a React: se registra en
    // `document`, y la limpieza lo quita al cerrar el diálogo.
    const handleKeyDown = (event: KeyboardEvent) => {
      // Un Escape ya atendido era para otra cosa: cerrar las sugerencias
      // del autocompletado o un menú de fila, no el diálogo.
      if (event.key !== "Escape" || event.defaultPrevented || busy) return;
      // Solo el de arriba: un diálogo abierto desde otro se cierra solo, y
      // el de abajo sigue como estaba.
      const openDialogs = document.querySelectorAll(".modal-backdrop");
      if (openDialogs[openDialogs.length - 1] !== backdrop.current) return;
      event.stopPropagation();
      onCancel();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  // `createPortal(contenido, destino)` dibuja el contenido en otro nodo del
  // DOM, acá `document.body`, aunque en el árbol de React siga siendo hijo de
  // este componente: conserva sus props, su contexto y sus eventos.
  return createPortal(
    <div
      ref={backdrop}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        backdropClick.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropClick.current && event.target === event.currentTarget && !busy) onCancel();
        backdropClick.current = false;
      }}
    >
      <form
        className={`modal-card confirm-dialog form-dialog ${cardClassName}`.trim()}
        onSubmit={(event) => {
          event.preventDefault();
          // En React los eventos suben por el árbol de componentes y no por el
          // del documento, así que el portal no alcanza: sin esto el submit de
          // un diálogo abierto desde otro llegaba también al de afuera.
          event.stopPropagation();
          if (busy || submitDisabled) return;
          onSubmit();
        }}
      >
        <div className="form-dialog-head">
          <div className="modal-header-text">
            <h2>{title}</h2>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button
            className="form-dialog-close"
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label={t("Cerrar", "Close")}
            title={t("Cerrar (Esc)", "Close (Esc)")}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="confirm-dialog-body form-dialog-body">
          {error && (
            <p className="form-dialog-error" role="alert">
              {error}
            </p>
          )}
          {children}
        </div>
        <div className="modal-actions form-dialog-actions">
          <button className="modal-button-ghost" type="button" onClick={onCancel} disabled={busy}>
            {cancelLabel ?? t("Cancelar", "Cancel")}
          </button>
          {submitLabel !== undefined && (
            <button
              className={danger ? "button-primary button-primary-danger" : "button-primary"}
              type="submit"
              disabled={busy || submitDisabled}
            >
              {busy ? t("Procesando…", "Processing…") : submitLabel}
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}
