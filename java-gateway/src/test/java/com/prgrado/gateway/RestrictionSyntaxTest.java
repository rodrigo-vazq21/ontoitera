package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * El texto exacto que arma el constructor de restricciones del panel.
 *
 * El constructor no le pide nada nuevo al gateway: elige propiedad,
 * cuantificador y relleno, y con eso escribe Manchester que entra por el mismo
 * `addManchesterAxiom` que el modo de texto libre. Lo que hay que fijar es que
 * cada forma que puede generar sea una que el parser acepte, porque si no el
 * error le llega al usuario recien al apretar Agregar.
 *
 * Una forma que no este aca es una que el formulario no debe ofrecer.
 */
class RestrictionSyntaxTest {

	private static final String BASE = "http://example.org/r#";

	private static final String XSD = "http://www.w3.org/2001/XMLSchema#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/r">
			    <owl:Ontology rdf:about="http://example.org/r"/>
			</rdf:RDF>
			""";

	private static String ref(String name) {
		return "<" + BASE + name + ">";
	}

	private static String datatype(String name) {
		return "<" + XSD + name + ">";
	}

	/** Una ontologia con una de cada cosa, que es lo que el formulario ofrece. */
	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("r.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));

		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "MeatTopping");
		ontology.addObjectProperty(BASE + "hasTopping");
		ontology.addDataProperty(BASE + "precio");
		ontology.addIndividual(BASE + "unaPizza");
		return ontology;
	}

	/** Lo que el panel manda: el sujeto y la palabra clave los pone el formulario. */
	private void assertAccepted(ProjectOntology ontology, String expression) {
		String axiom = ref("Pizza") + " SubClassOf " + expression;
		String result = ontology.parseManchesterAxiom(axiom);
		assertFalse(result.startsWith("ERROR:"), expression + " -> " + result);
	}

	@Test
	@DisplayName("restricciones de objeto con relleno de clase")
	void objectRestrictionsWithClass(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		String property = ref("hasTopping");
		String filler = ref("MeatTopping");

		assertAccepted(ontology, property + " some " + filler);
		assertAccepted(ontology, property + " only " + filler);
		assertAccepted(ontology, property + " min 3 " + filler);
		assertAccepted(ontology, property + " max 2 " + filler);
		assertAccepted(ontology, property + " exactly 1 " + filler);
	}

	@Test
	@DisplayName("cardinalidad sin calificar, que es la que no lleva relleno")
	void unqualifiedCardinality(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		String property = ref("hasTopping");

		assertAccepted(ontology, property + " min 3");
		assertAccepted(ontology, property + " max 2");
		assertAccepted(ontology, property + " exactly 1");
	}

	@Test
	@DisplayName("una restriccion de objeto puede apuntar a un individuo")
	void objectRestrictionWithIndividual(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		assertAccepted(ontology, ref("hasTopping") + " value " + ref("unaPizza"));
	}

	@Test
	@DisplayName("restricciones de datos con un tipo de dato")
	void dataRestrictionsWithDatatype(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		String property = ref("precio");

		assertAccepted(ontology, property + " some " + datatype("integer"));
		assertAccepted(ontology, property + " only " + datatype("string"));
		assertAccepted(ontology, property + " min 1 " + datatype("integer"));
	}

	@Test
	@DisplayName("restricciones de datos con un valor literal")
	void dataRestrictionsWithLiteral(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		String property = ref("precio");

		assertAccepted(ontology, property + " value 3");
		assertAccepted(ontology, property + " value \"hola\"");
		assertAccepted(ontology, property + " value true");
	}
}
