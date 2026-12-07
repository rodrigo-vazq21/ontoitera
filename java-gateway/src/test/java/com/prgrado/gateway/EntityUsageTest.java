package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLEntity;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * Donde se usa una entidad: los axiomas de otras que la nombran.
 */
class EntityUsageTest {

	private static final String BASE = "http://example.org/uso#";

	private static String iri(String name) {
		return BASE + name;
	}

	/**
	 * Una pizzeria chica: clases, una propiedad, dos individuos y los axiomas
	 * que cruzan entre ellos.
	 */
	private ProjectOntology pizzeria(Path dir) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/uso"));

		OWLClass pizza = f.getOWLClass(IRI.create(iri("Pizza")));
		OWLClass food = f.getOWLClass(IRI.create(iri("Comida")));
		OWLClass meaty = f.getOWLClass(IRI.create(iri("PizzaCarnosa")));
		OWLClass meat = f.getOWLClass(IRI.create(iri("Carne")));
		OWLClass spicy = f.getOWLClass(IRI.create(iri("Picante")));
		OWLObjectProperty has = f.getOWLObjectProperty(IRI.create(iri("tiene")));
		OWLNamedIndividual margherita = f.getOWLNamedIndividual(IRI.create(iri("Margherita")));
		OWLNamedIndividual muzza = f.getOWLNamedIndividual(IRI.create(iri("Muzza")));

		for (OWLEntity entity : List.<OWLEntity>of(
				pizza, food, meaty, meat, spicy, has, margherita, muzza)) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(entity));
		}
		// Propio de Pizza: no es un uso de Pizza.
		m.addAxiom(o, f.getOWLSubClassOfAxiom(pizza, food));
		// Pizza usada por otra clase, en su superclase y en una restriccion.
		m.addAxiom(o, f.getOWLSubClassOfAxiom(meaty, pizza));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(meaty,
				f.getOWLObjectSomeValuesFrom(has, meat)));
		// Pizza usada por una propiedad, como dominio.
		m.addAxiom(o, f.getOWLObjectPropertyDomainAxiom(has, pizza));
		// Muzza usada por otro individuo, como objeto de su relacion.
		m.addAxiom(o, f.getOWLObjectPropertyAssertionAxiom(has, margherita, muzza));
		// Un axioma general: no es de ninguna clase con nombre.
		m.addAxiom(o, f.getOWLSubClassOfAxiom(
				f.getOWLObjectIntersectionOf(pizza, spicy), food));
		// Una etiqueta de Pizza: es su descripcion, no un uso.
		m.addAxiom(o, f.getOWLAnnotationAssertionAxiom(
				f.getRDFSLabel(), pizza.getIRI(), f.getOWLLiteral("Pizza")));
		// Otra entidad que apunta a Pizza por IRI.
		m.addAxiom(o, f.getOWLAnnotationAssertionAxiom(
				f.getRDFSSeeAlso(), meat.getIRI(), pizza.getIRI()));

		Path file = dir.resolve("uso.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	private static Map<String, Object> usages(ProjectOntology p, String name, int limit)
			throws Exception {
		return TestJson.object(p.getEntityUsageJson(iri(name), limit));
	}

	private static List<Map<String, Object>> groups(Map<String, Object> usages) {
		return TestJson.objectList(usages.get("groups"));
	}

	/** El grupo de ese duenio, o null. */
	private static List<Map<String, Object>> axiomsOf(Map<String, Object> usages, String owner) {
		for (Map<String, Object> group : groups(usages)) {
			if (owner.equals(group.get("subject"))) {
				return TestJson.objectList(group.get("axioms"));
			}
		}
		return null;
	}

	@Test
	@DisplayName("los usos son de otras entidades: lo propio, la declaracion y la etiqueta no")
	void onlyUsagesByOtherEntities(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Pizza", 100);

		// Pizza SubClassOf Comida es de Pizza, y esta en su panel.
		for (Map<String, Object> group : groups(usages)) {
			assertFalse(iri("Pizza").equals(group.get("subject")), usages.toString());
		}
		// Quedan: PizzaCarnosa SubClassOf Pizza, el dominio de tiene, el axioma
		// general y el seeAlso de Carne.
		assertEquals(4, usages.get("total"), usages.toString());
		assertEquals(Boolean.FALSE, usages.get("truncated"));
	}

	@Test
	@DisplayName("se agrupan por quien los usa, con su tipo para poder ir")
	void groupedByOwner(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Pizza", 100);

		assertEquals(1, axiomsOf(usages, iri("PizzaCarnosa")).size(), usages.toString());
		// El dominio es de la propiedad: es ahi donde se cambia.
		assertEquals(1, axiomsOf(usages, iri("tiene")).size(), usages.toString());
		// La anotacion de otra entidad que apunta a Pizza.
		assertEquals(1, axiomsOf(usages, iri("Carne")).size(), usages.toString());

		for (Map<String, Object> group : groups(usages)) {
			if (iri("tiene").equals(group.get("subject"))) {
				assertEquals("ObjectProperty", group.get("kind"));
			}
			if (iri("PizzaCarnosa").equals(group.get("subject"))) {
				assertEquals("OntologyClass", group.get("kind"));
			}
		}
	}

	@Test
	@DisplayName("un axioma general no se le atribuye a nadie")
	void generalAxiomHasNoOwner(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Pizza", 100);

		// (Pizza and Picante) SubClassOf Comida: atribuirselo a Picante seria
		// arbitrario.
		List<Map<String, Object>> general = axiomsOf(usages, "");
		assertEquals(1, general.size(), usages.toString());
		assertEquals(null, axiomsOf(usages, iri("Picante")), usages.toString());
	}

	@Test
	@DisplayName("un individuo usado como objeto aparece bajo quien lo usa")
	void objectOfARelation(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Muzza", 100);

		// Margherita tiene Muzza: la relacion es de Margherita, y es un uso de
		// Muzza. Si el marco de un individuo incluyera las relaciones donde es
		// el objeto, esto desapareceria de sus usos.
		assertEquals(1, axiomsOf(usages, iri("Margherita")).size(), usages.toString());
	}

	@Test
	@DisplayName("una clase usada en una restriccion aparece bajo la clase que la usa")
	void usedInARestriction(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Carne", 100);

		List<Map<String, Object>> ofMeaty = axiomsOf(usages, iri("PizzaCarnosa"));
		assertEquals(1, ofMeaty.size(), usages.toString());
		assertTrue(String.valueOf(ofMeaty.get(0).get("manchesterIris")).contains("some"),
				usages.toString());
	}

	@Test
	@DisplayName("una equivalencia es de su operando con nombre, no de lo que tiene adentro")
	void equivalenceBelongsToItsNamedOperand(@TempDir Path dir) throws Exception {
		ProjectOntology p = pizzeria(dir);
		OWLOntology o = p.ontology();
		OWLDataFactory f = o.getOWLOntologyManager().getOWLDataFactory();
		OWLClass country = f.getOWLClass(IRI.create(iri("Pais")));
		OWLNamedIndividual america = f.getOWLNamedIndividual(IRI.create(iri("America")));
		OWLNamedIndividual italia = f.getOWLNamedIndividual(IRI.create(iri("Italia")));

		// Como en pizza: Country EquivalentTo DomainConcept and {America, ...}.
		// America ordena antes que Pais y tambien tiene nombre, pero esta adentro
		// de la expresion: el axioma es de Pais.
		o.getOWLOntologyManager().addAxiom(o, f.getOWLEquivalentClassesAxiom(country,
				f.getOWLObjectIntersectionOf(
						f.getOWLClass(IRI.create(iri("Comida"))),
						f.getOWLObjectOneOf(america, italia))));

		Map<String, Object> usages = usages(p, "Italia", 100);
		assertEquals(1, axiomsOf(usages, iri("Pais")).size(), usages.toString());
		assertEquals(null, axiomsOf(usages, iri("America")), usages.toString());
	}

	@Test
	@DisplayName("con tope se describen menos, pero el total va entero")
	void withLimit(@TempDir Path dir) throws Exception {
		Map<String, Object> usages = usages(pizzeria(dir), "Pizza", 2);

		assertEquals(4, usages.get("total"));
		assertEquals(Boolean.TRUE, usages.get("truncated"));
		int described = groups(usages).stream()
				.mapToInt(group -> ((List<?>) group.get("axioms")).size()).sum();
		assertEquals(2, described);
	}
}
