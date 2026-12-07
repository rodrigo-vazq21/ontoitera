import { useCallback, useEffect, useState } from "react";

import { englishError } from "../../api/serverErrors";
import { fetchCompetencyQuestions } from "../api/projectsApi";
import type { CompetencyQuestion } from "../api/projectsApi";
import { usePulse } from "./useProjectPulse";

/** El mensaje de un error, sea lo que sea que se haya lanzado. */
function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

const LOAD_ERROR = "No se pudieron cargar las preguntas de competencia";

/**
 * Las preguntas de competencia del proyecto, con cómo volver a pedirlas.
 *
 * Las comparten la tarjeta de la pestaña general y la pestaña propia, así que
 * se piden una vez en el tablero y se refrescan después de cada cambio.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   Las preguntas, si se están cargando, el error de la última carga y
 *   `reload` para volver a pedirlas.
 */
export function useCompetencyQuestions(projectId: number) {
  const [questions, setQuestions] = useState<CompetencyQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const result = await fetchCompetencyQuestions(projectId);
      setQuestions(result.questions);
      setError("");
    } catch (err) {
      setError(errorMessage(err, LOAD_ERROR));
    }
  }, [projectId]);

  // Lo que cambian los demás llega solo, por el pulso del proyecto. Recargar
  // no le pisa nada a quien está editando una: su formulario va atado al id de
  // la pregunta y no a la lista.
  // `subscribe` devuelve la función que cancela la suscripción. El efecto de
  // abajo la devuelve tal cual, así que React la ejecuta como limpieza. Ver la
  // explicación completa en `projects/hooks/useEditingLock.ts`.
  const { subscribe } = usePulse();
  useEffect(
    () =>
      subscribe((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== projectId) return;
        if (snapshot.pulse.questions.token !== previous.pulse.questions.token) reload();
      }),
    [subscribe, projectId, reload],
  );

  // La primera carga va aparte de `reload`: si el proyecto cambia mientras
  // se pide, la respuesta vieja no pisa la nueva.
  useEffect(() => {
    let cancelled = false;
    fetchCompetencyQuestions(projectId)
      .then((result) => {
        if (cancelled) return;
        setQuestions(result.questions);
        setError("");
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, LOAD_ERROR));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return { questions, loading, error, reload };
}
