import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { MoreVertical } from "lucide-react";

/** Una opción del menú. `danger` la pinta en rojo: borrar no se ofrece igual
 *  que editar. */
export type RowMenuItem = {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
};

/** Cuánto mide una opción y cuánto el relleno de la caja, para saber si el
 *  menú entra abajo del botón antes de dibujarlo. */
const ITEM_HEIGHT = 33;
const POPUP_PADDING = 8;

/** Dónde se dibuja el menú, en coordenadas de la ventana. */
type Anchor = { right: number; top?: number; bottom?: number };

/**
 * El menú de tres puntos que cierra una fila.
 *
 * Existe porque las acciones sueltas no escalan: una fila con lápiz y cruz ya
 * son dos botones que hay que separar del texto, y en una tabla de anotaciones
 * largas esos íconos quedan pegados al valor y se aprietan por error. Con el
 * menú la fila tiene un solo punto de entrada y las opciones se leen por su
 * nombre, no por un dibujo.
 *
 * El menú se posiciona contra la ventana y no contra la fila. Las listas de
 * anotaciones tienen alto máximo y scroll propio, y un menú posicionado
 * adentro lo recorta ese scroll: en la última fila —justo donde más se usa— no
 * se veía. Contra la ventana no lo recorta nadie, a cambio de que haya que
 * cerrarlo cuando algo se mueve debajo.
 *
 * Se cierra al elegir, al apretar Escape, al tocar fuera y al scrollear. Lo de
 * tocar fuera va con un `mousedown` en el documento y no con el `blur` del
 * botón: el clic en una opción llega después del blur, y con blur el menú ya
 * no estaba cuando el clic aterrizaba.
 *
 * Args (props):
 *   label: qué nombra el menú, para el lector de pantalla.
 *   items: las opciones, en orden.
 *   disabled: hay algo en curso; no se abre.
 *   trigger: un botón con texto en lugar de los tres puntos, para un menú de
 *     acciones de cabecera como "Refactorizar".
 *
 * Returns:
 *   El botón con su menú.
 */
export function RowMenu({
  label,
  items,
  disabled = false,
  trigger,
}: {
  label: string;
  items: RowMenuItem[];
  disabled?: boolean;
  trigger?: { content: ReactNode; className: string };
}) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  // Refs a elementos del DOM: React guarda el nodo en `current` a través del
  // atributo `ref={...}`. `useId` genera un identificador único por instancia,
  // para los atributos de accesibilidad. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const popupRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const isOpen = anchor !== null;

  useEffect(() => {
    if (!isOpen) return;

    const handleOutside = (event: MouseEvent) => {
      if (!popupRef.current?.contains(event.target as Node)) setAnchor(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Atendido: dentro de un diálogo, este Escape cierra el menú y no el
      // diálogo entero.
      event.preventDefault();
      setAnchor(null);
    };
    // Cerrar y no reposicionar: seguir al botón mientras se scrollea obliga a
    // recalcular en cada cuadro, y quien scrollea con el menú abierto ya no
    // está mirando esa fila.
    const close = () => setAnchor(null);

    document.addEventListener("mousedown", handleOutside);
    // En captura, para llegar antes que el diálogo que lo contiene.
    document.addEventListener("keydown", escape, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  const toggle = () => {
    if (isOpen) {
      setAnchor(null);
      return;
    }

    const button = buttonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const height = items.length * ITEM_HEIGHT + POPUP_PADDING;
    // Se abre hacia arriba cuando abajo no entra: en la última fila de una
    // tabla larga, el menú caía fuera de la pantalla.
    const fitsBelow = rect.bottom + height + 8 <= window.innerHeight;

    setAnchor({
      right: window.innerWidth - rect.right,
      ...(fitsBelow
        ? { top: rect.bottom + 4 }
        : { bottom: window.innerHeight - rect.top + 4 }),
    });
  };

  return (
    <div className="row-menu" ref={popupRef}>
      <button
        ref={buttonRef}
        className={trigger ? trigger.className : "row-menu-trigger"}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        disabled={disabled}
        onClick={toggle}
      >
        {trigger ? trigger.content : <MoreVertical aria-hidden="true" />}
      </button>

      {anchor && (
        <div className="row-menu-popup" role="menu" id={menuId} style={anchor}>
          {items.map((item) => (
            <button
              key={item.label}
              className={`row-menu-item ${item.danger ? "row-menu-item-danger" : ""}`.trim()}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setAnchor(null);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
