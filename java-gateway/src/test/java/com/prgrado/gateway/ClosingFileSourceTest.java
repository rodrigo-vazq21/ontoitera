package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Lo que se subió y resultó inválido tiene que poder borrarse enseguida.
 *
 * En Linux borrar un archivo abierto funciona, así que estos tests solo fallan de
 * verdad en Windows, que es donde se notaba: el archivo quedaba en la carpeta del
 * proyecto hasta que pasara el recolector.
 */
class ClosingFileSourceTest {

	/** Un RDF/XML cortado a la mitad, que ningún parser puede leer. */
	private static final String CUT = """
			<?xml version="1.0"?>
			<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
			     xmlns:owl="http://www.w3.org/2002/07/owl#">
			    <owl:Class rdf:about="http://example.org/c#Piz""";

	@Test
	@DisplayName("un archivo que no se pudo cargar se puede borrar enseguida")
	void aFailedLoadLeavesTheFileFree(@TempDir Path dir) throws IOException {
		Path file = dir.resolve(".upload.tmp");
		Files.writeString(file, CUT);

		String response = new ProjectOntology().loadOntology(file.toString(), dir.toString());

		assertTrue(response.startsWith("ERROR:"), response);
		Files.delete(file);
	}

	@Test
	@DisplayName("un Turtle que no se pudo convertir se puede borrar enseguida")
	void aFailedConversionLeavesTheFileFree(@TempDir Path dir) throws IOException {
		Path file = dir.resolve("roto.ttl");
		Files.writeString(file, "esto no es turtle <<<");

		String response = new OWLGateway().convertOntology(
				file.toString(), dir.resolve("salida.owl").toString(), "rdfxml");

		assertTrue(response.startsWith("ERROR:"), response);
		Files.delete(file);
	}
}
