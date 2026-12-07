package com.prgrado.gateway;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import py4j.GatewayServer;

/**
 * Punto de entrada Py4J: un registro de ontologias, una por proyecto.
 *
 * Toda la logica de OWL API vive en ProjectOntology, con una instancia por
 * proyecto. Este registro es lo unico compartido entre proyectos, y solo guarda
 * referencias: por eso dos proyectos pueden trabajar en paralelo sin estorbarse.
 */
public class OWLGateway {

	/**
	 * Tiempo sin uso tras el cual una ontologia se libera de memoria.
	 *
	 * Liberar no pierde nada porque el barrido escribe lo pendiente antes de
	 * soltar la ontologia: el archivo .owl queda con hasta lo que el usuario
	 * todavia no guardo, asi que volver a cargarlo reconstruye el estado exacto.
	 * Sin ese volcado previo, media hora de inactividad destruiria trabajo.
	 */
	private static final long RELEASE_AFTER_IDLE_MINUTES = 30;

	/**
	 * Cada cuanto se revisa si hay ontologias para liberar.
	 */
	private static final long SWEEP_EVERY_MINUTES = 5;

	private final Map<Integer, ProjectOntology> projects = new ConcurrentHashMap<>();

	/**
	 * El epoch de la proxima instancia de los proyectos soltados a pedido.
	 *
	 * Soltar a pedido —descartar lo no guardado, restaurar, cargar un
	 * enriquecimiento— cambia lo que hay que mostrar: lo que quede en memoria
	 * despues sera el archivo, y no lo que habia. El pulso lo tiene que decir
	 * aunque no haya nada cargado, y un token vacio no sirve: es tambien lo que
	 * deja la liberacion por inactividad, que no cambia nada porque antes
	 * vuelca lo pendiente al archivo. Por eso se deja un epoch nuevo, que el
	 * pulso muestra como `<epoch>:1`, y la proxima instancia lo adopta: su
	 * primera carga da ese mismo token, y quien mira recarga una sola vez.
	 */
	private final Map<Integer, String> nextEpochs = new ConcurrentHashMap<>();

	/**
	 * La ontologia del proyecto pedido, creandola vacia si es la primera vez.
	 *
	 * Cada llamada cuenta como uso, asi que un proyecto que se esta usando nunca
	 * se libera por inactividad.
	 */
	public ProjectOntology forProject(int projectId) {
		ProjectOntology project = projects.computeIfAbsent(projectId, id -> {
			String epoch = nextEpochs.remove(id);
			ProjectOntology created = epoch != null ? new ProjectOntology(epoch) : new ProjectOntology();
			created.setProjectId(id);
			return created;
		});
		project.touch();
		return project;
	}

	/**
	 * La revision de la ontologia de un proyecto, sin cargarla ni contar como uso.
	 *
	 * La consultan cada pocos segundos las pantallas abiertas, a traves del pulso
	 * del proyecto. Por eso no pasa por `forProject`: crearia una ontologia vacia
	 * para cada proyecto consultado, y tocarla haria que una pestania abierta
	 * impidiera para siempre liberarla por inactividad. Tampoco toma el candado
	 * del proyecto (ver `ProjectOntology.revisionToken`).
	 *
	 * @param projectId el proyecto.
	 * @return `<epoch>:<revision>`; si se solto a pedido, el token que va a tener
	 *         al volver a cargarse (ver `nextEpochs`); "" si no hay nada cargado
	 *         y lo que se cargue va a ser lo mismo que habia.
	 */
	public String peekRevision(int projectId) {
		ProjectOntology project = projects.get(projectId);
		if (project != null) {
			return project.revisionToken();
		}
		// Soltada a pedido: el token que va a tener al volver a cargarse.
		String epoch = nextEpochs.get(projectId);
		return epoch == null ? "" : epoch + ":1";
	}

	/**
	 * Cuantas veces se recalculo el razonador del proyecto, con las mismas
	 * garantias que `peekRevision`: no carga, no cuenta como uso y no espera.
	 *
	 * @param projectId el proyecto.
	 * @return el contador, o 0 si no hay nada cargado.
	 */
	public long peekReasonerStamp(int projectId) {
		ProjectOntology project = projects.get(projectId);
		return project == null ? 0 : project.reasonerStamp();
	}

	/**
	 * Comprobacion de vida del proceso.
	 *
	 * Django la usa para saber si el gateway esta levantado. Va en el registro y
	 * no en ProjectOntology porque preguntar si el proceso responde no depende de
	 * ningun proyecto en particular.
	 */
	public boolean ping() {
		return true;
	}

	/**
	 * Convierte un archivo de ontologia a otro formato, sin tocar ningun proyecto.
	 *
	 * Es la unica conversion de formatos de la aplicacion: Django no lee ni
	 * escribe RDF por su cuenta. La usan el enriquecimiento (la API recibe Turtle
	 * y devuelve TriG, y el proyecto guarda RDF/XML) y el import de un `.ttl`.
	 *
	 * No es `synchronized` ni pasa por un `ProjectOntology`: carga en un manager
	 * propio, asi que no frena a quien este editando mientras dura.
	 *
	 * Un TriG se aplana a Turtle antes de leerlo (ver `TrigFlattener`): los
	 * grafos con nombre se juntan en una sola ontologia, que es lo que el editor
	 * necesita, y no pasa por el parser TriG de rdf4j, que inventa triples. Un
	 * Turtle (el aplanado o un `.ttl`) se lee diciendole a la OWL API que es
	 * Turtle, para que no vaya probando parsers.
	 *
	 * @param sourcePath archivo a leer. Si termina en `.trig` se lee como TriG, y
	 *        si termina en `.ttl`, como Turtle; si no, la OWL API reconoce el formato.
	 * @param targetPath archivo a escribir.
	 * @param targetFormat `turtle` o `rdfxml`.
	 * @return "OK:<axiomas>" o "ERROR:<motivo>".
	 */
	public String convertOntology(String sourcePath, String targetPath, String targetFormat) {
		java.nio.file.Path flattened = null;
		try {
			org.semanticweb.owlapi.model.OWLDocumentFormat format;
			if ("turtle".equalsIgnoreCase(targetFormat)) {
				format = new org.semanticweb.owlapi.formats.TurtleDocumentFormat();
			} else if ("rdfxml".equalsIgnoreCase(targetFormat)) {
				format = new org.semanticweb.owlapi.formats.RDFXMLDocumentFormat();
			} else {
				return "ERROR:formato desconocido: " + targetFormat;
			}

			java.io.File source = new java.io.File(sourcePath);
			String lower = sourcePath.toLowerCase(java.util.Locale.ROOT);
			if (lower.endsWith(".trig")) {
				flattened = flattenTrig(source.toPath(), new java.io.File(targetPath).getAbsoluteFile().toPath());
				source = flattened.toFile();
			}

			// Sin carpeta ni web, como toda carga pasa por `OntologyLoading`: los
			// imports quedan declarados y no se van a buscar. El Turtle que llega
			// acá lo subió alguien, y con un manager común la OWL API le pedía sus
			// imports a cualquier dirección, internas incluidas.
			org.semanticweb.owlapi.model.OWLOntologyManager manager =
					OntologyLoading.newManager(new SafeIriMapper(null, null));

			org.semanticweb.owlapi.model.OWLOntology ontology;
			try (ClosingFileSource documentSource = flattened != null || lower.endsWith(".ttl")
					? new ClosingFileSource(source,
							new org.semanticweb.owlapi.formats.TurtleDocumentFormat(), "text/turtle")
					: new ClosingFileSource(source)) {
				ontology = manager.loadOntologyFromOntologyDocument(
						documentSource, OntologyLoading.configuration());
			}

			// Los prefijos del original, para que el archivo siga siendo legible.
			org.semanticweb.owlapi.model.OWLDocumentFormat sourceFormat = manager.getOntologyFormat(ontology);
			if (sourceFormat != null && sourceFormat.isPrefixOWLDocumentFormat()
					&& format.isPrefixOWLDocumentFormat()) {
				format.asPrefixOWLDocumentFormat().copyPrefixesFrom(sourceFormat.asPrefixOWLDocumentFormat());
			}
			dropTurtleParserDefaultPrefix(format);

			try (java.io.FileOutputStream output = new java.io.FileOutputStream(targetPath)) {
				manager.saveOntology(ontology, format, output);
			}
			return "OK:" + ontology.getAxiomCount();
		} catch (TrigFlattener.TrigSyntaxException exception) {
			return "ERROR:" + exception.getMessage();
		} catch (Throwable exception) {
			// Throwable y no Exception: si al classpath le falta algo (como JAXB,
			// que rdf4j necesita y el JDK no incluye) lo que sale es un
			// NoClassDefFoundError, y Django tiene que poder decir el motivo en vez
			// de ver caer la llamada.
			return "ERROR:" + exception;
		} finally {
			if (flattened != null) {
				try {
					java.nio.file.Files.deleteIfExists(flattened);
				} catch (java.io.IOException ignored) {
					// Un temporal que quedo: no cambia el resultado.
				}
			}
		}
	}

	/**
	 * Escribe una ontologia vacia, lista para cargarse como cualquier otra.
	 *
	 * Es lo que genera Protege con "New ontology": la declaracion de la
	 * ontologia, su IRI de version si la tiene, y el espacio de nombres propio
	 * como prefijo por defecto, asi las entidades nuevas se abrevian con `:`.
	 * Se escribe en RDF/XML porque es el formato con el que el proyecto guarda
	 * todo lo que no trae el suyo (ver el import de un `.ttl`).
	 *
	 * No pasa por un `ProjectOntology`: Django la escribe en un temporal y la
	 * carga despues con la carga de siempre, como un import. Asi crear y cargar
	 * son el mismo camino y no hay una segunda forma de dejar algo en memoria.
	 *
	 * @param targetPath archivo a escribir.
	 * @param ontologyIri IRI de la ontologia. Obligatoria: las entidades nuevas
	 *        arman la suya a partir de ella.
	 * @param versionIri IRI de version, o vacia para no declarar ninguna.
	 * @return "OK", o "ERROR:<motivo>" si alguna IRI no es absoluta o no se
	 *         pudo escribir.
	 */
	public String createOntologyFile(String targetPath, String ontologyIri, String versionIri) {
		String iri = ontologyIri == null ? "" : ontologyIri.trim();
		String version = versionIri == null ? "" : versionIri.trim();
		if (iri.isEmpty()) {
			return "ERROR:Falta la IRI de la ontologia";
		}
		if (!ProjectOntology.isAbsoluteIri(iri)) {
			return "ERROR:La IRI de la ontologia tiene que ser absoluta: " + iri;
		}
		if (!version.isEmpty() && !ProjectOntology.isAbsoluteIri(version)) {
			return "ERROR:La IRI de version tiene que ser absoluta: " + version;
		}
		try {
			org.semanticweb.owlapi.model.OWLOntologyManager manager =
					OntologyLoading.newManager(new SafeIriMapper(null, null));
			org.semanticweb.owlapi.model.OWLOntology ontology = manager.createOntology(
					new org.semanticweb.owlapi.model.OWLOntologyID(
							java.util.Optional.of(org.semanticweb.owlapi.model.IRI.create(iri)),
							version.isEmpty()
									? java.util.Optional.empty()
									: java.util.Optional.of(org.semanticweb.owlapi.model.IRI.create(version))));

			org.semanticweb.owlapi.formats.RDFXMLDocumentFormat format =
					new org.semanticweb.owlapi.formats.RDFXMLDocumentFormat();
			format.setDefaultPrefix(ownNamespace(iri));
			try (java.io.FileOutputStream output = new java.io.FileOutputStream(targetPath)) {
				manager.saveOntology(ontology, format, output);
			}
			return "OK";
		} catch (Throwable exception) {
			// Throwable por lo mismo que en `convertOntology`.
			return "ERROR:" + exception;
		}
	}

	/**
	 * El espacio de nombres de las entidades de una ontologia nueva.
	 *
	 * Como Protege: la IRI con `#` al final, salvo que ya termine en `#` o en
	 * `/`, que son los dos separadores con los que se arma una IRI de entidad.
	 */
	static String ownNamespace(String ontologyIri) {
		return ontologyIri.endsWith("#") || ontologyIri.endsWith("/") ? ontologyIri : ontologyIri + "#";
	}

	/**
	 * El espacio de nombres que el parser Turtle de la OWL API le pone al
	 * prefijo `:` cuando el archivo no lo declara (ver el constructor de
	 * `org.semanticweb.owlapi.rdf.turtle.parser.TurtleParser`).
	 */
	static final String TURTLE_PARSER_DEFAULT_PREFIX = "http://www.semanticweb.org/owl/owlapi/turtle#";

	/**
	 * Saca el prefijo `:` que invento el parser Turtle, si es el que quedo.
	 *
	 * El parser Turtle de la OWL API arranca con `:` apuntando a
	 * {@link #TURTLE_PARSER_DEFAULT_PREFIX}, para poder leer `:algo` en un
	 * archivo que no declara `:`. Ese valor termina en el formato del documento
	 * como si el archivo lo trajera, y al copiar los prefijos del original
	 * pasaria al resultado: un TriG de la API de enriquecimiento sin `:`
	 * quedaria con un prefijo que nadie escribio, y el diff lo contaria como un
	 * cambio mas.
	 *
	 * Sin prefijo por defecto, decide el escritor de la OWL API, como con
	 * cualquier documento sin `:`: el RDF/XML siempre lleva un `xmlns` por
	 * defecto, y tanto el como el Turtle usan la IRI de la ontologia (con `#`
	 * al final). No es un prefijo inventado sino el espacio de nombres propio
	 * de la ontologia, y al releer el RDF/XML es lo que aparece como `:`.
	 *
	 * Un archivo que declarara a proposito ese mismo espacio de nombres lo
	 * perderia como `:`; no tiene sentido hacerlo, y solo cambia la
	 * abreviatura, no ninguna IRI.
	 */
	static void dropTurtleParserDefaultPrefix(org.semanticweb.owlapi.model.OWLDocumentFormat format) {
		if (format == null || !format.isPrefixOWLDocumentFormat()) {
			return;
		}
		org.semanticweb.owlapi.formats.PrefixDocumentFormat prefixes = format.asPrefixOWLDocumentFormat();
		if (TURTLE_PARSER_DEFAULT_PREFIX.equals(prefixes.getDefaultPrefix())) {
			// `setDefaultPrefix(null)` saca solo `:`; `unregisterNamespace` se
			// llevaria tambien cualquier otro prefijo con ese espacio.
			prefixes.setDefaultPrefix(null);
		}
	}

	/**
	 * Escribe el TriG aplanado en un temporal junto al destino y lo devuelve.
	 *
	 * Se escribe a un archivo, en vez de pasarle el texto a la OWL API, para
	 * soltar el TriG y el texto aplanado antes de cargar: con go-basic son
	 * cientos de MB que si no estarian en memoria a la vez que la ontologia.
	 */
	private static java.nio.file.Path flattenTrig(java.nio.file.Path source, java.nio.file.Path target)
			throws java.io.IOException, TrigFlattener.TrigSyntaxException {
		java.nio.file.Path directory = target.getParent() != null ? target.getParent() : source.toAbsolutePath().getParent();
		java.nio.file.Path flattened = java.nio.file.Files.createTempFile(directory, "aplanado-", ".ttl");
		try {
			String turtle = TrigFlattener.flatten(
					java.nio.file.Files.readString(source, java.nio.charset.StandardCharsets.UTF_8));
			java.nio.file.Files.writeString(flattened, turtle, java.nio.charset.StandardCharsets.UTF_8);
			return flattened;
		} catch (java.io.IOException | TrigFlattener.TrigSyntaxException | RuntimeException exception) {
			java.nio.file.Files.deleteIfExists(flattened);
			throw exception;
		}
	}

	/** Ids de los proyectos con la ontologia cargada en memoria. */
	public List<Integer> loadedProjects() {
		return new ArrayList<>(projects.keySet());
	}

	/**
	 * Libera de memoria la ontologia de un proyecto. Devuelve si habia algo.
	 *
	 * Sacarla del mapa alcanza para la ontologia y su manager: sin
	 * referencias, el recolector se los lleva. Los razonadores que hubiera
	 * prendidos se disponen explicitamente antes: HermiT reserva estructuras
	 * internas que conviene liberar ahi mismo y no esperar al GC. El archivo
	 * .owl en disco queda intacto.
	 */
	public boolean unload(int projectId) {
		ProjectOntology project = projects.remove(projectId);
		// Aunque no hubiera nada cargado: descartar resetea el archivo, y si la
		// ontologia se libero por inactividad con cambios volcados, lo que se
		// vuelva a cargar es otra cosa. Ver `nextEpochs`.
		nextEpochs.put(projectId, ProjectOntology.newEpoch());
		if (project == null) {
			return false;
		}
		project.disposeReasoners();
		return true;
	}

	/** Libera las ontologias que nadie toco en RELEASE_AFTER_IDLE_MINUTES. */
	int unloadIdle() {
		return unloadIdle(TimeUnit.MINUTES.toMillis(RELEASE_AFTER_IDLE_MINUTES));
	}

	/**
	 * Libera las ontologias ociosas por mas de `idleLimitMillis` milisegundos.
	 *
	 * El limite es parametro para que los tests puedan forzar el barrido sin
	 * esperar la media hora real.
	 */
	int unloadIdle(long idleLimitMillis) {
		int released = 0;

		Iterator<Map.Entry<Integer, ProjectOntology>> it = projects.entrySet().iterator();
		while (it.hasNext()) {
			Map.Entry<Integer, ProjectOntology> entry = it.next();
			if (entry.getValue().idleMillis() <= idleLimitMillis) {
				continue;
			}

			// Se escribe lo pendiente antes de soltarla. Django ya no vuelca en
			// cada edicion, asi que sin esto media hora de inactividad se lleva
			// el trabajo no guardado: la recarga siguiente lee el archivo, que
			// tendria el ultimo commit, y no avisa nada.
			//
			// Negarse a descargarla seria peor: dejaria clavada en memoria una
			// ontologia de cientos de MB mientras alguien tenga cambios sin
			// guardar, que es indefinidamente.
			boolean flushed = entry.getValue().flushIfDirty();
			// Ver el comentario de `unload`: se libera aca mismo, no se
			// espera al GC.
			entry.getValue().disposeReasoners();

			it.remove();
			released++;
			System.out.println("Ontologia del proyecto " + entry.getKey()
					+ " liberada de memoria por inactividad."
					+ (flushed ? " Se escribieron los cambios sin guardar." : ""));
		}
		return released;
	}

	/**
	 * Arranca el hilo que libera de memoria las ontologias que nadie usa.
	 *
	 * Una ontologia grande son cientos de MB de heap. Sin esto, abrir varias a
	 * lo largo del dia las deja todas cargadas hasta que el proceso muera.
	 *
	 * El hilo es daemon: no tiene que impedir que la JVM termine.
	 */
	private void startIdleSweeper() {
		// Hilo daemon: no tiene que impedir que la JVM termine.
		ScheduledExecutorService sweeper = Executors.newSingleThreadScheduledExecutor(runnable -> {
			Thread thread = new Thread(runnable, "ontology-idle-sweeper");
			thread.setDaemon(true);
			return thread;
		});

		sweeper.scheduleWithFixedDelay(
				this::unloadIdle, SWEEP_EVERY_MINUTES, SWEEP_EVERY_MINUTES, TimeUnit.MINUTES);
	}

	/**
	 * Punto de entrada del proceso Java.
	 *
	 * Levanta el servidor py4j, que es como Django le habla a este proceso:
	 * expone este objeto por un socket, y del lado de Python las llamadas se ven
	 * como si fueran metodos locales.
	 *
	 * @param args sin uso.
	 */
	public static void main(String[] args) {
		// Las cargas no usan el parser de JSON-LD (ver `OntologyLoading`), pero si
		// algun camino lo usara, que no vaya a buscar "contextos" a la red: seria
		// una salida que no pasa por los controles de `SafeImportFetcher`.
		System.setProperty("com.github.jsonldjava.disallowRemoteContextLoading", "true");

		OWLGateway gateway = new OWLGateway();
		gateway.startIdleSweeper();

		// Py4J levanta un socket en el puerto 25333 y expone el objeto gateway como entry point con id "t".
		// Django se conecta a ese socket y llama a los metodos de este objeto.
		GatewayServer server = new GatewayServer(gateway);
		server.start();
		System.out.println("OWL Gateway iniciado en puerto 25333. Esperando conexiones...");
		System.out.println("Ontologias por proyecto, se liberan de memoria tras "
				+ RELEASE_AFTER_IDLE_MINUTES + " minutos de inactividad.");
	}
}