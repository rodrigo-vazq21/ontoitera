/** Tope de la espera entre reintentos cuando la consulta falla. */
const MAX_BACKOFF_MS = 30_000;

/** Lo que devuelve `startPolling`. */
export type Polling = {
  /** Consulta ya, sin esperar el proximo turno. */
  poke: () => void;
  /** Deja de consultar. Va en la limpieza del efecto que la arranco. */
  stop: () => void;
};

/**
 * Corre `poll` cada `intervalMs` mientras la pestania este a la vista.
 *
 * Es el bucle de los pulsos (`useProjectPulse`, `useAccountPulse`), que
 * preguntan seguido algo barato para enterarse de lo que hacen los demas:
 *
 * - Con `setTimeout` y no con `setInterval`: una consulta lenta no se superpone
 *   con la siguiente. Si se pide consultar mientras hay una en curso, se
 *   consulta de nuevo apenas termina.
 * - Con la pestania oculta no se consulta, y al volver a ella —o al tomar
 *   foco— se consulta en el acto.
 * - Si `poll` falla, se espera cada vez mas, hasta MAX_BACKOFF_MS. Quien
 *   consulta no avisa del error: la pantalla sigue con lo ultimo que sabia.
 *
 * @param poll la consulta. Que lance es lo que cuenta como fallo.
 * @param intervalMs cada cuanto, cuando sale bien.
 * @returns como consultar ya y como dejar de consultar.
 */
export function startPolling(poll: () => Promise<void>, intervalMs: number): Polling {
  // No es un hook: no usa estado de React, y por eso se puede probar y usar
  // fuera de un componente. Estas variables persisten entre ejecuciones de
  // `tick` porque `tick` es una clausura: una función que conserva acceso a las
  // variables del ámbito donde fue creada. Cada llamada a `startPolling` crea
  // su propio juego de variables.
  let stopped = false;
  let timer: number | undefined;
  let inFlight = false;
  let again = false;
  let failures = 0;

  const schedule = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(tick, ms);
  };

  // `async` hace que la función devuelva una promesa y permite usar `await`,
  // que suspende esta función hasta que la promesa se resuelve, sin bloquear el
  // resto de la página. `window.setTimeout` programa una ejecución y devuelve
  // un identificador; `clearTimeout` la cancela con ese identificador.
  const tick = async () => {
    // Oculta, no se vuelve a programar: la despierta `visibilitychange`.
    if (stopped || document.hidden) return;
    if (inFlight) {
      again = true;
      return;
    }

    inFlight = true;
    try {
      await poll();
      failures = 0;
    } catch {
      failures += 1;
    } finally {
      inFlight = false;
      if (!stopped) {
        if (again) {
          again = false;
          schedule(0);
        } else {
          schedule(failures === 0 ? intervalMs : Math.min(intervalMs * 2 ** failures, MAX_BACKOFF_MS));
        }
      }
    }
  };

  const wake = () => {
    if (!document.hidden) schedule(0);
  };

  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  schedule(0);

  return {
    poke: () => schedule(0),
    stop: () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    },
  };
}
