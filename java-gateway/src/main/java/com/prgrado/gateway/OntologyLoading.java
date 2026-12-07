package com.prgrado.gateway;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.OBODocumentFormat;
import org.semanticweb.owlapi.formats.OWLXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RioTurtleDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.io.OWLParserFactory;
import org.semanticweb.owlapi.model.MissingImportHandlingStrategy;
import org.semanticweb.owlapi.model.OWLOntologyLoaderConfiguration;
import org.semanticweb.owlapi.model.OWLOntologyManager;

/**
 * El único lugar donde se arma un manager para leer ontologías.
 *
 * Toda carga —subir un .owl, cambiar de archivo, un import, el diff de una
 * restauración, una exportación— pasa por acá, para que las defensas sean las
 * mismas en todos lados y no dependan de que alguien se acuerde:
 *
 * - **Solo las sintaxis que se aceptan**: RDF/XML, Turtle, OWL/XML, funcional,
 *   Manchester y OBO, las de Protégé. La OWL API trae veinte parsers, y prueba
 *   todos con un documento que no reconoce. Entre los que sobran están JSON-LD
 *   —que puede ir a buscar "contextos" a la red por su cuenta— y RDFa: cada uno
 *   es una puerta más para un archivo armado para atacar al parser.
 * - **Imports por `SafeIriMapper`**: primero el proyecto, después la web con
 *   cuidado, y si no, faltante. La OWL API nunca sale a la red sola.
 * - **Un import que no resuelve no aborta**, como hasta ahora: la ontología se
 *   carga sin él y se avisa.
 * - **Un archivo que no se pudo leer no queda abierto**: ver `ClosingFileSource`.
 *
 * Las bombas de expansión de XML ya las corta el JDK: la OWL API sube el límite
 * de cantidad de expansiones para las ontologías que usan muchas entidades
 * (`&pizza;`), pero el tope de tamaño acumulado de `FEATURE_SECURE_PROCESSING`
 * sigue en pie. Lo prueba `SafeImportsTest`.
 */
final class OntologyLoading {

	/** Las sintaxis que se aceptan. Turtle va dos veces: con `owlapi-rio`, lo lee Rio. */
	private static final Set<String> ACCEPTED_FORMATS = Set.of(
			RDFXMLDocumentFormat.class.getName(),
			TurtleDocumentFormat.class.getName(),
			RioTurtleDocumentFormat.class.getName(),
			OWLXMLDocumentFormat.class.getName(),
			FunctionalSyntaxDocumentFormat.class.getName(),
			ManchesterSyntaxDocumentFormat.class.getName(),
			OBODocumentFormat.class.getName());

	private OntologyLoading() {
	}

	/**
	 * Un manager con solo los parsers que se aceptan y los imports resueltos por
	 * el mapper dado.
	 *
	 * @param mapper de dónde sale cada import.
	 * @return el manager, vacío.
	 */
	static OWLOntologyManager newManager(SafeIriMapper mapper) {
		OWLOntologyManager manager = OWLManager.createOWLOntologyManager();
		List<OWLParserFactory> rejected = new ArrayList<>();
		for (OWLParserFactory parser : manager.getOntologyParsers()) {
			String format = parser.getSupportedFormat().createFormat().getClass().getName();
			if (!ACCEPTED_FORMATS.contains(format)) {
				rejected.add(parser);
			}
		}
		manager.getOntologyParsers().remove(rejected.toArray(new OWLParserFactory[0]));
		manager.getIRIMappers().clear();
		manager.getIRIMappers().add(mapper);
		return manager;
	}

	/**
	 * Cómo se carga: un import que no resuelve no aborta.
	 *
	 * Es lo que permite abrir ontologías publicadas hace años, cuyos imports ya no
	 * existen. La ontología queda sin esos axiomas y se avisa cuáles faltaron.
	 *
	 * @return la configuración.
	 */
	static OWLOntologyLoaderConfiguration configuration() {
		return new OWLOntologyLoaderConfiguration()
				.setMissingImportHandlingStrategy(MissingImportHandlingStrategy.SILENT);
	}
}
