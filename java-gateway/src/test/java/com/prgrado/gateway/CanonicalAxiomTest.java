package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * La forma canonica de un axioma, que es su identidad para la auditoria.
 *
 * De estas filas depende poder reconstruir a que estado volver, asi que lo que
 * se cuida es que el mismo axioma se escriba siempre igual y que dos axiomas
 * distintos nunca se escriban igual. El texto que se muestra en pantalla no
 * sirve para eso, y estos tests son la razon.
 */
class CanonicalAxiomTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final String BASE = "http://example.org/c#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/c">
			    <owl:Ontology rdf:about="http://example.org/c"/>
			</rdf:RDF>
			""";

	private static String iri(String name) {
		return BASE + name;
	}

	private ProjectOntology loaded(Path dir, String file) throws IOException {
		Path path = dir.resolve(file);
		Files.writeString(path, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(path.toString()).startsWith("OK:"));
		return ontology;
	}

	private static JsonNode journal(ProjectOntology ontology) throws IOException {
		String json = ontology.getPendingChangesJson(0);
		assertFalse(json.startsWith("ERROR:"), json);
		return MAPPER.readTree(json);
	}

	/** La forma canonica del primer axioma agregado. */
	private static String firstCanonical(ProjectOntology ontology) throws IOException {
		return journal(ontology).get("added").get(0).get("canonical").asText();
	}

	@Test
	@DisplayName("lleva la IRI entera, no el nombre que se muestra")
	void itCarriesTheWholeIri(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "c.owl");
		ontology.addClass(iri("Pizza"));

		JsonNode row = journal(ontology).get("added").get(0);

		// Lo que se muestra puede ser "Pizza"; lo que se audita, nunca.
		assertTrue(row.get("canonical").asText().contains(iri("Pizza")),
				row.get("canonical").asText());
	}

	@Test
	@DisplayName("cambiarle la etiqueta a una entidad no cambia la forma canonica")
	void theLabelDoesNotLeakIntoTheIdentity(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "c.owl");
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Margherita"));
		ontology.addSubClassOf(iri("Margherita"), iri("Pizza"));
		ontology.saveOntology(dir.resolve("guardada.owl").toString());

		// Se saca el axioma y se vuelve a poner, con una etiqueta en el medio.
		ontology.removeSubClassOf(iri("Margherita"), iri("Pizza"));
		String before = journal(ontology).get("removed").get(0).get("canonical").asText();

		ontology.addAnnotationAssertion(iri("Pizza"), "http://www.w3.org/2000/01/rdf-schema#label",
				"Pizza al horno", "es", null);
		ontology.addSubClassOf(iri("Margherita"), iri("Pizza"));
		ontology.removeSubClassOf(iri("Margherita"), iri("Pizza"));

		String after = journal(ontology).get("removed").get(0).get("canonical").asText();

		// Este es el caso que hace inservible el texto de mostrar: ahi el axioma
		// pasaria a leerse "... SubClassOf 'Pizza al horno'" y al comparar dos
		// commits pareceria que uno salio y otro entro, sin que nada cambiara.
		assertEquals(before, after);
	}

	@Test
	@DisplayName("dos axiomas distintos no se escriben igual")
	void differentAxiomsNeverCollide(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "c.owl");
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Margherita"));
		ontology.addClass(iri("Napolitana"));
		ontology.addSubClassOf(iri("Margherita"), iri("Pizza"));
		ontology.addSubClassOf(iri("Napolitana"), iri("Pizza"));

		JsonNode added = journal(ontology).get("added");
		java.util.Set<String> canonicals = new java.util.HashSet<>();
		for (JsonNode row : added) {
			canonicals.add(row.get("canonical").asText());
		}

		// Si dos coincidieran, componer commits cancelaria axiomas que no tienen
		// nada que ver entre si.
		assertEquals(added.size(), canonicals.size());
	}

	@Test
	@DisplayName("no depende de contra que ontologia se renderizo")
	void itDoesNotDependOnTheOntologyItCameFrom(@TempDir Path dir) throws IOException {
		ProjectOntology first = loaded(dir, "una.owl");
		first.addClass(iri("Pizza"));

		// Otra ontologia, con otra IRI, y el mismo axioma.
		Path otherDir = dir.resolve("otro");
		Files.createDirectories(otherDir);
		Path otherFile = otherDir.resolve("otra.owl");
		Files.writeString(otherFile, SEED.replace(
				"http://example.org/c", "http://example.org/distinta"));
		ProjectOntology second = new ProjectOntology();
		assertTrue(second.loadOntology(otherFile.toString()).startsWith("OK:"));
		second.addClass(iri("Pizza"));

		// Sin el DefaultPrefixManager vacio, una escribiria `:Pizza` y la otra la
		// IRI entera, y el mismo axioma tendria dos identidades.
		assertEquals(firstCanonical(first), firstCanonical(second));
	}

	@Test
	@DisplayName("una relacion queda identificada por sus dos extremos")
	void aRelationNamesBothEnds(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "c.owl");
		ontology.addClass(iri("Pizza"));
		ontology.addClass(iri("Margherita"));
		ontology.addSubClassOf(iri("Margherita"), iri("Pizza"));

		String subClassOf = "";
		for (JsonNode row : journal(ontology).get("added")) {
			String canonical = row.get("canonical").asText();
			if (canonical.startsWith("SubClassOf(")) {
				subClassOf = canonical;
			}
		}

		// Las dos puntas con su IRI: sin eso, dos relaciones entre entidades que
		// comparten etiqueta serian el mismo texto.
		assertNotEquals("", subClassOf);
		assertTrue(subClassOf.contains(iri("Margherita")), subClassOf);
		assertTrue(subClassOf.contains(iri("Pizza")), subClassOf);
	}
}
