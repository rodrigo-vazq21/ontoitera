// Motor de dibujo del grafo. Es imperativo a proposito: React se queda con el
// contenedor y el estado de la UI (toolbar, filtros, panel de detalle) y D3 se
// queda con el SVG. Si React re-renderizara cada nodo en cada tick de la
// simulacion, el grafo se arrastraria con pocas decenas de nodos.
//
// El acoplamiento con React es solo el objeto que devuelve `createForceGraph`:
// metodos para empujar datos/filtros/seleccion hacia adentro y callbacks para
// avisar hacia afuera.
import { forceCollide, forceLink, forceManyBody, forceSimulation } from "d3-force";
import type { Simulation, SimulationNodeDatum } from "d3-force";
import { drag } from "d3-drag";
import { select } from "d3-selection";
import type { Selection } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import type { ZoomBehavior, ZoomTransform } from "d3-zoom";
import type {
  OntologyEdge,
  OntologyEdgeKind,
  OntologyGraph,
  OntologyNode,
  OntologyNodeKind,
} from "../api/ontologyGraphApi";
import { pendingByNode } from "../api/ontologyGraphApi";
import { EDGE_KIND_ORDER, EDGE_KIND_STYLES, NODE_KIND_STYLES, nodeRadius } from "./graphStyles";

/** Nodo con lo que agrega la simulacion (x, y, vx, vy, fx, fy) y lo calculado. */
/** Un nodo mientras la simulación lo está acomodando.
 *
 * Es el nodo del backend más lo que d3 le agrega para moverlo: posición,
 * velocidad, y si quedó fijado por el usuario al arrastrarlo.
 */
type SimNode = OntologyNode &
  SimulationNodeDatum & {
    degree: number;
    radius: number;
    /** Etiqueta ya cortada en renglones que entran en el circulo. */
    lines: string[];
    /** Fijado a mano: se queda donde lo soltaron hasta que se lo libere. */
    pinned: boolean;
    /**
     * Progreso de la animacion de entrada, de 0 a 1.
     *
     * Un nodo que acaba de llegar sale del nodo que lo trajo y crece hasta su
     * lugar. Sin esto aparecia hecho y a destino, que es lo que se leia como un
     * salto. `undefined` es un nodo ya establecido.
     */
    entrance?: number;
    /**
     * Estado del gesto de arrastre en curso, para distinguir un arrastre real de
     * un click (d3-drag dispara start/end en los dos casos). Vive en el nodo y
     * no en el closure porque d3-drag admite varios gestos simultaneos.
     */
    gesture?: {
      /** Posicion en la que arranco el gesto. */
      x: number;
      y: number;
      /** Ya se movio mas que el umbral: es un arrastre, no un click. */
      moved: boolean;
    };
  };

/** Arista con los extremos ya resueltos a objetos (no ids). */
/** Una arista mientras la simulación la está acomodando.
 *
 * `Omit<..., "source" | "target">` saca esos dos campos y los vuelve a
 * declarar: en la arista del backend son ids —texto—, y d3 los reemplaza por
 * los objetos de los nodos al arrancar la simulación.
 */
type SimEdge = Omit<OntologyEdge, "source" | "target"> & {
  source: SimNode;
  target: SimNode;
  /**
   * Indice de curvatura. 0 es recta; entre el mismo par de nodos cada arista
   * extra se abre un poco mas para que no queden una encima de la otra.
   */
  curve: number;
};

/** Lo que el grafo le avisa a la pantalla que lo contiene.
 *
 * El grafo no sabe nada de React: cuando pasa algo —se seleccionó un nodo, se
 * pidió expandir— llama a una de estas funciones, y del otro lado React decide
 * qué hacer.
 */
export type ForceGraphCallbacks = {
  /** Click en un nodo, o en el fondo (null) para limpiar la seleccion. */
  onSelect: (nodeId: string | null) => void;
  /** Cambio de zoom, para mostrar el porcentaje en la toolbar. */
  onZoomChange?: (scale: number) => void;
};

/**
 * Como tratar unos datos nuevos.
 *
 * Distinguir la carga inicial de una expansion es lo que evita que el lienzo
 * se sacuda: agregar vecinos no tiene por que recolocar todo lo que el usuario
 * ya venia mirando.
 */
/** Cómo aplicar datos nuevos sobre un grafo que ya está dibujado. */
export type SetDataOptions = {
  /** true cuando el grafo se reemplaza; false cuando se le suma. */
  replace?: boolean;
  /** Nodo a centrar cuando la simulacion se acomode. */
  focus?: string | null;
};

/** Lo que la pantalla puede pedirle al grafo una vez creado.
 *
 * Es el otro lado de `ForceGraphCallbacks`: por ahí entran las órdenes, y por
 * allá salen los avisos.
 */
export type ForceGraphHandle = {
  setData: (graph: OntologyGraph, options?: SetDataOptions) => void;
  setHiddenKinds: (
    nodeKinds: Set<OntologyNodeKind>,
    edgeKinds: Set<OntologyEdgeKind>,
  ) => void;
  setSelected: (nodeId: string | null) => void;
  setShowEdgeLabels: (show: boolean) => void;
  /** Centra la vista en un nodo (busqueda, o click en el panel de detalle). */
  focusNode: (nodeId: string) => void;
  /**
   * Devuelve los nodos a `targetId`, encogiendolos, y avisa al terminar.
   *
   * No los borra: quien llama espera la promesa y recien ahi los saca de los
   * datos. Asi la animacion se ve completa antes de que desaparezcan.
   */
  collapseInto: (nodeIds: string[], targetId: string) => Promise<void>;
  zoomBy: (factor: number) => void;
  /** Encuadra todo el grafo en el area visible. */
  fitToView: () => void;
  /** Libera los nodos fijados y vuelve a calentar la simulacion. */
  restartLayout: () => void;
  resize: (width: number, height: number) => void;
  destroy: () => void;
};

const MIN_SCALE = 0.15;
const MAX_SCALE = 4;

/** Cuanto dura la salida de los vecinos desde el nodo que los trajo. */
const ENTRANCE_MS = 2000;

/**
 * Cuanto dura el regreso al retraer.
 *
 * Mas corto que la salida: al expandir uno mira que aparece, al retraer ya sabe
 * lo que se va y esperar de mas molesta.
 */
const EXIT_MS = 900;
/** Opacidad de lo que queda fuera del vecindario del nodo seleccionado. */
const DIMMED = 0.12;
/** Ancho aproximado de un caracter con el font-size de las etiquetas (10.5px). */
const CHAR_WIDTH = 5.6;

/** Corta con puntos suspensivos, dejando el largo pedido. */
/** Corta un texto con puntos suspensivos si no entra.
 *
 * Args:
 *   text: el texto.
 *   maxChars: cuántos caracteres entran.
 *
 * Returns:
 *   El texto, cortado si hacía falta.
 */
function ellipsize(text: string, maxChars: number) {
  return `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Corta la etiqueta en renglones que entren en el circulo.
 *
 * Separa por espacios, guiones bajos y camelCase (`fechaInicio` -> "fecha
 * Inicio"), que es como vienen los nombres en OWL. Lo que no entra se recorta:
 * el nombre completo igual se ve en el tooltip del nodo y en el panel de
 * detalle, asi que es mejor recortar que agrandar el circulo sin limite.
 */
/** Parte la etiqueta de un nodo en las líneas que entran en su círculo.
 *
 * Args:
 *   label: el nombre a mostrar.
 *   radius: el radio del círculo, que define cuánto entra.
 *
 * Returns:
 *   Las líneas a dibujar, ya cortadas.
 */
function labelLines(label: string, radius: number) {
  // Ancho util a la altura del centro del circulo, con margen para no pegar el
  // texto al borde (el diametro es 2r; se usa 1.75r).
  const maxChars = Math.max(5, Math.floor((radius * 1.75) / CHAR_WIDTH));
  const maxLines = radius < 26 ? 2 : 3;

  const words = label
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean);

  const lines: string[] = [];
  let current = "";
  /** Quedaron palabras sin lugar: hay que marcar el corte. */
  let truncated = false;

  for (const word of words) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }

    const candidate = current ? `${current} ${word}` : word;

    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = "";

      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
    }

    // Una palabra sola mas larga que el renglon se recorta en vez de partirse:
    // "Departamento" partido en "Departam" + "ento" se lee peor que recortado.
    current = word.length > maxChars ? ellipsize(word, maxChars) : word;
  }

  if (current) {
    if (lines.length < maxLines) {
      lines.push(current);
    } else {
      truncated = true;
    }
  }

  if (lines.length === 0) {
    return [ellipsize(label, maxChars)];
  }

  const last = lines[lines.length - 1];
  if (truncated && !last.endsWith("…")) {
    lines[lines.length - 1] = ellipsize(last, maxChars);
  }

  return lines;
}

/**
 * Crea el grafo sobre un canvas y arranca la simulación.
 *
 * "Force" viene de que las posiciones no se calculan: se simulan. Los nodos se
 * repelen entre sí, las aristas tiran de sus extremos como resortes, y el
 * dibujo se acomoda solo hasta quedar quieto. Es lo que hace que un grafo se
 * vea ordenado sin que nadie decida dónde va cada cosa.
 *
 * Se dibuja en un canvas y no con elementos del DOM porque la simulación
 * redibuja decenas de veces por segundo, y mover cientos de elementos a ese
 * ritmo no da.
 *
 * Args:
 *   canvas: dónde dibujar.
 *   callbacks: a quién avisarle de lo que pasa en el grafo.
 *
 * Returns:
 *   Un manejador para darle datos y órdenes, y para destruirlo al terminar.
 */
export function createForceGraph(
  svgElement: SVGSVGElement,
  callbacks: ForceGraphCallbacks,
): ForceGraphHandle {
  const svg = select(svgElement);
  svg.selectAll("*").remove();

  let width = svgElement.clientWidth || 800;
  let height = svgElement.clientHeight || 600;

  // Datos crudos (lo ultimo que mando el backend) y datos visibles (despues de
  // aplicar filtros). La simulacion trabaja solo con los visibles.
  let rawGraph: OntologyGraph = { ontology_iri: "", ontology_name: "", nodes: [], edges: [] };
  let hiddenNodeKinds = new Set<OntologyNodeKind>();
  let hiddenEdgeKinds = new Set<OntologyEdgeKind>();
  let selectedId: string | null = null;
  let showEdgeLabels = true;

  let simNodes: SimNode[] = [];
  let simEdges: SimEdge[] = [];
  /**
   * Encuadre pendiente. Se activa cuando llegan datos nuevos y se consume en el
   * primer tick en que la simulacion ya se calmo: asi el grafo entra encuadrado
   * sin pisar despues el zoom que haya hecho el usuario a mano.
   */
  let fitPending = false;
  /** Nodo a centrar cuando la simulacion se acomode. */
  let focusPending: string | null = null;
  /** Cuanto se recalienta la simulacion en la proxima actualizacion. */
  let nextAlpha = 0.9;
  /**
   * Nodos sujetados mientras se acomodan los que acaban de entrar.
   *
   * Bajar el calor no alcanzaba: lo que hace perder la referencia no es que la
   * simulacion corra, es que se mueva lo que el usuario ya venia mirando. Se
   * sueltan cuando la cosa se asienta, sin volver a calentar.
   */
  let held: SimNode[] = [];
  /** Vecinos sin dibujar de cada nodo, para la marca de expandible. */
  let pendingPerNode = new Map<string, number>();
  /** Si la proxima actualizacion tiene que sujetar lo que ya estaba dibujado. */
  let holdExisting = false;
  /** Cuadro pedido por la animacion de salida, si la hay. */
  let exit: number | null = null;
  /** Como avisarle a quien espera la salida, si hay que cortarla antes. */
  let finishExit: (() => void) | null = null;
  /** Animacion de entrada en curso, si la hay. */
  let entrance: {
    nodes: { node: SimNode; fromX: number; fromY: number; toX: number; toY: number }[];
    startedAt: number;
    frame: number;
  } | null = null;
  /** Vecinos por nodo, para atenuar todo lo que no toca al seleccionado. */
  let neighbors = new Map<string, Set<string>>();

  /**
   * Posiciones ya calculadas, por id. Cuando cambian los filtros o llega un
   * subgrafo nuevo, los nodos que sobreviven vuelven a entrar con la posicion
   * que tenian: sin esto el grafo salta y se reordena entero en cada filtro.
   */
  const nodeCache = new Map<string, SimNode>();

  // Una flecha por tipo de arista, del mismo color que la linea.
  const defs = svg.append("defs");
  for (const kind of EDGE_KIND_ORDER) {
    defs
      .append("marker")
      .attr("id", `og-arrow-${kind}`)
      .attr("viewBox", "0 0 10 10")
      .attr("refX", 10)
      .attr("refY", 5)
      .attr("markerWidth", 9)
      .attr("markerHeight", 9)
      .attr("markerUnits", "userSpaceOnUse")
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M 0 1.2 L 10 5 L 0 8.8 z")
      .attr("fill", EDGE_KIND_STYLES[kind].color);
  }

  // El zoom mueve este grupo; el SVG en si no se toca.
  const viewport = svg.append("g").attr("class", "og-viewport");
  const edgeLayer = viewport.append("g").attr("class", "og-edges");
  const edgeLabelLayer = viewport.append("g").attr("class", "og-edge-labels");
  const nodeLayer = viewport.append("g").attr("class", "og-nodes");

  let currentTransform: ZoomTransform = zoomIdentity;

  const zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> = zoom<SVGSVGElement, unknown>()
    .scaleExtent([MIN_SCALE, MAX_SCALE])
    .on("zoom", (event) => {
      currentTransform = event.transform;
      viewport.attr("transform", currentTransform.toString());
      callbacks.onZoomChange?.(currentTransform.k);
    });

  svg.call(zoomBehavior);
  // El doble click del zoom de D3 pelea con el doble click sobre un nodo.
  svg.on("dblclick.zoom", null);

  // Click en el fondo: limpia la seleccion.
  svg.on("click", (event: MouseEvent) => {
    if (event.target === svgElement) {
      callbacks.onSelect(null);
    }
  });

  // Se guarda la referencia a la fuerza de enlaces para poder pasarle las
  // aristas nuevas en cada rebuild sin ir a buscarla por nombre.
  /**
   * Largo que la simulacion le quiere dar a cada arista.
   *
   * Lo usan la fuerza de enlace y la colocacion de los nodos nuevos: si
   * aparecen a otra distancia, lo primero que hace la simulacion es moverlos,
   * y eso se ve como un salto.
   */
  function distanceFor(edge: SimEdge) {
    if (edge.kind === "data_property") return 70;
    if (edge.kind === "subclass_of" || edge.kind === "instance_of") return 110;
    return 150;
  }

  const linkForce = forceLink<SimNode, SimEdge>()
    .id((node) => node.id)
    // Las aristas de taxonomia se dibujan mas cortas para que la jerarquia se
    // lea como un grupo; los literales quedan pegados a su dueño.
    .distance(distanceFor)
    .strength((edge) => (edge.kind === "data_property" ? 0.9 : 0.45));

  /**
   * Mantiene el grafo dentro de un area, sin tirar de lo que esta adentro.
   *
   * Reemplaza a forceCenter + forceX/forceY. El problema de esas era que el
   * empuje es proporcional a la distancia al centro: cuanto mas lejos se
   * arrastraba un nodo, mas fuerte lo tiraban a el y a sus vecinos, que es lo
   * contrario de lo que uno espera al acomodar el grafo a mano. Y forceCenter,
   * al recentrar el conjunto, corria todo lo demas cuando un nodo se iba lejos.
   *
   * Aca no hay atraccion mientras el nodo este dentro del radio libre; pasado
   * ese punto vuelve con un empuje acotado, que solo evita que algo suelto se
   * pierda en el infinito.
   */
  function containment() {
    let nodes: SimNode[] = [];

    const force = (alpha: number) => {
      const cx = width / 2;
      const cy = height / 2;
      const freeRadius = Math.max(width, height) * 0.9;

      for (const node of nodes) {
        const dx = (node.x ?? 0) - cx;
        const dy = (node.y ?? 0) - cy;
        const distance = Math.hypot(dx, dy);
        if (distance <= freeRadius || distance === 0) {
          continue;
        }
        // Velocidad de vuelta, en pixeles por paso, sobre la direccion al
        // centro. Va sobre el vector unitario y no sobre dx/dy: multiplicar por
        // la distancia es lo que hacia que tirara mas fuerte cuanto mas lejos,
        // que es el problema que esta fuerza viene a resolver. El exceso esta
        // acotado, asi que hay un techo de cuanto puede tirar.
        const overflow = Math.min((distance - freeRadius) / freeRadius, 1);
        const speed = overflow * 9 * alpha;
        node.vx = (node.vx ?? 0) - (dx / distance) * speed;
        node.vy = (node.vy ?? 0) - (dy / distance) * speed;
      }
    };

    force.initialize = (received: SimNode[]) => {
      nodes = received;
    };

    return force;
  }

  const simulation: Simulation<SimNode, undefined> = forceSimulation<SimNode>()
    .force("link", linkForce)
    .force("charge", forceManyBody<SimNode>().strength(-680).distanceMax(700))
    // Solo contiene: no tira de lo que ya esta dentro del area de trabajo.
    .force("contencion", containment())
    .force(
      "collide",
      forceCollide<SimNode>((node) => node.radius + 6).iterations(2),
    )
    .on("tick", () => {
      draw();
      settleCamera();
    });

  /**
   * Arrastre de nodos.
   *
   * d3-drag dispara start/drag/end tambien cuando el usuario solo hace click
   * (mousedown + mouseup sin mover), asi que el gesto no se toma como arrastre
   * hasta que supere un umbral. Sin eso, cada click dejaba el nodo fijado y con
   * el borde punteado.
   */
  const dragBehavior = drag<SVGGElement, SimNode>()
    .on("start", (event, node) => {
      // Todavia no se sabe si es click o arrastre: no se toca ni la posicion
      // del nodo ni la simulacion.
      node.gesture = { x: event.x, y: event.y, moved: false };
    })
    .on("drag", (event, node) => {
      const gesture = node.gesture;
      if (!gesture) {
        return;
      }

      if (!gesture.moved) {
        // Umbral en coordenadas del grafo: equivale a 4px de pantalla al zoom
        // actual, asi el pulso de la mano no convierte un click en arrastre.
        const threshold = 4 / currentTransform.k;
        if (Math.hypot(event.x - gesture.x, event.y - gesture.y) <= threshold) {
          return;
        }

        // Recien acá es un arrastre: se calienta la simulacion para que el nodo
        // siga al cursor y los vecinos se acomoden.
        gesture.moved = true;
        simulation.alphaTarget(0.15).restart();
      }

      node.fx = event.x;
      node.fy = event.y;
    })
    .on("end", (event, node) => {
      const gesture = node.gesture;
      node.gesture = undefined;

      // Fue un click: no se movio nada, no hay nada que soltar ni que fijar.
      if (!gesture?.moved) {
        return;
      }

      if (!event.active) simulation.alphaTarget(0);

      // Arrastre real: el nodo se queda donde lo soltaron, como GraphDB.
      node.pinned = true;
      node.fx = event.x;
      node.fy = event.y;
      updatePinMarks();
    });

  // ---------------------------------------------------------------------------
  // Preparacion de datos
  // ---------------------------------------------------------------------------

  /**
   * Aplica los filtros y reconstruye nodos/aristas conservando posiciones.
   *
   * @param soloAristas true cuando el conjunto de nodos no cambio y lo unico
   *        que llego son aristas. Es el caso del cierre, que se pide solo y
   *        responde mientras los vecinos todavia estan viajando: tratarlo como
   *        una expansion cortaba ese viaje por la mitad y dejaba a todos
   *        amontonados sobre el nodo que los trajo.
   */
  function rebuild(edgesOnly = false) {
    const visibleNodes = rawGraph.nodes.filter((node) => !hiddenNodeKinds.has(node.kind));
    const visibleIds = new Set(visibleNodes.map((node) => node.id));

    const visibleEdges = rawGraph.edges.filter(
      (edge) =>
        !hiddenEdgeKinds.has(edge.kind) &&
        visibleIds.has(edge.source) &&
        visibleIds.has(edge.target),
    );

    // El grado cuenta solo aristas visibles: si se ocultan los literales, un
    // individuo con 5 atributos no tiene que seguir dibujandose grande.
    const degrees = new Map<string, number>();
    for (const edge of visibleEdges) {
      degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1);
      degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1);
    }

    simNodes = visibleNodes.map((node) => {
      const degree = degrees.get(node.id) ?? 0;
      // El nombre viene resuelto del gateway con el "Mostrar como" de quien
      // mira, y de el sale el radio: "Tempero" y "Spiciness" no ocupan lo mismo.
      const name = node.label;
      const radius = nodeRadius(degree, node.kind, name.length);
      const cached = nodeCache.get(node.id);

      const simNode: SimNode = {
        ...node,
        label: name,
        degree,
        radius,
        lines: labelLines(name, radius),
        pinned: cached?.pinned ?? false,
        x: cached?.x,
        y: cached?.y,
        vx: cached?.vx,
        vy: cached?.vy,
        fx: cached?.pinned ? cached.fx : undefined,
        fy: cached?.pinned ? cached.fy : undefined,
      };

      nodeCache.set(node.id, simNode);
      return simNode;
    });

    const byId = new Map(simNodes.map((node) => [node.id, node]));

    // Cuantas aristas hay entre cada par, sin importar la direccion: la primera
    // va recta y las siguientes se van curvando.
    const pairCount = new Map<string, number>();

    simEdges = visibleEdges.map((edge) => {
      const pairKey =
        edge.source < edge.target ? `${edge.source}|${edge.target}` : `${edge.target}|${edge.source}`;
      const seen = pairCount.get(pairKey) ?? 0;
      pairCount.set(pairKey, seen + 1);

      return {
        ...edge,
        source: byId.get(edge.source) as SimNode,
        target: byId.get(edge.target) as SimNode,
        curve: seen,
      };
    });

    neighbors = new Map();
    for (const edge of simEdges) {
      if (!neighbors.has(edge.source.id)) neighbors.set(edge.source.id, new Set());
      if (!neighbors.has(edge.target.id)) neighbors.set(edge.target.id, new Set());
      neighbors.get(edge.source.id)!.add(edge.target.id);
      neighbors.get(edge.target.id)!.add(edge.source.id);
    }

    // Primero la simulacion (que le da posicion inicial a los nodos nuevos) y
    // despues el dibujo: al revés, los nodos nuevos aparecerian un frame en el
    // (0, 0) del lienzo.
    if (edgesOnly) {
      // La entrada sigue: se la reapunta a los nodos que se acaban de crear.
      repointEntrance();
    } else {
      // Si llegan nodos mientras algo entraba, se lo da por llegado.
      cancelEntrance();
    }

    // Se calcula sobre el grafo completo, no sobre lo visible: un vecino
    // escondido por un filtro sigue estando traido.
    pendingPerNode = rawGraph ? pendingByNode(rawGraph) : new Map();

    const newcomers = placeNewcomers();

    simulation.nodes(simNodes);
    linkForce.links(simEdges);
    render();

    // Mas friccion mientras se acomoda una expansion: aunque los nuevos nazcan
    // en su lugar, la repulsion entre ellos les da un envion inicial que se ve
    // como un tiron. Se vuelve al valor normal al asentarse.
    //
    // Con `soloAristas` no se toca: puede haber una expansion a medio acomodar,
    // y bajarle la friccion en el medio la sacude.
    if (!edgesOnly) {
      simulation.velocityDecay(holdExisting ? 0.62 : 0.4);
    }

    if (holdExisting) {
      hold(new Set(newcomers.map((item) => item.node)));

      // Los vecinos salen del nodo que los trajo en vez de aparecer a destino.
      // Solo al sumar: en una carga nueva no hay de donde salir.
      animateEntrance(newcomers);
    } else if (edgesOnly && entrance) {
      // La expansion sigue viajando y esta pasada creo objetos nuevos: hay que
      // volver a sujetar sobre ellos, o lo que ya tenia lugar se suelta a mitad
      // de camino y el lienzo se mueve debajo del usuario.
      hold(new Set(entrance.nodes.map((item) => item.node)));
    }

    // Si hay una entrada en curso, es ella la que hace avanzar la simulacion:
    // arrancar tambien el reloj de d3 la haria correr al doble.
    if (edgesOnly) {
      // Aristas nuevas sobre los mismos nodos. Si algo esta entrando, esa
      // animacion manda y no se toca el calor; si no, alcanza un empujon
      // minimo para que la geometria acomode las lineas nuevas.
      if (!entrance) {
        simulation.alpha(Math.max(simulation.alpha(), 0.05)).restart();
      }
    } else if (!entrance) {
      simulation.alpha(nextAlpha).restart();
    } else {
      simulation.alpha(nextAlpha);
    }
    nextAlpha = 0.9;
    holdExisting = false;
  }

  /**
   * Deja quietos a los que ya tenian lugar mientras otros entran.
   *
   * Se sueltan solos en `acomodarCamara` cuando la simulacion se asienta, sin
   * recalentar. Lo que hace perder la referencia no es que la simulacion corra,
   * es que se mueva lo que el usuario ya venia mirando.
   *
   * @param entrando nodos en viaje, que se manejan por su cuenta.
   */
  function hold(entering: Set<SimNode>) {
    held = simNodes.filter(
      (node) => !node.pinned && node.x !== undefined && !entering.has(node),
    );
    for (const node of held) {
      node.fx = node.x;
      node.fy = node.y;
    }
  }

  /**
   * Da lugar a los nodos que entran, en el anillo donde van a terminar.
   *
   * Sin esto d3 los pone en una espiral alrededor del origen y entran volando
   * desde el otro extremo del lienzo. Pero no alcanza con ponerlos "cerca":
   * si el anillo es mas chico que lo que pide la fuerza de enlace, o mas
   * apretado de lo que entran, la simulacion los reacomoda de golpe y se ve
   * como un segundo salto. El radio sale de las dos cosas: la distancia que la
   * arista quiere, y la que hace falta para que quepan sin pisarse.
   */
  function placeNewcomers() {
    const byAnchor = new Map<SimNode, { incoming: SimNode[]; distance: number }>();
    const newcomers: {
      node: SimNode;
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
    }[] = [];

    const note = (newcomer: SimNode, reference: SimNode, edge: SimEdge) => {
      if (newcomer.x !== undefined || reference.x === undefined) {
        return;
      }
      const group = byAnchor.get(reference) ?? { incoming: [], distance: 0 };
      if (!group.incoming.includes(newcomer)) {
        group.incoming.push(newcomer);
        group.distance = Math.max(group.distance, distanceFor(edge));
        byAnchor.set(reference, group);
      }
    };

    for (const edge of simEdges) {
      note(edge.source, edge.target, edge);
      note(edge.target, edge.source, edge);
    }

    for (const [reference, group] of byAnchor) {
      placeAround(reference.x ?? 0, reference.y ?? 0, group.incoming, group.distance, newcomers);
    }

    // Lo que llego sin ningun vecino ya colocado —el vecindario de una clase
    // buscada, por ejemplo— iria a parar alrededor del origen, encima de lo que
    // ya estaba dibujado. Se lo pone al costado de todo, donde hay lugar.
    const loose = simNodes.filter((node) => node.x === undefined);
    if (loose.length > 0) {
      const { x, y } = besideTheGraph();
      placeAround(x, y, loose, 110, newcomers);
    }

    return newcomers;
  }

  /** Reparte `nuevos` en un anillo con centro en (cx, cy). */
  function placeAround(
    cx: number,
    cy: number,
    incoming: SimNode[],
    distance: number,
    newcomers: {
      node: SimNode;
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
    }[],
  ) {
    const howMany = incoming.length;
    // Lo que ocupa cada uno sobre la circunferencia, con aire entre ellos.
    const step = incoming.reduce((largest, node) => Math.max(largest, node.radius), 0) * 2 + 16;
    const radius = Math.max(distance, (howMany * step) / (2 * Math.PI));

    incoming.forEach((newcomer, index) => {
      const angle = (index * 2 * Math.PI) / howMany;
      const toX = cx + Math.cos(angle) * radius;
      const toY = cy + Math.sin(angle) * radius;

        // Queda en su lugar y visible. Si despues hay animacion, es ella la
        // que lo manda al punto de partida: colocar no decide sobre eso, y
        // cuando no habia animacion los nodos quedaban en radio cero, o sea
        // invisibles.
        newcomer.x = toX;
        newcomer.y = toY;

      newcomers.push({ node: newcomer, fromX: cx, fromY: cy, toX, toY });
    });
  }

  /** Un punto libre a la derecha de todo lo que ya esta dibujado. */
  function besideTheGraph() {
    let maxX = -Infinity;
    let sumY = 0;
    let placed = 0;

    for (const node of simNodes) {
      if (node.x === undefined) {
        continue;
      }
      maxX = Math.max(maxX, node.x);
      sumY += node.y ?? 0;
      placed++;
    }

    if (placed === 0) {
      return { x: width / 2, y: height / 2 };
    }
    return { x: maxX + 260, y: sumY / placed };
  }

  /**
   * Anima la salida de los vecinos desde el nodo que los trajo.
   *
   * Los nuevos van fijados durante el viaje: asi la simulacion no pelea con la
   * animacion, y el recorrido es el que se ve y no el que las fuerzas decidan.
   * Al terminar se los suelta y todo sigue como siempre.
   */
  function animateEntrance(
    newcomers: { node: SimNode; fromX: number; fromY: number; toX: number; toY: number }[],
  ) {
    cancelEntrance();

    if (newcomers.length === 0) {
      return;
    }

    for (const item of newcomers) {
      item.node.x = item.fromX;
      item.node.y = item.fromY;
      item.node.fx = item.fromX;
      item.node.fy = item.fromY;
      item.node.entrance = 0;
    }

    // Durante la entrada la simulacion la maneja esta animacion: si ademas
    // corriera su propio reloj, avanzaria al doble de velocidad y el alpha se
    // consumiria antes de que los nodos terminen de salir.
    simulation.stop();

    const step = (now: number) => {
      if (!entrance) {
        return;
      }
      const t = Math.min((now - entrance.startedAt) / ENTRANCE_MS, 1);
      // Arranca rapido y frena al llegar, que es como se lee un despliegue.
      const eased = 1 - Math.pow(1 - t, 3);

      for (const item of entrance.nodes) {
        item.node.fx = item.fromX + (item.toX - item.fromX) * eased;
        item.node.fy = item.fromY + (item.toY - item.fromY) * eased;
        item.node.entrance = eased;
      }

      simulation.tick();
      draw();
      refreshEntrance();

      if (t < 1) {
        entrance.frame = requestAnimationFrame(step);
        return;
      }

      finishEntrance();
    };

    entrance = {
      nodes: newcomers,
      startedAt: performance.now(),
      frame: requestAnimationFrame(step),
    };
  }

  /**
   * Actualiza tamanio y opacidad de los que estan entrando.
   *
   * `draw` solo mueve posiciones; el radio y la opacidad se fijan en `render`,
   * que corre una vez por cambio de datos. Sin esto los nodos se quedaban en
   * radio cero y transparentes, o sea invisibles.
   */
  function refreshEntrance() {
    if (!nodeSelection) {
      return;
    }
    const entering = nodeSelection.filter((node) => node.entrance !== undefined);
    entering.attr("opacity", (node) => node.entrance ?? 1);
    entering
      .select<SVGCircleElement>("circle.og-node-circle")
      .attr("r", (node) => node.radius * (node.entrance ?? 1));
  }

  /** Suelta los nodos que estaban entrando y los da por establecidos. */
  function finishEntrance() {
    if (!entrance) {
      return;
    }
    for (const item of entrance.nodes) {
      if (!item.node.pinned) {
        item.node.fx = undefined;
        item.node.fy = undefined;
      }
      item.node.entrance = undefined;
    }
    cancelAnimationFrame(entrance.frame);
    entrance = null;

    // Ya sin `entrada`, vuelven a su radio y opacidad definitivos.
    nodeSelection
      ?.attr("opacity", 1)
      .select<SVGCircleElement>("circle.og-node-circle")
      .attr("r", (node) => node.radius);
    applyHighlight();

    // Se devuelve el control a la simulacion, con poco calor: los nodos ya
    // estan donde corresponde y solo queda un ajuste fino.
    simulation.alpha(Math.max(simulation.alpha(), 0.12)).restart();
    draw();
  }

  /**
   * Devuelve los nodos al nodo que los trajo, encogiendolos.
   *
   * Es la inversa de la entrada, y por el mismo motivo: si aparecieron saliendo
   * de un nodo, tienen que volver a el. Quien llama espera a que termine y
   * recien ahi los saca de los datos; aca no se borra nada.
   */
  function animateExit(ids: string[], targetId: string): Promise<void> {
    cancelEntrance();

    const target = simNodes.find((node) => node.id === targetId);
    const toRemove = new Set(ids);
    const leaving = simNodes.filter((node) => toRemove.has(node.id));

    if (!target || leaving.length === 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const items = leaving.map((node) => ({
        node,
        fromX: node.x ?? 0,
        fromY: node.y ?? 0,
        toX: target.x ?? 0,
        toY: target.y ?? 0,
      }));

      for (const item of items) {
        item.node.fx = item.fromX;
        item.node.fy = item.fromY;
      }
      simulation.stop();

      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min((now - startedAt) / EXIT_MS, 1);
        // Acelera al final: se lee como si el nodo los absorbiera.
        const eased = t * t;

        for (const item of items) {
          item.node.fx = item.fromX + (item.toX - item.fromX) * eased;
          item.node.fy = item.fromY + (item.toY - item.fromY) * eased;
          item.node.entrance = 1 - eased;
        }

        draw();
        refreshEntrance();

        if (t < 1) {
          exit = requestAnimationFrame(step);
          return;
        }

        exit = null;
        finishExit = null;
        resolve();
      };

      finishExit = resolve;
      exit = requestAnimationFrame(step);
    });
  }

  /**
   * Reapunta la entrada en curso a los nodos que `rebuild` acaba de crear.
   *
   * `rebuild` arma objetos nuevos en cada pasada, asi que la animacion se
   * quedaba moviendo instancias que ya nadie dibuja. Ademas los nuevos nacen
   * sin `fx`/`fy` —solo se heredan si el nodo estaba fijado a mano— y sin el
   * progreso, asi que las dos cosas se copian a mano.
   */
  function repointEntrance() {
    if (!entrance) {
      return;
    }

    const byId = new Map(simNodes.map((node) => [node.id, node]));

    entrance.nodes = entrance.nodes.flatMap((item) => {
      const live = byId.get(item.node.id);
      if (!live) {
        return [];
      }
      live.x = item.node.x;
      live.y = item.node.y;
      live.fx = item.node.fx;
      live.fy = item.node.fy;
      live.entrance = item.node.entrance;
      return [{ ...item, node: live }];
    });

    // Si un filtro se llevo a todos los que entraban, no queda animacion.
    if (entrance.nodes.length === 0) {
      finishEntrance();
    }
  }

  /**
   * Corta cualquier animacion en curso, dejando a sus nodos donde estan.
   *
   * Tambien la de salida: si llegan datos en el medio, sus nodos quedarian con
   * el progreso a mitad de camino, o sea encogidos y semitransparentes. Y quien
   * la estaba esperando recibe el aviso igual, para que no quede colgado.
   */
  function cancelEntrance() {
    if (entrance) {
      finishEntrance();
    }

    if (exit !== null) {
      cancelAnimationFrame(exit);
      exit = null;
      for (const node of simNodes) {
        node.entrance = undefined;
      }
      finishExit?.();
      finishExit = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Dibujo
  // ---------------------------------------------------------------------------

  // Selecciones vivas. Existen desde el primer `render()`; hasta entonces son
  // null y los metodos que las tocan salen sin hacer nada.
  let edgeSelection: Selection<SVGPathElement, SimEdge, SVGGElement, unknown> | null = null;
  let edgeLabelSelection: Selection<SVGTextElement, SimEdge, SVGGElement, unknown> | null = null;
  let nodeSelection: Selection<SVGGElement, SimNode, SVGGElement, unknown> | null = null;

  /** Vincula datos con elementos SVG (una vez por cambio de datos/filtros). */
  function render() {
    edgeSelection = edgeLayer
      .selectAll<SVGPathElement, SimEdge>("path.og-edge")
      .data(simEdges, (edge) => edge.id)
      .join((enter) =>
        enter
          .append("path")
          .attr("class", "og-edge")
          .attr("fill", "none"),
      )
      .attr("stroke", (edge) => EDGE_KIND_STYLES[edge.kind].color)
      .attr("stroke-dasharray", (edge) => EDGE_KIND_STYLES[edge.kind].dash || null)
      .attr("stroke-width", (edge) => (edge.kind === "object_property" ? 1.6 : 1.9))
      .attr("marker-end", (edge) => `url(#og-arrow-${edge.kind})`);

    edgeLabelSelection = edgeLabelLayer
      .selectAll<SVGTextElement, SimEdge>("text.og-edge-label")
      .data(simEdges, (edge) => edge.id)
      .join((enter) => enter.append("text").attr("class", "og-edge-label"))
      .attr("fill", (edge) => EDGE_KIND_STYLES[edge.kind].color)
      .text((edge) => edge.label);

    nodeSelection = nodeLayer
      .selectAll<SVGGElement, SimNode>("g.og-node")
      .data(simNodes, (node) => node.id)
      .join((enter) => {
        const group = enter.append("g").attr("class", "og-node");
        group.append("circle").attr("class", "og-node-circle");
        group.append("text").attr("class", "og-node-label");
        // Marca de "tiene mas vecinos", con cuantos. Sin esto no habia forma de
        // saber que se puede expandir sin ir clickeando uno por uno.
        const badge = group.append("g").attr("class", "og-node-more");
        badge.append("circle").attr("class", "og-node-more-dot");
        badge.append("text").attr("class", "og-node-more-count");
        // Marca de clase definida, del otro lado para no pelear con la anterior.
        // Es lo mismo que hace Protege con el icono de la clase: la herencia de
        // una clase definida no esta escrita, sale de su `EquivalentTo`.
        const defined = group.append("g").attr("class", "og-node-defined");
        defined.append("circle").attr("class", "og-node-defined-dot").attr("r", 7);
        defined
          .append("text")
          .attr("class", "og-node-defined-mark")
          .attr("dy", 3)
          .text("≡");
        group.append("title");
        return group;
      })
      .call(dragBehavior)
      .on("click", (event: MouseEvent, node) => {
        // Sin esto el click llega al fondo y limpia la seleccion recien hecha.
        event.stopPropagation();
        callbacks.onSelect(node.id);
      })
      .on("dblclick", (event: MouseEvent, node) => {
        event.stopPropagation();
        // Libera un nodo fijado (o lo fija donde esta, si estaba libre).
        node.pinned = !node.pinned;
        node.fx = node.pinned ? node.x : undefined;
        node.fy = node.pinned ? node.y : undefined;
        updatePinMarks();
        simulation.alphaTarget(0.1).restart();
        window.setTimeout(() => simulation.alphaTarget(0), 400);
      });


    nodeSelection
      .select<SVGCircleElement>("circle.og-node-circle")
      .attr("r", (node) => node.radius * (node.entrance ?? 1))
      .attr("fill", (node) => NODE_KIND_STYLES[node.kind].fill)
      .attr("stroke", (node) => NODE_KIND_STYLES[node.kind].stroke);

    // La marca va sobre el borde, arriba a la derecha, donde no tapa la
    // etiqueta. Se esconde cuando no queda nada por traer.
    nodeSelection
      .select<SVGGElement>("g.og-node-more")
      .attr("display", (node) => ((pendingPerNode.get(node.id) ?? 0) > 0 ? null : "none"))
      .attr("transform", (node) => {
        const shift = node.radius * 0.72;
        return `translate(${shift} ${-shift})`;
      });

    nodeSelection.select("g.og-node-more").select("circle").attr("r", 8.5);

    // Arriba a la izquierda, simetrica a la de vecinos pendientes.
    nodeSelection
      .select<SVGGElement>("g.og-node-defined")
      .attr("display", (node) => (node.defined ? null : "none"))
      .attr("transform", (node) => {
        const shift = node.radius * 0.72;
        return `translate(${-shift} ${-shift})`;
      });

    nodeSelection
      .select("g.og-node-more")
      .select<SVGTextElement>("text")
      .attr("dy", 3)
      .text((node) => {
        const pending = pendingPerNode.get(node.id) ?? 0;
        return pending > 99 ? "99+" : String(pending);
      });

    nodeSelection
      .select("title")
      .text((node) =>
        node.defined
          ? `${node.iri ?? node.label} (clase definida)`
          : (node.iri ?? node.label),
      );

    // Etiqueta multi-renglon centrada verticalmente en el circulo.
    nodeSelection
      .select<SVGTextElement>("text.og-node-label")
      .attr("fill", (node) => NODE_KIND_STYLES[node.kind].text)
      .each(function (node) {
        const text = select(this);
        text.selectAll("tspan").remove();

        const lineHeight = 11.5;
        const offset = -((node.lines.length - 1) * lineHeight) / 2;

        node.lines.forEach((line, index) => {
          text
            .append("tspan")
            .attr("x", 0)
            .attr("y", offset + index * lineHeight)
            .text(line);
        });
      });

    updatePinMarks();
    applyHighlight();
    draw();
  }

  /** Punto sobre el borde del circulo, en direccion a (tx, ty). */
  function edgePoint(node: SimNode, tx: number, ty: number, extra: number) {
    const dx = tx - (node.x ?? 0);
    const dy = ty - (node.y ?? 0);
    const length = Math.hypot(dx, dy) || 1;
    const distance = node.radius + extra;

    return {
      x: (node.x ?? 0) + (dx / length) * distance,
      y: (node.y ?? 0) + (dy / length) * distance,
    };
  }

  /** Geometria de una arista: el path y donde va su etiqueta. */
  function edgeGeometry(edge: SimEdge) {
    const sx = edge.source.x ?? 0;
    const sy = edge.source.y ?? 0;
    const tx = edge.target.x ?? 0;
    const ty = edge.target.y ?? 0;

    // Auto-relacion (ej. "conoce" de Persona a Persona): se dibuja un rulo.
    if (edge.source.id === edge.target.id) {
      const r = edge.source.radius;
      const loop = 30 + edge.curve * 14;
      const path = [
        `M ${sx - r * 0.5} ${sy - r * 0.85}`,
        `C ${sx - loop} ${sy - r - loop},`,
        `${sx + loop} ${sy - r - loop},`,
        `${sx + r * 0.5} ${sy - r * 0.95}`,
      ].join(" ");

      return { path, labelX: sx, labelY: sy - r - loop * 0.75, angle: 0 };
    }

    // Punto de control desplazado en perpendicular: cada arista extra entre el
    // mismo par se abre un poco mas.
    const midX = (sx + tx) / 2;
    const midY = (sy + ty) / 2;
    const dx = tx - sx;
    const dy = ty - sy;
    const length = Math.hypot(dx, dy) || 1;
    const bend = edge.curve === 0 ? 0 : Math.ceil(edge.curve / 2) * 26 * (edge.curve % 2 === 1 ? 1 : -1);
    const cx = midX + (-dy / length) * bend;
    const cy = midY + (dx / length) * bend;

    // Los extremos arrancan y terminan en el borde del circulo, no en el centro,
    // asi la flecha no queda tapada.
    const start = edgePoint(edge.source, cx, cy, 1);
    const end = edgePoint(edge.target, cx, cy, 2);

    const path =
      bend === 0
        ? `M ${start.x} ${start.y} L ${end.x} ${end.y}`
        : `M ${start.x} ${start.y} Q ${cx} ${cy} ${end.x} ${end.y}`;

    // Punto medio de la bezier cuadratica en t = 0.5.
    const labelX = bend === 0 ? midX : 0.25 * start.x + 0.5 * cx + 0.25 * end.x;
    const labelY = bend === 0 ? midY : 0.25 * start.y + 0.5 * cy + 0.25 * end.y;

    // La etiqueta acompaña la inclinacion de la linea, pero nunca de cabeza.
    let angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;

    return { path, labelX, labelY, angle };
  }

  /** Se llama en cada tick: solo actualiza posiciones, nunca crea elementos. */
  function draw() {
    if (!edgeSelection || !edgeLabelSelection || !nodeSelection) {
      return;
    }

    const geometry = new Map<string, ReturnType<typeof edgeGeometry>>();
    for (const edge of simEdges) {
      geometry.set(edge.id, edgeGeometry(edge));
    }

    edgeSelection.attr("d", (edge) => geometry.get(edge.id)?.path ?? "");

    if (showEdgeLabels) {
      edgeLabelSelection.attr("transform", (edge) => {
        const geo = geometry.get(edge.id);
        if (!geo) return null;
        return `translate(${geo.labelX} ${geo.labelY}) rotate(${geo.angle})`;
      });
    }

    nodeSelection.attr("transform", (node) => `translate(${node.x ?? 0} ${node.y ?? 0})`);

  }

  /**
   * Acomoda la camara cuando la simulacion se asienta, una sola vez.
   *
   * Va aparte de `draw` y solo la llama el tick: `draw` tambien se ejecuta
   * desde `render`, de forma sincrona y antes de que la simulacion corra, y ahi
   * la condicion se cumplia con los nodos todavia sin posicion. El encuadre
   * salia sobre una caja de tamanio cero alrededor del origen y no se repetia,
   * asi que el grafo terminaba fuera de la vista.
   */
  function settleCamera() {
    if (simulation.alpha() >= 0.08) {
      return;
    }

    if (held.length > 0) {
      for (const node of held) {
        node.fx = undefined;
        node.fy = undefined;
      }
      held = [];
      simulation.velocityDecay(0.4);
    }

    if (!fitPending && !focusPending) {
      return;
    }

    const target = focusPending;
    fitPending = false;
    focusPending = null;

    if (!target) {
      fitToView();
      return;
    }

    const node = simNodes.find((candidate) => candidate.id === target);
    if (node) {
      centerOn(node.x ?? 0, node.y ?? 0, Math.max(1, currentTransform.k));
    } else {
      fitToView();
    }
  }

  /** Marca con un anillo los nodos fijados a mano. */
  function updatePinMarks() {
    nodeSelection?.classed("og-node-pinned", (node) => node.pinned);
  }

  /**
   * Resalta el vecindario del nodo seleccionado y atenua el resto, para poder
   * leer un concepto y sus relaciones en un grafo grande.
   */
  function applyHighlight() {
    if (!nodeSelection) {
      return;
    }

    if (!selectedId) {
      nodeSelection
        .attr("opacity", (node) => node.entrance ?? 1)
        .classed("og-node-selected", false);
      edgeSelection?.attr("opacity", 0.75);
      edgeLabelSelection?.attr("opacity", showEdgeLabels ? 1 : 0);
      return;
    }

    const related = neighbors.get(selectedId) ?? new Set<string>();

    // La opacidad del resaltado se multiplica por la de la entrada, o un nodo
    // que esta apareciendo se veria entero apenas se lo selecciona.
    nodeSelection
      .attr("opacity", (node) => {
        const highlighted = node.id === selectedId || related.has(node.id) ? 1 : DIMMED;
        return highlighted * (node.entrance ?? 1);
      })
      .classed("og-node-selected", (node) => node.id === selectedId);

    const touchesSelection = (edge: SimEdge) =>
      edge.source.id === selectedId || edge.target.id === selectedId;

    edgeSelection?.attr("opacity", (edge) => (touchesSelection(edge) ? 1 : DIMMED));
    edgeLabelSelection?.attr("opacity", (edge) => {
      if (!showEdgeLabels && !touchesSelection(edge)) return 0;
      return touchesSelection(edge) ? 1 : DIMMED;
    });
  }

  // ---------------------------------------------------------------------------
  // Zoom y encuadre
  // ---------------------------------------------------------------------------

  function applyTransform(transform: ZoomTransform) {
    svg.call(zoomBehavior.transform, transform);
  }

  function centerOn(x: number, y: number, scale: number) {
    const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
    applyTransform(
      zoomIdentity.translate(width / 2, height / 2).scale(clamped).translate(-x, -y),
    );
  }

  /** Encuadra todo el grafo dentro del area visible. */
  function fitToView() {
    if (simNodes.length === 0) {
      applyTransform(zoomIdentity);
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const node of simNodes) {
      minX = Math.min(minX, (node.x ?? 0) - node.radius);
      minY = Math.min(minY, (node.y ?? 0) - node.radius);
      maxX = Math.max(maxX, (node.x ?? 0) + node.radius);
      maxY = Math.max(maxY, (node.y ?? 0) + node.radius);
    }

    const padding = 48;
    const graphWidth = Math.max(1, maxX - minX);
    const graphHeight = Math.max(1, maxY - minY);
    const scale = Math.min(
      (width - padding * 2) / graphWidth,
      (height - padding * 2) / graphHeight,
      // No se amplia mas alla del 100%: un grafo de 3 nodos no tiene que verse
      // gigante.
      1,
    );

    centerOn((minX + maxX) / 2, (minY + maxY) / 2, scale);
  }

  return {
    setData(graph, options) {
      const replaces = options?.replace ?? true;

      // Un cambio que no toca el conjunto de nodos no tiene por que recolocar
      // nada. Es lo que llega del cierre de aristas, que se pide solo cada vez
      // que cambia el lienzo y responde mientras la expansion todavia se
      // acomoda.
      const previous = new Set(rawGraph.nodes.map((node) => node.id));
      const edgesOnly =
        !replaces &&
        graph.nodes.length === previous.size &&
        graph.nodes.every((node) => previous.has(node.id));

      rawGraph = graph;
      // Sumar vecinos no reencuadra ni recalienta del todo: el usuario esta
      // mirando una zona y moverle la camara debajo lo hace perderse.
      fitPending = replaces && !options?.focus;
      focusPending = options?.focus ?? null;
      nextAlpha = replaces ? 0.9 : 0.3;
      // Sujetar lo dibujado es para que no se mueva mientras entran vecinos.
      // Sin vecinos entrando solo congela el lienzo.
      holdExisting = !replaces && !edgesOnly;
      // Los nodos que ya no vienen dejan de ocupar lugar en la cache.
      const incoming = new Set(graph.nodes.map((node) => node.id));
      for (const id of nodeCache.keys()) {
        if (!incoming.has(id)) nodeCache.delete(id);
      }
      rebuild(edgesOnly);
    },

    setHiddenKinds(nodeKinds, edgeKinds) {
      hiddenNodeKinds = nodeKinds;
      hiddenEdgeKinds = edgeKinds;
      rebuild();
    },

    setSelected(nodeId) {
      selectedId = nodeId;
      applyHighlight();
    },

    setShowEdgeLabels(show) {
      showEdgeLabels = show;
      edgeLabelLayer.attr("display", show ? null : "none");
      applyHighlight();
      if (show) draw();
    },

    collapseInto(nodeIds, targetId) {
      return animateExit(nodeIds, targetId);
    },

    focusNode(nodeId) {
      const node = simNodes.find((candidate) => candidate.id === nodeId);
      if (!node) return;
      centerOn(node.x ?? 0, node.y ?? 0, Math.max(1, currentTransform.k));
    },

    zoomBy(factor) {
      applyTransform(
        currentTransform.scale(
          Math.max(
            MIN_SCALE / currentTransform.k,
            Math.min(MAX_SCALE / currentTransform.k, factor),
          ),
        ),
      );
    },

    fitToView,

    restartLayout() {
      for (const node of simNodes) {
        node.pinned = false;
        node.fx = undefined;
        node.fy = undefined;
      }
      updatePinMarks();
      simulation.alpha(1).restart();
    },

    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      // La contencion lee el tamanio en cada paso, asi que no hay que volver a
      // configurarla; y sin gravedad al centro, redimensionar tampoco tiene por
      // que recalentar la simulacion y mover todo.
    },

    destroy() {
      cancelEntrance();
      simulation.on("tick", null);
      simulation.stop();
      svg.on(".zoom", null);
      svg.on("click", null);
      svg.selectAll("*").remove();
      nodeCache.clear();
    },
  };
}
