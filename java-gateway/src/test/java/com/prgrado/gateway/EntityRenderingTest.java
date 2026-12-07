package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
 * "Mostrar como": los cuatro modos de Protégé y sus reglas.
 *
 * La ontología tiene lo que vuelve difícil nombrar: una clase traducida, una
 * con etiqueta sin idioma, una con solo `skos:prefLabel`, un valor con saltos
 * de línea, un espacio de nombres con dos prefijos, otro sin ninguno, y una
 * IRI con un espacio escapado.
 */
class EntityRenderingTest {

	private static final ObjectMapper JSON = new ObjectMapper();

	private static final String EX = "http://example.org/pizza#";
	private static final String MEATS = "http://example.org/carnes/";
	private static final String UNPREFIXED = "http://otro.org/sin/prefijo#Cosa";
	private static final String SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel";

	private static ProjectOntology load(Path dir) throws Exception {
		Path file = dir.resolve("pizza.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + EX + "> .",
				"@prefix pizza: <" + EX + "> .",
				"@prefix carnes: <" + MEATS + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"@prefix skos: <http://www.w3.org/2004/02/skos/core#> .",
				"<http://example.org/pizza> a owl:Ontology ; rdfs:label \"Universidad\"@es , \"University\"@en .",
				":Pizza a owl:Class ; rdfs:label \"Pizza\"@en , \"Piza\"@pt , \"Pizza sin marca\" ;",
				"  skos:prefLabel \"Pizza preferida\"@es .",
				":Queso a owl:Class ; skos:prefLabel \"Queijo\"@pt .",
				":Tomate a owl:Class .",
				":Larga a owl:Class ; rdfs:label \"una\\n  definicion   larga\"@es .",
				"carnes:Jamon a owl:Class ; rdfs:label \"Jamon serrano\"@es .",
				"<" + UNPREFIXED + "> a owl:Class ; rdfs:label \"Cosa\"@es .",
				"<" + EX + "Patata%20Frita> a owl:Class .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	/** Varias propiedades, cada una con sus idiomas. */
	private static String annotations(String mode, Object... propertyThenLanguages) throws Exception {
		List<Map<String, Object>> rows = new java.util.ArrayList<>();
		for (int i = 0; i < propertyThenLanguages.length; i += 2) {
			rows.add(Map.of("iri", propertyThenLanguages[i], "languages", propertyThenLanguages[i + 1]));
		}
		return JSON.writeValueAsString(Map.of("mode", mode, "annotations", rows));
	}

	@Test
	@DisplayName("el encabezado usa el rdfs:label de la ontologia")
	void ontologyLabel(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("Universidad", p.rendering(null).ontologyLabel());
		assertEquals("Universidad", JSON.readTree(p.getCoreJson(null)).get("ontology_label").asText());
	}

	@Test
	@DisplayName("las palabras de Manchester que van entre comillas son las mismas que en el frontend")
	void keywordsMatchTheFrontend() throws Exception {
		Path frontend = Path.of("..", "frontend", "src", "projects", "manchester.ts");
		// Sin el frontend al lado —el gateway compilado solo— no hay con que comparar.
		org.junit.jupiter.api.Assumptions.assumeTrue(Files.exists(frontend), "sin el frontend al lado");
		String source = Files.readString(frontend);
		java.util.regex.Matcher list = java.util.regex.Pattern
				.compile("MANCHESTER_KEYWORDS = \\[(.*?)\\]", java.util.regex.Pattern.DOTALL)
				.matcher(source);
		assertTrue(list.find(), "no se encontro MANCHESTER_KEYWORDS en " + frontend);
		java.util.Set<String> keywords = new java.util.HashSet<>();
		java.util.regex.Matcher word = java.util.regex.Pattern.compile("\"([^\"]+)\"").matcher(list.group(1));
		while (word.find()) {
			keywords.add(word.group(1));
		}

		assertEquals(keywords, EntityRendering.MANCHESTER_KEYWORDS);
	}

	@Test
	@DisplayName("el nombre corto es el final de la IRI, decodificado, y owl:Thing es owl:Thing")
	void shortNameIsTheIriEnd(@TempDir Path dir) throws Exception {
		EntityRendering r = load(dir).rendering(null);

		assertEquals("Pizza", r.nameOf(EX + "Pizza"));
		assertEquals("Patata Frita", r.nameOf(EX + "Patata%20Frita"));
		assertEquals("owl:Thing", r.nameOf("http://www.w3.org/2002/07/owl#Thing"));
	}

	@Test
	@DisplayName("el final de la IRI se decodifica igual que en el navegador")
	void decodesLikeTheBrowser() {
		assertEquals("Patata Frita", EntityRendering.shortName(EX + "Patata%20Frita"));
		assertEquals("Ñoqui", EntityRendering.shortName(EX + "%C3%91oqui"));
		// `decodeURIComponent` deja el `+` como esta y se rinde ante un escape
		// roto o un UTF-8 invalido: muestra el texto crudo. Aca tiene que dar lo
		// mismo, o `namesOf` omitiria un nombre que la pantalla no sabe armar.
		assertEquals("a+b ", EntityRendering.shortName(EX + "a+b%20"));
		assertEquals("100%", EntityRendering.shortName(EX + "100%"));
		assertEquals("a%zzb", EntityRendering.shortName(EX + "a%zzb"));
		assertEquals("a%C3b", EntityRendering.shortName(EX + "a%C3b"));
		// El `#` gana sobre la `/`, como en el frontend.
		assertEquals("b/c", EntityRendering.shortName("http://ej.org/a#b/c"));
	}

	@Test
	@DisplayName("con prefijo gana el mas largo y el que tiene nombre; sin prefijo, la IRI entera")
	void prefixedName(@TempDir Path dir) throws Exception {
		EntityRendering r = load(dir).rendering("{\"mode\":\"prefixed\"}");

		// `:` y `pizza:` son el mismo espacio de nombres: el nombrado dice mas.
		assertEquals("pizza:Pizza", r.nameOf(EX + "Pizza"));
		assertEquals("carnes:Jamon", r.nameOf(MEATS + "Jamon"));
		// Los de los vocabularios estandar valen aunque el archivo no los declare.
		assertEquals("xsd:integer", r.nameOf("http://www.w3.org/2001/XMLSchema#integer"));
		assertEquals("<" + UNPREFIXED + ">", r.nameOf(UNPREFIXED));
	}

	@Test
	@DisplayName("gana el idioma mejor ubicado; uno fuera de la lista no sirve")
	void languageOrder(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("Piza", p.rendering(TestJson.byLabel("pt", "en")).nameOf(EX + "Pizza"));
		assertEquals("Pizza", p.rendering(TestJson.byLabel("fr", "en", "pt")).nameOf(EX + "Pizza"));
		// Las mayusculas no distinguen: `PT` es `pt`.
		assertEquals("Piza", p.rendering(TestJson.byLabel("PT")).nameOf(EX + "Pizza"));
		// `!` es como Protege escribe "sin idioma"; la interfaz manda la cadena vacia.
		assertEquals("Pizza sin marca", p.rendering(TestJson.byLabel("!")).nameOf(EX + "Pizza"));
		assertEquals("Pizza sin marca", p.rendering(TestJson.byLabel("")).nameOf(EX + "Pizza"));
		// Ningun valor en frances: no se mezcla otro idioma, se cae al nombre corto.
		assertEquals("Pizza", p.rendering(TestJson.byLabel("fr")).nameOf(EX + "Pizza"));
		assertEquals("Tomate", p.rendering(TestJson.byLabel("fr")).nameOf(EX + "Tomate"));
	}

	@Test
	@DisplayName("sin idiomas acepta cualquiera, siempre en el mismo orden")
	void anyLanguage(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		// Sin marca, despues espaniol, despues ingles: no el que salga primero.
		assertEquals("Pizza sin marca", p.rendering(TestJson.byLabel()).nameOf(EX + "Pizza"));
		assertEquals("Jamon serrano", p.rendering(TestJson.byLabel()).nameOf(MEATS + "Jamon"));
	}

	@Test
	@DisplayName("gana la primera propiedad con un valor aceptable, cada una con sus idiomas")
	void propertyOrder(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		// La segunda propiedad solo cuenta si la primera no tiene nada que sirva.
		EntityRendering frenchLabel = p.rendering(annotations("annotation",
				TestJson.RDFS_LABEL, List.of("fr"), SKOS_PREF_LABEL, List.of()));
		assertEquals("Pizza preferida", frenchLabel.nameOf(EX + "Pizza"));

		// La primera manda aunque la segunda tenga un idioma mejor ubicado.
		EntityRendering skosFirst = p.rendering(annotations("annotation",
				SKOS_PREF_LABEL, List.of("pt"), TestJson.RDFS_LABEL, List.of("pt")));
		assertEquals("Queijo", skosFirst.nameOf(EX + "Queso"));
		assertEquals("Piza", skosFirst.nameOf(EX + "Pizza"));
	}

	@Test
	@DisplayName("un valor con saltos de linea se nombra en un renglon")
	void singleLine(@TempDir Path dir) throws Exception {
		assertEquals("una definicion larga",
				load(dir).rendering(TestJson.byLabel()).nameOf(EX + "Larga"));
	}

	@Test
	@DisplayName("por anotacion con prefijo: el prefijo de la entidad delante del valor")
	void prefixedAnnotation(@TempDir Path dir) throws Exception {
		EntityRendering r = load(dir).rendering(
				TestJson.rendering("prefixed_annotation", TestJson.RDFS_LABEL, "es", "pt"));

		assertEquals("carnes:Jamon serrano", r.nameOf(MEATS + "Jamon"));
		assertEquals("pizza:Piza", r.nameOf(EX + "Pizza"));
		// Sin valor, el nombre con prefijo; sin prefijo, la IRI entera, como Protege.
		assertEquals("pizza:Tomate", r.nameOf(EX + "Tomate"));
		assertEquals("<" + UNPREFIXED + ">", r.nameOf(UNPREFIXED));
	}

	@Test
	@DisplayName("solo viajan los nombres que no son el final de la IRI")
	void onlyNamesThatDiffer(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		List<String> iris = List.of(EX + "Pizza", EX + "Tomate", EX + "Patata%20Frita");

		assertTrue(p.rendering(null).namesOf(iris).isEmpty());
		Map<String, String> labels = p.rendering(TestJson.byLabel("pt")).namesOf(iris);
		assertEquals(Map.of(EX + "Pizza", "Piza"), labels);
	}

	@Test
	@DisplayName("una configuracion rota nombra igual, por el final de la IRI")
	void brokenConfiguration(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("Pizza", p.rendering("esto no es json").nameOf(EX + "Pizza"));
		assertEquals("Pizza", p.rendering("{\"mode\":\"otro\"}").nameOf(EX + "Pizza"));
		// Por anotacion sin propiedades: las de fabrica, rdfs:label y skos:prefLabel,
		// con el orden de Protege. Sin idioma le gana al ingles, y el portugues no
		// esta en la lista.
		EntityRendering defaults = p.rendering("{\"mode\":\"annotation\"}");
		assertEquals("Pizza sin marca", defaults.nameOf(EX + "Pizza"));
		assertEquals("Queso", defaults.nameOf(EX + "Queso"));
	}

	@Test
	@DisplayName("las opciones traen las propiedades usadas, con sus idiomas, y las de fabrica primero")
	void options(@TempDir Path dir) throws Exception {
		JsonNode options = JSON.readTree(load(dir).getRenderingOptionsJson());
		JsonNode properties = options.get("properties");

		assertEquals(TestJson.RDFS_LABEL, properties.get(0).get("iri").asText());
		assertEquals("rdfs:label", properties.get(0).get("name").asText());
		assertEquals(SKOS_PREF_LABEL, properties.get(1).get("iri").asText());

		List<String> languages = new java.util.ArrayList<>();
		for (JsonNode language : properties.get(0).get("languages")) {
			languages.add(language.get("code").asText());
		}
		assertEquals(List.of("", "en", "es", "pt"), languages);
		assertEquals(MEATS, options.get("prefixes").get("carnes:").asText());

		// Tambien las que no tienen valores, como el submenu de Protege y la
		// pestania de propiedades de anotacion: se pueden elegir igual.
		JsonNode comment = null;
		for (JsonNode property : properties) {
			if (property.get("iri").asText().endsWith("#comment")) {
				comment = property;
			}
		}
		assertTrue(comment != null, properties.toString());
		assertEquals(0, comment.get("count").asInt());
		assertEquals("rdfs:comment", comment.get("name").asText());
	}

	@Test
	@DisplayName("en Manchester, entre comillas solo lo que no se puede escribir suelto")
	void tokenManchester() {
		assertEquals("Pizza", EntityRendering.manchesterToken("Pizza"));
		assertEquals("pizza:Pizza", EntityRendering.manchesterToken("pizza:Pizza"));
		assertEquals(":Pizza", EntityRendering.manchesterToken(":Pizza"));
		assertEquals("<" + UNPREFIXED + ">", EntityRendering.manchesterToken("<" + UNPREFIXED + ">"));
		assertEquals("'Pizza sin marca'", EntityRendering.manchesterToken("Pizza sin marca"));
		assertEquals("'d\\'Annunzio'", EntityRendering.manchesterToken("d'Annunzio"));
		assertFalse(EntityRendering.manchesterToken("carnes:Jamon serrano").startsWith("carnes"));
		// Una palabra de la sintaxis va entre comillas, como en el frontend:
		// `hasPart some and` no se lee como una clase llamada "and".
		assertEquals("'and'", EntityRendering.manchesterToken("and"));
		assertEquals("'Range'", EntityRendering.manchesterToken("Range"));
		assertEquals("'Thing'", EntityRendering.manchesterToken("Thing"));
		// Las de OWL se escriben con su prefijo y quedan sueltas.
		assertEquals("owl:Thing", EntityRendering.manchesterToken("owl:Thing"));
	}
}
