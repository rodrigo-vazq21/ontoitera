// Contrato de la vista de grafo. Sigue el mismo criterio que
// projects/api/projectsApi.ts: sesion por cookie (`credentials: "include"`) y
// nombres de campo en snake_case, como los devuelve Django.
//
// El grafo nunca llega entero: el gateway devuelve un vecindario acotado y cada
// nodo trae cuantos vecinos tiene en la ontologia (`neighbor_count`), para que
// la vista pueda ofrecer los que faltan. Un layout de fuerzas no sostiene
// decenas de miles de nodos, y una ontologia real los tiene.
//
// Los errores se propagan tal cual. Antes, cuando el backend no respondia, se
// caia en una ontologia de muestra: eso era util mientras el endpoint no
// existia, pero hoy el 503 significa "el gateway Java no esta levantado", y
// mostrarle datos inventados a alguien que vino a mirar SU ontologia es peor
// que mostrarle el error.

import { connectionLostMessage, failureMessage, fetchServer } from "../../api/serverErrors";
import { ensureCsrfToken } from "../../projects/api/editorApi";
import type { RenderingOptions } from "../rendering";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/**
 * Tipos de nodo que se dibujan.
 *
 * - `class`: clase OWL (owl:Class).
 * - `individual`: instancia de una clase (owl:NamedIndividual).
 * - `literal`: valor concreto de una data property ("Juan", 42, una fecha).
 *   No es un recurso de la ontologia; se materializa como nodo para poder
 *   mostrar los atributos dentro del mismo grafo, como hace GraphDB.
 * - `datatype`: tipo de dato (xsd:string, xsd:int, ...).
 */
export type OntologyNodeKind = "class" | "individual" | "literal" | "datatype";

/**
 * Tipos de arista. Cada uno tiene color y estilo propio en el grafo.
 *
 * - `subclass_of`: rdfs:subClassOf (hijo -> padre).
 * - `instance_of`: rdf:type (individuo -> clase).
 * - `object_property`: aserción de object property entre dos recursos.
 * - `data_property`: aserción de data property (recurso -> literal).
 * - `equivalent_class`: owl:equivalentClass.
 * - `disjoint_with`: owl:disjointWith.
 *
 * La herencia que vive adentro de una expresion compuesta —la definicion de una
 * clase, o una condicion necesaria compuesta— entra como `subclass_of`, igual
 * que la escrita: es la misma relacion y asi la dibuja Protege. Lo que se marca
 * es la clase, con `defined`, que es donde esta la diferencia.
 */
export type OntologyEdgeKind =
  | "subclass_of"
  | "instance_of"
  | "object_property"
  | "data_property"
  | "equivalent_class"
  | "disjoint_with";

/** Un nodo del grafo: una entidad de la ontologia dibujada como circulo.
 *
 * `neighbor_count` es cuantos vecinos tiene en total, tenga o no dibujados: es
 * lo que permite mostrar "3 de 40" y ofrecer expandir.
 */
export type OntologyNode = {
  /** Identificador estable. Para recursos es el IRI completo. */
  id: string;
  /**
   * El nombre que se dibuja dentro del circulo.
   *
   * Lo resuelve el gateway con el "Mostrar como" de quien mira, el mismo que
   * usa el editor: una sola regla para nombrar en toda la aplicacion.
   */
  label: string;
  kind: OntologyNodeKind;
  /** IRI completo cuando el nodo es un recurso; los literales no tienen. */
  iri?: string;
  /** rdfs:comment, si la ontologia lo trae. */
  comment?: string;
  /**
   * true si es una clase definida: tiene condiciones suficientes
   * (`EquivalentTo`) y no solo necesarias.
   *
   * Es de donde sale su herencia cuando no hay ningun `SubClassOf` escrito.
   * Protege las distingue con un icono propio; aca con una marca en el nodo.
   */
  defined?: boolean;
  /**
   * Cuantos vecinos tiene el nodo en la ontologia, en total.
   *
   * Cuantos faltan por traer lo calcula la vista restando los que ya estan
   * dibujados: el backend responde por subgrafos y no sabe que hay en el
   * lienzo, asi que un "faltan N" suyo queda mal en cuanto se fusiona.
   */
  neighbor_count?: number;
};

/** Una arista: una relacion entre dos entidades.
 *
 * Tiene id propio porque entre los mismos dos nodos puede haber varias —una
 * clase puede estar relacionada con otra por dos propiedades distintas— y sin
 * id no habria como distinguirlas al redibujar.
 */
export type OntologyEdge = {
  /** Identificador propio: entre dos nodos puede haber varias aristas. */
  id: string;
  /** `id` del nodo origen. */
  source: string;
  /** `id` del nodo destino. */
  target: string;
  /** Texto del predicado ("dicta", "subClassOf", ...). */
  label: string;
  kind: OntologyEdgeKind;
  /** IRI de la propiedad, cuando aplica. */
  iri?: string;
};

/** El grafo tal como llega del backend: nodos, aristas y de que ontologia son. */
export type OntologyGraph = {
  /** IRI de la ontologia de la que salio el grafo. */
  ontology_iri: string;
  /** Nombre del archivo/ontologia, para el encabezado. */
  ontology_name: string;
  nodes: OntologyNode[];
  edges: OntologyEdge[];
  /** false cuando el proyecto todavia no tiene ninguna ontologia cargada. */
  has_ontology?: boolean;
  /** true si quedaron nodos fuera del vecindario devuelto. */
  truncated?: boolean;
  /**
   * Desde donde pedir el tramo siguiente de vecinos.
   *
   * Solo viene al expandir un nodo. Lo dice el backend, que es el que corta:
   * contar los nodos nuevos de la respuesta se queda corto cuando dos aristas
   * llegan al mismo vecino, y el pedido siguiente se salteaba los del medio.
   */
  next_offset?: number;
};

/**
 * Un vecino sin dibujar, con todo lo necesario para agregarlo al lienzo.
 *
 * Viene armado del backend para que traerlo no cueste otro pedido. Son varias
 * aristas y no una porque dos nodos pueden estar unidos por mas de una
 * relacion, y las dos tienen que entrar juntas o queda una a medias.
 */
export type PendingNeighbor = {
  node: OntologyNode;
  edges: OntologyEdge[];
};

/** Una pagina del menu de vecinos de un nodo. */
export type NeighborList = {
  /** Cuantos vecinos tiene el nodo en total. */
  total: number;
  /** Desde donde pedir la pagina siguiente; igual a `total` si no hay mas. */
  next_offset: number;
  neighbors: PendingNeighbor[];
};

/**
 * Cuantos vecinos trae, como maximo, una expansion.
 *
 * Espeja `MAX_EDGES_PER_NODE` de `GraphJson.java`: el backend corta el abanico
 * de un solo nodo ahi, asi que un nodo con doscientos vecinos necesita varias
 * expansiones. Se replica para que el boton pueda decir cuantos va a traer en
 * vez de prometer el total.
 */
export const NEIGHBOR_PAGE_SIZE = 40;

/**
 * Con que se puede nombrar a las entidades de la ontologia.
 *
 * Las propiedades de anotacion que el archivo usa con texto, con sus idiomas y
 * cuantos valores hay de cada uno: es lo que ofrecen el desplegable "Mostrar
 * como" y su configuracion. Si no responde, se ofrece lo de fabrica y la
 * pantalla sigue andando.
 */
export async function fetchRenderingOptions(projectId: number): Promise<RenderingOptions> {
  const emptyOptions: RenderingOptions = { properties: [], prefixes: {} };
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/editor/${projectId}/rendering/options/`,
      { credentials: "include" },
    );
    if (!response.ok) {
      return emptyOptions;
    }
    return { ...emptyOptions, ...((await response.json()) as Partial<RenderingOptions>) };
  } catch {
    return emptyOptions;
  }
}

/** Candidato del buscador: por donde se puede empezar a explorar. */
export type GraphEntity = {
  id: string;
  iri: string;
  label: string;
  kind: OntologyNodeKind;
};

/** `fetchServer` con la cookie de sesión, que acá llevan todos los pedidos. */
function request(url: string, init?: RequestInit) {
  return fetchServer(url, { credentials: "include", ...init });
}

/**
 * Vecindario del grafo alrededor de `root`, o de las clases raiz si no se pide.
 *
 * Cualquier fallo se propaga: un 503 es el gateway Java apagado, y eso hay que
 * decirlo. La pantalla ya sabe dibujar el error.
 */
export async function fetchOntologyGraph(
  projectId: number,
  root?: string,
): Promise<OntologyGraph> {
  const query = root ? `?${new URLSearchParams({ root })}` : "";
  const response = await request(`${API_BASE_URL}/api/editor/${projectId}/graph/${query}`);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  return data as OntologyGraph;
}

/**
 * Los vecinos de un nodo, listados para elegir cual traer.
 *
 * Expandir trae el vecindario entero, que en una clase con cuarenta hijas es
 * mas de lo que uno queria mirar. `offset` cuenta vecinos, no aristas: es un
 * cursor propio, distinto del de `fetchNodeNeighbors`.
 */
export async function fetchNeighborList(
  projectId: number,
  nodeId: string,
  offset = 0,
): Promise<NeighborList> {
  const query = new URLSearchParams({ node: nodeId });
  if (offset > 0) {
    query.set("offset", String(offset));
  }
  const response = await request(
    `${API_BASE_URL}/api/editor/${projectId}/graph/neighbors/list/?${query}`,
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  return { total: 0, next_offset: 0, neighbors: [], ...(data as Partial<NeighborList>) };
}

/**
 * Vecinos de un nodo, para el "expandir" del panel de detalle.
 *
 * Devuelve un subgrafo que incluye al propio nodo; `mergeGraphs` lo fusiona con
 * lo que ya estaba dibujado descartando los repetidos.
 *
 * `offset` saltea los que ya se trajeron: un nodo puede tener cientos de
 * vecinos y el backend devuelve un tramo por pedido, asi que expandir de nuevo
 * continua donde quedo en vez de repetir lo mismo.
 */
export async function fetchNodeNeighbors(
  projectId: number,
  nodeId: string,
  offset = 0,
): Promise<OntologyGraph> {
  const query = new URLSearchParams({ node: nodeId });
  if (offset > 0) {
    query.set("offset", String(offset));
  }
  const response = await request(
    `${API_BASE_URL}/api/editor/${projectId}/graph/neighbors/?${query}`,
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  return data as OntologyGraph;
}

/** Une un subgrafo al grafo ya cargado, sin duplicar nodos ni aristas. */
export function mergeGraphs(base: OntologyGraph, incoming: OntologyGraph): OntologyGraph {
  const nodeIds = new Set(base.nodes.map((node) => node.id));
  const edgeIds = new Set(base.edges.map((edge) => edge.id));

  return {
    ...base,
    nodes: [...base.nodes, ...incoming.nodes.filter((node) => !nodeIds.has(node.id))],
    edges: [...base.edges, ...incoming.edges.filter((edge) => !edgeIds.has(edge.id))],
  };
}

/**
 * Los axiomas en los que participa una entidad, en Manchester.
 *
 * El grafo es una proyeccion: la arista `InterestingPizza -> Pizza` sale de
 * `EquivalentTo Pizza and (hasTopping min 3)`, y mirando el dibujo no hay forma
 * de saberlo. Esto es lo que el panel muestra al lado de las relaciones.
 */
export async function fetchEntityAxioms(
  projectId: number,
  nodeId: string,
): Promise<{ axioms: string[]; truncated: boolean }> {
  const query = new URLSearchParams({ node: nodeId });
  const response = await fetchServer(
    `${API_BASE_URL}/api/editor/${projectId}/graph/axioms/?${query}`,
    { credentials: "include" },
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  const body = data as { axioms?: string[]; truncated?: boolean };
  return { axioms: body.axioms ?? [], truncated: body.truncated ?? false };
}

/**
 * Las aristas que unen entre si a los nodos que ya estan dibujados.
 *
 * El lienzo se arma pidiendo un vecindario por vez, y las relaciones ENTRE esos
 * vecindarios no viajan en ninguna respuesta: un nodo podia quedar suelto
 * aunque en la ontologia colgara de algo que ya estaba en pantalla. En pizza,
 * las disjuntas de Sorvete son ademas hermanas suyas bajo Food, y esa herencia
 * no aparecia por ningun lado.
 *
 * Va por POST aunque sea una lectura: el conjunto de nodos no entra en una URL.
 */
export async function fetchGraphClosure(
  projectId: number,
  nodeIds: string[],
): Promise<OntologyEdge[]> {
  // Es una lectura, pero va por POST porque la lista de nodos no entra en una
  // URL, y Django exige el token CSRF en todo POST.
  const response = await request(`${API_BASE_URL}/api/editor/${projectId}/graph/closure/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRFToken": await ensureCsrfToken() },
    body: JSON.stringify({ nodes: nodeIds }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  return ((data as { edges?: OntologyEdge[] }).edges ?? []);
}

/**
 * Los nodos dibujados, con los nombres de ahora.
 *
 * Cambiar "Mostrar como" cambia el texto de cada nodo y de cada arista de
 * propiedad, y los nombres los resuelve el gateway. Esto le pide el mismo
 * lienzo con los nombres nuevos; `relabelGraph` los pasa al que esta dibujado.
 *
 * Va por POST aunque sea una lectura, como el cierre: la lista no entra en una
 * URL.
 */
export async function fetchRelabeledGraph(
  projectId: number,
  nodeIds: string[],
): Promise<OntologyGraph> {
  // POST por lo mismo que la clausura: necesita el token CSRF.
  const response = await request(`${API_BASE_URL}/api/editor/${projectId}/graph/nodes/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRFToken": await ensureCsrfToken() },
    body: JSON.stringify({ nodes: nodeIds }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }

  return data as OntologyGraph;
}

/**
 * El grafo con los textos de `fresh`, y todo lo demas como estaba.
 *
 * Solo cambia los nombres: los nodos, las aristas y sus ids son los mismos en
 * cualquier modo, asi que nada se mueve ni se duplica. Lo que `fresh` no trae
 * —un literal, una arista que ya no esta— queda con su texto.
 */
export function relabelGraph(graph: OntologyGraph, fresh: OntologyGraph): OntologyGraph {
  const nodeNames = new Map(fresh.nodes.map((node) => [node.id, node.label]));
  const edgeNames = new Map(fresh.edges.map((edge) => [edge.id, edge.label]));

  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const label = nodeNames.get(node.id);
      return label === undefined || label === node.label ? node : { ...node, label };
    }),
    edges: graph.edges.map((edge) => {
      const label = edgeNames.get(edge.id);
      return label === undefined || label === edge.label ? edge : { ...edge, label };
    }),
  };
}

/**
 * El lienzo puesto al dia con la ontologia, sin mover lo que sigue estando.
 *
 * Es lo que se hace cuando otra persona cambia la ontologia mientras se mira el
 * grafo: los nodos que ya no existen se van, los que siguen toman su nombre y
 * su cuenta de vecinos de ahora, y las aristas son las de ahora entre lo que
 * queda. Los ids no cambian, asi que el motor no recoloca nada.
 *
 * Los literales no tienen IRI y el gateway no los siembra (`fresh` no los
 * trae): uno sigue mientras alguna arista de ahora lo una a lo dibujado.
 *
 * Lo que entro al lienzo mientras se pedia —se expandio un nodo en el medio—
 * no se pudo comprobar y queda como estaba, con sus aristas.
 *
 * `revive` son nodos que un refresco anterior saco porque dejaron de existir:
 * si `fresh` los trae, existen otra vez —se descarto lo no guardado, se
 * restauro un guardado— y vuelven al lienzo.
 *
 * @param graph el lienzo de ahora.
 * @param asked los ids que habia cuando se pidio.
 * @param fresh lo que devolvio `fetchRelabeledGraph` para esos ids.
 * @param closure lo que devolvio `fetchGraphClosure` para esos ids.
 * @param revive los nodos sacados antes que tambien se pidieron.
 */
export function refreshGraph(
  graph: OntologyGraph,
  asked: Set<string>,
  fresh: OntologyGraph,
  closure: OntologyEdge[],
  revive: Set<string> = new Set(),
): OntologyGraph {
  const freshNodes = new Map(fresh.nodes.map((node) => [node.id, node]));
  const currentEdges = new Map<string, OntologyEdge>();
  for (const edge of [...fresh.edges, ...closure]) currentEdges.set(edge.id, edge);

  const touched = new Set<string>();
  for (const edge of currentEdges.values()) {
    touched.add(edge.source);
    touched.add(edge.target);
  }

  const nodes = graph.nodes.flatMap((node) => {
    if (!asked.has(node.id)) return [node];
    if (node.iri) {
      // Entero y no mezclado: lo que dejo de ser (una clase que ya no es
      // definida) no viene en la respuesta, y mezclando quedaba lo de antes. La
      // posicion no viaja en el nodo: el motor la guarda aparte por id.
      const current = freshNodes.get(node.id);
      return current ? [current] : [];
    }
    return touched.has(node.id) ? [node] : [];
  });
  // Los que vuelven: existen otra vez y no estaban dibujados.
  const drawn = new Set(nodes.map((node) => node.id));
  for (const id of revive) {
    const back = freshNodes.get(id);
    if (back && !drawn.has(id)) nodes.push(back);
  }
  const kept = new Set(nodes.map((node) => node.id));

  const edges = [...currentEdges.values()].filter(
    (edge) => kept.has(edge.source) && kept.has(edge.target),
  );
  const known = new Set(edges.map((edge) => edge.id));
  for (const edge of graph.edges) {
    const unchecked = !asked.has(edge.source) || !asked.has(edge.target);
    if (unchecked && !known.has(edge.id) && kept.has(edge.source) && kept.has(edge.target)) {
      edges.push(edge);
    }
  }

  return {
    ...graph,
    ontology_iri: fresh.ontology_iri || graph.ontology_iri,
    ontology_name: fresh.ontology_name || graph.ontology_name,
    nodes,
    edges,
  };
}

/** Suma al grafo las aristas que no tenia, dejando los nodos como estaban. */
export function mergeEdges(graph: OntologyGraph, edges: OntologyEdge[]): OntologyGraph {
  const known = new Set(graph.edges.map((edge) => edge.id));
  const fresh = edges.filter((edge) => !known.has(edge.id));

  return fresh.length === 0 ? graph : { ...graph, edges: [...graph.edges, ...fresh] };
}

/**
 * De que nodo cuelga cada uno de los que acaban de entrar al lienzo.
 *
 * Es lo que decide donde aparece el boton de retraer. No alcanza con atribuir
 * todo al nodo que se pidio: una busqueda trae el vecindario de una clase, y
 * colgarlo de ella dejaba el boton en el lugar equivocado —parado en una hoja,
 * ofreciendo llevarse a su padre—. Aca cada nodo cuelga del que lo alcanza
 * primero recorriendo desde lo que ya estaba dibujado, que es como se lee.
 *
 * @param known nodos que ya estaban: no cuelgan de nadie, y son de donde
 *        arranca el recorrido, asi que lo nuevo que se les pega queda
 *        atribuido a ellos.
 * @param preferred se recorren antes que el resto, para que lo que se pidio
 *        gane frente a otro nodo que tambien toque a lo nuevo. Uno que no
 *        estuviera dibujado queda sin padre solo si nadie lo alcanza: es lo que
 *        sostiene a una busqueda que cae lejos de lo ya dibujado.
 */
export function attributeNewNodes(
  merged: OntologyGraph,
  known: Set<string>,
  preferred: string[],
): Map<string, string> {
  const adjacency = new Map<string, string[]>();
  const note = (first: string, second: string) => {
    const list = adjacency.get(first);
    if (list) {
      list.push(second);
    } else {
      adjacency.set(first, [second]);
    }
  };
  for (const edge of merged.edges) {
    note(edge.source, edge.target);
    note(edge.target, edge.source);
  }

  const parents = new Map<string, string>();
  const visited = new Set<string>(known);

  const walk = (queue: string[]) => {
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const neighbor of adjacency.get(current) ?? []) {
        if (visited.has(neighbor)) {
          continue;
        }
        visited.add(neighbor);
        parents.set(neighbor, current);
        queue.push(neighbor);
      }
    }
  };

  // Primero desde lo dibujado, empezando por lo que se pidio.
  walk([...preferred.filter((id) => known.has(id)), ...known]);

  // Lo que se pidio y quedo suelto —una busqueda lejos de lo dibujado— pasa a
  // ser el origen de su propio vecindario. Sin padre: para sacarlo esta
  // "quitar del lienzo".
  for (const id of preferred) {
    if (!visited.has(id)) {
      visited.add(id);
      walk([id]);
    }
  }

  return parents;
}

/**
 * Entidades por las que se puede empezar a explorar.
 *
 * El grafo abre vacio: buscar es la unica forma de llegar a una clase entre
 * decenas de miles. Devuelve lista vacia si el backend no responde, para que el
 * buscador no rompa la pantalla.
 */
export async function searchGraphEntities(
  projectId: number,
  query: string,
): Promise<GraphEntity[]> {
  const text = query.trim();
  if (!text) {
    return [];
  }

  const params = new URLSearchParams({ q: text });

  try {
    const response = await fetch(
      `${API_BASE_URL}/api/editor/${projectId}/graph/search/?${params}`,
      { credentials: "include" },
    );
    if (!response.ok) {
      return [];
    }
    const data = (await response.json()) as { results?: GraphEntity[] };
    return data.results ?? [];
  } catch {
    return [];
  }
}

/** Una clase del navegador lateral, con lo justo para dibujar una rama. */
export type GraphClassNode = {
  id: string;
  iri: string;
  label: string;
  has_children: boolean;
  /**
   * Si cuelga de su padre por su definicion y no por un `SubClassOf` escrito.
   *
   * Lo marca el arbol, igual que el del editor: no es la misma relacion que un
   * axioma, y no hay nada que se pueda borrar detras de ella.
   */
  derived?: boolean;
};

/** Un nivel del arbol, con cuanto quedo sin listar. */
export type GraphClassLevel = {
  classes: GraphClassNode[];
  /** Cuantas hijas directas tiene el padre en total. */
  total: number;
  /** true si el nivel vino recortado y hay mas de las que llegaron. */
  truncated: boolean;
  /** Mensaje del backend, cuando el nivel no se pudo traer. */
  error?: string;
};

/**
 * Un nivel del arbol de clases.
 *
 * Sin `parent` devuelve las raices; con `parent`, sus hijas directas. Se pide
 * de a un nivel: el arbol del editor manda las 38.000 clases de golpe, y aca
 * solo hace falta la rama que se esta mirando.
 *
 * El nivel puede venir recortado —una jerarquia plana tiene miles de hijas
 * colgando del mismo padre—, y por eso el total viaja aparte.
 */
export async function fetchGraphClasses(
  projectId: number,
  parent?: string,
): Promise<GraphClassLevel> {
  const params = parent ? `?${new URLSearchParams({ parent })}` : "";
  const emptyLevel = { classes: [], total: 0, truncated: false };

  try {
    const response = await fetch(
      `${API_BASE_URL}/api/editor/${projectId}/graph/classes/${params}`,
      { credentials: "include" },
    );
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      // Se devuelve el motivo en vez de una lista vacia: sin esto, un gateway
      // caido se leia en el panel como "esta clase no tiene hijas".
      return { ...emptyLevel, error: failureMessage(data, response.status) };
    }

    return { ...emptyLevel, ...(data as Partial<GraphClassLevel>) };
  } catch {
    return { ...emptyLevel, error: connectionLostMessage() };
  }
}

/**
 * Cuantos vecinos de cada nodo no estan dibujados.
 *
 * Se calcula sobre el grafo completo: el total que informa el backend menos los
 * vecinos que ya tiene en el lienzo. Derivarlo evita el problema de mantener un
 * contador a mano, que quedaba desactualizado en cada camino nuevo que sumara
 * nodos.
 */
export function pendingByNode(graph: OntologyGraph): Map<string, number> {
  const drawn = new Map<string, Set<string>>();

  for (const edge of graph.edges) {
    if (!drawn.has(edge.source)) drawn.set(edge.source, new Set());
    if (!drawn.has(edge.target)) drawn.set(edge.target, new Set());
    drawn.get(edge.source)!.add(edge.target);
    drawn.get(edge.target)!.add(edge.source);
  }

  const pending = new Map<string, number>();
  for (const node of graph.nodes) {
    const total = node.neighbor_count ?? 0;
    const neighbors = drawn.get(node.id)?.size ?? 0;
    pending.set(node.id, Math.max(total - neighbors, 0));
  }
  return pending;
}

/**
 * Las raices nuevas que entran al lienzo cuando la ontologia cambia.
 *
 * Solo si el lienzo mostraba las raices: todas las de antes que siguen siendo
 * raiz estan dibujadas, que es como queda al abrir por las clases principales.
 * Un lienzo armado alrededor de otra cosa no se llena de clases que nadie
 * pidio, y una raiz que alguien saco del lienzo no vuelve sola: desde que la
 * saco, ya no estaban todas.
 *
 * Args:
 *   known: las raices de antes del cambio, o null si no se llegaron a saber.
 *   level: el primer nivel del arbol de ahora.
 *   drawn: las IRIs dibujadas.
 *
 * Returns:
 *   Las IRIs de las raices nuevas que no estan dibujadas; vacio si no corresponde
 *   agregar ninguna, o si el nivel vino recortado y no se puede saber.
 */
export function newRootsToDraw(
  known: Set<string> | null,
  level: GraphClassLevel,
  drawn: Set<string>,
): string[] {
  if (!known || level.error || level.truncated) return [];
  const roots = level.classes.map((root) => root.iri);
  const showedRoots = roots.every((iri) => !known.has(iri) || drawn.has(iri));
  if (!showedRoots) return [];
  return roots.filter((iri) => !known.has(iri) && !drawn.has(iri));
}
