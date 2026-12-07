import { useEffect } from "react";
import type { RefObject } from "react";

/**
 * Avisa cuando el usuario hace click fuera de un elemento.
 *
 * Sirve para cerrar un panel desplegable: el menu de notificaciones, el
 * selector de idioma. No usa `mouseleave` ni hover a proposito: el panel se
 * abre con click, asi que mover el mouse hacia adentro del panel —para
 * clickear algo— no tiene que cerrarlo.
 *
 * Es un **hook**: una funcion que usa las herramientas de React y que se llama
 * desde un componente. Por convencion su nombre empieza con `use`. Se ejecuta
 * en cada render del componente que lo usa.
 *
 * Args:
 *   ref: referencia al elemento "de adentro". Un click sobre el o sobre
 *     cualquier cosa que contenga no cuenta como afuera.
 *   onOutside: que hacer cuando el click fue afuera.
 *   enabled: en false el hook no escucha nada. Se pasa el estado de "panel
 *     abierto": no tiene sentido tener un listener global mientras el panel
 *     esta cerrado.
 *
 * Returns:
 *   Nada. Lo que hace es un efecto sobre el documento, no un valor.
 */
export function useClickOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void, enabled: boolean) {
  // `useEffect` corre despues de que React pinto la pantalla, y vuelve a correr
  // cada vez que cambia alguno de los valores del array del final. Es donde va
  // todo lo que toca algo de afuera de React —acá, un listener del documento—.
  useEffect(() => {
    if (!enabled) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      // `ref.current` es el nodo real del DOM. `contains` responde si el click
      // cayo adentro del panel, incluso sobre un hijo profundo.
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onOutside();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);

    // Lo que devuelve el efecto es su **limpieza**: React la ejecuta antes de
    // volver a correrlo y cuando el componente desaparece. Sin esto cada render
    // sumaria un listener mas al documento y ninguno se sacaria nunca.
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [ref, onOutside, enabled]);
}
