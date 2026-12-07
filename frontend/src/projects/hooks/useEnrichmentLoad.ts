import { useCallback, useEffect, useRef, useState } from "react";

import * as enrichmentApi from "../api/enrichmentApi";

/** Cada cuánto se pregunta cómo va la carga. */
const POLL_MS = 5000;

/** Cómo terminó una carga en el editor. */
export type EnrichmentLoadOutcome = {
  projectId: number;
  runId: number;
  /** Si quedó cargada; si no, `error` dice por qué. */
  loaded: boolean;
  error: string;
};

/**
 * Sigue la carga de un resultado de enriquecimiento en el editor.
 *
 * Cargar sobre una ontología grande tarda minutos, y la persona puede irse de
 * la pestaña de enriquecimiento mientras tanto. Por eso va montado en el
 * tablero del proyecto, que sobrevive a cambiar de pestaña (como el modo
 * edición), y no en la pestaña: así se le puede avisar, o llevarla al editor,
 * esté donde esté dentro del proyecto.
 *
 * Al abrir un proyecto se fija si quedó una carga en curso (se recargó la
 * página en el medio) y la sigue.
 *
 * Args:
 *   projectId: el proyecto abierto.
 *   onFinished: a quién avisarle cuando termina, bien o mal.
 *
 * Returns:
 *   Qué corrida se está cargando, y `watch` para empezar a seguir una.
 */
export function useEnrichmentLoad(
  projectId: number | null,
  onFinished: (outcome: EnrichmentLoadOutcome) => void,
) {
  const [watched, setWatched] = useState<{ projectId: number; runId: number } | null>(null);

  // El aviso con el valor de ahora, sin volver a programar la consulta cada vez
  // que quien lo pasa se dibuja de nuevo.
  // `onFinished` llega como prop y es una función nueva en cada render de quien
  // la pasa. Si estuviera en las dependencias del efecto de la consulta,
  // reiniciaría esa consulta en cada render. El ref permite que la consulta
  // llame siempre a la última versión sin depender de ella. Ver la explicación
  // completa en `projects/hooks/useEditingLock.ts`.
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  useEffect(() => {
    if (projectId === null) return;
    let cancelled = false;
    enrichmentApi
      .fetchRuns(projectId)
      .then((data) => {
        const loading = data.runs.find((run) => run.phase === "loading");
        if (!cancelled && loading) setWatched({ projectId, runId: loading.id });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Una consulta por vez, como en la pestaña: la siguiente se programa cuando
  // volvió la anterior.
  useEffect(() => {
    if (watched === null) return;
    let cancelled = false;
    // La limpieza de este efecto cancela el temporizador y marca `cancelled`,
    // para que un `await` que estaba en curso no siga después de cambiar
    // `watched` o de desmontar.
    let timer: number | undefined;
    const poll = async () => {
      try {
        const run = await enrichmentApi.fetchRun(watched.projectId, watched.runId);
        if (cancelled) return;
        if (run.phase !== "loading") {
          setWatched(null);
          onFinishedRef.current({
            projectId: watched.projectId,
            runId: run.id,
            loaded: run.status === "applied",
            error: run.load_error ?? "",
          });
          return;
        }
      } catch {
        // Un corte momentáneo: se vuelve a preguntar.
      }
      timer = window.setTimeout(poll, POLL_MS);
    };
    timer = window.setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [watched]);

  const watch = useCallback(
    (runId: number) => {
      if (projectId !== null) setWatched({ projectId, runId });
    },
    [projectId],
  );

  return {
    /** La corrida que se está cargando en el proyecto abierto, si hay una. */
    loadingRunId: watched !== null && watched.projectId === projectId ? watched.runId : null,
    watch,
  };
}
