package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLLiteral;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Lo que faltaba respecto de Protege en las propiedades y los valores: las
 * propiedades de anotacion como entidades, los valores con tipo y las
 * cadenas de propiedades.
 */
class PropertyKindsTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String EX = "http://example.org/familia#";
	private static final String XSD = "http://www.w3.org/2001/XMLSchema#";

	/** Una ontologia chica, con propiedades de los tres tipos y un individuo. */
	static ProjectOntology load(Path dir) throws Exception {
		Path file = dir.resolve("familia.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + EX + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"@prefix xsd: <" + XSD + "> .",
				"<http://example.org/familia> a owl:Ontology .",
				":Persona a owl:Class .",
				":sinonimo a owl:AnnotationProperty .",
				":sinonimoExacto a owl:AnnotationProperty ; rdfs:subPropertyOf :sinonimo .",
				":Persona :sinonimoExacto \"humano\" .",
				":sinonimo rdfs:label \"sinónimo\" .",
				":tieneMadre a owl:ObjectProperty .",
				":tieneHermano a owl:ObjectProperty .",
				":tieneTia a owl:ObjectProperty .",
				":tieneTia owl:propertyChainAxiom ( :tieneMadre :tieneHermano ) .",
				":edad a owl:DatatypeProperty ; rdfs:range xsd:integer .",
				":apodo a owl:DatatypeProperty .",
				":ana a owl:NamedIndividual .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/** Los valores de datos de ana, como los ve el panel. */
	static JsonNode dataValues(ProjectOntology p) throws Exception {
		return JSON.readTree(OntologyJson.individualDetails(p, EX + "ana"))
				.get("data_property_assertions");
	}

	// ---- Propiedades de anotacion ------------------------------------------

	@Test
	@DisplayName("las propiedades de anotacion se listan con su jerarquia")
	void annotationPropertiesListedWithHierarchy(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode section = JSON.readTree(p.getPropertiesJson(null));

		List<String> annotationProperties = TestJson.stringList(section.get("annotation_properties"));
		assertTrue(annotationProperties.contains(EX + "sinonimo"), annotationProperties.toString());
		assertTrue(annotationProperties.contains(EX + "sinonimoExacto"), annotationProperties.toString());
		// Las nueve de OWL 2 estan aunque la ontologia no las use, como en Protege.
		assertTrue(annotationProperties.contains("http://www.w3.org/2002/07/owl#backwardCompatibleWith"),
				annotationProperties.toString());
		assertTrue(annotationProperties.contains("http://www.w3.org/2000/01/rdf-schema#isDefinedBy"),
				annotationProperties.toString());

		boolean isChild = false;
		for (JsonNode row : section.get("subproperty_relations")) {
			isChild |= (EX + "sinonimoExacto").equals(row.get("sub").asText())
					&& (EX + "sinonimo").equals(row.get("super").asText());
		}
		assertTrue(isChild, section.get("subproperty_relations").toString());
	}

	@Test
	@DisplayName("el panel de una de anotacion trae sus anotaciones, su padre, dominio y rango")
	void annotationPropertyPanel(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addAnnotationPropertyDomain(EX + "sinonimo", EX + "Persona"));
		assertEquals("OK", p.addAnnotationPropertyRange(EX + "sinonimo", XSD + "string"));

		JsonNode parent = JSON.readTree(OntologyJson.propertyDetails(p, EX + "sinonimo", "annotation"));
		assertEquals("annotation", parent.get("kind").asText());
		assertEquals("sinónimo", parent.get("annotations").get(0).get("value").asText());
		assertEquals(EX + "Persona", parent.get("domains").get(0).get("value").asText());
		assertEquals(XSD + "string", parent.get("ranges").get(0).get("value").asText());
		assertTrue(parent.get("characteristics").isEmpty());

		JsonNode child = JSON.readTree(OntologyJson.propertyDetails(p, EX + "sinonimoExacto", "annotation"));
		assertEquals(EX + "sinonimo", child.get("super_properties").get(0).get("value").asText());
		assertTrue(child.get("super_properties").get(0).get("removable").asBoolean());
	}

	@Test
	@DisplayName("la jerarquia de anotacion se agrega y se quita, y no admite ciclos de uno")
	void annotationHierarchy(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.removeSubAnnotationPropertyOf(EX + "sinonimoExacto", EX + "sinonimo"));
		assertTrue(p.getSubAnnotationPropertyRelations().isEmpty());
		assertTrue(p.removeSubAnnotationPropertyOf(EX + "sinonimoExacto", EX + "sinonimo")
				.startsWith("ERROR:"));
		assertTrue(p.addSubAnnotationPropertyOf(EX + "sinonimo", EX + "sinonimo").startsWith("ERROR:"));
		assertEquals("OK", p.addSubAnnotationPropertyOf(EX + "sinonimoExacto", EX + "sinonimo"));
		assertEquals(List.of(EX + "sinonimoExacto||" + EX + "sinonimo"),
				p.getSubAnnotationPropertyRelations());
	}

	@Test
	@DisplayName("eliminar una de anotacion se lleva sus usos y lo que se dice de ella")
	void deletingAnnotationProperty(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.removeAnnotationProperty(EX + "sinonimo"));
		assertFalse(p.getAnnotationProperties().contains(EX + "sinonimo"));
		// Su etiqueta tiene a la propiedad de sujeto: no esta en la firma.
		assertTrue(p.ontology().getAnnotationAssertionAxioms(IRI.create(EX + "sinonimo")).isEmpty());
		// Y la jerarquia que la nombraba.
		assertTrue(p.getSubAnnotationPropertyRelations().isEmpty());

		assertTrue(p.removeAnnotationProperty("http://www.w3.org/2000/01/rdf-schema#label")
				.startsWith("ERROR:"));
	}

	// ---- Valores con tipo --------------------------------------------------

	@Test
	@DisplayName("un valor sin tipo toma el rango de la propiedad")
	void untypedValueTakesTheRange(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "edad", "30"));
		JsonNode row = dataValues(p).get(0);
		assertEquals("30", row.get("value").asText());
		assertEquals(XSD + "integer", row.get("datatype").asText());
	}

	@Test
	@DisplayName("un valor que no es de su tipo se rechaza")
	void wrongTypedValueIsRejected(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		String error = p.addDataPropertyAssertion(EX + "ana", EX + "edad", "treinta");
		assertTrue(error.startsWith("ERROR:") && error.contains("xsd:integer"), error);
		assertTrue(p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "2024-13-01", XSD + "date", "")
				.startsWith("ERROR:"));
		assertFalse(p.hasPendingChanges());
	}

	@Test
	@DisplayName("se puede elegir otro tipo, o un texto con idioma")
	void chosenTypeOrLanguage(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "true", XSD + "boolean", ""));
		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "Anita", "", "es"));

		JsonNode rows = dataValues(p);
		boolean foundBoolean = false;
		boolean foundLanguage = false;
		for (JsonNode row : rows) {
			foundBoolean |= row.get("datatype").asText().equals(XSD + "boolean");
			foundLanguage |= row.get("value").asText().equals("Anita") && row.get("lang").asText().equals("es");
		}
		assertTrue(foundBoolean && foundLanguage, rows.toString());
		// Un texto con idioma sin idioma no tiene sentido.
		assertTrue(p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "x",
				"http://www.w3.org/1999/02/22-rdf-syntax-ns#langString", "").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("con el tipo se quita exactamente ese valor, aunque otro tenga el mismo texto")
	void removesOnlyThatTypedValue(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "1", XSD + "integer", ""));
		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "apodo", "1", XSD + "string", ""));

		assertEquals("OK", p.removeDataPropertyAssertion(EX + "ana", EX + "apodo", "1", XSD + "string", ""));
		JsonNode rows = dataValues(p);
		assertEquals(1, rows.size());
		assertEquals(XSD + "integer", rows.get(0).get("datatype").asText());
	}

	@Test
	@DisplayName("un valor negado tambien lleva tipo")
	void negatedValueHasType(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addNegativeDataPropertyAssertion(EX + "ana", EX + "edad", "40"));

		JsonNode row = JSON.readTree(OntologyJson.individualDetails(p, EX + "ana"))
				.get("negative_data_property_assertions").get(0);
		assertEquals(XSD + "integer", row.get("datatype").asText());
		OWLLiteral literal = p.ontology().getAxioms(
				org.semanticweb.owlapi.model.AxiomType.NEGATIVE_DATA_PROPERTY_ASSERTION)
				.iterator().next().getObject();
		assertTrue(literal.isInteger());
	}

	// ---- Cadenas -----------------------------------------------------------

	@Test
	@DisplayName("el panel de la propiedad muestra sus cadenas, en orden")
	void panelShowsChains(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode aunt = JSON.readTree(OntologyJson.propertyDetails(p, EX + "tieneTia", "object"));

		JsonNode chain = aunt.get("property_chains").get(0);
		assertEquals(List.of(EX + "tieneMadre", EX + "tieneHermano"),
				TestJson.stringList(chain.get("chain")));
		assertTrue(chain.get("removable").asBoolean());
		// Las de datos no tienen cadenas.
		assertTrue(JSON.readTree(OntologyJson.propertyDetails(p, EX + "edad", "data"))
				.get("property_chains").isEmpty());
	}

	@Test
	@DisplayName("una cadena se agrega y se quita, y necesita al menos dos eslabones")
	void chainIsAddedAndRemoved(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.removeSubPropertyChain(List.of(EX + "tieneMadre", EX + "tieneHermano"),
				EX + "tieneTia"));
		assertTrue(p.getPropertyChains(EX + "tieneTia").isEmpty());
		assertTrue(p.addSubPropertyChain(List.of(EX + "tieneMadre"), EX + "tieneTia").startsWith("ERROR:"));
		assertEquals("OK", p.addSubPropertyChain(List.of(EX + "tieneHermano", EX + "tieneMadre"),
				EX + "tieneTia"));
		List<Map<String, Object>> chains = p.getPropertyChains(EX + "tieneTia");
		assertEquals(List.of(EX + "tieneHermano", EX + "tieneMadre"), chains.get(0).get("chain"));
	}

	@Test
	@DisplayName("la ficha cuenta cada tipo de axioma con los nombres que usa la pantalla")
	void countByAxiomType(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addAnnotationPropertyRange(EX + "sinonimo", XSD + "string"));
		JsonNode byType = JSON.readTree(p.getOntologyOverviewJson()).get("axioms_by_type");

		// Si la OWL API nombrara distinto alguno, la pantalla lo mostraria en cero.
		for (String type : List.of("SubClassOf", "EquivalentClasses", "DisjointClasses", "DisjointUnion", "HasKey", "SubObjectPropertyOf", "EquivalentObjectProperties", "InverseObjectProperties", "DisjointObjectProperties", "ObjectPropertyDomain", "ObjectPropertyRange", "SubPropertyChainOf", "FunctionalObjectProperty", "InverseFunctionalObjectProperty", "TransitiveObjectProperty", "SymmetricObjectProperty", "AsymmetricObjectProperty", "ReflexiveObjectProperty", "IrreflexiveObjectProperty", "SubDataPropertyOf", "EquivalentDataProperties", "DisjointDataProperties", "DataPropertyDomain", "DataPropertyRange", "FunctionalDataProperty", "DatatypeDefinition", "ClassAssertion", "ObjectPropertyAssertion", "DataPropertyAssertion", "NegativeObjectPropertyAssertion", "NegativeDataPropertyAssertion", "SameIndividual", "DifferentIndividuals", "AnnotationAssertion", "SubAnnotationPropertyOf", "AnnotationPropertyDomain", "AnnotationPropertyRangeOf")) {
			assertTrue(byType.has(type), type);
		}
		assertEquals(1, byType.get("AnnotationPropertyRangeOf").asInt());
		assertEquals(1, byType.get("SubPropertyChainOf").asInt());
		assertEquals(1, byType.get("SubAnnotationPropertyOf").asInt());
	}
}
