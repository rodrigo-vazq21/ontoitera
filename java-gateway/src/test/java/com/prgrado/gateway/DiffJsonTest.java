package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLDeclarationAxiom;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * El diff entre dos estados de una ontologia.
 *
 * Es lo que le da a un revert su lista de cambios, asi que lo que se cuida es
 * que la lista sea cierta: que no invente, que no se olvide, y que diga de que
 * lado esta cada cosa. Una auditoria que miente sobre lo que se restauro es
 * peor que no tenerla.
 */
class DiffJsonTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final String BASE = "http://example.org/d#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/d">
			    <owl:Ontology rdf:about="http://example.org/d"/>
			</rdf:RDF>
			""";

	private static String iri(String name) {
		return BASE + name;
	}

	/** Una ontologia cargada desde su propio archivo dentro de `dir`. */
	private ProjectOntology loaded(Path dir, String name) throws IOException {
		Path file = dir.resolve(name + ".owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"));
		return ontology;
	}

	private static Path saveTo(ProjectOntology ontology, Path target) {
		assertTrue(ontology.saveOntology(target.toString()).startsWith("OK"),
				"no se pudo guardar el estado de destino");
		return target;
	}

	private static JsonNode read(String json) throws IOException {
		assertFalse(json.startsWith("ERROR:"), json);
		return MAPPER.readTree(json);
	}

	/** Si alguno de los axiomas descritos menciona ese texto. */
	private static boolean mentions(JsonNode side, String text) {
		for (JsonNode row : side) {
			if (row.path("manchester").asText().contains(text)
					|| row.path("logic").asText().contains(text)) {
				return true;
			}
		}
		return false;
	}

	@Test
	@DisplayName("dice que entra y que sale al ir hacia el otro estado")
	void tellsWhatComesInAndWhatGoesOut(@TempDir Path dir) throws IOException {
		// El estado viejo: Pizza es comida.
		ProjectOntology old = loaded(dir, "old");
		old.addClass(iri("Comida"));
		old.addClass(iri("Pizza"));
		old.addSubClassOf(iri("Pizza"), iri("Comida"));
		Path oldOnDisk = saveTo(old, dir.resolve("v1.owl"));

		// El actual: se borro esa herencia y se agrego otra clase.
		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Comida"));
		current.addClass(iri("Pizza"));
		current.addClass(iri("Postre"));

		JsonNode diff = read(current.diffAxiomsJson(oldOnDisk.toString(), 100));

		// Volver al estado viejo devuelve la herencia y se lleva la clase nueva.
		assertTrue(mentions(diff.get("added"), "Pizza"), diff.get("added").toString());
		assertTrue(mentions(diff.get("added"), "Comida"), diff.get("added").toString());
		assertTrue(mentions(diff.get("removed"), "Postre"), diff.get("removed").toString());
	}

	@Test
	@DisplayName("crear una clase figura, aunque solo sea una declaracion")
	void declarationsCount(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Pizza"));

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 100));

		// El listado de axiomas del editor las descarta porque tienen su propia
		// pestania; aca no, o crear una clase no aparecia en ningun lado.
		assertEquals(0, diff.get("added_total").asInt());
		assertTrue(mentions(diff.get("removed"), "Pizza"), diff.get("removed").toString());
	}

	/** La declaracion de esa entidad dentro de la ontologia. */
	private static OWLAxiom declarationOf(ProjectOntology ontology, String iri) {
		for (OWLAxiom axiom : ontology.allAxioms()) {
			if (axiom instanceof OWLDeclarationAxiom declaration
					&& declaration.getEntity().getIRI().toString().equals(iri)) {
				return axiom;
			}
		}
		return null;
	}

	@Test
	@DisplayName("una declaracion que nadie mas necesita no cuenta como cambio")
	void bookkeepingDeclarationsAreIgnored(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir, "o");
		ontology.addClass(iri("Pizza"));
		ontology.addIndividual(iri("margarita"));
		ontology.addClassAssertion(iri("margarita"), iri("Pizza"));
		// Una clase suelta: no la nombra ningun otro axioma.
		ontology.addClass(iri("test"));

		// Guardar y volver a leer agrega o quita declaraciones sin que nadie lo
		// pida —en pizza los paises estan escritos como `owl:Thing` y salen como
		// `owl:NamedIndividual`—, y esas llenaban el diff de cambios inventados.
		OWLAxiom individualDeclaration = declarationOf(ontology, iri("margarita"));
		assertTrue(individualDeclaration != null);
		assertTrue(ontology.isRedundantDeclaration(individualDeclaration),
				"la cubre su class assertion");

		// La de una entidad que nadie mas nombra si es el cambio: crear una clase
		// suelta no produce ningun otro axioma.
		OWLAxiom classDeclaration = declarationOf(ontology, iri("test"));
		assertTrue(classDeclaration != null);
		assertFalse(ontology.isRedundantDeclaration(classDeclaration),
				"crear una clase tiene que figurar");
	}

	@Test
	@DisplayName("dos estados iguales no dan ningun cambio")
	void identicalStatesDiffToNothing(@TempDir Path dir) throws IOException {
		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Pizza"));
		Path copy = saveTo(current, dir.resolve("copy.owl"));

		JsonNode diff = read(current.diffAxiomsJson(copy.toString(), 100));

		assertEquals(0, diff.get("added_total").asInt());
		assertEquals(0, diff.get("removed_total").asInt());
		assertFalse(diff.path("truncated").asBoolean());
	}

	@Test
	@DisplayName("los totales van completos aunque la lista se corte")
	void theCapDoesNotLieAboutTheTotal(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		for (int i = 0; i < 12; i++) {
			current.addClass(iri("Class" + i));
		}

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 5));

		// Cortar la lista es una decision de payload; el numero que se le muestra
		// al usuario tiene que ser el de verdad.
		assertEquals(12, diff.get("removed_total").asInt());
		assertEquals(5, diff.get("removed").size());
		assertTrue(diff.path("truncated").asBoolean());
	}

	@Test
	@DisplayName("cada axioma viene descrito como en el listado del editor")
	void rowsMatchTheEditorShape(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Comida"));
		current.addClass(iri("Pizza"));
		current.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 100));

		JsonNode inheritance = null;
		for (JsonNode row : diff.get("removed")) {
			if ("SubClassOf".equals(row.path("typeId").asText())) {
				inheritance = row;
			}
		}

		// Del otro lado se reusa la normalizacion que ya existe, asi que la forma
		// tiene que ser la misma que la de `getAxioms`.
		assertTrue(inheritance != null, diff.get("removed").toString());
		for (String field : new String[] { "typeId", "category", "editor", "logic",
				"manchester", "fields" }) {
			assertTrue(inheritance.has(field), field + " falta en " + inheritance);
		}
	}

	@Test
	@DisplayName("los axiomas se leen con nombres, no con IRIs completas")
	void rowsAreReadable(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Comida"));
		current.addClass(iri("Pizza"));
		current.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 100));

		// El listado del editor escribe las IRIs enteras porque ese texto vuelve
		// al parser; esto es solo para leer, y una IRI ocupa tres renglones.
		//
		// Se mira el Manchester y no la fila entera: los `fields` si llevan la
		// IRI, que es lo que identifica a la entidad sin ambiguedad.
		boolean found = false;
		for (JsonNode row : diff.get("removed")) {
			String manchester = row.path("manchester").asText();
			assertFalse(manchester.contains("http"), manchester);
			found |= manchester.contains("Pizza");
		}
		assertTrue(found, diff.get("removed").toString());
	}

	@Test
	@DisplayName("cada fila trae tambien el Manchester con las IRIs enteras")
	void rowsAlsoCarryTheIriForm(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Comida"));
		current.addClass(iri("Pizza"));
		current.addSubClassOf(iri("Pizza"), iri("Comida"));

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 100));

		// Es la que guarda la auditoria. Un texto con los nombres ya resueltos
		// queda congelado con el modo de nombre de ese momento, y despues el
		// historial mostraba un nombre distinto al del arbol para la misma clase.
		// Con las IRIs, el nombre se resuelve al dibujar.
		JsonNode inheritance = null;
		for (JsonNode row : diff.get("removed")) {
			if ("SubClassOf".equals(row.path("typeId").asText())) {
				inheritance = row;
			}
		}

		assertTrue(inheritance != null, diff.get("removed").toString());
		String withIris = inheritance.path("manchesterIris").asText();
		assertTrue(withIris.contains(iri("Pizza")), withIris);
		assertTrue(withIris.contains(iri("Comida")), withIris);
		// Y la de mostrar sigue sin IRIs: son dos formas del mismo axioma.
		assertFalse(inheritance.path("manchester").asText().contains("http"), inheritance.toString());
	}

	@Test
	@DisplayName("primero lo que define y despues las etiquetas")
	void rowsComeInReadingOrder(@TempDir Path dir) throws IOException {
		ProjectOntology empty = loaded(dir, "empty");
		Path emptyOnDisk = saveTo(empty, dir.resolve("v0.owl"));

		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Comida"));
		current.addClass(iri("Pizza"));
		current.addSubClassOf(iri("Pizza"), iri("Comida"));
		// Muchas anotaciones, como en una ontologia de verdad.
		for (int i = 0; i < 10; i++) {
			current.addClass(iri("Otra" + i));
			current.addAnnotationAssertion(
					iri("Otra" + i), "http://www.w3.org/2000/01/rdf-schema#label", "Otra " + i);
		}

		JsonNode diff = read(current.diffAxiomsJson(emptyOnDisk.toString(), 100));

		// Alfabeticamente las etiquetas tapaban la herencia: restaurar pizza
		// mueve 939 axiomas y casi todos son rdfs:label.
		assertEquals("SubClassOf", diff.get("removed").get(0).path("typeId").asText(),
				diff.get("removed").toString());
	}

	@Test
	@DisplayName("compara los dos archivos, sin mirar lo que haya cargado")
	void comparesTheTwoFilesGiven(@TempDir Path dir) throws IOException {
		// Una ontologia distinta de las dos que se comparan, para que se note si
		// alguna se cuela en el calculo.
		ProjectOntology otherOne = loaded(dir, "otherOne");
		otherOne.addClass(iri("NadaQueVer"));

		ProjectOntology first = loaded(dir, "first");
		first.addClass(iri("Pizza"));
		Path v1 = saveTo(first, dir.resolve("v1.owl"));

		ProjectOntology second = loaded(dir, "second");
		second.addClass(iri("Pizza"));
		second.addClass(iri("Postre"));
		Path v2 = saveTo(second, dir.resolve("v2.owl"));

		// Un proyecto puede tener varias ontologias, y la que se restaura no
		// tiene por que ser la abierta: comparar contra la cargada decia que
		// entraba una entera y salia la otra.
		JsonNode diff = read(otherOne.diffFilesJson(v2.toString(), v1.toString(), 100, dir.toString()));

		assertEquals(0, diff.get("added_total").asInt(), diff.toString());
		assertEquals(1, diff.get("removed_total").asInt(), diff.toString());
		assertTrue(mentions(diff.get("removed"), "Postre"), diff.get("removed").toString());
	}

	/** Un Turtle en `dir` con los prefijos de siempre y estas lineas. */
	private static Path turtle(Path dir, String name, String... lines) throws IOException {
		Path file = dir.resolve(name + ".ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + BASE + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"<http://example.org/d> a owl:Ontology .",
				String.join("\n", lines),
				""));
		return file;
	}

	/** Cuantas filas de ese tipo de axioma hay de un lado. */
	private static int countOf(JsonNode side, String typeId) {
		int count = 0;
		for (JsonNode row : side) {
			if (typeId.equals(row.path("typeId").asText())) {
				count++;
			}
		}
		return count;
	}

	@Test
	@DisplayName("una clase nueva cuenta su declaracion ademas de su subclase")
	void aNewClassCountsItsDeclaration(@TempDir Path dir) throws IOException {
		ProjectOntology before = loaded(dir, "before");
		before.addClass(iri("Comida"));
		Path v1 = saveTo(before, dir.resolve("v1.owl"));

		ProjectOntology after = loaded(dir, "after");
		after.addClass(iri("Comida"));
		after.addClass(iri("Pizza"));
		after.addSubClassOf(iri("Pizza"), iri("Comida"));
		Path v2 = saveTo(after, dir.resolve("v2.owl"));

		// La subclase ya nombra a Pizza, asi que su declaracion es "redundante";
		// pero del otro lado Pizza no existe, y la declaracion es lo que dice que
		// es nueva. Antes daba 1 cambio; un enriquecimiento que agregaba una clase
		// la mostraba solo como una subclase suelta.
		JsonNode forward = read(before.diffFilesJson(v1.toString(), v2.toString(), 100, dir.toString()));
		assertEquals(2, forward.get("added_total").asInt(), forward.toString());
		assertEquals(1, countOf(forward.get("added"), "Declaration"), forward.toString());
		assertEquals(1, countOf(forward.get("added"), "SubClassOf"), forward.toString());

		// Y al reves: la clase que se va se lleva su declaracion.
		JsonNode back = read(before.diffFilesJson(v2.toString(), v1.toString(), 100, dir.toString()));
		assertEquals(2, back.get("removed_total").asInt(), back.toString());
	}

	@Test
	@DisplayName("la declaracion que solo agrega el serializador no es un cambio")
	void aDeclarationOnlyTheWriterAddsIsNotAChange(@TempDir Path dir) throws IOException {
		// margherita es una Pizza, pero el archivo no la declara individuo.
		Path written = turtle(dir, "sin-declarar",
				":Pizza a owl:Class .",
				":margherita a :Pizza .");
		ProjectOntology original = new ProjectOntology();
		assertTrue(original.loadOntology(written.toString()).startsWith("OK:"));
		assertTrue(declarationOf(original, iri("margherita")) == null, "el original no la declara");

		// Guardar la escribe como owl:NamedIndividual: el mismo contenido, con
		// una declaracion mas que nadie pidio.
		Path saved = saveTo(original, dir.resolve("guardado.owl"));
		ProjectOntology reread = new ProjectOntology();
		assertTrue(reread.loadOntology(saved.toString()).startsWith("OK:"));
		assertTrue(declarationOf(reread, iri("margherita")) != null, "el guardado si la declara");

		JsonNode diff = read(original.diffFilesJson(written.toString(), saved.toString(), 100, dir.toString()));

		assertEquals(0, diff.get("added_total").asInt(), diff.toString());
		assertEquals(0, diff.get("removed_total").asInt(), diff.toString());
	}

	@Test
	@DisplayName("los nodos en blanco de dos lecturas del mismo archivo no son un cambio")
	void blankNodesReadTwiceAreNotAChange(@TempDir Path dir) throws IOException {
		Path file = turtle(dir, "anonimos",
				":Pizza a owl:Class .",
				":Topping a owl:Class .",
				":hasTopping a owl:ObjectProperty .",
				":margherita a owl:NamedIndividual , :Pizza ;",
				"    :hasTopping [ a :Topping ] , [ a :Topping ] .");
		ProjectOntology first = new ProjectOntology();
		assertTrue(first.loadOntology(file.toString()).startsWith("OK:"));
		ProjectOntology second = new ProjectOntology();
		assertTrue(second.loadOntology(file.toString()).startsWith("OK:"));
		// Cada carga inventa sus ids: los axiomas con nodos en blanco no son
		// `equals` entre una lectura y otra.
		OWLAxiom anonymous = first.ontology()
				.getAxioms(org.semanticweb.owlapi.model.AxiomType.OBJECT_PROPERTY_ASSERTION)
				.iterator().next();
		assertFalse(second.ontology().containsAxiom(anonymous), "las cargas dan ids distintos");

		// El mismo archivo contra si mismo: sin comparar por la forma, eran
		// cuatro que salen y cuatro que entran.
		JsonNode diff = read(first.diffFilesJson(file.toString(), file.toString(), 100, dir.toString()));

		assertEquals(0, diff.get("added_total").asInt(), diff.toString());
		assertEquals(0, diff.get("removed_total").asInt(), diff.toString());
	}

	@Test
	@DisplayName("un nodo en blanco de mas si es un cambio, aunque los otros tengan la misma forma")
	void anExtraBlankNodeIsAChange(@TempDir Path dir) throws IOException {
		String[] common = {
				":Pizza a owl:Class .",
				":Topping a owl:Class .",
				":hasTopping a owl:ObjectProperty .",
		};
		Path two = turtle(dir, "dos", String.join("\n", common),
				":margherita a owl:NamedIndividual , :Pizza ;",
				"    :hasTopping [ a :Topping ] , [ a :Topping ] .");
		Path three = turtle(dir, "tres", String.join("\n", common),
				":margherita a owl:NamedIndividual , :Pizza ;",
				"    :hasTopping [ a :Topping ] , [ a :Topping ] , [ a :Topping ] .");
		ProjectOntology any = new ProjectOntology();
		assertTrue(any.loadOntology(two.toString()).startsWith("OK:"));

		// Se cuentan las repeticiones: el tercer topping entra con su relacion y
		// su tipo, y los dos que ya estaban no.
		JsonNode diff = read(any.diffFilesJson(two.toString(), three.toString(), 100, dir.toString()));

		assertEquals(2, diff.get("added_total").asInt(), diff.toString());
		assertEquals(0, diff.get("removed_total").asInt(), diff.toString());
	}

	@Test
	@DisplayName("un destino ilegible se avisa, no se lo toma como vacio")
	void anUnreadableTargetFails(@TempDir Path dir) throws IOException {
		ProjectOntology current = loaded(dir, "current");
		current.addClass(iri("Pizza"));

		// Tomarlo como una ontologia vacia diria que hay que borrar todo, que es
		// exactamente el error que no se puede cometer aca.
		String response = current.diffAxiomsJson(dir.resolve("no-existe.owl").toString(), 100);

		assertTrue(response.startsWith("ERROR:"), response);
	}
}
