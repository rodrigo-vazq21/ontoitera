import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { startPolling } from "../../hooks/polling";
import { fetchProjectPulse, type ProjectPulse } from "../api/projectsApi";

/** Cada cuanto se pregunta con la pestania a la vista. */
const PULSE_MS = 2500;

/** Una foto del pulso, con lo que hace falta para interpretarla. */
export type PulseSnapshot = {
  projectId: number;
  pulse: ProjectPulse;
  /**
   * Cuando se pidio, en `performance.now()`. Quien acaba de cambiar algo por su
   * cuenta lo usa para descartar una foto pedida antes de ese cambio, que
   * todavia lo mostraria como era.
   */
  requestedAt: number;
  /**
   * El ultimo token de la ontologia que no vino vacio.
   *
   * Vacio quiere decir que el gateway no la tiene cargada, no que cambio: la
   * libera por inactividad y la vuelve a leer del archivo, que es lo mismo. Si
   * eso contara como cambio, una pestania abierta la volveria a cargar apenas
   * se libera. Asi, las pantallas solo ven moverse este valor cuando hay una
   * ontologia distinta en memoria.
   */
  ontologyToken: string | null;
};

/**
 * Quien quiere enterarse de cada foto nueva en cuanto llega.
 *
 * Recibe tambien la anterior, para comparar contra ella: una pantalla que se
 * monta entre dos fotos se carga con lo de ese momento, asi que un cambio
 * respecto de la anterior nunca se le escapa (a lo sumo vuelve a pedir algo
 * que ya tenia). Null en la primera foto del proyecto: no hay contra que
 * comparar, y quien la recibe se esta cargando en ese mismo momento.
 */
export type PulseListener = (snapshot: PulseSnapshot, previous: PulseSnapshot | null) => void;

export type ProjectPulseHandle = {
  /** La ultima foto, o null mientras no llego ninguna. */
  snapshot: PulseSnapshot | null;
  /** Pregunta ya, sin esperar el proximo turno: despues de una accion propia. */
  poke: () => void;
  /**
   * Avisa de cada foto nueva, distinta de la anterior, y de la primera despues
   * de una falla, aunque sea igual. Devuelve la funcion que deja de avisar, para
   * usarla como limpieza de un efecto.
   *
   * Es para reaccionar a un cambio —volver a pedir algo, avisar— y no para
   * copiar la foto en un estado: para eso esta `snapshot`.
   */
  subscribe: (listener: PulseListener) => () => void;
};

/**
 * Se entera, cada pocos segundos, de lo que hacen los demas en el proyecto.
 *
 * Es un solo pedido barato para todo el proyecto (ver `project_pulse` en el
 * backend): que la ontologia cambio, quien tiene el modo edicion, que hay
 * entradas nuevas en el historial. Cada pantalla mira la parte que le importa
 * y vuelve a pedir lo suyo solo cuando esa parte cambio.
 *
 * El bucle es el de `startPolling`: no superpone pedidos, se pausa con la
 * pestania oculta y espera cada vez mas si falla.
 *
 * Una foto igual a la anterior no se publica: el navegador revalida con el
 * ETag y casi siempre recibe la misma, y publicarla volveria a dibujar todo lo
 * que depende de ella sin que nada cambiara. La excepcion es la primera
 * despues de una falla: un reinicio de Django no cambia nada de lo que trae el
 * pulso, y quien perdio el estado durante el corte se quedaria esperando una
 * foto que nunca llega.
 *
 * Va montado en ProjectDashboard, como el modo edicion, y llega a las
 * pantallas por `ProjectPulseContext`.
 *
 * Args:
 *   projectId: el proyecto que se esta mirando, o null fuera de un proyecto.
 *
 * Returns:
 *   La ultima foto y una forma de pedir otra ya.
 */
export function useProjectPulse(projectId: number | null): ProjectPulseHandle {
  // Dos formas de enterarse de un pulso nuevo, para dos usos. `snapshot` es
  // estado: quien lo lee se vuelve a ejecutar y dibuja el dato. `listenersRef`
  // guarda funciones a las que se llama directamente, sin un render, y se usa
  // para reaccionar a un cambio con un pedido de red. Es un ref porque agregar
  // una suscripción no tiene que provocar un render, y porque el mismo `Set`
  // tiene que seguir disponible en todos.
  const [snapshot, setSnapshot] = useState<PulseSnapshot | null>(null);
  const pokeRef = useRef<() => void>(() => undefined);
  const listenersRef = useRef(new Set<PulseListener>());

  useEffect(() => {
    if (projectId === null) return;

    let cancelled = false;
    let lastBody = "";
    let latest: PulseSnapshot | null = null;

    const polling = startPolling(async () => {
      const requestedAt = performance.now();
      let pulse: ProjectPulse;
      try {
        pulse = await fetchProjectPulse(projectId);
      } catch (error) {
        lastBody = "";
        throw error;
      }
      const body = JSON.stringify(pulse);
      if (cancelled || body === lastBody) return;

      lastBody = body;
      const previous = latest;
      latest = {
        projectId,
        pulse,
        requestedAt,
        ontologyToken: pulse.ontology.token || previous?.ontologyToken || null,
      };
      setSnapshot(latest);
      for (const listener of listenersRef.current) listener(latest, previous);
    }, PULSE_MS);

    pokeRef.current = polling.poke;
    return () => {
      cancelled = true;
      polling.stop();
      pokeRef.current = () => undefined;
    };
  }, [projectId]);

  // `poke` es la misma función en todos los renders y delega en `pokeRef`, que
  // el efecto de arriba actualiza cuando cambia el proyecto. Así quien la tiene
  // en sus dependencias no se vuelve a ejecutar por eso.
  const poke = useCallback(() => pokeRef.current(), []);

  // Patrón de suscripción: `subscribe` agrega una función al `Set` y devuelve
  // la función que la quita. Quien se suscribe desde un `useEffect` devuelve
  // ese resultado, y React lo ejecuta como limpieza.
  const subscribe = useCallback((listener: PulseListener) => {
    const listeners = listenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  // La foto es del proyecto que se esta mirando: la de otro no se muestra ni un
  // instante. Se deriva en vez de limpiarse desde el efecto, como en
  // `useEditingLock`.
  const current = snapshot !== null && snapshot.projectId === projectId ? snapshot : null;

  // `useMemo` mantiene el mismo objeto mientras no cambie ninguno de sus
  // campos. Este objeto es el valor de `ProjectPulseContext`, y un objeto nuevo
  // en cada render obligaría a volver a ejecutar todos los componentes que usan
  // `usePulse`.
  return useMemo(() => ({ snapshot: current, poke, subscribe }), [current, poke, subscribe]);
}

/** El pulso del proyecto abierto, para las pantallas. Ver `useProjectPulse`. */
// Contexto de React: `ProjectDashboard` lo provee, y cualquier pantalla del
// proyecto lo lee con `usePulse`, sin recibirlo por props. Ver la explicación
// en `i18n/LanguageContext.tsx`. Este valor por defecto se usa fuera de un
// proyecto.
export const ProjectPulseContext = createContext<ProjectPulseHandle>({
  snapshot: null,
  poke: () => undefined,
  subscribe: () => () => undefined,
});

/** El pulso del proyecto abierto. Fuera de un proyecto, `snapshot` es null. */
export function usePulse() {
  return useContext(ProjectPulseContext);
}
