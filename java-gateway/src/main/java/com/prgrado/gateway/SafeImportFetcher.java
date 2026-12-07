package com.prgrado.gateway;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Comparator;
import java.util.Locale;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import java.util.zip.GZIPInputStream;

/**
 * Baja de la web el documento de un `owl:imports`, con todos los cuidados.
 *
 * Es lo único del gateway que sale a la red, y lo hace con su propio cliente en
 * vez de dejárselo a la OWL API. Una IRI de import la escribe quien edita, y el
 * que baja es el servidor: sin estos cuidados, cualquiera con un proyecto podía
 * hacer que el servidor pidiera una dirección de su red interna, leyera un
 * archivo con `file:` o quedara colgado esperando a un sitio que no responde.
 *
 * - Solo `http` y `https`.
 * - Nada que resuelva a una dirección interna: loopback, red privada,
 *   link-local —incluida la de metadatos de la nube, 169.254.169.254—, la
 *   reservada para NAT de proveedores, multicast y las locales de IPv6. Se
 *   comprueba en cada redirección, que se siguen a mano.
 * - Tiempos acotados, sin los reintentos de la OWL API.
 * - Topes de tamaño por documento, de documentos por carga y de bytes por
 *   carga, contando lo descomprimido si el servidor manda gzip.
 * - Sin cookies ni credenciales.
 *
 * Lo bajado no se guarda: va a una carpeta temporal propia de esta carga, que
 * se borra entera al cerrar. La ontología importada vive solo en memoria.
 *
 * Queda un riesgo que este código no puede cerrar: que el nombre resuelva a
 * otra dirección entre la comprobación y la conexión (DNS rebinding). Por eso el
 * despliegue además le corta al gateway la salida a la red interna.
 */
final class SafeImportFetcher implements AutoCloseable {

	/** Los topes de una carga. */
	record Limits(long maxDocumentBytes, long maxTotalBytes, int maxDocuments,
			Duration connectTimeout, Duration totalTimeout, int maxRedirects) {

		/**
		 * Los topes del gateway, con valores que se pueden ajustar al arrancarlo.
		 *
		 * Los de fábrica alcanzan para las ontologías que se importan de verdad
		 * —BFO, RO, IAO, la mayoría de las de OBO— y cortan a tiempo un
		 * documento que no termina nunca.
		 *
		 * @return los topes.
		 */
		static Limits fromSystemProperties() {
			return new Limits(
					Long.getLong("ontoitera.imports.maxDocumentMb", 256) * 1024 * 1024,
					Long.getLong("ontoitera.imports.maxTotalMb", 512) * 1024 * 1024,
					Integer.getInteger("ontoitera.imports.maxDocuments", 64),
					Duration.ofSeconds(Long.getLong("ontoitera.imports.connectSeconds", 5)),
					Duration.ofSeconds(Long.getLong("ontoitera.imports.totalSeconds", 120)),
					5);
		}
	}

	/** Qué direcciones se pueden pedir. Se inyecta para poder probar contra un servidor local. */
	interface AddressPolicy {

		/**
		 * Si se puede conectar a esa dirección.
		 *
		 * @param address una dirección a la que resuelve el host.
		 * @return true si está permitida.
		 */
		boolean allows(InetAddress address);

		/** La del gateway: solo direcciones públicas. */
		AddressPolicy PUBLIC_ONLY = SafeImportFetcher::isPublic;
	}

	/** Por qué no se bajó un import, dicho para quien lo pidió. */
	static final class Refused extends Exception {
		private static final long serialVersionUID = 1L;

		Refused(String message) {
			super(message);
		}
	}

	private static final String USER_AGENT = "OntoItera-gateway (owl:imports)";

	/**
	 * Corta las lecturas que pasan el plazo.
	 *
	 * El plazo de la petición cubre hasta que llegan los encabezados. Un
	 * servidor que los manda y después se calla dejaba la lectura del cuerpo
	 * esperando para siempre, con el hilo del pedido tomado. Al vencer el plazo
	 * esto cierra el cuerpo, y la lectura termina.
	 */
	private static final ScheduledExecutorService WATCHDOG =
			Executors.newSingleThreadScheduledExecutor(task -> {
				Thread thread = new Thread(task, "ontoitera-import-watchdog");
				thread.setDaemon(true);
				return thread;
			});

	private final Limits limits;
	private final AddressPolicy policy;
	private final HttpClient client;
	private Path directory;
	private long usedBytes;
	private int documents;

	SafeImportFetcher(Limits limits, AddressPolicy policy) {
		this.limits = limits;
		this.policy = policy;
		this.client = HttpClient.newBuilder()
				.followRedirects(HttpClient.Redirect.NEVER)
				.connectTimeout(limits.connectTimeout())
				.build();
	}

	/** El fetcher del gateway: topes de fábrica y solo direcciones públicas. */
	static SafeImportFetcher standard() {
		return new SafeImportFetcher(Limits.fromSystemProperties(), AddressPolicy.PUBLIC_ONLY);
	}

	/**
	 * Baja el documento de esa IRI a un temporal de esta carga.
	 *
	 * @param iri la IRI del import, tal como la declara la ontología.
	 * @return el archivo bajado; se borra al cerrar el fetcher.
	 * @throws Refused si no se pudo o no se debía bajar, con el motivo.
	 */
	synchronized File fetch(String iri) throws Refused {
		if (documents >= limits.maxDocuments()) {
			throw new Refused("ya se bajaron " + limits.maxDocuments()
					+ " documentos en esta carga, que es el tope");
		}
		URI uri = checkedUri(iri);
		long deadline = System.nanoTime() + limits.totalTimeout().toNanos();

		for (int redirect = 0; ; redirect++) {
			checkHost(uri);
			HttpResponse<InputStream> response = send(uri, deadline);
			int status = response.statusCode();

			if (status >= 300 && status < 400 && status != 304) {
				closeQuietly(response.body());
				if (redirect >= limits.maxRedirects()) {
					throw new Refused("redirige más de " + limits.maxRedirects() + " veces");
				}
				String location = response.headers().firstValue("Location").orElse("");
				if (location.isBlank()) {
					throw new Refused("respondió una redirección sin destino");
				}
				uri = checkedUri(uri.resolve(location).toString());
				continue;
			}
			if (status != 200) {
				closeQuietly(response.body());
				throw new Refused("respondió " + status);
			}
			documents++;
			return save(response, deadline);
		}
	}

	/** Borra todo lo que se bajó en esta carga, y suelta las conexiones del cliente. */
	@Override
	public synchronized void close() {
		client.shutdownNow();
		if (directory == null) {
			return;
		}
		try (Stream<Path> files = Files.walk(directory)) {
			files.sorted(Comparator.reverseOrder()).forEach(path -> {
				try {
					Files.deleteIfExists(path);
				} catch (IOException stillOpen) {
					// En Windows un parser que fallo puede haber dejado el archivo
					// abierto. Se borra al salir; en Linux esto no pasa.
					path.toFile().deleteOnExit();
				}
			});
		} catch (IOException ignored) {
			directory.toFile().deleteOnExit();
		}
		directory = null;
	}

	/** Si un archivo es uno de los bajados en esta carga. */
	synchronized boolean owns(File file) {
		return directory != null && file.toPath().toAbsolutePath().startsWith(directory);
	}

	private static URI checkedUri(String iri) throws Refused {
		URI uri;
		try {
			uri = new URI(iri);
		} catch (Exception malformed) {
			throw new Refused("no es una dirección válida");
		}
		String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
		if (!scheme.equals("http") && !scheme.equals("https")) {
			throw new Refused("solo se bajan imports por http o https");
		}
		if (uri.getHost() == null || uri.getHost().isBlank()) {
			throw new Refused("la dirección no tiene un servidor");
		}
		if (uri.getUserInfo() != null) {
			throw new Refused("la dirección no puede llevar usuario ni contraseña");
		}
		return uri;
	}

	private void checkHost(URI uri) throws Refused {
		InetAddress[] addresses;
		try {
			addresses = InetAddress.getAllByName(uri.getHost());
		} catch (UnknownHostException unknown) {
			throw new Refused("no se encontró el servidor " + uri.getHost());
		}
		for (InetAddress address : addresses) {
			if (!policy.allows(address)) {
				throw new Refused(uri.getHost() + " es una dirección interna, y no se permite");
			}
		}
	}

	private HttpResponse<InputStream> send(URI uri, long deadline) throws Refused {
		long left = deadline - System.nanoTime();
		if (left <= 0) {
			throw new Refused("no respondió a tiempo");
		}
		HttpRequest request = HttpRequest.newBuilder(uri)
				.GET()
				.timeout(Duration.ofNanos(left))
				.header("User-Agent", USER_AGENT)
				.header("Accept", "application/rdf+xml, text/turtle, application/owl+xml,"
						+ " text/owl-functional, text/owl-manchester, application/xml;q=0.5,"
						+ " */*;q=0.1")
				.build();
		try {
			return client.send(request, HttpResponse.BodyHandlers.ofInputStream());
		} catch (java.net.http.HttpTimeoutException timeout) {
			throw new Refused("no respondió a tiempo");
		} catch (InterruptedException interrupted) {
			Thread.currentThread().interrupt();
			throw new Refused("se interrumpió la descarga");
		} catch (IOException failure) {
			throw new Refused("no se pudo conectar");
		}
	}

	/** Escribe el cuerpo a un temporal, cortando en los topes. */
	private File save(HttpResponse<InputStream> response, long deadline) throws Refused {
		long allowed = Math.min(limits.maxDocumentBytes(), limits.maxTotalBytes() - usedBytes);
		if (allowed <= 0) {
			closeQuietly(response.body());
			throw new Refused("se llegó al tope de bytes bajados en esta carga");
		}
		boolean gzip = response.headers().firstValue("Content-Encoding")
				.map(value -> value.toLowerCase(Locale.ROOT).contains("gzip")).orElse(false);

		File target;
		try {
			if (directory == null) {
				directory = Files.createTempDirectory("ontoitera-imports-").toAbsolutePath();
			}
			target = Files.createTempFile(directory, "import-", ".owl").toFile();
		} catch (IOException failure) {
			closeQuietly(response.body());
			throw new Refused("no se pudo preparar la descarga");
		}

		InputStream raw = response.body();
		AtomicBoolean late = new AtomicBoolean();
		ScheduledFuture<?> watchdog = WATCHDOG.schedule(() -> {
			late.set(true);
			closeQuietly(raw);
		}, Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);

		long written = 0;
		try (raw;
				InputStream body = gzip ? new GZIPInputStream(raw) : raw;
				OutputStream out = Files.newOutputStream(target.toPath())) {
			byte[] buffer = new byte[64 * 1024];
			int read;
			while ((read = body.read(buffer)) != -1) {
				written += read;
				// Se cuenta lo descomprimido: un gzip chico puede inflarse a gigas.
				if (written > allowed) {
					throw new Refused("es más grande que el tope de "
							+ (allowed / (1024 * 1024)) + " MB");
				}
				out.write(buffer, 0, read);
			}
			// Cerrar el cuerpo puede verse como un final normal: lo que llegó
			// hasta ahí es un documento cortado.
			if (late.get()) {
				throw new Refused("tardó demasiado en bajar");
			}
		} catch (Refused refused) {
			target.delete();
			throw refused;
		} catch (IOException failure) {
			target.delete();
			throw new Refused(late.get() ? "tardó demasiado en bajar" : "se cortó la descarga");
		} finally {
			watchdog.cancel(false);
		}
		usedBytes += written;
		return target;
	}

	/**
	 * Si una dirección es pública, que es lo único que el gateway puede pedir.
	 *
	 * @param address la dirección.
	 * @return false para loopback, privadas, link-local, NAT de proveedores,
	 *     multicast, reservadas y las locales de IPv6.
	 */
	static boolean isPublic(InetAddress address) {
		if (address.isAnyLocalAddress() || address.isLoopbackAddress()
				|| address.isLinkLocalAddress() || address.isSiteLocalAddress()
				|| address.isMulticastAddress()) {
			return false;
		}
		byte[] bytes = address.getAddress();
		if (address instanceof Inet4Address) {
			int first = bytes[0] & 0xff;
			int second = bytes[1] & 0xff;
			// 0.0.0.0/8, 100.64.0.0/10 (NAT de proveedores), 192.0.0.0/24,
			// 198.18.0.0/15 (pruebas) y 240.0.0.0/4 en adelante (reservadas).
			return !(first == 0
					|| (first == 100 && second >= 64 && second <= 127)
					|| (first == 192 && second == 0 && (bytes[2] & 0xff) == 0)
					|| (first == 198 && (second == 18 || second == 19))
					|| first >= 240);
		}
		if (address instanceof Inet6Address) {
			// fc00::/7: las direcciones locales únicas, la red privada de IPv6.
			if ((bytes[0] & 0xfe) == 0xfc) {
				return false;
			}
			// Las que llevan una IPv4 adentro valen lo que vale esa IPv4: la red
			// las traduce a ella, y 64:ff9b::a00:1 termina en 10.0.0.1.
			byte[] embedded = embeddedIpv4(bytes);
			if (embedded != null) {
				try {
					return isPublic(InetAddress.getByAddress(embedded));
				} catch (UnknownHostException impossible) {
					return false;
				}
			}
			return true;
		}
		return false;
	}

	/**
	 * La IPv4 que lleva adentro una IPv6, si lleva una.
	 *
	 * NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`) y las compatibles
	 * (`::a.b.c.d`). Las mapeadas (`::ffff:a.b.c.d`) Java ya las da como IPv4.
	 *
	 * @param bytes los 16 bytes de la IPv6.
	 * @return los 4 bytes de la IPv4, o null.
	 */
	private static byte[] embeddedIpv4(byte[] bytes) {
		boolean nat64 = (bytes[0] & 0xff) == 0x00 && (bytes[1] & 0xff) == 0x64
				&& (bytes[2] & 0xff) == 0xff && (bytes[3] & 0xff) == 0x9b
				&& java.util.Arrays.equals(bytes, 4, 12, new byte[8], 0, 8);
		if (nat64 || java.util.Arrays.equals(bytes, 0, 12, new byte[12], 0, 12)) {
			return java.util.Arrays.copyOfRange(bytes, 12, 16);
		}
		if ((bytes[0] & 0xff) == 0x20 && (bytes[1] & 0xff) == 0x02) {
			return java.util.Arrays.copyOfRange(bytes, 2, 6);
		}
		return null;
	}

	private static void closeQuietly(InputStream stream) {
		try {
			stream.close();
		} catch (IOException ignored) {
			// Es un cuerpo que no se va a leer.
		}
	}
}
