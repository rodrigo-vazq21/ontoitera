package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * El diario de cambios de la ontologia cargada.
 *
 * Es lo que la auditoria registra, asi que lo que se cuida es que describa el
 * **estado** y no la secuencia de pedidos: lo que se hace y se deshace no cambio
 * nada y no tiene que figurar, y lo que se lleva puesto algo tiene que figurar
 * entero aunque se haya pedido con una sola operacion.
 */
class ChangeJournalTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final String BASE = "http://example.org/j#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/j">
			    <owl:Ontology rdf:about="http://example.org/j"/>
			</rdf:RDF>
			""";

	private static String iri(String name) {
		return BASE + name;
	}

	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("j.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	private static JsonNode read(String json) throws IOException {
		assertFalse(json.startsWith("ERROR:"), json);
		return MAPPER.readTree(json);
	}

	@Test
	@DisplayName("recien cargada no tiene ningun cambio anotado")
	void loadingIsNotAChange(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		// El parser agrega los axiomas del archivo uno por uno, pero eso no es un
		// cambio de nadie: el diario se engancha con la carga ya terminada.
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("lo que se hace y se deshace no queda anotado")
	void whatIsUndoneLeavesNoTrace(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		ontology.addClass(iri("test"));
		assertTrue(ontology.hasPendingChanges());

		ontology.removeClass(iri("test"));

		// El modelo quedo como estaba, asi que no hay nada que guardar ni nada que
		// auditar. Antes esto se registraba como dos cambios.
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("solo queda lo que de verdad cambio el estado")
	void onlyTheNetChangeIsKept(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		// Una clase que se crea y se borra, y un axioma independiente que queda.
		ontology.addClass(iri("test"));
		ontology.removeClass(iri("test"));
		ontology.addClass(iri("Comida"));

		JsonNode journal = read(ontology.getPendingChangesJson(100));

		assertEquals(1, journal.get("added_total").asInt(), journal.toString());
		assertEquals(0, journal.get("removed_total").asInt(), journal.toString());
		assertTrue(journal.get("added").get(0).path("manchester").asText().contains("Comida"),
				journal.toString());
	}

	@Test
	@DisplayName("borrar una clase anota todo lo que se lleva por delante")
	void deletingAClassRecordsEverythingItTakes(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));
		ontology.saveOntology(dir.resolve("guardada.owl").toString());

		ontology.removeClass(iri("Pizza"));

		JsonNode journal = read(ontology.getPendingChangesJson(100));

		// La declaracion y la herencia. Auditar solo "se elimino la clase Pizza"
		// escondia los axiomas que se iban con ella.
		assertEquals(2, journal.get("removed_total").asInt(), journal.toString());
		assertEquals(0, journal.get("added_total").asInt(), journal.toString());
	}

	@Test
	@DisplayName("guardar deja el diario en cero")
	void savingResetsTheJournal(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		assertTrue(ontology.hasPendingChanges());

		assertTrue(ontology.saveOntology(dir.resolve("guardada.owl").toString())
				.startsWith("OK"));

		// Lo que sigue se mide contra el estado recien guardado.
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("volver a poner lo que se saco tampoco es un cambio")
	void puttingBackWhatWasRemovedCancelsToo(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));
		ontology.saveOntology(dir.resolve("guardada.owl").toString());

		ontology.removeSubClassOf(iri("Pizza"), iri("Comida"));
		assertTrue(ontology.hasPendingChanges());

		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));

		// Se cancela en el otro sentido: salio y volvio, asi que nunca cambio.
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("el diario se describe igual que el diff entre dos archivos")
	void theJournalMatchesTheDiffShape(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode row = read(ontology.getPendingChangesJson(100)).get("added").get(0);

		// Del otro lado se arma la auditoria con el mismo codigo, venga de un
		// guardado o de una restauracion.
		for (String field : new String[] { "typeId", "category", "editor", "logic",
				"manchester", "fields", "subject" }) {
			assertTrue(row.has(field), field + " falta en " + row);
		}
	}

	// ------------------------------------------------------------------
	// Renombres: una sola anotacion, no un axioma por cada mencion
	// ------------------------------------------------------------------

	/** Los renombres anotados, como "viejo->nuevo". */
	private List<String> renames(ProjectOntology ontology) throws IOException {
		List<String> pairs = new ArrayList<>();
		for (JsonNode row : read(ontology.getPendingChangesJson(0)).get("renames")) {
			pairs.add(local(row.get("old_iri").asText())
					+ "->" + local(row.get("new_iri").asText()));
		}
		return pairs;
	}

	private static String local(String fullIri) {
		return fullIri.substring(fullIri.indexOf('#') + 1);
	}

	private int count(ProjectOntology ontology, String side) throws IOException {
		return read(ontology.getPendingChangesJson(0)).get(side + "_total").asInt();
	}

	@Test
	@DisplayName("un renombre queda como una anotacion, no como axiomas movidos")
	void renameIsASingleNote(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("Pizza"));
		ontology.addSubClassOf(iri("Pizza"), iri("Comida"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		assertEquals("OK", ontology.renameEntity(iri("Pizza"), iri("Pizzeta"), false));

		// El SubClassOf y la declaracion se reescribieron, pero eso ES el
		// renombre: no son ediciones que haya que anotar una por una.
		assertEquals(List.of("Pizza->Pizzeta"), renames(ontology));
		assertEquals(0, count(ontology, "added"));
		assertEquals(0, count(ontology, "removed"));

		// Y dice que era: la auditoria dejaba la columna "Entidad" vacia porque
		// creia que despues de renombrar ya no se podia preguntar.
		String diff = ontology.getPendingChangesJson(0);
		assertTrue(diff.contains("\"kind\":\"OntologyClass\""), diff);
	}

	@Test
	@DisplayName("renombrar en cadena deja una sola anotacion, del origen al final")
	void chainedRenamesCompose(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("A"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		assertEquals("OK", ontology.renameEntity(iri("A"), iri("B"), false));
		assertEquals("OK", ontology.renameEntity(iri("B"), iri("C"), false));

		// B nunca fue un estado al que alguien pueda volver.
		assertEquals(List.of("A->C"), renames(ontology));
	}

	@Test
	@DisplayName("renombrar y volver al origen no deja anotacion")
	void renamingBackLeavesNothing(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("A"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		assertEquals("OK", ontology.renameEntity(iri("A"), iri("B"), false));
		assertEquals("OK", ontology.renameEntity(iri("B"), iri("A"), false));

		assertTrue(renames(ontology).isEmpty(), renames(ontology).toString());
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("lo editado entre dos renombres se anota con el nombre que quedo")
	void editsBetweenRenamesUseTheFinalName(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("A"));
		ontology.addClass(iri("X"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		assertEquals("OK", ontology.renameEntity(iri("A"), iri("B"), false));
		// Se agrega hablando de B, que es como se llama en este momento.
		ontology.addSubClassOf(iri("B"), iri("X"));
		assertEquals("OK", ontology.renameEntity(iri("B"), iri("A"), false));

		// Los renombres se cancelan, pero el axioma quedo: y la ontologia lo
		// tiene sobre A, asi que el diario tambien tiene que decir A. Sin
		// reescribir, la auditoria registraria un axioma sobre B, que no existe.
		JsonNode pending = read(ontology.getPendingChangesJson(0));
		assertEquals(1, pending.get("added_total").asInt(), pending.toString());
		String canonical = pending.get("added").get(0).get("canonical").asText();
		assertTrue(canonical.contains(iri("A")), canonical);
		assertFalse(canonical.contains(iri("B")), canonical);
	}

	@Test
	@DisplayName("guardar borra tambien los renombres anotados")
	void savingClearsRenames(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("A"));
		ontology.saveOntology(dir.resolve("j.owl").toString());
		assertEquals("OK", ontology.renameEntity(iri("A"), iri("B"), false));
		assertFalse(renames(ontology).isEmpty());

		ontology.saveOntology(dir.resolve("j.owl").toString());

		// Si se escapara, el commit siguiente registraria un renombre que nadie hizo.
		assertTrue(renames(ontology).isEmpty(), renames(ontology).toString());
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("renombrar sobre una IRI ocupada se rechaza y avisa con un codigo")
	void renamingOntoTakenIriIsRejected(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("A"));
		ontology.addClass(iri("B"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		String result = ontology.renameEntity(iri("A"), iri("B"), false);

		// El codigo es lo que le permite a la pantalla ofrecer la confirmacion
		// en vez de mostrar un error cualquiera.
		assertTrue(result.startsWith("ERROR:"), result);
		assertTrue(result.endsWith("|IRI_EN_USO"), result);
		assertFalse(ontology.hasPendingChanges(), "no tenia que tocar nada");
	}

	@Test
	@DisplayName("renombrar sobre la IRI de otro tipo de entidad se rechaza sin ofrecer nada")
	void renamingOntoOtherKindIsRejectedWithoutOffer(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addObjectProperty(iri("tiene"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		String result = ontology.renameEntity(iri("Pizza"), iri("tiene"), false);

		// No es una fusion: las dos entidades sobreviven compartiendo la IRI, que
		// es punning. Y no se puede deshacer, porque `changeIRI` trabaja sobre la
		// IRI: renombrar de vuelta se llevaria tambien a la propiedad.
		//
		// Sin el codigo al final, la pantalla no ofrece confirmar.
		assertTrue(result.startsWith("ERROR:"), result);
		assertFalse(result.contains("IRI_EN_USO"), result);
		assertFalse(ontology.hasPendingChanges(), "no tenia que tocar nada");
	}

	@Test
	@DisplayName("confirmar no alcanza para cruzar tipos: sigue rechazando")
	void confirmingDoesNotAllowPunning(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Pizza"));
		ontology.addObjectProperty(iri("tiene"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		// Ni con la confirmacion puesta: no hay forma de volver atras, asi que no
		// es una decision que se pueda delegar en quien mira.
		String result = ontology.renameEntity(iri("Pizza"), iri("tiene"), true);

		assertTrue(result.startsWith("ERROR:"), result);
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("una fusion confirmada se audita axioma por axioma, no como renombre")
	void confirmedMergeIsAuditedByAxioms(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		ontology.addClass(iri("Comida"));
		ontology.addClass(iri("A"));
		ontology.addClass(iri("B"));
		ontology.addSubClassOf(iri("A"), iri("Comida"));
		ontology.saveOntology(dir.resolve("j.owl").toString());

		assertEquals("OK:MERGED", ontology.renameEntity(iri("A"), iri("B"), true));

		// No es un renombre: se perdio que axiomas eran de cual, asi que la
		// unica forma de poder volver atras es enumerarlos.
		assertTrue(renames(ontology).isEmpty(), renames(ontology).toString());
		assertTrue(ontology.hasPendingChanges());
	}
}
