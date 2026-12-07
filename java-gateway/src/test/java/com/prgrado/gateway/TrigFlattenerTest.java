package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Set;
import java.util.stream.Collectors;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLOntology;

/** El TriG de la API aplanado a Turtle, sin el parser TriG de rdf4j. */
class TrigFlattenerTest {

	private static final String PREFIXES =
			"@prefix ex: <http://example.org/> .\n"
			+ "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n";

	private static OWLOntology turtle(String text) throws Exception {
		return OWLManager.createOWLOntologyManager().loadOntologyFromOntologyDocument(
				new StringDocumentSource(text, IRI.create("urn:test:doc"), new TurtleDocumentFormat(), null));
	}

	/** Los axiomas que no nombran nodos en blanco (esos cambian de id en cada carga). */
	private static Set<OWLAxiom> named(OWLOntology ontology) {
		return ontology.getAxioms().stream()
				.filter(axiom -> !axiom.anonymousIndividuals().findAny().isPresent())
				.collect(Collectors.toSet());
	}

	@Test
	@DisplayName("junta los grafos con nombre y deja los mismos triples")
	void sameTriples() throws Exception {
		String trig = PREFIXES
				+ "ex:a ex:p \"con { llaves } y # numeral\" .\n"
				+ "<urn:g1> { ex:b ex:p ex:c }\n"
				+ "GRAPH ex:g2 { ex:d ex:p \"\"\"dos\nlineas } \" \"\"\" ; ex:q 1.5 . }\n"
				+ "{ ex:e ex:p [ ex:q ex:f ] }\n"
				+ "[] { ex:k ex:p 'simple {' . }\n"
				+ "_:g3 { ex:m ex:p ex:n }\n"
				+ "[ ex:r ex:s ] .\n";
		String expected = PREFIXES
				+ "ex:a ex:p \"con { llaves } y # numeral\" .\n"
				+ "ex:b ex:p ex:c .\n"
				+ "ex:d ex:p \"\"\"dos\nlineas } \" \"\"\" ; ex:q 1.5 .\n"
				+ "ex:e ex:p [ ex:q ex:f ] .\n"
				+ "ex:k ex:p 'simple {' .\n"
				+ "ex:m ex:p ex:n .\n"
				+ "[ ex:r ex:s ] .\n";

		OWLOntology flattened = turtle(TrigFlattener.flatten(trig));
		OWLOntology reference = turtle(expected);

		assertEquals(named(reference), named(flattened));
		assertEquals(reference.getAxiomCount(), flattened.getAxiomCount());
	}

	@Test
	@DisplayName("un [ ... ] . suelto no le agrega triples a la sentencia anterior")
	void looseAxiomAnnotation() throws Exception {
		String trig = PREFIXES
				+ "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .\n"
				+ "ex:Pizza a owl:Class .\n"
				+ "ex:Pizza skos:broadMatch <http://example.org/x/1.2.3> .\n"
				+ "[ a owl:Axiom ;\n"
				+ "  owl:annotatedSource ex:Pizza ;\n"
				+ "  owl:annotatedProperty skos:broadMatch ;\n"
				+ "  owl:annotatedTarget <http://example.org/x/1.2.3> ;\n"
				+ "  ex:nota \"de la API\" ] .\n"
				+ "<urn:doc:1> { ex:margherita a ex:Pizza }\n";

		OWLOntology ontology = turtle(TrigFlattener.flatten(trig));

		IRI pizza = IRI.create("http://example.org/Pizza");
		Set<OWLAnnotationAssertionAxiom> broad = ontology.getAnnotationAssertionAxioms(pizza);
		assertEquals(1, broad.size(), "un solo broadMatch, sin el nodo en blanco vacio de rdf4j");
		// Se compara con la IRI y no con isAnonymous(): en la OWL API 5 una IRI también contesta true.
		assertEquals(IRI.create("http://example.org/x/1.2.3"), broad.iterator().next().getValue());
	}

	@Test
	@DisplayName("PREFIX y BASE al estilo SPARQL quedan como @prefix y @base")
	void sparqlDirectives() throws Exception {
		String trig = "PREFIX ex: <http://example.org/>\nbase <http://example.org/b/>\n"
				+ "{ ex:a ex:p <c> }\n";

		String flattened = TrigFlattener.flatten(trig);

		// La IRI de la directiva no se toma por la etiqueta del grafo.
		assertTrue(flattened.contains("@prefix ex: <http://example.org/> ."), flattened);
		assertTrue(flattened.contains("@base <http://example.org/b/> ."), flattened);
		OWLOntology ontology = turtle(flattened);
		assertTrue(ontology.getAxioms().toString().contains("http://example.org/b/c"),
				ontology.getAxioms().toString());
	}

	@Test
	@DisplayName("un literal de muchos KB no desborda la pila")
	void longLiteral() throws Exception {
		String longText = "x { y } ".repeat(50_000);
		String trig = PREFIXES + "<urn:g> { ex:a ex:p \"\"\"" + longText + "\"\"\" }\n";

		String flattened = TrigFlattener.flatten(trig);

		assertTrue(flattened.contains(longText));
		assertFalse(flattened.contains("<urn:g>"));
	}

	@Test
	@DisplayName("llaves o corchetes que no cierran son un error, no un Turtle a medias")
	void malformed() {
		assertThrows(TrigFlattener.TrigSyntaxException.class,
				() -> TrigFlattener.flatten(PREFIXES + "<urn:g> { ex:a ex:p ex:b .\n"));
		assertThrows(TrigFlattener.TrigSyntaxException.class,
				() -> TrigFlattener.flatten(PREFIXES + "ex:a ex:p ex:b . }\n"));
		assertThrows(TrigFlattener.TrigSyntaxException.class,
				() -> TrigFlattener.flatten(PREFIXES + "<urn:g> { <urn:h> { ex:a ex:p ex:b } }\n"));
		assertThrows(TrigFlattener.TrigSyntaxException.class,
				() -> TrigFlattener.flatten(PREFIXES + "ex:a ex:p \"sin cerrar .\n"));
	}
}
