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
 * Guardar la ontologia sobre el archivo del proyecto.
 *
 * Lo que se cuida es que el archivo nunca quede a medias: antes se escribia
 * directo encima, y matar el proceso Java durante un guardado lo dejaba cortado
 * y el editor ya no podia abrirlo.
 */
class SaveOntologyTest {

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/s">
			    <owl:Ontology rdf:about="http://example.org/s"/>
			</rdf:RDF>
			""";

	private ProjectOntology loaded(Path file) throws IOException {
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	private static Path temporaryOf(Path file) {
		return file.resolveSibling(file.getFileName() + ProjectOntology.SAVING_SUFFIX);
	}

	@Test
	@DisplayName("guardar reemplaza el archivo y no deja el temporal")
	void savingReplacesTheFile(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("s.owl");
		ProjectOntology ontology = loaded(file);
		ontology.addClass("http://example.org/s#Pizza");

		assertEquals("OK", ontology.saveOntology(file.toString()));

		assertTrue(Files.readString(file).contains("Pizza"));
		assertFalse(Files.exists(temporaryOf(file)));
	}

	@Test
	@DisplayName("si la escritura falla, el archivo queda como estaba")
	void aFailedWriteLeavesTheFileAsItWas(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("s.owl");
		ProjectOntology ontology = loaded(file);
		ontology.addClass("http://example.org/s#Pizza");
		// Una carpeta donde va el temporal hace fallar la escritura, como la
		// cortaria una caida. Antes la escritura iba directo al archivo, que
		// quedaba vaciado antes de escribir la primera linea.
		Files.createDirectory(temporaryOf(file));

		assertTrue(ontology.saveOntology(file.toString()).startsWith("ERROR:"));

		assertEquals(SEED, Files.readString(file));
	}

	@Test
	@DisplayName("un temporal que sobrevivio a una caida lo pisa el guardado siguiente")
	void aLeftoverTemporaryIsOverwritten(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("s.owl");
		ProjectOntology ontology = loaded(file);
		Files.writeString(temporaryOf(file), "<rdf:RDF cortado");

		assertEquals("OK", ontology.saveOntology(file.toString()));

		assertFalse(Files.exists(temporaryOf(file)));
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
	}
}
