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
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * Los axiomas entre varios miembros, como los edita la lista del editor
 * estructurado: equivalencias, disjunciones y mismos o distintos individuos.
 */
class NaryAxiomsTest {

	private static final String BASE = "http://example.org/nary#";

	private static String iri(String name) {
		return BASE + name;
	}

	/**
	 * Cuatro clases disjuntas en un solo axioma, y tres individuos distintos en
	 * otro, anotado con un comentario.
	 */
	private ProjectOntology loaded(Path dir) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/nary"));
		List<OWLClass> classes = List.of("Verdura", "Fruta", "Legumbre", "Especia").stream()
				.map(name -> f.getOWLClass(IRI.create(iri(name)))).toList();
		for (OWLClass owlClass : classes) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(owlClass));
		}
		m.addAxiom(o, f.getOWLDisjointClassesAxiom(classes));

		List<OWLNamedIndividual> profiles = List.of("vegano", "celiaco", "vegetariano").stream()
				.map(name -> f.getOWLNamedIndividual(IRI.create(iri(name)))).toList();
		for (OWLNamedIndividual profile : profiles) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(profile));
		}
		m.addAxiom(o, f.getOWLDifferentIndividualsAxiom(profiles,
				Set.of(f.getRDFSComment(f.getOWLLiteral("los perfiles no se pisan")))));

		Path file = dir.resolve("nary.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	private static long count(ProjectOntology p, AxiomType<?> type) {
		return p.ontology().getAxiomCount(type);
	}

	@Test
	@DisplayName("una disjuncion entre cuatro viaja al editor con los cuatro miembros")
	void naryDisjointnessCarriesAllMembers(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		Map<String, Object> entry = p.getAxiomEntries("", "class").stream()
				.filter(row -> "DisjointClasses".equals(row.get("typeId")))
				.findFirst().orElseThrow();

		assertEquals("structured", entry.get("editor"));
		@SuppressWarnings("unchecked")
		Map<String, String> fields = (Map<String, String>) entry.get("fields");
		assertEquals(4, fields.get("members").split(",").length);
	}

	@Test
	@DisplayName("editar la lista es quitar el axioma de cuatro y poner el de tres")
	void editingTheListReplacesTheAxiom(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);
		List<String> four = List.of(iri("Verdura"), iri("Fruta"), iri("Legumbre"), iri("Especia"));

		assertEquals("OK", p.removeDisjointClasses(four));
		assertEquals("OK", p.addDisjointClasses(four.subList(0, 3)));

		assertEquals(1, count(p, AxiomType.DISJOINT_CLASSES));
		assertEquals(3, p.ontology().getAxioms(AxiomType.DISJOINT_CLASSES).iterator().next()
				.getClassExpressions().size());
	}

	@Test
	@DisplayName("quitar encuentra el axioma aunque este anotado")
	void removingIgnoresAnnotations(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		assertEquals("OK", p.removeDifferentIndividuals(
				List.of(iri("vegano"), iri("celiaco"), iri("vegetariano"))));

		assertEquals(0, count(p, AxiomType.DIFFERENT_INDIVIDUALS));
	}

	@Test
	@DisplayName("quitar un axioma que no esta avisa y no toca nada")
	void removingAMissingAxiomIsReported(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		String result = p.removeDisjointClasses(List.of(iri("Verdura"), iri("Fruta")));

		assertTrue(result.startsWith("ERROR:"), result);
		assertEquals(1, count(p, AxiomType.DISJOINT_CLASSES));
	}

	@Test
	@DisplayName("una equivalencia y una igualdad entre tres se agregan y se quitan enteras")
	void equivalenceAndSamenessAmongThree(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);
		List<String> classes = List.of(iri("Verdura"), iri("Fruta"), iri("Legumbre"));
		List<String> profiles = List.of(iri("vegano"), iri("celiaco"), iri("vegetariano"));

		assertEquals("OK", p.addEquivalentClasses(classes));
		assertEquals("OK", p.addSameIndividual(profiles));
		assertEquals(3, p.ontology().getAxioms(AxiomType.EQUIVALENT_CLASSES).iterator().next()
				.getClassExpressions().size());

		assertEquals("OK", p.removeEquivalentClasses(classes));
		assertEquals("OK", p.removeSameIndividual(profiles));
		assertEquals(0, count(p, AxiomType.EQUIVALENT_CLASSES));
		assertEquals(0, count(p, AxiomType.SAME_INDIVIDUAL));
	}

	@Test
	@DisplayName("hacen falta al menos dos miembros distintos")
	void needsTwoDistinctMembers(@TempDir Path dir) throws Exception {
		ProjectOntology p = loaded(dir);

		String repeated = p.addEquivalentObjectProperties(List.of(iri("p"), iri("p")));

		assertTrue(repeated.startsWith("ERROR:"), repeated);
		assertEquals(0, count(p, AxiomType.EQUIVALENT_OBJECT_PROPERTIES));
	}
}
