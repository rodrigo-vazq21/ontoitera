// Con qué nombre ve un usuario a las entidades de un proyecto.
//
// Vive acá y no dentro del grafo o del editor porque lo usan los dos: la
// preferencia es del usuario para el proyecto, no de una pantalla. Antes cada
// una decidía por su cuenta, así que el árbol podía mostrar GO_0003674 mientras
// el grafo, al lado, mostraba molecular_function.
import { useCallback, useEffect, useRef, useState } from "react";

import { invalidateStructureCache } from "../projects/api/editorApi";
import {
  fetchDisplayPreference,
  saveDisplayPreference,
} from "../projects/api/projectsApi";
import { DEFAULT_RENDERING } from "../ontology/rendering";
import type { Rendering } from "../ontology/rendering";

/**
 * La preferencia de "Mostrar como" del usuario para este proyecto.
 *
 * `setRendering` devuelve una promesa a propósito: quien recargue datos del
 * backend después de cambiarla tiene que esperar a que esté guardada, porque el
 * servidor arma los nombres leyendo la preferencia y no lo que diga el pedido.
 * Recargar antes traería los del modo anterior.
 *
 * La carga inicial no obliga a recargar nada: el backend ya sirve la primera
 * respuesta con la preferencia guardada. Este estado es para el desplegable y
 * el diálogo.
 *
 * Args:
 *   projectId: proyecto cuya preferencia se lee y se guarda.
 *
 * Returns:
 *   `rendering` con la configuración actual, `loaded` cuando ya se sabe cuál
 *   es la guardada, `setRendering` para cambiarla —resuelve a true si quedó
 *   guardada—, y `saveError` con el mensaje si el guardado falló.
 */
export function useDisplayPreference(projectId: number) {
  const [rendering, setRenderingState] = useState<Rendering>(DEFAULT_RENDERING);
  // Hasta saber cuál es la guardada no se puede cambiar: el diálogo arrancaría
  // de la de fábrica, y guardarlo pisaría la de verdad. Se anota de qué
  // proyecto se leyó, así que cambiar de proyecto vuelve a esperar solo.
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  const loaded = loadedFor === projectId;
  const [saveError, setSaveError] = useState<string | null>(null);
  // La última que quedó guardada, para volver a ella si guardar la nueva
  // falla: si no, el desplegable diría un modo y la pantalla mostraría otro.
  // `useRef` y no `useState`: el valor solo se lee cuando falla un guardado y
  // no se dibuja, así que cambiarlo no necesita un render. Ver la explicación
  // completa en `projects/hooks/useEditingLock.ts`.
  const saved = useRef<Rendering>(DEFAULT_RENDERING);

  // Este efecto corre al montar el componente y cada vez que cambia el
  // proyecto, porque `projectId` está en el array de dependencias del final.
  useEffect(() => {
    // El pedido a la red tarda, y para cuando responde el componente puede ya
    // no estar en pantalla, o el usuario puede haber cambiado de proyecto.
    // Guardar el resultado ahí sería pisar el estado con datos viejos. La
    // limpieza del efecto baja esta bandera y la respuesta se descarta sola.
    let cancelled = false;

    fetchDisplayPreference(projectId)
      .then((stored) => {
        if (cancelled) return;
        saved.current = stored;
        setRenderingState(stored);
      })
      .catch(() => {
        // Sin preferencia legible se sigue en la de fábrica, que es también
        // la del backend: la pantalla anda igual, solo que sin recordar la
        // elección.
      })
      .finally(() => {
        if (!cancelled) setLoadedFor(projectId);
      });

    // La limpieza corre antes de repetir el efecto y al desmontar. Un pedido ya
    // lanzado no se puede cancelar, pero sí se puede ignorar su respuesta.
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // `useCallback` devuelve la *misma* función entre renders mientras no cambie
  // `projectId`. Importa porque quien la reciba puede tenerla como dependencia
  // de un efecto: una función nueva en cada render dispararía ese efecto una y
  // otra vez.
  const setRendering = useCallback(
    async (next: Rendering) => {
      // El desplegable responde ya y el guardado va detrás: esperar el viaje de
      // red para mover un combo se siente roto.
      setRenderingState(next);
      setSaveError(null);
      try {
        // Se queda con lo que guardó el backend, que normaliza: `!` pasa a la
        // cadena vacía y los repetidos se descartan.
        const normalized = await saveDisplayPreference(projectId, next);
        saved.current = normalized;
        setRenderingState(normalized);

        // Las secciones cacheadas quedaron viejas: sus nombres los armó el
        // backend con la configuración anterior. Son las tres que traen
        // entidades, no solo el núcleo: las propiedades y los individuos
        // también viajan con su nombre resuelto.
        //
        // Se invalida acá y no en la pantalla que la cambió porque el editor
        // lee ese cache al montarse, y desde otra pestaña, así que si no se
        // descarta ahora nadie más lo va a hacer: el cache solo se limpia
        // cuando cambia la revisión de la ontología, y elegir cómo nombrar no
        // la cambia.
        invalidateStructureCache(["core", "properties", "individuals"]);
        return true;
      } catch (error) {
        // Se vuelve a la que quedó guardada, que es con la que están armados
        // los nombres en pantalla. Y se avisa en vez de tragárselo: si no, al
        // volver al proyecto la vista sería otra y nadie sabría por qué.
        setRenderingState(saved.current);
        setSaveError(
          error instanceof Error ? error.message : "No se pudo guardar la preferencia",
        );
        return false;
      }
    },
    [projectId],
  );

  return { rendering, loaded, setRendering, saveError };
}
