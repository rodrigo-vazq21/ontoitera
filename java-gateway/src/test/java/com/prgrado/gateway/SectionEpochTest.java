package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Cada seccion de la estructura dice de que instancia sale.
 *
 * Al restaurar o descartar, el gateway suelta la ontologia y la vuelve a leer:
 * la instancia nueva arranca la revision de cero, asi que la revision sola no
 * distingue lo de antes de lo de despues. El editor guarda las secciones por
 * revision, y seguia mostrando la ontologia vieja hasta recargar la pagina.
 */
class SectionEpochTest {

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/e">
			    <owl:Ontology rdf:about="http://example.org/e"/>
			</rdf:RDF>
			""";

	private static JsonNode core(ProjectOntology ontology) throws IOException {
		return new ObjectMapper().readTree(ontology.getCoreJson());
	}

	@Test
	@DisplayName("dos cargas del mismo archivo dan la misma revision y distinto epoch")
	void reloadingKeepsTheRevisionButNotTheEpoch(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("e.owl");
		Files.writeString(file, SEED);

		ProjectOntology before = new ProjectOntology();
		before.loadOntology(file.toString());
		ProjectOntology after = new ProjectOntology();
		after.loadOntology(file.toString());

		JsonNode first = core(before);
		JsonNode second = core(after);
		assertEquals(first.get("revision").asLong(), second.get("revision").asLong());
		assertNotEquals(first.get("epoch").asText(), second.get("epoch").asText());
	}

	@Test
	@DisplayName("el epoch de la seccion es el del token de la revision")
	void theSectionEpochMatchesTheRevisionToken(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("e.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		ontology.loadOntology(file.toString());

		String token = ontology.revisionToken();

		assertEquals(token.substring(0, token.indexOf(':')), core(ontology).get("epoch").asText());
	}
}
