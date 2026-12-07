import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { useLanguage } from "../i18n/LanguageContext";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

import { rankOptions } from "./searchRank";

/** Una opción del desplegable. */
export type DropdownOption = {
  value: string;
  label: string;
  /** Un dato al costado, en gris: la versión de un razonador, cuántas etiquetas. */
  hint?: string;
  /**
   * Lo que distingue a esta opción de otra con el mismo nombre: el final de
   * su IRI, cuando dos clases comparten la etiqueta. Va al costado y también
   * en el botón, porque sin él, elegida una, no se sabía cuál había quedado.
   */
  qualifier?: string;
  /** Lo que explica la opción, al pasar el mouse. */
  title?: string;
  /** El grupo al que pertenece; las opciones de un grupo van seguidas. */
  group?: string;
  disabled?: boolean;
};

/** Dónde se dibuja la lista, en coordenadas de la ventana. */
type Anchor = {
  /** Uno de los dos: la lista se ancla a un borde del botón y crece hacia el otro. */
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  minWidth: number;
  maxWidth: number;
  width?: number;
  maxHeight: number;
};

/** Separación entre el botón y la lista, y margen contra los bordes. */
const GAP = 6;
const MARGIN = 8;
/** Alto máximo de la lista; lo que no entra se recorre con scroll. */
const MAX_HEIGHT = 340;
/** Con menos lugar que esto abajo, la lista se abre hacia arriba si arriba hay más. */
const MIN_ROOM = 180;
/** Desde cuántas opciones aparece el buscador: con menos se leen de un vistazo. */
const SEARCH_FROM = 12;
/**
 * Cuántas se dibujan como mucho. Un catálogo de go-basic son 52.000 clases, y
 * un botón por cada una cuelga la pestaña: se muestran las que mejor coinciden
 * y se pide buscar para acotar.
 */
const RENDER_LIMIT = 200;
/** Cuánto dura lo tipeado para saltar a una opción por su inicial. */
const TYPEAHEAD_MS = 700;

/**
 * El desplegable de la aplicación: un botón que abre una lista propia.
 *
 * Reemplaza al `select` del navegador, cuya lista la dibuja el sistema —con
 * su azul y su letra— y no deja poner al lado un dato secundario. Todos los
 * desplegables se ven y se manejan igual: la elegida va con una tilde, cada
 * opción puede llevar un dato en gris, y con muchas opciones aparece un
 * buscador arriba.
 *
 * La lista se dibuja en `body`, contra la ventana, como el menú de las filas:
 * así no la recorta el scroll de un panel ni la tapa un diálogo. Se cierra al
 * elegir, con Escape, al tocar fuera y al scrollear la pantalla.
 *
 * Con el teclado: las flechas abren y recorren, Inicio y Fin van a los
 * extremos, Enter elige y Escape cierra sin elegir. Sin buscador, tipear salta
 * a la opción que empieza con eso, como en un `select`.
 *
 * Args (props):
 *   value: la opción elegida.
 *   options: entre cuáles elegir.
 *   onChange: avisa la nueva, solo si cambió.
 *   placeholder: lo que muestra el botón si `value` no es ninguna opción.
 *   ariaLabel: qué se elige, para el lector de pantalla.
 *   className: para el envoltorio, que decide el ancho según dónde va.
 *   triggerClassName: el aspecto del botón. Por defecto, un campo con borde;
 *     el selector de razonador y el título del editor traen el suyo.
 *   menuWidth: un ancho fijo para la lista. Sin él, tiene al menos el del botón.
 *   menuOffset: cuánto se corre la lista a la izquierda o a la derecha del botón.
 *   showChevron: si va la flecha; el título del editor la saca cuando no hay
 *     entre qué elegir.
 *   onOpen: avisa que la lista se está por abrir, para quien arma sus
 *     opciones recién cuando hacen falta.
 */
export function Dropdown({
  value,
  options,
  onChange,
  disabled = false,
  placeholder,
  ariaLabel,
  title,
  className,
  triggerClassName = "dd-field",
  menuWidth,
  menuOffset = 0,
  showChevron = true,
  onOpen,
}: {
  value: string;
  options: readonly DropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  className?: string;
  triggerClassName?: string;
  menuWidth?: number;
  menuOffset?: number;
  showChevron?: boolean;
  onOpen?: () => void;
}) {
  const { t } = useLanguage();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [query, setQuery] = useState("");
  // Los tres primeros son refs a elementos: se pasan con `ref={...}` y React
  // guarda ahí el nodo del DOM, que se usa para medir, enfocar y detectar
  // clics. `typed` es un ref común: guarda lo tecleado para la búsqueda por
  // teclado sin provocar un render. `useId` genera un identificador único y
  // estable por instancia del componente, para los atributos de accesibilidad.
  // Ver la explicación completa en `projects/hooks/useEditingLock.ts`.
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const listId = useId();
  // Si se deshabilita con la lista abierta —empezó a guardarse algo—, se cierra.
  // Valor derivado: se calcula en cada render a partir del estado y las props,
  // en vez de guardarse en otro estado que habría que mantener sincronizado.
  const open = anchor !== null && !disabled;
  const searchable = options.length > SEARCH_FROM;
  const selected = options.find((option) => option.value === value);

  // `useMemo` guarda el resultado y lo recalcula solo si cambian `options` o
  // `query`. La lista puede tener miles de opciones, y filtrarla en cada render
  // sería costoso.
  const matching = useMemo(() => rankOptions(options, query), [options, query]);
  const shown = matching.length > RENDER_LIMIT ? matching.slice(0, RENDER_LIMIT) : matching;

  useEffect(() => {
    if (!open) return;

    // Solo mientras la lista está abierta: `open` está en las dependencias, y
    // la limpieza quita los listeners al cerrarse.
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setAnchor(null);
    };
    // El scroll de la propia lista no la cierra; el de la pantalla sí, porque
    // la lista quedaría flotando lejos de su botón.
    const scrolled = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setAnchor(null);
    };
    const close = () => setAnchor(null);

    document.addEventListener("mousedown", outside);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", close);

    // El foco arranca en el buscador si lo hay, y si no en la elegida.
    if (searchRef.current) {
      searchRef.current.focus();
    } else {
      const menu = menuRef.current;
      (
        menu?.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)') ??
        menu?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')
      )?.focus();
    }

    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setAnchor(null);
      return;
    }
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;

    const below = window.innerHeight - box.bottom - GAP - MARGIN;
    const above = box.top - GAP - MARGIN;
    // Se abre hacia arriba cuando abajo no entra y arriba hay más lugar: al pie
    // de un diálogo, la lista caía fuera de la pantalla.
    const upward = below < MIN_ROOM && above > below;
    const room = upward ? above : below;
    const available = window.innerWidth - 2 * MARGIN;
    const width = menuWidth !== undefined ? Math.min(menuWidth, available) : undefined;
    const minWidth = Math.min(Math.max(box.width, searchable ? 260 : 0), available);

    // Sin ancho fijo, la lista mide lo que miden sus opciones, y crece hacia
    // donde hay lugar. Un botón en la mitad derecha de la ventana la abre
    // alineada a su borde derecho, hacia la izquierda: anclada a la izquierda,
    // al lado del borde de la ventana le quedaban unos píxeles, y los nombres
    // se partían letra por letra.
    const towardLeft =
      width === undefined && box.left + box.width / 2 > window.innerWidth / 2;
    const horizontal = towardLeft
      ? (() => {
          const right = Math.max(MARGIN, window.innerWidth - box.right - menuOffset);
          return { right, maxWidth: window.innerWidth - right - MARGIN };
        })()
      : (() => {
          const left = Math.max(
            MARGIN,
            Math.min(box.left + menuOffset, window.innerWidth - (width ?? minWidth) - MARGIN),
          );
          return { left, maxWidth: window.innerWidth - left - MARGIN };
        })();

    onOpen?.();
    setQuery("");
    setAnchor({
      ...horizontal,
      ...(upward ? { bottom: window.innerHeight - box.top + GAP } : { top: box.bottom + GAP }),
      minWidth: width ?? minWidth,
      width,
      maxHeight: Math.max(Math.min(MAX_HEIGHT, room), 120),
    });
  };

  const closeToButton = () => {
    setAnchor(null);
    buttonRef.current?.focus();
  };

  const choose = (next: string) => {
    closeToButton();
    if (next !== value) onChange(next);
  };

  const enabledOptions = () =>
    Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
    );

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = enabledOptions();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const inSearch = document.activeElement === searchRef.current;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length === 0) return;
      if (inSearch) {
        items[event.key === "ArrowDown" ? 0 : items.length - 1]?.focus();
      } else if (event.key === "ArrowUp" && at === 0 && searchRef.current) {
        // Desde la primera, subir vuelve al buscador.
        searchRef.current.focus();
      } else {
        const step = event.key === "ArrowDown" ? 1 : -1;
        items[(at + step + items.length) % items.length]?.focus();
      }
    } else if ((event.key === "Home" || event.key === "End") && !inSearch) {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Escape") {
      // Atendido: dentro de un diálogo, este Escape cierra la lista y no el
      // diálogo entero.
      event.preventDefault();
      closeToButton();
    } else if (event.key === "Tab") {
      setAnchor(null);
    } else if (event.key === "Enter" && inSearch) {
      // En el buscador, Enter elige la primera que coincide.
      event.preventDefault();
      const first = items[0];
      if (first?.dataset.value !== undefined) choose(first.dataset.value);
    } else if (
      !inSearch &&
      event.key.length === 1 &&
      event.key !== " " &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      if (searchRef.current) {
        // Con buscador, tipear sobre una opción sigue escribiendo en él.
        event.preventDefault();
        setQuery((current) => current + event.key);
        searchRef.current.focus();
        return;
      }
      const now = event.timeStamp;
      const text = now - typed.current.at > TYPEAHEAD_MS ? event.key : typed.current.text + event.key;
      typed.current = { text, at: now };
      const needle = text.toLowerCase();
      items.find((item) => (item.dataset.label ?? "").toLowerCase().startsWith(needle))?.focus();
    }
  };

  const menu = open && anchor && (
    <div
      ref={menuRef}
      id={listId}
      className="dd-menu"
      style={{
        left: anchor.left,
        right: anchor.right,
        top: anchor.top,
        bottom: anchor.bottom,
        minWidth: anchor.minWidth,
        maxWidth: anchor.maxWidth,
        width: anchor.width,
        maxHeight: anchor.maxHeight,
      }}
      onKeyDown={handleMenuKeyDown}
    >
      {searchable && (
        <label className="dd-search">
          <Search aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Buscar…", "Search…")}
            aria-label={
              ariaLabel ? `${t("Buscar en", "Search in")} ${ariaLabel.toLowerCase()}` : t("Buscar", "Search")
            }
            aria-controls={`${listId}-options`}
          />
        </label>
      )}
      <div className="dd-options" id={`${listId}-options`} role="listbox" aria-label={ariaLabel}>
        {shown.length === 0 ? (
          <p className="dd-empty">{query ? t("Ninguna coincide.", "No matches.") : t("No hay opciones.", "No options.")}</p>
        ) : (
          shown.map((option, index) => {
            const isSelected = option.value === value;
            const startsGroup = option.group && option.group !== shown[index - 1]?.group;
            return (
              <Fragment key={option.value}>
                {startsGroup && (
                  <div className="dd-group" role="presentation">
                    {option.group}
                  </div>
                )}
                <button
                  className="dd-option"
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  title={option.title || undefined}
                  data-value={option.value}
                  data-label={option.label}
                  onClick={() => choose(option.value)}
                >
                  <span className="dd-option-label">{option.label}</span>
                  {option.qualifier && <span className="dd-qualifier">{option.qualifier}</span>}
                  {option.hint && <span className="dd-option-hint">{option.hint}</span>}
                  {isSelected && <Check className="dd-option-check" aria-hidden="true" />}
                </button>
              </Fragment>
            );
          })
        )}
      </div>
      {matching.length > shown.length && (
        <p className="dd-note">
          {t(
            `${shown.length} de ${matching.length}. Escribí para acotar.`,
            `${shown.length} of ${matching.length}. Type to narrow it down.`,
          )}
        </p>
      )}
    </div>
  );

  return (
    <span className={`dd ${className ?? ""}`.trim()}>
      <button
        ref={buttonRef}
        className={triggerClassName}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={
          ariaLabel
            ? `${ariaLabel}: ${selected?.label ?? placeholder ?? ""}${selected?.qualifier ? ` (${selected.qualifier})` : ""}`
            : undefined
        }
        title={title}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            toggle();
          }
        }}
      >
        <span className={`dd-value ${selected ? "" : "is-placeholder"}`.trim()}>
          {selected?.label ?? placeholder ?? ""}
        </span>
        {selected?.qualifier && <span className="dd-qualifier">{selected.qualifier}</span>}
        {showChevron && <ChevronDown className="dd-chevron" aria-hidden="true" />}
      </button>
      {menu && createPortal(menu, document.body)}
    </span>
  );
}
