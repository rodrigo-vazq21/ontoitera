package com.prgrado.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;

import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLDisjointClassesAxiom;
import org.semanticweb.owlapi.model.OWLEquivalentClassesAxiom;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLObjectPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLOntology;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Arma el grafo de la ontologia que dibuja la vista de grafo.
 *
 * Nunca devuelve la ontologia entera. Un layout de fuerzas no sostiene decenas
 * de miles de nodos —go-basic tiene 38.092 clases y 57.456 relaciones de
 * herencia—, asi que se devuelve un vecindario acotado y cada nodo viaja con su
 * `neighbor_count`: cuantos vecinos tiene en la ontologia. Restarle lo dibujado
 * es cuenta de la vista, que es la unica que sabe que hay en el lienzo.
 *
 * El recorrido usa los indices por entidad de la OWL API (subclases de X,
 * individuos de X) y no recorridos completos de axiomas: pedir el vecindario de
 * un nodo tiene que costar lo mismo en una ontologia de 100 clases que en una
 * de 50.000.
 */
final class GraphJson {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	/** Cuantos nodos se devuelven como maximo si quien llama no lo dice. */
	static final int DEFAULT_LIMIT = 150;

	/**
	 * Tope de aristas por nodo, aparte del de nodos.
	 *
	 * Un tope de nodos no alcanza: la vista redibuja la geometria de todas las
	 * aristas en cada paso de la simulacion, y unas pocas clases pueden traer
	 * miles. Medido sobre pizza, 104 nodos venian con 885 aristas, 796 de ellas
	 * disyunciones declaradas de a pares.
	 *
	 * El numero tiene que dejar pasar una jerarquia normal: molecular_function
	 * tiene 33 hijas directas, y con un tope chico las clases principales de GO
	 * aparecian recortadas a un tercio. Lo que corta son los abanicos
	 * patologicos, no una rama comun.
	 */
	static final int MAX_EDGES_PER_NODE = 40;

	/** Cuantos vecinos se listan por pedido en el menu de expandir. */
	static final int DEFAULT_NEIGHBOR_PAGE = 40;

	/**
	 * Cuantas clases entran en un nivel del arbol.
	 *
	 * Era el unico endpoint del grafo sin tope: una clase con 20.000 hijas
	 * directas mandaba las 20.000 en una respuesta —250 ms solo de armarla— y el
	 * navegador las dibujaba todas. Para ubicarse alcanza con ver el principio
	 * del nivel; para llegar a una clase puntual esta el buscador, que es lo que
	 * el panel sugiere cuando el nivel viene recortado.
	 */
	static final int MAX_TREE_CHILDREN = 200;

	/** Tope de nodos que se cierran de una vez, para acotar el trabajo. */
	static final int MAX_CLOSURE_NODES = 2000;

	/** Cuantos axiomas de una entidad se muestran en el panel. */
	static final int DEFAULT_AXIOM_PAGE = 60;

	private static final String OWL_THING = "http://www.w3.org/2002/07/owl#Thing";
	private static final String OWL_NOTHING = "http://www.w3.org/2002/07/owl#Nothing";

	/**
	 * Que parte del cupo de nodos pueden ocupar las clases raiz.
	 *
	 * Sembrar sin mirar el tope lo volvia decorativo: una ontologia con miles de
	 * clases sin superclase —un borrador plano, un import que no resolvio— las
	 * dibujaba todas. Medido, 1.000 nodos con el tope puesto en 150.
	 *
	 * Pero sembrar hasta el tope tampoco sirve: deja un lienzo de circulos
	 * sueltos, sin una sola arista. Reservando el resto para lo que cuelga de
	 * ellas, la pantalla abre mostrando jerarquia, que es a lo que se viene.
	 */
	static final double SEED_SHARE = 0.4;

	/** Clase de utilidades: no se instancia. */
	private GraphJson() {
	}

	/**
	 * Vecindario inicial.
	 *
	 * @param rootIri desde donde arrancar; vacio arranca por las clases raiz.
	 * @param limit   tope de nodos.
	 * @param rendering como nombra quien mira.
	 */
	static String graph(ProjectOntology project, String rootIri, int limit,
			EntityRendering rendering) {
		Builder builder = new Builder(project, limit, rendering);

		if (rootIri != null && !rootIri.isBlank()) {
			builder.seed(rootIri);
			// Con una entidad elegida se abre su vecindario: mostrarla sola no
			// dice nada, y lo que se vino a ver es con que se relaciona.
			builder.expandSeeds();
		} else {
			// Sin entidad elegida se abre solo el primer nivel: las clases del
			// primer nivel del arbol, sin sus hijos. Cada una llega con su cuenta
			// de vecinos, asi que se ve por donde hay para seguir y se decide a
			// mano.
			//
			// Abrirlas tambien a ellas llenaba el lienzo de entrada con nodos que
			// nadie pidio, y sobre una ontologia con muchas raices el cupo se
			// gastaba antes de mostrar todas.
			//
			// Es el mismo primer nivel que muestra el arbol, y no las clases sin
			// `SubClassOf`: una clase definida como `PizzaItaliana EquivalentTo
			// Pizza and (...)` no es principal —cuelga de Pizza—, y sembrarla
			// gastaba cupo dibujandola suelta mientras el arbol, al lado, la
			// mostraba adentro de una rama.
			builder.seedAll(project.getToldRootClasses());
		}

		return builder.write();
	}

	/**
	 * Un salto alrededor de un nodo, para el "expandir" del panel de detalle.
	 *
	 * Devuelve tambien el nodo pedido: la vista fusiona el subgrafo con lo que
	 * ya tenia y descarta los repetidos, y `next_offset` para pedir el tramo
	 * que sigue.
	 */
	static String neighbors(ProjectOntology project, String nodeIri, int limit, int offset,
			EntityRendering rendering) {
		Builder builder = new Builder(project, limit, rendering);
		builder.seed(nodeIri);
		builder.nextOffset = builder.expandOne(nodeIri, offset);
		return builder.write();
	}

	/**
	 * Los axiomas en los que participa una entidad, en Manchester.
	 *
	 * El grafo es una proyeccion: la arista `InterestingPizza -> Pizza` sale de
	 * `EquivalentTo Pizza and (hasTopping min 3)`, y con solo mirar el dibujo no
	 * hay forma de saberlo. Esto pone al lado la fuente de la que salio.
	 */
	static String entityAxioms(ProjectOntology project, String iri, int limit,
			EntityRendering rendering) {
		int cap = limit > 0 ? limit : DEFAULT_AXIOM_PAGE;
		List<String> axioms = project.getEntityAxioms(iri, cap + 1, rendering);

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("node", iri);
		// Se pidio uno de mas para saber si quedaron afuera sin contarlos todos.
		payload.put("truncated", axioms.size() > cap);
		payload.put("axioms", axioms.size() > cap ? axioms.subList(0, cap) : axioms);

		try {
			return MAPPER.writeValueAsString(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Todas las aristas que existen entre los nodos dados.
	 *
	 * El lienzo se arma de a pedazos y cada respuesta trae el vecindario de un
	 * solo nodo, asi que las relaciones ENTRE esos pedazos no viajan en ninguna:
	 * un nodo podia quedar suelto en el dibujo aunque en la ontologia colgara de
	 * algo que ya estaba en pantalla. En pizza, las disjuntas de Sorvete son
	 * ademas hermanas suyas bajo Food, y esa herencia no aparecia por ningun
	 * lado. Esto completa lo que falta.
	 */
	static String closure(ProjectOntology project, List<String> iris, EntityRendering rendering) {
		Builder builder = new Builder(project, Integer.MAX_VALUE, rendering);
		return builder.writeClosure(iris == null ? List.of() : iris);
	}

	/**
	 * El grafo formado por esos nodos y las relaciones entre ellos.
	 *
	 * Es lo que hace falta para abrir una vista guardada: se guardan las IRIs
	 * que estaban en el lienzo y las aristas se reconstruyen aca. Una lista de
	 * expansiones, en cambio, se rompe apenas alguien reorganiza la jerarquia.
	 *
	 * Las IRIs que la ontologia ya no conoce se ignoran. Fallar dejaria
	 * inservible cualquier vista guardada en cuanto se borra una clase, que es
	 * justo lo que se hace todo el tiempo.
	 *
	 * @param project la ontologia del proyecto.
	 * @param iris los nodos de la vista.
	 * @param rendering como nombra quien mira.
	 * @return el grafo en JSON, con cada nodo y su cuenta de vecinos para poder
	 *         seguir expandiendo desde ahi.
	 */
	static String forNodes(ProjectOntology project, List<String> iris, EntityRendering rendering) {
		Builder builder = new Builder(project, Integer.MAX_VALUE, rendering);
		builder.seedAll(iris == null ? List.of() : iris);
		builder.closeEdgesAmongDrawn();
		return builder.write();
	}

	/**
	 * Los vecinos de un nodo, listados para elegir cual traer.
	 *
	 * Expandir trae el vecindario entero, que en una clase con cuarenta hijas es
	 * mas de lo que uno queria mirar. Esto es el menu: cada vecino viaja con su
	 * nodo y sus aristas ya armados, asi que traer el elegido no necesita otro
	 * pedido.
	 *
	 * Agrupado por vecino y no por arista: dos clases pueden estar unidas por
	 * mas de una relacion y del otro lado se dibuja un solo nodo. Por eso el
	 * `offset` de aca cuenta vecinos, y no es el mismo que el de expandir.
	 */
	static String neighborList(ProjectOntology project, String nodeIri, int limit, int offset,
			EntityRendering rendering) {
		Builder builder = new Builder(project, Integer.MAX_VALUE, rendering);
		return builder.writeNeighborList(nodeIri, limit > 0 ? limit : DEFAULT_NEIGHBOR_PAGE,
				Math.max(offset, 0));
	}

	/**
	 * Entidades que coinciden con la busqueda.
	 *
	 * La pantalla del grafo abre vacia y se arranca eligiendo por donde: sin
	 * esto no habria forma de llegar a una clase entre 38.000. Se compara contra
	 * el nombre visible y contra el final de la IRI, sin distinguir mayusculas,
	 * y las coincidencias que empiezan con lo buscado van primero.
	 *
	 * El nombre visible es el de quien busca: con la pizza en portugues,
	 * "quatro" tiene que encontrar QuattroFormaggi.
	 */
	static String search(ProjectOntology project, String query, int limit,
			EntityRendering rendering) {
		String needle = query == null ? "" : query.trim().toLowerCase();
		int cap = limit > 0 ? limit : 20;

		List<Map<String, Object>> prefixMatches = new ArrayList<>();
		List<Map<String, Object>> substringMatches = new ArrayList<>();

		if (!needle.isEmpty()) {
			for (String[] entry : project.getEntityIndex(rendering)) {
				// Ya en minusculas desde el indice: bajarlas aca asignaba dos
				// String por entidad y por tecleo. Medido sobre 20.000 clases,
				// un termino que no encabeza ningun nombre costaba 233 ms.
				String name = entry[3];
				String tail = entry[4];

				boolean atStart = name.startsWith(needle) || tail.startsWith(needle);
				if (!atStart && !name.contains(needle) && !tail.contains(needle)) {
					continue;
				}

				if (atStart) {
					prefixMatches.add(entityItem(entry));
					if (prefixMatches.size() >= cap) {
						break;
					}
				} else if (substringMatches.size() < cap) {
					// Se deja de acumular al llenarse, pero se sigue recorriendo:
					// mas adelante puede haber una coincidencia por prefijo, y esa
					// va primero. Antes se guardaban las miles que sobraban para
					// despues quedarse con veinte.
					substringMatches.add(entityItem(entry));
				}
			}
		}

		List<Map<String, Object>> results = new ArrayList<>(prefixMatches);
		for (Map<String, Object> other : substringMatches) {
			if (results.size() >= cap) {
				break;
			}
			results.add(other);
		}

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("results", results);
		return write(payload);
	}

	/**
	 * Un nivel del arbol de clases, para el navegador de la pantalla de grafo.
	 *
	 * Sin `parent` devuelve las clases del primer nivel; con `parent`, sus hijas
	 * directas. Se piden de a un nivel a proposito: el arbol del editor manda
	 * las 38.000 clases de golpe, y aca solo hace falta lo que se esta mirando.
	 *
	 * La jerarquia es la misma que muestra el editor —`toldHierarchy`—, que no
	 * es la de los axiomas `SubClassOf`: suma la herencia que vive adentro de
	 * una equivalencia. Sin eso, una clase definida como
	 * `PizzaItaliana EquivalentTo Pizza and (...)` aparecia como raiz en esta
	 * pantalla y colgando de `Pizza` en la otra, siendo la misma ontologia. Las
	 * obsoletas las saltea el propio indice, en todos los niveles.
	 *
	 * Cada entrada dice si tiene hijas, para que la vista sepa si dibujar la
	 * flecha de abrir sin tener que pedir el nivel siguiente, y si cuelga de su
	 * padre por una definicion (`derived`), que es lo que el arbol marca.
	 *
	 * Cada clase va con su nombre en el modo de quien mira, y el nivel se ordena
	 * por ese nombre antes de cortarlo: es el orden en que se lee, y decide cuales
	 * entran cuando el nivel no entra entero.
	 *
	 * El nivel viene acotado a `MAX_TREE_CHILDREN`, con el total aparte: una
	 * jerarquia plana puede tener miles de hijas colgando del mismo padre.
	 */
	static String classTree(ProjectOntology project, String parentIri, EntityRendering rendering) {
		boolean atRoot = parentIri == null || parentIri.isBlank();
		List<String> children = atRoot
				? project.getToldRootClasses()
				: project.getToldSubclassesOf(parentIri);

		// El nombre de cada una se resuelve una vez, fuera del comparador: adentro
		// se pediria O(n log n) veces, y cada pedido recorre sus anotaciones.
		Map<String, String> names = new LinkedHashMap<>();
		for (String iri : children) {
			names.put(iri, rendering.nameOf(iri));
		}
		List<String> sorted = new ArrayList<>(children);
		sorted.sort(java.util.Comparator
				.comparing((String iri) -> names.get(iri), String.CASE_INSENSITIVE_ORDER)
				.thenComparing(java.util.Comparator.naturalOrder()));

		List<Map<String, Object>> items = new ArrayList<>();
		for (String iri : sorted) {
			if (items.size() >= MAX_TREE_CHILDREN) {
				break;
			}
			Map<String, Object> item = new LinkedHashMap<>();
			item.put("id", iri);
			item.put("iri", iri);
			item.put("label", names.get(iri));
			item.put("has_children", !project.getToldSubclassesOf(iri).isEmpty());
			if (!atRoot && project.isDerivedEdge(parentIri, iri)) {
				item.put("derived", true);
			}
			items.add(item);
		}

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("parent", parentIri == null ? "" : parentIri);
		// El total va aparte de lo que se manda: el panel avisa cuantas quedaron
		// sin listar en vez de mentir que el nivel termina ahi.
		payload.put("total", children.size());
		payload.put("truncated", children.size() > items.size());
		payload.put("classes", items);
		return write(payload);
	}

	/**
	 * Una entidad con la forma que espera el buscador.
	 *
	 * El nombre ya viene del indice, resuelto en el modo de quien busca: es el
	 * mismo con que el lienzo y el arbol nombran a esa entidad al lado.
	 *
	 * @param entry la fila del indice: IRI, nombre, tipo y las dos formas en
	 *     minusculas con las que se busco.
	 * @return el mapa listo para serializar.
	 */
	private static Map<String, Object> entityItem(String[] entry) {
		Map<String, Object> item = new LinkedHashMap<>();
		item.put("id", entry[0]);
		item.put("iri", entry[0]);
		item.put("label", entry[1]);
		item.put("kind", entry[2]);
		return item;
	}

	/** Serializa, o devuelve el protocolo de error que Django ya entiende. */
	private static String write(Object payload) {
		try {
			return MAPPER.writeValueAsString(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	// ------------------------------------------------------------------
	// Construccion
	// ------------------------------------------------------------------

	/** Acumula nodos y aristas sin repetir, hasta llegar al tope. */
	private static final class Builder {

		private final ProjectOntology project;
		private final OWLOntology ontology;
		private final int limit;
		/** Como nombra quien mira: los nodos y las aristas de propiedad. */
		private final EntityRendering rendering;

		private final Map<String, Map<String, Object>> nodes = new LinkedHashMap<>();
		private final Map<String, Map<String, Object>> edges = new LinkedHashMap<>();
		private final Deque<String> pending = new ArrayDeque<>();
		private final Set<String> expanded = new LinkedHashSet<>();
		/** Nodos que quedaron con vecinos sin traer. */
		private final Set<String> incomplete = new LinkedHashSet<>();
		/** Si quedaron clases raiz sin sembrar por el tope. */
		private boolean truncatedWhileSeeding;
		/** Aristas ya emitidas por cada nodo que se expandio. */
		private final Map<String, Integer> edgesPerNode = new LinkedHashMap<>();
		/**
		 * Vecinos ya calculados en este pedido.
		 *
		 * La misma lista se pedia hasta tres veces por nodo —al expandirlo, y otra
		 * vez por cada uno al contar `neighbor_count` en la salida—, y armarla
		 * recorre todas las subclases: en una clase con 20.000 hijas eso son
		 * 20.000 elementos por vuelta. Guardarla es seguro porque la ontologia no
		 * puede cambiar mientras dura el pedido: entra bajo el candado.
		 */
		private final Map<String, List<Neighbor>> neighborCache = new LinkedHashMap<>();
		/** Valor de cada literal por dibujar, que no sale de la ontologia. */
		private final Map<String, String> literals = new LinkedHashMap<>();
		/** Nodos con los que arranco el recorrido, en orden. */
		private final List<String> seeds = new ArrayList<>();
		/**
		 * Desde donde sigue el proximo tramo, cuando se expandio un solo nodo.
		 *
		 * Lo lleva el backend porque es el que corta: el cliente contaba los
		 * nodos nuevos de la respuesta, y como dos aristas pueden llegar al
		 * mismo vecino, ese numero es menor que lo recorrido y el pedido
		 * siguiente se salteaba vecinos que nunca aparecian.
		 */
		private Integer nextOffset;

		Builder(ProjectOntology project, int limit, EntityRendering rendering) {
			this.project = project;
			this.ontology = project.ontology();
			this.limit = limit > 0 ? limit : DEFAULT_LIMIT;
			this.rendering = rendering;
		}

		/**
		 * Si el grafo ya llego al tope de nodos que se pidio.
		 *
		 * El grafo se dibuja acotado: una ontologia entera no entra en pantalla
		 * ni se entiende. Se parte de una entidad y se expande a pedido.
		 *
		 * @return true si no entran mas nodos.
		 */
		boolean isFull() {
			return nodes.size() >= limit;
		}

		/** Agrega el nodo si se lo conoce, y lo encola para expandir. */
		void seed(String iri) {
			if (ontology == null || iri == null || iri.isBlank()) {
				return;
			}
			if (addResource(iri)) {
				seeds.add(iri);
				enqueue(iri);
			}
		}

		/**
		 * Siembra las clases raiz sin pasarse del cupo que les toca.
		 *
		 * `seed` agrega el nodo sin consultar el tope —lo consultan `conectar` y
		 * `expandSeeds`, que son los que recorren—, asi que el corte va aca.
		 */
		void seedAll(List<String> iris) {
			int quota = Math.max(1, (int) (limit * SEED_SHARE));
			for (String iri : iris) {
				if (nodes.size() >= quota) {
					truncatedWhileSeeding = true;
					break;
				}
				seed(iri);
			}
		}

		/**
		 * Expande solo las semillas, no lo que aparezca.
		 *
		 * Los vecinos quedan dibujados pero sin recorrer, y por eso marcados
		 * como expandibles: es el usuario el que decide por donde seguir.
		 */
		void expandSeeds() {
			for (String iri : seeds) {
				if (isFull()) {
					break;
				}
				expandOne(iri);
			}
		}

		/**
		 * Cuantos vecinos tiene el nodo en la ontologia, en total.
		 *
		 * A proposito no se descuenta lo que va en esta respuesta: el cliente
		 * sabe que tiene dibujado y saca la cuenta solo. Devolver "los que
		 * faltan" era incorrecto en cuanto la respuesta se fusionaba con un
		 * lienzo que ya tenia algunos: cada subgrafo se calculaba contra si
		 * mismo y no contra el grafo completo.
		 */
		private int totalNeighbors(String iri) {
			List<Neighbor> neighbors = neighborsOf(iri);

			// Vecinos distintos y no aristas: dos clases pueden estar unidas por
			// mas de una relacion y del otro lado se dibuja un solo nodo. Contando
			// aristas, al que las tuviera nunca se le vaciaba el contador.
			Set<String> distinct = new LinkedHashSet<>();
			for (Neighbor neighbor : neighbors) {
				distinct.add(neighbor.source().equals(iri) ? neighbor.target() : neighbor.source());
			}
			distinct.remove(iri);
			return distinct.size();
		}

		/**
		 * Los vecinos de `iri`, sean de clase o de individuo, calculados una vez.
		 *
		 * Un literal no tiene vecinos propios: la arista que lo trae la emite el
		 * individuo del que cuelga.
		 */
		private List<Neighbor> neighborsOf(String iri) {
			List<Neighbor> cached = neighborCache.get(iri);
			if (cached != null) {
				return cached;
			}

			List<Neighbor> computed;
			if (ontology == null) {
				computed = List.of();
			} else if (isClass(iri)) {
				computed = classNeighbors(iri);
			} else if (isIndividual(iri)) {
				computed = individualNeighbors(iri);
			} else {
				computed = List.of();
			}

			neighborCache.put(iri, computed);
			return computed;
		}

		/**
		 * Saca los vecinos que no se dibujan.
		 *
		 * owl:Thing y owl:Nothing no dicen nada de nadie: toda clase es subclase
		 * de Thing, asi que dibujarlo es poner un nodo del que cuelga la
		 * ontologia entera. Ya quedaban afuera de las clases raiz, del arbol y
		 * del buscador; el recorrido de vecinos era el unico que los dejaba
		 * entrar, y encima sin que nadie los pidiera: una cardinalidad sin
		 * calificar —`hasTopping min 3`— es, para la OWL API, `hasTopping min 3
		 * owl:Thing`, y de ahi salia una arista.
		 *
		 * Se sacan de la lista y no solo del dibujo porque el contador de
		 * vecinos sale de aca: contar uno que no se dibuja deja un pendiente que
		 * no se puede traer nunca.
		 */
		private List<Neighbor> drawable(String iri, List<Neighbor> neighbors) {
			List<Neighbor> kept = new ArrayList<>();
			for (Neighbor neighbor : neighbors) {
				String other = neighbor.source().equals(iri) ? neighbor.target() : neighbor.source();
				// De owl:Thing solo pasan las restricciones. `hasTopping min 3`
				// dice algo aunque el relleno sea "cualquier cosa", y si no se
				// dibuja no queda rastro de esa cardinalidad en el lienzo. La
				// herencia y los tipos, en cambio, apuntan todos ahi: serian
				// tantas aristas como clases tenga la ontologia.
				if (!isUniversal(other) || "object_property".equals(neighbor.kind())) {
					kept.add(neighbor);
				}
			}
			return kept;
		}

		/** Trae los vecinos directos de `iri`. */
		void expandOne(String iri) {
			expandOne(iri, 0);
		}

		/**
		 * Trae los vecinos directos de `iri`, salteando los primeros `offset`.
		 *
		 * El desplazamiento es lo que hace que un nodo con cientos de vecinos se
		 * pueda recorrer entero: cada pedido trae el tramo siguiente. El orden es
		 * estable porque las consultas a la OWL API vienen ordenadas, asi que dos
		 * tramos consecutivos no se pisan ni se saltean nada.
		 *
		 * @return el indice donde arranca el tramo siguiente.
		 */
		int expandOne(String iri, int offset) {
			pending.remove(iri);
			int from = Math.max(offset, 0);
			if (ontology == null || !expanded.add(iri)) {
				return from;
			}

			List<Neighbor> neighbors = neighborsOf(iri);

			int i = from;
			for (; i < neighbors.size(); i++) {
				if (!connect(iri, neighbors.get(i))) {
					// El que no entro queda para el pedido siguiente.
					break;
				}
			}
			return i;
		}

		// --- clases ---

		/**
		 * Una arista por dibujar, antes de decidir si entra.
		 *
		 * `key` es lo que la identifica entre las mismas dos puntas: la
		 * relacion, o la propiedad con su cuantificador. Va aparte del texto
		 * porque el texto depende de quien mira y el id no puede: la misma
		 * arista tiene que ser la misma en el lienzo antes y despues de cambiar
		 * "Mostrar como", o se dibujaria dos veces.
		 */
		private record Neighbor(String source, String target, String label, String kind,
				String propertyIri, String key) {

			/** Una relacion estructural: herencia, tipo, equivalencia o disyuncion. */
			Neighbor(String source, String target, String label, String kind) {
				this(source, target, label, kind, null, label);
			}
		}

		/**
		 * La arista de una restriccion: la propiedad en el modo de quien mira y
		 * el conector Manchester, `hasTopping some`.
		 */
		private Neighbor restrictionEdge(String source, String target,
				ProjectOntology.Restriction restriction) {
			String label = rendering.nameOf(restriction.property()) + " " + restriction.quantifier();
			return new Neighbor(source, target, label, "object_property", restriction.property(),
					restriction.property() + " " + restriction.quantifier());
		}

		/**
		 * Todos los vecinos de una clase, en orden estable.
		 *
		 * Se arma la lista completa aunque despues se corte: es lo que permite
		 * saber cuantos son y traer el tramo siguiente en el pedido que viene.
		 * Son consultas a indices por entidad, asi que armarla es barato.
		 */
		private List<Neighbor> classNeighbors(String iri) {
			// owl:Thing se dibuja si una restriccion lo apunta, pero no se
			// recorre: toda clase es subclase suya y todo individuo es de su
			// tipo, asi que expandirlo seria traer la ontologia entera.
			if (isUniversal(iri)) {
				return List.of();
			}

			List<Neighbor> neighbors = new ArrayList<>();

			// Hijo -> padre, que es la direccion en la que se lee la herencia.
			List<String> parents = project.getSuperclassesOf(iri);
			List<String> children = project.getSubclassesOf(iri);
			for (String parent : parents) {
				neighbors.add(new Neighbor(iri, parent, "subClassOf", "subclass_of"));
			}
			for (String child : children) {
				neighbors.add(new Neighbor(child, iri, "subClassOf", "subclass_of"));
			}

			// La herencia de una clase definida no esta escrita como axioma: vive
			// adentro de la equivalencia. `InterestingPizza EquivalentTo Pizza and
			// (hasTopping min 3)` no declara ninguna superclase, pero dice que es
			// una Pizza igual, y sin esto la clase quedaba sin una sola conexion.
			// Se descartan las repetidas por si ademas esta el axioma suelto.
			for (String parent : project.getSuperclassesInExpression(iri)) {
				if (!parents.contains(parent)) {
					neighbors.add(new Neighbor(iri, parent, "subClassOf", "subclass_of"));
				}
			}
			for (String child : project.getSubclassesInExpression(iri)) {
				if (!children.contains(child)) {
					neighbors.add(new Neighbor(child, iri, "subClassOf", "subclass_of"));
				}
			}
			for (String individual : project.getIndividualsOfClass(iri)) {
				neighbors.add(new Neighbor(individual, iri, "type", "instance_of"));
			}

			// Solo las binarias. Un DisjointClasses de N miembros no son N-1
			// aristas por clase: en pizza, una sola declaracion de ese tipo
			// generaba 796 aristas sobre un grafo de 885, y tapaba la herencia.
			OWLClass owlClass = owlClass(iri);
			for (OWLEquivalentClassesAxiom axiom : ProjectOntology.inClosure(ontology, member -> member.getEquivalentClassesAxioms(owlClass))) {
				String other = theOtherOne(axiom.getNamedClasses(), owlClass);
				if (other != null) {
					neighbors.add(new Neighbor(iri, other, "equivalentClass", "equivalent_class"));
				}
			}
			for (OWLDisjointClassesAxiom axiom : ProjectOntology.inClosure(ontology, member -> member.getDisjointClassesAxioms(owlClass))) {
				String other = theOtherOne(axiom.getClassesInSignature(), owlClass);
				if (other != null) {
					neighbors.add(new Neighbor(iri, other, "disjointWith", "disjoint_with"));
				}
			}

			// Las restricciones, que son la relacion de dominio que uno viene a
			// mirar: en GO `part_of`, en pizza `hasTopping`. Sin ellas el grafo
			// mostraba solo el esqueleto de herencia, y la clase del otro lado no
			// solo no se dibujaba: no habia forma de llegar a ella, porque
			// tampoco figuraba en el contador de vecinos.
			//
			// Van en los dos sentidos para que expandir desde cualquiera de los
			// dos extremos alcance al otro. Las repetidas las descarta `addEdge`,
			// que deduplica por identificador.
			for (ProjectOntology.Restriction restriction : project.getRestrictionsFrom(iri)) {
				neighbors.add(restrictionEdge(iri, restriction.filler(), restriction));
			}
			for (ProjectOntology.Restriction restriction : project.getRestrictionsTo(iri)) {
				neighbors.add(restrictionEdge(restriction.subject(), iri, restriction));
			}

			return drawable(iri, neighbors);
		}

		// --- individuos ---

		/**
		 * Todos los vecinos de un individuo, en orden estable.
		 *
		 * Los literales se materializan como nodo para poder mostrar los
		 * atributos dentro del mismo grafo; no son recursos de la ontologia, asi
		 * que su identificador se arma con el sujeto, la propiedad y el valor.
		 */
		private List<Neighbor> individualNeighbors(String iri) {
			List<Neighbor> neighbors = new ArrayList<>();

			OWLNamedIndividual individual = ontology.getOWLOntologyManager()
					.getOWLDataFactory().getOWLNamedIndividual(IRI.create(iri));

			for (OWLObjectPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getObjectPropertyAssertionAxioms(individual))) {
				if (!axiom.getObject().isNamed() || axiom.getProperty().isAnonymous()) {
					continue;
				}
				String property = axiom.getProperty().asOWLObjectProperty().getIRI().toString();
				String target = axiom.getObject().asOWLNamedIndividual().getIRI().toString();
				// En el modo de quien mira, como los nodos: en una ontologia OBO
				// la IRI de la propiedad es un codigo, y el nombre esta en la
				// etiqueta.
				neighbors.add(new Neighbor(iri, target, rendering.nameOf(property),
						"object_property", property, property));
			}

			for (OWLDataPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getDataPropertyAssertionAxioms(individual))) {
				if (axiom.getProperty().isAnonymous()) {
					continue;
				}
				String property = axiom.getProperty().asOWLDataProperty().getIRI().toString();
				String value = axiom.getObject().getLiteral();
				String literalId = "lit:" + iri + "/" + property + "/" + value;

				literals.put(literalId, value);
				neighbors.add(new Neighbor(iri, literalId, rendering.nameOf(property),
						"data_property", property, property));
			}

			return drawable(iri, neighbors);
		}

		// --- primitivas ---

		/**
		 * Agrega la arista y los extremos que falten.
		 *
		 * Hay que mirar los dos: una relacion de herencia se guarda hijo ->
		 * padre, asi que segun de cual de los dos se venga, el nuevo puede ser
		 * cualquiera. Agregar solo uno dejaba aristas apuntando a nodos que no
		 * existian.
		 *
		 * @param expandiendo nodo cuyos vecinos se estan recorriendo, para
		 *        marcarlo si algo no entro.
		 * @param neighbor la arista.
		 * @return false si algun extremo no entraba por el tope.
		 */
		private boolean connect(String expanding, Neighbor neighbor) {
			int emitted = edgesPerNode.getOrDefault(expanding, 0);
			if (emitted >= MAX_EDGES_PER_NODE) {
				incomplete.add(expanding);
				return false;
			}

			for (String endpoint : List.of(neighbor.source(), neighbor.target())) {
				if (nodes.containsKey(endpoint)) {
					continue;
				}
				if (isFull()) {
					incomplete.add(expanding);
					return false;
				}
				if (!addResource(endpoint)) {
					// No es una clase ni un individuo nombrado: no se dibuja.
					return true;
				}
				enqueue(endpoint);
			}

			int edgesBefore = edges.size();
			addEdge(neighbor);
			if (edges.size() > edgesBefore) {
				edgesPerNode.put(expanding, emitted + 1);
			}
			return true;
		}

		/**
		 * Anota una entidad para visitarla despues, si no se la vio ya.
		 *
		 * El grafo se arma con un recorrido en anchura desde la entidad de
		 * partida: se visita, se encolan sus vecinos, y se sigue hasta llenar el
		 * cupo. En anchura y no en profundidad para que lo que se dibuje sea lo
		 * mas cercano a la raiz, que es lo que la persona espera ver.
		 *
		 * @param iri la entidad a encolar.
		 */
		private void enqueue(String iri) {
			if (!expanded.contains(iri) && !pending.contains(iri)) {
				pending.add(iri);
			}
		}

		/** Agrega un nodo de recurso, deduciendo si es clase o individuo. */
		private boolean addResource(String iri) {
			if (nodes.containsKey(iri)) {
				return true;
			}
			String literal = literals.get(iri);
			if (literal != null) {
				addNode(iri, literal, "literal", null, null);
				return true;
			}
			if (isUniversal(iri)) {
				// Con su palabra reservada, que es como se lo nombra en todos lados.
				addNode(iri, OWL_THING.equals(iri) ? "owl:Thing" : "owl:Nothing",
						"class", iri, null);
				return true;
			}
			String kind = isClass(iri) ? "class" : isIndividual(iri) ? "individual" : null;
			if (kind == null) {
				return false;
			}
			addNode(iri, rendering.nameOf(iri), kind, iri, commentOf(iri));
			Map<String, Object> node = nodes.get(iri);
			if ("class".equals(kind) && isDefined(iri)) {
				node.put("defined", true);
			}
			return true;
		}

		/**
		 * Agrega un nodo al grafo, si no estaba.
		 *
		 * @param id identificador estable; para una entidad, su IRI.
		 * @param label el nombre que se dibuja adentro del circulo.
		 * @param kind que clase de cosa es, que define color y forma.
		 * @param iri la IRI, cuando el nodo representa una entidad.
		 * @param comment el rdfs:comment, para mostrarlo al pasar el mouse.
		 */
		private void addNode(String id, String label, String kind, String iri, String comment) {
			if (nodes.containsKey(id)) {
				return;
			}
			Map<String, Object> node = new LinkedHashMap<>();
			node.put("id", id);
			node.put("label", label);
			node.put("kind", kind);
			if (iri != null) {
				node.put("iri", iri);
			}
			if (comment != null && !comment.isEmpty()) {
				node.put("comment", comment);
			}
			nodes.put(id, node);
		}

		/**
		 * Agrega una arista, o devuelve la que ya estaba.
		 *
		 * El id se arma con los dos extremos, el tipo y la clave de la relacion:
		 * entre dos nodos puede haber varias relaciones, y sin eso se pisarian.
		 * No lleva el texto, que depende de quien mira.
		 *
		 * @param neighbor la arista por dibujar.
		 * @return la arista, nueva o existente.
		 */
		private Map<String, Object> addEdge(Neighbor neighbor) {
			String id = neighbor.kind() + "|" + neighbor.source() + "|" + neighbor.key()
					+ "|" + neighbor.target();
			if (edges.containsKey(id)) {
				return edges.get(id);
			}
			Map<String, Object> edge = new LinkedHashMap<>();
			edge.put("id", id);
			edge.put("source", neighbor.source());
			edge.put("target", neighbor.target());
			edge.put("label", neighbor.label());
			edge.put("kind", neighbor.kind());
			if (neighbor.propertyIri() != null) {
				edge.put("iri", neighbor.propertyIri());
			}
			edges.put(id, edge);
			return edge;
		}

		// --- consultas sobre la ontologia ---

		/**
		 * La otra clase de un axioma binario, o null si el axioma tiene mas
		 * miembros o si el otro extremo es una expresion anonima.
		 */
		private String theOtherOne(Set<OWLClass> members, OWLClass own) {
			if (members.size() != 2) {
				return null;
			}
			for (OWLClass candidate : members) {
				if (!candidate.equals(own)) {
					return candidate.getIRI().toString();
				}
			}
			return null;
		}

		/**
		 * La clase de la OWL API que corresponde a esa IRI.
		 *
		 * En la OWL API las entidades no se buscan: se construyen. Dos objetos
		 * con la misma IRI son iguales, asi que fabricarla alcanza para poder
		 * preguntarle cosas a la ontologia sobre ella.
		 *
		 * @param iri la IRI de la clase.
		 * @return el objeto que la representa.
		 */
		private OWLClass owlClass(String iri) {
			return ontology.getOWLOntologyManager().getOWLDataFactory()
					.getOWLClass(IRI.create(iri));
		}

		/**
		 * Si la clase esta definida, o sea si tiene condiciones suficientes.
		 *
		 * Una clase con `EquivalentTo` no solo dice como son sus miembros: dice
		 * que todo lo que cumpla eso ES un miembro. Protege las distingue con un
		 * icono propio en el arbol y en su grafo, y el nodo se marca igual: su
		 * herencia sale de esa definicion y no de un `SubClassOf` escrito.
		 */
		private boolean isDefined(String iri) {
			return ontology != null
					&& !ProjectOntology.inClosure(ontology, member -> member.getEquivalentClassesAxioms(owlClass(iri))).isEmpty();
		}

		/** owl:Thing y owl:Nothing, la clase universal y la vacia. */
		private static boolean isUniversal(String iri) {
			return OWL_THING.equals(iri) || OWL_NOTHING.equals(iri);
		}

		/**
		 * Si la ontologia menciona esa IRI como clase.
		 *
		 * @param iri la entidad.
		 * @return true si aparece como clase en algun axioma.
		 */
		private boolean isClass(String iri) {
			return ontology != null && ontology.containsClassInSignature(IRI.create(iri));
		}

		/**
		 * Si la ontologia menciona esa IRI como individuo.
		 *
		 * @param iri la entidad.
		 * @return true si aparece como individuo en algun axioma.
		 */
		private boolean isIndividual(String iri) {
			return ontology != null && ontology.containsIndividualInSignature(IRI.create(iri));
		}

		/**
		 * El rdfs:comment de una entidad, si lo tiene.
		 *
		 * @param iri la entidad.
		 * @return el comentario, o null si no tiene.
		 */
		private String commentOf(String iri) {
			for (OWLAnnotationAssertionAxiom axiom
					: ProjectOntology.annotationsInClosure(ontology, IRI.create(iri))) {
				if (axiom.getProperty().isComment() && axiom.getValue().asLiteral().isPresent()) {
					return axiom.getValue().asLiteral().get().getLiteral();
				}
			}
			return null;
		}

		// --- salida ---

		/** Las aristas que unen a los nodos de `iris` entre si. */
		/**
		 * Agrega las aristas que unen entre si a los nodos ya dibujados.
		 *
		 * El lienzo se arma pidiendo un vecindario por vez, y las relaciones
		 * *entre* esos vecindarios no vienen en ninguna respuesta.
		 */
		void closeEdgesAmongDrawn() {
			closeEdgesAmong(new LinkedHashSet<>(nodes.keySet()));
		}

		/**
		 * Agrega las aristas cuyos dos extremos estan en ese conjunto.
		 *
		 * @param inside los nodos que cuentan como dibujados.
		 */
		private void closeEdgesAmong(Set<String> inside) {
			if (ontology == null) {
				return;
			}
			for (String iri : inside) {
				for (Neighbor neighbor : neighborsOf(iri)) {
					if (!inside.contains(neighbor.source())
							|| !inside.contains(neighbor.target())) {
						continue;
					}
					addEdge(neighbor);
				}
			}
		}

		String writeClosure(List<String> iris) {
			Set<String> inside = new LinkedHashSet<>();
			for (String iri : iris) {
				if (iri != null && !iri.isBlank()) {
					inside.add(iri);
				}
				if (inside.size() >= MAX_CLOSURE_NODES) {
					break;
				}
			}

			closeEdgesAmong(inside);

			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("edges", new ArrayList<>(edges.values()));
			payload.put("truncated", iris.size() > inside.size());

			try {
				return MAPPER.writeValueAsString(payload);
			} catch (Exception exception) {
				return "ERROR:" + exception.getMessage();
			}
		}

		/**
		 * El menu de vecinos de `iri`, con lo necesario para dibujar el elegido.
		 *
		 * @param limit  cuantos vecinos entran en la pagina.
		 * @param offset cuantos saltear, contados en vecinos.
		 */
		String writeNeighborList(String iri, int limit, int offset) {
			List<Neighbor> neighbors = neighborsOf(iri);

			Map<String, List<Neighbor>> byNeighbor = new LinkedHashMap<>();
			for (Neighbor neighbor : neighbors) {
				String other = neighbor.source().equals(iri) ? neighbor.target() : neighbor.source();
				if (other.equals(iri)) {
					continue;
				}
				byNeighbor.computeIfAbsent(other, key -> new ArrayList<>()).add(neighbor);
			}

			List<Map<String, Object>> page = new ArrayList<>();
			int to = offset + limit;
			int position = 0;
			for (Map.Entry<String, List<Neighbor>> entry : byNeighbor.entrySet()) {
				if (position >= to) {
					break;
				}
				if (position++ < offset) {
					continue;
				}
				if (!addResource(entry.getKey())) {
					// Ni clase ni individuo nombrado: no se dibuja.
					continue;
				}

				Map<String, Object> node = new LinkedHashMap<>(nodes.get(entry.getKey()));
				node.put("neighbor_count",
						project.cachedNeighborCount(entry.getKey(), this::totalNeighbors));

				List<Map<String, Object>> edgeRows = new ArrayList<>();
				for (Neighbor neighbor : entry.getValue()) {
					edgeRows.add(addEdge(neighbor));
				}

				Map<String, Object> row = new LinkedHashMap<>();
				row.put("node", node);
				row.put("edges", edgeRows);
				page.add(row);
			}

			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("node", iri);
			payload.put("total", byNeighbor.size());
			payload.put("offset", offset);
			payload.put("next_offset", Math.min(to, byNeighbor.size()));
			payload.put("neighbors", page);

			try {
				return MAPPER.writeValueAsString(payload);
			} catch (Exception exception) {
				return "ERROR:" + exception.getMessage();
			}
		}

		/**
		 * Serializa el grafo armado.
		 *
		 * Antes de escribir le pone a cada nodo su `neighbor_count`: cuantos
		 * vecinos tiene en total, esten dibujados o no. Es lo que permite
		 * mostrar "3 de 40" y ofrecer expandir.
		 *
		 * @return el grafo en JSON, o un texto que empieza con ERROR: si fallo.
		 */
		String write() {
			for (Map.Entry<String, Map<String, Object>> entry : nodes.entrySet()) {
				entry.getValue().put("neighbor_count",
						project.cachedNeighborCount(entry.getKey(), this::totalNeighbors));
			}

			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("ontology_iri", project.getOntologyIRI());
			payload.put("ontology_name", localName(project.getOntologyIRI()));
			payload.put("nodes", new ArrayList<>(nodes.values()));
			payload.put("edges", new ArrayList<>(edges.values()));
			payload.put("truncated",
					truncatedWhileSeeding || !pending.isEmpty() || !incomplete.isEmpty());
			if (nextOffset != null) {
				payload.put("next_offset", nextOffset);
			}

			try {
				return MAPPER.writeValueAsString(payload);
			} catch (Exception exception) {
				return "ERROR:" + exception.getMessage();
			}
		}
	}

	/** Ultima parte de una IRI, que es lo que el usuario reconoce. */
	private static String localName(String value) {
		if (value == null) {
			return "";
		}
		int cut = Math.max(value.lastIndexOf('#'), value.lastIndexOf('/'));
		return cut >= 0 ? value.substring(cut + 1) : value;
	}
}
