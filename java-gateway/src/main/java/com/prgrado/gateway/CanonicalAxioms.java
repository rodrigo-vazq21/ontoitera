package com.prgrado.gateway;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLEntity;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.util.DefaultPrefixManager;

/**
 * Volver de la forma canonica de un axioma al axioma.
 *
 * La auditoria y la revision de lo que sugirio la API de enriquecimiento
 * identifican cada axioma por su forma canonica (sintaxis funcional con las
 * IRIs enteras, en una linea; ver `ProjectOntology.canonicalAxiom`). Para
 * rechazar una sugerencia hay que poder hacer el camino inverso: encontrar ese
 * axioma en la ontologia cargada, o reconstruirlo para volver a agregarlo.
 *
 * Se parsea con el parser de sintaxis funcional de la OWL API, envolviendo los
 * axiomas en un documento minimo con los prefijos que el render deja (`owl:`,
 * `rdf:`, `rdfs:`, `xsd:`, `xml:`): son los de la especificacion y no dependen
 * de la ontologia.
 *
 * La forma canonica aplasta los espacios, asi que un literal con saltos de
 * linea vuelve con espacios. Por eso buscar no se queda en `containsAxiom`: si
 * el axioma parseado no esta tal cual, se buscan entre los que nombran a sus
 * entidades los que renderizan igual, que es la misma comparacion que hace la
 * auditoria.
 */
final class CanonicalAxioms {

	/** Clase de utilidades: no se instancia. */
	private CanonicalAxioms() {
	}

	/** Un id de nodo en blanco en la forma canonica (`_:genid123`). */
	private static final java.util.regex.Pattern BLANK_ID =
			java.util.regex.Pattern.compile("_:[^\\s()]+");

	/**
	 * La forma canonica sin los ids de los nodos en blanco.
	 *
	 * Esos ids los inventa cada carga, asi que el mismo axioma leido dos veces
	 * se escribe distinto. Sin ellos, dos axiomas con nodos en blanco se
	 * comparan por lo que dicen.
	 */
	static String withoutBlankIds(String canonical) {
		return canonical == null ? "" : BLANK_ID.matcher(canonical).replaceAll("_:x");
	}

	/** Los prefijos que el render canonico puede dejar, declarados. */
	private static String prefixes() {
		StringBuilder header = new StringBuilder();
		DefaultPrefixManager defaults = new DefaultPrefixManager();
		for (Map.Entry<String, String> entry : defaults.getPrefixName2PrefixMap().entrySet()) {
			String name = entry.getKey();
			if (name.isEmpty() || ":".equals(name)) {
				continue;
			}
			header.append("Prefix(").append(name).append("=<").append(entry.getValue()).append(">)\n");
		}
		return header.toString();
	}

	/**
	 * Parsea un lote de axiomas canonicos.
	 *
	 * Primero todos juntos, que es un solo documento; si alguno no se puede
	 * leer, uno por uno para no perder los demas. Cada axioma parseado se
	 * asocia a su texto renderizandolo de nuevo con el mismo render: la forma
	 * canonica es idempotente, asi que vuelve el mismo texto.
	 *
	 * @param canonicals los textos.
	 * @param render el render canonico de la ontologia que pregunta.
	 * @return texto canonico -> axioma; los que no se pudieron leer no estan.
	 */
	static Map<String, OWLAxiom> parse(List<String> canonicals, Function<OWLAxiom, String> render) {
		Map<String, OWLAxiom> parsed = new HashMap<>();
		if (canonicals == null || canonicals.isEmpty()) {
			return parsed;
		}

		OWLOntologyManager manager = OWLManager.createOWLOntologyManager();
		String header = prefixes();

		List<OWLAxiom> all = parseDocument(manager, header, canonicals, 0);
		if (all != null) {
			for (OWLAxiom axiom : all) {
				parsed.put(render.apply(axiom), axiom);
			}
			// El texto renderizado deberia coincidir siempre; si alguno no
			// coincide (un render distinto por anotaciones, por ejemplo) se lo
			// intenta solo, abajo.
		}

		int counter = 1;
		for (String canonical : canonicals) {
			if (parsed.containsKey(canonical)) {
				continue;
			}
			List<OWLAxiom> single = parseDocument(manager, header, List.of(canonical), counter++);
			if (single != null && single.size() == 1) {
				parsed.put(canonical, single.get(0));
			}
		}
		return parsed;
	}

	private static List<OWLAxiom> parseDocument(
			OWLOntologyManager manager, String header, List<String> canonicals, int counter) {
		StringBuilder document = new StringBuilder(header);
		document.append("Ontology(<urn:ontoitera:canonical:").append(counter).append(">\n");
		for (String canonical : canonicals) {
			document.append(canonical).append('\n');
		}
		document.append(")\n");

		OWLOntology parsed = null;
		try {
			parsed = manager.loadOntologyFromOntologyDocument(
					new StringDocumentSource(document.toString(),
							IRI.create("urn:ontoitera:canonical-doc:" + counter),
							new FunctionalSyntaxDocumentFormat(), null));
			return new ArrayList<>(parsed.getAxioms());
		} catch (Exception exception) {
			return null;
		} finally {
			if (parsed != null) {
				manager.removeOntology(parsed);
			}
		}
	}

	/** Si dos formas canonicas son el mismo axioma, sin mirar ids de nodos en blanco. */
	private static boolean same(String wanted, String candidate) {
		if (wanted.equals(candidate)) {
			return true;
		}
		return wanted.contains("_:") && withoutBlankIds(wanted).equals(withoutBlankIds(candidate));
	}

	/**
	 * El axioma de la ontologia cuyo texto canonico es `canonical`, o null.
	 *
	 * Dos axiomas con nodos en blanco que solo difieren en los ids dicen lo
	 * mismo: devuelve el primero que encuentra.
	 *
	 * @param ontology donde buscar.
	 * @param canonical el texto.
	 * @param parsed el axioma que salio de parsear ese texto, si salio.
	 * @param render el render canonico.
	 */
	static OWLAxiom find(OWLOntology ontology, String canonical, OWLAxiom parsed,
			Function<OWLAxiom, String> render) {
		if (ontology == null || parsed == null) {
			return null;
		}
		if (ontology.containsAxiom(parsed)) {
			return parsed;
		}

		// Las anotaciones sobre una IRI no nombran a la entidad en su firma.
		if (parsed instanceof OWLAnnotationAssertionAxiom annotation
				&& annotation.getSubject() instanceof IRI subject) {
			for (OWLAnnotationAssertionAxiom candidate : ontology.getAnnotationAssertionAxioms(subject)) {
				if (same(canonical, render.apply(candidate))) {
					return candidate;
				}
			}
			return null;
		}

		OWLEntity anchor = null;
		for (OWLEntity entity : parsed.getSignature()) {
			if (entity.isBuiltIn()) {
				continue;
			}
			anchor = entity;
			break;
		}
		if (anchor == null) {
			return null;
		}
		for (OWLAxiom candidate : ontology.getReferencingAxioms(anchor)) {
			if (candidate.getAxiomType() == parsed.getAxiomType()
					&& same(canonical, render.apply(candidate))) {
				return candidate;
			}
		}
		return null;
	}
}
