import { startTransition, useCallback, useEffect, useRef, useState } from "react";

import * as editorApi from "../api/editorApi";
import { mapInferredAxiomsResponse, type AxiomExample } from "../data/axioms";

/**
 * El razonador de quien mira: qué hay para elegir, cuál tiene prendido y qué
 * se sabe.
 *
 * Vive aparte de `OntologyEditing` para que la pantalla solo lo conecte: el
 * estado, los pedidos y los avisos del razonador se leen juntos acá.
 *
 * El estado es el del gateway y no una suposición de la pantalla: sale de
 * cada respuesta (prender, apagar, sincronizar) y de la consulta de revisión
 * que la pantalla ya hace. Cada usuario prende el suyo; quienes eligen el
 * mismo comparten la instancia, y apagarlo no se lo apaga a los demás.
 *
 * Una edición, propia o ajena, deja lo calculado viejo sin apagarlo: se sigue
 * viendo, marcado, hasta sincronizar, como en Protégé.
 *
 * Mientras otra persona edita, lo que se calcula lo decide quien edita: los
 * demás no sincronizan, y prender uno es sumarse al que ya esté prendido, sin
 * recalcularlo. El backend lo exige igual; acá es para no ofrecerlo.
 */
export type Reasoner = {
  options: editorApi.ReasonerOption[];
  selectedId: string;
  active: boolean;
  consistent: boolean;
  /** Hay resultados y la ontología resultó consistente: se pueden mostrar inferencias. */
  usable: boolean;
  /** Lo calculado es de antes de la última edición (o no hay nada calculado). */
  stale: boolean;
  /** Cuántos más lo comparten. */
  sharedWith: number;
  /** Quién está editando, si no es quien mira: mientras tanto, solo esa persona sincroniza. */
  otherEditor: string | null;
  busy: boolean;
  /** Qué está haciendo mientras `busy`, para el texto del botón. */
  pendingAction: "activate" | "deactivate" | "sync" | null;
  error: string | null;
  unsatisfiable: Set<string>;
  /**
   * Identifica lo calculado: cambia al prender otro, al apagarlo o al
   * sincronizar, no con una edición. Las vistas inferidas lo miran para
   * volver a pedir, y mientras no cambia muestran lo que ya tenían.
   */
  resultsKey: string;
  /** Resuelven en false si el pedido falló; el error queda en `error`. */
  activate: (reasonerId?: string) => Promise<boolean>;
  deactivate: () => Promise<boolean>;
  sync: () => Promise<boolean>;
  /** Elegir otro en el selector; con uno prendido, lo reemplaza en el acto. */
  select: (reasonerId: string) => void;
  /** El estado que trajo otra respuesta (la de la revisión, por ejemplo). */
  applyStatus: (status: editorApi.ReasonerStatus | null | undefined) => void;
  clearError: () => void;
};

const EMPTY_SET = new Set<string>();

const OFF: editorApi.ReasonerStatus = {
  revision: 0,
  reasoner_active: false,
  consistent: true,
  reasoner_id: null,
};

export function useReasoner(projectId: number, otherEditor: string | null): Reasoner {
  const [options, setOptions] = useState<editorApi.ReasonerOption[]>(
    editorApi.DEFAULT_REASONER_OPTIONS,
  );
  const [selectedId, setSelectedId] = useState(editorApi.DEFAULT_REASONER_OPTIONS[0].id);
  const [status, setStatus] = useState<editorApi.ReasonerStatus>(OFF);
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<Reasoner["pendingAction"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsatisfiable, setUnsatisfiable] = useState<{ key: string; classes: Set<string> }>({
    key: "",
    classes: EMPTY_SET,
  });

  const active = status.reasoner_active;
  const hasResults = active && (status.has_results ?? true);
  const usable = hasResults && status.consistent;
  const resultsKey = active ? `${status.reasoner_id}:${status.reasoner_revision ?? "-"}` : "off";

  const applyStatus = useCallback((next: editorApi.ReasonerStatus | null | undefined) => {
    if (!next) return;
    setStatus(next);
    if (next.reasoner_active && next.reasoner_id) setSelectedId(next.reasoner_id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchAvailableReasoners(projectId)
      .then((result) => {
        if (cancelled || result.reasoners.length === 0) return;
        setOptions(result.reasoners);
        // Si lo elegido ya no existe, vuelve al predeterminado.
        setSelectedId((current) =>
          result.reasoners.some((option) => option.id === current) ? current : result.default,
        );
      })
      .catch(() => {
        // Sin la lista, el selector ofrece solo HermiT.
      });
    // El razonador vive en el gateway: si quedó prendido (otra pestaña, una
    // recarga que no llegó a apagarlo), la pantalla arranca diciéndolo.
    editorApi
      .fetchReasonerStatus(projectId)
      .then((current) => {
        if (!cancelled) applyStatus(current);
      })
      .catch(() => {
        // Sin respuesta del gateway: arranca apagado.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, applyStatus]);

  // Al cerrar o recargar la página se apaga: la instancia ocupa memoria en el
  // gateway y nadie la va a mirar. Al cambiar de pestaña del proyecto no: el
  // editor se desmonta, pero quien lo usaba vuelve en un momento.
  // Ref y no estado: lo lee el listener de `pagehide`, que se registra al
  // montar y vería el valor viejo de `active`. El efecto de abajo copia acá el
  // valor vigente. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  useEffect(() => {
    const onPageHide = () => {
      if (activeRef.current) void editorApi.deactivateReasonerOnUnload(projectId);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [projectId]);

  // Las insatisfacibles, una vez por foto calculada: el árbol y el detalle
  // las marcan.
  useEffect(() => {
    if (!usable || unsatisfiable.key === resultsKey) return;
    let cancelled = false;
    editorApi
      .fetchUnsatisfiableClasses(projectId)
      .then((result) => {
        if (!cancelled) {
          setUnsatisfiable({ key: resultsKey, classes: new Set(result.unsatisfiable_classes) });
        }
      })
      .catch(() => {
        // No es crítico: el árbol se ve igual, sin la marca.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, usable, resultsKey, unsatisfiable.key]);

  const run = useCallback(
    async (
      action: "activate" | "deactivate" | "sync",
      request: () => Promise<editorApi.ReasonerStatus>,
      failureMessage: string,
    ) => {
      setBusy(true);
      setPendingAction(action);
      setError(null);
      try {
        applyStatus(await request());
        return true;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : failureMessage);
        return false;
      } finally {
        setBusy(false);
        setPendingAction(null);
      }
    },
    [applyStatus],
  );

  const activate = useCallback(
    (reasonerId?: string) =>
      run(
        "activate",
        () => editorApi.activateReasoner(projectId, reasonerId ?? selectedId),
        "No se pudo activar el razonador",
      ),
    [run, projectId, selectedId],
  );

  const deactivate = useCallback(
    () =>
      run("deactivate", () => editorApi.deactivateReasoner(projectId), "No se pudo desactivar el razonador"),
    [run, projectId],
  );

  const sync = useCallback(
    () => run("sync", () => editorApi.syncReasoner(projectId), "No se pudo sincronizar el razonador"),
    [run, projectId],
  );

  // Si no se pudo cambiar (por ejemplo, porque otra persona edita y nadie
  // tiene ese prendido), el selector vuelve al que sigue andando.
  const runningId = status.reasoner_id;
  const select = useCallback(
    (reasonerId: string) => {
      setSelectedId(reasonerId);
      if (!active) return;
      void activate(reasonerId).then((ok) => {
        if (!ok && runningId) setSelectedId(runningId);
      });
    },
    [active, activate, runningId],
  );

  return {
    options,
    selectedId,
    active,
    consistent: status.consistent,
    usable,
    stale: active && (status.stale ?? false),
    sharedWith: Math.max((status.users ?? 1) - 1, 0),
    otherEditor,
    busy,
    pendingAction,
    error,
    unsatisfiable: usable && unsatisfiable.key === resultsKey ? unsatisfiable.classes : EMPTY_SET,
    resultsKey,
    activate,
    deactivate,
    sync,
    select,
    applyStatus,
    clearError: () => setError(null),
  };
}

/**
 * La jerarquía inferida entera, pedida una vez por foto calculada.
 *
 * Igual que la asertada, que sale completa de la estructura: el árbol se arma
 * de una vez y expandir un nodo no pide nada.
 */
export function useInferredHierarchy(projectId: number, enabled: boolean, resultsKey: string) {
  const [state, setState] = useState<{
    key: string | null;
    relations: editorApi.SubClassRelation[];
  }>({ key: null, relations: [] });
  const [loading, setLoading] = useState(false);
  const loaded = state.key === resultsKey;

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!enabled || loaded) return;
    let cancelled = false;
    setLoading(true);
    editorApi
      .fetchInferredHierarchy(projectId)
      .then((result) => {
        if (cancelled) return;
        // Sobre una ontología grande son decenas de miles de relaciones: como
        // transición, el navegador sigue atendiendo clics mientras arma el árbol.
        startTransition(() => setState({ key: resultsKey, relations: result.subclass_relations }));
      })
      .catch(() => {
        if (!cancelled) setState({ key: resultsKey, relations: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, enabled, loaded, resultsKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return { relations: loaded ? state.relations : [], loading: enabled && (loading || !loaded) };
}

/**
 * Los axiomas que dedujo el razonador y no están asertados, una vez por foto
 * calculada.
 *
 * Llegan enteros y se filtran en el navegador: son lo que el razonador agrega,
 * no la ontología completa.
 */
export function useInferredAxioms(
  projectId: number,
  enabled: boolean,
  resultsKey: string,
) {
  const key = resultsKey;
  const [state, setState] = useState<{ key: string | null; axioms: AxiomExample[] }>({
    key: null,
    axioms: [],
  });
  const [loading, setLoading] = useState(false);
  const loaded = state.key === key;

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!enabled || loaded) return;
    let cancelled = false;
    setLoading(true);
    editorApi
      .fetchInferredAxioms(projectId)
      .then((result) => {
        if (!cancelled) setState({ key, axioms: mapInferredAxiomsResponse(result.axioms as unknown[]) });
      })
      .catch(() => {
        if (!cancelled) setState({ key, axioms: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, enabled, loaded, key]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return { axioms: loaded ? state.axioms : [], loading: enabled && (loading || !loaded) };
}
