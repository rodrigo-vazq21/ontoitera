package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.vocab.OWL2Datatype;

/**
 * El panel de un individuo: sus valores, sus relaciones negativas y con quien
 * es el mismo o distinto.
 */
class IndividualPanelTest {

	private static final String BASE = "http://example.org/ind#";
	private static final String PIZZA = BASE + "Margherita";
	private static final String CALORIES = BASE + "hasCalories";

	/**
	 * Una ontologia con un valor TIPADO, como los que trae un archivo.
	 *
	 * El editor escribe los suyos como texto plano, asi que ese caso no se ve
	 * probando con lo que el editor crea: hay que partir de un archivo.
	 */
	private ProjectOntology withTypedValue(Path dir, boolean negative) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/ind"));
		m.addAxiom(o, f.getOWLDeclarationAxiom(f.getOWLNamedIndividual(IRI.create(PIZZA))));
		m.addAxiom(o, f.getOWLDeclarationAxiom(f.getOWLDataProperty(IRI.create(CALORIES))));
		if (negative) {
			m.addAxiom(o, f.getOWLNegativeDataPropertyAssertionAxiom(
					f.getOWLDataProperty(IRI.create(CALORIES)),
					f.getOWLNamedIndividual(IRI.create(PIZZA)),
					f.getOWLLiteral("42", OWL2Datatype.XSD_INT)));
		} else {
			m.addAxiom(o, f.getOWLDataPropertyAssertionAxiom(
					f.getOWLDataProperty(IRI.create(CALORIES)),
					f.getOWLNamedIndividual(IRI.create(PIZZA)),
					f.getOWLLiteral("42", OWL2Datatype.XSD_INT)));
		}

		Path file = dir.resolve("tipado.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}

		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	@Test
	@DisplayName("quitar un valor tipado lo quita, no responde OK sin hacer nada")
	void removingTypedValueRemovesIt(@TempDir Path dir) throws Exception {
		ProjectOntology p = withTypedValue(dir, false);

		// El panel manda el texto, "42". Reconstruir el literal como texto plano
		// no coincide con "42"^^xsd:int, y removeAxiom sobre un axioma que no
		// esta no falla: respondia OK y el valor seguia ahi.
		assertEquals("OK", p.removeDataPropertyAssertion(PIZZA, CALORIES, "42"));
		assertEquals(0, p.ontology().getAxiomCount(
				org.semanticweb.owlapi.model.AxiomType.DATA_PROPERTY_ASSERTION));
	}

	@Test
	@DisplayName("quitar un valor negativo tipado lo quita")
	void removingNegativeTypedValueRemovesIt(@TempDir Path dir) throws Exception {
		ProjectOntology p = withTypedValue(dir, true);

		assertEquals("OK", p.removeNegativeDataPropertyAssertion(PIZZA, CALORIES, "42"));
		assertEquals(0, p.ontology().getAxiomCount(
				org.semanticweb.owlapi.model.AxiomType.NEGATIVE_DATA_PROPERTY_ASSERTION));
	}

	/** Una ontologia vacia con estos individuos declarados. */
	private ProjectOntology withIndividuals(Path dir, String... names) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/ind"));
		for (String name : names) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(
					f.getOWLNamedIndividual(IRI.create(BASE + name))));
		}
		Path file = dir.resolve("individuos.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	@Test
	@DisplayName("todos distintos entre cinco se muestra sin ofrecer quitarlo")
	void allDifferentAmongFiveIsNotRemovable(@TempDir Path dir) throws Exception {
		ProjectOntology p = withIndividuals(dir, "Italy", "France", "Germany", "England", "America");

		// Como en pizza: los cinco paises en un solo axioma.
		p.ontology().getOWLOntologyManager().addAxiom(p.ontology(),
				p.ontology().getOWLOntologyManager().getOWLDataFactory()
						.getOWLDifferentIndividualsAxiom(
								java.util.stream.Stream.of("Italy", "France", "Germany", "England", "America")
										.map(n -> p.ontology().getOWLOntologyManager().getOWLDataFactory()
												.getOWLNamedIndividual(IRI.create(BASE + n)))
										.collect(java.util.stream.Collectors.toSet())));

		var different = p.getIndividualRelations(BASE + "Italy", "different");
		assertEquals(4, different.size(), different.toString());
		// Se ven los cuatro, pero ninguno se ofrece quitar: sacar uno de un
		// axioma de cinco no es quitarlo sino reescribirlo.
		assertTrue(different.stream().allMatch(row -> Boolean.FALSE.equals(row.get("removable"))),
				different.toString());
	}

	@Test
	@DisplayName("el mismo individuo se ve desde los dos lados y se quita de a pares")
	void sameIndividualFromBothSides(@TempDir Path dir) throws Exception {
		ProjectOntology p = withIndividuals(dir, "Margherita", "PizzaReina");
		assertEquals("OK", p.addSameIndividual(BASE + "Margherita", BASE + "PizzaReina"));

		var fromOne = p.getIndividualRelations(BASE + "Margherita", "same");
		var fromOther = p.getIndividualRelations(BASE + "PizzaReina", "same");
		assertEquals(BASE + "PizzaReina", fromOne.get(0).get("value"));
		assertEquals(BASE + "Margherita", fromOther.get(0).get("value"));
		assertEquals(Boolean.TRUE, fromOne.get(0).get("removable"));

		assertEquals("OK", p.removeSameIndividual(BASE + "Margherita", BASE + "PizzaReina"));
		assertTrue(p.getIndividualRelations(BASE + "Margherita", "same").isEmpty());
	}

	@Test
	@DisplayName("el detalle trae lo que el individuo no tiene")
	void detailsIncludeNegatives(@TempDir Path dir) throws Exception {
		ProjectOntology p = withIndividuals(dir, "Margherita", "Anchoa");
		String hasTopping = BASE + "hasTopping";
		p.addObjectProperty(hasTopping);
		p.addDataProperty(CALORIES);

		assertEquals("OK", p.addNegativeObjectPropertyAssertion(
				BASE + "Margherita", hasTopping, BASE + "Anchoa"));
		assertEquals("OK", p.addNegativeDataPropertyAssertion(
				BASE + "Margherita", CALORIES, "900"));

		String json = p.getIndividualDetailsJson(BASE + "Margherita");
		assertTrue(json.contains("\"negative_object_property_assertions\":[{"), json);
		assertTrue(json.contains("\"object\":\"" + BASE + "Anchoa\""), json);
		assertTrue(json.contains("\"negative_data_property_assertions\":[{"), json);
		assertTrue(json.contains("\"value\":\"900\""), json);
		assertTrue(json.contains("\"same_as\":[]"), json);
	}

	@Test
	@DisplayName("quitar un valor que no esta avisa")
	void removingMissingValueIsReported(@TempDir Path dir) throws Exception {
		ProjectOntology p = withTypedValue(dir, false);

		String result = p.removeDataPropertyAssertion(PIZZA, CALORIES, "99");
		assertTrue(result.startsWith("ERROR:"), result);
	}
}
