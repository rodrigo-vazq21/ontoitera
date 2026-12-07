package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * La pestania de axiomas abierta desde el panel de una clase: a donde lleva el
 * boton de cada fila de "Axiomas".
 */
class AxiomsForEntityTest {

	private static final String BASE = "http://example.org/foco#";
	private static final String OIL = BASE + "AceiteVegetal";

	/**
	 * Aceite vegetal, disjunto con otras tres clases en un solo axioma, con dos
	 * condiciones y una etiqueta; y un axioma que no lo nombra.
	 */
	private ProjectOntology loaded(Path dir) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/foco"));
		OWLClass oil = f.getOWLClass(IRI.create(OIL));
		OWLClass fruit = f.getOWLClass(IRI.create(BASE + "Fruta"));
		OWLClass spice = f.getOWLClass(IRI.create(BASE + "Especia"));
		OWLClass vegetable = f.getOWLClass(IRI.create(BASE + "Verdura"));
		OWLClass plant = f.getOWLClass(IRI.create(BASE + "DeOrigenVegetal"));
		OWLObjectProperty madeFrom = f.getOWLObjectProperty(IRI.create(BASE + "seHaceCon"));
		for (OWLClass owlClass : List.of(oil, fruit, spice, vegetable, plant)) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(owlClass));
		}
		m.addAxiom(o, f.getOWLDeclarationAxiom(madeFrom));

		m.addAxiom(o, f.getOWLSubClassOfAxiom(oil, plant));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(oil, f.getOWLObjectSomeValuesFrom(madeFrom, plant)));
		m.addAxiom(o, f.getOWLDisjointClassesAxiom(Set.of(oil, fruit, spice, vegetable)));
		m.addAxiom(o, f.getOWLAnnotationAssertionAxiom(f.getRDFSLabel(), oil.getIRI(),
				f.getOWLLiteral("Aceite vegetal", "es")));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(fruit, plant));

		Path file = dir.resolve("foco.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/** La pagina que pide el boton, entera. */
	private static List<Map<String, Object>> page(ProjectOntology p, String key) throws Exception {
		Map<String, Object> json = TestJson.object(p.getAxiomsForJson(OIL, key, 100, 0));
		List<Map<String, Object>> rows = TestJson.objectList(json.get("axioms"));
		assertEquals(rows.size(), ((Number) json.get("total")).intValue());
		return rows;
	}

	/** La clave de la fila de "Disjunta con" del panel, que es la que manda el boton. */
	private static String disjointKey(ProjectOntology p) throws Exception {
		Map<String, Object> details = TestJson.object(p.getClassDetailsJson(OIL));
		return (String) TestJson.objectList(details.get("disjoint_with")).get(0).get("axiomKey");
	}

	private static List<Object> logic(List<Map<String, Object>> rows) {
		return rows.stream().map(row -> row.get("logic")).collect(Collectors.toList());
	}

	@Test
	@DisplayName("el axioma de la fila va primero, aunque este escrito entre varias clases")
	void chosenAxiomComesFirst(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		List<Map<String, Object>> rows = page(p, disjointKey(p));

		assertEquals("DisjointClasses", rows.get(0).get("typeId"));
		assertEquals(3, rows.size());
	}

	@Test
	@DisplayName("alrededor van los demas que nombran a la clase, sin declaraciones ni etiquetas")
	void onlyListedAxiomsThatMentionTheClass(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		Set<Object> types = page(p, disjointKey(p)).stream()
				.map(row -> row.get("typeId"))
				.collect(Collectors.toSet());

		assertEquals(Set.of("DisjointClasses", "SubClassOf"), types);
		// La lista completa tiene uno mas: el SubClassOf de Fruta, que no lo nombra.
		assertEquals(4, p.getAxiomEntries("", "").size());
	}

	@Test
	@DisplayName("sin clave, o con una que ya no esta, se ven igual, en el orden de la lista")
	void withoutKeyKeepsTheListOrder(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);
		List<Object> listOrder = logic(p.getAxiomEntries("", ""));

		for (String key : List.of("", "SubClassOf(<" + OIL + "> <http://example.org/foco#Nada>)")) {
			List<Object> shown = logic(page(p, key));
			List<Object> expected = listOrder.stream().filter(shown::contains).collect(Collectors.toList());
			assertEquals(expected, shown, "con clave \"" + key + "\"");
		}
	}
}
