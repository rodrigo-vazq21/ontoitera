package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import com.sun.net.httpserver.HttpServer;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * Los imports: de dónde se resuelven, qué se puede bajar y qué no queda.
 *
 * Todo contra un servidor HTTP local, para no depender de internet. El gateway
 * no deja pedir direcciones internas, así que los tests que necesitan bajar algo
 * usan una política que solo acepta loopback: la misma que rechaza todo lo
 * demás.
 */
class SafeImportsTest {

	private static final String BASE = "http://example.org/base";
	private static final String PIZZA = "http://example.org/pizza";

	private HttpServer server;
	private final AtomicInteger requests = new AtomicInteger();

	@BeforeEach
	void startServer() throws IOException {
		server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
		server.start();
	}

	@AfterEach
	void stopServer() {
		server.stop(0);
	}

	/** Una URL del servidor local. */
	private String url(String path) {
		return "http://127.0.0.1:" + server.getAddress().getPort() + path;
	}

	/** Sirve un texto en esa ruta, contando cada pedido. */
	private void serve(String path, String body, long delayMillis) {
		server.createContext(path, exchange -> {
			requests.incrementAndGet();
			try {
				Thread.sleep(delayMillis);
			} catch (InterruptedException ignored) {
				Thread.currentThread().interrupt();
			}
			byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
			exchange.getResponseHeaders().add("Content-Type", "application/rdf+xml");
			exchange.sendResponseHeaders(200, bytes.length);
			try (OutputStream out = exchange.getResponseBody()) {
				out.write(bytes);
			}
		});
	}

	/** Un fetcher que solo puede pedir al servidor local, con topes de prueba. */
	private static SafeImportFetcher loopbackFetcher(long maxBytes, int maxDocuments) {
		return new SafeImportFetcher(
				new SafeImportFetcher.Limits(maxBytes, maxBytes * 4, maxDocuments,
						Duration.ofSeconds(2), Duration.ofSeconds(10), 5),
				InetAddress::isLoopbackAddress);
	}

	/** Una ontología en RDF/XML, con una clase y, si se dice, un import. */
	private static String rdfxml(String iri, String className, String imports) {
		return "<?xml version=\"1.0\"?>\n"
				+ "<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\""
				+ " xmlns:owl=\"http://www.w3.org/2002/07/owl#\">\n"
				+ "<owl:Ontology rdf:about=\"" + iri + "\">"
				+ (imports == null ? "" : "<owl:imports rdf:resource=\"" + imports + "\"/>")
				+ "</owl:Ontology>\n"
				+ "<owl:Class rdf:about=\"" + iri + "#" + className + "\"/>\n"
				+ "</rdf:RDF>\n";
	}

	private static Set<String> tempImportFolders() throws IOException {
		try (Stream<Path> files = Files.list(Path.of(System.getProperty("java.io.tmpdir")))) {
			return files.map(path -> path.getFileName().toString())
					.filter(name -> name.startsWith("ontoitera-imports-"))
					.collect(Collectors.toSet());
		}
	}

	// ------------------------------------------------------------------
	// El fetcher
	// ------------------------------------------------------------------

	@Test
	@DisplayName("no se baja nada que no sea http publico")
	void rejectsNonPublicHttp() {
		SafeImportFetcher fetcher = SafeImportFetcher.standard();
		for (String iri : List.of("file:///etc/passwd", "ftp://example.org/x.owl",
				"http://127.0.0.1/x.owl", "http://10.0.0.1/x.owl", "http://192.168.1.10/x.owl",
				"http://169.254.169.254/latest/meta-data/", "http://[::1]/x.owl",
				"http://usuario:clave@example.org/x.owl")) {
			assertThrows(SafeImportFetcher.Refused.class, () -> fetcher.fetch(iri), iri);
		}
		fetcher.close();
	}

	@Test
	@DisplayName("una IPv6 que lleva adentro una IPv4 interna tampoco es publica")
	void ipv6WithEmbeddedInternalIpv4() throws IOException {
		// NAT64, 6to4 y las compatibles: la red las traduce a la IPv4 que llevan.
		for (String internal : List.of("64:ff9b::a00:1", "64:ff9b::7f00:1", "2002:a9fe:a9fe::1",
				"::10.0.0.1", "64:ff9b::a9fe:a9fe")) {
			assertFalse(SafeImportFetcher.isPublic(InetAddress.getByName(internal)), internal);
		}
		for (String publicAddress : List.of("64:ff9b::808:808", "2002:808:808::1", "2606:4700::1111")) {
			assertTrue(SafeImportFetcher.isPublic(InetAddress.getByName(publicAddress)), publicAddress);
		}
	}

	@Test
	@DisplayName("un servidor que manda los encabezados y despues se calla no deja la carga colgada")
	void silentServerDoesNotHang() throws Exception {
		CountDownLatch release = new CountDownLatch(1);
		server.createContext("/mudo.owl", exchange -> {
			requests.incrementAndGet();
			exchange.sendResponseHeaders(200, 0);
			OutputStream out = exchange.getResponseBody();
			out.write("<?xml version=\"1.0\"?>".getBytes(StandardCharsets.UTF_8));
			out.flush();
			try {
				release.await(30, TimeUnit.SECONDS);
			} catch (InterruptedException ignored) {
				Thread.currentThread().interrupt();
			}
			exchange.close();
		});
		SafeImportFetcher.Limits limits = new SafeImportFetcher.Limits(
				1_000_000, 4_000_000, 10, Duration.ofSeconds(2), Duration.ofSeconds(2), 5);

		try (SafeImportFetcher fetcher = new SafeImportFetcher(limits, InetAddress::isLoopbackAddress)) {
			long start = System.nanoTime();
			SafeImportFetcher.Refused refused = assertThrows(SafeImportFetcher.Refused.class,
					() -> fetcher.fetch(url("/mudo.owl")));
			long seconds = (System.nanoTime() - start) / 1_000_000_000L;

			// El plazo de la peticion cubre hasta los encabezados: sin un tope
			// propio para el cuerpo, la lectura esperaba para siempre.
			assertTrue(seconds < 8, seconds + " s");
			assertTrue(refused.getMessage().contains("tard"), refused.getMessage());
		} finally {
			release.countDown();
		}
	}

	@Test
	@DisplayName("una redireccion hacia una direccion interna se rechaza")
	void internalRedirect() {
		server.createContext("/salto", exchange -> {
			requests.incrementAndGet();
			exchange.getResponseHeaders().add("Location", "http://10.0.0.1/secreto.owl");
			exchange.sendResponseHeaders(302, -1);
			exchange.close();
		});
		try (SafeImportFetcher fetcher = loopbackFetcher(1_000_000, 10)) {
			SafeImportFetcher.Refused refused = assertThrows(SafeImportFetcher.Refused.class,
					() -> fetcher.fetch(url("/salto")));
			assertTrue(refused.getMessage().contains("interna"), refused.getMessage());
		}
		assertEquals(1, requests.get());
	}

	@Test
	@DisplayName("un documento mas grande que el tope se corta")
	void sizeLimit() {
		serve("/grande.owl", "x".repeat(10_000), 0);
		try (SafeImportFetcher fetcher = loopbackFetcher(1_000, 10)) {
			SafeImportFetcher.Refused refused = assertThrows(SafeImportFetcher.Refused.class,
					() -> fetcher.fetch(url("/grande.owl")));
			assertTrue(refused.getMessage().contains("tope"), refused.getMessage());
		}
	}

	// ------------------------------------------------------------------
	// De donde se resuelven
	// ------------------------------------------------------------------

	@Test
	@DisplayName("un .owl de otra carpeta no se usa nunca, aunque tenga la IRI del import")
	void neverFromAnotherFolder(@TempDir Path projectDir, @TempDir Path otherDir) throws IOException {
		Files.writeString(otherDir.resolve("base.owl"), rdfxml(BASE, "Comida", null));
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", BASE));

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> null;
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));
		assertEquals(List.of(BASE), p.getMissingImports());

		// Cargar un archivo que esta al lado del import —como el temporal de una
		// restauracion— tampoco lo resuelve si la carpeta del proyecto es otra.
		Path temporal = otherDir.resolve("estado-viejo.owl");
		Files.writeString(temporal, rdfxml(PIZZA, "Pizza", BASE));
		ProjectOntology previous = new ProjectOntology();
		assertTrue(previous.load(temporal.toFile(), projectDir.toFile(), false).startsWith("OK:"));
		assertEquals(List.of(BASE), previous.getMissingImports());
	}

	@Test
	@DisplayName("sin carpeta no se resuelve nada del disco")
	void withoutFolder(@TempDir Path dir) throws IOException {
		Files.writeString(dir.resolve("base.owl"), rdfxml(BASE, "Comida", null));
		Path pizza = dir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", BASE));

		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(pizza.toString()).startsWith("OK:"));
		assertEquals(List.of(BASE), p.getMissingImports());
	}

	// ------------------------------------------------------------------
	// Lo que se baja
	// ------------------------------------------------------------------

	@Test
	@DisplayName("lo bajado se ve como de la web y no queda en ningun disco")
	void downloadedIsNotPersisted(@TempDir Path projectDir) throws IOException {
		String base = url("/base.owl");
		serve("/base.owl", rdfxml(base, "Comida", null), 0);
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", base));
		Set<String> before = tempImportFolders();

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> loopbackFetcher(1_000_000, 10);
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));

		assertTrue(p.getMissingImports().isEmpty(), p.getMissingImports().toString());
		Map<String, String> row = p.importsWithSource().get(0);
		assertEquals("web", row.get("source"), row.toString());
		assertEquals(base, row.get("document"));

		// Ni en el proyecto ni en el temporal: vive en memoria.
		assertEquals(before, tempImportFolders());
		assertEquals("OK", p.saveOntology(pizza.toString()));
		try (Stream<Path> files = Files.list(projectDir)) {
			assertEquals(List.of("pizza.owl"),
					files.map(path -> path.getFileName().toString()).toList());
		}
	}

	@Test
	@DisplayName("agregar un import no deja al proyecto esperando mientras baja")
	void addImportDoesNotBlock(@TempDir Path projectDir) throws Exception {
		String base = url("/lento.owl");
		serve("/lento.owl", rdfxml(base, "Comida", null), 1_500);
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", null));

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> loopbackFetcher(1_000_000, 10);
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));

		CountDownLatch downloading = new CountDownLatch(1);
		String[] result = new String[1];
		Thread importing = new Thread(() -> {
			downloading.countDown();
			result[0] = p.addImport(base);
		});
		importing.start();
		downloading.await();
		Thread.sleep(300);

		// Una lectura del mismo proyecto responde mientras el import sigue bajando.
		long start = System.nanoTime();
		assertEquals(PIZZA, p.getOntologyIRI());
		assertTrue(System.nanoTime() - start < TimeUnit.MILLISECONDS.toNanos(500),
				"la lectura espero a la descarga");

		importing.join();
		assertEquals("OK", result[0]);
		assertTrue(p.getClasses().contains(base + "#Comida"), p.getClasses().toString());
	}

	@Test
	@DisplayName("pasado el tope de imports encadenados, el resto queda faltante sin pedirse")
	void chainedImportsLimit(@TempDir Path projectDir) throws IOException {
		String a = url("/a.owl");
		String b = url("/b.owl");
		serve("/a.owl", rdfxml(a, "A", b), 0);
		serve("/b.owl", rdfxml(b, "B", null), 0);
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", a));

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> loopbackFetcher(1_000_000, 1);
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));

		// El primero entra; el que el primero importa ya no se pide.
		assertEquals(List.of(b), p.getMissingImports());
		assertEquals(1, requests.get());
	}

	@Test
	@DisplayName("un import rechazado dice por que")
	void addImportSaysWhy(@TempDir Path projectDir) throws IOException {
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", null));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));

		String response = p.addImport("http://127.0.0.1:9/x.owl");
		assertTrue(response.startsWith("ERROR:") && response.contains("interna"), response);
		assertTrue(p.importsWithSource().isEmpty(), p.importsWithSource().toString());
	}

	@Test
	@DisplayName("exportar no baja los imports, y los conserva declarados")
	void exportDoesNotDownload(@TempDir Path dir) throws IOException {
		String base = url("/base.owl");
		serve("/base.owl", rdfxml(base, "Comida", null), 0);
		Path pizza = dir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", base));
		Path output = dir.resolve("pizza.ttl");

		assertEquals("OK", new ProjectOntology().convertOntology(
				pizza.toString(), "turtle", output.toString()));

		assertEquals(0, requests.get(), "exportar fue a buscar el import");
		assertTrue(Files.readString(output).contains(base), "se perdio el owl:imports");
	}

	@Test
	@DisplayName("un Turtle subido no hace pedidos al convertirlo, y conserva sus imports")
	void convertingAnUploadedTurtleDoesNotDownload(@TempDir Path dir) throws IOException {
		String internal = url("/interno.owl");
		serve("/interno.owl", rdfxml(internal, "Comida", null), 0);
		Path turtle = dir.resolve("subido.ttl");
		Files.writeString(turtle, "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n"
				+ "<" + PIZZA + "> a owl:Ontology ; owl:imports <" + internal + "> .\n");
		Path output = dir.resolve("subido.owl");

		String response = new OWLGateway().convertOntology(turtle.toString(), output.toString(), "rdfxml");

		assertTrue(response.startsWith("OK"), response);
		assertEquals(0, requests.get(), "la conversion fue a buscar el import");
		assertTrue(Files.readString(output).contains(internal), "se perdio el owl:imports");
	}

	@Test
	@DisplayName("un Import escrito en el campo Manchester no sale a buscar nada")
	void manchesterDoesNotImport(@TempDir Path dir) throws IOException {
		String base = url("/base.owl");
		serve("/base.owl", rdfxml(base, "Comida", null), 0);
		Path pizza = dir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", null));
		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(pizza.toString(), dir.toString()).startsWith("OK:"));

		p.addManchesterAxiom("Import: <" + base + ">\nClass: <" + PIZZA + "#Pizza>");
		p.addManchesterAxiom("Class: <" + PIZZA + "#Pizza>\nImport: <" + base + ">");

		assertEquals(0, requests.get());
	}

	// ------------------------------------------------------------------
	// Documentos armados para atacar al lector
	// ------------------------------------------------------------------

	@Test
	@DisplayName("una bomba de expansion de XML falla enseguida y la ontologia sigue andando")
	void expansionBomb(@TempDir Path dir) throws IOException {
		StringBuilder doc = new StringBuilder("<?xml version=\"1.0\"?>\n<!DOCTYPE rdf:RDF [\n");
		doc.append("<!ENTITY a0 \"lollollollollollollollollollol\">\n");
		for (int i = 1; i <= 10; i++) {
			doc.append("<!ENTITY a").append(i).append(" \"")
					.append(("&a" + (i - 1) + ";").repeat(10)).append("\">\n");
		}
		doc.append("]>\n<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\""
				+ " xmlns:owl=\"http://www.w3.org/2002/07/owl#\""
				+ " xmlns:rdfs=\"http://www.w3.org/2000/01/rdf-schema#\">\n"
				+ "<owl:Ontology rdf:about=\"http://ej.org/bomba\"/>\n"
				+ "<owl:Class rdf:about=\"http://ej.org/bomba#A\"><rdfs:label>&a10;</rdfs:label>"
				+ "</owl:Class>\n</rdf:RDF>\n");
		Path bomb = dir.resolve("bomba.owl");
		Files.writeString(bomb, doc.toString());
		Path pizza = dir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", null));

		ProjectOntology p = new ProjectOntology();
		assertTrue(p.loadOntology(pizza.toString(), dir.toString()).startsWith("OK:"));

		long start = System.nanoTime();
		String response = p.loadOntology(bomb.toString(), dir.toString());
		assertTrue(response.startsWith("ERROR:"), response);
		assertTrue(System.nanoTime() - start < TimeUnit.SECONDS.toNanos(10), "tardo demasiado");
		// Lo que estaba cargado sigue en pie.
		assertEquals(PIZZA, p.getOntologyIRI());
	}

	@Test
	@DisplayName("un JSON-LD con un contexto remoto no hace ningun pedido")
	void jsonLdDoesNotFetch(@TempDir Path dir) throws IOException {
		serve("/contexto.jsonld", "{\"@context\": {}}", 0);
		// Fuera de la carpeta del test, por lo mismo que la bomba.
		Path doc = Files.createTempFile("raro", ".owl");
		doc.toFile().deleteOnExit();
		Files.writeString(doc, "{\"@context\": \"" + url("/contexto.jsonld") + "\","
				+ " \"@id\": \"http://ej.org/x\", \"@type\": \"http://www.w3.org/2002/07/owl#Ontology\"}");

		// No se lee como JSON-LD: ese parser no esta. El de OBO, que acepta casi
		// cualquier texto, puede darlo por una ontologia vacia; lo que importa es
		// que nadie salga a buscar el contexto.
		new ProjectOntology().loadOntology(doc.toString(), dir.toString());

		assertEquals(0, requests.get(), "el parser fue a buscar el contexto");
	}

	@Test
	@DisplayName("los archivos bajados que fallan tampoco quedan")
	void failedDownloadsAreNotKept(@TempDir Path projectDir) throws IOException {
		String base = url("/roto.owl");
		serve("/roto.owl", "esto no es una ontologia", 0);
		Path pizza = projectDir.resolve("pizza.owl");
		Files.writeString(pizza, rdfxml(PIZZA, "Pizza", base));
		Set<String> before = tempImportFolders();

		ProjectOntology p = new ProjectOntology();
		p.webImports = () -> loopbackFetcher(1_000_000, 10);
		assertTrue(p.loadOntology(pizza.toString(), projectDir.toString()).startsWith("OK:"));

		assertEquals(List.of(base), p.getMissingImports());
		File[] files = projectDir.toFile().listFiles();
		assertEquals(1, files == null ? 0 : files.length, "quedo algo en el proyecto");
		// En Windows un parser que falla deja el archivo abierto y se borra al
		// salir; en Linux, que es donde corre el servidor, se borra enseguida.
		if (!System.getProperty("os.name").toLowerCase().contains("win")) {
			assertEquals(before, tempImportFolders());
		}
	}
}
