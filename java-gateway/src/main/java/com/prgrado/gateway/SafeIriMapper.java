package com.prgrado.gateway;

import java.io.File;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyIRIMapper;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.util.AutoIRIMapper;

/**
 * De dónde sale el documento de cada `owl:imports`.
 *
 * En orden:
 *
 * 1. Las ontologías del proyecto: los archivos de **su** carpeta, por la IRI de
 *    la ontología que declara cada uno. Nunca la carpeta de otro proyecto, ni la
 *    del archivo que se está cargando —que en una restauración es un temporal del
 *    sistema, compartido con todo lo demás—.
 * 2. La web, con `SafeImportFetcher`, si esta carga la permite.
 * 3. Nada: el import queda faltante.
 *
 * El tercer caso no devuelve null, devuelve un documento local que no existe. Si
 * un mapper devuelve null la OWL API usa la IRI tal cual y la va a buscar por su
 * cuenta —a la web, o al disco si es `file:`—, que es justo lo que este mapper
 * existe para impedir.
 *
 * Una instancia es de una sola carga: anota qué se bajó y por qué faltó cada uno.
 */
final class SafeIriMapper implements OWLOntologyIRIMapper {

	private static final long serialVersionUID = 1L;

	private final transient AutoIRIMapper project;
	private final File projectFolder;
	private final transient SafeImportFetcher fetcher;
	/** Lo que no se pudo resolver, con el motivo. */
	private final Map<String, String> failures = new ConcurrentHashMap<>();
	/** Documento bajado a la IRI de la que se bajó. */
	private final Map<IRI, IRI> downloaded = new ConcurrentHashMap<>();
	private final File missing;

	/**
	 * @param projectFolder la carpeta del proyecto, o null para no leer nada del disco.
	 * @param fetcher con qué bajar de la web, o null para no bajar nada.
	 */
	SafeIriMapper(File projectFolder, SafeImportFetcher fetcher) {
		boolean usable = projectFolder != null && projectFolder.isDirectory();
		this.projectFolder = usable ? projectFolder : null;
		this.project = usable ? new AutoIRIMapper(projectFolder, false) : null;
		this.fetcher = fetcher;
		this.missing = new File(System.getProperty("java.io.tmpdir"),
				"ontoitera-import-faltante-" + UUID.randomUUID() + ".owl");
	}

	@Override
	public IRI getDocumentIRI(IRI ontologyIRI) {
		String text = ontologyIRI.toString();

		if (project != null) {
			IRI local = project.getDocumentIRI(ontologyIRI);
			if (local != null) {
				return local;
			}
			// Protégé a veces declara el import con la ruta del archivo en la
			// máquina de quien lo hizo. Si el proyecto tiene un archivo con ese
			// nombre, es ese; la ruta de otra máquina no se lee nunca.
			File byName = projectFileNamed(text);
			if (byName != null) {
				return IRI.create(byName);
			}
		}

		if (fetcher == null) {
			failures.put(text, "no está entre las ontologías del proyecto");
			return IRI.create(missing);
		}
		try {
			IRI document = IRI.create(fetcher.fetch(text));
			downloaded.put(document, ontologyIRI);
			return document;
		} catch (SafeImportFetcher.Refused refused) {
			failures.put(text, "no está entre las ontologías del proyecto, y de la web "
					+ refused.getMessage());
			return IRI.create(missing);
		}
	}

	/**
	 * Por qué no se pudo resolver cada import, de lo que se intentó en esta carga.
	 *
	 * @return IRI del import a motivo.
	 */
	Map<String, String> failures() {
		return new LinkedHashMap<>(failures);
	}

	/**
	 * Devuelve a cada ontología bajada la IRI de la que vino.
	 *
	 * Se cargó desde un temporal, y la OWL API recuerda ese archivo como su
	 * documento: la ficha de imports la mostraría como un archivo del proyecto. Y
	 * el temporal se borra al terminar la carga.
	 *
	 * @param manager el manager donde quedaron cargadas.
	 */
	void restoreDocumentIris(OWLOntologyManager manager) {
		for (OWLOntology loaded : manager.getOntologies()) {
			IRI original = downloaded.get(manager.getOntologyDocumentIRI(loaded));
			if (original != null) {
				manager.setOntologyDocumentIRI(loaded, original);
			}
		}
	}

	/** Un archivo del proyecto con el mismo nombre que el de una IRI `file:`. */
	private File projectFileNamed(String iri) {
		if (projectFolder == null || !iri.regionMatches(true, 0, "file:", 0, 5)) {
			return null;
		}
		try {
			String path = new URI(iri).getPath();
			if (path == null || path.isEmpty()) {
				return null;
			}
			// Solo el último tramo, así que el archivo está directamente en la
			// carpeta del proyecto: `..` es lo único que podría sacarlo de ahí.
			String name = new File(path).getName();
			File candidate = new File(projectFolder, name);
			return !name.isEmpty() && !name.equals("..") && candidate.isFile() ? candidate : null;
		} catch (Exception malformed) {
			return null;
		}
	}
}
