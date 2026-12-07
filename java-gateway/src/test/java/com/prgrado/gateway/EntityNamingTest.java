package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Path;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Crear entidades al estilo OBO: un identificador y una etiqueta.
 */
class EntityNamingTest {

	private static final String OBO = "http://example.org/obo/";
	private static final ObjectMapper JSON = new ObjectMapper();

	/** Una ontologia con esas clases, cada una con su etiqueta sin idioma. */
	private ProjectOntology ontologyWith(Path dir, String ontologyIri, String... classes) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create(ontologyIri));
		for (String iri : classes) {
			m.addAxiom(o, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(iri))));
			m.addAxiom(o, f.getOWLAnnotationAssertionAxiom(
					f.getRDFSLabel(), IRI.create(iri), f.getOWLLiteral("termino")));
		}
		Path file = dir.resolve("n.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, new RDFXMLDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/**
	 * Una politica por identificador numerico en `OBO`, como la guarda Django.
	 *
	 * @param extras claves y valores que se pisan o se agregan.
	 */
	private static String policy(String prefix, int digits, String rangeStart, String rangeEnd,
			String... extras) throws Exception {
		Map<String, Object> data = new java.util.LinkedHashMap<>();
		data.put("mode", "id");
		data.put("iri_start", "specified");
		data.put("iri_base", "http://example.org/obo");
		data.put("separator", "/");
		data.put("id_kind", "numeric");
		data.put("id_prefix", prefix);
		data.put("id_digits", digits);
		data.put("range_start", rangeStart);
		data.put("range_end", rangeEnd);
		for (int i = 0; i < extras.length; i += 2) {
			data.put(extras[i], extras[i + 1]);
		}
		return JSON.writeValueAsString(data);
	}

	private static Map<String, Object> json(String text) throws Exception {
		return TestJson.object(text);
	}

	/** La politica con los numeros que Django ya entrego: clave, primero, ultimo, ... */
	private static String withIssued(String policy, Object... issued) throws Exception {
		Map<String, Object> data = json(policy);
		Map<String, Object> byKey = new java.util.LinkedHashMap<>();
		for (int i = 0; i < issued.length; i += 3) {
			byKey.put((String) issued[i], java.util.List.of(issued[i + 1], issued[i + 2]));
		}
		data.put("issued_ids", byKey);
		return JSON.writeValueAsString(data);
	}

	@Test
	@DisplayName("sugiere nombrar por identificador cuando la ontologia lo hace")
	void suggestsIdNaming(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0000001", OBO + "XX_0000002", OBO + "XX_0000010",
				"http://example.org/otra#Suelta");

		Map<String, Object> suggestion = json(p.suggestEntityNamingJson());
		assertEquals("id", suggestion.get("mode"));
		// La base y el separador aparte, como se configuran.
		assertEquals("specified", suggestion.get("iri_start"));
		assertEquals("http://example.org/obo", suggestion.get("iri_base"));
		assertEquals("/", suggestion.get("separator"));
		assertEquals("XX_", suggestion.get("id_prefix"));
		assertEquals(7, suggestion.get("id_digits"));
		// Las etiquetas no llevan idioma: las nuevas tampoco.
		assertEquals("", suggestion.get("label_lang"));
	}

	@Test
	@DisplayName("sugiere nombrar por nombre cuando la ontologia lo hace")
	void suggestsNameNaming(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/pizza",
				"http://example.org/pizza#Margherita", "http://example.org/pizza#Napoletana");

		Map<String, Object> suggestion = json(p.suggestEntityNamingJson());
		assertEquals("name", suggestion.get("mode"));
		assertEquals("ontology", suggestion.get("iri_start"));
		assertEquals("#", suggestion.get("separator"));
	}

	@Test
	@DisplayName("crea con el siguiente identificador y su etiqueta, en un solo cambio")
	void createsWithNextIdAndLabel(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0000001", OBO + "XX_0000010");

		Map<String, Object> created = json(p.createEntityWithId(
				"class", policy("XX_", 7, "", ""), "transporte de iones"));
		String iri = (String) created.get("iri");

		// Uno mas que el mayor, con los ceros de los demas.
		assertEquals(OBO + "XX_0000011", iri);
		assertTrue(p.getClasses().contains(iri));
		// La etiqueta con espacios, que por nombre no se podia escribir.
		assertEquals("transporte de iones", p.getEntityLabel(iri));
	}

	@Test
	@DisplayName("no reusa un numero libre del medio")
	void doesNotReuseGaps(@TempDir Path dir) throws Exception {
		// Del 2 al 9 estan libres, pero pudieron usarse y estar citados afuera.
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0000001", OBO + "XX_0000010");
		assertEquals(OBO + "XX_0000011",
				json(p.peekNextEntityIri(policy("XX_", 7, "", ""))).get("iri"));
	}

	@Test
	@DisplayName("el identificador es de la ontologia entera, no solo de las clases")
	void idsSpanTheWholeOntology(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		p.addObjectProperty(OBO + "XX_0000050");

		Map<String, Object> created = json(p.createEntityWithId(
				"individual", policy("XX_", 7, "", "", "label_lang", "es"), "un individuo"));
		assertEquals(OBO + "XX_0000051", created.get("iri"));
	}

	@Test
	@DisplayName("con rango, el siguiente se busca adentro y no en el de otro")
	void withRange(@TempDir Path dir) throws Exception {
		// Como en go-basic: el mayor en uso (7770088) es del rango de otro
		// editor. Con el rango propio, el siguiente sale del propio.
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0000001", OBO + "XX_5000005", OBO + "XX_7770088");

		assertEquals(OBO + "XX_5000006",
				json(p.peekNextEntityIri(policy("XX_", 7, "5000000", "5999999"))).get("iri"));
		// Un rango sin usar empieza por su primer numero.
		assertEquals(OBO + "XX_6000000",
				json(p.peekNextEntityIri(policy("XX_", 7, "6000000", "6999999"))).get("iri"));
		// Sin rango, el mayor + 1, aunque caiga en el de otro.
		assertEquals(OBO + "XX_7770089",
				json(p.peekNextEntityIri(policy("XX_", 7, "", ""))).get("iri"));
	}

	@Test
	@DisplayName("un rango agotado avisa en vez de salirse")
	void exhaustedRangeIsReported(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0000009", OBO + "XX_0000010");
		String result = p.createEntityWithId("class", policy("XX_", 7, "5", "10"), "x");
		assertTrue(result.startsWith("ERROR:"), result);
		assertFalse(p.hasPendingChanges());
		// Y un rango al reves se rechaza.
		assertTrue(p.peekNextEntityIri(policy("XX_", 7, "10", "5")).startsWith("ERROR:"));
	}

	@Test
	@DisplayName("un numero entregado no vuelve aunque se borre la entidad")
	void issuedNumberIsNeverReused(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000010");
		String policy = policy("XX_", 7, "", "");

		Map<String, Object> created = json(p.createEntityWithId("class", policy, "efimera"));
		assertEquals(OBO + "XX_0000011", created.get("iri"));
		assertEquals(OBO + "XX_||-", created.get("counter_key"));
		assertEquals(11, created.get("number"));
		assertEquals("OK", p.removeClass(OBO + "XX_0000011"));

		// Sin lo que guarda Django, el 11 volvia: quien lo tuviera citado
		// pasaba a apuntar a otra cosa.
		assertEquals(OBO + "XX_0000011", json(p.peekNextEntityIri(policy)).get("iri"));
		String withCounter = withIssued(policy, OBO + "XX_||-", 11, 11);
		assertEquals(OBO + "XX_0000012", json(p.peekNextEntityIri(withCounter)).get("iri"));
	}

	@Test
	@DisplayName("lo entregado con otro rango cuenta solo donde se solapa")
	void otherRangeCountsOnlyWhereItOverlaps(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		// Primero sin rango, con numeros altos, como quien empieza sobre go-basic.
		String issued = withIssued(policy("XX_", 7, "5000000", "5999999"),
				OBO + "XX_||-", 7770089, 7770100);

		// El rango propio no se da por agotado: esos numeros quedan arriba de el.
		assertEquals(OBO + "XX_5000000", json(p.peekNextEntityIri(issued)).get("iri"));

		// Pero lo que se entrego adentro del rango actual si cuenta, aunque
		// haya sido con un rango mas grande.
		String overlapping = withIssued(policy("XX_", 7, "1", "100"),
				OBO + "XX_||1-1000", 40, 60);
		assertEquals(OBO + "XX_0000061", json(p.peekNextEntityIri(overlapping)).get("iri"));
		// Si lo entregado pasa el final del rango actual, no queda ninguno libre.
		String exhausted = withIssued(policy("XX_", 7, "1", "100"),
				OBO + "XX_||1-1000", 40, 150);
		assertTrue(p.createEntityWithId("class", exhausted, "x").startsWith("ERROR:"));
		assertFalse(p.hasPendingChanges());

		// Y el de otro prefijo no se mezcla.
		String otherPrefix = withIssued(policy("XX_", 7, "", ""), OBO + "YY_||-", 1, 900);
		assertEquals(OBO + "XX_0000002", json(p.peekNextEntityIri(otherPrefix)).get("iri"));
	}

	@Test
	@DisplayName("un numero que ya usa una ontologia importada esta tomado")
	void importedNumbersAreTaken(@TempDir Path dir) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology imported = m.createOntology(IRI.create("http://example.org/obo/base.owl"));
		m.addAxiom(imported, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(OBO + "XX_0000040"))));
		try (FileOutputStream out = new FileOutputStream(dir.resolve("base.owl").toFile())) {
			m.saveOntology(imported, new RDFXMLDocumentFormat(), out);
		}
		OWLOntology own = m.createOntology(IRI.create("http://example.org/obo/xx.owl"));
		m.addAxiom(own, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(OBO + "XX_0000001"))));
		m.applyChange(new org.semanticweb.owlapi.model.AddImport(own,
				f.getOWLImportsDeclaration(IRI.create("http://example.org/obo/base.owl"))));
		Path file = dir.resolve("xx.owl");
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(own, new RDFXMLDocumentFormat(), out);
		}

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> null;
		assertTrue(p.loadOntology(file.toString(), dir.toString()).startsWith("OK:"));

		assertEquals(OBO + "XX_0000041",
				json(p.peekNextEntityIri(policy("XX_", 7, "", ""))).get("iri"));
	}

	@Test
	@DisplayName("una IRI que solo tiene anotaciones tambien esta tomada")
	void iriWithOnlyAnnotationsIsTaken(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		assertEquals("OK", p.addAnnotationAssertion(OBO + "XX_0000002",
				"http://www.w3.org/2000/01/rdf-schema#comment", "sin declarar"));

		assertEquals(OBO + "XX_0000003",
				json(p.peekNextEntityIri(policy("XX_", 7, "", ""))).get("iri"));
	}

	@Test
	@DisplayName("la clave de la serie sale sin buscar el siguiente")
	void seriesKeyWithoutSearching(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");

		Map<String, Object> series = json(p.entityCounterKeyJson(
				policy("XX_", 7, "5000000", "5999999", "id_suffix", "_v")));
		assertEquals(OBO + "XX_|_v|5000000-5999999", series.get("counter_key"));
		assertEquals(OBO + "XX_", series.get("begin"));
		assertEquals("_v", series.get("suffix"));

		// Con UUID o por nombre no hay serie.
		assertEquals("", json(p.entityCounterKeyJson(policy("XX_", 7, "", "", "id_kind", "uuid")))
				.get("counter_key"));
		assertEquals("", json(p.entityCounterKeyJson(policy("XX_", 7, "", "", "mode", "name")))
				.get("counter_key"));
	}

	@Test
	@DisplayName("ver el proximo no lo crea")
	void peekingDoesNotCreate(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		assertEquals(OBO + "XX_0000002", json(p.peekNextEntityIri(policy("XX_", 7, "", ""))).get("iri"));
		assertFalse(p.hasPendingChanges());
	}

	@Test
	@DisplayName("una politica que no sirve se rechaza antes de crear")
	void invalidPolicyIsRejected(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");

		assertTrue(p.createEntityWithId("class", policy("XX_", 7, "", "", "iri_base", "no-es-iri"), "x")
				.startsWith("ERROR:"));
		assertTrue(p.createEntityWithId("class", policy("XX_", 0, "", ""), "x").startsWith("ERROR:"));
		assertTrue(p.createEntityWithId("class", policy("X X", 7, "", ""), "x").startsWith("ERROR:"));
		assertTrue(p.createEntityWithId("class", policy("XX_", 7, "", ""), "  ").startsWith("ERROR:"));
		assertFalse(p.hasPendingChanges());
	}

	@Test
	@DisplayName("el separador reemplaza al que traiga el inicio")
	void separatorReplacesTheStartOne(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/pizza.owl#",
				"http://example.org/pizza.owl#Margherita");
		String byOntology = "{\"mode\":\"name\",\"iri_start\":\"ontology\",\"separator\":\"%s\"}";

		assertEquals("http://example.org/pizza.owl/",
				json(p.peekNextEntityIri(String.format(byOntology, "/"))).get("namespace"));
		assertEquals("http://example.org/pizza.owl#",
				json(p.peekNextEntityIri(String.format(byOntology, "#"))).get("namespace"));
		// Sin elegir, se respeta el que trae.
		assertEquals("http://example.org/pizza.owl#",
				json(p.peekNextEntityIri(String.format(byOntology, ""))).get("namespace"));
	}

	@Test
	@DisplayName("el sufijo va despues del numero y se tiene en cuenta al buscar el mayor")
	void suffixGoesAfterTheNumber(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl",
				OBO + "XX_0003_v", OBO + "XX_0009");

		assertEquals(OBO + "XX_0004_v",
				json(p.peekNextEntityIri(policy("XX_", 4, "", "", "id_suffix", "_v"))).get("iri"));
	}

	@Test
	@DisplayName("con UUID cada entidad tiene un identificador unico al azar")
	void uuid(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		String withUuid = policy("T_", 7, "", "", "id_kind", "uuid");

		String first = (String) json(p.createEntityWithId("class", withUuid, "una")).get("iri");
		String second = (String) json(p.createEntityWithId("class", withUuid, "otra")).get("iri");
		assertTrue(first.matches(java.util.regex.Pattern.quote(OBO + "T_") + "[0-9a-f-]{36}"), first);
		assertFalse(first.equals(second));
	}

	@Test
	@DisplayName("la etiqueta puede ir en otra propiedad y con idioma")
	void labelInAnotherPropertyWithLanguage(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		String prefLabel = "http://www.w3.org/2004/02/skos/core#prefLabel";

		String iri = (String) json(p.createEntityWithId("class",
				policy("XX_", 7, "", "", "label_property", prefLabel, "label_lang", "es"),
				"transporte")).get("iri");

		boolean found = p.ontology().getAnnotationAssertionAxioms(IRI.create(iri)).stream()
				.anyMatch(a -> a.getProperty().getIRI().toString().equals(prefLabel)
						&& a.getValue().asLiteral().get().getLang().equals("es"));
		assertTrue(found);
	}

	@Test
	@DisplayName("una ontologia sin IRI empieza con una generada, propia del proyecto")
	void anonymousOntologyStartsWithAGeneratedIri(@TempDir Path dir) throws Exception {
		ProjectOntology p = ontologyWith(dir, "http://example.org/obo/xx.owl", OBO + "XX_0000001");
		p.setProjectId(7);
		assertEquals("OK", p.setOntologyId("", ""));

		assertEquals("urn:ontoitera:project:7#",
				json(p.peekNextEntityIri("{\"iri_start\":\"ontology\"}")).get("namespace"));

		// Con una IRI especificada manda esa, aunque la ontologia sea anonima.
		assertEquals("http://example.org/base#", json(p.peekNextEntityIri(
				"{\"iri_start\":\"specified\",\"iri_base\":\"http://example.org/base\"}")).get("namespace"));
	}
}
