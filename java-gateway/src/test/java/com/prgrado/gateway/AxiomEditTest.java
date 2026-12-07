package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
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
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotation;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * Editar un axioma conserva sus anotaciones, como en Protege: el de antes sale
 * y el nuevo entra con lo que el de antes tenia en su `@`.
 */
class AxiomEditTest {

	private static final String BASE = "http://example.org/edit#";
	private static final String NOTE = "revisado por la catedra";

	private static String iri(String name) {
		return BASE + name;
	}

	/**
	 * Clases de comida, una propiedad con dominio, y tres axiomas anotados con
	 * un comentario: un SubClassOf, una disjuncion entre tres y el dominio.
	 */
	private ProjectOntology loaded(Path dir) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/edit"));
		List<OWLClass> classes = List.of("Comida", "Fruta", "Verdura", "Legumbre", "Plato").stream()
				.map(name -> f.getOWLClass(IRI.create(iri(name)))).toList();
		for (OWLClass owlClass : classes) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(owlClass));
		}
		OWLObjectProperty ingredient = f.getOWLObjectProperty(IRI.create(iri("tieneIngrediente")));
		m.addAxiom(o, f.getOWLDeclarationAxiom(ingredient));

		Set<OWLAnnotation> note = Set.of(f.getRDFSComment(f.getOWLLiteral(NOTE, "es")));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(classes.get(1), classes.get(0), note));
		m.addAxiom(o, f.getOWLDisjointClassesAxiom(classes.subList(1, 4), note));
		m.addAxiom(o, f.getOWLObjectPropertyDomainAxiom(ingredient, classes.get(4), note));

		Path file = dir.resolve("edit.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/** El unico axioma de ese tipo, que en cada test es el editado. */
	private static OWLAxiom only(ProjectOntology p, AxiomType<?> type) {
		Set<? extends OWLAxiom> axioms = p.ontology().getAxioms(type);
		assertEquals(1, axioms.size(), "axiomas " + type + ": " + axioms);
		return axioms.iterator().next();
	}

	private static boolean hasNote(OWLAxiom axiom) {
		return axiom.getAnnotations().stream()
				.anyMatch(annotation -> annotation.getValue().asLiteral()
						.map(literal -> NOTE.equals(literal.getLiteral())).orElse(false));
	}

	private static Map<String, Object> finish(ProjectOntology p) throws Exception {
		return TestJson.object(p.finishAxiomEdit());
	}

	@Test
	@DisplayName("editar un SubClassOf estructurado le deja al nuevo la anotacion del de antes")
	void structuredEditKeepsTheAnnotation(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		assertEquals("OK", p.beginAxiomEdit());
		assertEquals("OK", p.removeSubClassOf(iri("Fruta"), iri("Comida")));
		assertEquals("OK", p.addSubClassOf(iri("Fruta"), iri("Plato")));
		Map<String, Object> result = finish(p);

		OWLAxiom edited = only(p, AxiomType.SUBCLASS_OF);
		assertTrue(edited.getSignature().contains(p.ontology().getOWLOntologyManager()
				.getOWLDataFactory().getOWLClass(IRI.create(iri("Plato")))));
		assertTrue(hasNote(edited), "sin la anotacion: " + edited);
		assertEquals(1, ((Number) result.get("carried")).intValue());
		assertEquals(1, ((Number) result.get("annotated")).intValue());
	}

	@Test
	@DisplayName("sacar una clase de una disjuncion entre tres conserva la anotacion del axioma")
	void naryEditKeepsTheAnnotation(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);
		List<String> three = List.of(iri("Fruta"), iri("Verdura"), iri("Legumbre"));

		p.beginAxiomEdit();
		assertEquals("OK", p.removeDisjointClasses(three));
		assertEquals("OK", p.addDisjointClasses(three.subList(0, 2)));
		finish(p);

		OWLAxiom edited = only(p, AxiomType.DISJOINT_CLASSES);
		assertEquals(2, edited.getClassesInSignature().size());
		assertTrue(hasNote(edited), "sin la anotacion: " + edited);
	}

	@Test
	@DisplayName("editar en Manchester tambien la conserva")
	void manchesterEditKeepsTheAnnotation(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		p.beginAxiomEdit();
		assertEquals("OK", p.removeManchesterAxiom("<" + iri("Fruta") + "> SubClassOf <" + iri("Comida") + ">"));
		assertEquals("OK", p.addManchesterAxiom("<" + iri("Fruta") + "> SubClassOf <" + iri("Verdura") + ">"));
		finish(p);

		assertTrue(hasNote(only(p, AxiomType.SUBCLASS_OF)));
	}

	@Test
	@DisplayName("si el nuevo no entra, el de antes vuelve tal cual, con su anotacion")
	void abortRestoresTheOriginal(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);
		OWLAxiom original = only(p, AxiomType.SUBCLASS_OF);

		p.beginAxiomEdit();
		p.removeSubClassOf(iri("Fruta"), iri("Comida"));
		assertTrue(p.addManchesterAxiom("<" + iri("Fruta") + "> SubClassOf esto no parsea").startsWith("ERROR:"));
		assertEquals("OK", p.abortAxiomEdit());

		assertEquals(original, only(p, AxiomType.SUBCLASS_OF));
		assertTrue(p.finishAxiomEdit().startsWith("ERROR:"), "la edicion tenia que haberse cerrado");
	}

	@Test
	@DisplayName("lo que pasa despues de cerrar la edicion ya no cuenta")
	void changesAfterFinishingAreNotPartOfTheEdit(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		p.beginAxiomEdit();
		p.removeSubClassOf(iri("Fruta"), iri("Comida"));
		p.addSubClassOf(iri("Fruta"), iri("Plato"));
		finish(p);
		p.addSubClassOf(iri("Verdura"), iri("Comida"));

		long annotatedSubclasses = p.ontology().getAxioms(AxiomType.SUBCLASS_OF).stream()
				.filter(AxiomEditTest::hasNote).count();
		assertEquals(1, annotatedSubclasses);
	}

	@Test
	@DisplayName("quitar un dominio anotado desde el panel lo quita de verdad")
	void removingAnAnnotatedDomainFromThePanel(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		assertEquals("OK", p.removeObjectPropertyDomain(iri("tieneIngrediente"), iri("Plato")));

		assertEquals(0, p.ontology().getAxiomCount(AxiomType.OBJECT_PROPERTY_DOMAIN));
	}

	@Test
	@DisplayName("DisjointClasses entre tres en Manchester es un solo axioma")
	void manchesterNaryDisjointnessIsOneAxiom(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		String result = p.addManchesterAxiom("DisjointClasses: <" + iri("Comida") + ">, <"
				+ iri("Plato") + ">, <" + iri("Legumbre") + ">");

		assertEquals("OK", result);
		assertTrue(p.ontology().getAxioms(AxiomType.DISJOINT_CLASSES).stream()
				.anyMatch(axiom -> axiom.getClassesInSignature().size() == 3
						&& axiom.getClassesInSignature().stream()
								.anyMatch(owlClass -> owlClass.getIRI().toString().equals(iri("Plato")))));
	}
}
