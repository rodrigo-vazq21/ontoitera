package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.util.OWLEntityRenamer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Las refactorizaciones de Protege y los tipos de datos propios.
 */
class RefactorAndDatatypeTest {

	private static final ObjectMapper JSON = new ObjectMapper();
	private static final String EX = "http://example.org/pizza#";
	private static final String XSD = "http://www.w3.org/2001/XMLSchema#";

	/** Una pizza chica: coberturas con subclases y una pizza con dos `some`. */
	static ProjectOntology load(Path dir) throws Exception {
		Path file = dir.resolve("pizza.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + EX + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"@prefix xsd: <" + XSD + "> .",
				"<http://example.org/pizza> a owl:Ontology .",
				":Cobertura a owl:Class .",
				":Queso a owl:Class ; rdfs:subClassOf :Cobertura .",
				":Tomate a owl:Class ; rdfs:subClassOf :Cobertura .",
				":Carne a owl:Class ; rdfs:subClassOf :Cobertura .",
				":Pizza a owl:Class .",
				":tieneCobertura a owl:ObjectProperty .",
				":Margherita a owl:Class ; rdfs:subClassOf :Pizza ,",
				"  [ a owl:Restriction ; owl:onProperty :tieneCobertura ; owl:someValuesFrom :Queso ] ,",
				"  [ a owl:Restriction ; owl:onProperty :tieneCobertura ; owl:someValuesFrom :Tomate ] .",
				":edad a owl:DatatypeProperty .",
				":edadAdulta a rdfs:Datatype .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		return p;
	}

	static JsonNode refactor(ProjectOntology p, String action, String className, String options,
			boolean apply) throws Exception {
		String response = p.refactorClassJson(action, EX + className, options, apply);
		assertFalse(response.startsWith("ERROR:"), response);
		return JSON.readTree(response);
	}

	// ---- Refactorizaciones -------------------------------------------------

	@Test
	@DisplayName("mostrar una refactorizacion no cambia nada; aplicarla si")
	void previewDoesNotApply(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		JsonNode preview = refactor(p, "disjoint_subclasses", "Cobertura", "", false);
		assertEquals(1, preview.get("add").size());
		assertFalse(p.hasPendingChanges());

		refactor(p, "disjoint_subclasses", "Cobertura", "", true);
		assertEquals(1, p.ontology().getAxiomCount(AxiomType.DISJOINT_CLASSES));
		assertEquals(3, p.ontology().getAxioms(AxiomType.DISJOINT_CLASSES).iterator().next()
				.getClassExpressions().size());
	}

	@Test
	@DisplayName("la cobertura dice que la clase es la union de sus subclases")
	void covering(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode preview = refactor(p, "covering", "Cobertura", "", true);

		String axiom = preview.get("add").get(0).asText();
		assertTrue(axiom.contains("SubClassOf") && axiom.contains(" or "), axiom);
		// Aplicada, no se vuelve a ofrecer; ni la disjuncion.
		assertEquals(0, refactor(p, "covering", "Cobertura", "", false).get("add").size());
		refactor(p, "disjoint_subclasses", "Cobertura", "", true);
		assertEquals(0, refactor(p, "disjoint_subclasses", "Cobertura", "", false).get("add").size());
		// Con una subclase nueva es otra cobertura, y esa si.
		assertEquals("OK", p.addClass(EX + "Hongo"));
		assertEquals("OK", p.addSubClassOf(EX + "Hongo", EX + "Cobertura"));
		assertEquals(1, refactor(p, "covering", "Cobertura", "", false).get("add").size());
		// Sin dos subclases no hay de que cubrir.
		assertTrue(p.refactorClassJson("covering", EX + "Queso", "", false).startsWith("ERROR:"));
	}

	@Test
	@DisplayName("la clausura junta los rellenos de cada propiedad en un only")
	void closure(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode preview = refactor(p, "closure", "Margherita", "", false);

		assertEquals(EX + "tieneCobertura", preview.get("candidates").get(0).get("property").asText());
		assertEquals(2, preview.get("candidates").get(0).get("fillers").size());
		String axiom = preview.get("add").get(0).asText();
		assertTrue(axiom.contains("only") && axiom.contains(EX + "Queso")
				&& axiom.contains(EX + "Tomate"), axiom);

		refactor(p, "closure", "Margherita", "", true);
		// Aplicada, ya no hay que agregar: la ontologia ya lo dice.
		assertEquals(0, refactor(p, "closure", "Margherita", "", false).get("add").size());
		assertTrue(p.refactorClassJson("closure", EX + "Margherita", "", true).startsWith("ERROR:"));
	}

	@Test
	@DisplayName("la clausura se puede limitar a algunas propiedades")
	void closureOnChosenProperties(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode preview = refactor(p, "closure", "Margherita", "{\"properties\":[]}", false);
		assertEquals(0, preview.get("add").size());
		assertEquals(1, preview.get("candidates").size());
	}

	@Test
	@DisplayName("convertir en definida pasa las condiciones necesarias a un EquivalentTo")
	void toDefined(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode change = refactor(p, "to_defined", "Margherita", "", true);

		assertEquals(3, change.get("remove").size());
		assertTrue(p.ontology().getSubClassAxiomsForSubClass(
				p.ontology().getOWLOntologyManager().getOWLDataFactory()
						.getOWLClass(IRI.create(EX + "Margherita"))).isEmpty());
		assertEquals(1, p.ontology().getAxiomCount(AxiomType.EQUIVALENT_CLASSES));
		assertTrue(p.refactorClassJson("to_defined", EX + "Pizza", "", false).startsWith("ERROR:"));
	}

	@Test
	@DisplayName("convertir en primitiva deshace a definida: una condicion por miembro")
	void toPrimitive(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		java.util.Set<org.semanticweb.owlapi.model.OWLSubClassOfAxiom> before =
				new java.util.HashSet<>(p.ontology().getAxioms(AxiomType.SUBCLASS_OF));
		refactor(p, "to_defined", "Margherita", "", true);

		JsonNode change = refactor(p, "to_primitive", "Margherita", "", true);
		assertEquals(1, change.get("remove").size());
		assertEquals(3, change.get("add").size());
		assertEquals(0, p.ontology().getAxiomCount(AxiomType.EQUIVALENT_CLASSES));
		assertEquals(before, p.ontology().getAxioms(AxiomType.SUBCLASS_OF));
		// Ida y vuelta no deja nada que guardar.
		assertFalse(p.hasPendingChanges());
		assertTrue(p.refactorClassJson("to_primitive", EX + "Margherita", "", false).startsWith("ERROR:"));
	}

	@Test
	@DisplayName("convertir en primitiva conserva la equivalencia entre las demas")
	void toPrimitiveKeepsOtherEquivalences(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		org.semanticweb.owlapi.model.OWLDataFactory f =
				p.ontology().getOWLOntologyManager().getOWLDataFactory();
		p.ontology().getOWLOntologyManager().addAxiom(p.ontology(), f.getOWLEquivalentClassesAxiom(
				f.getOWLClass(IRI.create(EX + "Queso")),
				f.getOWLClass(IRI.create(EX + "Tomate")),
				f.getOWLClass(IRI.create(EX + "Carne"))));

		JsonNode change = refactor(p, "to_primitive", "Queso", "", true);
		// Queso SubClassOf Tomate, Queso SubClassOf Carne, y Tomate EquivalentTo Carne.
		assertEquals(3, change.get("add").size());
		assertEquals(1, p.ontology().getAxiomCount(AxiomType.EQUIVALENT_CLASSES));
		assertEquals(2, p.ontology().getAxioms(AxiomType.EQUIVALENT_CLASSES).iterator().next()
				.getClassExpressions().size());
	}

	// ---- Espacios de nombres -----------------------------------------------

	@Test
	@DisplayName("los espacios de nombres propios se cuentan, y uno se muda entero")
	void namespaceMoves(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		JsonNode namespaces = JSON.readTree(p.getNamespacesJson()).get("namespaces");
		assertEquals(EX, namespaces.get(0).get("namespace").asText());
		int count = namespaces.get(0).get("count").asInt();

		String newNamespace = "http://example.org/pizzeria#";
		JsonNode result = JSON.readTree(p.changeNamespace(EX, newNamespace));
		assertEquals(count, result.get("renamed").asInt());
		assertTrue(p.getClasses().contains(newNamespace + "Margherita"));
		assertFalse(p.getClasses().contains(EX + "Margherita"));
		// El prefijo por defecto sigue al espacio.
		assertEquals(newNamespace, JSON.readTree(p.getOntologyOverviewJson()).get("prefixes").get(":").asText());
		// Se anotan como renombres, no como bajas y altas de cada axioma.
		assertEquals(count, JSON.readTree(p.getPendingChangesJson(1000)).get("renames").size());
	}

	@Test
	@DisplayName("un cambio de espacio de nombres viaja como una operacion, con sus renombres y su prefijo")
	void namespaceChangeIsGrouped(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		String newNamespace = "http://example.org/pizzeria#";
		int count = JSON.readTree(p.changeNamespace(EX, newNamespace)).get("renamed").asInt();

		JsonNode pending = JSON.readTree(p.getPendingChangesJson(0));
		// Los renombres siguen sueltos: de ellos depende poder volver atras.
		assertEquals(count, pending.get("renames").size());
		JsonNode groups = pending.get("groups");
		assertEquals(1, groups.size(), groups.toString());
		JsonNode group = groups.get(0);
		assertEquals("namespace", group.get("kind").asText());
		assertEquals(EX, group.get("old_namespace").asText());
		assertEquals(newNamespace, group.get("new_namespace").asText());
		assertEquals(count, group.get("renames").size());
		// El prefijo `:` cambio de valor: una sola fila, con los dos lados.
		assertEquals(1, group.get("prefixes").size());
		assertEquals(": " + EX, group.get("prefixes").get(0).get("before").asText());
		assertEquals(": " + newNamespace, group.get("prefixes").get(0).get("after").asText());
		JsonNode header = pending.get("header");
		assertEquals(1, header.size(), header.toString());

		// Volver al espacio original no deja nada: ni renombres ni grupo.
		p.changeNamespace(newNamespace, EX);
		JsonNode reverted = JSON.readTree(p.getPendingChangesJson(0));
		assertEquals(0, reverted.get("groups").size(), reverted.toString());
		assertEquals(0, reverted.get("renames").size());
		assertFalse(p.hasPendingChanges());
	}

	@Test
	@DisplayName("una fusion viaja como una operacion, con los axiomas que movio")
	void mergeIsGrouped(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK:MERGED", p.renameEntity(EX + "Tomate", EX + "Queso", true));

		JsonNode pending = JSON.readTree(p.getPendingChangesJson(0));
		JsonNode groups = pending.get("groups");
		assertEquals(1, groups.size(), groups.toString());
		JsonNode group = groups.get(0);
		assertEquals("merge", group.get("kind").asText());
		assertEquals(EX + "Tomate", group.get("old_iri").asText());
		assertEquals(EX + "Queso", group.get("new_iri").asText());
		assertEquals("OntologyClass", group.get("entity_kind").asText());
		// Cada axioma del grupo es uno de los que el diff lista sueltos.
		java.util.Set<String> loose = new java.util.HashSet<>();
		pending.get("added").forEach(row -> loose.add(row.get("canonical").asText()));
		pending.get("removed").forEach(row -> loose.add(row.get("canonical").asText()));
		assertTrue(group.get("removed").size() > 0, group.toString());
		group.get("added").forEach(c -> assertTrue(loose.contains(c.asText()), c.asText()));
		group.get("removed").forEach(c -> assertTrue(loose.contains(c.asText()), c.asText()));

		// Renombrar despues la entidad que quedo no le hace perder sus axiomas.
		assertEquals("OK", p.renameEntity(EX + "Queso", EX + "Lacteo"));
		JsonNode after = JSON.readTree(p.getPendingChangesJson(0)).get("groups");
		assertEquals(EX + "Lacteo", after.get(0).get("new_iri").asText());
		assertEquals(group.get("removed").size(), after.get(0).get("removed").size());
	}

	@Test
	@DisplayName("si una IRI destino esta ocupada no se mueve ninguna")
	void takenTargetMovesNothing(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addClass("http://example.org/otro#Queso"));

		String error = p.changeNamespace(EX, "http://example.org/otro#");
		assertTrue(error.startsWith("ERROR:"), error);
		assertTrue(p.getClasses().contains(EX + "Margherita"));
		assertTrue(p.changeNamespace(EX, "sin-esquema#").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("mudar el espacio en un lote deja lo mismo que el renombrador de la OWL API de a una")
	void namespaceMatchesOwlApiRenamer(@TempDir Path dir) throws Exception {
		// Las IRIs que el indice de referencias no ve: como valor de una
		// anotacion, en la anotacion de un axioma y de la ontologia, y como
		// dominio y rango de una propiedad de anotacion.
		String a = "http://example.org/a#";
		Path file = dir.resolve("a.ttl");
		Files.writeString(file, String.join("\n",
				"@prefix : <" + a + "> .",
				"@prefix owl: <http://www.w3.org/2002/07/owl#> .",
				"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
				"<http://example.org/a> a owl:Ontology ; rdfs:seeAlso :B .",
				":A a owl:Class ; rdfs:label \"A\" ; rdfs:seeAlso :B .",
				":B a owl:Class ; rdfs:subClassOf :A .",
				"[] a owl:Axiom ; owl:annotatedSource :B ; owl:annotatedProperty rdfs:subClassOf ;",
				"  owl:annotatedTarget :A ; rdfs:comment \"por que\" ; rdfs:seeAlso :C .",
				":C a owl:Class .",
				":p a owl:AnnotationProperty ; rdfs:domain :A ; rdfs:range :C .",
				":q a owl:ObjectProperty ; rdfs:domain :A .",
				":i a owl:NamedIndividual , :A ; :q :i .",
				"<http://example.org/otro#X> a owl:Class ; rdfs:seeAlso :A ; rdfs:subClassOf :C .",
				""));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		String newNamespace = "http://example.org/b#";

		JsonNode result = JSON.readTree(p.changeNamespace(a, newNamespace));

		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLOntology expected = m.loadOntologyFromOntologyDocument(file.toFile());
		OWLEntityRenamer renamer = new OWLEntityRenamer(m, Set.of(expected));
		Set<IRI> own = new java.util.LinkedHashSet<>();
		expected.getSignature().stream()
				.filter(entity -> !entity.isBuiltIn() && entity.getIRI().toString().startsWith(a))
				.forEach(entity -> own.add(entity.getIRI()));
		for (IRI iri : own) {
			m.applyChanges(renamer.changeIRI(iri, IRI.create(newNamespace + iri.getShortForm())));
		}

		assertEquals(own.size(), result.get("renamed").asInt());
		assertEquals(new HashSet<>(expected.getAxioms()), new HashSet<>(p.ontology().getAxioms()));
		assertEquals(new HashSet<>(expected.getAnnotations()), new HashSet<>(p.ontology().getAnnotations()));
		JsonNode pending = JSON.readTree(p.getPendingChangesJson(0));
		assertEquals(0, pending.get("added_total").asInt(), pending.toString());
		assertEquals(0, pending.get("removed_total").asInt(), pending.toString());
		assertEquals(own.size(), pending.get("renames").size());
	}

	@Test
	@DisplayName("mudar el espacio de veinte mil clases termina en segundos")
	void largeNamespaceIsFast(@TempDir Path dir) throws Exception {
		String base = "http://example.org/grande#";
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/grande"));
		List<OWLAxiom> axioms = new ArrayList<>();
		for (int i = 0; i < 20_000; i++) {
			OWLClass className = f.getOWLClass(IRI.create(base + "C" + i));
			axioms.add(f.getOWLDeclarationAxiom(className));
			axioms.add(f.getOWLAnnotationAssertionAxiom(
					f.getRDFSLabel(), className.getIRI(), f.getOWLLiteral("clase " + i)));
			if (i > 0) {
				axioms.add(f.getOWLSubClassOfAxiom(className, f.getOWLClass(IRI.create(base + "C" + (i / 2)))));
			}
		}
		m.addAxioms(o, axioms);
		Path file = dir.resolve("grande.ofn");
		try (java.io.OutputStream out = Files.newOutputStream(file)) {
			m.saveOntology(o, new FunctionalSyntaxDocumentFormat(), out);
		}
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		// Un cambio previo, para que el diario tenga algo que reescribir.
		assertEquals("OK", p.addSubClassOf(base + "C7", base + "C5"));

		long start = System.nanoTime();
		JsonNode result = JSON.readTree(p.changeNamespace(base, "http://example.org/mudada#"));
		long millis = (System.nanoTime() - start) / 1_000_000;

		assertEquals(20_000, result.get("renamed").asInt());
		// De a una eran minutos: cada renombre recorria la ontologia entera, y
		// buscar una entidad por IRI recorria la firma. Ahora es un segundo.
		assertTrue(millis < 10_000, millis + " ms");
		JsonNode pending = JSON.readTree(p.getPendingChangesJson(0));
		assertEquals(20_000, pending.get("renames").size());
		// El cambio previo sigue anotado, ya con las IRIs nuevas.
		assertEquals(1, pending.get("added_total").asInt(), pending.toString());
		assertTrue(p.ontology().containsAxiom(f.getOWLSubClassOfAxiom(
				f.getOWLClass(IRI.create("http://example.org/mudada#C7")),
				f.getOWLClass(IRI.create("http://example.org/mudada#C5")))));
	}

	// ---- Tipos de datos ----------------------------------------------------

	@Test
	@DisplayName("un tipo propio se define con facetas y se lista con las propiedades")
	void datatypeWithFacets(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.addDatatypeDefinition(EX + "edadAdulta", "xsd:integer[>= 18]"));
		JsonNode details = JSON.readTree(OntologyJson.datatypeDetails(p, EX + "edadAdulta"));
		assertFalse(details.get("builtin").asBoolean());
		String definition = details.get("definitions").get(0).get("expression").asText();
		assertTrue(definition.contains("18"), definition);

		List<String> datatypes = TestJson.stringList(
				JSON.readTree(p.getPropertiesJson(null)).get("datatypes"));
		assertTrue(datatypes.contains(EX + "edadAdulta"), datatypes.toString());
		// Los de OWL 2 estan aunque la ontologia no los use, como en Protege.
		assertTrue(datatypes.contains(XSD + "nonNegativeInteger"), datatypes.toString());
		assertTrue(datatypes.contains("http://www.w3.org/2002/07/owl#real"), datatypes.toString());

		// Lo que el panel muestra es lo que vuelve para quitarla.
		assertEquals("OK", p.removeDatatypeDefinition(EX + "edadAdulta", definition));
		assertTrue(p.getDatatypeDefinitions(EX + "edadAdulta").isEmpty());
	}

	@Test
	@DisplayName("un tipo se define tambien como enumeracion, y lo que no parsea se rechaza")
	void enumeratedDatatypeAndError(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		assertEquals("OK", p.addDatatypeDefinition(EX + "edadAdulta", "{\"18\", \"21\"}"));
		String error = p.addDatatypeDefinition(EX + "edadAdulta", "xsd:integer[>= ");
		assertTrue(error.startsWith("ERROR:"), error);
		assertFalse(error.contains("Expected one of"), "no se muestra el texto del parser: " + error);
		assertTrue(p.addDatatypeDefinition(XSD + "integer", "xsd:int").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("los usos de un tipo incluyen la definicion de otro, con su texto y su duenio")
	void usageInDefinition(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addDatatypeDefinition(EX + "edadAdulta", "xsd:integer[>= 18]"));

		JsonNode usages = JSON.readTree(p.getEntityUsageJson(XSD + "integer", 50));
		assertEquals(1, usages.get("total").asInt());
		JsonNode group = usages.get("groups").get(0);
		assertEquals(EX + "edadAdulta", group.get("subject").asText());
		assertEquals("Datatype", group.get("kind").asText());
		String text = group.get("axioms").get(0).get("manchesterIris").asText();
		assertTrue(text.contains(EX + "edadAdulta") && text.contains("integer") && text.contains("18"), text);
	}

	@Test
	@DisplayName("nombrar una clase en una definicion de tipo lo dice, en vez del texto del parser")
	void definitionNamingAClass(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);

		// Como lo manda el frontend, con la IRI entera, y como se lo escribe.
		assertEquals("ERROR:\"Queso\" es una clase: una definicion solo puede usar tipos de datos y valores.",
				p.addDatatypeDefinition(EX + "edadAdulta", "<" + EX + "Queso>"));
		assertEquals("ERROR:\"Queso\" es una clase: una definicion solo puede usar tipos de datos y valores.",
				p.addDatatypeDefinition(EX + "edadAdulta", "Queso"));
		assertEquals("ERROR:\"queso\" es una clase: una definicion solo puede usar tipos de datos y valores.",
				p.addDatatypeDefinition(EX + "edadAdulta", "queso"));
		assertEquals("ERROR:\"tieneCobertura\" es una propiedad de objeto: una definicion solo puede usar"
				+ " tipos de datos y valores.", p.addDatatypeDefinition(EX + "edadAdulta", "tieneCobertura"));

		String unknown = p.addDatatypeDefinition(EX + "edadAdulta", "cualquiercosa");
		assertTrue(unknown.startsWith("ERROR:No se entiende \"cualquiercosa\"."), unknown);
		assertFalse(unknown.contains("Expected one of"), unknown);
	}

	@Test
	@DisplayName("un valor puede tener un tipo propio, y eliminar el tipo se lo lleva")
	void useAndDeleteDatatype(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addDatatype(EX + "codigo"));
		assertEquals("OK", p.addIndividual(EX + "ana"));
		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "edad", "A-12", EX + "codigo", ""));

		assertEquals("OK", p.removeDatatype(EX + "codigo"));
		assertFalse(p.getDatatypes().contains(EX + "codigo"));
		assertEquals(0, p.ontology().getAxiomCount(AxiomType.DATA_PROPERTY_ASSERTION));
		assertTrue(p.removeDatatype(XSD + "integer").startsWith("ERROR:"));
	}

	@Test
	@DisplayName("los usos de un tipo cuentan donde se lo nombra, no cada literal de ese tipo")
	void datatypeUsages(@TempDir Path dir) throws Exception {
		ProjectOntology p = load(dir);
		assertEquals("OK", p.addIndividual(EX + "ana"));
		// Un valor entero y una etiqueta con idioma: literales, no menciones.
		assertEquals("OK", p.addDataPropertyAssertion(EX + "ana", EX + "edad", "30", XSD + "integer", ""));
		assertEquals("OK", p.addAnnotationAssertion(EX + "ana", "http://www.w3.org/2000/01/rdf-schema#label",
				"Ana", "es", ""));
		JsonNode withoutUsages = JSON.readTree(p.getEntityUsageJson(XSD + "integer", 50));
		assertEquals(0, withoutUsages.get("total").asInt(), withoutUsages.toString());
		assertEquals(0, JSON.readTree(p.getEntityUsageJson(
				"http://www.w3.org/1999/02/22-rdf-syntax-ns#langString", 50)).get("total").asInt());

		// Nombrado como rango o en una definicion, si es un uso.
		assertEquals("OK", p.addDatatypeDefinition(EX + "edadAdulta", "xsd:integer[>= 18]"));
		assertEquals(1, JSON.readTree(p.getEntityUsageJson(XSD + "integer", 50)).get("total").asInt());
	}
}
