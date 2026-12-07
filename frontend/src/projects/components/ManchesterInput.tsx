import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { MATCH_RANKS, matchRank } from "../../components/searchRank";
import { localName } from "../../ontology/iri";
import { manchesterNames, manchesterToken, PARTIAL_NAME, QUANTIFIER_WORDS } from "../manchester";

/** De qué tipo es una entidad, para poder decirlo en la lista y para ordenar
 *  las sugerencias según lo que se espera en esa posición. */
export type EntityKind = "class" | "object" | "data" | "individual" | "datatype";

/** Una entidad ofrecida por el autocompletado. */
export type ManchesterEntity = { value: string; label: string; kind: EntityKind };

const KIND_LABEL: Record<EntityKind, string> = {
  class: "clase",
  object: "object property",
  data: "data property",
  individual: "individuo",
  datatype: "tipo de dato",
};

/** Cuántas sugerencias se muestran. Más no entra en pantalla y tampoco ayuda:
 *  si hicieran falta cuarenta, lo que falta es escribir una letra más. */
const SUGGESTION_LIMIT = 20;

/** Lo que se está escribiendo justo antes del cursor.
 *
 * `quoted` dice si viene de una comilla abierta: eso cambia hasta dónde hay
 * que reemplazar al insertar, porque el nombre que se inserta trae sus dos
 * comillas y la de cierre puede ya estar escrita.
 */
function currentWord(value: string, caret: number) {
  // El cursor puede haber quedado más allá del texto si el valor cambió desde
  // afuera —al elegir otro axioma, por ejemplo—.
  const position = Math.min(caret, value.length);
  const before = value.slice(0, position);

  // Lo que va entre comillas dobles es un valor, no nombres: ahí no se sugiere
  // nada, y un apóstrofo de adentro ("it's") no abre un nombre citado. Los
  // literales cerrados se tapan con espacios para no mover las posiciones; si
  // queda una comilla doble, el cursor está adentro de uno.
  const withoutLiterals = before.replace(/"(?:[^"\\]|\\.)*"/g, (literal) => " ".repeat(literal.length));
  if (withoutLiterals.includes('"')) {
    return { text: "", start: position, quoted: false };
  }

  // Una comilla sin cerrar es un nombre con espacios a medio escribir.
  const quote = withoutLiterals.lastIndexOf("'");
  if (quote !== -1 && !withoutLiterals.slice(quote + 1).includes("'")) {
    return { text: before.slice(quote + 1), start: quote, quoted: true };
  }

  const bare = withoutLiterals.match(PARTIAL_NAME);
  return bare
    ? { text: bare[0], start: position - bare[0].length, quoted: false }
    : { text: "", start: position, quoted: false };
}

/**
 * Campo de texto Manchester con autocompletado de entidades.
 *
 * El texto va en el vocabulario que se ve: si la pantalla está en etiquetas,
 * se escribe la etiqueta. Es lo que hace Protégé, cuyo editor de expresiones
 * parsea con el mismo render con el que dibuja el árbol.
 *
 * Elegir de la lista no es solo comodidad. Quien escribe a mano deja que el
 * nombre se resuelva por coincidencia, y cuando dos entidades comparten uno la
 * resolución se rinde a propósito para no adivinar mal. Desde acá se inserta
 * una forma que identifica a la entidad elegida: su nombre, o el final de su
 * IRI si el nombre lo comparte otra —y eso se ve en gris en la lista, para
 * saber cuál es cuál—.
 *
 * La lista se ancla debajo del campo y no en el cursor: para un área de cuatro
 * renglones alcanza, y seguir al cursor dentro de un `textarea` obliga a medir
 * el texto con un elemento espejo.
 *
 * Args (props):
 *   value: el texto, con los nombres visibles.
 *   onChange: qué hacer con el texto nuevo.
 *   entities: entre qué entidades sugiere.
 *   disabled, rows, placeholder, autoFocus, id: como en un `textarea`.
 *   className: la clase del área de texto. Cada pantalla tiene la suya —el
 *     campo de la descripción de clase es más bajo que el de un axioma— y el
 *     autocompletado no decide eso.
 *
 * Returns:
 *   El campo con su lista de sugerencias.
 */
export function ManchesterInput({
  value,
  onChange,
  entities,
  disabled = false,
  rows = 4,
  placeholder,
  autoFocus = false,
  className = "oe-ax-manchester-textarea",
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  entities: ManchesterEntity[];
  disabled?: boolean;
  rows?: number;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  id?: string;
}) {
  // Refs a elementos del DOM: permiten leer y mover el cursor del área de texto
  // y desplazar la lista de sugerencias. Los `useMemo` de abajo evitan
  // recalcular nombres y sugerencias en cada tecla si no cambió lo que usan.
  // Ver la explicación completa en `projects/hooks/useEditingLock.ts`.
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  const word = useMemo(() => currentWord(value, caret), [value, caret]);

  // Cómo se escribe cada entidad sin ambigüedad. Se arma una vez por lista.
  const names = useMemo(() => manchesterNames(entities), [entities]);

  // Qué se espera en esta posición. Después de un cuantificador viene el
  // relleno, nunca otra propiedad. No se esconde nada: se ordena, que con
  // decenas de miles de entidades es lo que realmente se nota.
  const expectsFiller = useMemo(() => {
    const before = value.slice(0, word.start).trimEnd().replace(/\s+\d+$/, "");
    const previous = before.match(/[A-Za-z_][\w.-]*$/);
    return previous ? QUANTIFIER_WORDS.includes(previous[0]) : false;
  }, [value, word.start]);

  // Las formas en minúsculas se resuelven una vez por lista y no en cada
  // tecla: sobre las 38.000 clases de go-basic son dos `toLowerCase` por
  // entidad y por pulsación.
  const index = useMemo(
    () =>
      entities.map((entity) => ({
        entity,
        name: entity.label.toLowerCase(),
        tail: localName(entity.value).toLowerCase(),
      })),
    [entities],
  );

  const suggestions = useMemo(() => {
    const needle = word.text.trim().toLowerCase();
    if (!needle) return [];

    const weighted: { entity: ManchesterEntity; weight: number }[] = [];
    for (const entry of index) {
      const base = matchRank(entry.name, entry.tail, needle);
      if (base === null) continue;
      // Una propiedad donde va un relleno no se esconde, se posterga: la
      // heurística mira el token anterior y puede equivocarse.
      const fits = expectsFiller
        ? entry.entity.kind !== "object" && entry.entity.kind !== "data"
        : true;
      weighted.push({ entity: entry.entity, weight: base + (fits ? 0 : MATCH_RANKS) });
    }

    return weighted
      .sort((a, b) => a.weight - b.weight || a.entity.label.localeCompare(b.entity.label))
      .slice(0, SUGGESTION_LIMIT)
      .map((entry) => entry.entity);
  }, [index, word.text, expectsFiller]);

  const visible = open && !disabled && suggestions.length > 0;

  // La fila marcada, acotada a lo que hay: al cambiar lo que se sugiere el
  // índice guardado puede quedar fuera de rango, y el cursor se mueve con el
  // mouse o con las flechas sin que se escriba nada.
  const active = Math.min(highlighted, Math.max(suggestions.length - 1, 0));

  // La lista tiene alto máximo y scroll, así que bajar con las flechas más
  // allá de lo que entra dejaba marcada una fila que no se veía. Se mueve el
  // scroll de la lista a mano y no con `scrollIntoView`: ese puede llevarse
  // también el de la página, y acá lo único que tiene que moverse es la lista.
  useEffect(() => {
    if (!visible) return;
    const list = listRef.current;
    const entry = list?.children[active] as HTMLElement | undefined;
    if (!list || !entry) return;

    const top = entry.offsetTop;
    const bottom = top + entry.offsetHeight;
    if (top < list.scrollTop) {
      list.scrollTop = top;
    } else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [active, visible, suggestions]);


  const insert = (entity: ManchesterEntity) => {
    const token = names.tokenFor(entity.value, entity.label);
    // El nombre insertado trae sus dos comillas. Si la de cierre ya estaba
    // escrita —se abrió comillas y el cursor quedó adentro—, se la consume en
    // vez de dejar dos.
    const end =
      word.quoted && value.slice(caret, caret + 1) === "'" ? caret + 1 : caret;
    onChange(value.slice(0, word.start) + token + value.slice(end));
    setOpen(false);

    // El cursor queda después de lo insertado, listo para seguir escribiendo.
    // Va en el frame siguiente porque el valor nuevo todavía no se pintó.
    const position = word.start + token.length;
    window.requestAnimationFrame(() => {
      const area = areaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(position, position);
      setCaret(position);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!visible) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlighted((active + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((active - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" || event.key === "Tab") {
      // Solo con la lista abierta: si no, Enter tiene que seguir haciendo un
      // salto de línea y Tab, saltar de campo.
      event.preventDefault();
      insert(suggestions[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="oe-manchester-input">
      <textarea
        ref={areaRef}
        id={id}
        className={className}
        value={value}
        rows={rows}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded={visible}
        onChange={(event) => {
          setCaret(event.target.selectionStart ?? 0);
          setOpen(true);
          setHighlighted(0);
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
        onClick={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
        // Cerrar al salir del campo, pero no antes de que el clic en una fila
        // llegue a registrarse.
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
      />

      {visible && (
        <ul className="oe-manchester-suggestions" role="listbox" ref={listRef}>
          {suggestions.map((entity, index) => {
            const token = names.tokenFor(entity.value, entity.label);
            return (
              <li key={`${entity.kind}-${entity.value}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  className={`oe-manchester-suggestion ${index === active ? "is-active" : ""}`}
                  // `mousedown` y no `click`: el clic llega después del blur del
                  // área, y para entonces la lista ya no está en pantalla.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    insert(entity);
                  }}
                  onMouseEnter={() => setHighlighted(index)}
                  title={entity.value}
                >
                  <span className="oe-manchester-suggestion-name">{entity.label}</span>
                  {/* Cuando el nombre lo comparte otra, cómo se va a escribir. */}
                  {token !== manchesterToken(entity.label) && (
                    <span className="oe-manchester-suggestion-form">{token}</span>
                  )}
                  <span className="oe-manchester-suggestion-kind">{KIND_LABEL[entity.kind]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
