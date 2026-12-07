// Conceptos de React que usa este archivo. Están explicados acá en detalle, y
// otros archivos remiten a esta explicación.
//
// **Render.** Cada ejecución de la función de un componente. React la repite
// cuando cambia un estado del componente o cuando se vuelve a ejecutar su
// componente padre. El cuerpo de la función corre entero en cada render.
//
// **Montar y desmontar.** Montar es la primera vez que React agrega un
// componente a la pantalla. Desmontar es cuando lo quita: se descartan su
// estado, sus refs y sus efectos. Recargar la página destruye todo y vuelve a
// montar desde cero.
//
// **Hook.** Función cuyo nombre empieza con `use` y que usa las funciones de
// estado de React. Solo se puede llamar desde un componente o desde otro hook,
// siempre en el mismo orden y sin condiciones: React identifica cada
// `useState`, `useRef` y `useEffect` por su posición en la secuencia de
// llamadas de cada render. Importar un hook no lo ejecuta: se ejecuta al
// llamarlo, y cada llamada tiene su propio estado. Este hook se llama una sola
// vez, en `ProjectDashboard`, y las pantallas reciben como prop el objeto que
// devuelve.
//
// **`useState`.** `const [value, setValue] = useState(initial)` devuelve el
// valor de este render y una función para cambiarlo. Llamar a `setValue` no
// modifica la constante `value`: le pide a React un render nuevo, en el que
// `useState` devuelve el valor nuevo. Cada render tiene su propia constante.
//
// **Clausura (closure).** Una función conserva acceso a las variables del
// ámbito donde fue creada. Una función creada en un render ve las constantes de
// ese render, aunque se ejecute mucho después. Si se crea una sola vez, sigue
// viendo los valores del primer render.
//
// **`useRef`.** `useRef(initial)` devuelve un objeto `{ current: initial }`, y
// devuelve el mismo objeto en todos los renders hasta que el componente se
// desmonta. `current` se lee y se escribe directamente, y escribirlo no provoca
// un render. Como una clausura guarda la referencia al objeto y no su
// contenido, una función creada una sola vez puede leer el valor vigente a
// través de `.current`. Si se pasa a un elemento con `ref={...}`, React guarda
// en `current` ese nodo del DOM.
//
// **`useEffect`.** `useEffect(fn, dependencies)` registra código para después
// del render, una vez aplicados los cambios al DOM. Es donde va lo que
// interactúa con algo externo a React: temporizadores, listeners, pedidos de
// red. Después de cada render, React compara cada valor de la lista de
// dependencias con el del render anterior, y corre `fn` solo si alguno cambió.
// En el primer render corre siempre, y con una lista vacía `[]` corre solo al
// montar. Cada `useEffect` tiene su propia lista y se evalúa por separado.
// React no observa las variables: la comparación ocurre solo cuando hay un
// render.
//
// **Limpieza de un efecto.** Si `fn` devuelve otra función, React la ejecuta
// antes de volver a correr el efecto y al desmontar el componente. Sirve para
// deshacer lo que hizo el efecto: cancelar un temporizador, quitar un listener.
//
// **`useCallback`.** `useCallback(fn, dependencies)` devuelve la misma función
// mientras no cambien las dependencias. Sin esto, cada render crea una función
// nueva, y un efecto que la tenga en su lista de dependencias correría en todos
// los renders.
import { useCallback, useEffect, useRef, useState } from "react";

import {
  acquireEditing,
  announceEditingLeaving,
  fetchEditingStatus,
  onEditAccessLost,
  releaseEditing,
  sendEditingHeartbeat,
  type ApiError,
  type EditingStatus,
} from "../api/editorApi";
import type { ProjectPulseHandle } from "./useProjectPulse";
import { uiText } from "../../i18n/uiText";

// El backend vence un lock sin heartbeats a los 10 minutos (EDITING_LOCK_TTL).
// Un minuto deja margen de sobra para reintentos y baches de red. Es más que
// `LEAVING_GRACE`, y eso tiene una limitación con dos pestañas abiertas: ver
// versioning/editing.py.
const HEARTBEAT_MS = 60_000;

/** Cuanto se muestra que el modo edicion quedo libre. */
const FREED_NOTICE_MS = 4000;

/** Cuanto se muestra el aviso de que se tomo el modo de una sesion vencida. */
const TAKEOVER_NOTICE_MS = 7000;

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
 *
 * Args:
 *   error: lo que se atrapó.
 *
 * Returns:
 *   Su mensaje, o uno genérico.
 */
function readError(error: unknown) {
  return error instanceof Error ? error.message : "No se pudo completar la accion";
}

/** Si la falla fue no poder llegar al servidor, y no que este rechazara el pedido.
 *
 * Sin `status` no hubo una respuesta que leer: no contestó, o ya falló el pedido
 * del token CSRF. Un 5xx es el servidor sin poder atender. En cualquiera de esos
 * casos nadie dijo que el modo edición se haya perdido.
 *
 * Args:
 *   error: lo que se atrapó.
 *
 * Returns:
 *   True si el servidor no pudo contestar.
 */
function isOutage(error: unknown) {
  const status = error instanceof Error ? (error as ApiError).status : undefined;
  return status === undefined || status >= 500;
}

/**
 * Modo edicion de la ontologia de un proyecto.
 *
 * Dentro de un proyecto edita un solo usuario a la vez. Sin el modo tomado,
 * todos los endpoints que modifican responden 409.
 *
 * Se distinguen dos proyectos:
 *
 *   projectId         el que el usuario tiene abierto, o null fuera de uno
 *   lockedProjectId   aquel sobre el que tiene el modo edicion
 *
 * El lock se suelta en tres casos:
 *   - el boton explicito de salir del modo edicion
 *   - salir del proyecto: a la lista, a configuracion, a otro proyecto o
 *     cerrando sesion (`projectId` deja de ser el del lock)
 *   - cerrar la pagina: vence enseguida (best-effort, ver announceEditingLeaving)
 * Si nada de eso ocurre, vence solo por TTL.
 *
 * Recargar la pagina no lo suelta. El navegador no distingue recargar de cerrar,
 * asi que al irse solo se avisa, y la recarga vuelve y lo renueva a tiempo.
 * Soltarlo en el momento descartaba lo no guardado con cada recarga.
 *
 * Antes salir a la lista o a configuracion no lo soltaba: la idea era volver y
 * seguir. Pero el modo edicion bloquea a todos los demas, y quien se va a la
 * lista suele haber terminado: quedaba tomado diez minutos sin que nadie
 * editara.
 *
 * Soltar el lock descarta los cambios sin guardar. Quien saca del proyecto
 * (ProjectDashboard) pregunta antes si los hay.
 *
 * Va montado en el componente que abarca toda la sesion (ProjectDashboard) y no
 * en el editor: si viviera dentro del editor, el heartbeat se cortaria al
 * cambiar de pestania y el lock venceria mientras el usuario sigue trabajando.
 *
 * Quien lo tiene y desde cuando llega con el pulso del proyecto, cada pocos
 * segundos: quien mira ve en el acto que alguien lo tomo o lo solto, y quien lo
 * tenia se entera enseguida si se lo tomo otra persona o si le quitaron el
 * permiso de editar. El permiso tambien viene del servidor (`can_edit`) y manda
 * sobre el que se calcula con los roles en memoria, que pueden haber quedado
 * viejos.
 */
export function useEditingLock(
  projectId: number | null,
  hasPermission: boolean,
  pulse: ProjectPulseHandle,
) {
  // El estado se guarda junto con el proyecto al que corresponde y se muestra
  // solo si es el que se esta mirando. Se deriva en vez de limpiarse desde un
  // efecto, porque limpiarlo ahi obliga a un render extra y deja un instante
  // con el estado del proyecto anterior todavia en pantalla.
  const [known, setKnown] = useState<{ projectId: number; status: EditingStatus | null } | null>(
    null,
  );
  const status = projectId !== null && known?.projectId === projectId ? known.status : null;
  // Es estado y no un ref porque su cambio tiene que provocar un render: el
  // efecto del heartbeat lo tiene en sus dependencias, y así arranca y se
  // detiene.
  const [lockedProjectId, setLockedProjectId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  // Como `known`: va con su proyecto y se muestra solo mientras se mira ese.
  const [failure, setFailure] = useState<{ projectId: number; message: string } | null>(null);
  const error = projectId !== null && failure?.projectId === projectId ? failure.message : null;
  const [notice, setNotice] = useState<string | null>(null);
  // El proyecto cuyo heartbeat no llegó al servidor, hasta que este vuelva.
  const [outageProjectId, setOutageProjectId] = useState<number | null>(null);
  // El proyecto cuyo modo edicion se acaba de liberar, mientras dura el aviso.
  const [freedProjectId, setFreedProjectId] = useState<number | null>(null);

  /**
   * Cuando se aplico por ultima vez un estado que trajo una accion propia, en
   * `performance.now()`.
   *
   * Una foto del pulso pedida antes de eso todavia muestra el modo como era: sin
   * esto, tomar el modo y recibir enseguida una foto vieja lo mostraba un
   * instante como libre.
   */
  const lastActionRef = useRef(0);

  const setStatusFor = useCallback((project: number, next: EditingStatus | null) => {
    lastActionRef.current = performance.now();
    setKnown({ projectId: project, status: next });
  }, []);

  const holdsLock = status?.locked_by_me ?? false;
  // El permiso que dice el servidor manda sobre el que se calcula con los roles
  // de la lista de proyectos, que puede haber quedado vieja. El de afuera solo
  // se usa mientras todavía no hay respuesta.
  const permitted = status?.can_edit ?? hasPermission;

  // Espejo para los dos manejadores que necesitan el valor actual sin volver a
  // suscribirse cada vez que cambia: el del pulso, el de cierre de pagina y el de
  // cambio de proyecto. Se escribe en un efecto y no durante el render porque React puede
  // descartar un render a medias, y ahi el ref quedaria con un valor que nunca
  // llego a pantalla.
  // Las funciones que se crean una sola vez ven el `lockedProjectId` del render
  // en que nacieron. `announceLeaving`, por ejemplo, se crea al montar, cuando
  // vale null, y sin este ref nunca vería otro valor. `lockedRef` es un objeto
  // único que estas funciones leen al ejecutarse, y el efecto de abajo le copia
  // el valor vigente después de cada cambio.
  const lockedRef = useRef<number | null>(null);
  useEffect(() => {
    lockedRef.current = lockedProjectId;
  }, [lockedProjectId]);

  // Lo que dice el pulso. Reemplaza a la consulta unica que se hacia al abrir el
  // proyecto, que dejaba el estado congelado: quien no editaba no se enteraba
  // de que alguien tomo o solto el modo hasta recargar.
  const { subscribe, poke } = pulse;
  useEffect(() => {
    if (projectId === null) return;

    let previous: EditingStatus | null = null;
    let freedTimer: number | undefined;

    const unsubscribe = subscribe((snapshot) => {
      if (snapshot.projectId !== projectId) return;
      // Llegó una foto: el servidor volvió a contestar.
      setOutageProjectId((current) => (current === projectId ? null : current));
      // Pedida antes de una accion propia: todavia la muestra como era.
      if (snapshot.requestedAt < lastActionRef.current) return;

      const next = snapshot.pulse.lock;
      setKnown({ projectId, status: next });

      // Lo tenia otra persona y lo solto: se avisa un momento, sin insistir.
      if (previous?.locked && !previous.locked_by_me && !next.locked) {
        setFreedProjectId(projectId);
        window.clearTimeout(freedTimer);
        freedTimer = window.setTimeout(
          () => setFreedProjectId((current) => (current === projectId ? null : current)),
          FREED_NOTICE_MS,
        );
      } else if (next.locked) {
        setFreedProjectId((current) => (current === projectId ? null : current));
      }
      previous = next;

      // Al recargar la pagina el lock puede seguir siendo nuestro segun el
      // backend: hay que recuperarlo aca o el heartbeat no arrancaria y
      // venceria un lock que en realidad se esta usando.
      if (next.locked_by_me) {
        setLockedProjectId(projectId);
        return;
      }
      if (lockedRef.current !== projectId) return;

      // Era nuestro y ya no. Se suelta ya, sin esperar al proximo heartbeat,
      // que puede tardar un minuto, salvo que solo haya vencido y nadie lo haya
      // tomado: ahi decide el heartbeat, porque volver a tomarlo todavia
      // conserva el trabajo.
      if (next.locked) {
        // Vencio y lo tomo otra persona, y al tomarlo se descarto lo que no
        // estaba guardado.
        setLockedProjectId(null);
        setFailure({
          projectId,
          message: uiText(
            `${next.locked_by_name || next.locked_by} tomó el modo edición. ` +
              "Los cambios que no habías guardado se descartaron.",
            `${next.locked_by_name || next.locked_by} took editing mode. ` +
              "Your unsaved changes were discarded.",
          ),
        });
      } else if (!next.can_edit) {
        // Le cambiaron los roles o lo sacaron del proyecto: el servidor le
        // quito el modo y descarto lo que no estaba guardado.
        setLockedProjectId(null);
        setFailure({
          projectId,
          message: uiText(
            "Ya no tenés permiso para editar esta ontología. Los cambios que no habías guardado se descartaron.",
            "You no longer have permission to edit this ontology. Your unsaved changes were discarded.",
          ),
        });
      } else if (next.finish_pending) {
        // Pidio el cierre de la version teniendo el modo, sin cambios sin
        // guardar: el servidor se lo solto. Fue su propia accion, no hay nada
        // que avisar.
        setLockedProjectId(null);
      }
    });

    return () => {
      unsubscribe();
      window.clearTimeout(freedTimer);
      // Un error es de esta visita al proyecto: quien sale y vuelve no lo
      // reencuentra.
      setFailure(null);
    };
  }, [projectId, subscribe]);

  // Una edicion rechazada porque ya no se tiene el permiso o el modo edicion:
  // se pide el pulso ya, sin esperar el turno, y lo de arriba avisa que paso.
  useEffect(() => onEditAccessLost(poke), [poke]);

  // Salir del proyecto suelta el lock: a la lista, a configuracion o a otro
  // proyecto. Se compara contra lockedProjectId y no contra el projectId previo,
  // que es el que se tenia abierto y no necesariamente el del lock.
  useEffect(() => {
    const locked = lockedRef.current;
    if (locked === null || locked === projectId) return;

    releaseEditing(locked)
      .catch(() => undefined)
      .finally(() => {
        setLockedProjectId((current) => (current === locked ? null : current));
        // Lo que se sabia de ese proyecto ya no vale: al volver a abrirlo, el
        // pulso dice como esta, en vez de mostrarlo un instante como propio.
        setKnown((current) => (current?.projectId === locked ? null : current));
      });
  }, [projectId]);

  useEffect(() => {
    if (lockedProjectId === null) return;

    // Definir `beat` no la ejecuta: es una función guardada en una constante.
    // Se crea de nuevo cada vez que corre este efecto, y por eso ve los valores
    // vigentes de `lockedProjectId` y `projectId`. La limpieza de abajo cancela
    // el temporizador que usaba la función anterior.
    const beat = () => {
      sendEditingHeartbeat(lockedProjectId)
        .then((next) => {
          // Va guardado con su proyecto, asi que no pisa el de otro aunque se
          // este mirando uno distinto.
          setStatusFor(lockedProjectId, next);
          setOutageProjectId(null);
        })
        .catch((heartbeatError) => {
          // No llegar al servidor no es perder el modo, que sigue en la base: se
          // conserva y el proximo turno reintenta. El lock aguanta diez minutos
          // sin heartbeats, y darlo por perdido dejaba de sostenerlo.
          if (isOutage(heartbeatError)) {
            setOutageProjectId(lockedProjectId);
            return;
          }

          // Un rechazo significa que el lock ya no es nuestro: lo habitual es
          // que haya vencido y otro lo haya tomado.
          setLockedProjectId(null);
          if (lockedProjectId !== projectId) return;

          setFailure({ projectId: lockedProjectId, message: readError(heartbeatError) });

          // Se vuelve a preguntar en vez de corregir el estado a mano. Parchear
          // solo `locked_by_me` dejaba una foto que se contradecía: seguía
          // diciendo que el lock lo tenía la misma persona que acababa de
          // perderlo, y arrastraba el `can_acquire: false` de cuando sí lo
          // tenía. Resultado: "fulano está editando" siendo uno mismo, y el
          // botón de Editar deshabilitado para siempre.
          fetchEditingStatus(projectId)
            .then((next) => {
              setStatusFor(projectId, next);
              if (next.locked_by_me) setLockedProjectId(projectId);
            })
            .catch(() => {
              // Tampoco se pudo preguntar: mejor sin estado que con uno
              // inventado, porque el botón decide a partir de él.
              setStatusFor(projectId, null);
            });
        });
    };

    // Ya, sin esperar el turno: despues de recargar, el lock vence en segundos
    // si no se lo renueva. Ver `announceEditingLeaving`.
    if (lockedProjectId === projectId) beat();
    const timer = window.setInterval(beat, HEARTBEAT_MS);

    return () => window.clearInterval(timer);
  }, [lockedProjectId, projectId, setStatusFor]);

  // `pagehide` y no `beforeunload`: este ultimo no dispara de forma confiable en
  // moviles ni cuando la pagina va al cache de navegacion hacia atras.
  useEffect(() => {
    // Lista de dependencias vacía: este efecto corre una sola vez, al montar, y
    // `announceLeaving` se crea una sola vez. Por eso lee `lockedRef` y no
    // `lockedProjectId`. `addEventListener` registra la función para que el
    // navegador la llame al producirse el evento: va sin paréntesis porque se
    // pasa la función, no el resultado de ejecutarla.
    const announceLeaving = () => {
      const locked = lockedRef.current;
      if (locked !== null) announceEditingLeaving(locked);
    };

    window.addEventListener("pagehide", announceLeaving);
    return () => window.removeEventListener("pagehide", announceLeaving);
  }, []);

  // `onDiscarded` corre si al tomar el modo se descartaron los cambios de otra
  // persona. Es opcional porque solo importa a quien está mostrando la ontología.
  const acquire = useCallback(async (onDiscarded?: () => void) => {
    if (projectId === null) return false;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      const next = await acquireEditing(projectId);
      setStatusFor(projectId, next);
      setLockedProjectId(projectId);
      if (next.took_over) {
        setNotice(
          uiText(
            "Los cambios sin guardar de la sesión vencida se descartaron.",
            "Unsaved changes from the expired session were discarded.",
          ),
        );
        onDiscarded?.();
      }
      return true;
    } catch (acquireError) {
      setFailure({ projectId, message: readError(acquireError) });
      // Refrescar deja ver quien lo tiene, en vez de solo el mensaje de error.
      fetchEditingStatus(projectId)
        .then((next) => setStatusFor(projectId, next))
        .catch(() => undefined);
      return false;
    } finally {
      setBusy(false);
      // Las demas pantallas del proyecto se enteran ya, sin esperar el turno.
      poke();
    }
  }, [projectId, poke, setStatusFor]);

  const release = useCallback(async () => {
    if (projectId === null) return false;
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      setStatusFor(projectId, await releaseEditing(projectId));
      setLockedProjectId((current) => (current === projectId ? null : current));
      return true;
    } catch (releaseError) {
      setFailure({ projectId, message: readError(releaseError) });
      return false;
    } finally {
      setBusy(false);
      poke();
    }
  }, [projectId, poke, setStatusFor]);

  // `useCallback`: la función no depende de ningún valor, así que es la misma
  // en todos los renders.
  // El aviso se borra solo. Corre cada vez que cambia `notice`, y la limpieza
  // cancela el temporizador si el componente se desmonta antes de que venza.
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), TAKEOVER_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const clearError = useCallback(() => setFailure(null), []);

  return {
    status,
    holdsLock,
    /** Otro usuario lo tiene tomado y sigue vivo. */
    lockedByOther: (status?.locked ?? false) && !holdsLock,
    lockedBy: status?.locked_by ?? null,
    /** Como mostrar a quien lo tiene: su nombre completo si lo cargo. */
    lockedByName: status?.locked_by_name || status?.locked_by || null,
    /** Desde cuando lo tiene, en ISO. */
    lockedSince: status?.locked && !holdsLock ? status.acquired_at : null,
    /** Otra persona lo acaba de soltar: se muestra un momento que quedo libre. */
    justFreed: projectId !== null && freedProjectId === projectId && !(status?.locked ?? false),
    /** Hay un cierre de version esperando aprobacion: no se puede editar. */
    finishPending: status?.finish_pending ?? false,
    /** Si puede editar, según el servidor cuando ya respondió. */
    hasPermission: permitted,
    canAcquire: permitted && (status?.can_acquire ?? false),
    busy,
    error,
    clearError,
    notice,
    /** El heartbeat no llega al servidor: el modo se conserva y se reintenta. */
    connectionLost: projectId !== null && outageProjectId === projectId,
    acquire,
    release,
  };
}

/** Lo que devuelve el hook, para tiparlo al pasarlo hacia abajo. */
export type EditingLock = ReturnType<typeof useEditingLock>;
