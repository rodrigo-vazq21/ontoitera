package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.model.OWLAxiom;

/**
 * Lo que se le dice a quien escribio mal un axioma en Manchester.
 *
 * Antes llegaba a la pantalla el registro entero de la OWL API: cada parser
 * probado, su pila de llamadas y una "linea 5" de una mini-ontologia que nadie
 * escribio. Ahora es una linea, como en Protege: que se encontro y que se
 * esperaba en su lugar.
 *
 * Los textos son los que manda la pantalla, con las IRIs enteras.
 */
class ManchesterErrorsTest {

	private static final String BASE = "http://example.org/m#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/m">
			    <owl:Ontology rdf:about="http://example.org/m"/>
			</rdf:RDF>
			""";

	private static String ref(String name) {
		return "<" + BASE + name + ">";
	}

	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("m.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "PizzaBase");
		ontology.addClass(BASE + "MozzarellaTopping");
		ontology.addObjectProperty(BASE + "hasTopping");
		ontology.addDataProperty(BASE + "hasName");
		return ontology;
	}

	/** El error, sin el prefijo; falla si el texto se acepto. */
	private static String error(ProjectOntology ontology, String text) {
		String result = ontology.addManchesterAxiom(text);
		assertTrue(result.startsWith("ERROR:"), result);
		String message = result.substring("ERROR:".length());
		// Una linea, y nada de la OWL API por dentro.
		assertFalse(message.contains("\n"), message);
		assertFalse(message.contains("org.semanticweb"), message);
		assertFalse(message.contains("urn:prgrado"), message);
		return message;
	}

	@Test
	@DisplayName("un texto donde va un individuo dice que esperaba un individuo")
	void literalWhereAnIndividualGoes(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		String message = error(ontology,
				ref("Pizza") + " SubClassOf " + ref("hasTopping") + " value \"fina\"");
		assertEquals("No se entiende \"fina\": se esperaba un individuo.", message);
	}

	@Test
	@DisplayName("un parentesis sin cerrar dice que quedo incompleto")
	void unclosedParenthesis(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		String message = error(ontology,
				ref("Pizza") + " SubClassOf " + ref("hasTopping") + " some (" + ref("MozzarellaTopping"));
		assertTrue(message.startsWith("El texto quedo incompleto"), message);
		assertTrue(message.contains("\")\""), message);
	}

	@Test
	@DisplayName("el error es el del axioma escrito y no el de la mini-ontologia de los frames")
	void reportsTheAxiomNotTheWrappingDocument(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		// Un axioma entero donde iba la expresion: la pantalla le antepone la clase.
		String message = error(ontology, ref("Pizza") + " SubClassOf " + ref("PizzaBase")
				+ " SubClassOf " + ref("MozzarellaTopping"));
		assertTrue(message.startsWith("No se entiende \"SubClassOf\""), message);
		assertFalse(message.contains("Class:"), message);
	}

	@Test
	@DisplayName("un frame mal escrito muestra el error del frame, con el nombre corto")
	void framedTextKeepsTheFrameError(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		String message = error(ontology,
				"Class: " + ref("Pizza") + " SubClassOf: " + ref("hasTopping") + " some " + ref("hasTopping"));
		assertTrue(message.startsWith("No se entiende \"hasTopping\""), message);
	}

	@Test
	@DisplayName("un nombre que no existe se sigue nombrando como antes")
	void unknownNamesStillWin(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		String message = error(ontology, ref("Pizza") + " SubClassOf hasTopping some Cebolla");
		assertTrue(message.startsWith("No se reconocen estos nombres"), message);
		assertTrue(message.contains("'Cebolla'"), message);
	}

	@Test
	@DisplayName("las palabras de un literal con comillas escapadas no se toman por nombres")
	void escapedQuotesStayInsideTheLiteral(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		String message = error(ontology, ref("Pizza") + " SubClassOf " + ref("hasName")
				+ " value \"una \\\"pizza rara\\\" de verdad\" and");
		assertFalse(message.contains("'rara'"), message);
		assertFalse(message.contains("'pizza'"), message);
	}

	@Test
	@DisplayName("en la notacion logica un literal va entre comillas, como texto")
	void literalsAreQuotedInTheLogicView(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		assertEquals("OK", ontology.addManchesterAxiom(
				ref("Pizza") + " SubClassOf " + ref("hasName") + " value \"pizza linda\""));
		boolean found = false;
		for (java.util.Map<String, Object> entry : ontology.getAxiomEntries("hasName", null, null)) {
			found |= String.valueOf(entry.get("logicIris")).contains("{\"pizza linda\"}");
		}
		assertTrue(found);
	}

	@Test
	@DisplayName("el texto de un literal se guarda tal cual, aunque nombre una clase")
	void literalTextIsKept(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir);
		assertEquals("OK", ontology.addManchesterAxiom(
				ref("Pizza") + " SubClassOf " + ref("hasName") + " value \"PizzaBase fina\""));
		boolean found = false;
		for (OWLAxiom axiom : ontology.ontology().getLogicalAxioms()) {
			if (axiom.toString().contains("\"PizzaBase fina\"")) {
				found = true;
			}
		}
		assertTrue(found);
	}
}
