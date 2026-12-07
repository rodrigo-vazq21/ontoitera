package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** El registro: una ontologia por proyecto y su liberacion por inactividad. */
class OWLGatewayTest {

	@Test
	@DisplayName("el mismo proyecto siempre devuelve la misma instancia")
	void sameProjectSameInstance() {
		OWLGateway gateway = new OWLGateway();

		ProjectOntology first = gateway.forProject(7);
		ProjectOntology second = gateway.forProject(7);

		assertSame(first, second);
	}

	@Test
	@DisplayName("cada proyecto tiene su propia instancia")
	void differentProjectsDifferentInstances() {
		OWLGateway gateway = new OWLGateway();

		assertNotSame(gateway.forProject(7), gateway.forProject(9));
	}

	@Test
	@DisplayName("lista los proyectos con ontologia en memoria")
	void listsLoadedProjects() {
		OWLGateway gateway = new OWLGateway();
		gateway.forProject(7);
		gateway.forProject(9);

		List<Integer> loadedProjects = gateway.loadedProjects();

		assertEquals(2, loadedProjects.size());
		assertTrue(loadedProjects.contains(7));
		assertTrue(loadedProjects.contains(9));
	}

	@Test
	@DisplayName("liberar uno no afecta a los demas")
	void unloadingOneDoesNotAffectOthers() {
		OWLGateway gateway = new OWLGateway();
		ProjectOntology seventh = gateway.forProject(7);
		gateway.forProject(9);

		assertTrue(gateway.unload(9));
		assertFalse(gateway.unload(9), "liberar dos veces deberia dar false");

		assertEquals(List.of(7), gateway.loadedProjects());
		assertSame(seventh, gateway.forProject(7));
	}

	@Test
	@DisplayName("tras liberarlo, el proyecto vuelve con una instancia nueva y vacia")
	void afterUnloadingComesBackEmpty() {
		OWLGateway gateway = new OWLGateway();
		ProjectOntology before = gateway.forProject(7);

		gateway.unload(7);

		ProjectOntology after = gateway.forProject(7);
		assertNotSame(before, after);
		assertEquals("", after.getLoadedPath());
	}

	@Test
	@DisplayName("el barrido libera solo lo que supera el limite de inactividad")
	void sweepRespectsTheLimit() throws InterruptedException {
		OWLGateway gateway = new OWLGateway();
		gateway.forProject(7);
		gateway.forProject(9);

		// Un limite altisimo no alcanza a nadie.
		assertEquals(0, gateway.unloadIdle(Long.MAX_VALUE));
		assertEquals(2, gateway.loadedProjects().size());

		// La espera tiene que superar la granularidad del reloj del sistema, que
		// en Windows ronda los 15 ms: con un limite de 0 sobre proyectos recien
		// creados la condicion es `0 > 0`, que es falsa.
		Thread.sleep(30);

		assertEquals(2, gateway.unloadIdle(10));
		assertTrue(gateway.loadedProjects().isEmpty());
	}

	@Test
	@DisplayName("usar un proyecto lo salva del barrido")
	void usingItSavesItFromTheSweep() throws InterruptedException {
		OWLGateway gateway = new OWLGateway();
		gateway.forProject(7);
		gateway.forProject(9);

		Thread.sleep(20);
		// forProject cuenta como uso y reinicia el contador de inactividad.
		gateway.forProject(7);

		assertEquals(1, gateway.unloadIdle(10), "solo el 9 deberia estar ocioso");
		assertEquals(List.of(7), gateway.loadedProjects());
	}

	@Test
	@DisplayName("el barrido escribe lo pendiente antes de soltar la ontologia")
	void sweepFlushesBeforeUnloading(@TempDir Path dir) throws Exception {
		Path file = dir.resolve("alfa.owl");
		Files.writeString(file, """
				<?xml version="1.0"?>
				<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
				     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
				     xml:base="http://example.org/alfa">
				    <owl:Ontology rdf:about="http://example.org/alfa"/>
				</rdf:RDF>
				""");
		long before = Files.getLastModifiedTime(file).toMillis();

		OWLGateway gateway = new OWLGateway();
		ProjectOntology ontology = gateway.forProject(7);
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		// Una edicion que todavia no se guardo.
		ontology.bumpRevision();

		Thread.sleep(30);
		assertEquals(1, gateway.unloadIdle(10));

		assertTrue(gateway.loadedProjects().isEmpty(), "tiene que soltarla igual");
		assertTrue(
				Files.getLastModifiedTime(file).toMillis() >= before,
				"el archivo tiene que haberse reescrito antes de soltarla");
		assertFalse(ontology.hasUnsavedChanges(), "no puede quedar nada pendiente");
	}

	@Test
	@DisplayName("ping responde sin necesidad de un proyecto")
	void pingAnswers() {
		assertTrue(new OWLGateway().ping());
	}

	// --- revision para el pulso del proyecto ---

	/** Una ontologia minima en `dir`, para tener algo que cargar. */
	private static Path minimalOntology(Path dir) throws Exception {
		Path file = dir.resolve("alfa.owl");
		Files.writeString(file, """
				<?xml version="1.0"?>
				<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
				     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
				     xml:base="http://example.org/alfa">
				    <owl:Ontology rdf:about="http://example.org/alfa"/>
				</rdf:RDF>
				""");
		return file;
	}

	@Test
	@DisplayName("consultar la revision de un proyecto sin cargar no lo crea")
	void peekWithoutLoadingDoesNotCreate() {
		OWLGateway gateway = new OWLGateway();

		assertEquals("", gateway.peekRevision(7));
		assertTrue(gateway.loadedProjects().isEmpty());
	}

	@Test
	@DisplayName("consultar la revision no cuenta como uso para el barrido")
	void peekDoesNotSaveFromTheSweep() throws InterruptedException {
		OWLGateway gateway = new OWLGateway();
		gateway.forProject(7);

		Thread.sleep(30);
		// Una pestania abierta consulta sin parar: si eso contara como uso, la
		// ontologia no se liberaria nunca.
		gateway.peekRevision(7);

		assertEquals(1, gateway.unloadIdle(10));
	}

	@Test
	@DisplayName("el token cambia con cada edicion y con cada recarga")
	void tokenChangesWithEditsAndReloads(@TempDir Path dir) throws Exception {
		Path file = minimalOntology(dir);
		OWLGateway gateway = new OWLGateway();
		assertTrue(gateway.forProject(7).loadOntology(file.toString()).startsWith("OK:"));
		String loaded = gateway.peekRevision(7);

		gateway.forProject(7).bumpRevision();
		String edited = gateway.peekRevision(7);

		gateway.unload(7);
		assertTrue(gateway.forProject(7).loadOntology(file.toString()).startsWith("OK:"));
		String reloaded = gateway.peekRevision(7);

		assertFalse(loaded.isEmpty());
		assertNotEquals(loaded, edited);
		// Misma revision que la primera carga, pero es otra instancia: tiene que
		// leerse como un cambio.
		assertEquals(loaded.substring(loaded.indexOf(':')), reloaded.substring(reloaded.indexOf(':')));
		assertNotEquals(loaded, reloaded);
	}

	@Test
	@DisplayName("soltar a pedido cambia el token, y volver a cargarla no lo cambia otra vez")
	void unloadOnRequestNotifiesOnce(@TempDir Path dir) throws Exception {
		Path file = minimalOntology(dir);
		OWLGateway gateway = new OWLGateway();
		assertTrue(gateway.forProject(7).loadOntology(file.toString()).startsWith("OK:"));
		gateway.forProject(7).bumpRevision();
		String edited = gateway.peekRevision(7);

		// Descartar lo no guardado: lo que se vea despues es el archivo.
		gateway.unload(7);
		String unloaded = gateway.peekRevision(7);

		assertFalse(unloaded.isEmpty(), "quien mira tiene que enterarse aunque no haya nada cargado");
		assertNotEquals(edited, unloaded);

		// Quien mira recarga, y la carga da el mismo token: no recarga otra vez.
		assertTrue(gateway.forProject(7).loadOntology(file.toString()).startsWith("OK:"));
		assertEquals(unloaded, gateway.peekRevision(7));
	}

	@Test
	@DisplayName("soltar sin nada cargado tambien avisa")
	void unloadWithoutLoadingAlsoNotifies() {
		OWLGateway gateway = new OWLGateway();

		// El archivo se reseteo igual: lo que se cargue va a ser otra cosa.
		gateway.unload(7);

		assertFalse(gateway.peekRevision(7).isEmpty());
		assertTrue(gateway.loadedProjects().isEmpty(), "avisar no crea la ontologia");
	}

	@Test
	@DisplayName("liberar por inactividad deja el token vacio: no cambio nada")
	void idleUnloadDoesNotNotify(@TempDir Path dir) throws Exception {
		OWLGateway gateway = new OWLGateway();
		assertTrue(gateway.forProject(7).loadOntology(minimalOntology(dir).toString()).startsWith("OK:"));

		Thread.sleep(30);
		assertEquals(1, gateway.unloadIdle(10));

		// Antes de soltarla se vuelca lo pendiente al archivo: lo que se cargue
		// despues es lo mismo, y una pestania abierta no la tiene que recargar.
		assertEquals("", gateway.peekRevision(7));
	}

	@Test
	@DisplayName("recalcular el razonador mueve su contador, no la revision")
	void reasonerMovesItsCounter(@TempDir Path dir) throws Exception {
		OWLGateway gateway = new OWLGateway();
		assertEquals(0, gateway.peekReasonerStamp(7), "sin proyecto cargado es 0");
		ProjectOntology project = gateway.forProject(7);
		assertTrue(project.loadOntology(minimalOntology(dir).toString()).startsWith("OK:"));
		String token = gateway.peekRevision(7);

		assertFalse(project.activateReasonerJson("elk", "ana").startsWith("ERROR:"));
		long activated = gateway.peekReasonerStamp(7);
		// Otra persona sincroniza la misma corrida: lo que ve "ana" cambia.
		assertFalse(project.syncReasonerJson("ana").startsWith("ERROR:"));

		assertTrue(activated > 0);
		assertTrue(gateway.peekReasonerStamp(7) > activated);
		assertEquals(token, gateway.peekRevision(7), "razonar no cambia la ontologia");
		project.disposeReasoners();
	}

	@Test
	@DisplayName("la revision se lee aunque otro hilo tenga tomado el proyecto")
	void revisionWithoutWaitingForTheLock(@TempDir Path dir) throws Exception {
		OWLGateway gateway = new OWLGateway();
		ProjectOntology project = gateway.forProject(7);
		assertTrue(project.loadOntology(minimalOntology(dir).toString()).startsWith("OK:"));

		// Hace de un guardado o una sincronizacion del razonador: retiene el
		// candado de la instancia hasta que se lo suelte.
		CountDownLatch acquired = new CountDownLatch(1);
		CountDownLatch release = new CountDownLatch(1);
		Thread longTask = new Thread(() -> {
			synchronized (project) {
				acquired.countDown();
				try {
					release.await();
				} catch (InterruptedException ignored) {
					Thread.currentThread().interrupt();
				}
			}
		});
		longTask.start();
		try {
			assertTrue(acquired.await(2, TimeUnit.SECONDS));

			String token = assertTimeoutPreemptively(Duration.ofSeconds(2), () -> gateway.peekRevision(7));
			long revision = assertTimeoutPreemptively(Duration.ofSeconds(2), project::getRevision);

			assertTrue(token.endsWith(":" + revision), token);
		} finally {
			release.countDown();
			longTask.join();
		}
	}

	// --- conversion de formatos ---

	/** Como devuelve la API: la TBox en el grafo por defecto y el ABox en grafos con nombre. */
	private static final String TRIG = """
			@prefix owl: <http://www.w3.org/2002/07/owl#> .
			@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
			@prefix prov: <http://www.w3.org/ns/prov#> .
			@prefix vocab: <https://ontology.local/vocab#> .
			@prefix ex: <http://example.org/pizza#> .

			<http://example.org/pizza> a owl:Ontology .
			ex:Pizza a owl:Class .
			ex:Calzone a owl:Class ; rdfs:subClassOf ex:Pizza .
			[ a owl:Axiom ;
			  owl:annotatedSource ex:Calzone ;
			  owl:annotatedProperty rdfs:subClassOf ;
			  owl:annotatedTarget ex:Pizza ;
			  rdfs:comment "propuesto por la API" ] .

			<urn:doc:d1> {
			  <https://ontology.local/id/mention/m1> a prov:Entity ;
			      vocab:surfaceForm "calzone" ;
			      vocab:page 1 .
			  ex:sbarroCalzone a owl:NamedIndividual, ex:Calzone ;
			      vocab:derivedFromMention <https://ontology.local/id/mention/m1>
			}
			""";

	@Test
	@DisplayName("convierte el TriG de la API a RDF/XML, con los grafos juntados")
	void convertsTrig(@TempDir Path dir) throws Exception {
		Path trig = dir.resolve("result.trig");
		Path rdf = dir.resolve("result.rdf");
		Files.writeString(trig, TRIG);

		String result = new OWLGateway().convertOntology(trig.toString(), rdf.toString(), "rdfxml");

		assertTrue(result.startsWith("OK:"), result);
		String written = Files.readString(rdf);
		assertTrue(written.contains("sbarroCalzone"), "falta el individuo del grafo con nombre");
		// La OWL API declara lo que el TriG solo usa. Es lo que hace que las
		// sugerencias y el guardado coincidan en la auditoria.
		assertTrue(written.contains("<owl:AnnotationProperty rdf:about=\"https://ontology.local/vocab#surfaceForm\"/>"),
				written);
		assertTrue(written.contains("<owl:Class rdf:about=\"http://www.w3.org/ns/prov#Entity\"/>"), written);
		assertFalse(Files.list(dir).anyMatch(p -> p.getFileName().toString().startsWith("aplanado-")),
				"tiene que borrar el temporal aplanado");
	}

	@Test
	@DisplayName("convertir dos veces da el mismo resultado que guardar lo convertido")
	void stableConversion(@TempDir Path dir) throws Exception {
		Path trig = dir.resolve("result.trig");
		Path rdf = dir.resolve("result.rdf");
		Path saved = dir.resolve("guardado.owl");
		Files.writeString(trig, TRIG);
		OWLGateway gateway = new OWLGateway();
		assertTrue(gateway.convertOntology(trig.toString(), rdf.toString(), "rdfxml").startsWith("OK:"));

		ProjectOntology project = gateway.forProject(7);
		assertTrue(project.loadOntology(rdf.toString()).startsWith("OK:"));
		project.saveOntology(saved.toString());

		// Las sugerencias se miden contra result.rdf y el guardado contra lo que
		// escribe el editor: si difieren, la auditoria inventa cambios a mano.
		String diff = project.diffFilesJson(rdf.toString(), saved.toString(), 0, dir.toString());
		assertTrue(diff.contains("\"added_total\":0") && diff.contains("\"removed_total\":0"), diff);
	}

	@Test
	@DisplayName("un .ttl se convierte a RDF/XML")
	void convertsTurtle(@TempDir Path dir) throws Exception {
		Path ttl = dir.resolve("pizza.ttl");
		Path rdf = dir.resolve("pizza.owl");
		Files.writeString(ttl, """
				@prefix owl: <http://www.w3.org/2002/07/owl#> .
				<http://example.org/t> a owl:Ontology .
				<http://example.org/t#A> a owl:Class .
				""");

		String result = new OWLGateway().convertOntology(ttl.toString(), rdf.toString(), "rdfxml");

		assertTrue(result.startsWith("OK:"), result);
		assertTrue(Files.readString(rdf).contains("<rdf:RDF"));
	}

	@Test
	@DisplayName("un TriG sin ':' no gana el ':' que inventa el parser Turtle")
	void noTurtleParserDefaultPrefix(@TempDir Path dir) throws Exception {
		Path trig = dir.resolve("result.trig");
		Path rdf = dir.resolve("result.rdf");
		Files.writeString(trig, """
				@prefix owl: <http://www.w3.org/2002/07/owl#> .
				@prefix ns2: <http://example.org/t#> .
				<http://example.org/t> a owl:Ontology .
				ns2:A a owl:Class .
				<urn:doc:1> { ns2:a a ns2:A . }
				""");

		String result = new OWLGateway().convertOntology(trig.toString(), rdf.toString(), "rdfxml");

		assertTrue(result.startsWith("OK:"), result);
		String written = Files.readString(rdf);
		assertFalse(written.contains(OWLGateway.TURTLE_PARSER_DEFAULT_PREFIX), written);
		assertTrue(written.contains("xmlns:ns2=\"http://example.org/t#\""), written);
	}

	@Test
	@DisplayName("un ':' declarado en el Turtle se conserva")
	void keepsDeclaredDefaultPrefix(@TempDir Path dir) throws Exception {
		Path ttl = dir.resolve("t.ttl");
		Path rdf = dir.resolve("t.owl");
		Files.writeString(ttl, """
				@prefix : <http://example.org/propio#> .
				@prefix owl: <http://www.w3.org/2002/07/owl#> .
				<http://example.org/t> a owl:Ontology .
				:A a owl:Class .
				""");

		String result = new OWLGateway().convertOntology(ttl.toString(), rdf.toString(), "rdfxml");

		assertTrue(result.startsWith("OK:"), result);
		assertTrue(Files.readString(rdf).contains("xmlns=\"http://example.org/propio#\""));
	}

	@Test
	@DisplayName("un TriG roto es un error con motivo, no un archivo a medias")
	void brokenTrig(@TempDir Path dir) throws Exception {
		Path trig = dir.resolve("result.trig");
		Files.writeString(trig, "<urn:g> { <urn:a> <urn:p> <urn:b> .\n");

		String result = new OWLGateway().convertOntology(
				trig.toString(), dir.resolve("result.rdf").toString(), "rdfxml");

		assertTrue(result.startsWith("ERROR:"), result);
		assertTrue(result.contains("sin cerrar"), result);
	}
}
