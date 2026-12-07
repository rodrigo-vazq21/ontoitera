package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.semanticweb.owlapi.model.AddOntologyAnnotation;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotation;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * La ontologia de un proyecto.
 *
 * Lo que mas importa de esta suite es el aislamiento entre instancias y que la
 * sincronizacion aguante escrituras concurrentes: son propiedades de Java que
 * los tests de Django no pueden ver, porque alli el gateway esta mockeado.
 */
class ProjectOntologyTest {

	private static final String BASE = "http://example.org/t#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/%s">
			    <owl:Ontology rdf:about="http://example.org/%s"/>
			</rdf:RDF>
			""";

	private Path writeSeed(Path dir, String name) throws IOException {
		Path file = dir.resolve(name + ".owl");
		Files.writeString(file, SEED.formatted(name, name));
		return file;
	}

	private ProjectOntology loaded(Path dir, String name) throws IOException {
		ProjectOntology ontology = new ProjectOntology();
		String result = ontology.loadOntology(writeSeed(dir, name).toString());
		assertTrue(result.startsWith("OK:"), result);
		return ontology;
	}

	/** Agrega un rdfs:label con marca de idioma, que el parser no expone. */
	private void addLabel(ProjectOntology ontology, String iri, String text, String language) {
		org.semanticweb.owlapi.model.OWLOntology owl = ontology.ontology();
		org.semanticweb.owlapi.model.OWLDataFactory factory =
				owl.getOWLOntologyManager().getOWLDataFactory();
		owl.getOWLOntologyManager().addAxiom(owl, factory.getOWLAnnotationAssertionAxiom(
				factory.getRDFSLabel(),
				org.semanticweb.owlapi.model.IRI.create(iri),
				factory.getOWLLiteral(text, language)));
	}

	@Test
	@DisplayName("la etiqueta elegida no depende del orden de los axiomas")
	void thePreferredLabelIsStable(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "idiomas");
		String owlClass = BASE + "Pizza";
		ontology.addClass(owlClass);
		// Una ontologia traducida: la misma clase en tres idiomas. Antes salia la
		// primera que apareciera, y los axiomas vienen en un Set sin orden.
		addLabel(ontology, owlClass, "Piza portuguesa", "pt");
		addLabel(ontology, owlClass, "Pizza", "en");
		addLabel(ontology, owlClass, "Pizza francesa", "fr");

		// Ingles le gana a los otros dos, y siempre el mismo.
		assertEquals("Pizza", ontology.getEntityLabel(owlClass));

		// El selector ofrece los tres, que son los que el archivo trae.
		String options = ontology.getRenderingOptionsJson();
		for (String code : new String[] { "pt", "en", "fr" }) {
			assertTrue(options.contains("{\"code\":\"" + code + "\",\"count\":1}"), options);
		}
	}

	@Test
	@DisplayName("recien cargada no tiene cambios sin guardar")
	void freshlyLoadedIsClean(@TempDir Path dir) throws IOException {
		assertFalse(loaded(dir, "alfa").hasUnsavedChanges());
	}

	@Test
	@DisplayName("editar deja cambios sin guardar, y guardar los limpia")
	void editingDirtiesAndSavingCleans(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "alfa");

		assertEquals("OK", ontology.addClass(BASE + "Nueva"));
		assertTrue(ontology.hasUnsavedChanges(), "editar tiene que marcarla sucia");

		ontology.saveOntology(dir.resolve("alfa.owl").toString());
		assertFalse(ontology.hasUnsavedChanges(), "guardar tiene que limpiarla");
	}

	@Test
	@DisplayName("editar y deshacer no deja cambios sin guardar, aunque la revision se movio")
	void undoingCleans(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "alfa");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		ontology.saveOntology(dir.resolve("alfa.owl").toString());

		ontology.bumpRevision();
		assertFalse(ontology.hasUnsavedChanges(), "mover la revision sola no es un cambio");

		assertEquals("OK", ontology.renameEntity(BASE + "Pizza", BASE + "Tarta"));
		assertTrue(ontology.hasUnsavedChanges(), "el renombre es un cambio");
		assertEquals("OK", ontology.renameEntity(BASE + "Tarta", BASE + "Pizza"));
		assertFalse(ontology.hasUnsavedChanges(), "volver al nombre anterior no deja nada");

		assertEquals("OK", ontology.addClass(BASE + "Queso"));
		assertEquals("OK", ontology.removeClass(BASE + "Queso"));
		assertFalse(ontology.hasUnsavedChanges(), "agregar y quitar lo mismo tampoco");
	}

	@Test
	@DisplayName("el volcado escribe solo si hay algo pendiente")
	void flushWritesOnlyWhenPending(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "alfa");

		assertFalse(ontology.flushIfDirty(), "sin cambios no hay nada que escribir");

		assertEquals("OK", ontology.addClass(BASE + "Nueva"));
		assertTrue(ontology.flushIfDirty(), "con cambios tiene que escribir");
		assertFalse(ontology.hasUnsavedChanges(), "y despues queda limpia");
	}

	@Test
	@DisplayName("una ontologia sin cargar nunca tiene cambios pendientes")
	void notLoadedHasNoPending() {
		assertFalse(new ProjectOntology().hasUnsavedChanges());
	}

	@Test
	@DisplayName("cargar deja la IRI y el path disponibles")
	void loadingExposesIriAndPath(@TempDir Path dir) throws IOException {
		Path file = writeSeed(dir, "alfa");
		ProjectOntology ontology = new ProjectOntology();

		String result = ontology.loadOntology(file.toString());

		assertEquals("OK:http://example.org/alfa", result);
		assertEquals("http://example.org/alfa", ontology.getOntologyIRI());
		assertEquals(file.toAbsolutePath().toString(), ontology.getLoadedPath());
	}

	@Test
	@DisplayName("una carga fallida deja intacto lo que ya estaba")
	void failedLoadKeepsPrevious(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "alfa");
		ontology.addClass(BASE + "Uno");

		String result = ontology.loadOntology(dir.resolve("no-existe.owl").toString());

		assertTrue(result.startsWith("ERROR:"), result);
		// El estado se reemplaza recien con la carga terminada, asi que la
		// ontologia anterior sigue completa y usable.
		assertEquals("http://example.org/alfa", ontology.getOntologyIRI());
		assertEquals(1, ontology.getClasses().size());
	}

	@Test
	@DisplayName("dos instancias no comparten nada")
	void twoInstancesShareNothing(@TempDir Path dir) throws IOException {
		ProjectOntology alfa = loaded(dir, "alfa");
		ProjectOntology beta = loaded(dir, "beta");

		alfa.addClass(BASE + "SoloEnAlfa");

		assertEquals("http://example.org/alfa", alfa.getOntologyIRI());
		assertEquals("http://example.org/beta", beta.getOntologyIRI());
		assertEquals(1, alfa.getClasses().size());
		assertEquals(0, beta.getClasses().size(), "se filtro una clase entre proyectos");
	}

	@Test
	@DisplayName("la revision sube al cargar y al marcarla, y es de cada instancia")
	void revisionIsPerInstance(@TempDir Path dir) throws IOException {
		ProjectOntology alfa = loaded(dir, "alfa");
		ProjectOntology beta = loaded(dir, "beta");

		long alphaBefore = alfa.getRevision();
		long betaBefore = beta.getRevision();

		alfa.bumpRevision();

		assertEquals(alphaBefore + 1, alfa.getRevision());
		assertEquals(betaBefore, beta.getRevision(), "la revision se filtro entre proyectos");
	}

	@Test
	@DisplayName("el contador de inactividad se reinicia al usarla")
	void touchResetsIdleTime() throws InterruptedException {
		ProjectOntology ontology = new ProjectOntology();

		Thread.sleep(30);
		assertTrue(ontology.idleMillis() >= 30);

		ontology.touch();
		assertTrue(ontology.idleMillis() < 30);
	}

	@Test
	@DisplayName("escrituras concurrentes sobre la misma instancia no se pierden")
	void concurrentWritesAreNotLost(@TempDir Path dir) throws Exception {
		ProjectOntology ontology = loaded(dir, "alfa");

		int threads = 8;
		int perThread = 50;
		CountDownLatch startGate = new CountDownLatch(1);
		CountDownLatch finished = new CountDownLatch(threads);

		for (int h = 0; h < threads; h++) {
			final int threadIndex = h;
			new Thread(() -> {
				try {
					// Arrancar todos a la vez maximiza la chance de pisarse.
					startGate.await();
					for (int i = 0; i < perThread; i++) {
						ontology.addClass(BASE + "H" + threadIndex + "C" + i);
					}
				} catch (InterruptedException e) {
					Thread.currentThread().interrupt();
				} finally {
					finished.countDown();
				}
			}).start();
		}

		startGate.countDown();
		assertTrue(finished.await(30, TimeUnit.SECONDS), "los hilos no terminaron a tiempo");

		// Sin el candado por instancia, los indices internos de la OWL API
		// quedarian inconsistentes y aca faltarian clases.
		assertEquals(threads * perThread, ontology.getClasses().size());
	}

	@Test
	@DisplayName("dos instancias trabajadas en paralelo no se mezclan")
	void parallelInstancesDoNotMix(@TempDir Path dir) throws Exception {
		ProjectOntology alfa = loaded(dir, "alfa");
		ProjectOntology beta = loaded(dir, "beta");

		int perInstance = 200;
		CountDownLatch finished = new CountDownLatch(2);

		Runnable writeToAlpha = () -> {
			for (int i = 0; i < perInstance; i++) alfa.addClass(BASE + "A" + i);
			finished.countDown();
		};
		Runnable writeToBeta = () -> {
			for (int i = 0; i < perInstance; i++) beta.addClass(BASE + "B" + i);
			finished.countDown();
		};

		new Thread(writeToAlpha).start();
		new Thread(writeToBeta).start();
		assertTrue(finished.await(30, TimeUnit.SECONDS), "los hilos no terminaron a tiempo");

		List<String> alphaClasses = alfa.getClasses();
		List<String> betaClasses = beta.getClasses();

		assertEquals(perInstance, alphaClasses.size());
		assertEquals(perInstance, betaClasses.size());
		assertTrue(alphaClasses.stream().allMatch(c -> c.contains("#A")), "clases de beta en alfa");
		assertTrue(betaClasses.stream().allMatch(c -> c.contains("#B")), "clases de alfa en beta");
	}

	@Test
	@DisplayName("guardar y volver a cargar conserva el contenido")
	void saveAndReloadKeepsContent(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "alfa");
		ontology.addClass(BASE + "Persistida");

		Path target = dir.resolve("guardada.owl");
		assertTrue(ontology.saveOntology(target.toString()).startsWith("OK"));

		// Es lo que hace posible liberar de memoria sin perder trabajo: el
		// archivo alcanza para reconstruir el estado exacto.
		ProjectOntology reloaded = new ProjectOntology();
		assertTrue(reloaded.loadOntology(target.toString()).startsWith("OK:"));
		assertEquals(List.of(BASE + "Persistida"), reloaded.getClasses());
	}

	/** Ontologia con dominio, rango y caracteristicas ya puestos, para el detalle en lote. */
	private static final String WITH_DETAILS = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
			     xmlns:xsd="http://www.w3.org/2001/XMLSchema#"
			     xml:base="http://example.org/detalle">
			    <owl:Ontology rdf:about="http://example.org/detalle"/>
			    <owl:Class rdf:about="http://example.org/t#Persona"/>
			    <owl:DatatypeProperty rdf:about="http://example.org/t#edad">
			        <rdf:type rdf:resource="http://www.w3.org/2002/07/owl#FunctionalProperty"/>
			        <rdfs:domain rdf:resource="http://example.org/t#Persona"/>
			        <rdfs:range rdf:resource="http://www.w3.org/2001/XMLSchema#int"/>
			    </owl:DatatypeProperty>
			    <owl:DatatypeProperty rdf:about="http://example.org/t#apodo"/>
			    <owl:ObjectProperty rdf:about="http://example.org/t#conoce">
			        <rdf:type rdf:resource="http://www.w3.org/2002/07/owl#TransitiveProperty"/>
			        <rdfs:domain rdf:resource="http://example.org/t#Persona"/>
			    </owl:ObjectProperty>
			    <owl:ObjectProperty rdf:about="http://example.org/t#visita"/>
			</rdf:RDF>
			""";

	private ProjectOntology withDetails(Path dir) throws IOException {
		Path file = dir.resolve("detalle.owl");
		Files.writeString(file, WITH_DETAILS);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	@Test
	@DisplayName("el detalle en lote de data properties coincide con preguntar una por una")
	void batchDataDetailsMatchSingle(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withDetails(dir);

		List<String> rows = ontology.getDataPropertiesDetail();
		assertEquals(ontology.getDataProperties().size(), rows.size());

		for (String row : rows) {
			// -1 conserva los campos vacios del final: una propiedad sin
			// caracteristicas tiene que seguir teniendo su columna.
			String[] fields = row.split("\\|\\|", -1);
			assertEquals(4, fields.length, row);

			String iri = fields[0];
			assertEquals(ontology.getDataPropertyDomain(iri), fields[1], "dominio de " + iri);
			assertEquals(ontology.getDataPropertyRange(iri), fields[2], "rango de " + iri);
			assertEquals(
					String.join(",", ontology.getDataPropertyCharacteristics(iri)),
					fields[3],
					"caracteristicas de " + iri);
		}
	}

	@Test
	@DisplayName("el detalle en lote de object properties coincide con preguntar una por una")
	void batchObjectDetailsMatchSingle(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withDetails(dir);

		List<String> rows = ontology.getObjectPropertiesDetail();
		assertEquals(ontology.getObjectProperties().size(), rows.size());

		for (String row : rows) {
			String[] fields = row.split("\\|\\|", -1);
			assertEquals(3, fields.length, row);

			String iri = fields[0];
			assertEquals(ontology.getPropertyDomain(iri), fields[1], "dominio de " + iri);
			assertEquals(
					String.join(",", ontology.getObjectPropertyCharacteristics(iri)),
					fields[2],
					"caracteristicas de " + iri);
		}
	}

	@Test
	@DisplayName("el detalle en lote trae los valores esperados")
	void batchDetailsBringExpectedValues(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withDetails(dir);

		assertEquals(
				List.of(
						"http://example.org/t#apodo||||||",
						"http://example.org/t#edad||http://example.org/t#Persona"
								+ "||http://www.w3.org/2001/XMLSchema#int||functional"),
				ontology.getDataPropertiesDetail());

		assertEquals(
				List.of(
						"http://example.org/t#conoce||http://example.org/t#Persona||transitive",
						"http://example.org/t#visita||||"),
				ontology.getObjectPropertiesDetail());
	}

	@Test
	@DisplayName("sin ontologia cargada el detalle en lote viene vacio")
	void batchDetailsWithoutOntology() {
		ProjectOntology ontology = new ProjectOntology();

		assertTrue(ontology.getDataPropertiesDetail().isEmpty());
		assertTrue(ontology.getObjectPropertiesDetail().isEmpty());
	}

	@Test
	@DisplayName("una instancia nueva no tiene ontologia cargada")
	void newInstanceIsEmpty() {
		ProjectOntology ontology = new ProjectOntology();

		assertEquals("", ontology.getLoadedPath());
		assertTrue(ontology.getClasses().isEmpty());
		assertNotEquals(null, ontology.getMissingImports());
	}

	// ------------------------------------------------------------------
	// Anotaciones: el literal tiene que sobrevivir la ida y la vuelta.
	//
	// La lectura devolvia `axiom.getValue().toString()`, o sea el literal ya
	// serializado -"Mapa"@pt, con comillas y etiqueta-, y la escritura creaba un
	// xsd:string cuyo TEXTO era lo que recibia. Cada edicion metia el literal
	// anterior adentro de uno nuevo, y quitar una anotacion con idioma devolvia
	// OK sin sacar nada, porque buscaba un axioma que no existia.
	// ------------------------------------------------------------------

	private static final String WITH_LANGUAGE = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
			     xml:base="http://example.org/t">
			    <owl:Ontology rdf:about="http://example.org/t"/>
			    <owl:Class rdf:about="http://example.org/t#American">
			        <rdfs:comment xml:lang="pt">Mapa</rdfs:comment>
			    </owl:Class>
			</rdf:RDF>
			""";

	private ProjectOntology withLanguage(Path dir) throws IOException {
		Path file = dir.resolve("idioma.owl");
		Files.writeString(file, WITH_LANGUAGE);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	@Test
	@DisplayName("una anotacion se lee como texto, con su idioma y tipo aparte")
	void annotationReadsAsText(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withLanguage(dir);

		Map<String, String> row = ontology.getAnnotationAssertions("mapa").get(0);

		// El texto, no la serializacion: antes venia "Mapa"@pt, con comillas.
		assertEquals("Mapa", row.get("value"));
		assertEquals("pt", row.get("lang"));
		assertEquals("http://www.w3.org/1999/02/22-rdf-syntax-ns#langString",
				row.get("datatype"));
	}

	@Test
	@DisplayName("quitar una anotacion con idioma la quita de verdad")
	void removeAnnotationWithLanguage(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withLanguage(dir);
		Map<String, String> row = ontology.getAnnotationAssertions("mapa").get(0);

		String result = ontology.removeAnnotationAssertion(
				BASE + "American", row.get("property"), row.get("value"),
				row.get("lang"), row.get("datatype"));

		assertEquals("OK", result);
		assertTrue(ontology.getAnnotationAssertions("mapa").isEmpty(),
				"devolvio OK pero la anotacion sigue ahi");
	}

	@Test
	@DisplayName("quitar algo que no coincide avisa en vez de callarse")
	void removingNonMatchingIsReported(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withLanguage(dir);
		Map<String, String> row = ontology.getAnnotationAssertions("mapa").get(0);

		// El mismo texto pero sin el idioma: no es el mismo axioma.
		String result = ontology.removeAnnotationAssertion(
				BASE + "American", row.get("property"), row.get("value"), "", "");

		assertTrue(result.startsWith("ERROR:"), "se fue en silencio: " + result);
		assertFalse(ontology.getAnnotationAssertions("mapa").isEmpty());
	}

	@Test
	@DisplayName("editar una anotacion no la envuelve ni le pierde el idioma")
	void editingKeepsTheLanguage(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = withLanguage(dir);
		Map<String, String> before = ontology.getAnnotationAssertions("mapa").get(0);

		// Lo que hace la pantalla al editar: sacar la vieja y poner la nueva.
		assertEquals("OK", ontology.removeAnnotationAssertion(
				BASE + "American", before.get("property"), before.get("value"),
				before.get("lang"), before.get("datatype")));
		assertEquals("OK", ontology.addAnnotationAssertion(
				BASE + "American", before.get("property"), "Mapa de Portugal",
				before.get("lang"), before.get("datatype")));

		List<Map<String, String>> after = ontology.getAnnotationAssertions("mapa");
		assertEquals(1, after.size(), "quedo un duplicado");
		assertEquals("Mapa de Portugal", after.get(0).get("value"));
		assertEquals("pt", after.get(0).get("lang"), "se perdio la traduccion");
	}

	// ------------------------------------------------------------------
	// Crear sobre una IRI ocupada
	//
	// Antes esto no fallaba: agregar una declaracion que ya esta es agregar un
	// elemento a un conjunto que ya lo tiene, asi que no cambiaba nada y
	// devolvia OK. El usuario creia que habia creado la entidad y los axiomas
	// que le ponia despues caian sobre la que ya existia.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("crear sobre una IRI libre sigue funcionando")
	void createWithFreeIri(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "libre");

		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		assertEquals("OK", ontology.addIndividual(BASE + "unaPizza"));
		assertEquals("OK", ontology.addObjectProperty(BASE + "tieneIngrediente"));
		assertEquals("OK", ontology.addDataProperty(BASE + "precio"));
	}

	@Test
	@DisplayName("crear una clase que ya existe se rechaza")
	void creatingExistingClassIsRejected(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "repetida");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));

		String result = ontology.addClass(BASE + "Pizza");

		assertTrue(result.startsWith("ERROR:"), "se fue en silencio: " + result);
		assertTrue(result.contains("una clase"), result);
	}

	@Test
	@DisplayName("el rechazo dice que tipo ocupa la IRI")
	void rejectionNamesTheOccupyingKind(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "punning");
		assertEquals("OK", ontology.addObjectProperty(BASE + "tienePizza"));

		// Declarar clase una IRI que ya es propiedad es punning: OWL 2 DL lo
		// admite bajo restricciones y casi nunca es lo que alguien quiso. Sin el
		// tipo en el mensaje, el usuario no entiende por que esta tomada una IRI
		// que no ve entre las clases.
		String result = ontology.addClass(BASE + "tienePizza");

		assertTrue(result.startsWith("ERROR:"), "dejo hacer punning: " + result);
		assertTrue(result.contains("una object property"), result);
	}

	@Test
	@DisplayName("los cuatro tipos de entidad rechazan igual")
	void allFourKindsReject(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "cuatro");
		assertEquals("OK", ontology.addClass(BASE + "Ocupada"));

		assertTrue(ontology.addClass(BASE + "Ocupada").startsWith("ERROR:"));
		assertTrue(ontology.addIndividual(BASE + "Ocupada").startsWith("ERROR:"));
		assertTrue(ontology.addObjectProperty(BASE + "Ocupada").startsWith("ERROR:"));
		assertTrue(ontology.addDataProperty(BASE + "Ocupada").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("una IRI nombrada por un axioma tambien esta ocupada")
	void iriNamedByAxiomIsTaken(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "sindeclarar");
		assertEquals("OK", ontology.addClass(BASE + "Comida"));
		// Pizza queda en la firma por el axioma, sin declaracion propia.
		assertEquals("OK", ontology.addSubClassOf(BASE + "Pizza", BASE + "Comida"));

		// Aca agregar la declaracion si cambiaria el archivo, asi que no es el
		// no-op de siempre. Se rechaza igual: la clase ya existe y tiene axiomas,
		// y quien la "crea" cree estar empezando una nueva.
		String result = ontology.addClass(BASE + "Pizza");

		assertTrue(result.startsWith("ERROR:"), "se fue en silencio: " + result);
	}

	@Test
	@DisplayName("crear una propiedad con detalles tambien rechaza")
	void createPropertyWithDetailsRejects(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "detallada");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		assertEquals("OK", ontology.addClass(BASE + "Ingrediente"));
		assertEquals("OK", ontology.addObjectProperty(BASE + "tieneIngrediente"));
		int axiomsBefore = ontology.allAxioms().size();

		// Este camino no era el no-op de los otros: el domain y el range se le
		// habrian colgado a la propiedad que ya existia.
		String result = ontology.addObjectPropertyWithDomainRange(
				BASE + "tieneIngrediente", BASE + "Pizza", BASE + "Ingrediente");

		assertTrue(result.startsWith("ERROR:"), "se fue en silencio: " + result);
		assertEquals(axiomsBefore, ontology.allAxioms().size(),
				"le colgo domain y range a la propiedad que ya estaba");
	}

	@Test
	@DisplayName("rechazar no toca la ontologia ni el diario")
	void rejectionHasNoEffects(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "sinefecto");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		int axiomsBefore = ontology.allAxioms().size();
		String journalBefore = ontology.getPendingChangesJson(0);

		assertTrue(ontology.addClass(BASE + "Pizza").startsWith("ERROR:"));

		assertEquals(axiomsBefore, ontology.allAxioms().size(), "escribio algo igual");
		assertEquals(journalBefore, ontology.getPendingChangesJson(0),
				"anoto en el diario un cambio que no ocurrio");
	}

	// ------------------------------------------------------------------
	// Renombrar sobre una IRI ocupada.
	//
	// La OWL API no lo impide: changeIRI fusiona las dos entidades en una sola
	// y sin avisar. Una fusion no se deshace renombrando de vuelta, asi que
	// tampoco se puede auditar como un renombre; hasta que exista una operacion
	// de fusionar aparte, se rechaza.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("renombrar a una IRI libre sigue funcionando")
	void renameToFreeIri(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "renombre");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));

		assertEquals("OK", ontology.renameEntity(BASE + "Pizza", BASE + "Pizza2"));

		assertTrue(ontology.getClasses().contains(BASE + "Pizza2"),
				ontology.getClasses().toString());
		assertFalse(ontology.getClasses().contains(BASE + "Pizza"),
				ontology.getClasses().toString());
	}

	@Test
	@DisplayName("renombrar sobre una IRI ocupada se rechaza")
	void renameOntoTakenIri(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "fusion");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		assertEquals("OK", ontology.addClass(BASE + "Tarta"));

		String result = ontology.renameEntity(BASE + "Pizza", BASE + "Tarta");

		assertTrue(result.startsWith("ERROR:"), "fusiono en silencio: " + result);
		assertTrue(result.contains("una clase"), result);
	}

	@Test
	@DisplayName("el renombre rechazado no fusiona ni pierde axiomas")
	void rejectedRenameDoesNotMerge(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "nopierde");
		assertEquals("OK", ontology.addClass(BASE + "Comida"));
		assertEquals("OK", ontology.addSubClassOf(BASE + "Pizza", BASE + "Comida"));
		assertEquals("OK", ontology.addSubClassOf(BASE + "Tarta", BASE + "Comida"));
		int axiomsBefore = ontology.allAxioms().size();
		String journalBefore = ontology.getPendingChangesJson(0);

		// Es el contraejemplo que decide el diseño: los dos SubClassOf colapsan
		// en uno solo y despues ningun renombre de vuelta los separa, porque se
		// pierde cual axioma era de cual.
		assertTrue(ontology.renameEntity(BASE + "Pizza", BASE + "Tarta").startsWith("ERROR:"));

		assertEquals(axiomsBefore, ontology.allAxioms().size(), "colapso axiomas");
		assertEquals(2, ontology.getSubClassRelations().size(),
				ontology.getSubClassRelations().toString());
		assertEquals(journalBefore, ontology.getPendingChangesJson(0),
				"anoto en el diario un cambio que no ocurrio");
	}

	@Test
	@DisplayName("el rechazo del renombre dice que tipo ocupa la IRI")
	void renameRejectionNamesTheKind(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "renombrepunning");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		assertEquals("OK", ontology.addObjectProperty(BASE + "tieneIngrediente"));

		String result = ontology.renameEntity(BASE + "Pizza", BASE + "tieneIngrediente");

		assertTrue(result.startsWith("ERROR:"), result);
		assertTrue(result.contains("una object property"), result);
	}

	@Test
	@DisplayName("renombrar a la misma IRI no es un error")
	void renameToSameIri(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "mismairi");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		int axiomsBefore = ontology.allAxioms().size();

		// La entidad ya se llama asi: no hay nada que hacer y nada que reportar.
		// Sin este caso aparte, el chequeo de ocupacion la encontraria a ella
		// misma y rechazaria un renombre que no molesta a nadie.
		assertEquals("OK", ontology.renameEntity(BASE + "Pizza", BASE + "Pizza"));

		assertEquals(axiomsBefore, ontology.allAxioms().size());
	}

	@Test
	@DisplayName("el listado de axiomas manda la notacion logica con las IRIs")
	void listingCarriesLogicalNotationWithIris(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "logica");
		assertEquals("OK", ontology.addClass(BASE + "Comida"));
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));
		assertEquals("OK", ontology.addSubClassOf(BASE + "Pizza", BASE + "Comida"));

		String withIris = null;
		for (java.util.Map<String, Object> row : ontology.getAxiomEntries(null, null)) {
			if ("SubClassOf".equals(row.get("typeId"))) {
				withIris = (String) row.get("logicIris");
			}
		}

		// El texto resuelto queda congelado con el modo que hubiera al armarlo, y
		// despues la lista mostraba el nombre corto mientras el arbol de al lado
		// mostraba la etiqueta. Con las IRIs, el nombre se resuelve al dibujar.
		assertTrue(withIris != null, "no aparecio el SubClassOf con logicIris en el listado");
		assertTrue(withIris.contains("<" + BASE + "Pizza>"), withIris);
		assertTrue(withIris.contains("<" + BASE + "Comida>"), withIris);
	}

	@Test
	@DisplayName("la busqueda de axiomas encuentra por el nombre que se ve en el modo elegido")
	void axiomSearchUsesDisplayedName(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "busqueda");
		assertEquals("OK", ontology.addClass(BASE + "MeatTopping"));
		assertEquals("OK", ontology.addClass(BASE + "Topping"));
		assertEquals("OK", ontology.addSubClassOf(BASE + "MeatTopping", BASE + "Topping"));
		org.semanticweb.owlapi.model.OWLOntology owl = ontology.ontology();
		org.semanticweb.owlapi.model.OWLDataFactory df = owl.getOWLOntologyManager().getOWLDataFactory();
		owl.getOWLOntologyManager().addAxiom(owl, df.getOWLAnnotationAssertionAxiom(
				df.getRDFSLabel(), org.semanticweb.owlapi.model.IRI.create(BASE + "MeatTopping"),
				df.getOWLLiteral("CoberturaDeCarne", "es")));

		com.fasterxml.jackson.databind.ObjectMapper json = new com.fasterxml.jackson.databind.ObjectMapper();
		// En espaniol la pantalla dice CoberturaDeCarne: eso es lo que se escribe.
		com.fasterxml.jackson.databind.JsonNode page =
				json.readTree(ontology.getAxiomsJson("coberturadecarne", "", TestJson.byLabel("es"), 100, 0));
		assertEquals(1, page.get("total").asInt(), page.toString());
		// Por la IRI se sigue encontrando, en cualquier modo.
		page = json.readTree(ontology.getAxiomsJson("MeatTopping", "", null, 100, 0));
		assertEquals(1, page.get("total").asInt(), page.toString());
	}

	// ------------------------------------------------------------------
	// Propiedades de anotacion.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("el prefijo corto se expande a la IRI del vocabulario")
	void shortPrefixExpands(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "prefijo");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));

		assertEquals("OK", ontology.addAnnotationAssertion(BASE + "Pizza", "rdfs:label", "Pizza"));

		// Sin expandir, `rdfs:label` seria una IRI con esquema `rdfs` y la
		// anotacion colgaria de una propiedad que no es rdfs:label: la entidad
		// nunca conseguiria etiqueta.
		assertEquals("Pizza",
				ontology.getLabelsOf(org.semanticweb.owlapi.model.IRI.create(BASE + "Pizza"))
						.get(""));
	}

	@Test
	@DisplayName("un prefijo desconocido se deja como vino")
	void unknownPrefixIsLeftAsIs(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "raro");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));

		// Inventarle un espacio de nombres seria peor que el error que el usuario
		// va a ver: la anotacion quedaria en un vocabulario que nadie eligio.
		assertEquals("OK", ontology.addAnnotationAssertion(BASE + "Pizza", "raro:algo", "x"));
		assertTrue(ontology.getLabelsOf(
				org.semanticweb.owlapi.model.IRI.create(BASE + "Pizza")).isEmpty());
	}

	@Test
	@DisplayName("el catalogo trae las estandar y las que la ontologia declara")
	void annotationCatalog(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "catalogo");
		assertEquals("OK", ontology.addAnnotationProperty(BASE + "definicion"));

		String json = ontology.getAnnotationPropertiesJson();

		// Las estandar estan siempre, aunque la ontologia no las declare: son las
		// que casi siempre se quieren.
		assertTrue(json.contains("rdf-schema#label"), json);
		assertTrue(json.contains("skos/core#definition"), json);
		// Y la propia, recien creada.
		assertTrue(json.contains(BASE + "definicion"), json);
	}

	@Test
	@DisplayName("crear una propiedad de anotacion sobre una IRI ocupada se rechaza")
	void annotationPropertyRespectsTheGuard(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "ocupada");
		assertEquals("OK", ontology.addClass(BASE + "Pizza"));

		assertTrue(ontology.addAnnotationProperty(BASE + "Pizza").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("el catalogo ofrece las nueve de anotacion que define OWL 2")
	void catalogOffersOwlAnnotationProperties(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "catalogo");
		// Declaradas en la firma, que es el caso real: casi toda ontologia usa
		// estas tres. Al pisarles el nombre quedaban como "label", "comment" y
		// "versionInfo", sin decir de que vocabulario eran.
		ontology.addAnnotationProperty("http://www.w3.org/2000/01/rdf-schema#label");
		ontology.addAnnotationProperty("http://www.w3.org/2000/01/rdf-schema#comment");
		ontology.addAnnotationProperty("http://www.w3.org/2002/07/owl#versionInfo");

		String json = ontology.getAnnotationPropertiesJson();
		// Las tres de version son las que faltaban, y son justo las que
		// describen la relacion con las ontologias anteriores.
		for (String name : new String[] {
				"rdfs:label", "rdfs:comment", "rdfs:seeAlso", "rdfs:isDefinedBy",
				"owl:versionInfo", "owl:deprecated", "owl:priorVersion",
				"owl:backwardCompatibleWith", "owl:incompatibleWith"}) {
			assertTrue(json.contains("\"" + name + "\""), name + " falta en " + json);
		}
	}

	// ------------------------------------------------------------------
	// Dominios y rangos: son varios, no uno.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("una propiedad de objeto declara todos sus dominios y rangos")
	void objectPropertyDeclaresAllDomains(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "acotaciones");
		String prop = BASE + "hasTopping";
		ontology.addObjectProperty(prop);
		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "Calzone");
		ontology.addClass(BASE + "Topping");

		ontology.addObjectPropertyDomain(prop, BASE + "Pizza");
		ontology.addObjectPropertyDomain(prop, BASE + "Calzone");
		ontology.addObjectPropertyRange(prop, BASE + "Topping");

		// Los dos, no el primero: en OWL valen todos a la vez y el panel
		// mostraba uno solo escondiendo el resto.
		List<Map<String, Object>> domains = ontology.getPropertyDomains(prop, "object");
		assertEquals(2, domains.size(), domains.toString());
		assertEquals(BASE + "Calzone", domains.get(0).get("value"));
		assertEquals(Boolean.TRUE, domains.get(0).get("named"));

		assertEquals(1, ontology.getPropertyRanges(prop, "object").size());

		// Y quitar uno deja el otro en pie.
		assertEquals("OK", ontology.removeObjectPropertyDomain(prop, BASE + "Calzone"));
		domains = ontology.getPropertyDomains(prop, "object");
		assertEquals(1, domains.size());
		assertEquals(BASE + "Pizza", domains.get(0).get("value"));
	}

	@Test
	@DisplayName("una propiedad de datos declara sus tipos de rango")
	void dataPropertyDeclaresItsRanges(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "acotadatos");
		String prop = BASE + "hasCalories";
		ontology.addDataProperty(prop);
		ontology.addClass(BASE + "Pizza");

		ontology.addDataPropertyDomain(prop, BASE + "Pizza");
		ontology.addDataPropertyRange(prop, "http://www.w3.org/2001/XMLSchema#int");

		assertEquals(1, ontology.getPropertyDomains(prop, "data").size());
		List<Map<String, Object>> ranges = ontology.getPropertyRanges(prop, "data");
		assertEquals(1, ranges.size(), ranges.toString());
		assertEquals("http://www.w3.org/2001/XMLSchema#int", ranges.get(0).get("value"));
		assertEquals(Boolean.TRUE, ranges.get(0).get("named"));
	}

	@Test
	@DisplayName("un dominio anonimo se lee pero no se marca como quitable")
	void anonymousDomainIsReadButNotRemovable(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "anonimo");
		String prop = BASE + "hasTopping";
		ontology.addObjectProperty(prop);
		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "Calzone");

		// Un dominio que es una union de dos clases: se escribe desde la
		// pestania de axiomas y no tiene IRI con la cual quitarlo desde el panel.
		org.semanticweb.owlapi.model.OWLOntology owl = ontology.ontology();
		OWLDataFactory factory = owl.getOWLOntologyManager().getOWLDataFactory();
		owl.getOWLOntologyManager().addAxiom(owl, factory.getOWLObjectPropertyDomainAxiom(
				factory.getOWLObjectProperty(IRI.create(prop)),
				factory.getOWLObjectUnionOf(
						factory.getOWLClass(IRI.create(BASE + "Pizza")),
						factory.getOWLClass(IRI.create(BASE + "Calzone")))));

		List<Map<String, Object>> domains = ontology.getPropertyDomains(prop, "object");
		assertEquals(1, domains.size(), domains.toString());
		assertEquals(Boolean.FALSE, domains.get(0).get("named"));
	}

	@Test
	@DisplayName("el panel de una propiedad de objeto sabe sus relaciones")
	void objectPropertyPanelKnowsItsRelations(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "relaciones");
		String hasTopping = BASE + "hasTopping";
		String hasIngredient = BASE + "hasIngredient";
		String isToppingOf = BASE + "isToppingOf";
		String hasBase = BASE + "hasBase";
		for (String prop : new String[] {hasTopping, hasIngredient, isToppingOf, hasBase}) {
			ontology.addObjectProperty(prop);
		}

		ontology.addSubObjectPropertyOf(hasTopping, hasIngredient);
		ontology.addInverseObjectProperties(hasTopping, isToppingOf);
		ontology.addEquivalentObjectProperties(hasTopping, hasBase);

		assertEquals(hasIngredient,
				ontology.getPropertyRelations(hasTopping, "object", "super").get(0).get("value"));
		assertEquals(isToppingOf,
				ontology.getPropertyRelations(hasTopping, "object", "inverse").get(0).get("value"));
		assertEquals(hasBase,
				ontology.getPropertyRelations(hasTopping, "object", "equivalent").get(0).get("value"));

		// La relacion se ve desde los dos lados: es el mismo axioma.
		assertEquals(hasTopping,
				ontology.getPropertyRelations(isToppingOf, "object", "inverse").get(0).get("value"));
	}

	@Test
	@DisplayName("una disjuncion entre tres no se deshace sacandole una")
	void disjointnessAmongThreeIsNotRemovableFromPanel(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "disjuntas");
		String a = BASE + "hasTopping";
		String b = BASE + "hasBase";
		String c = BASE + "hasCountry";
		for (String prop : new String[] {a, b, c}) {
			ontology.addObjectProperty(prop);
		}

		// Entre dos: se puede quitar desde el panel.
		ontology.addDisjointObjectProperties(List.of(a, b));
		List<Map<String, Object>> ofTwo = ontology.getPropertyRelations(a, "object", "disjoint");
		assertEquals(1, ofTwo.size(), ofTwo.toString());
		assertEquals(Boolean.TRUE, ofTwo.get(0).get("removable"));

		// Entre tres: se ven las otras dos, pero sacar una sola no es quitar el
		// axioma sino reescribirlo, asi que el panel no lo ofrece.
		ontology.addDisjointObjectProperties(List.of(a, b, c));
		List<Map<String, Object>> ofThree = ontology.getPropertyRelations(a, "object", "disjoint");
		assertEquals(3, ofThree.size(), ofThree.toString());
		assertTrue(ofThree.stream().anyMatch(row -> Boolean.FALSE.equals(row.get("removable"))),
				ofThree.toString());
	}

	@Test
	@DisplayName("una propiedad de datos no tiene inversa")
	void dataPropertyHasNoInverse(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "sininversa");
		String price = BASE + "hasPrice";
		String amount = BASE + "hasAmount";
		ontology.addDataProperty(price);
		ontology.addDataProperty(amount);
		ontology.addSubDataPropertyOf(price, amount);

		assertEquals(amount,
				ontology.getPropertyRelations(price, "data", "super").get(0).get("value"));
		// OWL no la define: el valor de una propiedad de datos es un literal, y
		// un literal no apunta a nadie.
		assertTrue(ontology.getPropertyRelations(price, "data", "inverse").isEmpty());
	}

	@Test
	@DisplayName("la seccion de propiedades trae la jerarquia para el arbol")
	void propertiesSectionBringsHierarchy(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "jerarquiaprops");
		String hasBase = BASE + "hasBase";
		String hasIngredient = BASE + "hasIngredient";
		String price = BASE + "hasPrice";
		String amount = BASE + "hasAmount";

		ontology.addObjectProperty(hasBase);
		ontology.addObjectProperty(hasIngredient);
		ontology.addSubObjectPropertyOf(hasBase, hasIngredient);
		ontology.addDataProperty(price);
		ontology.addDataProperty(amount);
		ontology.addSubDataPropertyOf(price, amount);

		// Las dos clases de propiedad viajan en la misma lista: el explorador
		// muestra una por vez y filtra por la que este mirando.
		String json = ontology.getPropertiesJson(null);
		assertTrue(json.contains("\"subproperty_relations\""), json);
		assertTrue(json.contains("\"sub\":\"" + hasBase + "\",\"super\":\"" + hasIngredient + "\""),
				json);
		assertTrue(json.contains("\"sub\":\"" + price + "\",\"super\":\"" + amount + "\""), json);
	}

	// ------------------------------------------------------------------
	// La cabecera del documento: IRI, version y anotaciones.
	//
	// No son axiomas, asi que el diario no las ve: se comparan por foto
	// contra la que quedo en el archivo.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("cambiar la IRI de la ontologia no renombra ninguna entidad")
	void changingIriDoesNotRenameEntities(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "identidad");
		ontology.addClass(BASE + "Pizza");

		assertEquals("OK", ontology.setOntologyId(
				"http://example.org/pizzas", "http://example.org/pizzas/1.0"));

		String overview = ontology.getOntologyOverviewJson();
		assertTrue(overview.contains("\"iri\":\"http://example.org/pizzas\""), overview);
		assertTrue(overview.contains("\"version_iri\":\"http://example.org/pizzas/1.0\""), overview);
		// La clase conserva la suya: el espacio de nombres de una entidad no
		// tiene por que ser el del documento.
		assertTrue(ontology.getClasses().contains(BASE + "Pizza"));
	}

	@Test
	@DisplayName("una ontologia sin IRI no puede declarar version")
	void noIriNoVersion(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "siniri");

		assertTrue(ontology.setOntologyId("", "http://example.org/v1")
				.startsWith("ERROR:"));
		// Y una IRI que no es absoluta tampoco sirve.
		assertTrue(ontology.setOntologyId("pizzas", "").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("una ontologia anonima no tiene IRI, y sus entidades sobreviven a guardar")
	void anonymousOntology(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("anonima.owl");
		Files.writeString(file, """
				<?xml version="1.0"?>
				<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
				     xmlns:owl="http://www.w3.org/2002/07/owl#">
				    <owl:Ontology/>
				</rdf:RDF>
				""");
		OWLGateway gateway = new OWLGateway();
		ProjectOntology ontology = gateway.forProject(7);
		assertEquals("OK:", ontology.loadOntology(file.toString()));
		assertEquals("", ontology.getOntologyIRI());
		assertEquals("urn:ontoitera:project:7", ontology.getEntityIriStart());

		// Otro proyecto con el mismo archivo no genera la misma IRI.
		ProjectOntology other = gateway.forProject(8);
		assertEquals("OK:", other.loadOntology(file.toString()));
		assertEquals("urn:ontoitera:project:8", other.getEntityIriStart());

		String iri = ontology.getEntityIriStart() + "#Pizza";
		assertEquals("OK", ontology.addClass(iri));
		assertEquals("OK", ontology.saveOntology(file.toString()));

		ProjectOntology reloaded = new ProjectOntology();
		assertEquals("OK:", reloaded.loadOntology(file.toString()));
		assertTrue(reloaded.getClasses().contains(iri));
		assertEquals("", reloaded.getOntologyIRI(), "guardar no le inventa una IRI");
	}

	@Test
	@DisplayName("los cambios de cabecera figuran entre los pendientes")
	void headerChangesArePending(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "pendiente");
		assertFalse(ontology.hasPendingChanges());

		// Cambiar la IRI no mueve ningun axioma. Sin la foto, guardar se
		// rechazaba con "no hay cambios" y el cambio quedaba sin auditar.
		assertEquals("OK", ontology.setOntologyId("http://example.org/otra", ""));
		assertTrue(ontology.hasPendingChanges());

		String diff = ontology.getPendingChangesJson(0);
		assertTrue(diff.contains("\"kind\":\"ontology_iri\""), diff);
		assertTrue(diff.contains("\"after\":\"http://example.org/otra\""), diff);
		// Y ningun axioma se movio: el cambio es solo de cabecera.
		assertTrue(diff.contains("\"added_total\":0"), diff);
	}

	@Test
	@DisplayName("anotar la ontologia tambien queda pendiente, y se cancela solo")
	void annotatingOntologyIsPending(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "anotapendiente");
		String title = "http://purl.org/dc/terms/title";

		assertEquals("OK", ontology.addOntologyAnnotation(title, "Pizzas", "es", ""));
		assertTrue(ontology.hasPendingChanges());
		String diff = ontology.getPendingChangesJson(0);
		assertTrue(diff.contains("\"kind\":\"annotation\""), diff);
		assertTrue(diff.contains("Pizzas"), diff);

		// Al sacarla vuelve al estado del archivo: el neto es no haber tocado
		// nada, igual que con un axioma que entra y sale.
		assertEquals("OK", ontology.removeOntologyAnnotation(title, "Pizzas", "es", ""));
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("volver la IRI a la anterior deja de ser un cambio")
	void revertingIriCancelsChange(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "ida-y-vuelta");
		String original = "http://example.org/ida-y-vuelta";

		assertEquals("OK", ontology.setOntologyId("http://example.org/otra", ""));
		assertTrue(ontology.hasPendingChanges());

		assertEquals("OK", ontology.setOntologyId(original, ""));
		assertFalse(ontology.hasPendingChanges());
	}

	@Test
	@DisplayName("guardar deja la cabecera como referencia nueva")
	void savingRenewsHeaderSnapshot(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "guardacabecera");

		assertEquals("OK", ontology.setOntologyId("http://example.org/guardada", ""));
		assertEquals("OK", ontology.saveOntology(
				dir.resolve("guardacabecera.owl").toString()));

		// Lo que se acaba de escribir no es un cambio pendiente.
		assertFalse(ontology.hasPendingChanges());
	}

	// ------------------------------------------------------------------
	// La ficha de la ontologia.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("la ficha dice que ontologia es y cuanto tiene")
	void overviewDescribesOntology(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "ficha");
		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "Topping");
		ontology.addObjectProperty(BASE + "hasTopping");
		ontology.addDataProperty(BASE + "hasCalories");
		ontology.addIndividual(BASE + "Margherita");

		String json = ontology.getOntologyOverviewJson();
		assertTrue(json.contains("\"has_ontology\":true"), json);
		assertTrue(json.contains("http://example.org/ficha"), json);
		assertTrue(json.contains("\"classes\":2"), json);
		assertTrue(json.contains("\"object_properties\":1"), json);
		assertTrue(json.contains("\"data_properties\":1"), json);
		assertTrue(json.contains("\"individuals\":1"), json);
	}

	@Test
	@DisplayName("sin ontologia la ficha lo dice en vez de reventar")
	void overviewWithoutOntology() {
		// La pantalla abre en esta pestania, asi que es lo primero que se pide
		// cuando el proyecto todavia no tiene archivo.
		String json = new ProjectOntology().getOntologyOverviewJson();
		assertTrue(json.contains("\"has_ontology\":false"), json);
	}

	@Test
	@DisplayName("la ficha desglosa los axiomas por tipo")
	void overviewBreaksDownAxioms(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "desglose");
		ontology.addClass(BASE + "Pizza");
		ontology.addClass(BASE + "Comida");
		ontology.addSubClassOf(BASE + "Pizza", BASE + "Comida");
		ontology.addIndividual(BASE + "Margherita");
		ontology.addClassAssertion(BASE + "Pizza", BASE + "Margherita");

		String json = ontology.getOntologyOverviewJson();
		assertTrue(json.contains("\"subclass_of\":1"), json);
		assertTrue(json.contains("\"class_assertions\":1"), json);
		// Las declaraciones se cuentan aparte de los axiomas logicos: son tres
		// -dos clases y un individuo- y ninguna dice nada del dominio.
		assertTrue(json.contains("\"declarations\":3"), json);
	}

	@Test
	@DisplayName("la ficha trae los prefijos que el archivo declara")
	void overviewBringsPrefixes(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "prefijos");

		String json = ontology.getOntologyOverviewJson();
		// Los estandar los pone el parser de RDF/XML aunque el archivo sea
		// minimo, y son los que hacen que `owl:versionInfo` se pueda escribir.
		assertTrue(json.contains("\"owl:\""), json);
		assertTrue(json.contains("\"rdfs:\""), json);
		assertTrue(json.contains("www.w3.org/2002/07/owl#"), json);
	}

	@Test
	@DisplayName("editar una anotacion de la ontologia le conserva las suyas")
	void editingOntologyAnnotationKeepsItsAnnotations(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "editaontologia");
		String title = "http://purl.org/dc/terms/title";
		String source = "http://purl.org/dc/terms/source";

		// Una anotacion anotada: en OBO es lo normal, y es el caso que se
		// perdia al editar borrando y volviendo a escribir.
		OWLOntology owl = ontology.ontology();
		OWLDataFactory factory = owl.getOWLOntologyManager().getOWLDataFactory();
		OWLAnnotation note = factory.getOWLAnnotation(
				factory.getOWLAnnotationProperty(IRI.create(source)),
				factory.getOWLLiteral("Manchester"));
		owl.getOWLOntologyManager().applyChange(new AddOntologyAnnotation(owl,
				factory.getOWLAnnotation(
						factory.getOWLAnnotationProperty(IRI.create(title)),
						factory.getOWLLiteral("Pizzas", "es"),
						java.util.Collections.singleton(note))));

		assertEquals("OK", ontology.editOntologyAnnotation(
				title, "Pizzas", "es", "",
				title, "Ontologia de pizzas", "es", ""));

		String json = ontology.getOntologyAnnotationsJson();
		assertTrue(json.contains("Ontologia de pizzas"), json);
		assertFalse(json.contains("\"Pizzas\""), json);

		// La anotacion de la anotacion sigue ahi: se conto el axioma, no el texto.
		OWLAnnotation remaining = owl.getAnnotations().iterator().next();
		assertEquals(1, remaining.getAnnotations().size());
	}

	@Test
	@DisplayName("editar una anotacion de ontologia que no coincide avisa")
	void editingNonMatchingOntologyAnnotationIsReported(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "noestaba");
		String title = "http://purl.org/dc/terms/title";

		String result = ontology.editOntologyAnnotation(
				title, "No estaba", "", "",
				title, "Otra cosa", "", "");
		assertTrue(result.startsWith("ERROR:"), result);
		assertFalse(ontology.getOntologyAnnotationsJson().contains("Otra cosa"));
	}

	// ------------------------------------------------------------------
	// Anotaciones de la ontologia misma.
	// ------------------------------------------------------------------

	@Test
	@DisplayName("la ontologia se anota, se lee y se desanota")
	void ontologyIsAnnotated(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "cabecera");
		String title = "http://purl.org/dc/terms/title";

		assertEquals("OK", ontology.addOntologyAnnotation(title, "Ontologia de pizzas", "es", ""));
		assertEquals("OK", ontology.addOntologyAnnotation("owl:versionInfo", "1.0", "", ""));

		String json = ontology.getOntologyAnnotationsJson();
		assertTrue(json.contains("Ontologia de pizzas"), json);
		assertTrue(json.contains("\"lang\":\"es\""), json);
		// El prefijo corto se expande tambien aca.
		assertTrue(json.contains("owl#versionInfo"), json);

		assertEquals("OK", ontology.removeOntologyAnnotation(title, "Ontologia de pizzas", "es", ""));
		assertFalse(ontology.getOntologyAnnotationsJson().contains("Ontologia de pizzas"));
	}

	@Test
	@DisplayName("quitar una anotacion de ontologia que no coincide avisa")
	void removingNonMatchingOntologyAnnotationIsReported(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "nocoincide");
		String title = "http://purl.org/dc/terms/title";
		assertEquals("OK", ontology.addOntologyAnnotation(title, "Con idioma", "es", ""));

		// Mismo texto pero sin el idioma: no es la misma anotacion. Sin el aviso,
		// la pantalla diria que borro algo que sigue estando.
		assertTrue(ontology.removeOntologyAnnotation(title, "Con idioma", "", "").startsWith("ERROR:"));
		assertTrue(ontology.getOntologyAnnotationsJson().contains("Con idioma"));
	}

	// ------------------------------------------------------------------
	// Anotaciones que llevan anotaciones.
	//
	// En OBO es lo normal: la definicion de un termino de GO lleva sus
	// `hasDbXref`. En la OWL API un axioma con anotaciones no es igual al mismo
	// sin ellas, asi que armarlo a mano para buscarlo no lo encuentra.
	// ------------------------------------------------------------------

	/** Anota una entidad con una anotacion que a su vez lleva otra. */
	private void addAnnotatedAnnotation(ProjectOntology ontology, String subject,
			String property, String text, String xref) {
		org.semanticweb.owlapi.model.OWLOntology owl = ontology.ontology();
		var factory = owl.getOWLOntologyManager().getOWLDataFactory();
		var axiom = factory.getOWLAnnotationAssertionAxiom(
				factory.getOWLAnnotationProperty(org.semanticweb.owlapi.model.IRI.create(property)),
				org.semanticweb.owlapi.model.IRI.create(subject),
				factory.getOWLLiteral(text),
				java.util.List.of(factory.getOWLAnnotation(
						factory.getOWLAnnotationProperty(
								org.semanticweb.owlapi.model.IRI.create(BASE + "hasDbXref")),
						factory.getOWLLiteral(xref))));
		owl.getOWLOntologyManager().addAxiom(owl, axiom);
	}

	@Test
	@DisplayName("una anotacion con anotaciones propias se puede quitar")
	void annotatedAnnotationIsRemovable(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "quitaranotada");
		assertEquals("OK", ontology.addClass(BASE + "Termino"));
		addAnnotatedAnnotation(ontology, BASE + "Termino", BASE + "definition", "Un proceso.", "GOC:x");

		assertEquals("OK", ontology.removeAnnotationAssertion(
				BASE + "Termino", BASE + "definition", "Un proceso.",
				"", "http://www.w3.org/2001/XMLSchema#string"));
	}

	@Test
	@DisplayName("editar una anotacion anotada conserva lo que colgaba de ella")
	void editingKeepsAxiomAnnotations(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "editaranotada");
		assertEquals("OK", ontology.addClass(BASE + "Termino"));
		addAnnotatedAnnotation(ontology, BASE + "Termino", BASE + "definition", "Un proceso.", "GOC:x");

		// Solo se le agrega el idioma, que es lo que motivo el arreglo.
		assertEquals("OK", ontology.editAnnotationAssertion(
				BASE + "Termino",
				BASE + "definition", "Un proceso.", "", "http://www.w3.org/2001/XMLSchema#string",
				BASE + "definition", "Un proceso.", "en", ""));

		var axioms = ontology.ontology().getAnnotationAssertionAxioms(
				org.semanticweb.owlapi.model.IRI.create(BASE + "Termino"));
		assertEquals(1, axioms.size(), axioms.toString());
		var remaining = axioms.iterator().next();

		assertEquals("en", remaining.getValue().asLiteral().get().getLang());
		// Lo que colgaba del axioma sigue ahi: quitando y agregando de a dos
		// llamadas, el xref se perdia sin que nadie lo dijera.
		assertEquals(1, remaining.getAnnotations().size(), remaining.toString());
		assertTrue(remaining.getAnnotations().toString().contains("GOC:x"), remaining.toString());
	}

	@Test
	@DisplayName("una anotacion de ontologia con anotaciones propias se puede quitar")
	void annotatedOntologyAnnotationIsRemovable(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "ontoanotada");
		org.semanticweb.owlapi.model.OWLOntology owl = ontology.ontology();
		var factory = owl.getOWLOntologyManager().getOWLDataFactory();
		var annotation = factory.getOWLAnnotation(
				factory.getOWLAnnotationProperty(
						org.semanticweb.owlapi.model.IRI.create("http://purl.org/dc/terms/title")),
				factory.getOWLLiteral("Mi ontologia"),
				java.util.List.of(factory.getOWLAnnotation(
						factory.getOWLAnnotationProperty(
								org.semanticweb.owlapi.model.IRI.create(BASE + "fuente")),
						factory.getOWLLiteral("manual"))));
		owl.getOWLOntologyManager().applyChange(
				new org.semanticweb.owlapi.model.AddOntologyAnnotation(owl, annotation));

		assertEquals("OK", ontology.removeOntologyAnnotation(
				"http://purl.org/dc/terms/title", "Mi ontologia", "",
				"http://www.w3.org/2001/XMLSchema#string"));
		assertFalse(ontology.getOntologyAnnotationsJson().contains("Mi ontologia"));
	}
}
