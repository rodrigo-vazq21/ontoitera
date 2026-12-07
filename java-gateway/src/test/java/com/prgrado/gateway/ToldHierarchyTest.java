package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.parameters.Imports;

/**
 * La herencia que ningun SubClassOf declara.
 *
 * `MeatyPizza EquivalentTo Pizza and (hasTopping some MeatTopping)` dice que
 * MeatyPizza es una Pizza sin escribir ninguna superclase. Protege la muestra
 * bajo Pizza en su arbol asertado y el grafo de esta aplicacion tambien; el
 * editor la mostraba colgando de owl:Thing.
 *
 * Lo que se cuida aca es el limite: alcanza con leer los operandos de un `and`,
 * y todo lo que necesite razonar de verdad queda afuera a proposito.
 */
class ToldHierarchyTest {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private static final String BASE = "http://example.org/h#";

	private static final String SEED = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
			     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xml:base="http://example.org/h">
			    <owl:Ontology rdf:about="http://example.org/h"/>
			</rdf:RDF>
			""";

	private static String iri(String name) {
		return BASE + name;
	}

	/** La IRI entre angulos, que es como el parser Manchester resuelve una entidad. */
	private static String ref(String name) {
		return "<" + iri(name) + ">";
	}


	private ProjectOntology loaded(Path dir) throws IOException {
		Path file = dir.resolve("h.owl");
		Files.writeString(file, SEED);
		ProjectOntology ontology = new ProjectOntology();
		assertTrue(ontology.loadOntology(file.toString()).startsWith("OK:"), "no cargo");
		return ontology;
	}

	/** Crea las clases dadas, que el parser Manchester necesita para resolver nombres. */
	private void classes(ProjectOntology ontology, String... names) {
		for (String name : names) {
			assertEquals("OK", ontology.addClass(iri(name)), name);
		}
	}

	private void manchester(ProjectOntology ontology, String axiom) {
		assertEquals("OK", ontology.addManchesterAxiom(axiom), axiom);
	}

	/** Los pares sub/super derivados, como "Sub->Super(origen)", para comparar de un vistazo. */
	private List<String> derived(ProjectOntology ontology) {
		List<String> pairs = new ArrayList<>();
		for (Map<String, String> row : ontology.getDerivedSubClassRelations()) {
			pairs.add(local(row.get("sub")) + "->" + local(row.get("super"))
					+ "(" + row.get("origin") + ")");
		}
		return pairs;
	}

	private static String local(String fullIri) {
		return fullIri.substring(fullIri.indexOf('#') + 1);
	}

	@Test
	@DisplayName("una clase definida hereda del operando nombrado de su equivalencia")
	void definedClassInheritsFromItsGenus(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Pizza si, MeatTopping no: el relleno de una restriccion no es superclase
		// de nadie.
		assertEquals(List.of("MeatyPizza->Pizza(equivalence)"), derived(ontology));
	}

	@Test
	@DisplayName("dos clases nombradas equivalentes no se hacen padre una de la otra")
	void namedEquivalenceCreatesNoHierarchy(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Pizzeta");
		manchester(ontology, ref("Pizza") + " EquivalentTo " + ref("Pizzeta"));

		// Si contara, serian superclase una de la otra: un ciclo de dos donde no
		// hay ninguna jerarquia que mostrar.
		assertTrue(derived(ontology).isEmpty(), derived(ontology).toString());
	}

	@Test
	@DisplayName("una definicion con dos generos deja la clase colgando de los dos")
	void twoGeneraGiveTwoParents(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Vegetariana", "Picante", "PizzaVegetarianaPicante");
		manchester(ontology,
				ref("PizzaVegetarianaPicante") + " EquivalentTo " + ref("Pizza")
				+ " and " + ref("Vegetariana") + " and " + ref("Picante"));

		// El arbol pasa a ser un DAG y la clase aparece bajo los tres. Es lo que
		// hace Protege.
		assertEquals(List.of(
				"PizzaVegetarianaPicante->Picante(equivalence)",
				"PizzaVegetarianaPicante->Pizza(equivalence)",
				"PizzaVegetarianaPicante->Vegetariana(equivalence)"), derived(ontology));
	}

	@Test
	@DisplayName("una union no da herencia")
	void unionGivesNoInheritance(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Blanca", "Roja", "Pizza");
		manchester(ontology, ref("Pizza") + " EquivalentTo " + ref("Blanca")
				+ " or " + ref("Roja"));

		// En `A EquivalentTo B or C`, A no es subclase de B: es superclase de las
		// dos. Leerlo como herencia daria la jerarquia al reves.
		assertTrue(derived(ontology).isEmpty(), derived(ontology).toString());
	}

	@Test
	@DisplayName("owl:Thing no cuenta como superclase")
	void owlThingDoesNotCount(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "ConAlgo");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));

		// Se arma con la fabrica y no con Manchester: el parser resuelve los
		// nombres contra la ontologia cargada, y owl:Thing no esta en su firma.
		OWLOntology owl = ontology.ontology();
		OWLDataFactory factory = owl.getOWLOntologyManager().getOWLDataFactory();
		owl.getOWLOntologyManager().addAxiom(owl, factory.getOWLEquivalentClassesAxiom(
				factory.getOWLClass(IRI.create(iri("ConAlgo"))),
				factory.getOWLObjectIntersectionOf(
						factory.getOWLThing(),
						factory.getOWLObjectSomeValuesFrom(
								factory.getOWLObjectProperty(IRI.create(iri("hasTopping"))),
								factory.getOWLClass(IRI.create(iri("Pizza")))))));

		// Toda clase es subclase de owl:Thing; anotarlo dejaria el arbol con una
		// raiz que se repite en cada rama.
		assertTrue(derived(ontology).isEmpty(), derived(ontology).toString());
	}

	@Test
	@DisplayName("un SubClassOf con la superclase adentro de un and tambien cuenta")
	void compoundSubClassOfCounts(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " SubClassOf " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Es herencia asertada, no una definicion: el origen la distingue para que
		// la interfaz no le ponga el icono de equivalencia.
		assertEquals(List.of("MeatyPizza->Pizza(conjunction)"), derived(ontology));
	}

	@Test
	@DisplayName("las intersecciones anidadas se aplanan")
	void nestedIntersectionsAreFlattened(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Vegetariana", "Definida");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("Definida") + " EquivalentTo " + ref("Pizza") + " and (" + ref("Vegetariana")
				+ " and (" + ref("hasTopping") + " some " + ref("Pizza") + "))");

		assertEquals(List.of(
				"Definida->Pizza(equivalence)",
				"Definida->Vegetariana(equivalence)"), derived(ontology));
	}

	@Test
	@DisplayName("lo que necesita razonar de verdad queda afuera")
	void doubleNegationIsLeftOut(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo (not (not " + ref("Pizza") + "))"
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// `not (not Pizza)` equivale a Pizza, pero no es un operando nombrado.
		// Verlo necesita un razonador, y esto no lo es: es lectura sintactica.
		assertTrue(derived(ontology).isEmpty(), derived(ontology).toString());
	}

	// ------------------------------------------------------------------
	// Borrar una clase: sola o con lo que cuelga de ella
	// ------------------------------------------------------------------

	private List<String> descendants(ProjectOntology ontology, String classIri) {
		List<String> names = new ArrayList<>();
		for (String iri : ontology.getDescendantClasses(classIri)) {
			names.add(local(iri));
		}
		return names;
	}

	@Test
	@DisplayName("las descendientes incluyen las que cuelgan por su definicion")
	void descendantsIncludeDefinedClasses(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza", "NamedPizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));
		assertEquals("OK", ontology.addSubClassOf(iri("NamedPizza"), iri("Pizza")));
		// Esta cuelga de Pizza sin ningun SubClassOf.
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Si contara solo los SubClassOf, "borrar con descendientes" dejaria en
		// pie justo a las definidas, que son las que el arbol muestra como hijas.
		assertEquals(List.of("MeatyPizza", "NamedPizza"), descendants(ontology, iri("Pizza")));
	}

	@Test
	@DisplayName("las descendientes son transitivas")
	void descendantsAreTransitive(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "A", "B", "C");
		assertEquals("OK", ontology.addSubClassOf(iri("B"), iri("A")));
		assertEquals("OK", ontology.addSubClassOf(iri("C"), iri("B")));

		assertEquals(List.of("B", "C"), descendants(ontology, iri("A")));
	}

	@Test
	@DisplayName("un ciclo en la jerarquia no cuelga el recorrido")
	void cycleDoesNotHangTraversal(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "A", "B");
		assertEquals("OK", ontology.addSubClassOf(iri("B"), iri("A")));
		assertEquals("OK", ontology.addSubClassOf(iri("A"), iri("B")));

		// Con el ciclo, A es descendiente de si misma; no figura como tal.
		assertEquals(List.of("B"), descendants(ontology, iri("A")));
	}

	@Test
	@DisplayName("borrar solo la clase deja a sus hijas en la ontologia")
	void deletingOnlyTheClassKeepsChildren(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "NamedPizza");
		assertEquals("OK", ontology.addSubClassOf(iri("NamedPizza"), iri("Pizza")));

		assertEquals("OK", ontology.removeClass(iri("Pizza")));

		// NamedPizza sigue, ahora colgando de owl:Thing.
		assertTrue(ontology.getClasses().contains(iri("NamedPizza")));
		assertFalse(ontology.getClasses().contains(iri("Pizza")));
	}

	@Test
	@DisplayName("borrar con descendientes se lleva el subarbol entero")
	void deletingWithDescendantsRemovesSubtree(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza", "NamedPizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));
		assertEquals("OK", ontology.addSubClassOf(iri("NamedPizza"), iri("Pizza")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		assertEquals("OK:3", ontology.removeClassWithDescendants(iri("Pizza")));

		assertFalse(ontology.getClasses().contains(iri("Pizza")));
		assertFalse(ontology.getClasses().contains(iri("NamedPizza")));
		assertFalse(ontology.getClasses().contains(iri("MeatyPizza")));
		// Lo que no colgaba de ella queda intacto.
		assertTrue(ontology.getClasses().contains(iri("Comida")));
		assertTrue(ontology.getClasses().contains(iri("MeatTopping")));
	}

	@Test
	@DisplayName("una clase sin descendientes se borra igual de las dos formas")
	void withoutDescendantsBothWaysMatch(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza");
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));

		assertEquals("OK:1", ontology.removeClassWithDescendants(iri("Pizza")));

		assertFalse(ontology.getClasses().contains(iri("Pizza")));
		assertTrue(ontology.getClasses().contains(iri("Comida")));
	}

	@Test
	@DisplayName("borrar una clase se lleva sus anotaciones, de las dos formas")
	void deletingRemovesAnnotations(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza", "NamedPizza");
		assertEquals("OK", ontology.addSubClassOf(iri("NamedPizza"), iri("Pizza")));
		String label = "http://www.w3.org/2000/01/rdf-schema#label";
		for (String name : List.of("Comida", "Pizza", "NamedPizza")) {
			assertEquals("OK", ontology.addAnnotationAssertion(iri(name), label, name));
		}

		// El sujeto de una anotacion es una IRI y no entra en la firma del
		// axioma: buscar por firma la dejaba huerfana.
		assertEquals("OK", ontology.removeClass(iri("Comida")));
		assertTrue(ontology.ontology().getAnnotationAssertionAxioms(IRI.create(iri("Comida"))).isEmpty());

		assertEquals("OK:2", ontology.removeClassWithDescendants(iri("Pizza")));
		assertTrue(ontology.ontology().getAnnotationAssertionAxioms(IRI.create(iri("Pizza"))).isEmpty());
		assertTrue(ontology.ontology().getAnnotationAssertionAxioms(IRI.create(iri("NamedPizza"))).isEmpty());
	}

	@Test
	@DisplayName("borrar con descendientes no pasa por owl:Nothing")
	void deletingDescendantsDoesNotGoThroughNothing(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "A", "B", "C");
		String nothing = "http://www.w3.org/2002/07/owl#Nothing";
		assertEquals("OK", ontology.addSubClassOf(iri("C"), iri("A")));
		assertEquals("OK", ontology.addSubClassOf(nothing, iri("A")));
		// B no cuelga de A: esta escrita como subclase de owl:Nothing.
		assertEquals("OK", ontology.addSubClassOf(iri("B"), nothing));

		assertEquals(List.of("C"), descendants(ontology, iri("A")));
		assertEquals("OK:2", ontology.removeClassWithDescendants(iri("A")));

		assertTrue(ontology.getClasses().contains(iri("B")));
		OWLDataFactory f = ontology.ontology().getOWLOntologyManager().getOWLDataFactory();
		assertTrue(ontology.ontology().containsAxiom(f.getOWLSubClassOfAxiom(
				f.getOWLClass(IRI.create(iri("B"))), f.getOWLNothing())));
	}

	@Test
	@DisplayName("una clase importada en el medio se recorre, pero no se anuncia ni se borra")
	void anImportedClassInBetweenIsNotDeleted(@TempDir Path dir) throws Exception {
		String base = "http://example.org/base";
		Files.writeString(dir.resolve("base.owl"), """
				<?xml version="1.0"?>
				<rdf:RDF xmlns:owl="http://www.w3.org/2002/07/owl#"
				     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
				    <owl:Ontology rdf:about="http://example.org/base"/>
				    <owl:Class rdf:about="http://example.org/base#Y"/>
				</rdf:RDF>
				""");
		Path file = dir.resolve("h.owl");
		Files.writeString(file, SEED.replace("<owl:Ontology rdf:about=\"http://example.org/h\"/>",
				"<owl:Ontology rdf:about=\"http://example.org/h\"><owl:imports rdf:resource=\""
						+ base + "\"/></owl:Ontology>"));
		ProjectOntology ontology = new ProjectOntology();
		ontology.webImports = () -> null;
		assertTrue(ontology.loadOntology(file.toString(), dir.toString()).startsWith("OK:"));
		classes(ontology, "A", "Z");
		String y = base + "#Y";
		assertEquals("OK", ontology.addSubClassOf(y, iri("A")));
		assertEquals("OK", ontology.addSubClassOf(iri("Z"), y));

		// Z cuelga de A a traves de Y, que es de la importada.
		assertEquals(List.of("Z"), descendants(ontology, iri("A")));
		assertEquals("OK:2", ontology.removeClassWithDescendants(iri("A")));
		assertTrue(ontology.ontology().containsClassInSignature(IRI.create(y), Imports.INCLUDED));
	}

	@Test
	@DisplayName("owl:Thing y owl:Nothing no se pueden borrar")
	void builtinsCannotBeDeleted(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza");
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), "http://www.w3.org/2002/07/owl#Thing"));
		int before = ontology.ontology().getAxiomCount();

		for (String builtIn : List.of("http://www.w3.org/2002/07/owl#Thing",
				"http://www.w3.org/2002/07/owl#Nothing")) {
			assertTrue(ontology.removeClass(builtIn).startsWith("ERROR:"), builtIn);
			assertTrue(ontology.removeClassWithDescendants(builtIn).startsWith("ERROR:"), builtIn);
		}

		assertEquals(before, ontology.ontology().getAxiomCount());
		assertTrue(ontology.getClasses().contains(iri("Pizza")));
	}

	// ------------------------------------------------------------------
	// El limite con el panel de axiomas
	// ------------------------------------------------------------------

	@Test
	@DisplayName("la herencia derivada no entra en la lista de axiomas SubClassOf")
	void derivedDoesNotPolluteAxiomPanel(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Esa lista es la de axiomas editables, y cada fila se ofrece con un boton
		// que llama a removeSubClassOf. Una relacion sin axioma detras no puede
		// figurar ahi.
		assertTrue(ontology.getSubClassRelations().isEmpty(),
				ontology.getSubClassRelations().toString());
		assertFalse(derived(ontology).isEmpty(), "la derivada tampoco aparecio");
	}

	@Test
	@DisplayName("borrar una relacion derivada avisa en vez de decir que si")
	void deletingDerivedIsReported(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");
		int axiomsBefore = ontology.allAxioms().size();

		String result = ontology.removeSubClassOf(iri("MeatyPizza"), iri("Pizza"));

		assertTrue(result.startsWith("ERROR:"), "dijo que si: " + result);
		assertEquals(axiomsBefore, ontology.allAxioms().size());
	}

	@Test
	@DisplayName("borrar un SubClassOf que si existe sigue funcionando")
	void deletingRealSubClassOfStillWorks(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Comida");
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));

		assertEquals("OK", ontology.removeSubClassOf(iri("Pizza"), iri("Comida")));
		assertTrue(ontology.getSubClassRelations().isEmpty());
	}

	// ------------------------------------------------------------------
	// Lo que llega al arbol
	// ------------------------------------------------------------------

	@Test
	@DisplayName("el arbol recibe la relacion derivada, marcada")
	void treeReceivesDerivedRelation(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		JsonNode core = MAPPER.readTree(ontology.getCoreJson());
		JsonNode relations = core.get("subclass_relations");

		assertEquals(1, relations.size(), relations.toString());
		assertEquals(iri("MeatyPizza"), relations.get(0).get("sub").asText());
		assertEquals(iri("Pizza"), relations.get(0).get("super").asText());
		assertEquals("equivalence", relations.get(0).get("origin").asText());
	}

	@Test
	@DisplayName("una relacion asertada y derivada a la vez viaja una sola vez")
	void notDuplicatedWhenBothExist(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("MeatyPizza"), iri("Pizza")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		JsonNode relations = MAPPER.readTree(ontology.getCoreJson()).get("subclass_relations");

		// Es una sola relacion aunque la digan dos axiomas; el arbol la dibujaria
		// dos veces. Gana el asertado, que es el que tiene un axioma detras y se
		// puede borrar.
		assertEquals(1, relations.size(), relations.toString());
		assertEquals("asserted", relations.get(0).get("origin").asText());
	}

	// ------------------------------------------------------------------
	// Lo que describe a la clase, para el panel
	// ------------------------------------------------------------------

	/** Los textos de un grupo del detalle de la clase. */
	private List<String> group(ProjectOntology ontology, String classIri, String key)
			throws IOException {
		JsonNode rows = MAPPER.readTree(ontology.getClassDetailsJson(classIri)).get(key);
		List<String> texts = new ArrayList<>();
		rows.forEach(row -> texts.add(row.get("display").asText()));
		return texts;
	}

	@Test
	@DisplayName("la definicion de la clase llega al panel")
	void definitionReachesPanel(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Con nombres visibles, en un renglon: es lo que se lee en el panel.
		assertEquals(List.of("Pizza and (hasTopping some MeatTopping)"),
				group(ontology, iri("MeatyPizza"), "equivalent_to"));
	}

	@Test
	@DisplayName("una superclase con nombre aparece en la descripcion, junto a las expresiones")
	void namedSuperclassAppears(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza", "MeatTopping");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));
		manchester(ontology, ref("Pizza") + " SubClassOf ("
				+ ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Se repite a proposito: tambien esta como "Clases padre".
		assertEquals(List.of("Comida", "hasTopping some MeatTopping"),
				group(ontology, iri("Pizza"), "subclass_of"));
		assertEquals(List.of(iri("Comida")), ontology.getSuperclassesOf(iri("Pizza")));
	}

	@Test
	@DisplayName("una superclase con nombre se puede quitar desde la descripcion")
	void namedSuperclassIsRemovableFromTheDescription(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza");
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));

		assertEquals("OK", ontology.removeManchesterAxiom(
				axiomOf(ontology, iri("Pizza"), "subclass_of")));

		assertTrue(group(ontology, iri("Pizza"), "subclass_of").isEmpty());
		assertTrue(ontology.getSuperclassesOf(iri("Pizza")).isEmpty());
	}

	@Test
	@DisplayName("una condicion necesaria compuesta si aparece")
	void compoundNecessaryConditionAppears(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology, ref("Pizza") + " SubClassOf ("
				+ ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		assertEquals(List.of("hasTopping some MeatTopping"),
				group(ontology, iri("Pizza"), "subclass_of"));
	}

	@Test
	@DisplayName("las disjunciones muestran a la otra clase, no a si misma")
	void disjointnessShowsTheOtherClass(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Vegetariana", "DeCarne");
		assertEquals("OK", ontology.addDisjointClasses(
				List.of(iri("Vegetariana"), iri("DeCarne"))));

		assertEquals(List.of("DeCarne"), group(ontology, iri("Vegetariana"), "disjoint_with"));
		assertEquals(List.of("Vegetariana"), group(ontology, iri("DeCarne"), "disjoint_with"));
	}

	/** Si la primera fila de un grupo viene marcada como parte de un axioma compartido. */
	private boolean shared(ProjectOntology ontology, String classIri, String key)
			throws IOException {
		JsonNode rows = MAPPER.readTree(ontology.getClassDetailsJson(classIri)).get(key);
		assertFalse(rows.isEmpty(), "el grupo " + key + " vino vacio");
		return rows.get(0).get("shared").asBoolean();
	}

	@Test
	@DisplayName("una disjuncion entre dos no esta compartida y se puede quitar")
	void binaryDisjointnessIsRemovable(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Vegetariana", "DeCarne");
		assertEquals("OK", ontology.addDisjointClasses(
				List.of(iri("Vegetariana"), iri("DeCarne"))));
		assertFalse(shared(ontology, iri("Vegetariana"), "disjoint_with"));

		assertEquals("OK", ontology.removeManchesterAxiom(
				axiomOf(ontology, iri("Vegetariana"), "disjoint_with")));

		assertTrue(group(ontology, iri("Vegetariana"), "disjoint_with").isEmpty());
	}

	@Test
	@DisplayName("una disjuncion entre varias se marca, para no ofrecer una X que miente")
	void naryDisjointnessIsMarked(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Base", "Cobertura", "Helado");
		assertEquals("OK", ontology.addDisjointClasses(
				List.of(iri("Pizza"), iri("Base"), iri("Cobertura"), iri("Helado"))));

		// Tres filas en el panel de Pizza, pero un axioma solo: quitar "la de
		// Base" se llevaria tambien Cobertura y Helado.
		assertEquals(3, group(ontology, iri("Pizza"), "disjoint_with").size());
		assertTrue(shared(ontology, iri("Pizza"), "disjoint_with"));
	}

	@Test
	@DisplayName("una definicion normal no esta compartida")
	void plainDefinitionIsNotShared(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		assertFalse(shared(ontology, iri("MeatyPizza"), "equivalent_to"));
	}

	@Test
	@DisplayName("una clase sin nada que definirla no trae secciones")
	void classWithoutDefinitionHasNoSections(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza");

		assertTrue(group(ontology, iri("Pizza"), "equivalent_to").isEmpty());
		assertTrue(group(ontology, iri("Pizza"), "subclass_of").isEmpty());
		assertTrue(group(ontology, iri("Pizza"), "disjoint_with").isEmpty());
		assertTrue(group(ontology, iri("Pizza"), "disjoint_union_of").isEmpty());
	}

	/** El axioma entero de la primera fila de un grupo, tal como viaja para borrarlo. */
	private String axiomOf(ProjectOntology ontology, String classIri, String key)
			throws IOException {
		JsonNode rows = MAPPER.readTree(ontology.getClassDetailsJson(classIri)).get(key);
		assertFalse(rows.isEmpty(), "el grupo " + key + " vino vacio");
		return rows.get(0).get("axiom").asText();
	}

	@Test
	@DisplayName("el axioma que viaja para borrar vuelve a parsear y borra")
	void travelingAxiomReallyDeletes(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Lo que el panel manda al hacer clic en la X: el axioma entero, renderizado
		// desde el axioma real y no rearmado desde la expresion.
		String axiom = axiomOf(ontology, iri("MeatyPizza"), "equivalent_to");
		assertEquals("OK", ontology.removeManchesterAxiom(axiom), axiom);

		assertTrue(group(ontology, iri("MeatyPizza"), "equivalent_to").isEmpty(),
				"la fila sigue ahi");
		// Y con la equivalencia afuera, la herencia derivada tambien se va.
		assertTrue(derived(ontology).isEmpty(), derived(ontology).toString());
	}

	@Test
	@DisplayName("borrar una condicion necesaria compuesta deja las demas")
	void deletingOneConditionKeepsOthers(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "Queso");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology, ref("Pizza") + " SubClassOf ("
				+ ref("hasTopping") + " some " + ref("MeatTopping") + ")");
		manchester(ontology, ref("Pizza") + " SubClassOf ("
				+ ref("hasTopping") + " some " + ref("Queso") + ")");
		assertEquals(2, group(ontology, iri("Pizza"), "subclass_of").size());

		assertEquals("OK", ontology.removeManchesterAxiom(
				axiomOf(ontology, iri("Pizza"), "subclass_of")));

		assertEquals(1, group(ontology, iri("Pizza"), "subclass_of").size());
	}

	@Test
	@DisplayName("borrar un axioma que no esta avisa en vez de decir que si")
	void deletingMissingAxiomIsReported(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "Comida");
		int axiomsBefore = ontology.allAxioms().size();

		// Parsea bien pero la ontologia no lo tiene.
		String result = ontology.removeManchesterAxiom(
				ref("Pizza") + " SubClassOf " + ref("Comida"));

		assertTrue(result.startsWith("ERROR:"), "dijo que si: " + result);
		assertEquals(axiomsBefore, ontology.allAxioms().size());
	}

	@Test
	@DisplayName("agregar una equivalencia desde el panel cuelga la clase de su genero")
	void addingEquivalenceHangsClassUnderGenus(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertTrue(derived(ontology).isEmpty());

		// Lo que arma el panel: el sujeto y la palabra clave los pone el, la
		// persona escribe solo la expresion.
		assertEquals("OK", ontology.addManchesterAxiom(
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")"));

		assertEquals(List.of("MeatyPizza->Pizza(equivalence)"), derived(ontology));
	}

	@Test
	@DisplayName("la herencia normal sigue viajando marcada como asertada")
	void assertedStillMarkedAsserted(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza");
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));

		JsonNode relations = MAPPER.readTree(ontology.getCoreJson()).get("subclass_relations");

		assertEquals(1, relations.size(), relations.toString());
		assertEquals("asserted", relations.get(0).get("origin").asText());
	}

	// ------------------------------------------------------------------
	// El arbol de la pantalla de grafo.
	//
	// Muestra la misma jerarquia que el del editor. Antes usaba solo los
	// axiomas SubClassOf, asi que una clase definida aparecia como raiz alli y
	// colgando de su genero aca, siendo la misma ontologia.
	// ------------------------------------------------------------------

	/** Los nombres locales de un nivel del arbol del grafo. */
	private List<String> level(ProjectOntology ontology, String parentIri) throws IOException {
		JsonNode payload = MAPPER.readTree(ontology.getClassTreeJson(parentIri, null));
		List<String> names = new ArrayList<>();
		for (JsonNode item : payload.get("classes")) {
			names.add(local(item.get("iri").asText()));
		}
		return names;
	}

	@Test
	@DisplayName("una clase definida no figura como raiz del arbol del grafo")
	void definedClassIsNotGraphRoot(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Su herencia esta adentro del EquivalentTo. Mostrandola como raiz, la
		// pantalla decia que no hereda de nada.
		assertFalse(level(ontology, "").contains("MeatyPizza"), level(ontology, "").toString());
		assertTrue(level(ontology, "").contains("Pizza"), level(ontology, "").toString());
		assertTrue(level(ontology, iri("Pizza")).contains("MeatyPizza"),
				level(ontology, iri("Pizza")).toString());
	}

	@Test
	@DisplayName("ninguna raiz del arbol del grafo es hija de alguien")
	void noRootHasParent(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "Pizza", "MeatTopping", "MeatyPizza", "Suelta");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("Pizza"), iri("Comida")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		// Es la propiedad que hace que las dos pantallas coincidan: lo que en el
		// editor cuelga de un padre, aca no puede estar en el primer nivel.
		List<String> withParent = new ArrayList<>();
		for (Map<String, String> row : ontology.getSubClassRelations()) {
			withParent.add(local(row.get("sub")));
		}
		for (Map<String, String> row : ontology.getDerivedSubClassRelations()) {
			withParent.add(local(row.get("sub")));
		}

		for (String root : level(ontology, "")) {
			assertFalse(withParent.contains(root), root + " cuelga de alguien y sale como raiz");
		}
		assertEquals(List.of("Comida", "MeatTopping", "Suelta"), level(ontology, ""));
	}

	@Test
	@DisplayName("el arbol marca la hija que cuelga por su definicion")
	void treeMarksDerivedBranch(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Pizza", "MeatTopping", "MeatyPizza", "PizzaNormal");
		assertEquals("OK", ontology.addObjectProperty(iri("hasTopping")));
		assertEquals("OK", ontology.addSubClassOf(iri("PizzaNormal"), iri("Pizza")));
		manchester(ontology,
				ref("MeatyPizza") + " EquivalentTo " + ref("Pizza")
				+ " and (" + ref("hasTopping") + " some " + ref("MeatTopping") + ")");

		JsonNode children = MAPPER.readTree(ontology.getClassTreeJson(iri("Pizza"), null)).get("classes");
		boolean sawDerived = false;
		boolean sawAsserted = false;
		for (JsonNode child : children) {
			if (local(child.get("iri").asText()).equals("MeatyPizza")) {
				sawDerived = child.path("derived").asBoolean(false);
			}
			if (local(child.get("iri").asText()).equals("PizzaNormal")) {
				// La que tiene un SubClassOf escrito no se marca: se marca de donde
				// sale la rama, no que la clase tenga una definicion.
				sawAsserted = child.path("derived").asBoolean(false);
			}
		}
		assertTrue(sawDerived, "no marco la rama que sale de la equivalencia");
		assertFalse(sawAsserted, "marco como derivada una rama con SubClassOf escrito");
	}

	@Test
	@DisplayName("el arbol del grafo nombra y ordena en el modo de quien mira")
	void treeNamesInViewerMode(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Alfa", "Beta");
		assertEquals("OK", ontology.addAnnotationAssertion(iri("Alfa"), TestJson.RDFS_LABEL, "Zorro", "es", ""));
		assertEquals("OK", ontology.addAnnotationAssertion(iri("Beta"), TestJson.RDFS_LABEL, "Ardilla", "es", ""));

		// El orden es el del nombre que se ve: es el que decide cuales entran
		// cuando un nivel no entra entero.
		List<String> inSpanish = new ArrayList<>();
		for (JsonNode item : MAPPER.readTree(ontology.getClassTreeJson("", TestJson.byLabel("es")))
				.get("classes")) {
			inSpanish.add(item.get("label").asText());
		}
		assertEquals(List.of("Ardilla", "Zorro"), inSpanish);

		List<String> byIri = new ArrayList<>();
		for (JsonNode item : MAPPER.readTree(ontology.getClassTreeJson("", null)).get("classes")) {
			byIri.add(item.get("label").asText());
		}
		assertEquals(List.of("Alfa", "Beta"), byIri);
	}

	@Test
	@DisplayName("dos clases definidas una en terminos de la otra igual se ven")
	void cycleRisesToTopLevel(@TempDir Path dir) throws IOException {
		ProjectOntology ontology = loaded(dir);
		classes(ontology, "Comida", "A", "B", "Relleno");
		assertEquals("OK", ontology.addObjectProperty(iri("tiene")));
		// El otro operando es una restriccion y no una clase nombrada a proposito:
		// si fuera nombrada seria padre de las dos y colgarian de ella, que es el
		// caso facil. Aca A y B son superclase una de la otra y de nadie mas.
		manchester(ontology, ref("A") + " EquivalentTo " + ref("B")
				+ " and (" + ref("tiene") + " some " + ref("Relleno") + ")");
		manchester(ontology, ref("B") + " EquivalentTo " + ref("A")
				+ " and (" + ref("tiene") + " some " + ref("Relleno") + ")");

		// Ninguna de las dos queda sin padre y ninguna cuelga de una raiz, asi que
		// sin subirlas no aparecerian en ningun lado del arbol.
		assertTrue(level(ontology, "").contains("A"), level(ontology, "").toString());
		assertTrue(level(ontology, "").contains("B"), level(ontology, "").toString());
	}
}
