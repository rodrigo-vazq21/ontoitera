package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLDataProperty;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.reasoner.OWLReasoner;

/** Integracion real de ProjectOntology con HermiT y ELK. */
class ReasonerTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();
	private static final String BASE = "http://example.org/reasoner#";
	private static final String ANA = "1";
	private static final String BETO = "2";
	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/reasoner">
			    <owl:Ontology rdf:about="http://example.org/reasoner"/>
			</rdf:RDF>
			""";

	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("reasoner.owl");
		Files.writeString(file, SEED);
		ProjectOntology project = new ProjectOntology();
		assertTrue(project.loadOntology(file.toString()).startsWith("OK:"));
		return project;
	}

	private static OWLClass cls(OWLDataFactory df, String name) {
		return df.getOWLClass(IRI.create(BASE + name));
	}

	private static JsonNode status(ProjectOntology project, String user) throws IOException {
		return MAPPER.readTree(project.reasonerStatusJson(user));
	}

	/** Las entradas inferidas que ve el usuario. */
	private static List<Map<String, Object>> inferred(ProjectOntology project, String user) {
		OWLReasoner reasoner = project.usableReasoner(user);
		return project.getInferredAxiomEntries(reasoner, null, null);
	}

	@SuppressWarnings("unchecked")
	private static boolean hasSubclass(List<Map<String, Object>> entries, String child, String parent) {
		return entries.stream().anyMatch(entry -> {
			if (!"SubClassOf".equals(entry.get("typeId"))) return false;
			Map<String, String> fields = (Map<String, String>) entry.get("fields");
			return (BASE + child).equals(fields.get("child"))
					&& (BASE + parent).equals(fields.get("parent"));
		});
	}

	@Test
	@DisplayName("la lista de razonadores trae la version de cada libreria, sin la fecha")
	void listsReasonerVersions() throws Exception {
		JsonNode reasoners = MAPPER.readTree(new ProjectOntology().availableReasonersJson()).get("reasoners");
		assertEquals(2, reasoners.size());
		for (JsonNode reasoner : reasoners) {
			String version = reasoner.get("version").asText();
			// HermiT dice 1.4.1.513 si se le pregunta al razonador: la del jar es otra.
			assertTrue(version.matches("\\d+(\\.\\d+)+"), reasoner.toString());
		}
		assertTrue(reasoners.get(0).get("version").asText().startsWith("1.4.5"), reasoners.toString());
	}

	@Test
	@DisplayName("infiere y materializa solo lo directo, como Protege")
	void infersAndMaterializesOnlyDirectAxioms(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();
		// A debajo de B debajo de C: que A este debajo de C ya lo dice el arbol.
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "A"), cls(df, "B")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "B"), cls(df, "C")));
		// Una clase definida que reclasifica: eso si es nuevo.
		OWLObjectProperty hasTopping = df.getOWLObjectProperty(IRI.create(BASE + "hasTopping"));
		manager.addAxiom(ontology, df.getOWLEquivalentClassesAxiom(cls(df, "Cheesy"),
				df.getOWLObjectIntersectionOf(cls(df, "Pizza"),
						df.getOWLObjectSomeValuesFrom(hasTopping, cls(df, "Cheese")))));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Margherita"), cls(df, "Pizza")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Margherita"),
				df.getOWLObjectSomeValuesFrom(hasTopping, cls(df, "Mozzarella"))));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Mozzarella"), cls(df, "Cheese")));

		JsonNode status = MAPPER.readTree(project.activateReasonerJson("hermit", ANA));
		assertTrue(status.get("reasoner_active").asBoolean());
		assertTrue(status.get("consistent").asBoolean());
		List<Map<String, Object>> entries = inferred(project, ANA);
		assertFalse(hasSubclass(entries, "A", "C"), entries.toString());
		assertTrue(hasSubclass(entries, "Margherita", "Cheesy"), entries.toString());

		JsonNode materialized = MAPPER.readTree(project.materializeInferredAxiomsJson(ANA));
		assertTrue(materialized.get("added_count").asInt() > 0, materialized.toString());
		assertTrue(ontology.containsAxiom(df.getOWLSubClassOfAxiom(cls(df, "Margherita"), cls(df, "Cheesy"))));
		assertFalse(ontology.containsAxiom(df.getOWLSubClassOfAxiom(cls(df, "A"), cls(df, "C"))));
	}

	@Test
	@DisplayName("la lista de inferencias no se corta silenciosamente en cien")
	void inferredAxiomsAreNotSilentlyCapped(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();
		// El dominio deduce el tipo de cada individuo que usa la propiedad.
		OWLObjectProperty likes = df.getOWLObjectProperty(IRI.create(BASE + "likes"));
		manager.addAxiom(ontology, df.getOWLObjectPropertyDomainAxiom(likes, cls(df, "Person")));
		for (int i = 0; i < 105; i++) {
			manager.addAxiom(ontology, df.getOWLObjectPropertyAssertionAxiom(likes,
					df.getOWLNamedIndividual(IRI.create(BASE + "person" + i)),
					df.getOWLNamedIndividual(IRI.create(BASE + "thing" + i))));
		}

		project.activateReasonerJson("hermit", ANA);
		long types = inferred(project, ANA).stream()
				.filter(entry -> "ClassAssertion".equals(entry.get("typeId")))
				.count();
		assertTrue(types >= 105, "se recibieron " + types);
	}

	@Test
	@DisplayName("sin owl:Thing de padre, y cada insatisfacible una vez, bajo owl:Nothing")
	void noThingNorUnsatisfiableNoise(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();
		String thing = "http://www.w3.org/2002/07/owl#Thing";
		String nothing = "http://www.w3.org/2002/07/owl#Nothing";
		manager.addAxiom(ontology, df.getOWLDisjointClassesAxiom(cls(df, "A"), cls(df, "B")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Leaf"), cls(df, "A")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Other"), cls(df, "B")));
		// Debajo de dos disjuntas: insatisfacible.
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Broken"), cls(df, "A")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Broken"), cls(df, "B")));
		// owl:Thing en la firma: sin cuidado, cada clase "hereda" de el.
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Loose"), df.getOWLThing()));

		project.activateReasonerJson("hermit", ANA);
		List<Map<String, Object>> entries = inferred(project, ANA);
		assertFalse(entries.stream().anyMatch(entry -> String.valueOf(entry.get("fields")).contains(thing)),
				entries.toString());
		List<Map<String, Object>> aboutBroken = entries.stream()
				.filter(entry -> String.valueOf(entry.get("manchester")).contains(BASE + "Broken"))
				.toList();
		assertEquals(1, aboutBroken.size(), aboutBroken.toString());
		assertEquals("EquivalentClasses", aboutBroken.get(0).get("typeId"));

		JsonNode relations = MAPPER.readTree(project.getInferredHierarchyJson(ANA)).get("subclass_relations");
		List<String> parentsOfBroken = new java.util.ArrayList<>();
		relations.forEach(row -> {
			if (row.get("sub").asText().equals(BASE + "Broken")) parentsOfBroken.add(row.get("super").asText());
		});
		assertEquals(List.of(nothing), parentsOfBroken);

		JsonNode leaf = MAPPER.readTree(project.getClassDetailsJson(BASE + "Leaf", ANA)).get("inferred");
		assertEquals(0, leaf.get("subclasses").size(), leaf.toString());
		JsonNode broken = MAPPER.readTree(project.getClassDetailsJson(BASE + "Broken", ANA)).get("inferred");
		assertEquals(0, broken.get("superclasses").size(), broken.toString());
	}

	@Test
	@DisplayName("el razonador no calcula ni expone disjunciones inferidas")
	void inferredDisjointClassesAreDisabled(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();
		OWLClass a = cls(df, "A");
		OWLClass b = cls(df, "B");
		OWLClass left = cls(df, "Left");
		OWLClass right = cls(df, "Right");
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(a, left));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(b, right));
		manager.addAxiom(ontology, df.getOWLDisjointClassesAxiom(left, right));

		project.activateReasonerJson("hermit", ANA);
		assertFalse(inferred(project, ANA).stream()
				.anyMatch(entry -> "DisjointClasses".equals(entry.get("typeId"))));
		JsonNode detail = MAPPER.readTree(project.getClassDetailsJson(BASE + "A", ANA));
		assertFalse(detail.get("inferred").has("disjoint_classes"), detail.toString());

		project.materializeInferredAxiomsJson(ANA);
		assertFalse(ontology.containsAxiom(df.getOWLDisjointClassesAxiom(a, b)));
	}

	@Test
	@DisplayName("infiere equivalencias, inversas y caracteristicas de propiedades")
	void infersThePreviouslyMissingPropertyAxioms(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();

		OWLDataProperty dataA = df.getOWLDataProperty(IRI.create(BASE + "dataA"));
		OWLDataProperty dataB = df.getOWLDataProperty(IRI.create(BASE + "dataB"));
		manager.addAxiom(ontology, df.getOWLSubDataPropertyOfAxiom(dataA, dataB));
		manager.addAxiom(ontology, df.getOWLSubDataPropertyOfAxiom(dataB, dataA));

		OWLObjectProperty objectA = df.getOWLObjectProperty(IRI.create(BASE + "objectA"));
		OWLObjectProperty objectB = df.getOWLObjectProperty(IRI.create(BASE + "objectB"));
		OWLObjectProperty inverse = df.getOWLObjectProperty(IRI.create(BASE + "inverse"));
		manager.addAxiom(ontology, df.getOWLEquivalentObjectPropertiesAxiom(objectA, objectB));
		manager.addAxiom(ontology, df.getOWLInverseObjectPropertiesAxiom(objectA, inverse));
		manager.addAxiom(ontology, df.getOWLFunctionalObjectPropertyAxiom(objectA));

		project.activateReasonerJson("hermit", ANA);
		List<Map<String, Object>> entries = inferred(project, ANA);

		assertTrue(entries.stream().anyMatch(entry ->
				"EquivalentDataProperties".equals(entry.get("typeId"))), entries.toString());
		assertTrue(entries.stream().anyMatch(entry ->
				"InverseObjectProperties".equals(entry.get("typeId"))), entries.toString());
		assertTrue(entries.stream().anyMatch(entry ->
				"FunctionalObjectProperty".equals(entry.get("typeId"))), entries.toString());

		// Lo que se agrega es exactamente lo que se listo: nada se pierde en el camino.
		int listed = entries.size();
		JsonNode materialized = MAPPER.readTree(project.materializeInferredAxiomsJson(ANA));
		assertEquals(listed, materialized.get("added_count").asInt(), materialized.toString());
		assertTrue(ontology.containsAxiom(
				df.getOWLEquivalentDataPropertiesAxiom(dataA, dataB)));
		assertTrue(ontology.containsAxiom(
				df.getOWLInverseObjectPropertiesAxiom(objectB, inverse)));
		assertTrue(ontology.containsAxiom(
				df.getOWLFunctionalObjectPropertyAxiom(objectB)));
	}

	@Test
	@DisplayName("ELK tolera consultas que no implementa")
	void elkReturnsPartialResultsWithoutAborting(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		JsonNode status = MAPPER.readTree(project.activateReasonerJson("elk", ANA));

		assertTrue(status.get("reasoner_active").asBoolean(), status.toString());
		assertEquals("elk", status.get("reasoner_id").asText());
		inferred(project, ANA);
		project.deactivateReasonerJson(ANA);
		assertFalse(status(project, ANA).get("reasoner_active").asBoolean());
	}

	@Test
	@DisplayName("cada usuario prende y apaga el suyo sin tocar el de los demas")
	void eachUserHasTheirOwnReasoner(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);

		project.activateReasonerJson("hermit", ANA);
		project.activateReasonerJson("elk", BETO);
		assertEquals("hermit", status(project, ANA).get("reasoner_id").asText());
		assertEquals("elk", status(project, BETO).get("reasoner_id").asText());

		// Beto se pasa a HermiT: comparte la corrida de Ana, la de ELK se libera.
		project.activateReasonerJson("hermit", BETO);
		assertEquals(2, status(project, ANA).get("users").asInt());

		// Beto lo apaga: a Ana le sigue andando.
		project.deactivateReasonerJson(BETO);
		assertFalse(status(project, BETO).get("reasoner_active").asBoolean());
		JsonNode ana = status(project, ANA);
		assertTrue(ana.get("reasoner_active").asBoolean());
		assertEquals(1, ana.get("users").asInt());
		assertTrue(project.usableReasoner(ANA) != null);
		assertTrue(project.usableReasoner(BETO) == null);
	}

	@Test
	@DisplayName("sumarse a una corrida vieja no la recalcula: se ve lo mismo que los demas")
	void joiningAStaleRunDoesNotRecalculateIt(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		project.activateReasonerJson("hermit", ANA);
		long calculated = status(project, ANA).get("reasoner_revision").asLong();
		long stamp = project.reasonerStamp();
		project.bumpRevision();

		JsonNode beto = MAPPER.readTree(project.joinReasonerJson("hermit", BETO));

		assertTrue(beto.get("reasoner_active").asBoolean());
		assertTrue(beto.get("stale").asBoolean());
		assertEquals(calculated, beto.get("reasoner_revision").asLong());
		assertEquals(2, beto.get("users").asInt());
		// Nadie recalculo: a Ana no le cambio nada.
		assertEquals(stamp, project.reasonerStamp());
		assertTrue(status(project, ANA).get("stale").asBoolean());
	}

	@Test
	@DisplayName("sin nadie con ese tipo prendido no hay a que sumarse, y no se calcula")
	void joiningATypeNobodyRunsChangesNothing(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		project.activateReasonerJson("hermit", BETO);
		long stamp = project.reasonerStamp();

		JsonNode refused = MAPPER.readTree(project.joinReasonerJson("elk", BETO));

		assertFalse(refused.get("joined").asBoolean());
		assertEquals("ELK", refused.get("reasoner_name").asText());
		assertEquals(stamp, project.reasonerStamp());
		// Sigue con el que tenia.
		assertEquals("hermit", status(project, BETO).get("reasoner_id").asText());
		assertFalse(status(project, ANA).get("reasoner_active").asBoolean());
	}

	@Test
	@DisplayName("una edicion deja el razonador viejo, con sus resultados, hasta sincronizarlo")
	void anEditLeavesTheReasonerStaleUntilSynced(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		OWLOntology ontology = project.ontology();
		OWLOntologyManager manager = ontology.getOWLOntologyManager();
		OWLDataFactory df = manager.getOWLDataFactory();
		// Margherita cae en Cheesy por la definicion de Cheesy y porque la
		// mozzarella es un queso.
		OWLObjectProperty hasTopping = df.getOWLObjectProperty(IRI.create(BASE + "hasTopping"));
		OWLClass mozzarella = cls(df, "Mozzarella");
		// Declarada: si no, al quitar el unico axioma que la nombra deja de
		// existir, y lo viejo que la nombra ya no se muestra.
		manager.addAxiom(ontology, df.getOWLDeclarationAxiom(mozzarella));
		manager.addAxiom(ontology, df.getOWLEquivalentClassesAxiom(cls(df, "Cheesy"),
				df.getOWLObjectIntersectionOf(cls(df, "Pizza"),
						df.getOWLObjectSomeValuesFrom(hasTopping, cls(df, "Cheese")))));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Margherita"), cls(df, "Pizza")));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(cls(df, "Margherita"),
				df.getOWLObjectSomeValuesFrom(hasTopping, mozzarella)));
		manager.addAxiom(ontology, df.getOWLSubClassOfAxiom(mozzarella, cls(df, "Cheese")));

		project.activateReasonerJson("hermit", ANA);
		assertFalse(status(project, ANA).get("stale").asBoolean());
		assertTrue(hasSubclass(inferred(project, ANA), "Margherita", "Cheesy"));

		// La mozzarella deja de ser un queso, como lo haria un endpoint de Django.
		manager.removeAxiom(ontology, df.getOWLSubClassOfAxiom(mozzarella, cls(df, "Cheese")));
		project.bumpRevision();

		JsonNode stale = status(project, ANA);
		assertTrue(stale.get("reasoner_active").asBoolean());
		assertTrue(stale.get("stale").asBoolean());
		// Lo de antes se sigue viendo, en la foto vieja.
		assertTrue(hasSubclass(inferred(project, ANA), "Margherita", "Cheesy"));
		// Pero no se materializa algo que quizas ya no se deduce.
		JsonNode refused = MAPPER.readTree(project.materializeInferredAxiomsJson(ANA));
		assertFalse(refused.get("reasoner_usable").asBoolean());

		JsonNode synced = MAPPER.readTree(project.syncReasonerJson(ANA));
		assertFalse(synced.get("stale").asBoolean());
		assertFalse(hasSubclass(inferred(project, ANA), "Margherita", "Cheesy"));
	}

	@Test
	@DisplayName("la explicacion encuentra la causa aunque este en una importada, y solo esa")
	void explanationLooksIntoImports(@TempDir Path dir) throws Exception {
		Path base = dir.resolve("base.owl");
		Files.writeString(base, """
				Ontology: <http://example.org/base>
				Class: <http://example.org/base#B>
				Class: <http://example.org/base#A>
				    DisjointWith: <http://example.org/base#B>
				""");
		Path main = dir.resolve("main.owl");
		Files.writeString(main, """
				Ontology: <http://example.org/main>
				Import: <%s>
				Class: <http://example.org/base#A>
				Class: <http://example.org/base#B>
				Class: <http://example.org/main#Unrelated>
				    SubClassOf: <http://example.org/base#A>
				Individual: <http://example.org/main#x>
				    Types: <http://example.org/base#A>, <http://example.org/base#B>
				""".formatted(base.toUri()));
		// El import es la ruta del archivo; se resuelve porque ese archivo es del
		// proyecto, no por la ruta.
		ProjectOntology project = new ProjectOntology();
		project.webImports = () -> null;
		assertTrue(project.loadOntology(main.toString(), dir.toString()).startsWith("OK:"));

		JsonNode status = MAPPER.readTree(project.activateReasonerJson("hermit", ANA));
		assertFalse(status.get("consistent").asBoolean(), status.toString());

		JsonNode explanation = MAPPER.readTree(project.explainInconsistencyJson(ANA));
		assertTrue(explanation.get("applicable").asBoolean());
		JsonNode axioms = explanation.get("justification");
		assertEquals(3, axioms.size(), axioms.toString());
		boolean disjointFromImport = false;
		for (JsonNode axiom : axioms) {
			assertFalse(axiom.get("axiom").asText().contains("Unrelated"), axioms.toString());
			if (axiom.get("axiom").asText().contains("DisjointWith")) {
				disjointFromImport = axiom.get("imported").asBoolean();
			}
		}
		assertTrue(disjointFromImport, axioms.toString());
	}

	/** Inconsistente por tres axiomas, entre muchos que no tienen nada que ver. */
	private static ProjectOntology inconsistentAmongMany(Path dir, int irrelevant) throws Exception {
		OWLOntologyManager m = org.semanticweb.owlapi.apibinding.OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/muchos"));
		for (int i = 1; i < irrelevant; i++) {
			m.addAxiom(o, f.getOWLSubClassOfAxiom(cls(f, "C" + i), cls(f, "C" + (i - 1))));
		}
		m.addAxiom(o, f.getOWLDisjointClassesAxiom(cls(f, "A"), cls(f, "B")));
		org.semanticweb.owlapi.model.OWLNamedIndividual x =
				f.getOWLNamedIndividual(IRI.create(BASE + "x"));
		m.addAxiom(o, f.getOWLClassAssertionAxiom(cls(f, "A"), x));
		m.addAxiom(o, f.getOWLClassAssertionAxiom(cls(f, "B"), x));
		Path file = dir.resolve("muchos.owl");
		try (java.io.OutputStream out = Files.newOutputStream(file)) {
			m.saveOntology(o, new org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat(), out);
		}
		ProjectOntology project = new ProjectOntology();
		assertTrue(project.loadOntology(file.toString()).startsWith("OK:"));
		assertFalse(MAPPER.readTree(project.activateReasonerJson("hermit", ANA)).get("consistent").asBoolean());
		return project;
	}

	@Test
	@DisplayName("buscar la explicacion no deja al proyecto esperando, y no corre dos veces a la vez")
	void theExplanationDoesNotHoldTheProject(@TempDir Path dir) throws Exception {
		ProjectOntology project = inconsistentAmongMany(dir, 6000);

		java.util.concurrent.atomic.AtomicReference<String> result = new java.util.concurrent.atomic.AtomicReference<>();
		Thread search = new Thread(() -> result.set(project.explainInconsistencyJson(ANA)));
		long started = System.nanoTime();
		search.start();
		Thread.sleep(150);

		// Otra lectura del mismo proyecto, y otro pedido de explicacion,
		// mientras se busca.
		long before = System.nanoTime();
		project.getRevision();
		long waitedMillis = (System.nanoTime() - before) / 1_000_000;
		JsonNode second = MAPPER.readTree(project.explainInconsistencyJson(ANA));
		boolean stillSearching = search.isAlive();
		search.join();
		long searchMillis = (System.nanoTime() - started) / 1_000_000;

		// En una maquina muy rapida la busqueda puede terminar antes de medir:
		// ahi el test no dice nada, y se saltea en vez de fallar.
		org.junit.jupiter.api.Assumptions.assumeTrue(stillSearching,
				"la busqueda termino en " + searchMillis + " ms, antes de poder medir");
		// Con el candado tomado, la lectura esperaba toda la busqueda.
		assertTrue(waitedMillis < Math.max(100, searchMillis / 3),
				"la lectura espero " + waitedMillis + " ms de " + searchMillis);
		assertTrue(second.get("busy").asBoolean(), second.toString());
		JsonNode explanation = MAPPER.readTree(result.get());
		assertEquals(3, explanation.get("justification").size(), explanation.toString());
		assertTrue(explanation.get("complete").asBoolean());
	}

	@Test
	@DisplayName("la explicacion tiene un plazo total y, vencido, lo dice")
	void theExplanationHasADeadline(@TempDir Path dir) throws Exception {
		ProjectOntology project = inconsistentAmongMany(dir, 10);
		System.setProperty("ontoitera.reasoner.explanationMillis", "0");
		try {
			JsonNode explanation = MAPPER.readTree(project.explainInconsistencyJson(ANA));

			assertTrue(explanation.get("applicable").asBoolean());
			assertFalse(explanation.get("complete").asBoolean());
			assertTrue(explanation.get("failed").asBoolean());
		} finally {
			System.clearProperty("ontoitera.reasoner.explanationMillis");
		}
	}

	@Test
	@DisplayName("cargar otra ontologia deja el razonador prendido pero sin resultados")
	void reloadingKeepsTheUserButDropsTheResults(@TempDir Path dir) throws Exception {
		ProjectOntology project = loaded(dir);
		project.activateReasonerJson("hermit", ANA);

		assertTrue(project.loadOntology(dir.resolve("reasoner.owl").toString()).startsWith("OK:"));

		JsonNode status = status(project, ANA);
		assertTrue(status.get("reasoner_active").asBoolean());
		assertFalse(status.get("has_results").asBoolean());
		assertTrue(status.get("stale").asBoolean());
		assertTrue(project.usableReasoner(ANA) == null);

		project.syncReasonerJson(ANA);
		assertTrue(status(project, ANA).get("has_results").asBoolean());
	}
}
