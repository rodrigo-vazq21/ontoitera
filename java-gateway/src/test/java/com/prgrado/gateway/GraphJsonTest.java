package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * El armado del grafo.
 *
 * Lo que se cuida aca es el contrato con la vista, que es lo que se rompio
 * varias veces: el grafo se va armando de a pedazos que se fusionan en el
 * lienzo, asi que cada respuesta tiene que ser cierta por si sola y encajar con
 * las anteriores sin dejar aristas sueltas, vecinos inalcanzables ni contadores
 * que no llegan a cero.
 */
class GraphJsonTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final String BASE = "http://example.org/g#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/g">
			    <owl:Ontology rdf:about="http://example.org/g"/>
			</rdf:RDF>
			""";

	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("g.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	private static final String THING = "http://www.w3.org/2002/07/owl#Thing";

	private static String iri(String name) {
		return BASE + name;
	}

	private static JsonNode read(String json) throws IOException {
		assertFalse(json.startsWith("ERROR:"), json);
		return MAPPER.readTree(json);
	}

	/** El nodo del grafo con esa IRI, o null si no se dibujo. */
	private static JsonNode node(JsonNode graph, String iri) {
		for (JsonNode node : graph.get("nodes")) {
			if (iri.equals(node.path("id").asText())) {
				return node;
			}
		}
		return null;
	}

	/** Si el grafo tiene la arista que une esos dos, en cualquier direccion. */
	private static boolean hasEdge(JsonNode graph, String one, String other, String type) {
		for (JsonNode edgeRow : graph.get("edges")) {
			String source = edgeRow.path("source").asText();
			String target = edgeRow.path("target").asText();
			boolean joins = (source.equals(one) && target.equals(other))
					|| (source.equals(other) && target.equals(one));
			if (joins && type.equals(edgeRow.path("kind").asText())) {
				return true;
			}
		}
		return false;
	}

	private static int neighborsOf(JsonNode graph, String iri) {
		JsonNode node = node(graph, iri);
		assertTrue(node != null, "no se dibujo " + iri);
		return node.path("neighbor_count").asInt(-1);
	}

	@Test
	@DisplayName("con mas formas de nombrar que lugares, el indice del buscador saca solo la mas vieja")
	void theSearchIndexEvictsOnlyTheOldest(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		EntityRendering first = ontology.rendering(TestJson.byLabel("es"));
		List<String[]> index = ontology.getEntityIndex(first);
		for (String language : List.of("en", "pt", "fr")) {
			ontology.getEntityIndex(ontology.rendering(TestJson.byLabel(language)));
		}
		// Se vuelve a usar la primera, y despues llega una quinta: se va la
		// menos usada ("en"), no todas.
		assertSame(index, ontology.getEntityIndex(first));
		ontology.getEntityIndex(ontology.rendering(TestJson.byLabel("it")));

		assertSame(index, ontology.getEntityIndex(first));
	}

	@Test
	@DisplayName("neighbor_count es el total de la ontologia, no lo que falto traer")
	void countsEveryNeighborNotJustTheMissingOnes(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		for (String child : new String[] { "Pizza", "Postre", "Sopa" }) {
			ontology.addClass(iri(child));
			ontology.addSubClassOf(iri(child), iri("Comida"));
		}

		// El grafo se abre en Comida, asi que las tres hijas ya estan dibujadas.
		JsonNode graph = read(ontology.getGraphJson(iri("Comida"), 50, null));

		// Aun asi el contador dice tres: es el cliente el que resta lo que ya
		// tiene en el lienzo. Devolver "los que faltan" era incorrecto en cuanto
		// la respuesta se fusionaba con un lienzo que ya traia alguno.
		assertEquals(3, neighborsOf(graph, iri("Comida")));
	}

	@Test
	@DisplayName("neighbor_count cuenta vecinos distintos, no aristas")
	void countsNeighborsNotEdges(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Plato"));
		// Dos relaciones entre las mismas dos clases: dos aristas, un vecino.
		ontology.addSubClassOf(iri("Plato"), iri("Comida"));
		ontology.addEquivalentClasses(iri("Plato"), iri("Comida"));

		JsonNode graph = read(ontology.getGraphJson(iri("Comida"), 50, null));

		// Contando aristas daba dos, el cliente dibujaba un solo vecino y al
		// nodo le quedaba un pendiente que nunca se podia traer.
		assertEquals(1, neighborsOf(graph, iri("Comida")));
	}

	@Test
	@DisplayName("expandir por tramos recorre todos los vecinos, sin repetir ni saltear")
	void pagingSkipsNoNeighbor(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		// Mas hijas que el tope de aristas por nodo, para que haga falta pedir
		// mas de un tramo.
		int children = GraphJson.MAX_EDGES_PER_NODE + 15;
		for (int i = 0; i < children; i++) {
			ontology.addClass(iri("Hija" + i));
			ontology.addSubClassOf(iri("Hija" + i), iri("Comida"));
		}

		assertEquals(children, neighborsOf(read(ontology.getGraphJson(iri("Comida"), 500, null)),
				iri("Comida")));

		Set<String> seen = new HashSet<>();
		int offset = 0;
		for (int attempt = 0; attempt < 10; attempt++) {
			JsonNode batch = read(ontology.getGraphNeighborsJson(iri("Comida"), 500, offset, null));
			for (JsonNode node : batch.get("nodes")) {
				seen.add(node.path("id").asText());
			}

			int next = batch.path("next_offset").asInt(-1);
			assertTrue(next > offset, "el tramo no avanzo: " + next);
			offset = next;
			if (seen.size() > children) {
				break;
			}
		}

		// El nodo pedido viene en cada tramo, y no es vecino de si mismo.
		seen.remove(iri("Comida"));
		assertEquals(children, seen.size());
	}

	@Test
	@DisplayName("toda arista tiene dibujados sus dos extremos")
	void everyEdgeHasBothEndsDrawn(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));
		ontology.addIndividual(iri("margarita"));
		ontology.addClassAssertion(iri("margarita"), iri("Pizza"));

		JsonNode graph = read(ontology.getGraphJson("", 50, null));

		Set<String> drawn = new HashSet<>();
		for (JsonNode node : graph.get("nodes")) {
			drawn.add(node.path("id").asText());
		}
		for (JsonNode edgeRow : graph.get("edges")) {
			// La herencia se guarda hijo -> padre, asi que segun de que lado se
			// venga el extremo nuevo puede ser cualquiera de los dos: agregar
			// solo uno dejaba aristas apuntando a nodos que no existian.
			assertTrue(drawn.contains(edgeRow.path("source").asText()),
					"origen sin nodo: " + edgeRow);
			assertTrue(drawn.contains(edgeRow.path("target").asText()),
					"destino sin nodo: " + edgeRow);
		}
	}

	@Test
	@DisplayName("un literal se dibuja como nodo y no ofrece vecinos")
	void aLiteralHasNoNeighbors(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addIndividual(iri("margarita"));
		ontology.addClassAssertion(iri("margarita"), iri("Pizza"));
		ontology.addDataProperty(iri("precio"));
		ontology.addDataPropertyAssertion(iri("margarita"), iri("precio"), "350");

		JsonNode graph = read(ontology.getGraphNeighborsJson(iri("margarita"), 50, 0, null));

		JsonNode literal = null;
		for (JsonNode node : graph.get("nodes")) {
			if ("literal".equals(node.path("kind").asText())) {
				literal = node;
			}
		}

		assertTrue(literal != null, "no se dibujo el valor: " + graph.get("nodes"));
		assertEquals("350", literal.path("label").asText());
		// No es un recurso de la ontologia: no hay nada que expandir desde ahi.
		assertEquals(0, literal.path("neighbor_count").asInt(-1));
	}

	@Test
	@DisplayName("el menu de vecinos agrupa las relaciones por vecino")
	void theMenuGroupsByNeighbor(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Plato"));
		ontology.addSubClassOf(iri("Plato"), iri("Comida"));
		ontology.addEquivalentClasses(iri("Plato"), iri("Comida"));

		JsonNode menu = read(ontology.getGraphNeighborListJson(iri("Comida"), 40, 0, null));

		// Una fila, no dos: del otro lado se dibuja un solo nodo, y sus dos
		// aristas tienen que entrar juntas o queda una a medias.
		assertEquals(1, menu.path("total").asInt());
		assertEquals(1, menu.path("neighbors").size());

		JsonNode row = menu.path("neighbors").get(0);
		assertEquals(iri("Plato"), row.path("node").path("id").asText());
		assertEquals("Plato", row.path("node").path("label").asText());
		assertEquals(2, row.path("edges").size());
	}

	@Test
	@DisplayName("cada vecino del menu viene listo para dibujar sin otro pedido")
	void theMenuShipsEachNodeReadyToDraw(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));
		ontology.addClass(iri("Margarita"));
		ontology.addSubClassOf(iri("Margarita"), iri("Pizza"));

		JsonNode row = read(ontology.getGraphNeighborListJson(iri("Comida"), 40, 0, null))
				.path("neighbors").get(0);

		JsonNode node = row.path("node");
		assertEquals("class", node.path("kind").asText());
		assertEquals(iri("Pizza"), node.path("iri").asText());
		// Con su propio contador, asi el nodo recien traido ya ofrece expandir.
		assertEquals(2, node.path("neighbor_count").asInt());

		JsonNode edgeRow = row.path("edges").get(0);
		// La herencia se guarda hijo -> padre.
		assertEquals(iri("Pizza"), edgeRow.path("source").asText());
		assertEquals(iri("Comida"), edgeRow.path("target").asText());
		assertEquals("subclass_of", edgeRow.path("kind").asText());
	}

	@Test
	@DisplayName("el menu pagina contando vecinos, no aristas")
	void theMenuPagesByNeighbor(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		for (int i = 0; i < 7; i++) {
			ontology.addClass(iri("Hija" + i));
			ontology.addSubClassOf(iri("Hija" + i), iri("Comida"));
			// Una segunda relacion con cada hija: si el cursor contara aristas,
			// la segunda pagina arrancaria por la mitad de la lista.
			ontology.addEquivalentClasses(iri("Hija" + i), iri("Comida"));
		}

		JsonNode first = read(ontology.getGraphNeighborListJson(iri("Comida"), 3, 0, null));
		assertEquals(7, first.path("total").asInt());
		assertEquals(3, first.path("neighbors").size());
		assertEquals(3, first.path("next_offset").asInt());

		Set<String> seenNodes = new HashSet<>();
		int offset = 0;
		while (offset < 7) {
			JsonNode page = read(ontology.getGraphNeighborListJson(iri("Comida"), 3, offset, null));
			for (JsonNode row : page.path("neighbors")) {
				seenNodes.add(row.path("node").path("id").asText());
			}
			offset = page.path("next_offset").asInt();
		}

		assertEquals(7, seenNodes.size());
	}

	@Test
	@DisplayName("el cierre agrega las relaciones que faltaban entre lo dibujado")
	void theClosureLinksWhatIsAlreadyDrawn(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Food"));
		for (String child : new String[] { "Pizza", "Sorvete" }) {
			ontology.addClass(iri(child));
			ontology.addSubClassOf(iri(child), iri("Food"));
		}
		ontology.addDisjointClasses(List.of(iri("Pizza"), iri("Sorvete")));

		// Expandir Sorvete trae a Pizza por la disyuncion, pero no su herencia:
		// esa arista no es vecina de Sorvete y no viaja en su respuesta.
		JsonNode expanded = read(ontology.getGraphNeighborsJson(iri("Sorvete"), 50, 0, null));
		assertTrue(node(expanded, iri("Pizza")) != null, "no llego la disjunta");
		assertFalse(hasEdge(expanded, iri("Pizza"), iri("Food"), "subclass_of"),
				"la herencia de Pizza no deberia venir en el vecindario de Sorvete");

		JsonNode closure = read(ontology.getGraphClosureJson(
				List.of(iri("Food"), iri("Pizza"), iri("Sorvete")), null));

		// Con el lienzo entero a la vista si aparece, y Pizza deja de flotar.
		assertTrue(hasEdge(closure, iri("Pizza"), iri("Food"), "subclass_of"));
		assertTrue(hasEdge(closure, iri("Sorvete"), iri("Food"), "subclass_of"));
		assertTrue(hasEdge(closure, iri("Pizza"), iri("Sorvete"), "disjoint_with"));
	}

	@Test
	@DisplayName("el cierre no trae aristas hacia lo que no esta dibujado")
	void theClosureAddsNoEdgesToUndrawnNodes(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Food"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Food"));
		ontology.addClass(iri("Margarita"));
		ontology.addSubClassOf(iri("Margarita"), iri("Pizza"));

		// Margarita no esta en el lienzo: su herencia no tiene donde dibujarse.
		JsonNode closure = read(ontology.getGraphClosureJson(
				List.of(iri("Food"), iri("Pizza")), null));

		assertEquals(1, closure.get("edges").size());
		assertTrue(hasEdge(closure, iri("Pizza"), iri("Food"), "subclass_of"));
	}

	@Test
	@DisplayName("owl:Thing entra por una restriccion, pero no se recorre")
	void owlThingOnlyAsARestrictionEndpoint(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addObjectProperty(iri("hasTopping"));
		// Una cardinalidad sin calificar: para la OWL API el relleno es owl:Thing,
		// asi que sin filtrarlo salia una arista Pizza -> Thing que nadie pidio.
		String result = ontology.addManchesterAxiom(
				"<" + iri("Pizza") + "> SubClassOf <" + iri("hasTopping") + "> min 3");
		assertTrue(result.startsWith("OK"), result);

		JsonNode graph = read(ontology.getGraphJson(iri("Pizza"), 50, null));

		// La cardinalidad dice algo aunque el relleno sea "cualquier cosa", y sin
		// el nodo del otro lado no quedaria rastro de ella en el lienzo.
		JsonNode universal = node(graph, THING);
		assertTrue(universal != null, "falta owl:Thing: " + graph.get("nodes"));
		assertEquals("owl:Thing", universal.path("label").asText());
		assertTrue(hasEdge(graph, iri("Pizza"), THING, "object_property"));

		// Pero no se recorre: toda clase es subclase suya y todo individuo es de
		// su tipo, asi que expandirlo seria traer la ontologia entera.
		assertEquals(0, universal.path("neighbor_count").asInt(-1));
	}

	@Test
	@DisplayName("owl:Thing no entra por la herencia")
	void owlThingDoesNotEnterThroughInheritance(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		String result = ontology.addManchesterAxiom(
				"<" + iri("Pizza") + "> SubClassOf owl:Thing");
		assertTrue(result.startsWith("OK"), result);

		JsonNode graph = read(ontology.getGraphJson(iri("Pizza"), 50, null));

		// Serian tantas aristas como clases tenga la ontologia, y no dicen nada.
		assertTrue(node(graph, THING) == null, "no deberia dibujarse: " + graph.get("nodes"));
		assertEquals(0, neighborsOf(graph, iri("Pizza")));
	}

	@Test
	@DisplayName("una clase definida cuelga de la clase que nombra su definicion")
	void aDefinedClassIsNotLeftUnconnected(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("PizzaInteresante"));
		ontology.addObjectProperty(iri("hasTopping"));
		// Como se escribe una clase definida: no hay ningun axioma SubClassOf, la
		// herencia vive adentro de la equivalencia. Y la cardinalidad va sin
		// calificar, asi que de ese lado no sale ninguna arista.
		String result = ontology.addManchesterAxiom("<" + iri("PizzaInteresante")
				+ "> EquivalentTo <" + iri("Pizza") + "> and (<" + iri("hasTopping")
				+ "> min 3)");
		assertTrue(result.startsWith("OK"), result);

		JsonNode graph = read(ontology.getGraphJson(iri("PizzaInteresante"), 50, null));

		// Pizza por la definicion, y owl:Thing por la cardinalidad sin calificar.
		assertEquals(2, neighborsOf(graph, iri("PizzaInteresante")));
		assertTrue(hasEdge(graph, iri("PizzaInteresante"), iri("Pizza"), "subclass_of"),
				"falta la herencia de la definicion: " + graph.get("edges"));
		// Se dibuja como cualquier herencia, igual que en Protege; lo que se
		// distingue es la clase, que es de donde sale la diferencia.
		assertTrue(node(graph, iri("PizzaInteresante")).path("defined").asBoolean(),
				"la clase definida deberia venir marcada");
		assertFalse(node(graph, iri("Pizza")).path("defined").asBoolean(),
				"una clase primitiva no lleva la marca");
	}

	@Test
	@DisplayName("la herencia de la definicion no se cuenta dos veces")
	void theDefinitionDoesNotDuplicateAPlainAxiom(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("PizzaInteresante"));
		ontology.addObjectProperty(iri("hasTopping"));
		// La misma herencia dicha de las dos formas: es redundante, pero pasa.
		ontology.addSubClassOf(iri("PizzaInteresante"), iri("Pizza"));
		ontology.addManchesterAxiom("<" + iri("PizzaInteresante") + "> EquivalentTo <"
				+ iri("Pizza") + "> and (<" + iri("hasTopping") + "> min 3)");

		JsonNode graph = read(ontology.getGraphJson(iri("PizzaInteresante"), 50, null));

		// Pizza una sola vez, mas owl:Thing de la cardinalidad.
		assertEquals(2, neighborsOf(graph, iri("PizzaInteresante")));
	}

	@Test
	@DisplayName("el panel muestra los axiomas en los que participa la entidad")
	void theAxiomsAnEntityTakesPartIn(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("PizzaInteresante"));
		ontology.addObjectProperty(iri("hasTopping"));
		ontology.addManchesterAxiom("<" + iri("PizzaInteresante") + "> EquivalentTo <"
				+ iri("Pizza") + "> and (<" + iri("hasTopping") + "> min 3)");

		JsonNode response = read(ontology.getEntityAxiomsJson(iri("PizzaInteresante"), 60, null));

		StringBuilder all = new StringBuilder();
		for (JsonNode axiom : response.get("axioms")) {
			all.append(axiom.asText()).append(" ");
		}

		// El axioma del que sale la arista del grafo, para poder contrastarlos.
		assertTrue(all.toString().contains("EquivalentTo"), all.toString());
		assertTrue(all.toString().contains("min 3"), all.toString());
		// Con nombres, no con IRIs: el otro render las escribe enteras para poder
		// volver al parser, y en el panel eso era media pantalla de URLs.
		assertTrue(all.toString().contains("PizzaInteresante"), all.toString());
		assertFalse(all.toString().contains("http"), all.toString());
		// La declaracion no aporta nada que el panel no muestre ya.
		assertFalse(all.toString().contains("Declaration"), all.toString());
	}

	@Test
	@DisplayName("primero lo que define a la clase y despues las disyunciones")
	void axiomsComeInReadingOrder(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Margherita"));
		ontology.addSubClassOf(iri("Margherita"), iri("Pizza"));
		// Muchas disyunciones y un solo axioma que dice algo, como en pizza.
		for (String other : new String[] { "Americana", "Cajun", "Fiorentina" }) {
			ontology.addClass(iri(other));
			ontology.addDisjointClasses(List.of(iri("Margherita"), iri(other)));
		}

		JsonNode response = read(ontology.getEntityAxiomsJson(iri("Margherita"), 60, null));

		// Alfabeticamente las tres disyunciones iban primero y la herencia
		// quedaba enterrada, que es justo lo que uno viene a leer.
		assertTrue(response.get("axioms").get(0).asText().contains("SubClassOf"),
				response.get("axioms").toString());
	}

	@Test
	@DisplayName("el listado de axiomas corta y avisa que corto")
	void theAxiomListIsCappedAndSaysSo(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		for (int i = 0; i < 8; i++) {
			ontology.addClass(iri("Hija" + i));
			ontology.addSubClassOf(iri("Hija" + i), iri("Comida"));
		}

		JsonNode response = read(ontology.getEntityAxiomsJson(iri("Comida"), 3, null));

		assertEquals(3, response.get("axioms").size());
		assertTrue(response.path("truncated").asBoolean(), "deberia avisar que corto");
	}

	@Test
	@DisplayName("sin raiz el grafo abre solo las clases principales")
	void withoutARootItStartsFromTheTopClasses(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode graph = read(ontology.getGraphJson("", 50, null));

		JsonNode food = node(graph, iri("Comida"));
		assertTrue(food != null, "falta la clase principal");

		// Solo el primer nivel: la hija no entra. Abrir tambien las raices
		// llenaba el lienzo de entrada con nodos que nadie pidio.
		assertTrue(node(graph, iri("Pizza")) == null,
				"la hija directa no deberia entrar sin que se expanda");

		// Pero la raiz avisa que tiene por donde seguir: sin eso, un lienzo de
		// nodos sueltos pareceria una ontologia sin relaciones.
		assertEquals(1, food.get("neighbor_count").asInt());
	}

	@Test
	@DisplayName("el tope de nodos vale tambien para las clases raiz")
	void theCapAlsoAppliesToRootClasses(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		// Mil clases sueltas: todas son raiz, ninguna cuelga de otra. Es el
		// borrador plano o el import que no resolvio.
		for (int i = 0; i < 1000; i++) {
			ontology.addClass(iri("Suelta" + i));
		}

		JsonNode graph = read(ontology.getGraphJson("", 150, null));

		// Sembrar sin mirar el tope lo volvia decorativo: venian las mil, y el
		// layout de fuerzas no sostiene eso.
		assertTrue(graph.get("nodes").size() <= 150,
				"el tope no se respeto: vinieron " + graph.get("nodes").size());
		assertTrue(graph.get("truncated").asBoolean(), "quedo algo afuera y no se aviso");
	}

	@Test
	@DisplayName("una restriccion se dibuja, y se llega a ella desde los dos extremos")
	void restrictionsAreNeighbors(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Nucleo"));
		ontology.addClass(iri("Celula"));
		ontology.addObjectProperty(iri("part_of"));
		ontology.addManchesterAxiom(
				"<" + iri("Nucleo") + "> SubClassOf <" + iri("part_of") + "> some <"
						+ iri("Celula") + ">");

		JsonNode fromNucleus = read(ontology.getGraphJson(iri("Nucleo"), 50, null));

		// Antes esto devolvia un nodo suelto y `neighbor_count` en cero: la clase
		// del otro lado no se dibujaba y tampoco habia como pedirla. En GO eso
		// borra `part_of` entero; en pizza, `hasTopping`.
		assertTrue(node(fromNucleus, iri("Celula")) != null, "falta el otro extremo");
		assertTrue(hasEdge(fromNucleus, iri("Nucleo"), iri("Celula"), "object_property"),
				"falta la arista de la restriccion");
		assertEquals(1, neighborsOf(fromNucleus, iri("Nucleo")));

		// Y desde el relleno: si solo valiera un sentido, expandir Celula no
		// llegaria nunca a Nucleo.
		JsonNode fromCell = read(ontology.getGraphJson(iri("Celula"), 50, null));
		assertTrue(node(fromCell, iri("Nucleo")) != null, "no se llega desde el relleno");
		assertEquals(1, neighborsOf(fromCell, iri("Celula")));
	}

	@Test
	@DisplayName("la etiqueta de la restriccion distingue el cuantificador")
	void theEdgeLabelCarriesTheQuantifier(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Queso"));
		ontology.addObjectProperty(iri("hasTopping"));
		ontology.addManchesterAxiom("<" + iri("Pizza") + "> SubClassOf <"
				+ iri("hasTopping") + "> some <" + iri("Queso") + ">");
		ontology.addManchesterAxiom("<" + iri("Pizza") + "> SubClassOf <"
				+ iri("hasTopping") + "> only <" + iri("Queso") + ">");

		JsonNode graph = read(ontology.getGraphJson(iri("Pizza"), 50, null));

		// Dos axiomas distintos sobre el mismo par tienen que quedar como dos
		// aristas: si compartieran etiqueta, `addEdge` las deduplicaria en una y
		// se perderia la mitad de lo que el axioma dice.
		Set<String> labels = new HashSet<>();
		for (JsonNode edgeRow : graph.get("edges")) {
			labels.add(edgeRow.path("label").asText());
		}
		assertTrue(labels.contains("hasTopping some"), "falta la existencial: " + labels);
		assertTrue(labels.contains("hasTopping only"), "falta la universal: " + labels);
	}

	@Test
	@DisplayName("la definicion por equivalencia tambien aporta aristas")
	void equivalenceContributesRestrictions(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Margherita"));
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Mozzarella"));
		ontology.addObjectProperty(iri("hasTopping"));
		// Es como se define una clase en pizza y en media ontologia de dominio:
		// la restriccion viaja adentro de una interseccion.
		ontology.addManchesterAxiom("<" + iri("Margherita") + "> EquivalentTo <"
				+ iri("Pizza") + "> and (<" + iri("hasTopping") + "> some <"
				+ iri("Mozzarella") + ">)");

		JsonNode graph = read(ontology.getGraphJson(iri("Margherita"), 50, null));

		assertTrue(node(graph, iri("Mozzarella")) != null, "falta el relleno de la definicion");
		assertTrue(hasEdge(graph, iri("Margherita"), iri("Mozzarella"), "object_property"),
				"la restriccion de la equivalencia no se dibujo");
	}

	@Test
	@DisplayName("la busqueda pone primero lo que empieza con lo buscado")
	void searchPrefersPrefixMatches(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		for (int i = 0; i < 60; i++) {
			ontology.addClass(iri("Xpizza" + i));
		}
		ontology.addClass(iri("PizzaMargherita"));

		JsonNode result = read(ontology.searchEntitiesJson("pizza", 5, null));

		// El indice deja de acumular las coincidencias por contenido al llegar al
		// tope, pero sigue recorriendo: si cortara, un prefijo que apareciera
		// tarde se perderia detras de sesenta coincidencias peores.
		assertEquals(iri("PizzaMargherita"), result.get("results").get(0).path("id").asText());
		assertEquals(5, result.get("results").size());
	}

	@Test
	@DisplayName("un nivel del arbol viene acotado, y dice cuanto quedo afuera")
	void theTreeLevelIsCapped(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Raiz"));
		// Una jerarquia plana: mil hijas colgando del mismo padre. Pasa cuando
		// se importa un vocabulario sin niveles intermedios.
		for (int i = 0; i < 1000; i++) {
			ontology.addClass(iri("Hija" + i));
			ontology.addSubClassOf(iri("Hija" + i), iri("Raiz"));
		}

		JsonNode level = read(ontology.getClassTreeJson(iri("Raiz"), null));

		// Era el unico endpoint del grafo sin tope: mandaba las mil, y el panel
		// las dibujaba todas.
		assertTrue(level.get("classes").size() <= 200,
				"el nivel no se acoto: vinieron " + level.get("classes").size());
		assertEquals(1000, level.get("total").asInt());
		assertTrue(level.get("truncated").asBoolean(), "quedaron hijas afuera sin avisar");
	}

	@Test
	@DisplayName("un nivel que entra entero no se marca como recortado")
	void aShortLevelIsNotMarkedAsTruncated(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode level = read(ontology.getClassTreeJson(iri("Comida"), null));

		assertEquals(1, level.get("classes").size());
		assertEquals(1, level.get("total").asInt());
		assertFalse(level.get("truncated").asBoolean());
	}

	// ------------------------------------------------------------------
	// Los indices se cachean por numero de revision. Un cache que no se
	// invalida es peor que no tenerlo: el grafo sigue mostrando la ontologia
	// anterior a la edicion, y no hay nada en pantalla que lo delate.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("el contador de vecinos se recalcula despues de una edicion")
	void theNeighborCountIsInvalidatedOnEdit(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));

		assertEquals(1, neighborsOf(read(ontology.getGraphJson(iri("Comida"), 50, null)),
				iri("Comida")));

		ontology.addClass(iri("Postre"));
		ontology.addSubClassOf(iri("Postre"), iri("Comida"));
		ontology.bumpRevision();

		// Sin invalidar, el nodo seguiria diciendo que tiene un vecino y el
		// boton de expandir no ofreceria traer el nuevo.
		assertEquals(2, neighborsOf(read(ontology.getGraphJson(iri("Comida"), 50, null)),
				iri("Comida")));
	}

	@Test
	@DisplayName("una restriccion agregada despues aparece en el grafo")
	void theRestrictionIndexIsInvalidatedOnEdit(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Nucleo"));
		ontology.addClass(iri("Celula"));
		ontology.addObjectProperty(iri("part_of"));

		// Se arma el indice cuando la restriccion todavia no existe.
		read(ontology.getGraphJson(iri("Nucleo"), 50, null));

		ontology.addManchesterAxiom("<" + iri("Nucleo") + "> SubClassOf <"
				+ iri("part_of") + "> some <" + iri("Celula") + ">");
		ontology.bumpRevision();

		JsonNode graph = read(ontology.getGraphJson(iri("Nucleo"), 50, null));
		assertTrue(hasEdge(graph, iri("Nucleo"), iri("Celula"), "object_property"),
				"el indice de restricciones quedo viejo");
	}

	@Test
	@DisplayName("una clase raiz agregada despues aparece al abrir el grafo")
	void theRootIndexIsInvalidatedOnEdit(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));

		read(ontology.getGraphJson("", 50, null));

		ontology.addClass(iri("Lugar"));
		ontology.bumpRevision();

		JsonNode graph = read(ontology.getGraphJson("", 50, null));
		assertTrue(node(graph, iri("Lugar")) != null, "la raiz nueva no aparecio");
	}

	@Test
	@DisplayName("sin raiz el lienzo no siembra una clase definida como principal")
	void withoutARootADefinedClassIsNotSeeded(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("MeatTopping"));
		ontology.addClass(iri("MeatyPizza"));
		ontology.addObjectProperty(iri("hasTopping"));
		String result = ontology.addManchesterAxiom("<" + iri("MeatyPizza")
				+ "> EquivalentTo <" + iri("Pizza") + "> and (<" + iri("hasTopping")
				+ "> some <" + iri("MeatTopping") + ">)");
		assertTrue(result.startsWith("OK"), result);

		JsonNode graph = read(ontology.getGraphJson("", 50, null));

		// No tiene ningun SubClassOf, pero cuelga de Pizza por su definicion: no es
		// una clase principal. Sembrandola, el lienzo abria con ella suelta
		// mientras el arbol de al lado la mostraba adentro de una rama.
		assertTrue(node(graph, iri("MeatyPizza")) == null,
				"sembro como principal una clase que cuelga de otra");
		assertTrue(node(graph, iri("Pizza")) != null, "falta la clase principal");
		assertTrue(node(graph, iri("MeatTopping")) != null, "falta la clase principal");
	}

	@Test
	@DisplayName("el buscador nombra y encuentra en el modo de quien busca")
	void searchUsesTheRendering(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addAnnotationAssertion(iri("Pizza"), TestJson.RDFS_LABEL, "Pizza", "en", "");
		ontology.addAnnotationAssertion(iri("Pizza"), TestJson.RDFS_LABEL, "Pizza al horno", "es", "");

		// La lista se nombra como el lienzo: la mitad de arriba del desplegable
		// son nodos que ya estan dibujados, y nombrarlos distinto ahi que en el
		// dibujo de al lado se lee como si fueran otra entidad.
		JsonNode inSpanish = read(ontology.searchEntitiesJson("horno", 5, TestJson.byLabel("es")))
				.get("results");
		assertEquals(1, inSpanish.size());
		assertEquals("Pizza al horno", inSpanish.get(0).get("label").asText());

		// En otro modo ese nombre no se ve, asi que tampoco se lo busca.
		assertEquals(0, read(ontology.searchEntitiesJson("horno", 5, null)).get("results").size());
		assertEquals("Pizza",
				read(ontology.searchEntitiesJson("pizza", 5, null)).get("results").get(0).get("label").asText());
	}

	@Test
	@DisplayName("una arista es la misma en cualquier modo, aunque cambie su texto")
	void edgeIdsDoNotDependOnTheRendering(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Queso"));
		ontology.addObjectProperty(iri("hasTopping"));
		ontology.addAnnotationAssertion(iri("hasTopping"), TestJson.RDFS_LABEL, "tiene cobertura", "es", "");
		ontology.addManchesterAxiom("<" + iri("Pizza") + "> SubClassOf <"
				+ iri("hasTopping") + "> some <" + iri("Queso") + ">");

		JsonNode shortNames = read(ontology.getGraphJson(iri("Pizza"), 50, null));
		JsonNode labeled = read(ontology.getGraphJson(iri("Pizza"), 50, TestJson.byLabel("es")));

		// Cambiar "Mostrar como" renombra el lienzo. Si el id cambiara con el
		// texto, la pantalla dibujaria la misma relacion dos veces.
		Set<String> shortIds = new HashSet<>();
		Set<String> shortTexts = new HashSet<>();
		for (JsonNode edge : shortNames.get("edges")) {
			shortIds.add(edge.path("id").asText());
			shortTexts.add(edge.path("label").asText());
		}
		Set<String> labeledIds = new HashSet<>();
		Set<String> labeledTexts = new HashSet<>();
		for (JsonNode edge : labeled.get("edges")) {
			labeledIds.add(edge.path("id").asText());
			labeledTexts.add(edge.path("label").asText());
		}
		assertEquals(shortIds, labeledIds);
		assertTrue(shortTexts.contains("hasTopping some"), shortTexts.toString());
		assertTrue(labeledTexts.contains("tiene cobertura some"), labeledTexts.toString());
	}
}
