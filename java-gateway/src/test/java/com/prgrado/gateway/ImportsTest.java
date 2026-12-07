package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.AddImport;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * Los imports: de donde se resuelven y como se ve lo importado.
 *
 * El caso de todos los tests: una ontologia "pizza" que importa "base", con
 * base.owl como otro archivo del proyecto. Pizza declara Pizza como subclase
 * de Comida, que es de base y tiene alli su etiqueta y su padre.
 */
class ImportsTest {

	private static final ObjectMapper JSON = new ObjectMapper();

	static final String BASE = "http://example.org/base";
	static final String PIZZA = "http://example.org/pizza";
	static final String FOOD = BASE + "#Comida";
	static final String THING = BASE + "#Cosa";
	static final String PIZZA_CLASS = PIZZA + "#Pizza";

	/**
	 * Escribe base.owl y pizza.owl en la carpeta y carga pizza.
	 *
	 * @param withBase si base.owl esta en la carpeta; sin el, el import falta.
	 */
	static ProjectOntology projectWithImport(Path dir, boolean withBase) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();

		OWLOntology base = m.createOntology(IRI.create(BASE));
		m.addAxiom(base, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(FOOD))));
		m.addAxiom(base, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(THING))));
		m.addAxiom(base, f.getOWLSubClassOfAxiom(
				f.getOWLClass(IRI.create(FOOD)), f.getOWLClass(IRI.create(THING))));
		m.addAxiom(base, f.getOWLAnnotationAssertionAxiom(
				f.getRDFSLabel(), IRI.create(FOOD), f.getOWLLiteral("alimento")));
		if (withBase) {
			try (FileOutputStream out = new FileOutputStream(dir.resolve("base.owl").toFile())) {
				m.saveOntology(base, new RDFXMLDocumentFormat(), out);
			}
		}

		OWLOntology pizza = m.createOntology(IRI.create(PIZZA));
		m.applyChange(new AddImport(pizza, f.getOWLImportsDeclaration(IRI.create(BASE))));
		m.addAxiom(pizza, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(PIZZA_CLASS))));
		m.addAxiom(pizza, f.getOWLSubClassOfAxiom(
				f.getOWLClass(IRI.create(PIZZA_CLASS)), f.getOWLClass(IRI.create(FOOD))));
		try (FileOutputStream out = new FileOutputStream(dir.resolve("pizza.owl").toFile())) {
			m.saveOntology(pizza, new RDFXMLDocumentFormat(), out);
		}

		// La carpeta es la del proyecto: de ahi sale base.owl. Sin web, para que
		// el import faltante no dependa de lo que responda example.org.
		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> null;
		assertTrue(p.loadOntology(dir.resolve("pizza.owl").toString(), dir.toString())
				.startsWith("OK:"));
		return p;
	}

	@Test
	@DisplayName("un import se resuelve con un archivo del proyecto antes que con la web")
	void resolvesWithProjectFileFirst(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);

		// Antes se intentaba bajar la IRI y el archivo de al lado no se usaba.
		assertTrue(p.getMissingImports().isEmpty(), p.getMissingImports().toString());
		assertEquals(2, p.ontology().getImportsClosure().size());

		List<Map<String, String>> imports = p.importsWithSource();
		assertEquals(1, imports.size());
		assertEquals(BASE, imports.get(0).get("iri"));
		assertEquals("project", imports.get(0).get("source"));
		assertEquals("base.owl", imports.get(0).get("document"));
	}

	@Test
	@DisplayName("una herencia que tambien afirma un import se describe una sola vez")
	void inheritanceRepeatedByAnImportIsDescribedOnce(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		JsonNode imported = JSON.readTree(p.getClassDetailsJson(FOOD)).get("subclass_of");
		assertEquals(1, imported.size());
		assertEquals(THING, imported.get(0).get("iri").asText());
		assertTrue(imported.get(0).get("imported").asBoolean());

		assertEquals("OK", p.addSubClassOf(FOOD, THING));

		// El mismo axioma en los dos documentos: una fila, y ya es propia.
		JsonNode own = JSON.readTree(p.getClassDetailsJson(FOOD)).get("subclass_of");
		assertEquals(1, own.size());
		assertFalse(own.get(0).get("imported").asBoolean());
	}

	@Test
	@DisplayName("agregar un import avisa lo que ese import trae y no se pudo cargar")
	void addingReportsTheMissingImportsItBrings(@TempDir Path dir) throws Exception {
		String nowhere = "http://example.org/nowhere";
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology base = m.createOntology(IRI.create(BASE));
		m.applyChange(new AddImport(base, f.getOWLImportsDeclaration(IRI.create(nowhere))));
		m.addAxiom(base, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(FOOD))));
		try (FileOutputStream out = new FileOutputStream(dir.resolve("base.owl").toFile())) {
			m.saveOntology(base, new RDFXMLDocumentFormat(), out);
		}
		OWLOntology pizza = m.createOntology(IRI.create(PIZZA));
		m.addAxiom(pizza, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(PIZZA_CLASS))));
		try (FileOutputStream out = new FileOutputStream(dir.resolve("pizza.owl").toFile())) {
			m.saveOntology(pizza, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> null;
		assertTrue(p.loadOntology(dir.resolve("pizza.owl").toString(), dir.toString())
				.startsWith("OK:"));

		assertEquals("OK", p.addImport(BASE));

		// El import pedido quedo; lo que el importa y no esta, se avisa.
		assertEquals("project", p.importsWithSource().get(0).get("source"));
		assertEquals(List.of(nowhere), p.getMissingImports());

		// Al quitarlo, lo que traia a su vez deja de faltar.
		assertEquals("OK", p.removeImport(BASE));
		assertTrue(p.getMissingImports().isEmpty(), p.getMissingImports().toString());
	}

	@Test
	@DisplayName("un import que no esta en ningun lado queda como faltante")
	void missingImportIsReported(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, false);

		assertEquals(List.of(BASE), p.getMissingImports());
		assertEquals("missing", p.importsWithSource().get(0).get("source"));
	}

	@Test
	@DisplayName("lo importado esta en el arbol con su etiqueta y su padre, marcado como importado")
	void importedEntitiesAreShownMarked(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		JsonNode core = JSON.readTree(p.getCoreJson(TestJson.byLabel()));

		List<String> classes = TestJson.stringList(core.get("classes"));
		// Antes Cosa no estaba: solo la nombra el import.
		assertTrue(classes.contains(THING), classes.toString());
		assertEquals("alimento", core.get("class_labels").get(FOOD).asText());

		boolean foodUnderThing = false;
		for (JsonNode row : core.get("subclass_relations")) {
			boolean isFoodThing = FOOD.equals(row.get("sub").asText())
					&& THING.equals(row.get("super").asText());
			foodUnderThing |= isFoodThing;
			// La arista del import va marcada; la de la activa, no.
			assertEquals(isFoodThing, row.has("imported"), row.toString());
		}
		assertTrue(foodUnderThing, core.get("subclass_relations").toString());

		List<String> imported = TestJson.stringList(core.get("imported_entities"));
		assertTrue(imported.contains(FOOD), imported.toString());
		assertTrue(imported.contains(THING), imported.toString());
		assertFalse(imported.contains(PIZZA_CLASS), imported.toString());
	}

	@Test
	@DisplayName("un axioma puede nombrar una clase que solo existe en un import")
	void manchesterCanNameImportedClass(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);

		assertEquals("OK", p.addManchesterAxiom("<" + PIZZA_CLASS + "> SubClassOf <" + THING + ">"));
		// Se escribe en la activa, no en el import.
		assertEquals(3, p.ontology().getAxiomCount());
	}

	@Test
	@DisplayName("la ficha cuenta lo propio, no lo importado")
	void overviewCountsOwnEntities(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		JsonNode overview = JSON.readTree(p.getOntologyOverviewJson());

		// Pizza y Comida, que la activa menciona; Cosa no.
		assertEquals(2, overview.get("entity_counts").get("classes").asInt());
	}

	@Test
	@DisplayName("el panel de una clase importada muestra lo del import, sin ofrecer quitarlo")
	void importedClassPanel(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		JsonNode food = JSON.readTree(OntologyJson.classDetails(p, FOOD));

		assertEquals(List.of(THING), TestJson.stringList(food.get("superclasses")));
		assertEquals(List.of(THING), TestJson.stringList(food.get("imported_superclasses")));
		JsonNode label = food.get("annotations").get(0);
		assertEquals("alimento", label.get("value").asText());
		assertEquals("true", label.get("imported").asText());

		// Pizza es de la activa: su padre si se puede quitar.
		JsonNode pizza = JSON.readTree(OntologyJson.classDetails(p, PIZZA_CLASS));
		assertEquals(List.of(FOOD), TestJson.stringList(pizza.get("superclasses")));
		assertTrue(pizza.get("imported_superclasses").isEmpty());
		// Y Comida lista a Pizza entre sus hijas aunque el axioma sea de la activa.
		assertEquals(List.of(PIZZA_CLASS), TestJson.stringList(food.get("subclasses")));
	}

	@Test
	@DisplayName("quitar un import deja de mostrar lo importado, y volver a ponerlo lo trae del proyecto")
	void removeAndReAddImport(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);

		assertEquals("OK", p.removeImport(BASE));
		assertFalse(p.getClasses().contains(THING));
		assertEquals(1, p.pendingHeaderChanges().size());
		assertEquals("import", p.pendingHeaderChanges().get(0).get("kind"));
		assertEquals(BASE, p.pendingHeaderChanges().get(0).get("before"));

		assertEquals("OK", p.addImport(BASE));
		assertTrue(p.getClasses().contains(THING));
		assertEquals("project", p.importsWithSource().get(0).get("source"));
		// Volvio a como estaba: no queda nada por guardar.
		assertTrue(p.pendingHeaderChanges().isEmpty(), p.pendingHeaderChanges().toString());
	}

	@Test
	@DisplayName("un import que no se puede cargar no se agrega")
	void unloadableImportIsNotAdded(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		// En el proyecto no esta; la IRI apunta a un puerto sin nada escuchando.
		String missing = "http://127.0.0.1:9/nada.owl";

		assertTrue(p.addImport(missing).startsWith("ERROR:"));
		assertEquals(1, p.importsWithSource().size());
		assertTrue(p.pendingHeaderChanges().isEmpty());
		assertTrue(p.addImport(BASE).startsWith("ERROR:"), "ya estaba importada");
		assertTrue(p.addImport(PIZZA).startsWith("ERROR:"), "a si misma");
	}

	@Test
	@DisplayName("las metricas de calidad no cuentan lo importado como propio")
	void metricsCountOwnEntities(@TempDir Path dir) throws Exception {
		ProjectOntology p = projectWithImport(dir, true);
		Map<String, Double> measures = p.getQualityBaseMetrics();

		// Solo Pizza: Comida la menciona, pero es del import y alli tiene etiqueta.
		assertEquals(1.0, measures.get("classes"));
		assertEquals(1.0, measures.get("classes_without_labels"));
	}
}
