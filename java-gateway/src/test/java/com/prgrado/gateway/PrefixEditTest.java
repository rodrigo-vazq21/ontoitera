package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Los prefijos del documento: se agregan, se cambian, se quitan y se guardan.
 */
class PrefixEditTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String FOAF = "http://xmlns.com/foaf/0.1/";

	/** Una ontologia chica en Turtle, con un prefijo propio. */
	static ProjectOntology load(Path dir) throws Exception {
		Path file = dir.resolve("chica.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <http://example.org/chica#> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix ex: <http://example.org/otro#> .",
				"<http://example.org/chica> a owl:Ontology .",
				":Cosa a owl:Class .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	static JsonNode prefixes(ProjectOntology p) throws Exception {
		return JSON.readTree(p.getOntologyOverviewJson()).get("prefixes");
	}

	@Test
	@DisplayName("agregar un prefijo lo declara y queda como cambio de cabecera")
	void addingDeclaresIt(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.editPrefix(null, "foaf", FOAF, false));
		assertEquals(FOAF, prefixes(p).get("foaf:").asText());

		List<Map<String, String>> changes = p.pendingHeaderChanges();
		assertEquals(1, changes.size(), changes.toString());
		assertEquals("prefix", changes.get(0).get("kind"));
		assertEquals("foaf: " + FOAF, changes.get(0).get("after"));
		assertTrue(p.hasPendingChanges());
	}

	@Test
	@DisplayName("cambiar el nombre y la IRI, y quitarlo")
	void renameRepointAndRemove(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.editPrefix("ex", "otro", "http://example.org/nuevo#", false));
		assertFalse(prefixes(p).has("ex:"));
		assertEquals("http://example.org/nuevo#", prefixes(p).get("otro:").asText());

		assertEquals("OK", p.editPrefix("otro", "", "", true));
		assertFalse(prefixes(p).has("otro:"));
		// El que apuntaba a otro espacio no se toca.
		assertEquals("http://example.org/chica#", prefixes(p).get(":").asText());
	}

	@Test
	@DisplayName("cambiar a donde apunta un prefijo es una sola fila, con los dos lados")
	void repointingIsASingleRow(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.editPrefix("ex", "ex", "http://example.org/nuevo#", false));

		List<Map<String, String>> changes = p.pendingHeaderChanges();
		assertEquals(1, changes.size(), changes.toString());
		assertEquals("ex: http://example.org/otro#", changes.get(0).get("before"));
		assertEquals("ex: http://example.org/nuevo#", changes.get(0).get("after"));
	}

	@Test
	@DisplayName("quitar uno no se lleva a otro que comparte el espacio de nombres")
	void removingIsByName(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.editPrefix(null, "gemelo", "http://example.org/otro#", false));

		assertEquals("OK", p.editPrefix("ex", "", "", true));
		assertFalse(prefixes(p).has("ex:"));
		assertEquals("http://example.org/otro#", prefixes(p).get("gemelo:").asText());
	}

	@Test
	@DisplayName("se rechaza un nombre invalido, una IRI relativa y un nombre repetido")
	void validations(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertTrue(p.editPrefix(null, "1mal", FOAF, false).startsWith("ERROR:"));
		assertTrue(p.editPrefix(null, "foaf", "foaf/0.1/", false).startsWith("ERROR:"));
		assertTrue(p.editPrefix(null, "owl", FOAF, false).startsWith("ERROR:"));
		assertTrue(p.editPrefix("nada", "x", FOAF, false).startsWith("ERROR:"));
		assertTrue(p.pendingHeaderChanges().isEmpty());
	}

	@Test
	@DisplayName("el prefijo se guarda en el archivo y no quedan cambios fantasma")
	void isSavedWithoutGhostChanges(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.editPrefix(null, "foaf", FOAF, false));

		String file = dir.resolve("chica.ttl").toString();
		assertTrue(p.saveOntology(file).startsWith("OK"));
		assertTrue(p.pendingHeaderChanges().isEmpty(), p.pendingHeaderChanges().toString());

		ProjectOntology reread = new ProjectOntology();
		assertTrue(reread.loadOntology(file).startsWith("OK:"));
		assertEquals(FOAF, prefixes(reread).get("foaf:").asText());
	}
}
