import { useCallback, useEffect, useMemo, useRef } from "react";

import { startPolling } from "../../hooks/polling";
import { fetchAccountPulse, type AccountPulse } from "../api/projectsApi";

/**
 * Cada cuanto se pregunta.
 *
 * Mas espaciado que el pulso de un proyecto: que aparezca un proyecto nuevo en
 * la lista o un aviso en la campana no necesita la misma inmediatez que ver a
 * otra persona tomar el modo edicion.
 */
const ACCOUNT_PULSE_MS = 5000;

/**
 * Quien quiere enterarse de cada foto nueva, con la anterior para comparar.
 * Null en la primera: quien la recibe se esta cargando en ese mismo momento.
 */
export type AccountPulseListener = (pulse: AccountPulse, previous: AccountPulse | null) => void;

export type AccountPulseHandle = {
  /** Avisa de cada foto distinta de la anterior; devuelve como dejar de avisar. */
  subscribe: (listener: AccountPulseListener) => () => void;
};

/**
 * Se entera, cada pocos segundos, de lo que les cambia a los proyectos de quien
 * mira y a sus avisos (ver `account_pulse` en el backend).
 *
 * Es el par del pulso de un proyecto, para lo que no es de ninguno: corre
 * mientras haya sesion, tambien en la lista de proyectos y en configuracion.
 * Antes la lista y la campana se cargaban una vez, y a quien sumaban a un
 * proyecto no lo veia ni se enteraba hasta recargar la pagina.
 *
 * No guarda la foto en un estado: nadie la dibuja tal cual, solo se usa para
 * saber cuando volver a pedir la lista o los avisos. Una foto igual a la
 * anterior no se publica.
 *
 * Returns:
 *   Como suscribirse a las fotos nuevas.
 */
export function useAccountPulse(): AccountPulseHandle {
  // Ref y no estado: agregar una suscripción no tiene que provocar un render.
  // `useRef` devuelve el mismo objeto en todos los renders, así que el `Set` se
  // comparte entre `subscribe` y el bucle de abajo. Ver la explicación completa
  // en `projects/hooks/useEditingLock.ts`.
  const listenersRef = useRef(new Set<AccountPulseListener>());

  useEffect(() => {
    // Dependencias vacías: la consulta periódica arranca al montar y la
    // limpieza la detiene al desmontar. `cancelled` descarta una respuesta que
    // llegue después de eso.
    let cancelled = false;
    let lastBody = "";
    let latest: AccountPulse | null = null;

    const polling = startPolling(async () => {
      const pulse = await fetchAccountPulse();
      const body = JSON.stringify(pulse);
      if (cancelled || body === lastBody) return;

      lastBody = body;
      const previous = latest;
      latest = pulse;
      for (const listener of listenersRef.current) listener(pulse, previous);
    }, ACCOUNT_PULSE_MS);

    return () => {
      cancelled = true;
      polling.stop();
    };
  }, []);

  const subscribe = useCallback((listener: AccountPulseListener) => {
    const listeners = listenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  // `useMemo` mantiene el mismo objeto entre renders: quien lo recibe lo tiene
  // en las dependencias de sus efectos.
  return useMemo(() => ({ subscribe }), [subscribe]);
}
