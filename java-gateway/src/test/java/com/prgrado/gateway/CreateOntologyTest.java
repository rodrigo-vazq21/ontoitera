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

/**
 * Crear una ontologia desde cero.
 *
 * Lo que importa es que el archivo que sale se cargue como cualquier otro, con
 * su IRI, y que las entidades nuevas tengan un espacio de nombres al que
 * pertenecer.
 */
class CreateOntologyTest {

	@Test
	@DisplayName("la ontologia nueva se carga con su IRI y su version, y sin axiomas")
	void theNewOntologyLoadsWithItsIri(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("nueva.owl");

		String result = new OWLGateway().createOntologyFile(
				file.toString(), "http://example.org/nueva", "http://example.org/nueva/1.0");

		assertEquals("OK", result);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		assertEquals("http://example.org/nueva", ontology.getOntologyIRI());
		assertTrue(Files.readString(file).contains("http://example.org/nueva/1.0"));
		assertEquals(0, ontology.getClasses().size());
	}

	@Test
	@DisplayName("el espacio de nombres propio queda como prefijo por defecto")
	void theOwnNamespaceIsTheDefaultPrefix(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("nueva.owl");

		new OWLGateway().createOntologyFile(file.toString(), "http://example.org/nueva", "");

		assertTrue(Files.readString(file).contains("xmlns=\"http://example.org/nueva#\""));
	}

	@Test
	@DisplayName("una IRI que termina en separador no lleva otro")
	void anIriEndingInASeparatorKeepsIt() {
		assertEquals("http://example.org/a/", OWLGateway.ownNamespace("http://example.org/a/"));
		assertEquals("http://example.org/a#", OWLGateway.ownNamespace("http://example.org/a#"));
		assertEquals("http://example.org/a#", OWLGateway.ownNamespace("http://example.org/a"));
	}

	@Test
	@DisplayName("sin IRI, o con una relativa, no se escribe nada")
	void invalidIrisAreRefused(@TempDir Path dir) {
		Path file = dir.resolve("nueva.owl");
		OWLGateway gateway = new OWLGateway();

		assertTrue(gateway.createOntologyFile(file.toString(), "", "").startsWith("ERROR:"));
		assertTrue(gateway.createOntologyFile(file.toString(), "pizza", "").startsWith("ERROR:"));
		assertTrue(gateway.createOntologyFile(file.toString(), "http://a b", "").startsWith("ERROR:"));
		assertTrue(gateway.createOntologyFile(
				file.toString(), "http://example.org/a", "version 1").startsWith("ERROR:"));
		assertFalse(Files.exists(file));
	}
}
