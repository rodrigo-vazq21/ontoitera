package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Los numeros de la ficha de la ontologia contra lo que listan las pestanias.
 *
 * Cada numero, con lo que la ficha dice aparte (importadas, del estandar,
 * obsoletas), tiene que dar lo que muestra su pestania. Antes la ficha decia
 * "5 tipos de datos" y la pestania "ninguno propio": los cinco eran de XSD y RDF.
 */
class OntologyOverviewTest {

	private static final ObjectMapper JSON = new ObjectMapper();

	/** Lo que la ficha dice aparte de un tipo de entidad; 0 si no dice nada. */
	private static int extra(JsonNode overview, String key, String kind) {
		return overview.get("entity_extras").path(key).path(kind).asInt(0);
	}

	/**
	 * Comprueba que cada numero de la ficha cierre con su pestania.
	 *
	 * @param p el proyecto cargado.
	 * @return la ficha, para mirar los numeros sueltos.
	 */
	private static JsonNode overviewMatchingTabs(ProjectOntology p) throws Exception {
		JsonNode overview = JSON.readTree(p.getOntologyOverviewJson());
		JsonNode counts = overview.get("entity_counts");
		JsonNode tree = JSON.readTree(p.getCoreJson(null));
		JsonNode properties = JSON.readTree(p.getPropertiesJson(null));
		JsonNode individuals = JSON.readTree(p.getIndividualsJson(null));

		// El arbol deja afuera las obsoletas y dice cuantas.
		assertEquals(tree.get("classes").size(),
				counts.get("classes").asInt() + extra(overview, "classes", "imported")
						- extra(overview, "classes", "deprecated"),
				"clases");
		assertEquals(tree.get("deprecated_classes").asInt(), extra(overview, "classes", "deprecated"));

		assertEquals(properties.get("object_properties").size(),
				counts.get("object_properties").asInt() + extra(overview, "object_properties", "imported"),
				"propiedades de objeto");
		assertEquals(properties.get("data_properties").size(),
				counts.get("data_properties").asInt() + extra(overview, "data_properties", "imported"),
				"propiedades de datos");
		assertEquals(properties.get("annotation_properties").size(),
				counts.get("annotation_properties").asInt()
						+ extra(overview, "annotation_properties", "imported")
						+ extra(overview, "annotation_properties", "standard"),
				"propiedades de anotacion");
		assertEquals(individuals.get("individuals").size(),
				counts.get("individuals").asInt() + extra(overview, "individuals", "imported"),
				"individuos");
		assertEquals(properties.get("datatypes").size(),
				counts.get("datatypes").asInt()
						+ extra(overview, "datatypes", "imported")
						+ extra(overview, "datatypes", "standard"),
				"tipos de datos");
		return overview;
	}

	@Test
	@DisplayName("lo del estandar que la ontologia usa no se cuenta como propio")
	void standardVocabularyIsCountedApart(@TempDir Path dir) throws Exception {
		JsonNode overview = overviewMatchingTabs(PropertyKindsTest.load(dir));

		// Usa xsd:integer, que es del estandar: ningun tipo de dato propio.
		assertEquals(0, overview.get("entity_counts").get("datatypes").asInt());
		assertTrue(extra(overview, "datatypes", "standard") > 0, overview.toString());
		// sinonimo y sinonimoExacto; rdfs:label, que tambien usa, no.
		assertEquals(2, overview.get("entity_counts").get("annotation_properties").asInt());
		assertEquals(9, extra(overview, "annotation_properties", "standard"));
	}

	@Test
	@DisplayName("lo importado va aparte y suma lo que lista la pestania")
	void importedEntitiesAreCountedApart(@TempDir Path dir) throws Exception {
		JsonNode overview = overviewMatchingTabs(ImportsTest.projectWithImport(dir, true));

		// Pizza y Comida, que la activa menciona; Cosa, solo del import.
		assertEquals(2, overview.get("entity_counts").get("classes").asInt());
		assertEquals(1, extra(overview, "classes", "imported"));
	}

	@Test
	@DisplayName("las obsoletas, las predefinidas y un tipo propio cierran con sus listas")
	void deprecatedBuiltinsAndOwnDatatypes(@TempDir Path dir) throws Exception {
		Path file = dir.resolve("vieja.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <http://example.org/vieja#> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .",
				"<http://example.org/vieja> a owl:Ontology .",
				":Actual a owl:Class .",
				":Vieja a owl:Class ; owl:deprecated true .",
				":relacion a owl:ObjectProperty ; rdfs:subPropertyOf owl:topObjectProperty .",
				":edadAdulta a rdfs:Datatype ; owl:equivalentClass [ a rdfs:Datatype ;",
				"    owl:onDatatype xsd:integer ;",
				"    owl:withRestrictions ( [ xsd:minInclusive 18 ] ) ] .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));

		JsonNode overview = overviewMatchingTabs(p);
		JsonNode counts = overview.get("entity_counts");

		// Las dos clases son de la ontologia; el arbol muestra una.
		assertEquals(2, counts.get("classes").asInt());
		assertEquals(1, extra(overview, "classes", "deprecated"));
		// owl:topObjectProperty es predefinida: ni la ficha ni la lista la cuentan.
		assertEquals(1, counts.get("object_properties").asInt());
		// El tipo propio si; xsd:integer, que lo define, no.
		assertEquals(1, counts.get("datatypes").asInt());
	}
}
