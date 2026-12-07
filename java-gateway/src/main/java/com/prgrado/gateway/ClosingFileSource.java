package com.prgrado.gateway;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.semanticweb.owlapi.io.FileDocumentSource;
import org.semanticweb.owlapi.model.OWLDocumentFormat;

/**
 * Un archivo para la OWL API, que queda libre al terminar aunque la carga falle.
 *
 * Con un documento que no reconoce, la OWL API prueba un parser tras otro, y cada
 * uno abre el archivo. Alguno no lo cierra al fallar: queda abierto hasta que pase
 * el recolector, y en Windows mientras tanto no se puede borrar. Lo que se subió
 * y resultó inválido se quedaba en la carpeta del proyecto.
 *
 * Por eso se anota cada stream que se entrega y se cierran todos al salir. Se usa
 * con try-with-resources alrededor de la carga.
 */
final class ClosingFileSource extends FileDocumentSource implements AutoCloseable {

	private final List<InputStream> opened = new ArrayList<>();

	/**
	 * Un archivo de formato desconocido: la OWL API prueba sus parsers.
	 *
	 * @param file el archivo.
	 */
	ClosingFileSource(File file) {
		super(file);
	}

	/**
	 * Un archivo de formato conocido.
	 *
	 * @param file el archivo.
	 * @param format su formato.
	 * @param mime su tipo MIME.
	 */
	ClosingFileSource(File file, OWLDocumentFormat format, String mime) {
		super(file, format, mime);
	}

	@Override
	public Optional<InputStream> getInputStream() {
		Optional<InputStream> stream = super.getInputStream();
		stream.ifPresent(opened::add);
		return stream;
	}

	/** Cierra todo lo que se entregó, también lo que un parser ya cerró. */
	@Override
	public void close() {
		for (InputStream stream : opened) {
			try {
				stream.close();
			} catch (IOException ignored) {
				// No hay nada más que hacer con él, y no cambia el resultado.
			}
		}
		opened.clear();
	}
}
