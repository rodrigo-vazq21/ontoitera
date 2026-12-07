package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Propiedades de datos cuyo rango no es un tipo con nombre.
 *
 * OWL permite que el rango sea una expresión: una restricción como
 * `xsd:decimal[>= 0, <= 100]`, que Protégé arma para una nota o un porcentaje,
 * o una enumeración. El listado de propiedades convertía el rango a un tipo
 * con nombre sin comprobarlo, y con una restricción fallaba la pestaña entera.
 */
class RestrictedDataRangeTest {

	private static final ObjectMapper JSON = new ObjectMapper();

	private static final String NS = "http://example.org/universidad#";
	private static final String XSD = "http://www.w3.org/2001/XMLSchema#";

	/** Una nota entre 0 y 100, un color de una lista y una edad entera. */
	private static final String ONTOLOGY = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
			     xmlns:xsd="http://www.w3.org/2001/XMLSchema#"
			     xml:base="http://example.org/universidad">
			    <owl:Ontology rdf:about="http://example.org/universidad"/>
			    <owl:DatatypeProperty rdf:about="http://example.org/universidad#nota">
			        <rdfs:range>
			            <rdfs:Datatype>
			                <owl:onDatatype rdf:resource="http://www.w3.org/2001/XMLSchema#decimal"/>
			                <owl:withRestrictions rdf:parseType="Collection">
			                    <rdf:Description>
			                        <xsd:minInclusive rdf:datatype="http://www.w3.org/2001/XMLSchema#decimal">0</xsd:minInclusive>
			                    </rdf:Description>
			                    <rdf:Description>
			                        <xsd:maxInclusive rdf:datatype="http://www.w3.org/2001/XMLSchema#decimal">100</xsd:maxInclusive>
			                    </rdf:Description>
			                </owl:withRestrictions>
			            </rdfs:Datatype>
			        </rdfs:range>
			    </owl:DatatypeProperty>
			    <owl:DatatypeProperty rdf:about="http://example.org/universidad#color">
			        <rdfs:range>
			            <rdfs:Datatype>
			                <owl:oneOf>
			                    <rdf:Description>
			                        <rdf:first>rojo</rdf:first>
			                        <rdf:rest>
			                            <rdf:Description>
			                                <rdf:first>verde</rdf:first>
			                                <rdf:rest rdf:resource="http://www.w3.org/1999/02/22-rdf-syntax-ns#nil"/>
			                            </rdf:Description>
			                        </rdf:rest>
			                    </rdf:Description>
			                </owl:oneOf>
			            </rdfs:Datatype>
			        </rdfs:range>
			    </owl:DatatypeProperty>
			    <owl:DatatypeProperty rdf:about="http://example.org/universidad#edad">
			        <rdfs:range rdf:resource="http://www.w3.org/2001/XMLSchema#integer"/>
			    </owl:DatatypeProperty>
			</rdf:RDF>
			""";

	private static ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("universidad.owl");
		Files.writeString(file, ONTOLOGY);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	@Test
	@DisplayName("de una restriccion el rango es el tipo que restringe, y de una enumeracion no hay")
	void detailUsesTheRestrictedDatatype(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		assertEquals(
				List.of(
						NS + "color||||||",
						NS + "edad||||" + XSD + "integer||",
						NS + "nota||||" + XSD + "decimal||"),
				ontology.getDataPropertiesDetail());

		assertEquals(XSD + "decimal", ontology.getDataPropertyRange(NS + "nota"));
		assertEquals("", ontology.getDataPropertyRange(NS + "color"));
		assertEquals(XSD + "integer", ontology.getDataPropertyRange(NS + "edad"));
	}

	@Test
	@DisplayName("la pestania de propiedades se arma con los rangos que determinan un tipo")
	void propertiesTabLoads(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		JsonNode properties = JSON.readTree(ontology.getPropertiesJson(null));

		assertEquals(3, properties.get("data_properties").size());
		JsonNode ranges = properties.get("data_property_ranges");
		assertEquals(XSD + "decimal", ranges.get(NS + "nota").asText());
		assertEquals(XSD + "integer", ranges.get(NS + "edad").asText());
		assertFalse(ranges.has(NS + "color"));
	}

	@Test
	@DisplayName("en la pestania de axiomas un rango con restriccion se edita en Manchester")
	void restrictedRangeAxiomGoesToManchester(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);

		List<Map<String, Object>> ranges = ontology.getAxiomEntries("", "").stream()
				.filter(row -> "DataPropertyRange".equals(row.get("typeId")))
				.toList();
		assertEquals(3, ranges.size());

		for (Map<String, Object> row : ranges) {
			String manchester = String.valueOf(row.get("manchester"));
			String expected = manchester.contains("edad") ? "structured" : "manchester";
			assertEquals(expected, row.get("editor"), manchester);
		}
	}
}
