package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLObjectPropertyAssertionAxiom;

/**
 * Ida y vuelta por la forma canonica: encontrar un axioma, sacarlo y volver a
 * ponerlo tal cual estaba.
 *
 * Es lo que hace la revision de un enriquecimiento cuando la persona rechaza o
 * vuelve a aceptar una sugerencia. Los tests de Django simulan el gateway con
 * respuestas fijas, asi que si un caso deja de encontrar su axioma solo lo
 * detecta esto.
 */
class CanonicalAxiomsTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String C = "http://example.org/c#";

	/** Una ontologia con los casos dificiles: saltos de linea y nodos en blanco. */
	private static Path file(Path dir) throws Exception {
		Path file = dir.resolve("c.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + C + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"<http://example.org/c> a owl:Ontology .",
				":Comida a owl:Class .",
				":Pizza a owl:Class ; rdfs:subClassOf :Comida ;",
				"    rdfs:comment \"primera linea\\nsegunda linea\" .",
				":Topping a owl:Class .",
				":hasTopping a owl:ObjectProperty .",
				":descripcion a owl:DatatypeProperty .",
				":margherita a owl:NamedIndividual , :Pizza ;",
				"    :descripcion \"tomate\\ny albahaca\" ;",
				"    :hasTopping [ a :Topping ] , [ a :Topping ] .",
				// Una IRI que nada declara: la anotacion no la pone en ninguna firma.
				":suelto rdfs:comment \"sin\\ndeclarar\" .",
				""));
		return file;
	}

	private static ProjectOntology load(Path file) {
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	private static List<Boolean> present(ProjectOntology p, List<String> canonicals) throws Exception {
		List<Boolean> present = new ArrayList<>();
		JSON.readTree(p.findCanonicalAxiomsJson(canonicals)).get("present")
				.forEach(value -> present.add(value.asBoolean()));
		return present;
	}

	private static JsonNode apply(ProjectOntology p, List<String> canonicals, boolean add)
			throws Exception {
		String response = p.applyCanonicalAxiomsJson(canonicals, add);
		assertFalse(response.startsWith("ERROR:"), response);
		return JSON.readTree(response);
	}

	/** El unico axioma de ese tipo que nombra ese texto. */
	private static OWLAxiom axiomSaying(ProjectOntology p, AxiomType<?> type, String text) {
		List<OWLAxiom> found = new ArrayList<>();
		for (OWLAxiom axiom : p.ontology().getAxioms(type)) {
			if (axiom.toString().contains(text)) {
				found.add(axiom);
			}
		}
		assertEquals(1, found.size(), found.toString());
		return found.get(0);
	}

	private static List<OWLObjectPropertyAssertionAxiom> toppings(ProjectOntology p) {
		return new ArrayList<>(p.ontology().getAxioms(AxiomType.OBJECT_PROPERTY_ASSERTION));
	}

	/**
	 * Saca un axioma por su forma canonica y lo vuelve a poner, y comprueba
	 * que quede el mismo objeto que habia.
	 */
	private static void roundTrip(ProjectOntology p, OWLAxiom original) throws Exception {
		List<String> canonical = List.of(p.canonicalAxiom(original));

		assertEquals(List.of(true), present(p, canonical), canonical.toString());

		assertEquals(1, apply(p, canonical, false).get("applied").asInt(), canonical.toString());
		assertFalse(p.ontology().containsAxiom(original));
		assertEquals(List.of(false), present(p, canonical));

		assertEquals(1, apply(p, canonical, true).get("applied").asInt(), canonical.toString());
		assertTrue(p.ontology().containsAxiom(original), "no volvio el mismo axioma: " + original);
		assertEquals(List.of(true), present(p, canonical));
	}

	@Test
	@DisplayName("un axioma comun se encuentra, se saca y vuelve")
	void plainAxiom(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(file(dir));

		roundTrip(p, axiomSaying(p, AxiomType.SUBCLASS_OF, "Pizza"));
	}

	@Test
	@DisplayName("un literal con saltos de linea vuelve con sus saltos, no con espacios")
	void literalsKeepLineBreaks(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(file(dir));

		// La forma canonica junta los espacios, asi que lo que se parsea no es
		// identico al original: se lo encuentra comparando el render. Tres
		// caminos: la anotacion de una clase, la de una IRI que nada declara y
		// un valor de datos, que se busca por las entidades que nombra.
		for (OWLAxiom original : List.of(
				axiomSaying(p, AxiomType.ANNOTATION_ASSERTION, "segunda linea"),
				axiomSaying(p, AxiomType.ANNOTATION_ASSERTION, "declarar"),
				axiomSaying(p, AxiomType.DATA_PROPERTY_ASSERTION, "albahaca"))) {
			assertFalse(p.canonicalAxiom(original).contains("\n"), p.canonicalAxiom(original));
			// Volver a aceptar tiene que dejar el que habia, guardado al sacarlo,
			// y no el que se reconstruye del texto con los saltos aplastados.
			roundTrip(p, original);
		}
	}

	@Test
	@DisplayName("los nodos en blanco se encuentran aunque cada carga les cambie el id")
	void blankNodesAreFoundAcrossLoads(@TempDir Path dir) throws Exception {
		Path file = file(dir);
		ProjectOntology p = load(file);
		// Las sugerencias se calculan comparando archivos, o sea en otra carga:
		// sus ids de nodo en blanco no son los de la ontologia abierta.
		ProjectOntology otherLoad = load(file);
		List<String> canonicals = new ArrayList<>();
		for (OWLAxiom axiom : toppings(otherLoad)) {
			canonicals.add(otherLoad.canonicalAxiom(axiom));
		}
		List<OWLObjectPropertyAssertionAxiom> originals = toppings(p);
		assertEquals(2, originals.size());
		assertFalse(p.ontology().containsAxiom(toppings(otherLoad).get(0)),
				"las dos cargas tendrian que dar ids distintos");

		assertEquals(List.of(true, true), present(p, canonicals));

		assertEquals(2, apply(p, canonicals, false).get("applied").asInt());
		assertTrue(toppings(p).isEmpty());

		// Vuelven los mismos objetos, con sus nodos: la ClassAssertion de cada
		// topping sigue hablando del mismo individuo.
		assertEquals(2, apply(p, canonicals, true).get("applied").asInt());
		for (OWLAxiom original : originals) {
			assertTrue(p.ontology().containsAxiom(original), original.toString());
		}
	}

	@Test
	@DisplayName("dos nodos en blanco con la misma forma se sacan de a uno")
	void identicalBlankNodesAreRemovedOneByOne(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(file(dir));
		List<String> canonicals = new ArrayList<>();
		for (OWLAxiom axiom : toppings(p)) {
			canonicals.add(p.canonicalAxiom(axiom));
		}
		assertNotEquals(canonicals.get(0), canonicals.get(1), "los ids los distinguen");

		assertEquals(1, apply(p, canonicals.subList(0, 1), false).get("applied").asInt());
		assertEquals(1, toppings(p).size());
		// Sin los ids dicen lo mismo, asi que buscar no los distingue: el que
		// quedo responde por los dos. Es una limitacion conocida; la revision
		// los muestra como aceptados hasta que se sacan los dos.
		assertEquals(List.of(true, true), present(p, canonicals));

		assertEquals(1, apply(p, canonicals.subList(1, 2), false).get("applied").asInt());
		assertTrue(toppings(p).isEmpty());
	}

	@Test
	@DisplayName("un texto que no es un axioma se informa como fallido, no se ignora")
	void unreadableTextIsReportedAsFailed(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(file(dir));
		List<String> unreadable = List.of("esto no es un axioma");
		int before = p.ontology().getAxiomCount();

		JsonNode search = JSON.readTree(p.findCanonicalAxiomsJson(unreadable));
		assertEquals(List.of(false), present(p, unreadable));
		assertEquals(1, search.get("unparsed").asInt());

		for (boolean add : new boolean[] { false, true }) {
			JsonNode result = apply(p, unreadable, add);
			assertEquals(0, result.get("applied").asInt());
			assertEquals(unreadable.get(0), result.get("failed").get(0).asText());
		}
		assertEquals(before, p.ontology().getAxiomCount());
	}
}
