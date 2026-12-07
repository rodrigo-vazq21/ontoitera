package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.FileOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.OWLXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RioTurtleDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLDocumentFormat;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * Con que sintaxis se guarda y se exporta una ontologia.
 *
 * Antes se guardaba siempre en RDF/XML, asi que un archivo en otra sintaxis
 * salia convertido en el primer guardado y ese commit reescribia el archivo
 * entero.
 */
class SaveFormatTest {

	private static final String BASE = "http://example.org/formato#";

	/**
	 * Una ontologia chica escrita en la sintaxis pedida, con un prefijo propio.
	 *
	 * El prefijo es para ver que sobrevive: es lo primero que se pierde cuando
	 * se escribe con un formato armado de cero.
	 */
	private Path writeAs(Path dir, String name, OWLDocumentFormat format) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLDataFactory f = m.getOWLDataFactory();
		OWLOntology o = m.createOntology(IRI.create("http://example.org/formato"));
		m.addAxiom(o, f.getOWLSubClassOfAxiom(
				f.getOWLClass(IRI.create(BASE + "Pizza")),
				f.getOWLClass(IRI.create(BASE + "Comida"))));
		m.addAxiom(o, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(BASE + "Pizza"))));
		m.addAxiom(o, f.getOWLDeclarationAxiom(f.getOWLClass(IRI.create(BASE + "Comida"))));

		if (format.isPrefixOWLDocumentFormat()) {
			format.asPrefixOWLDocumentFormat().setPrefix("piz:", BASE);
		}

		Path file = dir.resolve(name);
		try (FileOutputStream out = new FileOutputStream(file.toFile())) {
			m.saveOntology(o, format, out);
		}
		return file;
	}

	/** Con que formato se lee un archivo, y cuantos axiomas logicos trae. */
	private static OWLDocumentFormat formatOf(Path file) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		OWLOntology o = m.loadOntologyFromOntologyDocument(file.toFile());
		return m.getOntologyFormat(o);
	}

	private static int logicalAxiomCount(Path file) throws Exception {
		OWLOntologyManager m = OWLManager.createOWLOntologyManager();
		return m.loadOntologyFromOntologyDocument(file.toFile()).getLogicalAxiomCount();
	}

	/** Carga, cambia algo y guarda: el caso real de un primer guardado. */
	private static void loadAndSave(Path file) {
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(file.toString()).startsWith("OK:"));
		p.addClass(BASE + "Calzone");
		assertEquals("OK", p.saveOntology(file.toString()));
	}

	@Test
	@DisplayName("un .owl en OWL/XML se guarda en OWL/XML")
	void saveKeepsOwlXml(@TempDir Path dir) throws Exception {
		Path file = writeAs(dir, "owlxml.owl", new OWLXMLDocumentFormat());
		loadAndSave(file);
		assertTrue(formatOf(file) instanceof OWLXMLDocumentFormat,
				String.valueOf(formatOf(file)));
	}

	@Test
	@DisplayName("un .owl en Turtle se guarda en Turtle")
	void saveKeepsTurtle(@TempDir Path dir) throws Exception {
		// Con owlapi-rio en el classpath, un Turtle se lee como
		// RioTurtleDocumentFormat. Mirando solo TurtleDocumentFormat se seguia
		// convirtiendo a RDF/XML.
		Path file = writeAs(dir, "turtle.owl", new TurtleDocumentFormat());
		loadAndSave(file);
		OWLDocumentFormat readFormat = formatOf(file);
		assertTrue(readFormat instanceof TurtleDocumentFormat || readFormat instanceof RioTurtleDocumentFormat,
				String.valueOf(readFormat));
	}

	@Test
	@DisplayName("un .owl en sintaxis funcional se guarda en sintaxis funcional")
	void saveKeepsFunctional(@TempDir Path dir) throws Exception {
		Path file = writeAs(dir, "funcional.owl", new FunctionalSyntaxDocumentFormat());
		loadAndSave(file);
		assertTrue(formatOf(file) instanceof FunctionalSyntaxDocumentFormat,
				String.valueOf(formatOf(file)));
	}

	@Test
	@DisplayName("Manchester no se usa para guardar: cae a RDF/XML con sus prefijos")
	void manchesterCaeARdfXml(@TempDir Path dir) throws Exception {
		// Manchester no tiene sintaxis para todo OWL 2: guardar en ella podria
		// perder axiomas. Cambiar la sintaxis es preferible a eso.
		Path file = writeAs(dir, "manchester.owl", new ManchesterSyntaxDocumentFormat());
		loadAndSave(file);
		assertTrue(formatOf(file) instanceof RDFXMLDocumentFormat,
				String.valueOf(formatOf(file)));
		// Y el prefijo propio no se pierde en el cambio.
		String text = Files.readString(file);
		assertTrue(text.contains("xmlns:piz=\"" + BASE + "\""), text);
	}

	@Test
	@DisplayName("exportar escribe cada sintaxis con los mismos axiomas")
	void exportEachSyntax(@TempDir Path dir) throws Exception {
		Path source = writeAs(dir, "origen.owl", new RDFXMLDocumentFormat());
		int expected = logicalAxiomCount(source);
		ProjectOntology p = new ProjectOntology();

		String[][] cases = {
			{"rdfxml", "RDFXML"}, {"turtle", "Turtle"}, {"owlxml", "OWLXML"},
			{"functional", "FunctionalSyntax"}, {"manchester", "ManchesterSyntax"},
		};
		for (String[] testCase : cases) {
			Path target = dir.resolve("copia-" + testCase[0]);
			assertEquals("OK", p.convertOntology(source.toString(), testCase[0], target.toString()),
					testCase[0]);

			OWLDocumentFormat readFormat = formatOf(target);
			assertTrue(readFormat.getClass().getSimpleName().contains(testCase[1]),
					testCase[0] + " se leyo como " + readFormat.getClass().getSimpleName());
			assertEquals(expected, logicalAxiomCount(target), testCase[0]);
		}
	}

	@Test
	@DisplayName("exportar no toca la ontologia abierta")
	void exportDoesNotTouchOpenOntology(@TempDir Path dir) throws Exception {
		Path source = writeAs(dir, "abierta.owl", new RDFXMLDocumentFormat());
		ProjectOntology p = new ProjectOntology();
		p.loadOntology(source.toString());
		p.addClass(BASE + "SinGuardar");

		Path target = dir.resolve("exportada.ttl");
		assertEquals("OK", p.convertOntology(source.toString(), "turtle", target.toString()));

		// La copia es del archivo, no de la memoria: lo que no se guardo no va.
		assertTrue(!Files.readString(target).contains("SinGuardar"));
		// Y la abierta sigue con su cambio pendiente.
		assertTrue(p.hasPendingChanges());
	}

	@Test
	@DisplayName("un formato desconocido se rechaza")
	void unknownFormatIsRejected(@TempDir Path dir) throws Exception {
		Path source = writeAs(dir, "x.owl", new RDFXMLDocumentFormat());
		String result = new ProjectOntology()
				.convertOntology(source.toString(), "docx", dir.resolve("y").toString());
		assertTrue(result.startsWith("ERROR:"), result);
	}
}
