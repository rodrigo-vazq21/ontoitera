import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { englishError } from "../../api/serverErrors";
import { GraphViewsControl } from "./GraphViewsControl";
import type { GraphViewState } from "./GraphViewsControl";
import { fetchOntologyFiles } from "../../projects/api/editorApi";
import { updateGraphView } from "../../projects/api/projectsApi";
import type { GraphView } from "../../projects/api/projectsApi";
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileText,
  Languages,
  ListFilter,
  Maximize,
  Minimize2,
  Network,
  RefreshCw,
  Search,
  Tag,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { Project } from "../../projects/api/projectsApi";
import {
  attributeNewNodes,
  fetchGraphClasses,
  fetchGraphClosure,
  fetchNodeNeighbors,
  fetchOntologyGraph,
  fetchRelabeledGraph,
  mergeEdges,
  mergeGraphs,
  newRootsToDraw,
  pendingByNode,
  refreshGraph,
  relabelGraph,
  NEIGHBOR_PAGE_SIZE,
  searchGraphEntities,
} from "../api/ontologyGraphApi";
import type {
  GraphEntity,
  OntologyEdgeKind,
  OntologyGraph,
  OntologyNodeKind,
  PendingNeighbor,
} from "../api/ontologyGraphApi";
import { usePulse } from "../../projects/hooks/useProjectPulse";
import { createForceGraph } from "../graph/forceGraph";
import type { ForceGraphHandle } from "../graph/forceGraph";
import {
  EDGE_KIND_ORDER,
  EDGE_KIND_STYLES,
  NODE_KIND_ORDER,
  NODE_KIND_STYLES,
} from "../graph/graphStyles";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import { RenderingSelect } from "../../components/RenderingSelect";
import { useDisplayPreference } from "../../hooks/useDisplayPreference";
import type { Rendering } from "../rendering";
import { ClassNavigator } from "./ClassNavigator";
import { NodeDetailsPanel } from "./NodeDetailsPanel";
import { useLanguage } from "../../i18n/LanguageContext";

/** Cuantos resultados de busqueda se listan debajo del buscador. */
const MAX_SEARCH_RESULTS = 8;

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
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

/** Agrega o quita un elemento de un Set, devolviendo uno nuevo. */
/** Agrega o saca un valor de un conjunto, devolviendo uno nuevo.
 *
 * Devuelve un `Set` nuevo en vez de modificar el que recibe: React compara el
 * valor anterior con el nuevo para saber si tiene que volver a dibujar, y si se
 * muta el mismo objeto no nota ninguna diferencia.
 *
 * El `<T>` hace que sirva para conjuntos de cualquier cosa sin perder el tipo.
 *
 * Args:
 *   current: el conjunto actual.
 *   value: qué agregar o sacar.
 *
 * Returns:
 *   Un conjunto nuevo, con el valor si no estaba, o sin él si estaba.
 */
function toggleInSet<T>(current: Set<T>, value: T) {
  const next = new Set(current);

  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }

  return next;
}

/**
 * Pantalla "Vista de grafo": la ontologia del proyecto dibujada como grafo,
 * al estilo de GraphDB (nodos redondos con la etiqueta adentro, aristas con el
 * predicado, zoom y arrastre libres).
 *
 * El dibujo lo hace D3 en `graph/forceGraph`; acá vive todo lo que es UI:
 * carga de datos, buscador, filtros por tipo, zoom y panel de detalle.
 */
/**
 * Cuantos nodos puede tener el lienzo antes de avisar.
 *
 * No es un tope: expandir sigue funcionando. Es el punto donde conviene
 * ofrecer volver a empezar, porque cada paso de la simulacion recalcula la
 * geometria de todas las aristas.
 */
const GRAPH_CROWDED_NODES = 200;

/**
 * Cada cuanto, como mucho, se pone el lienzo al dia con los cambios de otro.
 *
 * Quien edita mueve la ontologia con cada accion: sin un tope, el lienzo de
 * quien mira se rearmaria varias veces por minuto mientras lo esta leyendo.
 */
const REFRESH_EVERY_MS = 5000;

/** Cuanto se ve el aviso de que el lienzo se actualizo solo. */
const LIVE_NOTICE_MS = 3500;

/**
 * Cuantos nodos sacados por un refresco se recuerdan, para traerlos de vuelta
 * si vuelven a existir. Un tope para que una sesion larga no pida cada vez mas.
 */
const MAX_GONE_NODES = 200;

/**
 * Cuantos nodos completos se completan de nuevo en un mismo refresco.
 *
 * Cada uno es un pedido de vecinos. Un cambio de otra persona suele tocar una o
 * dos clases; una operacion grande —mudar un espacio de nombres— tocaria
 * cientos, y ahi lo dibujado se pone al dia igual, sin sumar lo nuevo.
 */
const MAX_REGROWN_NODES = 10;

type OntologyGraphViewProps = {
  project: Project;
  /** Breadcrumb: volver al listado de proyectos. */
  onBackToList: () => void;
  /** Breadcrumb: volver a la informacion general del proyecto. */
  onBackToProject: () => void;
  /** Abre el editor, donde está el selector de ontología activa. */
  onOpenEditor: () => void;
};

/**
 * La vista de grafo, con una forma de volver a empezar de cero.
 *
 * Si el proyecto pasa a otra ontologia mientras se mira el grafo, lo dibujado y
 * las vistas guardadas son de la anterior. "Abrir" vuelve a montar la pantalla,
 * que es lo mismo que entrar: se busca la vista predeterminada del archivo
 * nuevo o se arranca por las clases principales.
 */
export function OntologyGraphView(props: OntologyGraphViewProps) {
  // `key` es la identidad que React le asigna a un componente: al cambiar
  // `generation`, desmonta `OntologyGraphScreen` con todo su estado y monta uno
  // nuevo. `{...props}` pasa todas las props recibidas.
  const [generation, setGeneration] = useState(0);
  return (
    <OntologyGraphScreen
      key={generation}
      {...props}
      onReopen={() => setGeneration((current) => current + 1)}
    />
  );
}

/**
 * La vista de grafo: la ontología dibujada como nodos y relaciones.
 *
 * El dibujo no lo maneja React sino `forceGraph`, que trabaja directo sobre un
 * canvas. React se ocupa de los controles de alrededor —filtros, búsqueda, el
 * panel de detalle— y le pasa los datos.
 *
 * Esa división existe porque el grafo redibuja decenas de veces por segundo
 * mientras la simulación se acomoda: hacerlo con componentes de React sería
 * pedirle que reconcilie el árbol entero en cada cuadro.
 *
 * El grafo se abre acotado y crece a pedido: una ontología entera no entra en
 * pantalla ni se entiende, así que se parte de una entidad y se expande.
 *
 * Args (props):
 *   project: el proyecto cuya ontología se dibuja.
 *
 * Returns:
 *   El canvas con sus controles y el panel de detalle.
 */
function OntologyGraphScreen({
  project,
  onBackToList,
  onBackToProject,
  onOpenEditor,
  onReopen,
}: OntologyGraphViewProps & {
  /** Vuelve a montar la pantalla desde cero, con la ontologia de ahora. */
  onReopen: () => void;
}) {
  const { language, t } = useLanguage();
  /**
   * El grafo, junto con como tiene que aplicarlo el motor.
   *
   * Van juntos porque es quien cambia el grafo el que sabe de que se trata:
   * reemplazar recoloca todo y encuadra, mientras que sumar o sacar vecinos no
   * debe mover la camara, o el usuario pierde de vista donde estaba.
   */
  const [view, setView] = useState<{
    graph: OntologyGraph;
    replace: boolean;
    focus?: string | null;
  } | null>(null);
  const graph = view?.graph ?? null;
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Tipos apagados desde la leyenda. Vacio = se muestra todo.
  const [hiddenNodeKinds, setHiddenNodeKinds] = useState(() => new Set<OntologyNodeKind>());
  // Las disyunciones arrancan ocultas. Se declaran de a pares, asi que una
  // ontologia mediana trae cientos: en pizza son 796 sobre 885 aristas, y tapan
  // la herencia, que es lo que uno viene a mirar. Se prenden desde la leyenda.
  const [hiddenEdgeKinds, setHiddenEdgeKinds] = useState<Set<OntologyEdgeKind>>(
    () => new Set<OntologyEdgeKind>(["disjoint_with"]),
  );
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  // Con que texto se nombran los nodos. No es de esta pantalla: es la
  // preferencia del usuario para el proyecto, la misma que usa el editor. Antes
  // cada una decidia por su cuenta y el arbol podia mostrar GO_0003674 mientras
  // el grafo mostraba molecular_function, uno al lado del otro.
  const {
    rendering,
    loaded: renderingLoaded,
    setRendering,
    saveError: renderingError,
  } = useDisplayPreference(project.id);
  /**
   * Cuantas veces se cambio "Mostrar como" desde que se abrio la pantalla.
   *
   * Los nombres los resuelve el gateway, asi que lo ya traido —el arbol, los
   * resultados del buscador, los vecinos del panel— se vuelve a pedir cuando
   * cambia. Lo dibujado se renombra aparte, en `changeRendering`.
   */
  const [renderingVersion, setRenderingVersion] = useState(0);
  /**
   * Cuantas veces se puso el lienzo al dia con cambios de otra persona.
   *
   * Lo ya traido aparte del lienzo —el arbol, el detalle del nodo— es de
   * antes, asi que se vuelve a pedir igual que al cambiar "Mostrar como".
   */
  const [contentVersion, setContentVersion] = useState(0);
  /** Lo que depende de los nombres o del contenido: cambia con cualquiera de los dos. */
  const namesVersion = renderingVersion + contentVersion;
  /**
   * El aviso de que el lienzo se actualizo solo, y con los cambios de quien.
   *
   * Es un aviso al pasar y no un dialogo: quien mira no tiene nada que decidir,
   * solo saber por que se movio lo que estaba leyendo.
   */
  const [liveNotice, setLiveNotice] = useState<{ by: string | null } | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  /**
   * Coincidencias que NO estan dibujadas, traidas del backend.
   *
   * El buscador filtraba solo lo que ya estaba en el lienzo, y eso alcanza para
   * ubicar un nodo entre los cien que se ven, no para llegar a una clase entre
   * decenas de miles. Elegir una de estas arma el grafo a su alrededor.
   */
  const [remoteMatches, setRemoteMatches] = useState<GraphEntity[]>([]);
  /** Si esta abierto el diálogo que confirma expandir todo. */
  const [confirmingExpandAll, setConfirmingExpandAll] = useState(false);
  /**
   * Si esta abierto el diálogo que confirma retraer todo.
   *
   * Confirma aunque no destruya nada de la ontología: el botón está pegado al
   * de expandir, y errarle deshacía de un click toda la exploración.
   */
  const [confirmingCollapseAll, setConfirmingCollapseAll] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  /**
   * Sobre que .owl se esta trabajando.
   *
   * Las vistas guardadas se acotan al archivo: un recorte de pizza.owl no
   * significa nada sobre go-basic. Se pide aparte porque el grafo trae el
   * nombre de la ontologia y no el del archivo.
   */
  const [ontologyFile, setOntologyFile] = useState("");
  /**
   * La ontologia del lienzo, mas alla de su nombre. Si el proyecto la renombra,
   * el id sigue igual y el lienzo la sigue sin avisar: es la misma ontologia.
   */
  const [ontologyId, setOntologyId] = useState<number | null>(null);
  /** Si ya se sabe de que archivo es el lienzo, para no avisar antes de tiempo. */
  const [fileResolved, setFileResolved] = useState(false);
  /**
   * Con que se llena el lienzo al entrar.
   *
   * `asking` es el estado inicial y el lienzo esta vacio a proposito: primero
   * hay que saber si esta persona eligio una vista para abrir. Recien despues
   * se carga algo, y una sola vez.
   *
   * Cargar las clases raiz de entrada y reemplazarlas al llegar la vista deja
   * ver un instante un grafo que nadie pidio, y ademas el resultado depende de
   * cual respuesta llegue antes: las dos cargas corren en paralelo y gana la
   * ultima.
   */
  const [startup, setStartup] = useState<"asking" | "roots" | "view">("asking");

  /** Pasa a cargar las raices, salvo que una vista ya haya ocupado el lienzo. */
  const startWithRoots = useCallback(() => {
    setStartup((current) => (current === "asking" ? "roots" : current));
  }, []);
  /** Nodos de la vista abierta que la ontologia ya no conoce. */
  /**
   * La vista abierta y los nodos suyos que ya no estan, mientras falte alguno.
   *
   * Los dos datos viajan juntos porque el aviso necesita los dos a la vez:
   * cuantos faltan para poder decirlo, y de que vista son para poder ofrecer
   * dejarla al dia. Y porque son lo mismo: si no falta ninguno no hay aviso, y
   * si falta alguno hay una vista de la cual es.
   */
  const [staleView, setStaleView] = useState<{
    view: GraphView;
    missing: string[];
  } | null>(null);
  const [updatingView, setUpdatingView] = useState(false);
  const [isExpanding, setIsExpanding] = useState(false);
  const [expandError, setExpandError] = useState("");
  /**
   * Quien trajo a cada nodo al lienzo.
   *
   * Es lo que permite retraer: sin registrarlo no hay forma de saber que sacar,
   * porque un nodo puede haber llegado por varios caminos. Los de la carga
   * inicial no figuran, asi que nunca se los llevan por delante.
   */
  const [addedBy, setAddedBy] = useState<Map<string, string>>(() => new Map());
  /**
   * Cuantos vecinos se trajeron ya de cada nodo.
   *
   * El backend devuelve un tramo por pedido, asi que sin esto expandir dos
   * veces traia los mismos y el resto quedaba inalcanzable.
   */
  const [fetchedNeighbors, setFetchedNeighbors] = useState<Map<string, number>>(
    () => new Map(),
  );
  /**
   * Vecinos sin dibujar de cada nodo.
   *
   * Se deriva del lienzo, no se lleva a mano: el backend manda cuantos vecinos
   * tiene cada nodo en la ontologia y aca se le restan los que ya estan. Antes
   * el backend mandaba el pendiente calculado contra el subgrafo que devolvia,
   * que no sabe nada del resto del lienzo, y cada camino que agregaba o sacaba
   * nodos tenia que corregir el numero: siempre quedaba alguno mal.
   */
  const pending = useMemo(
    () => (graph ? pendingByNode(graph) : new Map<string, number>()),
    [graph],
  );


  /** Nodos cuyas aristas ya se completaron. */
  const closedRef = useRef<Set<string>>(new Set());
  /**
   * Se apaga al desmontar, para cortar los bucles que siguen pidiendo.
   *
   * "Expandir todo" hace un pedido por nodo, uno detras de otro: sin esto,
   * cambiar de pantalla en el medio dejaba la cola entera corriendo contra un
   * componente que ya no existe.
   */
  // Se usa un ref porque lo leen funciones `async` que siguen corriendo después
  // de desmontar, y un estado ya no serviría: esas funciones verían el valor
  // del render en que nacieron. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Refs a elementos del DOM: React guarda el nodo en `current` a través de
  // `ref={...}`, y el motor del grafo dibuja directamente sobre ellos, por
  // fuera de React.
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  /** Instancia del motor D3. Vive fuera del estado: no dispara re-renders. */
  const engineRef = useRef<ForceGraphHandle | null>(null);

  // Motor de dibujo: se crea una sola vez, con el ciclo de vida del componente.
  useEffect(() => {
    if (!svgRef.current) {
      return;
    }

    const engine = createForceGraph(svgRef.current, {
      onSelect: setSelectedId,
      onZoomChange: (scale) => setZoomPercent(Math.round(scale * 100)),
    });

    engineRef.current = engine;

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // El SVG no sabe cuanto mide: el tamaño lo define el contenedor.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        engineRef.current?.resize(width, height);
      }
    });

    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  /**
   * Carga inicial: las clases principales y sus hijos directos.
   *
   * No se pide reiniciar `isLoading` ni la seleccion: ProjectDashboard monta
   * esta pantalla con `key` por proyecto, asi que cambiar de proyecto la
   * remonta con el estado inicial.
   *
   * Tampoco enciende el aviso de carga: al entrar ya esta encendido, y quien
   * la llame con la pantalla armada lo enciende por su cuenta.
   */
  const loadRoots = useCallback(() => {
    let cancelled = false;

    fetchOntologyGraph(project.id)
      .then((data) => {
        if (cancelled) return;
        setView({ graph: data, replace: true });
        setLoadError("");
      })
      .catch((error) => {
        if (cancelled) return;
        setView(null);
        setLoadError(language === "en" ? englishError(error, "The ontology graph could not be loaded") : errorMessage(error, "No se pudo cargar el grafo de la ontología"));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [project.id, language]);

  // Las raices se cargan solo cuando se sabe que no hay vista que abrir. Hasta
  // entonces el lienzo queda vacio, con su aviso de que esta cargando.
  useEffect(() => {
    if (startup !== "roots") {
      return;
    }
    return loadRoots();
  }, [startup, loadRoots]);

  // Cual es la ontologia abierta, para acotar las vistas guardadas al archivo.
  useEffect(() => {
    let cancelled = false;

    fetchOntologyFiles(project.id)
      .then((files) => {
        if (cancelled) return;

        const file = files.current_file ?? "";
        setOntologyFile(file);
        setOntologyId(files.current_id ?? null);
        setFileResolved(true);

        // Las vistas guardadas se acotan al archivo, asi que sin archivo no se
        // monta el selector y nadie va a avisar si hay una para abrir.
        if (!file) startWithRoots();
      })
      .catch(() => {
        // Sin el nombre del archivo no se ofrecen vistas guardadas, pero el
        // grafo anda igual.
        if (!cancelled) startWithRoots();
      });

    return () => {
      cancelled = true;
    };
  }, [project.id, startWithRoots]);

  // Lo que hacen los demas, por el pulso del proyecto.
  const { snapshot: pulseSnapshot, subscribe: subscribePulse } = usePulse();

  /**
   * El archivo actual del proyecto, si ya no es el del lienzo.
   *
   * Lo dibujado y las vistas guardadas son del archivo anterior: no se ponen al
   * dia en el lugar, se avisa y se ofrece abrir el nuevo. Si no se pudo saber
   * de que archivo es el lienzo no se avisa: mejor sin aviso que con uno falso.
   */
  const projectFile = pulseSnapshot?.pulse.ontology.file ?? null;
  const projectOntologyId = pulseSnapshot?.pulse.ontology.id ?? null;
  /** Es la misma ontologia con otro nombre: no es un cambio de ontologia. */
  const renamed =
    projectOntologyId !== null && ontologyId !== null && projectOntologyId === ontologyId;
  const fileChangedTo =
    fileResolved && projectFile && projectFile !== ontologyFile && !renamed ? projectFile : null;
  /**
   * La ontologia del lienzo, si se elimino del proyecto. Lo dibujado queda
   * como estaba, pero ya no hay de donde traer mas: se avisa y se ofrece
   * empezar de nuevo.
   */
  const deletedFile =
    fileResolved && ontologyFile && pulseSnapshot !== null && !projectFile ? ontologyFile : null;

  /**
   * Lo de ahora, para el refresco que dispara el pulso: corre fuera del render
   * y necesita lo ultimo dibujado, no lo que habia cuando se suscribio.
   */
  // Copias del estado en refs, para las funciones que corren fuera del render,
  // como el refresco que dispara el pulso: leen `.current` y ven el valor
  // vigente. El efecto de abajo las actualiza. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const graphRef = useRef<OntologyGraph | null>(null);
  const expandingRef = useRef(false);
  /**
   * Los nodos que un refresco saco porque dejaron de existir.
   *
   * Si vuelven a existir —quien editaba solto el modo sin guardar, alguien
   * restauro un guardado, o los volvio a crear con la misma IRI— el refresco
   * siguiente los trae de vuelta: sin esto, una clase borrada y recuperada no
   * volvia al lienzo, porque el refresco solo mira lo que esta dibujado. Lo
   * que saca uno mismo al retraer o quitar no entra: eso fue una decision.
   */
  const goneRef = useRef(new Set<string>());
  /**
   * Las clases raiz de la ontologia, como estaban en el ultimo refresco.
   *
   * Es lo que permite saber cuales son nuevas cuando otra persona agrega una:
   * el refresco solo ve la ontologia de despues. Null hasta que se sabe, y en
   * ese caso no se agrega ninguna raiz.
   */
  const knownRootsRef = useRef<Set<string> | null>(null);
  const ontologyFileRef = useRef("");
  const ontologyIdRef = useRef<number | null>(null);
  useEffect(() => {
    graphRef.current = graph;
    expandingRef.current = isExpanding;
    ontologyFileRef.current = ontologyFile;
    ontologyIdRef.current = ontologyId;
  }, [graph, isExpanding, ontologyFile, ontologyId]);

  // Si la ontologia del lienzo se renombra, el lienzo la sigue: lo dibujado y
  // sus vistas guardadas son de ella, que cambio de nombre y no de contenido.
  useEffect(
    () =>
      subscribePulse((snapshot) => {
        if (snapshot.projectId !== project.id) return;
        const { id, file } = snapshot.pulse.ontology;
        if (id != null && id === ontologyIdRef.current && file && file !== ontologyFileRef.current) {
          setOntologyFile(file);
        }
      }),
    [project.id, subscribePulse],
  );

  // Las raices al entrar, para que el primer refresco tenga con que comparar.
  // No depende del lienzo: son de la ontologia, abra lo que abra la pantalla.
  useEffect(() => {
    let cancelled = false;
    fetchGraphClasses(project.id).then((level) => {
      if (cancelled || level.error || level.truncated || knownRootsRef.current !== null) return;
      knownRootsRef.current = new Set(level.classes.map((root) => root.iri));
    });
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  /**
   * Pone el lienzo al dia con la ontologia, sin moverlo.
   *
   * Se piden los mismos nodos con lo de ahora (`graph/nodes/`, que ignora los
   * que ya no existen) y las aristas entre ellos (`graph/closure/`, que tambien
   * alcanza a los literales). Es lo mismo que abrir una vista guardada, pero
   * sobre lo que se esta mirando: nada se recoloca.
   *
   * Lo nuevo entra solo donde el lienzo ya lo estaba mostrando todo, para no
   * llenar de clases un lienzo armado a mano:
   *
   * - una raiz nueva, si estaban dibujadas todas las raices (`newRootsToDraw`);
   * - un vecino nuevo de un nodo que tenia todos sus vecinos dibujados: sigue
   *   completo, como estaba. Uno con vecinos sin dibujar solo actualiza su
   *   cuenta, como al expandir de a tramos.
   *
   * @param by quien hizo los cambios, para decirlo; null si no se sabe.
   */
  const refreshDrawn = useCallback(
    async (by: string | null) => {
      const current = graphRef.current;
      if (!current) return;
      // Un lienzo vacio no tiene nada que conservar: si la ontologia dejo de
      // estarlo, se empieza por las raices.
      if (current.nodes.length === 0) {
        loadRoots();
        return;
      }

      // Lo dibujado y, ademas, lo que un refresco anterior saco: si existe otra
      // vez, vuelve.
      const gone = [...goneRef.current];
      const drawnIris = current.nodes.filter((node) => node.iri).map((node) => node.id);
      const asked = current.nodes.map((node) => node.id);
      // Los que tenian todos sus vecinos dibujados antes del cambio.
      const pendingBefore = pendingByNode(current);
      const complete = drawnIris.filter((id) => (pendingBefore.get(id) ?? 0) === 0);

      // Las raices de ahora: las que no estaban antes pueden entrar.
      const level = await fetchGraphClasses(project.id);
      const newRoots = newRootsToDraw(knownRootsRef.current, level, new Set(drawnIris));

      const [fresh, closure] = await Promise.all([
        fetchRelabeledGraph(project.id, [...drawnIris, ...gone, ...newRoots]),
        fetchGraphClosure(project.id, [...asked, ...gone, ...newRoots]),
      ]);
      if (!mountedRef.current) return;
      if (!level.error && !level.truncated) {
        knownRootsRef.current = new Set(level.classes.map((root) => root.iri));
      }

      const askedSet = new Set(asked);
      // Las raices nuevas entran por el mismo camino que lo que vuelve a
      // existir: `fresh` las trae y `refreshGraph` suma lo que no estaba.
      const revive = new Set([...gone, ...newRoots]);
      const refreshed = refreshGraph(graphRef.current ?? current, askedSet, fresh, closure, revive);
      // No quedo nada de lo que se miraba: se vuelve a empezar por las raices.
      if (refreshed.nodes.length === 0) {
        loadRoots();
        return;
      }

      // Los completos que ganaron vecinos los traen, con un solo pedido cada
      // uno: alcanza mientras todos sus vecinos entren en un tramo.
      const pendingAfter = pendingByNode(refreshed);
      const neighborCount = new Map(fresh.nodes.map((node) => [node.id, node.neighbor_count ?? 0]));
      const regrown = complete
        .filter(
          (id) =>
            (pendingAfter.get(id) ?? 0) > 0 &&
            (neighborCount.get(id) ?? Infinity) <= NEIGHBOR_PAGE_SIZE,
        )
        .slice(0, MAX_REGROWN_NODES);
      const arrivals = (
        await Promise.allSettled(regrown.map((id) => fetchNodeNeighbors(project.id, id)))
      ).flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      if (!mountedRef.current) return;

      const withArrivals = (base: OntologyGraph) =>
        arrivals.reduce((merged, neighbors) => mergeGraphs(merged, neighbors), base);
      const next = withArrivals(refreshed);
      // Lo que trajo cada uno se le atribuye, para poder retraerlo como si se
      // lo hubiera expandido a mano.
      const regrownParents = attributeNewNodes(
        next,
        new Set(refreshed.nodes.map((node) => node.id)),
        regrown,
      );

      // Se recuerda lo que este refresco saca y se olvida lo que volvio.
      const existing = new Set(fresh.nodes.map((node) => node.id));
      const remembered = goneRef.current;
      for (const id of drawnIris) if (!existing.has(id)) remembered.add(id);
      for (const id of gone) if (existing.has(id)) remembered.delete(id);
      for (const id of remembered) {
        if (remembered.size <= MAX_GONE_NODES) break;
        remembered.delete(id);
      }

      setView((previous) =>
        previous
          ? {
              graph: withArrivals(refreshGraph(previous.graph, askedSet, fresh, closure, revive)),
              replace: false,
              focus: null,
            }
          : previous,
      );
      // Los tramos de vecinos ya traidos se contaron sobre la ontologia de
      // antes: el proximo "expandir" arranca de nuevo.
      setFetchedNeighbors(new Map());
      // Quien trajo a quien, solo entre los que siguen, mas lo que trajeron los
      // que se completaron.
      const kept = new Set(next.nodes.map((node) => node.id));
      setAddedBy(
        (previous) =>
          new Map([
            ...[...previous].filter(([child, parent]) => kept.has(child) && kept.has(parent)),
            ...regrownParents,
          ]),
      );
      setContentVersion((version) => version + 1);
      setLiveNotice({ by });
    },
    [project.id, loadRoots],
  );

  // Cuando la ontologia cambia en memoria, el lienzo se pone al dia solo: un
  // cambio de otra persona dejaba nodos que ya no existian y cuentas de
  // vecinos que no cuadraban, y expandir traia cualquier cosa.
  //
  // Como mucho una vez cada REFRESH_EVERY_MS, y nunca en medio de una
  // expansion: el lienzo cambiaria debajo del pedido.
  useEffect(() => {
    let timer: number | undefined;
    let lastAt = -Infinity;
    let by: string | null = null;

    const fire = () => {
      timer = undefined;
      if (expandingRef.current) {
        timer = window.setTimeout(fire, 1000);
        return;
      }
      lastAt = performance.now();
      refreshDrawn(by).catch(() => {
        // Gateway ocupado o caido: el proximo cambio lo vuelve a intentar.
      });
    };

    const unsubscribe = subscribePulse((snapshot, previous) => {
      if (previous === null || snapshot.projectId !== project.id) return;
      if (snapshot.ontologyToken === previous.ontologyToken) return;
      // Otra ontologia: el lienzo es de la anterior, y eso lo dice el aviso.
      if (snapshot.pulse.ontology.file !== ontologyFileRef.current) return;

      // Solo quien tiene el modo edicion puede cambiar la ontologia en memoria,
      // asi que los cambios son suyos.
      const lock = snapshot.pulse.lock;
      by = lock.locked && !lock.locked_by_me ? lock.locked_by_name || lock.locked_by : null;

      if (timer !== undefined) return;
      timer = window.setTimeout(fire, Math.max(0, lastAt + REFRESH_EVERY_MS - performance.now()));
    });

    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [project.id, subscribePulse, refreshDrawn]);

  // Empezar de nuevo —las clases principales, una vista guardada, una
  // busqueda que rearma el lienzo— olvida lo que habian sacado los refrescos:
  // era de otro lienzo.
  useEffect(() => {
    if (view?.replace) goneRef.current.clear();
  }, [view]);

  // El aviso se va solo.
  useEffect(() => {
    if (liveNotice === null) return;
    const timer = window.setTimeout(() => setLiveNotice(null), LIVE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [liveNotice]);

  /**
   * Reemplaza el lienzo con una vista guardada.
   *
   * Los filtros se restauran junto con los nodos: una vista que se abre con
   * otros filtros que los que tenia al guardarse no es la misma vista.
   */
  const applyGraphView = useCallback(
    (state: GraphViewState, view: GraphView, missing: string[]) => {
      setStartup("view");
      setView({ graph: state.graph, replace: true });
      setHiddenNodeKinds(new Set(state.hiddenNodeKinds as OntologyNodeKind[]));
      setHiddenEdgeKinds(new Set(state.hiddenEdgeKinds as OntologyEdgeKind[]));
      setShowEdgeLabels(state.showEdgeLabels);
      setStaleView(missing.length > 0 ? { view, missing } : null);
      setSelectedId(null);
      setLoadError("");
      setIsLoading(false);
    },
    [],
  );

  /**
   * Olvida el aviso si la vista que quedo abierta ya no es la del aviso.
   *
   * Abrir otra no es la unica forma de cambiar de vista: guardar una nueva pasa
   * a ella, y borrar la abierta no deja ninguna. En cualquiera de esos casos el
   * aviso hablaria de una vista que ya no se esta viendo. Lo que se guarda
   * nunca puede tener nodos que falten --sale del lienzo tal como esta-- asi
   * que al cambiar de vista sin abrirla, el aviso siempre sobra.
   */
  const dropStaleViewUnlessStillOpen = useCallback((viewId: number | null) => {
    setStaleView((current) =>
      current !== null && current.view.id === viewId ? current : null,
    );
  }, []);

  /**
   * Deja la vista guardada al dia con lo que quedo en la ontologia.
   *
   * Se manda el lienzo tal como se dibujo, que es la vista sin los nodos que ya
   * no existen. Va por PATCH y no volviendo a guardarla entera para no tocarle
   * el nombre ni con quien se comparte: lo unico que cambio es que unos nodos
   * dejaron de existir.
   */
  const refreshStaleView = async () => {
    if (staleView === null || graph === null) return;

    setUpdatingView(true);
    try {
      await updateGraphView(staleView.view.id, {
        nodes: graph.nodes.map((node) => node.id),
      });
      setStaleView(null);
    } catch (error) {
      setLoadError(
        language === "en" ? englishError(error, "The view could not be updated. Contact an administrator.") : errorMessage(error, "No se pudo actualizar la vista, contacte a un administrador"),
      );
    } finally {
      setUpdatingView(false);
    }
  };

  /**
   * Trae al lienzo una clase elegida en el buscador o en el navegador.
   *
   * Si ya esta dibujada alcanza con centrarla. Si no, su vecindario se SUMA a
   * lo que hay: reemplazar el grafo hacia perder de vista todo lo que se venia
   * explorando, que no es lo que uno espera de una busqueda.
   *
   * Lo que entra queda colgado del dibujo, no de la clase buscada: ella no
   * expandio nada, solo es a donde se salto.
   */
  const focusOrLoad = async (iri: string) => {
    if (graph?.nodes.some((node) => node.id === iri)) {
      focusNode(iri);
      return;
    }

    setIsLoading(true);
    setExpandError("");
    try {
      const data = await fetchOntologyGraph(project.id, iri);

      if (!graph) {
        setView({ graph: data, replace: true, focus: iri });
        setSelectedId(iri);
        return;
      }

      const merged = mergeGraphs(graph, data);
      // La clase buscada cuelga de donde se engancha en el dibujo, no al reves:
      // buscar "sorvete" con Food ya dibujado tiene que dejar el retraer en
      // Food, que es de donde se lo ve colgar.
      const known = new Set(graph.nodes.map((node) => node.id));
      const parents = attributeNewNodes(merged, known, [iri]);

      setAddedBy((current) => new Map([...current, ...parents]));
      setView({ graph: merged, replace: false, focus: iri });
      setSelectedId(iri);
    } catch (error) {
      setLoadError(language === "en" ? englishError(error, "The ontology graph could not be loaded") : errorMessage(error, "No se pudo cargar el grafo de la ontología"));
    } finally {
      setIsLoading(false);
    }
  };

  /** Descarta lo explorado y vuelve a las clases principales. */
  const resetGraph = () => {
    setSelectedId(null);
    setExpandError("");
    setAddedBy(new Map());
    setFetchedNeighbors(new Map());
    setIsLoading(true);
    loadRoots();
  };

  /**
   * Completa las relaciones entre lo que ya esta dibujado.
   *
   * Cada respuesta trae el vecindario de un solo nodo, asi que el lienzo termina
   * siendo una union de subgrafos y las aristas ENTRE ellos no vienen en
   * ninguna: un nodo aparecia suelto aunque en la ontologia colgara de algo que
   * ya estaba en pantalla. Se pide una vez por cada cambio del conjunto de
   * nodos, no en cada render: la firma corta la repeticion, y como solo agrega
   * aristas, la vuelta siguiente ya coincide.
   */
  useEffect(() => {
    const ids = (graph?.nodes ?? []).map((node) => node.id);

    if (ids.length === 0) {
      return;
    }

    // Sacar nodos no puede descubrir aristas: las que quedan ya se pidieron
    // cuando esos nodos entraron. Antes cada retraer disparaba un pedido con el
    // lienzo entero que devolvia lo que ya estaba dibujado.
    const hasNewcomers = ids.some((id) => !closedRef.current.has(id));
    closedRef.current = new Set(ids);

    if (!hasNewcomers) {
      return;
    }

    let cancelled = false;
    fetchGraphClosure(project.id, ids)
      .then((edges) => {
        if (cancelled || edges.length === 0) {
          return;
        }
        // Se conserva el resto de `view`: si habia un nodo por centrar, este
        // agregado no deberia comerse el encuadre de la busqueda.
        setView((current) => {
          if (!current) {
            return current;
          }
          const merged = mergeEdges(current.graph, edges);
          // Si no habia ninguna arista nueva no se toca el estado. Un `view`
          // nuevo vuelve a pasar por el motor, y eso en medio de una expansion
          // le corta la animacion a los vecinos que todavia estan viajando.
          return merged === current.graph
            ? current
            : { ...current, graph: merged, replace: false };
        });
      })
      .catch(() => {
        // Que falte una arista no rompe la pantalla: se olvida lo cerrado para
        // que el proximo cambio del lienzo lo vuelva a intentar.
        closedRef.current = new Set();
      });

    return () => {
      cancelled = true;
    };
  }, [graph, project.id]);

  // Estos efectos son el puente hacia el motor: cada cambio de estado de React
  // se empuja al SVG que ya esta dibujado, sin volver a crearlo.
  useEffect(() => {
    if (view) {
      engineRef.current?.setData(view.graph, {
        replace: view.replace,
        focus: view.focus,
      });
    }
  }, [view]);

  useEffect(() => {
    engineRef.current?.setHiddenKinds(hiddenNodeKinds, hiddenEdgeKinds);
  }, [hiddenNodeKinds, hiddenEdgeKinds]);

  useEffect(() => {
    engineRef.current?.setSelected(selectedId);
  }, [selectedId]);

  useEffect(() => {
    engineRef.current?.setShowEdgeLabels(showEdgeLabels);
  }, [showEdgeLabels]);

  // Escape cierra el detalle, como en el resto de la app.
  useEffect(() => {
    if (!selectedId) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedId(null);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);

  /**
   * El grafo tal como quedo despues de los filtros. El motor aplica los mismos
   * filtros para dibujar; se repiten acá para que el buscador y el panel de
   * detalle hablen de lo que realmente esta en pantalla (si se ocultan los
   * literales, no tiene sentido listar relaciones hacia literales).
   */
  const visibleGraph = useMemo(() => {
    if (!graph) {
      return null;
    }

    const nodes = graph.nodes.filter((node) => !hiddenNodeKinds.has(node.kind));
    const visibleIds = new Set(nodes.map((node) => node.id));
    const edges = graph.edges.filter(
      (edge) =>
        !hiddenEdgeKinds.has(edge.kind) &&
        visibleIds.has(edge.source) &&
        visibleIds.has(edge.target),
    );

    return { ...graph, nodes, edges };
  }, [graph, hiddenNodeKinds, hiddenEdgeKinds]);

  // Si el nodo seleccionado se oculta por un filtro, el panel se cierra solo.
  const selectedNode = useMemo(
    () => visibleGraph?.nodes.find((node) => node.id === selectedId) ?? null,
    [visibleGraph, selectedId],
  );

  /** Cuantos nodos y aristas hay de cada tipo, para la leyenda. */
  const counts = useMemo(() => {
    const nodeCounts = new Map<OntologyNodeKind, number>();
    const edgeCounts = new Map<OntologyEdgeKind, number>();

    for (const node of graph?.nodes ?? []) {
      nodeCounts.set(node.kind, (nodeCounts.get(node.kind) ?? 0) + 1);
    }

    for (const edge of graph?.edges ?? []) {
      edgeCounts.set(edge.kind, (edgeCounts.get(edge.kind) ?? 0) + 1);
    }

    return { nodeCounts, edgeCounts };
  }, [graph]);

  const searchResults = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term || !visibleGraph) {
      return [];
    }

    return visibleGraph.nodes
      .filter(
        (node) =>
          node.label.toLowerCase().includes(term) ||
          (node.iri ?? "").toLowerCase().includes(term),
      )
      .slice(0, MAX_SEARCH_RESULTS);
  }, [visibleGraph, searchTerm]);

  // Lo que el buscador no encuentra en el lienzo se pregunta al backend. Se
  // espera a que el usuario deje de escribir: cada consulta recorre el indice
  // de entidades de la ontologia.
  useEffect(() => {
    const text = searchTerm.trim();
    let cancelled = false;

    const timer = window.setTimeout(() => {
      if (text.length < 2) {
        setRemoteMatches([]);
        return;
      }
      searchGraphEntities(project.id, text).then((results) => {
        if (!cancelled) setRemoteMatches(results);
      });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchTerm, project.id, namesVersion]);

  /**
   * Guarda la preferencia nueva y renombra lo que ya esta dibujado.
   *
   * Se piden los mismos nodos con los nombres de ahora y se cambian solo los
   * textos: los ids de nodos y aristas no dependen del modo, asi que nada se
   * mueve de lugar ni se dibuja dos veces.
   *
   * @param next la configuracion elegida.
   * @returns si quedo guardada.
   */
  const changeRendering = async (next: Rendering) => {
    const saved = await setRendering(next);
    if (!saved) {
      return false;
    }
    setRenderingVersion((version) => version + 1);

    const ids = (graph?.nodes ?? []).filter((node) => node.iri).map((node) => node.id);
    if (ids.length === 0) {
      return true;
    }
    try {
      const fresh = await fetchRelabeledGraph(project.id, ids);
      setView((current) =>
        current
          ? { graph: relabelGraph(current.graph, fresh), replace: false, focus: null }
          : current,
      );
    } catch (error) {
      setExpandError(language === "en" ? englishError(error, "The nodes could not be relabeled") : errorMessage(error, "No se pudieron renombrar los nodos"));
    }
    return true;
  };

  /** Selecciona un nodo y lo trae al centro de la vista. */
  const focusNode = (nodeId: string) => {
    setSelectedId(nodeId);
    setIsPanelOpen(true);
    engineRef.current?.focusNode(nodeId);
  };

  const handleExpand = async () => {
    if (!selectedNode || !graph) {
      return;
    }

    setIsExpanding(true);
    setExpandError("");

    try {
      const alreadyFetched = fetchedNeighbors.get(selectedNode.id) ?? 0;
      const neighbors = await fetchNodeNeighbors(project.id, selectedNode.id, alreadyFetched);
      const merged = mergeGraphs(graph, neighbors);
      const known = new Set(graph.nodes.map((node) => node.id));
      const parents = attributeNewNodes(merged, known, [selectedNode.id]);

      setAddedBy((current) => new Map([...current, ...parents]));
      setFetchedNeighbors((current) =>
        new Map(current).set(selectedNode.id, neighbors.next_offset ?? alreadyFetched),
      );

      setView({ graph: merged, replace: false });
    } catch (error) {
      setExpandError(language === "en" ? englishError(error, "The node's neighbors could not be loaded") : errorMessage(error, "No se pudieron traer los vecinos del nodo"));
    } finally {
      setIsExpanding(false);
    }
  };

  /**
   * Nodos que se irian al retraer `nodeId`: los que trajo su expansion, y lo
   * que a su vez trajeron esos, en cadena.
   *
   * No importa si ademas quedaron conectados a otros nodos ya dibujados: eso es
   * lo normal en una ontologia, y excluirlos por ese motivo dejaba el boton de
   * retraer sin efecto justo en los casos interesantes. Sus aristas se van con
   * ellos, asi que no queda nada suelto.
   */
  const collapsibleFrom = useCallback(
    (nodeId: string): Set<string> => {
      const candidates = new Set<string>();

      const walk = (origin: string) => {
        for (const [child, parent] of addedBy) {
          if (parent === origin && !candidates.has(child)) {
            candidates.add(child);
            walk(child);
          }
        }
      };
      walk(nodeId);

      return candidates;
    },
    [addedBy],
  );

  const collapsibleCount = selectedNode ? collapsibleFrom(selectedNode.id).size : 0;

  /** Coincidencias del backend que todavia no estan dibujadas. */
  const offCanvasMatches = useMemo(() => {
    if (!searchTerm.trim()) {
      return [];
    }
    const drawn = new Set((graph?.nodes ?? []).map((node) => node.id));
    return remoteMatches
      .filter((entity) => !drawn.has(entity.id))
      .slice(0, MAX_SEARCH_RESULTS);
  }, [remoteMatches, graph, searchTerm]);

  /** Cuantos vecinos quedan por traer en todo el lienzo. */
  const totalPending = useMemo(
    () => [...pending.values()].reduce((sum, count) => sum + count, 0),
    [pending],
  );

  /**
   * Cuantos traeria "expandir todo" de una pasada.
   *
   * No es el pendiente total: el backend corta el abanico de cada nodo, asi que
   * de uno con doscientos vecinos vienen los primeros y nada mas. Prometer el
   * total hacia que el boton siguiera ofreciendo lo mismo despues de usarlo.
   */
  const expandAllWouldBring = useMemo(
    () =>
      [...pending.values()].reduce(
        (sum, count) => sum + Math.min(count, NEIGHBOR_PAGE_SIZE),
        0,
      ),
    [pending],
  );

  /**
   * Expande de una vez todos los nodos que tengan vecinos sin traer.
   *
   * Avisa antes con la cantidad: en una ontologia grande esto puede traer miles
   * de nodos, y el layout de fuerzas redibuja todas las aristas en cada paso.
   * Se aplica como un reemplazo y no como una suma: con tantos nodos nuevos, la
   * animacion de entrada seria un caos y conviene reacomodar y encuadrar.
   */
  const handleExpandAll = async () => {
    if (!graph || totalPending === 0) {
      return;
    }

    setConfirmingExpandAll(false);

    const expandable = graph.nodes.filter((node) => (pending.get(node.id) ?? 0) > 0);

    setIsExpanding(true);
    setExpandError("");

    try {
      let merged = graph;
      const fetched = new Map(fetchedNeighbors);
      const provenance = new Map(addedBy);

      for (const node of expandable) {
        if (!mountedRef.current) {
          return;
        }
        const from = fetched.get(node.id) ?? 0;
        const neighbors = await fetchNodeNeighbors(project.id, node.id, from);

        // Se anota de quien cuelga cada uno: sin esto no hay forma de retraer
        // despues, ni desde el nodo ni en conjunto.
        const known = new Set(merged.nodes.map((item) => item.id));
        merged = mergeGraphs(merged, neighbors);
        for (const [child, parent] of attributeNewNodes(merged, known, [node.id])) {
          provenance.set(child, parent);
        }

        fetched.set(node.id, neighbors.next_offset ?? from);
      }

      setFetchedNeighbors(fetched);
      setAddedBy(provenance);
      setView({ graph: merged, replace: true });
    } catch (error) {
      setExpandError(language === "en" ? englishError(error, "The neighbors could not be loaded") : errorMessage(error, "No se pudieron traer los vecinos"));
    } finally {
      setIsExpanding(false);
    }
  };

  /** Desde cuantos nodos se traeria, para contarlo en la confirmacion. */
  const expandableCount = useMemo(
    () => [...pending.values()].filter((count) => count > 0).length,
    [pending],
  );

  /** Cuantos nodos se irian si se retrae todo lo expandido. */
  const totalCollapsible = addedBy.size;

  /**
   * Vecinos del nodo seleccionado que ya tienen su arista dibujada.
   *
   * El menu los descuenta con esto y no con "que nodos estan en el lienzo":
   * un nodo puede estar dibujado y no estar unido a este —llego por otra
   * relacion, o por una que la leyenda tiene apagada—, y entonces todavia hay
   * algo que traer. Mirando nodos, el menu decia "no quedan vecinos" mientras
   * el contador seguia marcando tres, que es lo que se ve.
   */
  const connectedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!graph || !selectedId) {
      return ids;
    }
    for (const edge of graph.edges) {
      if (edge.source === selectedId) {
        ids.add(edge.target);
      } else if (edge.target === selectedId) {
        ids.add(edge.source);
      }
    }
    return ids;
  }, [graph, selectedId]);

  /**
   * Deshace todas las expansiones de una vez.
   *
   * Sin animacion a proposito: devolver cientos de nodos a su origen seria
   * pesado y no aporta, porque no hay un solo punto de destino que mirar.
   */
  const handleCollapseAll = () => {
    setConfirmingCollapseAll(false);

    if (!graph || totalCollapsible === 0) {
      return;
    }

    const toRemove = new Set(addedBy.keys());

    setView({
      graph: {
        ...graph,
        nodes: graph.nodes.filter((node) => !toRemove.has(node.id)),
        edges: graph.edges.filter(
          (edge) => !toRemove.has(edge.source) && !toRemove.has(edge.target),
        ),
      },
      replace: false,
    });

    setAddedBy(new Map());
    setFetchedNeighbors(new Map());
    setSelectedId(null);
  };

  /**
   * Trae un vecino elegido del menu, sin el resto del vecindario.
   *
   * No hace falta pedir nada: el menu ya trajo el nodo y sus aristas armados.
   */
  const handleBringNeighbor = (neighbor: PendingNeighbor) => {
    if (!graph || !selectedNode) {
      return;
    }

    // El vecino puede estar dibujado y sin la arista que lo une a este nodo:
    // traerlo entonces solo agrega la relacion. En ese caso no se lo re-atribuye
    // porque ya cuelga de otro, y moverlo dejaria a ese otro sin que retraer.
    const alreadyDrawn = graph.nodes.some((node) => node.id === neighbor.node.id);
    if (!alreadyDrawn) {
      setAddedBy((current) => new Map(current).set(neighbor.node.id, selectedNode.id));
    }

    setView({
      graph: mergeGraphs(graph, { ...graph, nodes: [neighbor.node], edges: neighbor.edges }),
      replace: false,
    });
  };

  /**
   * Saca del lienzo el conjunto pedido, animandolo hacia `hacia`.
   *
   * Primero la animacion y despues el borrado: si se sacan de los datos antes,
   * desaparecen de golpe y no hay nada que animar.
   */
  const removeFromCanvas = async (toRemove: Set<string>, towards: string) => {
    if (!graph || toRemove.size === 0) {
      return;
    }

    setIsExpanding(true);
    try {
      // El destino no se anima aunque tambien se vaya: no tiene sentido moverlo
      // hacia si mismo.
      await engineRef.current?.collapseInto(
        [...toRemove].filter((id) => id !== towards),
        towards,
      );
    } finally {
      setIsExpanding(false);
    }

    const withoutTheLeaving = <T,>(current: Map<string, T>) => {
      const next = new Map(current);
      for (const id of toRemove) {
        next.delete(id);
      }
      return next;
    };

    // El destino conserva de quien cuelga: si se lo olvidara, su propio padre
    // se quedaria sin nada que retraer.
    setAddedBy(withoutTheLeaving);
    // Su tramo, en cambio, arranca de cero: lo que habia traido ya no esta.
    setFetchedNeighbors((current) => {
      const next = withoutTheLeaving(current);
      next.delete(towards);
      return next;
    });

    // Sobre el estado vigente y no sobre el `graph` capturado: entre que
    // arranco la animacion y termino pudo entrar el cierre con aristas nuevas,
    // y escribir la version vieja se las llevaba puestas.
    setView((current) =>
      current
        ? {
            graph: {
              ...current.graph,
              nodes: current.graph.nodes.filter((node) => !toRemove.has(node.id)),
              edges: current.graph.edges.filter(
                (edge) => !toRemove.has(edge.source) && !toRemove.has(edge.target),
              ),
            },
            replace: false,
          }
        : current,
    );
  };

  /** Saca del lienzo lo que trajo la expansion del nodo seleccionado. */
  const handleCollapse = async () => {
    if (!selectedNode) {
      return;
    }
    await removeFromCanvas(collapsibleFrom(selectedNode.id), selectedNode.id);
  };

  /**
   * Saca del lienzo el nodo seleccionado y lo que colgaba de el.
   *
   * Retraer pliega lo que un nodo trajo pero nunca se lleva al nodo, asi que lo
   * que entro por el buscador no colgaba de nadie y no habia forma de sacarlo:
   * quedaba hasta restablecer. Es del dibujo, no de la ontologia.
   */
  const handleRemoveNode = async () => {
    if (!selectedNode) {
      return;
    }
    const toRemove = new Set(collapsibleFrom(selectedNode.id));
    toRemove.add(selectedNode.id);

    await removeFromCanvas(toRemove, selectedNode.id);
    setSelectedId(null);
  };

  const isReady = !isLoading && !loadError;

  // A partir de aca el lienzo empieza a costar: la simulacion redibuja la
  // geometria de todas las aristas en cada paso.
  const isCrowded = (graph?.nodes.length ?? 0) > GRAPH_CROWDED_NODES;
  const isEmpty = isReady && (graph?.nodes.length ?? 0) === 0;
  // Hay datos, pero los filtros dejaron el lienzo vacio.
  const isAllFiltered = isReady && !isEmpty && (visibleGraph?.nodes.length ?? 0) === 0;

  return (
    <section className="og-screen" aria-label={`${t("Grafo de la ontología de", "Ontology graph for")} ${project.name}`}>
      <div className="workspace-bar">
        <div className="og-heading">
          <nav className="breadcrumb" aria-label={t("Ruta de navegación", "Breadcrumb")}>
            <button type="button" onClick={onBackToList}>
              {t("Proyectos", "Projects")}
            </button>
            <ChevronRight aria-hidden="true" />
            <button type="button" onClick={onBackToProject}>
              {project.name}
            </button>
            <ChevronRight aria-hidden="true" />
            <span aria-current="page">{t("Vista de grafo", "Graph view")}</span>
          </nav>

          {/* De qué ontología es lo dibujado y acceso visible al selector. */}
          {ontologyFile && (
            <>
              <span
                className="og-ontology-file"
                title={t("Ontología del grafo", "Graph ontology") + (graph?.ontology_iri ? `: ${graph.ontology_iri}` : "")}
              >
                <FileText aria-hidden="true" />
                <span className="og-ontology-file-name">{ontologyFile}</span>
              </span>
              <button className="button-ghost og-change-ontology" type="button" onClick={onOpenEditor}>
                {t("Cambiar ontología", "Change ontology")}
              </button>
            </>
          )}
        </div>

        <div className="og-toolbar">
          <div className="og-search">
            <div className="page-search">
              <Search aria-hidden="true" />
              <input
                aria-label={t("Buscar nodo en el grafo", "Search for a node in the graph")}
                placeholder={t("Buscar clase o individuo", "Search for a class or individual")}
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
              />
            </div>

            {(searchResults.length > 0 || offCanvasMatches.length > 0) && (
              <ul className="og-search-results" aria-label={t("Resultados de la búsqueda", "Search results")}>
                {searchResults.map((node) => (
                  <li key={node.id}>
                    <button
                      type="button"
                      onClick={() => {
                        focusNode(node.id);
                        setSearchTerm("");
                      }}
                      title={node.iri ?? node.label}
                    >
                      <span
                        className="og-kind-dot"
                        style={{
                          background: NODE_KIND_STYLES[node.kind].fill,
                          borderColor: NODE_KIND_STYLES[node.kind].stroke,
                        }}
                        aria-hidden="true"
                      />
                      {node.label}
                    </button>
                  </li>
                ))}

                {/*
                  Las que no estan en el lienzo van aparte y avisan que el grafo
                  se va a rearmar: no es lo mismo saltar a un nodo que ya se ve
                  que cambiar de zona.
                */}
                {offCanvasMatches.length > 0 && (
                  <li className="og-search-group">{t("En la ontología", "In the ontology")}</li>
                )}
                {offCanvasMatches.map((entity) => (
                  <li key={entity.id}>
                    <button
                      type="button"
                      onClick={() => {
                        focusOrLoad(entity.iri);
                        setSearchTerm("");
                      }}
                      title={entity.iri}
                    >
                      <span
                        className="og-kind-dot"
                        style={{
                          background: NODE_KIND_STYLES[entity.kind].fill,
                          borderColor: NODE_KIND_STYLES[entity.kind].stroke,
                        }}
                        aria-hidden="true"
                      />
                      {entity.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="og-tool-group">
            <button
              className="og-icon-button"
              type="button"
              onClick={() => engineRef.current?.zoomBy(1 / 1.3)}
              aria-label={t("Alejar", "Zoom out")}
              title={t("Alejar", "Zoom out")}
            >
              <ZoomOut aria-hidden="true" />
            </button>
            <span className="og-zoom-value">{zoomPercent}%</span>
            <button
              className="og-icon-button"
              type="button"
              onClick={() => engineRef.current?.zoomBy(1.3)}
              aria-label={t("Acercar", "Zoom in")}
              title={t("Acercar", "Zoom in")}
            >
              <ZoomIn aria-hidden="true" />
            </button>
          </div>

          {ontologyFile !== "" && (
            <GraphViewsControl
              projectId={project.id}
              ontologyFile={ontologyFile}
              currentNodes={(graph?.nodes ?? []).map((node) => node.id)}
              hiddenNodeKinds={[...hiddenNodeKinds]}
              hiddenEdgeKinds={[...hiddenEdgeKinds]}
              showEdgeLabels={showEdgeLabels}
              onApply={applyGraphView}
              onActiveViewChange={dropStaleViewUnlessStillOpen}
              onDefaultResolved={(opened) => {
                if (!opened) startWithRoots();
              }}
            />
          )}

          <div className="og-tool-group">
            <button
              className="og-icon-button"
              type="button"
              onClick={() => engineRef.current?.fitToView()}
              aria-label={t("Encuadrar todo", "Fit to view")}
              title={t("Encuadrar todo", "Fit to view")}
            >
              <Maximize aria-hidden="true" />
            </button>
            <button
              className="og-icon-button"
              type="button"
              onClick={() => engineRef.current?.restartLayout()}
              aria-label={t("Reacomodar el grafo", "Rearrange graph")}
              title={t("Reacomodar (libera los nodos fijados)", "Rearrange (releases pinned nodes)")}
            >
              <RefreshCw aria-hidden="true" />
            </button>
            <button
              className="og-icon-button"
              type="button"
              onClick={() => setConfirmingExpandAll(true)}
              disabled={isExpanding || totalPending === 0}
              aria-label={t("Expandir todos los nodos", "Expand all nodes")}
              title={
                totalPending === 0
                  ? t("No queda nada por expandir", "There is nothing left to expand")
                  : `${t("Expandir todo", "Expand all")} (${totalPending} ${t("nodos por traer", "nodes to load")})`
              }
            >
              <Network aria-hidden="true" />
            </button>
            <button
              className="og-icon-button"
              type="button"
              onClick={() => setConfirmingCollapseAll(true)}
              disabled={isExpanding || totalCollapsible === 0}
              aria-label={t("Retraer todo lo expandido", "Collapse all expanded nodes")}
              title={
                totalCollapsible === 0
                  ? t("No hay nada expandido", "Nothing is expanded")
                  : `${t("Retraer todo", "Collapse all")} (${totalCollapsible} ${t("nodos", "nodes")})`
              }
            >
              <Minimize2 aria-hidden="true" />
            </button>
            <button
              className={`og-icon-button ${showEdgeLabels ? "og-icon-button-active" : ""}`}
              type="button"
              onClick={() => setShowEdgeLabels((show) => !show)}
              aria-pressed={showEdgeLabels}
              aria-label={t("Mostrar nombres de las relaciones", "Show relation names")}
              title={t("Mostrar nombres de las relaciones", "Show relation names")}
            >
              <Tag aria-hidden="true" />
            </button>
          </div>

          {/*
            Con que texto se nombra cada nodo. Son las opciones de Protege: el
            menu View para cambiar rapido y "Personalizar…" para el orden de
            las propiedades y sus idiomas.
          */}
          <div className="og-tool-group">
            <Languages className="og-tool-icon" aria-hidden="true" />
            <RenderingSelect
              projectId={project.id}
              value={rendering}
              onChange={changeRendering}
              triggerClassName="og-label-mode"
              disabled={!renderingLoaded}
            />
          </div>
        </div>
      </div>

      {/*
        El de la preferencia va primero: es el unico lugar desde donde se la
        cambia, asi que si no se guardo y nadie lo dice, al volver al proyecto
        la vista seria otra sin explicacion.
      */}
      {(renderingError || loadError || expandError) && (
        <ErrorBanner>{renderingError || loadError || expandError}</ErrorBanner>
      )}

      {/*
        Una vista guardada sobrevive a que se borre una clase: las IRIs que la
        ontologia ya no conoce se ignoran al abrirla. Pero hay que decirlo, o el
        lienzo aparece mas chico de lo que se guardo y nadie sabe por que.
      */}
      {deletedFile !== null && (
        <p className="og-banner og-banner-stale" role="status">
          <FileText aria-hidden="true" />
          <span>
            {t(
              `Se eliminó ${deletedFile} del proyecto. Lo dibujado queda como estaba, pero ya no se puede explorar.`,
              `${deletedFile} was deleted from the project. The drawing stays as it was, but it can no longer be explored.`,
            )}
          </span>
          <button className="button-ghost" type="button" onClick={onReopen}>
            {t("Empezar de nuevo", "Start over")}
          </button>
        </p>
      )}

      {fileChangedTo !== null && (
        <p className="og-banner og-banner-stale" role="status">
          <FileText aria-hidden="true" />
          <span>
            {ontologyFile
              ? t(
                  `La ontología del proyecto ahora es ${fileChangedTo}. Este grafo es de ${ontologyFile}.`,
                  `The project ontology is now ${fileChangedTo}. This graph is from ${ontologyFile}.`,
                )
              : t(
                  `Se cargó una ontología en el proyecto: ${fileChangedTo}.`,
                  `An ontology was loaded in the project: ${fileChangedTo}.`,
                )}
          </span>
          <button className="button-ghost" type="button" onClick={onReopen}>
            {t("Abrir", "Open")} {fileChangedTo}
          </button>
        </p>
      )}

      {staleView !== null && (
        <p className="og-banner og-banner-stale">
          <CircleAlert aria-hidden="true" />
          <span>
            {staleView.missing.length === 1
              ? t("Un nodo de esta vista ya no está en la ontología y no se dibujó.", "One node in this view is no longer in the ontology and was not drawn.")
              : t(`${staleView.missing.length} nodos de esta vista ya no están en la ontología y no se dibujaron.`, `${staleView.missing.length} nodes in this view are no longer in the ontology and were not drawn.`)}
          </span>

          {/*
            Dos salidas, porque las dos son razonables: quien solo vino a mirar
            deja la vista como esta --capaz el nodo vuelve--, y quien ve que el
            cambio es definitivo la deja al dia de una vez.
          */}
          <button
            className="button-ghost"
            type="button"
            onClick={() => setStaleView(null)}
            disabled={updatingView}
          >
            {t("Ignorar", "Ignore")}
          </button>
          <button
            className="button-ghost"
            type="button"
            onClick={refreshStaleView}
            disabled={updatingView}
            title={t("Guarda la vista con los nodos que siguen existiendo", "Save the view with the nodes that still exist")}
          >
            {updatingView ? t("Actualizando…", "Updating…") : t("Actualizar la vista", "Update view")}
          </button>
        </p>
      )}

      <div className="og-canvas card" ref={canvasRef}>
        {/*
          El grafo es un lienzo de mouse: no se puede walk con el teclado.
          El buscador y el panel de detalle cubren ese camino (buscar un nodo y
          saltar de relacion en relacion sin tocar el lienzo).
        */}
        <svg
          className="og-svg"
          ref={svgRef}
          role="application"
          aria-label={t("Grafo de la ontología", "Ontology graph")}
        />

        {isLoading && <p className="og-overlay-message">{t("Cargando grafo...", "Loading graph...")}</p>}

        {liveNotice && (
          <p className="og-live-notice" role="status">
            {liveNotice.by
              ? t(`Actualizado con los cambios de ${liveNotice.by}`, `Updated with ${liveNotice.by}'s changes`)
              : t("Actualizado con los últimos cambios", "Updated with the latest changes")}
          </p>
        )}

        {isEmpty && (
          <p className="og-overlay-message">
            {graph?.has_ontology === false
              ? t("Este proyecto todavía no tiene una ontología cargada. Importá una desde Edición.", "This project does not have an ontology yet. Import one from Editing.")
              : t("La ontología de este proyecto todavía no tiene entidades para mostrar.", "This project's ontology does not have any entities to display yet.")}
          </p>
        )}

        {isCrowded && (
          <p className="og-crowded">
            {t("El lienzo tiene", "The canvas contains")} {graph?.nodes.length} {t("nodos y se puede poner lento.", "nodes and may become slow.")}
            <button type="button" onClick={resetGraph}>
              {t("Volver a las clases principales", "Return to main classes")}
            </button>
          </p>
        )}

        {isAllFiltered && (
          <p className="og-overlay-message">
            {t("Los filtros dejaron el grafo vacío. Volvé a activar algún tipo de nodo en \"Tipos y filtros\".", "The filters left the graph empty. Enable a node type again under \"Types and filters\".")}
          </p>
        )}

        <ClassNavigator
          projectId={project.id}
          selectedId={selectedId}
          renderingVersion={namesVersion}
          onPick={focusOrLoad}
        />

        <div className={`og-legend ${isPanelOpen ? "" : "og-legend-collapsed"}`}>
          <button
            className="og-legend-head"
            type="button"
            onClick={() => setIsPanelOpen((open) => !open)}
            aria-expanded={isPanelOpen}
          >
            <ListFilter aria-hidden="true" />
            <span>{t("Tipos y filtros", "Types and filters")}</span>
            {isPanelOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          </button>

          {isPanelOpen && (
            <div className="og-legend-body">
              <h4>{t("Nodos", "Nodes")}</h4>
              <div className="og-chips">
                {NODE_KIND_ORDER.filter((kind) => counts.nodeCounts.has(kind)).map((kind) => {
                  const isHidden = hiddenNodeKinds.has(kind);
                  return (
                    <button
                      key={kind}
                      className={`og-chip ${isHidden ? "og-chip-off" : ""}`}
                      type="button"
                      aria-pressed={!isHidden}
                      onClick={() => setHiddenNodeKinds((current) => toggleInSet(current, kind))}
                    >
                      <span
                        className="og-kind-dot"
                        style={{
                          background: NODE_KIND_STYLES[kind].fill,
                          borderColor: NODE_KIND_STYLES[kind].stroke,
                        }}
                        aria-hidden="true"
                      />
                      {language === "en" ? ({ class: "Classes", individual: "Individuals", literal: "Literals", datatype: "Datatypes" } as const)[kind] : NODE_KIND_STYLES[kind].label}
                      <span className="og-chip-count">{counts.nodeCounts.get(kind)}</span>
                    </button>
                  );
                })}
              </div>

              <h4>{t("Relaciones", "Relations")}</h4>
              <div className="og-chips">
                {EDGE_KIND_ORDER.filter((kind) => counts.edgeCounts.has(kind)).map((kind) => {
                  const isHidden = hiddenEdgeKinds.has(kind);
                  const style = EDGE_KIND_STYLES[kind];
                  return (
                    <button
                      key={kind}
                      className={`og-chip ${isHidden ? "og-chip-off" : ""}`}
                      type="button"
                      aria-pressed={!isHidden}
                      onClick={() => setHiddenEdgeKinds((current) => toggleInSet(current, kind))}
                    >
                      <svg className="og-kind-line" viewBox="0 0 22 6" aria-hidden="true">
                        <line
                          x1="0"
                          y1="3"
                          x2="22"
                          y2="3"
                          stroke={style.color}
                          strokeWidth="2"
                          strokeDasharray={style.dash || undefined}
                        />
                      </svg>
                      {style.label}
                      <span className="og-chip-count">{counts.edgeCounts.get(kind)}</span>
                    </button>
                  );
                })}
              </div>

              <p className="og-legend-hint">
                {t("Click en un nodo para ver su detalle. Al arrastrarlo queda fijo donde lo sueltes (borde punteado); el doble click lo fija o lo libera. Rueda para zoom, arrastre del fondo para desplazarte.", "Click a node to view its details. Dragging pins it where you release it (dotted border); double-click to pin or release it. Use the wheel to zoom and drag the background to pan.")}
              </p>
              <p className="og-legend-hint">
                {t("La marca", "The")} <strong>≡</strong> {t("señala una clase definida: su herencia sale de su", "mark identifies a defined class: its inheritance comes from its")} <code>EquivalentTo</code> {t("y no de un", "rather than an explicit")} <code>SubClassOf</code> {t("escrito.", "axiom.")}
              </p>
            </div>
          )}
        </div>

        {selectedNode && visibleGraph && (
          <NodeDetailsPanel
            // Cambiar de nodo remonta el panel, que es lo que descarta el menu
            // de vecinos ya listado: era del anterior. Cambiar "Mostrar como"
            // tambien, porque ese menu y los axiomas vinieron con los nombres
            // de antes, y lo mismo si la ontologia cambio.
            key={`${selectedNode.id}|${namesVersion}`}
            node={selectedNode}
            graph={visibleGraph}
            onSelectNode={focusNode}
            onClose={() => setSelectedId(null)}
            onExpand={handleExpand}
            isExpanding={isExpanding}
            onCollapse={handleCollapse}
            onRemove={handleRemoveNode}
            collapsibleCount={collapsibleCount}
            pendingCount={pending.get(selectedNode.id) ?? 0}
            projectId={project.id}
            connectedIds={connectedIds}
            onBringNeighbor={handleBringNeighbor}
          />
        )}
      </div>

      {confirmingCollapseAll && (
        <ConfirmDialog
          title={t("Retraer todo", "Collapse all")}
          confirmLabel={t("Retraer todo", "Collapse all")}
          onConfirm={handleCollapseAll}
          onCancel={() => setConfirmingCollapseAll(false)}
        >
          <p>
            {t("Se sacan del lienzo los", "This removes the")} <strong>{totalCollapsible}</strong> {t("nodos que trajeron las expansiones. No se modifica la ontología.", "nodes added through expansion from the canvas. The ontology is not changed.")}
          </p>
        </ConfirmDialog>
      )}

      {confirmingExpandAll && (
        <ConfirmDialog
          title={t("Expandir todo el grafo", "Expand the entire graph")}
          confirmLabel={t("Expandir todo", "Expand all")}
          onConfirm={handleExpandAll}
          onCancel={() => setConfirmingExpandAll(false)}
        >
          {/*
            El diálogo define "vecino" en la first línea a propósito: es la
            unidad de los contadores de esta pantalla y en ningún lado se dice
            qué significa.
          */}
          <p>
            {t("En el lienzo hay", "The canvas has")} <strong>{expandableCount}</strong>{" "}
            {expandableCount === 1 ? t("nodo", "node") : t("nodos", "nodes")} {t("con vecinos sin dibujar: clases o individuos conectados a ellos que todavía no están en pantalla.", "with undrawn neighbors: connected classes or individuals that are not on screen yet.")}
          </p>

          {/*
            "hasta" y no una cifra exacta: el numero es una cota. El tope del
            backend cuenta relaciones y esta cuenta cuenta neighbors, dos nodos
            que expanden pueden compartir un neighbor, y un neighbor pendiente
            puede estar ya dibujado por otro camino —ahi entra la arista y no
            un nodo—. En los tres casos llegan menos de los que dice.
          */}
          <p>
            {t("Se realiza una expansión de los nodos actuales, que corresponde a traer hasta", "The current nodes will be expanded, loading up to")} <strong>{expandAllWouldBring}</strong>{" "}
            {expandAllWouldBring === 1 ? t("nodo nuevo", "new node") : t("nodos nuevos", "new nodes")}.
          </p>

          <p>
            {t("En ontologías grandes esto puede reducir bastante el rendimiento del dibujo.", "In large ontologies, this can significantly reduce graph performance.")}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
