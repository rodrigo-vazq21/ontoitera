package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLDataFactory;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Un axioma dicho como sujeto, relacion y objeto, que es lo que muestra la auditoria.
 */
class AxiomPartsTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String EX = "http://example.org/pizza#";

	private static OWLDataFactory factory(ProjectOntology p) {
		return p.ontology().getOWLOntologyManager().getOWLDataFactory();
	}

	private static IRI iri(String name) {
		return IRI.create(EX + name);
	}

	@SuppressWarnings("unchecked")
	private static Map<String, Object> part(Map<String, Object> parts, String key) {
		return (Map<String, Object>) parts.get(key);
	}

	@SuppressWarnings("unchecked")
	private static List<Map<String, Object>> objects(Map<String, Object> parts) {
		return (List<Map<String, Object>>) parts.get("objects");
	}

	@Test
	@DisplayName("una subclase: las dos clases, cada una en su lado y con su tipo")
	void subclassAxiom(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLSubClassOfAxiom(f.getOWLClass(iri("Margherita")), f.getOWLClass(iri("Pizza")));

		Map<String, Object> parts = p.axiomParts(axiom);

		assertEquals(EX + "Margherita", part(parts, "subject").get("iri"));
		assertEquals("class", part(parts, "subject").get("entityKind"));
		assertEquals("subClassOf", part(parts, "relation").get("key"));
		assertEquals(EX + "Pizza", objects(parts).get(0).get("iri"));
	}

	@Test
	@DisplayName("una expresion anonima va como expresion, con su forma y sus IRIs")
	void anonymousExpression(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLEquivalentClassesAxiom(f.getOWLClass(iri("Margherita")),
				f.getOWLObjectUnionOf(f.getOWLClass(iri("Queso")), f.getOWLClass(iri("Tomate"))));

		Map<String, Object> parts = p.axiomParts(axiom);

		// La clase con nombre es el sujeto aunque la OWL API la ordene despues.
		assertEquals(EX + "Margherita", part(parts, "subject").get("iri"));
		assertEquals("equivalentTo", part(parts, "relation").get("key"));
		Map<String, Object> object = objects(parts).get(0);
		assertEquals("expression", object.get("kind"));
		assertEquals("ObjectUnionOf", object.get("exprType"));
		assertTrue(String.valueOf(object.get("text")).contains("<" + EX + "Queso>"), object.toString());
	}

	@Test
	@DisplayName("una anotacion: la propiedad es la relacion, y el literal lleva su idioma")
	void annotationAssertion(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLAnnotationAssertionAxiom(f.getRDFSLabel(), iri("Queso"),
				f.getOWLLiteral("Tempero", "pt"));

		Map<String, Object> parts = p.axiomParts(axiom);

		// La IRI del sujeto se resuelve a la clase, para mostrarla con su tipo.
		assertEquals("class", part(parts, "subject").get("entityKind"));
		assertEquals("annotation", part(parts, "relation").get("entityKind"));
		Map<String, Object> literal = objects(parts).get(0);
		assertEquals("literal", literal.get("kind"));
		assertEquals("Tempero", literal.get("value"));
		assertEquals("pt", literal.get("lang"));
	}

	@Test
	@DisplayName("tres clases disjuntas son una propiedad del conjunto, no una relacion")
	void disjointClassesAreASetProperty(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLDisjointClassesAxiom(f.getOWLClass(iri("Queso")),
				f.getOWLClass(iri("Tomate")), f.getOWLClass(iri("Carne")));

		Map<String, Object> parts = p.axiomParts(axiom);

		assertEquals("disjointAll", part(parts, "relation").get("key"));
		assertEquals(2, objects(parts).size());
	}

	@Test
	@DisplayName("una asercion negativa se marca, y su propiedad es la relacion")
	void negativeAssertion(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLNegativeObjectPropertyAssertionAxiom(
				f.getOWLObjectProperty(iri("tieneCobertura")),
				f.getOWLNamedIndividual(iri("miPizza")), f.getOWLNamedIndividual(iri("unQueso")));

		Map<String, Object> parts = p.axiomParts(axiom);

		assertEquals(true, parts.get("negated"));
		assertEquals("object", part(parts, "relation").get("entityKind"));
		assertEquals("individual", part(parts, "subject").get("entityKind"));
	}

	@Test
	@DisplayName("el diff lleva sujeto, relacion y objeto en cada axioma")
	void diffCarriesSubjectRelationObject(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		assertEquals("OK", p.addSubClassOf(EX + "Queso", EX + "Pizza"));

		JsonNode row = JSON.readTree(p.getPendingChangesJson(0)).get("added").get(0);

		assertEquals("subClassOf", row.get("sro").get("relation").get("key").asText());
		// Manchester valido, con su marco: copiado a Protege tiene que parsear.
		assertEquals("Class: <" + EX + "Queso> SubClassOf: <" + EX + "Pizza>",
				row.get("manchesterIris").asText());
	}

	@Test
	@DisplayName("una anotacion tambien va con el marco de su entidad")
	void annotationCarriesEntityFrame(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		OWLAxiom axiom = f.getOWLAnnotationAssertionAxiom(f.getRDFSLabel(), iri("Queso"),
				f.getOWLLiteral("Queijo", "pt"));

		String text = String.valueOf(p.describeAxiom(axiom).get("manchesterIris"));

		// Con las IRIs enteras, como todo lo que guarda la auditoria: el nombre
		// se resuelve al dibujar.
		assertTrue(text.startsWith("Class: <" + EX + "Queso> Annotations: "
				+ "<http://www.w3.org/2000/01/rdf-schema#label>"), text);
		assertTrue(text.endsWith("\"Queijo\"@pt"), text);
	}

	@Test
	@DisplayName("los nombres salen en el modo pedido, y con ellos los prefijos del documento")
	void namesFollowRenderingMode(@TempDir Path dir) throws Exception {
		ProjectOntology p = RefactorAndDatatypeTest.load(dir);
		OWLDataFactory f = factory(p);
		p.ontology().getOWLOntologyManager().addAxiom(p.ontology(), f.getOWLAnnotationAssertionAxiom(
				f.getRDFSLabel(), iri("Queso"), f.getOWLLiteral("Queijo", "pt")));

		String request = JSON.writeValueAsString(List.of(EX + "Queso", EX + "Tomate"));
		JsonNode response = JSON.readTree(p.getEntityNamesJson(request, TestJson.byLabel("pt")));

		assertEquals("Queijo", response.get("names").get(EX + "Queso").asText());
		// Sin etiqueta en ese idioma se llama como el final de su IRI, y eso la
		// pantalla lo sabe sin que se lo manden.
		assertFalse(response.get("names").has(EX + "Tomate"));
		assertEquals(EX, response.get("prefixes").get(":").asText());
	}
}
