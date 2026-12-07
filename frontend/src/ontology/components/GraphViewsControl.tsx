import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  Lock,
  Star,
  Trash2,
  Users,
} from "lucide-react";
import { OntologySpinner } from "../../components/OntologySpinner";

import { englishError } from "../../api/serverErrors";
import {
  deleteGraphView,
  fetchGraphViewContent,
  fetchGraphViews,
  saveGraphView,
  updateGraphView,
} from "../../projects/api/projectsApi";
import type { GraphView } from "../../projects/api/projectsApi";
import type { OntologyGraph } from "../api/ontologyGraphApi";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useClickOutside } from "../../hooks/useClickOutside";
import { usePulse } from "../../projects/hooks/useProjectPulse";
import { useLanguage } from "../../i18n/LanguageContext";

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

/** Lo que la pantalla del grafo tiene que restaurar al abrir una vista. */
export type GraphViewState = {
  graph: OntologyGraph;
  hiddenNodeKinds: string[];
  hiddenEdgeKinds: string[];
  showEdgeLabels: boolean;
};

/**
 * Guardar y abrir recortes del grafo, compartidos con el proyecto.
 *
 * Llegar al recorte útil —esta clase, sus vecinas, sin las disjunciones— es
 * trabajo, y hasta ahora se perdía al cerrar la pantalla. Esto lo guarda y lo
 * pone a disposición del equipo.
 *
 * Se guardan **los nodos del lienzo**, no las expansiones que se hicieron para
 * llegar a ellos: el backend reconstruye las aristas, así que la vista no
 * depende de por qué camino se armó ni se rompe si alguien reorganiza la
 * jerarquía.
 *
 * Este componente no sabe dibujar: recibe lo que hay en el lienzo y avisa hacia
 * arriba cuando hay que reemplazarlo. Quien dibuja sigue siendo la pantalla del
 * grafo.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   ontologyFile: sobre qué .owl se está trabajando. Un recorte de pizza.owl no
 *     significa nada sobre go-basic, así que las vistas se acotan al archivo.
 *   currentNodes: las IRIs que hay ahora en el lienzo.
 *   hiddenNodeKinds, hiddenEdgeKinds, showEdgeLabels: los filtros actuales, que
 *     se guardan con la vista para que se abra como se dejó.
 *   onApply: qué hacer con una vista abierta.
 *   onActiveViewChange: se llama con la vista que quedó abierta, o con `null`
 *     si no quedó ninguna. Abrir no es la única forma de cambiar de vista:
 *     guardar una nueva pasa a ella y borrar la abierta no deja ninguna, y
 *     ninguna de esas dos pasa por `onApply`.
 *   onDefaultResolved: se llama una sola vez al terminar de averiguar si esta
 *     persona tiene una vista para abrir, con `true` si se abrió. La pantalla
 *     espera este aviso para decidir con qué llenar el lienzo, así que tiene
 *     que llegar también cuando no hay ninguna.
 *
 * Returns:
 *   El selector de vistas y sus botones.
 */
export function GraphViewsControl({
  projectId,
  ontologyFile,
  currentNodes,
  hiddenNodeKinds,
  hiddenEdgeKinds,
  showEdgeLabels,
  onApply,
  onActiveViewChange,
  onDefaultResolved,
}: {
  projectId: number;
  ontologyFile: string;
  currentNodes: string[];
  hiddenNodeKinds: string[];
  hiddenEdgeKinds: string[];
  showEdgeLabels: boolean;
  onApply: (state: GraphViewState, view: GraphView, missing: string[]) => void;
  onActiveViewChange?: (viewId: number | null) => void;
  onDefaultResolved?: (opened: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const [views, setViews] = useState<GraphView[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // El desplegable es propio y no un `select`: el nativo abre la lista con el
  // estilo del sistema operativo, que no se parece en nada al resto de la
  // aplicacion, y no deja marcar cual es la predeterminada mas que agregandolo
  // al texto de cada opcion.
  const [isOpen, setIsOpen] = useState(false);
  // Ref al elemento que contiene el menú: `useClickOutside` lo usa para saber
  // si un clic cayó afuera.
  const wrapRef = useRef<HTMLDivElement>(null);

  // Se cierra al clickear afuera, igual que los demas menus de la aplicacion.
  useClickOutside(wrapRef, () => setIsOpen(false), isOpen);

  // El formulario de guardar, que vive en un diálogo aparte. Su error también:
  // el del selector es de abrir, borrar o cambiar una vista, y mezclarlos hacía
  // que un nombre repetido apareciera además colgando de la lista, donde no
  // tiene nada que ver con lo que se está mirando.
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [name, setName] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  /** Si ya se averiguó qué vista abre esta persona al entrar. Pasa una vez. */
  const defaultResolvedRef = useRef(false);

  /**
   * Trae las vistas del archivo abierto y, la primera vez, aplica la
   * predeterminada.
   *
   * `applyDefault` viaja como bandera y no como efecto aparte para que la
   * predeterminada se abra en el mismo ciclo en que llegan las vistas: en dos
   * pasos, la pantalla dibujaría primero las clases raíz y las reemplazaría un
   * instante después.
   */
  useEffect(() => {
    if (!ontologyFile) return;

    let cancelled = false;
    // Solo la primera vez: después, que cambie `ontologyFile` es que la misma
    // ontología se renombró —abrir otra vuelve a montar la pantalla—, y abrir
    // la predeterminada reemplazaría lo que se está mirando.
    const applyDefault = !defaultResolvedRef.current;

    fetchGraphViews(projectId, ontologyFile)
      .then(async (found) => {
        if (cancelled) return;
        setViews(found);
        if (!applyDefault) return;
        defaultResolvedRef.current = true;

        // `is_default` viene resuelto para quien está mirando, así que ésta
        // es la que eligió esta persona y no una del proyecto.
        const defaultView = found.find((v) => v.is_default);
        if (!defaultView) {
          onDefaultResolved?.(false);
          return;
        }

        const { view, graph, missing } = await fetchGraphViewContent(defaultView.id);
        if (cancelled) return;

        setActiveId(view.id);
        onApply(
          {
            graph: graph as unknown as OntologyGraph,
            hiddenNodeKinds: view.hidden_node_kinds,
            hiddenEdgeKinds: view.hidden_edge_kinds,
            showEdgeLabels: view.show_edge_labels,
          },
          view,
          missing,
        );
        onDefaultResolved?.(true);
      })
      .catch(() => {
        // Que no se puedan leer las vistas no tiene por qué impedir usar el
        // grafo: se sigue con el lienzo normal y el selector queda vacío.
        if (cancelled || !applyDefault) return;
        defaultResolvedRef.current = true;
        onDefaultResolved?.(false);
      });

    return () => {
      cancelled = true;
    };
    // `onApply` y `onDefaultResolved` quedan fuera a propósito: cambian en cada
    // render de la pantalla y volverían a disparar la carga sin parar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, ontologyFile]);

  /*
   * Cuál es la vista abierta se avisa desde acá y no desde cada lugar que la
   * cambia, porque son tres --abrir, guardar una nueva, borrar la abierta-- y
   * el que se olvidara dejaría a la pantalla creyendo que sigue en otra.
   */
  useEffect(() => {
    onActiveViewChange?.(activeId);
    // `onActiveViewChange` queda fuera por lo mismo que arriba: cambia en cada
    // render de la pantalla, y avisar de nuevo lo mismo no aporta nada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // Las vistas que guardan, cambian o borran los demás llegan solas, por el
  // pulso del proyecto. Si se borró la que estaba abierta, el lienzo queda como
  // está y el selector deja de nombrarla.
  // El efecto de abajo devuelve la función que entrega `subscribePulse`, y
  // React la ejecuta como limpieza para cancelar la suscripción.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== projectId || !ontologyFile) return;
        if (snapshot.pulse.graph_views.token === previous.pulse.graph_views.token) return;
        fetchGraphViews(projectId, ontologyFile)
          .then((found) => {
            setViews(found);
            setActiveId((current) =>
              current !== null && found.some((view) => view.id === current) ? current : null,
            );
          })
          .catch(() => {
            // Se queda con la lista que tenía; el próximo cambio lo reintenta.
          });
      }),
    [subscribePulse, projectId, ontologyFile],
  );

  /** Abre una vista guardada y reemplaza el lienzo con ella. */
  const open = async (viewId: number) => {
    setIsOpen(false);
    setBusy(true);
    setError("");
    try {
      const { view, graph, missing } = await fetchGraphViewContent(viewId);
      setActiveId(view.id);
      onApply(
        {
          graph: graph as unknown as OntologyGraph,
          hiddenNodeKinds: view.hidden_node_kinds,
          hiddenEdgeKinds: view.hidden_edge_kinds,
          showEdgeLabels: view.show_edge_labels,
        },
        view,
        missing,
      );
    } catch (reason) {
      setError(language === "en" ? englishError(reason, "The view could not be opened") : errorMessage(reason, "No se pudo abrir la vista"));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Guarda el lienzo actual como una vista nueva.
   *
   * Siempre nueva: si el nombre ya está ocupado el servidor lo rechaza y el
   * diálogo queda abierto con el aviso, para poder elegir otro. Antes se
   * pisaba la que tuviera ese nombre, y guardar terminaba borrando el trabajo
   * de otro sin decir nada.
   *
   * Quién choca con quién lo decide el servidor y no esta lista. Podría
   * comprobarse acá --tiene las mismas vistas que mira la regla-- pero sería
   * la misma regla escrita dos veces, y contra una lista que se trajo hace
   * rato: alcanza con que alguien haya guardado en el medio.
   */
  const save = async () => {
    setBusy(true);
    setSaveError("");
    try {
      const saved = await saveGraphView(projectId, {
        name: name.trim(),
        ontology_file: ontologyFile,
        nodes: currentNodes,
        is_public: isPublic,
        is_default: isDefault,
        hidden_node_kinds: hiddenNodeKinds,
        hidden_edge_kinds: hiddenEdgeKinds,
        show_edge_labels: showEdgeLabels,
      });

      setViews(await fetchGraphViews(projectId, ontologyFile));
      setActiveId(saved.id);
      setSaving(false);
      setName("");
      setIsDefault(false);
    } catch (reason) {
      setSaveError(language === "en" ? englishError(reason, "The view could not be saved") : errorMessage(reason, "No se pudo guardar la vista"));
    } finally {
      setBusy(false);
    }
  };

  /** Cambia una marca de una vista: con quién se comparte, o si es la que se
   *  abre al entrar. El recorte guardado no se toca.
   *
   * La lista se recarga entera en vez de corregirla a mano porque el cambio
   * puede alcanzar a otra vista: marcar una como predeterminada destilda la
   * anterior, y eso pasa en el servidor.
   */
  const updateView = async (
    view: GraphView,
    change: { is_public?: boolean; is_default?: boolean },
  ) => {
    setBusy(true);
    setError("");
    try {
      await updateGraphView(view.id, change);
      setViews(await fetchGraphViews(projectId, ontologyFile));
    } catch (reason) {
      setError(language === "en" ? englishError(reason, "The view could not be changed") : errorMessage(reason, "No se pudo cambiar la vista"));
    } finally {
      setBusy(false);
    }
  };

  /** Borra la vista abierta. */
  const remove = async () => {
    if (activeId === null) return;

    setBusy(true);
    setError("");
    try {
      await deleteGraphView(activeId);
      setViews(await fetchGraphViews(projectId, ontologyFile));
      setActiveId(null);
    } catch (reason) {
      setError(language === "en" ? englishError(reason, "The view could not be deleted") : errorMessage(reason, "No se pudo borrar la vista"));
    } finally {
      setBusy(false);
    }
  };

  const publicViews = views.filter((v) => v.is_public);
  const privateViews = views.filter((v) => !v.is_public);
  const opened = views.find((view) => view.id === activeId) ?? null;

  /** Una vista en la lista, con lo que se puede hacer sobre ella.
   *
   * El nombre la abre; la estrella la elige como la que uno abre al entrar al
   * grafo; el candado o las personas dicen con quién se comparte, y la
   * cambian. Van como iconos y no como texto entre paréntesis: el nombre de la
   * vista es lo que se lee, y el texto extra lo tapa.
   *
   * La estrella no depende de si la vista es compartida: por dónde entra cada
   * uno es asunto suyo, y una privada puede ser la propia.
   *
   * La fila es un `div` con botones adentro y no un botón grande: un botón
   * dentro de otro no es HTML válido, y acá hay tres acciones distintas.
   */
  const renderView = (view: GraphView) => {
    const defaultTitle = view.is_default
      ? t("Dejar de abrirla al entrar al grafo", "Stop opening this view when entering the graph")
      : t("Abrir esta vista cuando entro al grafo", "Open this view when entering the graph");

    let shareTitle = t("Compartirla con el proyecto", "Share with the project");
    if (!view.is_mine) {
      shareTitle = t("Solo quien la creó cambia con quién se comparte", "Only its creator can change who it is shared with");
    } else if (view.is_public) {
      shareTitle = t("Hacerla privada", "Make private");
    }

    return (
      <div
        key={view.id}
        className={
          view.id === activeId
            ? "og-views-menu-item og-views-menu-item-active"
            : "og-views-menu-item"
        }
      >
        <button
          className="og-views-menu-open"
          type="button"
          aria-current={view.id === activeId}
          onClick={() => open(view.id)}
          title={view.name}
        >
          <Check className="og-views-menu-check" aria-hidden="true" />
          <span className="og-views-menu-name">{view.name}</span>
        </button>

        <button
          className="og-views-menu-action"
          type="button"
          onClick={() => updateView(view, { is_default: !view.is_default })}
          disabled={busy}
          aria-pressed={view.is_default}
          aria-label={defaultTitle}
          title={defaultTitle}
        >
          <Star
            className={view.is_default ? "og-views-menu-star" : undefined}
            aria-hidden="true"
          />
        </button>

        <button
          className="og-views-menu-action"
          type="button"
          onClick={() => updateView(view, { is_public: !view.is_public })}
          disabled={busy || !view.is_mine}
          aria-label={shareTitle}
          title={shareTitle}
        >
          {view.is_public ? (
            <Users aria-hidden="true" />
          ) : (
            <Lock aria-hidden="true" />
          )}
        </button>
      </div>
    );
  };

  // El boton se dibuja siempre, aunque no haya ninguna vista: si apareciera y
  // desapareciera segun el estado, la barra se reacomodaria sola cada vez que
  // se guarda o se borra una. Y abre siempre, porque un boton que se clickea y
  // no hace nada se lee como roto; sin vistas, la lista lo explica.
  let triggerTitle = t("Abrir una vista guardada", "Open a saved view");
  if (opened) {
    triggerTitle = opened.name;
  } else if (views.length === 0) {
    triggerTitle = t("Todavía no guardaste ninguna vista", "You have not saved any views yet");
  }

  return (
    <div className="og-tool-group og-views" ref={wrapRef}>
      <button
        className="og-views-trigger"
        type="button"
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        disabled={busy}
        aria-haspopup="true"
        aria-expanded={isOpen}
        title={triggerTitle}
      >
        <Bookmark aria-hidden="true" />
        <span className="og-views-trigger-name">
          {opened ? opened.name : t("Vistas guardadas", "Saved views")}
        </span>
        <ChevronDown aria-hidden="true" />
      </button>

      {isOpen && (
        <div className="og-views-menu" aria-label={t("Vistas guardadas", "Saved views")}>
          {/* Adentro y no debajo del grupo: afuera se superpondría con
              el propio panel, que cuelga del mismo borde. */}
          {error && <p className="og-views-menu-error">{error}</p>}
          {views.length === 0 ? (
            <p className="og-views-menu-empty">
              {t("Todavía no hay ninguna vista guardada.", "There are no saved views yet.")}
            </p>
          ) : (
            <>
              {publicViews.length > 0 && (
                <p className="og-views-menu-group">{t("Públicas", "Public")}</p>
              )}
              {publicViews.map(renderView)}
              {privateViews.length > 0 && (
                <p className="og-views-menu-group">{t("Privadas", "Private")}</p>
              )}
              {privateViews.map(renderView)}
            </>
          )}
        </div>
      )}

      <button
        className="og-icon-button"
        type="button"
        onClick={() => setSaving(true)}
        disabled={busy || currentNodes.length === 0}
        aria-label={t("Guardar esta vista", "Save this view")}
        title={
          currentNodes.length === 0
            ? t("No hay nada en el lienzo para guardar", "There is nothing on the canvas to save")
            : t("Guardar esta vista", "Save this view")
        }
      >
        {busy ? (
          <OntologySpinner size="small" />
        ) : (
          <BookmarkPlus aria-hidden="true" />
        )}
      </button>

      <button
        className="og-icon-button"
        type="button"
        onClick={remove}
        disabled={busy || opened === null || !opened.can_delete}
        aria-label={t("Borrar la vista abierta", "Delete the open view")}
        title={
          opened === null
            ? t("No hay ninguna vista abierta", "No view is open")
            : opened.can_delete
              ? t("Borrar la vista abierta", "Delete the open view")
              : t("Una vista compartida solo la borra quien la creó o quien administra el proyecto", "A shared view can only be deleted by its creator or a project administrator")
        }
      >
        <Trash2 aria-hidden="true" />
      </button>

      {/* Con el desplegable abierto el error se muestra adentro, así que acá
          sobraría. */}
      {error && !isOpen && (
        <span className="og-views-error">{error}</span>
      )}

      {saving && (
        <ConfirmDialog
          title={t("Guardar esta vista", "Save this view")}
          confirmLabel={t("Guardar", "Save")}
          busy={busy}
          confirmDisabled={name.trim() === ""}
          onConfirm={save}
          onCancel={() => {
            setSaving(false);
            setSaveError("");
          }}
        >
          <p>
            {t("Se guardan los", "This saves the")} {currentNodes.length} {t("nodos del lienzo y los filtros seleccionados. Las relaciones se recalculan al abrirla, así que la vista sigue sirviendo aunque la ontología cambie. Si después se elimina un nodo, al abrirla se avisa cuántos faltaron.", "canvas nodes and selected filters. Relations are recalculated when the view opens, so it remains useful if the ontology changes. If a node is later deleted, the view reports how many are missing.")}
          </p>

          <label className="og-views-field">
            <span>{t("Nombre", "Name")}</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("Por ejemplo: coberturas de pizza", "For example: pizza toppings")}
              autoFocus
            />
          </label>

          {/*
            Cada opción es una ficha con su aclaración abajo, igual que las de
            rol en el alta de integrantes: la fila entera es clickeable y el
            título se lee de un vistazo, sin tener que leer la frase larga para
            saber qué se está marcando.

            La visibilidad va como par de opciones excluyentes y no como una
            sola casilla "pública". Con una casilla, "privada" no existe en
            pantalla —es la ausencia de la marca— y quedaba al lado de otra
            casilla suelta: las dos juntas se leían como las dos mitades de una
            misma elección, cuando son ejes distintos. Una vista predeterminada
            puede ser pública o privada.
          */}
          <fieldset className="og-views-options">
            <legend>{t("Visibilidad", "Visibility")}</legend>
            <label
              className={`og-views-option${!isPublic ? " og-views-option-selected" : ""}`}
            >
              <input
                type="radio"
                name="og-view-visibility"
                checked={!isPublic}
                onChange={() => setIsPublic(false)}
              />
              <span>
                {t("Privada", "Private")}
                <small>{t("Solo la ves vos.", "Only you can see it.")}</small>
              </span>
            </label>

            <label
              className={`og-views-option${isPublic ? " og-views-option-selected" : ""}`}
            >
              <input
                type="radio"
                name="og-view-visibility"
                checked={isPublic}
                onChange={() => setIsPublic(true)}
              />
              <span>
                {t("Pública", "Public")}
                <small>{t("Compartida con los demás usuarios del proyecto.", "Shared with other project users.")}</small>
              </span>
            </label>
          </fieldset>

          {/* Eje aparte, y redactado como acción y no como categoría: así no se
              lee como una tercera opción de visibilidad. */}
          <div className="og-views-options">
            <label
              className={`og-views-option${isDefault ? " og-views-option-selected" : ""}`}
            >
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(event) => setIsDefault(event.target.checked)}
              />
              <span>
                {t("Abrir esta vista por defecto", "Open this view by default")}
                <small>{t("Se abre sola al entrar al grafo de esta ontología.", "It opens automatically when entering this ontology's graph.")}</small>
              </span>
            </label>
          </div>

          {saveError && <p className="oe-error-text">{saveError}</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}
