package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotation;
import org.semanticweb.owlapi.model.OWLAnnotationProperty;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Las anotaciones de un axioma: el `@` de Protege.
 */
class AxiomAnnotationTest {

	private static final String BASE = "http://example.org/ax#";
	private static final String PIZZA = BASE + "Pizza";
	private static final String XREF = "http://www.geneontology.org/formats/oboInOwl#hasDbXref";
	private static final ObjectMapper JSON = new ObjectMapper();

	/**
	 * Pizza con una condicion en forma de expresion —que es lo que se ve en
	 * "Subclase de"— y una definicion con un xref, como un termino de OBO.
	 */
	private ProjectOntology loaded(Path dir, boolean annotatedDefinitionXref) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/ax"));
		OWLClass pizza = f.getOWLClass(IRI.create(PIZZA));
		OWLClass dough = f.getOWLClass(IRI.create(BASE + "Masa"));
		m.addAxiom(o, f.getOWLDeclarationAxiom(pizza));
		m.addAxiom(o, f.getOWLDeclarationAxiom(dough));
		m.addAxiom(o, f.getOWLDeclarationAxiom(
				f.getOWLObjectProperty(IRI.create(BASE + "tieneBase"))));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(pizza, f.getOWLObjectSomeValuesFrom(
				f.getOWLObjectProperty(IRI.create(BASE + "tieneBase")), dough)));

		OWLAnnotationProperty definition = f.getOWLAnnotationProperty(
				IRI.create("http://purl.obolibrary.org/obo/IAO_0000115"));
		Set<OWLAnnotation> xrefs = annotatedDefinitionXref
				? Set.of(f.getOWLAnnotation(f.getOWLAnnotationProperty(IRI.create(XREF)),
						f.getOWLLiteral("GOC:pizza")))
				: Set.of();
		m.addAxiom(o, f.getOWLAnnotationAssertionAxiom(definition, pizza.getIRI(),
				f.getOWLLiteral("Un disco de masa con cosas encima."), xrefs));

		Path file = dir.resolve("ax.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/** La fila de "Subclase de" de Pizza. */
	private static Map<String, Object> subclassRow(ProjectOntology p) throws Exception {
		// Los grupos de la descripcion van en el nivel de arriba del detalle.
		Map<String, Object> details = TestJson.object(p.getClassDetailsJson(PIZZA));
		return TestJson.objectList(details.get("subclass_of")).get(0);
	}

	/** La fila de la definicion de Pizza. */
	private static Map<String, Object> definitionRow(ProjectOntology p) throws Exception {
		Map<String, Object> details = TestJson.object(p.getClassDetailsJson(PIZZA));
		return TestJson.objectList(details.get("annotations")).get(0);
	}

	private static List<Map<String, String>> annotationsOf(ProjectOntology p, String key)
			throws Exception {
		Map<String, Object> json = TestJson.object(p.getAxiomAnnotationsJson(PIZZA, key));
		return TestJson.stringMapList(json.get("annotations"));
	}

	private static String jsonList(Map<?, ?>... annotations) throws Exception {
		return JSON.writeValueAsString(List.of(annotations));
	}

	@Test
	@DisplayName("anotar un axioma no le cambia la clave, y la fila cuenta la anotacion")
	void annotatingAnAxiomKeepsItsKey(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		String key = (String) subclassRow(p).get("axiomKey");
		assertEquals("0", subclassRow(p).get("annotationCount"));

		assertEquals("OK", p.setAxiomAnnotations(PIZZA, key, jsonList(Map.of(
				"property", "http://www.w3.org/2000/01/rdf-schema#comment",
				"value", "Sin masa no es pizza", "lang", "es", "datatype", ""))));

		// La clave es la del axioma sin anotaciones: sobrevive a anotarlo.
		assertEquals(key, subclassRow(p).get("axiomKey"));
		assertEquals("1", subclassRow(p).get("annotationCount"));
		List<Map<String, String>> annotations = annotationsOf(p, key);
		assertEquals("Sin masa no es pizza", annotations.get(0).get("value"));
		assertEquals("es", annotations.get(0).get("lang"));
	}

	@Test
	@DisplayName("se ve y se edita el xref de una definicion, como en OBO")
	void definitionXrefIsShownAndEdited(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, true);
		Map<String, Object> definition = definitionRow(p);
		String key = (String) definition.get("axiomKey");
		assertEquals("1", definition.get("annotationCount"));

		List<Map<String, String>> xrefs = annotationsOf(p, key);
		assertEquals("GOC:pizza", xrefs.get(0).get("value"));

		// Se agrega un segundo xref devolviendo el primero tal cual llego.
		assertEquals("OK", p.setAxiomAnnotations(PIZZA, key, jsonList(
				xrefs.get(0),
				Map.of("property", XREF, "value", "PMID:123", "lang", "", "datatype", ""))));

		assertEquals("2", definitionRow(p).get("annotationCount"));
		// La definicion sigue siendo la misma, con el mismo texto.
		assertEquals("Un disco de masa con cosas encima.", definitionRow(p).get("value"));
	}

	@Test
	@DisplayName("lo que no cambia se reusa: una anotacion con las suyas no las pierde")
	void unchangedAnnotationsAreReused(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		String key = (String) subclassRow(p).get("axiomKey");
		OWLOntology o = p.ontology();
		OWLDataFactory f = o.getOWLOntologyManager().getOWLDataFactory();

		// Una anotacion anotada, y otra cuyo valor es una IRI y no un texto: las
		// dos se perderian si se rearmaran desde lo que ve la pantalla.
		OWLAxiom current = o.getAxioms(org.semanticweb.owlapi.model.AxiomType.SUBCLASS_OF)
				.iterator().next();
		OWLAnnotation annotated = f.getOWLAnnotation(f.getRDFSComment(), f.getOWLLiteral("nota"),
				Set.of(f.getOWLAnnotation(f.getRDFSLabel(), f.getOWLLiteral("de la nota"))));
		OWLAnnotation withIri = f.getOWLAnnotation(f.getRDFSSeeAlso(), IRI.create(BASE + "Masa"));
		o.removeAxiom(current);
		o.getOWLOntologyManager().addAxiom(o, current.getAnnotatedAxiom(Set.of(annotated, withIri)));

		// Se agrega una tercera devolviendo las dos que habia tal cual llegaron.
		List<Map<String, String>> before = annotationsOf(p, key);
		assertEquals(2, before.size());
		assertEquals("OK", p.setAxiomAnnotations(PIZZA, key, jsonList(
				before.get(0), before.get(1),
				Map.of("property", "http://www.w3.org/2000/01/rdf-schema#comment",
						"value", "otra", "lang", "", "datatype", ""))));

		OWLAxiom after = o.getAxioms(org.semanticweb.owlapi.model.AxiomType.SUBCLASS_OF)
				.iterator().next();
		assertEquals(3, after.getAnnotations().size());
		assertTrue(after.getAnnotations().contains(annotated), after.toString());
		assertTrue(after.getAnnotations().contains(withIri), after.toString());
	}

	@Test
	@DisplayName("quitar todas las anotaciones deja el axioma pelado")
	void removingAllLeavesTheBareAxiom(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		String key = (String) subclassRow(p).get("axiomKey");
		p.setAxiomAnnotations(PIZZA, key, jsonList(Map.of(
				"property", "http://www.w3.org/2000/01/rdf-schema#comment",
				"value", "x", "lang", "", "datatype", "")));

		assertEquals("OK", p.setAxiomAnnotations(PIZZA, key, "[]"));
		assertEquals("0", subclassRow(p).get("annotationCount"));
		assertEquals(1, p.ontology().getAxiomCount(
				org.semanticweb.owlapi.model.AxiomType.SUBCLASS_OF));
	}

	@Test
	@DisplayName("un axioma anotado se puede quitar desde el panel")
	void annotatedAxiomCanBeRemoved(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		Map<String, Object> row = subclassRow(p);
		p.setAxiomAnnotations(PIZZA, (String) row.get("axiomKey"), jsonList(Map.of(
				"property", "http://www.w3.org/2000/01/rdf-schema#comment",
				"value", "x", "lang", "", "datatype", "")));

		// El panel manda el axioma en Manchester, que no trae anotaciones. Antes
		// se preguntaba por el axioma pelado, que no es igual al anotado, y la
		// respuesta era que la ontologia no lo tenia.
		assertEquals("OK", p.removeManchesterAxiom((String) subclassRow(p).get("axiom")));
		assertEquals(0, p.ontology().getAxiomCount(
				org.semanticweb.owlapi.model.AxiomType.SUBCLASS_OF));
	}

	@Test
	@DisplayName("anotar queda en el diario como un axioma que sale y otro que entra")
	void annotatingIsJournaledAsRemoveAndAdd(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		p.saveOntology(dir.resolve("ax.owl").toString());
		assertFalse(p.hasPendingChanges());

		p.setAxiomAnnotations(PIZZA, (String) subclassRow(p).get("axiomKey"), jsonList(Map.of(
				"property", "http://www.w3.org/2000/01/rdf-schema#comment",
				"value", "x", "lang", "", "datatype", "")));

		// Distinguibles en la auditoria: la forma canonica incluye las anotaciones.
		String diff = p.getPendingChangesJson(0);
		assertTrue(diff.contains("\"added_total\":1"), diff);
		assertTrue(diff.contains("\"removed_total\":1"), diff);
		assertTrue(diff.contains("Annotation("), diff);
		// Y la fila lo muestra: el Manchester no trae anotaciones, y sin esto la
		// auditoria veia salir y entrar el mismo texto.
		assertTrue(diff.contains("\"annotations\":[{\"property\""), diff);
	}

	@Test
	@DisplayName("una clave que no esta avisa")
	void missingKeyIsReported(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir, false);
		assertTrue(p.setAxiomAnnotations(PIZZA, "SubClassOf(<x> <y>)", "[]").startsWith("ERROR:"));
		assertTrue(p.getAxiomAnnotationsJson(PIZZA, "SubClassOf(<x> <y>)").startsWith("ERROR:"));
	}
}
