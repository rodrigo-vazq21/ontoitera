package com.prgrado.gateway;

import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.formats.FunctionalSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;
import org.semanticweb.owlapi.formats.OWLXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RioRDFXMLDocumentFormat;
import org.semanticweb.owlapi.formats.RioTurtleDocumentFormat;
import org.semanticweb.owlapi.formats.TurtleDocumentFormat;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLSubAnnotationPropertyOfAxiom;
import org.semanticweb.owlapi.model.OWLAnnotationPropertyRangeAxiom;
import org.semanticweb.owlapi.model.OWLAnnotationPropertyDomainAxiom;
import org.semanticweb.owlapi.model.RemoveImport;
import org.semanticweb.owlapi.model.AddImport;
import org.semanticweb.owlapi.model.AddOntologyAnnotation;
import org.semanticweb.owlapi.model.OWLOntologyID;
import org.semanticweb.owlapi.model.SetOntologyID;
import org.semanticweb.owlapi.model.OWLDataRange;
import org.semanticweb.owlapi.model.OWLNaryIndividualAxiom;
import org.semanticweb.owlapi.model.OWLIndividual;
import org.semanticweb.owlapi.model.OWLObject;
import org.semanticweb.owlapi.model.OWLPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLUnaryPropertyAxiom;
import org.semanticweb.owlapi.model.OWLSubPropertyAxiom;
import org.semanticweb.owlapi.model.OWLSubPropertyChainOfAxiom;
import org.semanticweb.owlapi.model.OWLNaryPropertyAxiom;
import org.semanticweb.owlapi.model.RemoveAxiom;
import org.semanticweb.owlapi.model.AddAxiom;
import org.semanticweb.owlapi.model.parameters.OntologyCopy;
import org.semanticweb.owlapi.model.parameters.Imports;
import org.semanticweb.owlapi.model.OWLDocumentFormat;
import org.semanticweb.owlapi.model.OWLImportsDeclaration;
import org.semanticweb.owlapi.model.RemoveOntologyAnnotation;
import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLDeclarationAxiom;
import org.semanticweb.owlapi.model.OWLEntity;
import org.semanticweb.owlapi.model.OWLLiteral;
import org.semanticweb.owlapi.model.OWLAnnotation;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLAnnotationProperty;
import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLClassAssertionAxiom;
import org.semanticweb.owlapi.model.OWLClassExpression;
import org.semanticweb.owlapi.model.OWLDataFactory;
import org.semanticweb.owlapi.model.OWLDataProperty;
import org.semanticweb.owlapi.model.OWLDataPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLDataPropertyExpression;
import org.semanticweb.owlapi.model.OWLDatatype;
import org.semanticweb.owlapi.model.OWLDatatypeRestriction;
import org.semanticweb.owlapi.model.OWLLiteral;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLObjectProperty;
import org.semanticweb.owlapi.model.OWLObjectInverseOf;
import org.semanticweb.owlapi.model.OWLObjectPropertyExpression;
import org.semanticweb.owlapi.model.OWLObjectPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLObjectPropertyDomainAxiom;
import org.semanticweb.owlapi.model.OWLObjectPropertyRangeAxiom;
import org.semanticweb.owlapi.model.OWLObjectIntersectionOf;
import org.semanticweb.owlapi.model.OWLQuantifiedObjectRestriction;
import org.semanticweb.owlapi.model.OWLObjectSomeValuesFrom;
import org.semanticweb.owlapi.model.OWLObjectAllValuesFrom;
import org.semanticweb.owlapi.model.OWLObjectMinCardinality;
import org.semanticweb.owlapi.model.OWLObjectMaxCardinality;
import org.semanticweb.owlapi.model.OWLObjectExactCardinality;
import org.semanticweb.owlapi.model.OWLObjectHasValue;
import org.semanticweb.owlapi.model.OWLFunctionalObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLTransitiveObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLSymmetricObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLAsymmetricObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLReflexiveObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLIrreflexiveObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLInverseFunctionalObjectPropertyAxiom;
import org.semanticweb.owlapi.model.OWLInverseObjectPropertiesAxiom;
import org.semanticweb.owlapi.model.OWLEquivalentObjectPropertiesAxiom;
import org.semanticweb.owlapi.model.OWLDisjointObjectPropertiesAxiom;
import org.semanticweb.owlapi.model.OWLSubObjectPropertyOfAxiom;
import org.semanticweb.owlapi.model.OWLEquivalentClassesAxiom;
import org.semanticweb.owlapi.model.OWLDisjointClassesAxiom;
import org.semanticweb.owlapi.model.OWLDisjointUnionAxiom;
import org.semanticweb.owlapi.model.OWLNaryClassAxiom;
import org.semanticweb.owlapi.model.OWLSubDataPropertyOfAxiom;
import org.semanticweb.owlapi.model.OWLEquivalentDataPropertiesAxiom;
import org.semanticweb.owlapi.model.OWLDisjointDataPropertiesAxiom;
import org.semanticweb.owlapi.model.OWLFunctionalDataPropertyAxiom;
import org.semanticweb.owlapi.model.OWLDataPropertyDomainAxiom;
import org.semanticweb.owlapi.model.OWLDataPropertyRangeAxiom;
import org.semanticweb.owlapi.model.OWLSameIndividualAxiom;
import org.semanticweb.owlapi.model.OWLDifferentIndividualsAxiom;
import org.semanticweb.owlapi.model.OWLNegativeObjectPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLNegativeDataPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLHasKeyAxiom;
import org.semanticweb.owlapi.model.OWLPropertyExpression;
import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.OWLSubClassOfAxiom;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.OWLOntologyManager;
import org.semanticweb.owlapi.reasoner.OWLReasoner;
import org.semanticweb.owlapi.util.RemappingIndividualProvider;
import org.semanticweb.owlapi.util.OWLObjectDuplicator;
import org.semanticweb.owlapi.model.OWLOntologyChange;
import org.semanticweb.owlapi.util.ShortFormProvider;
import org.semanticweb.owlapi.util.mansyntax.ManchesterOWLSyntaxParser;
import org.semanticweb.owlapi.manchestersyntax.renderer.ManchesterOWLSyntaxOWLObjectRendererImpl;
import org.semanticweb.owlapi.functional.renderer.FunctionalSyntaxObjectRenderer;
import org.semanticweb.owlapi.util.DefaultPrefixManager;
import org.semanticweb.owlapi.dlsyntax.renderer.DLSyntaxObjectRenderer;
import org.semanticweb.owlapi.model.OWLOntologyCreationException;
import org.semanticweb.owlapi.io.StringDocumentSource;
import org.semanticweb.owlapi.formats.ManchesterSyntaxDocumentFormat;

// Generadores de la OWL API para lo que no se arma a mano en `inferredAxioms`
// (inversas y caracteristicas de propiedades).
import org.semanticweb.owlapi.util.InferredInverseObjectPropertiesAxiomGenerator;
import org.semanticweb.owlapi.util.InferredObjectPropertyCharacteristicAxiomGenerator;
import org.semanticweb.owlapi.util.InferredDataPropertyCharacteristicAxiomGenerator;


import java.io.File;
import java.io.StringWriter;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.function.BiFunction;
import java.util.function.ToIntFunction;
import static com.prgrado.gateway.Rows.row;
import static com.prgrado.gateway.Rows.sortRows;

import java.util.HashMap;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Map;
import java.util.Set;


import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;

/**
 * La ontologia de UN proyecto, con todas las operaciones de OWL API sobre ella.
 *
 * Los metodos son `synchronized` porque la OWL API no es thread-safe y py4j
 * atiende cada conexion en su propio hilo. El candado es de esta instancia, o
 * sea POR PROYECTO: dos proyectos corren en paralelo, y dos peticiones del mismo
 * proyecto se serializan, que ya es el modelo (el lock de edicion de Django
 * garantiza un solo editor por proyecto).
 *
 * `loadOntology` es la excepcion deliberada: ver su comentario.
 */
public class ProjectOntology {

	private OWLOntologyManager manager;
	private OWLOntology ontology;

	/**
	 * Se incrementa con cada modificacion. Django lo expone en un endpoint barato
	 * para que el frontend sepa si tiene que volver a pedir la estructura, que es
	 * cara. Permite que un usuario vea los cambios en curso de otro sin polling
	 * pesado ni WebSockets.
	 *
	 * `volatile` para poder leerlo sin el candado (ver `revisionToken`). Se
	 * escribe siempre con el candado tomado, asi que ningun incremento se pierde.
	 */
	private volatile long revision = 0;

	/**
	 * Identifica esta instancia, para distinguir una recarga de una edicion.
	 *
	 * Soltar el proyecto (descartar, restaurar, la liberacion por inactividad o
	 * reiniciar la JVM) crea una instancia nueva cuya revision vuelve a empezar:
	 * sin esto, la revision 3 de antes y la 3 de despues se confundirian aunque
	 * la ontologia sea otra.
	 */
	private final String epoch;

	/** Un epoch nuevo, al azar. */
	static String newEpoch() {
		return Long.toString(
				java.util.concurrent.ThreadLocalRandom.current().nextLong() & Long.MAX_VALUE, 36);
	}

	/**
	 * Se incrementa cada vez que una corrida del razonador se recalcula.
	 *
	 * Las corridas son compartidas: si alguien sincroniza HermiT, cambia lo que
	 * ven todos los que lo tienen prendido, sin que la ontologia cambie. El pulso
	 * lo lee para que esas pantallas pregunten de nuevo por su razonador. Como
	 * `revision`, se escribe con el candado y se lee sin el.
	 */
	private volatile long reasonerStamp = 0;

	/**
	 * Axiomas que entraron y salieron desde el ultimo guardado, ya netos.
	 *
	 * Es lo que la auditoria registra como cambios. Antes se anotaba la operacion
	 * que se pedia por HTTP, y eso no describe el estado: agregar una clase y
	 * borrarla quedaba como dos cambios aunque el archivo no se moviera, borrar
	 * una clase se anotaba como una linea aunque se llevara cuarenta axiomas por
	 * delante, y una importacion entera figuraba como un solo "Importado".
	 *
	 * Se lleva por lo que efectivamente le pasa al modelo, no por lo que se pidio.
	 * Un axioma que entra y despues sale se cancela solo, que es justo lo que hace
	 * falta: si el neto queda vacio, no hay nada que guardar.
	 */
	private final Set<OWLAxiom> journalAdded = new LinkedHashSet<>();
	private final Set<OWLAxiom> journalRemoved = new LinkedHashSet<>();

	/**
	 * Los renombres hechos desde el ultimo guardado: IRI vieja -> IRI nueva.
	 *
	 * Va aparte de los otros dos porque el diario es un **listener**: recibe
	 * `OWLOntologyChange` crudos y ve N bajas y N altas indistinguibles de N
	 * ediciones a mano. La intencion no le llega, asi que `renameEntity` la
	 * anota aca explicitamente.
	 *
	 * Un renombre encadenado se compone: si ya hay `x -> b` y ahora se renombra
	 * `b -> c`, queda `x -> c`. Y si vuelve al origen, la entrada desaparece.
	 * Los pasos intermedios no son estados a los que nadie pueda volver.
	 */
	private final Map<String, String> journalRenames = new LinkedHashMap<>();

	/**
	 * `journalRenames` al reves: IRI nueva -> IRI vieja.
	 *
	 * Para componer un renombre hay que encontrar cual termina en la IRI que se
	 * renombra ahora. Recorriendo `journalRenames` eso costaba lo que mide el
	 * diario, y mudar un espacio de cincuenta mil entidades lo hacia cincuenta
	 * mil veces. Se mantiene junto con el otro, en `recordRename` y donde se
	 * vacia.
	 */
	private final Map<String, String> journalRenameSources = new HashMap<>();

	/**
	 * Los cambios de espacio de nombres desde el ultimo guardado: viejo -> nuevo.
	 *
	 * Mudar un espacio son N renombres, y ya quedan en `journalRenames`, que es
	 * lo que la restauracion necesita. Esto anota ademas que fue **una**
	 * operacion, para que la auditoria la muestre como tal y no como N filas
	 * que parecen no haber cambiado nada: el nombre local queda igual.
	 *
	 * Se compone igual que un renombre: `a -> b` y `b -> c` es `a -> c`, y
	 * volver al original no deja nada.
	 */
	private final Map<String, String> journalNamespaces = new LinkedHashMap<>();

	/**
	 * Las fusiones desde el ultimo guardado, con los axiomas que movio cada una.
	 *
	 * Una fusion se audita axioma por axioma, porque es la unica forma de poder
	 * volver atras. Esto guarda cuales de esos axiomas fueron de la fusion, para
	 * que la auditoria los muestre adentro de una sola fila "Fusionado" y no
	 * sueltos entre el resto de lo que se edito.
	 */
	private final List<MergeRecord> journalMerges = new ArrayList<>();

	/** Una fusion: quien se fue, en quien quedo, y que axiomas entraron y salieron. */
	private static final class MergeRecord {
		String oldIri;
		String newIri;
		Set<OWLAxiom> added = new LinkedHashSet<>();
		Set<OWLAxiom> removed = new LinkedHashSet<>();
	}

	/**
	 * La cabecera tal como quedo en el archivo: IRI, version y anotaciones.
	 *
	 * Va aparte del diario porque el diario es un listener de cambios de
	 * **axiomas**, y estos no lo son. Ver `headerRows`.
	 */
	private final List<Map<String, String>> savedHeaderRows = new ArrayList<>();

	/**
	 * Indice de entidades para el buscador del grafo: IRI, nombre y tipo.
	 *
	 * Se arma una vez y se reusa mientras la revision no cambie. Buscar por
	 * nombre obliga a leer el rdfs:label de cada entidad, y hacerlo en cada
	 * tecleo sobre una ontologia de 52.000 clases no es viable: armarlo cuesta
	 * cerca de un segundo, recorrerlo unos milisegundos.
	 *
	 * Hay uno por cada forma de nombrar en uso, porque se busca por el nombre
	 * que ve cada uno: dos personas en el mismo proyecto pueden mirar en modos
	 * distintos. Se tiran todos cuando cambia la revision.
	 *
	 * Lleno, se va el que hace mas que nadie usa, y no todos: con mas formas de
	 * nombrar en uso que lugares, vaciarlo entero hacia que cada busqueda
	 * volviera a armar el suyo.
	 */
	private final Map<String, List<String[]>> entityIndexes =
			new LinkedHashMap<>(8, 0.75f, true) {
				private static final long serialVersionUID = 1L;

				@Override
				protected boolean removeEldestEntry(Map.Entry<String, List<String[]>> eldest) {
					return size() > MAX_ENTITY_INDEXES;
				}
			};
	private long entityIndexesRevision = -1;

	/**
	 * Cuantos indices del buscador se guardan a la vez.
	 *
	 * Uno por modo de nombrar en uso: alcanza para un equipo, y acota la
	 * memoria si alguien prueba configuraciones una tras otra.
	 */
	private static final int MAX_ENTITY_INDEXES = 4;

	/**
	 * Restricciones con los dos extremos nombrados, indexadas por sujeto y por
	 * relleno.
	 *
	 * Un `A subClassOf p some B` es la relacion que mas se lee en una ontologia
	 * de dominio —en GO es `part_of`, en pizza `hasTopping`— y no vive en
	 * ningun indice de la OWL API: el relleno esta adentro de una expresion
	 * anonima. Sin esto, saber que clases apuntan a B obligaria a recorrer
	 * todos los axiomas de la ontologia en cada pedido de vecindario.
	 *
	 * Se arma de una pasada y se reusa mientras la revision no cambie.
	 */
	/**
	 * La jerarquia tal como la muestra un arbol de clases, cacheada por revision.
	 *
	 * No es la de los axiomas `SubClassOf`: suma la herencia que vive adentro de
	 * una equivalencia o de un `and`, que es la que hace que `MeatyPizza` cuelgue
	 * de `Pizza` aunque no haya ningun `SubClassOf` escrito. Es lo que muestra
	 * Protege en su arbol asertado.
	 *
	 * Se cachea por el mismo motivo que `rootClasses`: armarla recorre todos los
	 * axiomas de equivalencia y de subclase, y el arbol la consulta una vez por
	 * cada nivel que alguien abre.
	 */
	private ToldHierarchy toldHierarchy;
	private long toldHierarchyRevision = -1;

	private Map<String, List<Restriction>> restrictionsBySubject;
	private Map<String, List<Restriction>> restrictionsByFiller;
	private Map<String, List<String>> superclassesInExpression;
	private Map<String, List<String>> subclassesInExpression;
	private long restrictionsRevision = -1;

	/**
	 * Cuantos vecinos tiene cada nodo, cacheado por revision.
	 *
	 * Contarlos obliga a armar la lista entera de vecinos, y la de subclases
	 * viene ordenada, o sea O(n log n). El numero se pide para cada nodo de cada
	 * respuesta, se lo haya expandido o no: una clase con 20.000 hijas costaba
	 * unos 30 ms en cada respuesta que la incluyera, aunque fuera la misma
	 * pantalla mostrando el mismo nodo.
	 */
	private final Map<String, Integer> neighborCounts = new HashMap<>();
	private long neighborCountsRevision = -1;

	/**
	 * Lo que ofrece "Mostrar como", cacheado por revision.
	 *
	 * Contar los valores de cada propiedad por idioma recorre todas las
	 * anotaciones del cierre —en go-basic, cientos de miles—, y lo pide cada
	 * pantalla que dibuja el desplegable.
	 */
	private String renderingOptions;
	private long renderingOptionsRevision = -1;

	/**
	 * Momento del ultimo uso, para liberar de memoria por inactividad las
	 * ontologias que nadie esta mirando. Liberar no pierde nada porque el barrido
	 * llama antes a flushIfDirty(): el archivo en disco queda con lo no guardado,
	 * asi que recargar reconstruye el estado exacto.
	 */
	private volatile long lastAccess = System.currentTimeMillis();

	/** El proyecto de esta instancia. Ver `setProjectId`. */
	private volatile int projectId;

	/**
	 * IRIs de los owl:imports que la ultima carga no pudo resolver.
	 *
	 * Se juntan aca y se consultan aparte, en vez de agregarse a la respuesta de
	 * loadOntology, para no tocar el protocolo "OK:"/"ERROR:" que Django parsea
	 * por prefijo.
	 */
	private final List<String> missingImports = new ArrayList<>();

	/**
	 * Path absoluto del archivo que corresponde a la ontologia cargada, o "" si
	 * no hay ninguna.
	 *
	 * Lo consulta Django para saber si hace falta cargar. La respuesta tiene que
	 * venir de aca y no de una variable de Django: el gateway es otro proceso,
	 * que puede reiniciarse o liberar la ontologia por inactividad sin avisar.
	 * Preguntando, un "" se interpreta como "hay que cargar" y todo sigue.
	 */
	private String loadedPath = "";

	/**
	 * Los razonadores prendidos sobre esta ontologia: a lo sumo uno por tipo,
	 * compartido por quienes lo eligieron (ver ReasonerRun).
	 *
	 * No es la fuente de verdad de nada: es una vista calculada sobre
	 * `ontology`. Una edicion la deja vieja pero no la apaga; cargar otra
	 * ontologia se lleva las instancias, y descargar el proyecto todo.
	 */
	private final Map<ReasonerType, ReasonerRun> reasonerRuns = new java.util.EnumMap<>(ReasonerType.class);

	/**
	 * Crea el contenedor de la ontologia de un proyecto, todavia vacio.
	 *
	 * El manager se reemplaza entero en cada carga, asi que este es solo el
	 * inicial: sirve para que los metodos que preguntan por el estado no tengan
	 * que contemplar un null antes de que se cargue nada.
	 */
	public ProjectOntology() {
		this(newEpoch());
	}

	/**
	 * Con un epoch dado: el que dejo el registro al soltar a pedido la instancia
	 * anterior (ver `OWLGateway.unload`). Asi la primera carga da el mismo token
	 * que el pulso ya venia mostrando, y quien mira no recarga dos veces.
	 *
	 * @param epoch el epoch de esta instancia.
	 */
	ProjectOntology(String epoch) {
		this.epoch = epoch;
		this.manager = OWLManager.createOWLOntologyManager();
	}

	/**
	 * El proyecto de esta instancia. Lo fija el registro al crearla.
	 *
	 * Solo hace falta para generar la IRI de las entidades de una ontologia
	 * anonima: ver `getEntityIriStart`.
	 *
	 * @param id el id del proyecto.
	 */
	void setProjectId(int id) {
		this.projectId = id;
	}

	/**
	 * Numero de revision actual. Cambia con cada modificacion.
	 *
	 * Sin `synchronized`: el candado lo tienen tambien guardar y sincronizar el
	 * razonador, que duran segundos o minutos, y quien solo quiere saber si algo
	 * cambio no tiene por que esperarlos.
	 */
	public long getRevision() {
		return revision;
	}

	/**
	 * La revision junto con la instancia: `<epoch>:<revision>`.
	 *
	 * Es lo que consulta seguido el pulso del proyecto (ver
	 * `OWLGateway.peekRevision`), asi que no toma el candado. Dos tokens
	 * distintos quieren decir que la ontologia en memoria pudo cambiar; uno igual,
	 * que no cambio.
	 *
	 * @return el token, o "" si nunca se cargo nada: la revision se mueve recien
	 *         con la primera carga.
	 */
	public String revisionToken() {
		long current = revision;
		return current == 0 ? "" : epoch + ":" + current;
	}

	/**
	 * La instancia, sola: lo que distingue una recarga de una edicion.
	 *
	 * Va con la revision en cada seccion de la estructura, para que quien la
	 * guarde sepa si sigue siendo de esta instancia (ver `revisionToken`).
	 *
	 * @return el epoch.
	 */
	String epoch() {
		return epoch;
	}

	/**
	 * Cuantas veces se recalculo una corrida del razonador. Sin candado, como
	 * `revisionToken`.
	 */
	public long reasonerStamp() {
		return reasonerStamp;
	}

	/**
	 * Marca que la ontologia cambio.
	 *
	 * Lo llama Django desde el decorador `ontology_mutation`, que es el unico
	 * punto por el que pasan todas las modificaciones: un solo lugar responsable
	 * de mantener el numero al dia, en vez de cada metodo por su cuenta.
	 */
	public synchronized void bumpRevision() {
		// Con esto, lo que calculo cada razonador queda viejo: se sigue viendo,
		// marcado, hasta que alguien lo sincroniza (ver ReasonerRun).
		revision++;
	}

	/**
	 * Si la ontologia en memoria tiene cambios que el archivo todavia no refleja.
	 *
	 * Es la señal de "sin guardar" del sistema, y de ella depende el cierre de
	 * version. Sin ontologia cargada no hay nada pendiente.
	 *
	 * Mira el neto y no la revision: la revision se mueve con cada edicion, asi
	 * que renombrar y volver al nombre anterior, o agregar algo y quitarlo,
	 * dejaba la ontologia marcada como sin guardar cuando ya era igual a la del
	 * archivo. Guardar la rechazaba por no tener cambios, y el aviso seguia ahi.
	 */
	public synchronized boolean hasUnsavedChanges() {
		return ontology != null && hasPendingChanges();
	}

	/**
	 * Escribe lo pendiente al archivo del que se cargo, si hay algo pendiente.
	 *
	 * Lo llama el barrido de ontologias ociosas antes de sacarla de memoria: sin
	 * esto, media hora de inactividad se lleva el trabajo no guardado, y la
	 * recarga siguiente devuelve el ultimo commit sin decir nada.
	 *
	 * @return true si escribio algo.
	 */
	synchronized boolean flushIfDirty() {
		if (!hasUnsavedChanges() || loadedPath.isEmpty()) {
			return false;
		}
		return "OK".equals(saveOntology(loadedPath));
	}

	/** Milisegundos desde el ultimo uso, para liberar de memoria por inactividad. */
	public long idleMillis() {
		return System.currentTimeMillis() - lastAccess;
	}

	/**
	 * Marca que alguien acaba de usar esta ontologia.
	 *
	 * Lo llama el registro en cada acceso. Es lo que evita que el barrido por
	 * inactividad libere de memoria una ontologia que se esta usando.
	 */
	void touch() {
		lastAccess = System.currentTimeMillis();
	}

	/**
	 * La carpeta del proyecto, de donde salen sus imports; null si no se dijo.
	 *
	 * La dice Django en cada carga, en vez de deducirla del archivo: el diff de
	 * una restauracion carga desde un temporal del sistema, y buscar imports al
	 * lado de ese archivo era recorrer una carpeta compartida con todo lo demas,
	 * otros proyectos incluidos.
	 */
	private File projectFolder;

	/**
	 * Con que se bajan los imports de la web en cada carga.
	 *
	 * Es un campo para que los tests lo apunten a un servidor local, o lo
	 * apaguen devolviendo null; el gateway usa siempre el de fabrica, que no deja
	 * pedir direcciones internas.
	 */
	java.util.function.Supplier<SafeImportFetcher> webImports = SafeImportFetcher::standard;

	/**
	 * Carga un archivo sin resolver nada de afuera: ni otros archivos ni la web.
	 *
	 * Sus imports quedan faltantes. Es lo que corresponde cuando no se sabe de
	 * que proyecto es el archivo: sin carpeta no hay de donde resolverlos sin
	 * arriesgar leer los de otro.
	 *
	 * @param filePath el archivo.
	 * @return `OK:<iri>`, o un texto que empieza con `ERROR:`.
	 */
	public String loadOntology(String filePath) {
		return load(new File(filePath), null, false);
	}

	/**
	 * Carga un archivo de un proyecto, con sus imports.
	 *
	 * Cada import se resuelve primero con las ontologias del proyecto —los
	 * archivos de su carpeta—, despues de la web con todos los cuidados, y si no,
	 * queda faltante. Lo bajado no se guarda: vive en memoria mientras la
	 * ontologia esta abierta.
	 *
	 * @param filePath el archivo.
	 * @param projectFolder la carpeta del proyecto.
	 * @return `OK:<iri>`, o un texto que empieza con `ERROR:`.
	 */
	public String loadOntology(String filePath, String projectFolder) {
		return load(new File(filePath), folderOf(projectFolder), true);
	}

	/** La carpeta dada, o null si no hay ninguna. */
	private static File folderOf(String path) {
		return path == null || path.isBlank() ? null : new File(path).getAbsoluteFile();
	}

	/**
	 * Carga un archivo .owl.
	 *
	 * NO es `synchronized`, a diferencia del resto: cargar una ontologia grande
	 * —y bajar sus imports— puede tardar minutos, y sostener el monitor todo ese
	 * tiempo dejaria congelado a cualquiera que este leyendo este mismo proyecto.
	 *
	 * @param file el archivo.
	 * @param folder la carpeta del proyecto, o null para no resolver nada del disco.
	 * @param fromWeb si los imports que no estan en el proyecto se bajan de la web.
	 * @return `OK:<iri>`, o un texto que empieza con `ERROR:`.
	 */
	String load(File file, File folder, boolean fromWeb) {
		SafeImportFetcher fetcher = fromWeb ? webImports.get() : null;
		try {
			SafeIriMapper mapper = new SafeIriMapper(folder, fetcher);
			OWLOntologyManager loadManager = OntologyLoading.newManager(mapper);

			// Los imports faltantes se juntan en una lista local y no en el campo
			// compartido: el listener corre durante la carga, que no esta bajo el
			// candado, asi que escribir directo al campo mezclaria los resultados
			// de dos cargas simultaneas del mismo proyecto.
			List<String> foundMissing = Collections.synchronizedList(new ArrayList<>());
			loadManager.addMissingImportListener(
					event -> foundMissing.add(event.getImportedOntologyURI().toString()));

			// Un import que no resuelve no aborta la carga: la ontologia queda sin
			// esos axiomas y Django avisa cuales faltaron.
			OWLOntology loaded;
			try (ClosingFileSource source = new ClosingFileSource(file)) {
				loaded = loadManager.loadOntologyFromOntologyDocument(source, OntologyLoading.configuration());
			}
			mapper.restoreDocumentIris(loadManager);

			// El estado se reemplaza de una sola vez y recien con la carga
			// terminada: `manager` y `ontology` tienen que corresponderse, porque
			// cada ontologia pertenece a su manager. Si la carga falla, el bloque
			// no se ejecuta y queda intacto lo que habia.
			//
			// Es lo unico que va bajo el candado: son asignaciones de referencias
			// y duran microsegundos.
			synchronized (this) {
				// Las instancias apuntan a la ontologia que se esta por
				// reemplazar: se liberan, y quienes tenian el razonador prendido
				// lo siguen teniendo, sin resultados hasta sincronizar.
				for (ReasonerRun run : reasonerRuns.values()) {
					run.dispose();
				}
				this.manager = loadManager;
				this.ontology = loaded;
				this.loadedPath = file.getAbsolutePath();
				this.projectFolder = folder;
				this.missingImports.clear();
				this.missingImports.addAll(foundMissing);
				this.revision++;
				// El diario arranca vacio y se engancha recien ahora: los axiomas
				// que el parser fue agregando durante la carga no son cambios de
				// nadie. Por eso el listener va sobre el manager ya cargado.
				this.journalAdded.clear();
				this.journalRemoved.clear();
				// Los axiomas guardados para restaurar son de la ontologia que se
				// reemplaza.
				this.removedByCanonical.clear();
				this.journalRenames.clear();
				this.journalRenameSources.clear();
				this.journalNamespaces.clear();
				this.journalMerges.clear();
				loadManager.addOntologyChangeListener(this::journal);
				snapshotHeader();
			}

			// Se lee de `loaded` y no del campo: fuera del candado otro hilo podria
			// haber cargado otra cosa encima.
			return "OK:" + loaded.getOntologyID().getOntologyIRI().map(Object::toString).orElse("");
		} catch (StackOverflowError | OutOfMemoryError tooComplex) {
			// Un archivo armado para eso —anidamiento sin fin, un documento enorme—
			// no puede llevarse el hilo del pedido: se informa como cualquier error.
			return "ERROR:El archivo es demasiado grande o complejo para leerlo";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		} finally {
			// Lo bajado de la web ya esta en memoria; el disco no se queda con nada.
			if (fetcher != null) {
				fetcher.close();
			}
		}
	}

	/**
	 * Los imports declarados por la ontologia activa y de donde vino cada uno.
	 *
	 * `project` si se resolvio con un archivo del proyecto, `web` si se bajo de
	 * la IRI, `missing` si no se pudo resolver. Lo de la web conviene
	 * mostrarlo: no queda versionado con el proyecto, y el mismo commit puede
	 * verse distinto si la fuente cambia.
	 *
	 * @return una fila por import declarado, con `iri`, `source` y `document`.
	 */
	synchronized List<Map<String, String>> importsWithSource() {
		List<Map<String, String>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		for (OWLImportsDeclaration declaration : ontology.getImportsDeclarations()) {
			IRI imported = declaration.getIRI();
			OWLOntology loadedOntology = manager.getImportedOntology(declaration);
			String source;
			String document = "";
			if (loadedOntology == null || missingImports.contains(imported.toString())) {
				source = "missing";
			} else {
				IRI location = manager.getOntologyDocumentIRI(loadedOntology);
				document = location.toString();
				source = "file".equalsIgnoreCase(location.getScheme()) ? "project" : "web";
				if ("project".equals(source)) {
					// Solo el nombre: la ruta del servidor no le dice nada a nadie.
					document = document.substring(document.lastIndexOf('/') + 1);
				}
			}
			rows.add(Rows.row("iri", imported.toString(), "source", source, "document", document));
		}
		rows.sort((a, b) -> a.get("iri").compareTo(b.get("iri")));
		return rows;
	}

	/**
	 * Agrega un owl:imports a la ontologia activa y carga lo importado.
	 *
	 * Se resuelve igual que al abrir: primero las ontologias del proyecto,
	 * despues la web. Si no se puede cargar, no se agrega: un import que no
	 * resuelve no aporta nada y deja la ficha avisando de un faltante que se
	 * acaba de crear a mano.
	 *
	 * Bajar puede tardar, asi que no se hace con el candado tomado: se valida,
	 * se suelta el candado, se carga lo importado en un manager aparte, y recien
	 * para incorporarlo se vuelve a tomar. Antes el proyecto quedaba congelado
	 * para todos —lecturas incluidas— mientras un sitio lento no respondia.
	 *
	 * Lo que lo importado importa a su vez y no se pudo cargar queda en
	 * `getMissingImports`, como al abrir la ontologia.
	 *
	 * @param iri la IRI de la ontologia a importar.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public String addImport(String iri) {
		String text = iri == null ? "" : iri.trim();
		IRI imported;
		OWLImportsDeclaration declaration;
		OWLOntology target;
		File folder;

		synchronized (this) {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			if (!isAbsoluteIri(text)) {
				return "ERROR:La IRI del import tiene que ser absoluta: " + text;
			}
			imported = IRI.create(text);
			if (ontology.getOntologyID().getOntologyIRI().map(imported::equals).orElse(false)) {
				return "ERROR:Una ontologia no se puede importar a si misma";
			}
			declaration = manager.getOWLDataFactory().getOWLImportsDeclaration(imported);
			if (ontology.getImportsDeclarations().contains(declaration)) {
				return "ERROR:La ontologia ya importa " + text;
			}
			// Ya esta cargada —se quito el import y se vuelve a poner—: no hay
			// nada que ir a buscar.
			if (manager.getImportedOntology(declaration) != null) {
				return declareImport(declaration, text);
			}
			target = ontology;
			folder = projectFolder;
		}

		SafeImportFetcher fetcher = webImports.get();
		try {
			SafeIriMapper mapper = new SafeIriMapper(folder, fetcher);
			OWLOntologyManager scratch = OntologyLoading.newManager(mapper);
			// Lo pedido tiene que cargar; lo que eso importa a su vez puede faltar,
			// igual que al abrir una ontologia, y se avisa igual.
			scratch.setOntologyLoaderConfiguration(OntologyLoading.configuration());
			List<String> transitiveMissing = Collections.synchronizedList(new ArrayList<>());
			scratch.addMissingImportListener(
					event -> transitiveMissing.add(event.getImportedOntologyURI().toString()));
			try {
				scratch.loadOntology(imported);
			} catch (Exception | StackOverflowError | OutOfMemoryError failure) {
				String reason = mapper.failures().get(text);
				return "ERROR:No se pudo cargar " + text + ": "
						+ (reason != null ? reason : "no se pudo leer como ontologia");
			}
			mapper.restoreDocumentIris(scratch);

			synchronized (this) {
				// Mientras se bajaba alguien pudo cargar otro archivo: lo bajado
				// era para la ontologia de antes.
				if (ontology != target) {
					return "ERROR:La ontologia cambio mientras se cargaba el import. Volve a intentarlo.";
				}
				if (ontology.getImportsDeclarations().contains(declaration)) {
					return "ERROR:La ontologia ya importa " + text;
				}
				List<OWLOntology> copies = new ArrayList<>();
				for (OWLOntology part : scratch.getOntologies()) {
					if (!manager.contains(part.getOntologyID())) {
						OWLOntology copy = manager.copyOntology(part, OntologyCopy.DEEP);
						manager.setOntologyDocumentIRI(copy, scratch.getOntologyDocumentIRI(part));
						copies.add(copy);
					}
				}
				String result = declareImport(declaration, text);
				if (result.startsWith("ERROR:")) {
					// Lo copiado era para este import, que no quedo: si se
					// quedara, ocuparia memoria sin que nada lo use.
					for (OWLOntology copy : copies) {
						manager.removeOntology(copy);
					}
					return result;
				}
				for (String missing : transitiveMissing) {
					// Lo que el proyecto ya tiene cargado no falta, aunque la carga
					// aparte no lo haya encontrado.
					if (!missingImports.contains(missing) && !isLoaded(IRI.create(missing))) {
						missingImports.add(missing);
					}
				}
				return result;
			}
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		} finally {
			if (fetcher != null) {
				fetcher.close();
			}
		}
	}

	/**
	 * Declara un import cuya ontologia ya esta en el manager.
	 *
	 * @param declaration el import.
	 * @param text su IRI, como la escribio el usuario.
	 * @return `"OK"`, o un `ERROR:` si lo cargado no es lo que el import nombra.
	 */
	private String declareImport(OWLImportsDeclaration declaration, String text) {
		manager.applyChange(new AddImport(ontology, declaration));
		if (manager.getImportedOntology(declaration) == null) {
			// Lo que se bajo de esa direccion declara otra IRI: el import no la
			// encontraria al abrir el archivo de nuevo.
			manager.applyChange(new RemoveImport(ontology, declaration));
			return "ERROR:Lo que se encontro en " + text + " es una ontologia con otra IRI";
		}
		missingImports.remove(text);
		revision++;
		return "OK";
	}

	/**
	 * Quita un owl:imports de la ontologia activa.
	 *
	 * Lo importado deja de verse, pero el manager lo conserva cargado: si se
	 * vuelve a importar no hay que ir a buscarlo de nuevo.
	 *
	 * @param iri la IRI del import.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String removeImport(String iri) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			String text = iri == null ? "" : iri.trim();
			OWLImportsDeclaration declaration =
					manager.getOWLDataFactory().getOWLImportsDeclaration(IRI.create(text));
			if (!ontology.getImportsDeclarations().contains(declaration)) {
				return "ERROR:La ontologia no importa " + text;
			}
			manager.applyChange(new RemoveImport(ontology, declaration));
			missingImports.remove(text);
			pruneMissingImports();
			revision++;
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Si el manager del proyecto ya tiene una ontologia con esa IRI, o cargada
	 * desde ese documento.
	 */
	private boolean isLoaded(IRI iri) {
		if (manager.contains(iri)) {
			return true;
		}
		for (OWLOntology loaded : manager.getOntologies()) {
			if (iri.equals(manager.getOntologyDocumentIRI(loaded))) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Saca de los faltantes los que ya ninguna ontologia del cierre declara.
	 *
	 * Al quitar un import se van tambien los que el traia a su vez: si
	 * quedaran, la pantalla seguiria avisando de algo que ya no se importa.
	 */
	private void pruneMissingImports() {
		Set<String> declared = new HashSet<>();
		for (OWLOntology each : ontology.getImportsClosure()) {
			for (OWLImportsDeclaration imported : each.getImportsDeclarations()) {
				declared.add(imported.getIRI().toString());
			}
		}
		missingImports.retainAll(declared);
	}

	/** IRIs de los owl:imports que la ultima carga no pudo resolver. */
	public synchronized List<String> getMissingImports() {
		return new ArrayList<>(missingImports);
	}

	/** Path absoluto del archivo cargado ahora mismo, o "" si no hay ninguno. */
	public synchronized String getLoadedPath() {
		return loadedPath;
	}

	/**
	 * Reapunta la ontologia ya cargada a otro archivo, sin volver a parsearla.
	 *
	 * Lo usa el import, que carga el .owl desde un temporal y recien despues le
	 * da su nombre definitivo. Sin esto la siguiente operacion ve que el path
	 * cargado no coincide con el del proyecto y reparsea el archivo entero: sobre
	 * una ontologia grande son varios segundos repitiendo trabajo ya hecho.
	 *
	 * Solo cambia la etiqueta de que archivo corresponde a lo que hay en memoria.
	 * Es responsabilidad de quien llama que ese archivo tenga exactamente los
	 * bytes que se cargaron; en el import lo garantiza el rename del temporal.
	 */
	public synchronized String adoptLoadedPath(String filePath) {
		if (ontology == null) {
			return "ERROR:No hay ontologia cargada";
		}
		this.loadedPath = new File(filePath).getAbsolutePath();
		return "OK";
	}

	/**
	 * Lo que se agrega al nombre del archivo para el temporal de un guardado.
	 *
	 * Django lo ignora en el repositorio del proyecto (`GITIGNORE` en
	 * versioning/repository.py), para que uno que sobreviva a una caida no
	 * cuente como cambio.
	 */
	static final String SAVING_SUFFIX = ".saving";

	/**
	 * Guarda la ontologia actual en el path indicado.
	 *
	 * En la misma sintaxis con la que se cargo, ver `saveFormat`.
	 *
	 * Escribe primero en un temporal al lado del archivo y recien al terminar lo
	 * pone en su lugar. Escribir directo sobre el archivo lo dejaba cortado si el
	 * proceso moria a mitad de camino, y el editor ya no podia abrir la ontologia
	 * del proyecto; asi una caida deja el archivo como estaba.
	 *
	 * @param filePath donde escribirla.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String saveOntology(String filePath) {
		java.nio.file.Path target = new File(filePath).getAbsoluteFile().toPath();
		java.nio.file.Path temporary = target.resolveSibling(target.getFileName() + SAVING_SUFFIX);
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			try (java.io.OutputStream outputStream = java.nio.file.Files.newOutputStream(temporary)) {
				manager.saveOntology(ontology, saveFormat(manager, ontology), outputStream);
			}
			replaceWith(temporary, target);
			// El archivo quedo con lo que hay en memoria en este momento, asi que
			// el diario vuelve a cero: lo que sigue se mide contra este estado.
			this.journalAdded.clear();
			this.journalRemoved.clear();
			this.journalRenames.clear();
			this.journalRenameSources.clear();
			this.journalNamespaces.clear();
			this.journalMerges.clear();
			snapshotHeader();
			return "OK";
		} catch (Exception exception) {
			try {
				java.nio.file.Files.deleteIfExists(temporary);
			} catch (java.io.IOException ignored) {
				// Un temporal que quedo: el proximo guardado lo pisa.
			}
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Pone el temporal de un guardado en el lugar del archivo.
	 *
	 * De una sola vez donde el sistema de archivos lo permite: quien lea el
	 * archivo en ese momento ve el anterior o el nuevo, nunca uno a medias.
	 *
	 * @param temporary el archivo ya escrito entero.
	 * @param target el archivo que reemplaza.
	 * @throws java.io.IOException si no se lo pudo mover.
	 */
	private static void replaceWith(java.nio.file.Path temporary, java.nio.file.Path target)
			throws java.io.IOException {
		try {
			java.nio.file.Files.move(temporary, target,
					java.nio.file.StandardCopyOption.REPLACE_EXISTING,
					java.nio.file.StandardCopyOption.ATOMIC_MOVE);
		} catch (java.nio.file.AtomicMoveNotSupportedException exception) {
			java.nio.file.Files.move(temporary, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
		}
	}

	/**
	 * La cabecera del documento como filas comparables.
	 *
	 * La IRI de la ontologia, la de version y cada una de sus anotaciones. No
	 * son axiomas —un `SetOntologyID` o un `AddOntologyAnnotation` no traen
	 * ninguno—, asi que el diario, que es un listener de cambios de axiomas, no
	 * los ve. Se comparan por foto: contra la que quedo en el archivo para
	 * saber que falta guardar, y entre dos ontologias para el diff de una
	 * restauracion.
	 *
	 * Por foto y no anotando cada operacion, el neto sale solo: cambiar la IRI
	 * y volver a la anterior no deja cambio, igual que agregar una anotacion y
	 * quitarla.
	 *
	 * @return una fila por dato, con `kind` y `value`.
	 */
	synchronized List<Map<String, String>> headerRows() {
		List<Map<String, String>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		OWLOntologyID id = ontology.getOntologyID();
		rows.add(Rows.row("kind", "ontology_iri",
				"value", id.getOntologyIRI().map(IRI::toString).orElse("")));
		rows.add(Rows.row("kind", "version_iri",
				"value", id.getVersionIRI().map(IRI::toString).orElse("")));

		List<String> annotations = new ArrayList<>();
		for (OWLAnnotation annotation : ontology.getAnnotations()) {
			annotations.add(renderOntologyAnnotation(annotation));
		}
		// Ordenadas para que dos fotos del mismo estado se comparen igual: las
		// anotaciones vienen en un Set que no promete ningun orden.
		Collections.sort(annotations);
		for (String text : annotations) {
			rows.add(Rows.row("kind", "annotation", "value", text));
		}

		// Los prefijos viven en el formato del documento, ni siquiera en la
		// ontologia: sin la foto, editarlos no dejaba nada que guardar.
		for (Map.Entry<String, String> prefix : prefixMap().entrySet()) {
			rows.add(Rows.row("kind", "prefix",
					"value", prefix.getKey() + " " + prefix.getValue()));
		}

		// Los imports tampoco son axiomas: un `AddImport` no pasa por el diario.
		List<String> imports = new ArrayList<>();
		for (OWLImportsDeclaration declaration : ontology.getImportsDeclarations()) {
			imports.add(declaration.getIRI().toString());
		}
		Collections.sort(imports);
		for (String iri : imports) {
			rows.add(Rows.row("kind", "import", "value", iri));
		}

		return rows;
	}

	/** Una anotacion de la ontologia en una linea, como la lee una persona. */
	private String renderOntologyAnnotation(OWLAnnotation annotation) {
		String property = annotation.getProperty().getIRI().toString();
		if (!annotation.getValue().asLiteral().isPresent()) {
			return property + " " + annotation.getValue().toString();
		}

		OWLLiteral literal = annotation.getValue().asLiteral().get();
		String language = literal.getLang() == null ? "" : literal.getLang();
		return property + " \"" + literal.getLiteral() + "\""
				+ (language.isEmpty() ? "" : "@" + language);
	}

	/** Guarda la foto de la cabecera: a partir de aca se mide contra esto. */
	private void snapshotHeader() {
		savedHeaderRows.clear();
		savedHeaderRows.addAll(headerRows());
	}

	/**
	 * Cambios de cabecera desde el ultimo guardado.
	 *
	 * @return las filas de `DiffJson.headerDiff`, vacias si no se movio nada.
	 */
	synchronized List<Map<String, String>> pendingHeaderChanges() {
		return DiffJson.headerDiff(savedHeaderRows, headerRows());
	}

	/**
	 * Cambia la IRI de la ontologia y la de version.
	 *
	 * Es lo que en Protege se edita en la pestania de la ontologia activa. No
	 * toca ninguna entidad: las clases y las propiedades conservan sus IRIs,
	 * que es lo que la OWL API hace y lo que corresponde, porque el espacio de
	 * nombres de una entidad no tiene por que ser el de su documento.
	 *
	 * @param ontologyIri la IRI nueva, o vacio para dejarla anonima.
	 * @param versionIri la IRI de version, o vacio para sacarla.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String setOntologyId(String ontologyIri, String versionIri) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			String iri = ontologyIri == null ? "" : ontologyIri.trim();
			String version = versionIri == null ? "" : versionIri.trim();

			// Una ontologia anonima no puede tener version: la version dice
			// cual de las varias de *esa* ontologia es, y sin IRI no hay
			// ninguna a la que pertenecer. La OWL API lo rechaza igual, pero
			// con una excepcion que no explica nada.
			if (iri.isEmpty() && !version.isEmpty()) {
				return "ERROR:Una ontologia sin IRI no puede declarar una version";
			}
			if (!iri.isEmpty() && !isAbsoluteIri(iri)) {
				return "ERROR:La IRI de la ontologia tiene que ser absoluta: " + iri;
			}
			if (!version.isEmpty() && !isAbsoluteIri(version)) {
				return "ERROR:La IRI de version tiene que ser absoluta: " + version;
			}

			OWLOntologyID created = new OWLOntologyID(
					iri.isEmpty() ? Optional.empty() : Optional.of(IRI.create(iri)),
					version.isEmpty() ? Optional.empty() : Optional.of(IRI.create(version)));
			manager.applyChange(new SetOntologyID(ontology, created));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Si el texto es una IRI absoluta, que es lo unico que OWL admite aca. */
	static boolean isAbsoluteIri(String text) {
		try {
			return new java.net.URI(text).isAbsolute();
		} catch (java.net.URISyntaxException exception) {
			return false;
		}
	}

	/**
	 * Si una sintaxis escribe cualquier ontologia OWL 2 sin perder nada.
	 *
	 * Son las cuatro que define el W3C como serializaciones completas: RDF/XML,
	 * Turtle, OWL/XML y la funcional. Turtle aparece dos veces porque con
	 * `owlapi-rio` en el classpath un archivo Turtle se lee como
	 * `RioTurtleDocumentFormat` y no como `TurtleDocumentFormat`; mirando solo
	 * la segunda, un .ttl se seguia convirtiendo al guardar.
	 *
	 * Manchester queda afuera a proposito: no tiene sintaxis para todo OWL 2,
	 * y guardar en ella podria dejar axiomas en el camino.
	 */
	private static boolean isLossless(OWLDocumentFormat format) {
		return format instanceof RDFXMLDocumentFormat
				|| format instanceof RioRDFXMLDocumentFormat
				|| format instanceof TurtleDocumentFormat
				|| format instanceof RioTurtleDocumentFormat
				|| format instanceof OWLXMLDocumentFormat
				|| format instanceof FunctionalSyntaxDocumentFormat;
	}

	/**
	 * Con que sintaxis se escribe una ontologia al guardarla.
	 *
	 * La misma con la que se cargo. Antes era siempre RDF/XML: un .owl escrito
	 * en OWL/XML —lo que deja "Save as" de Protege— salia convertido en el
	 * primer guardado, y ese commit reescribia el archivo entero. El significado
	 * se conservaba, pero el historial y los diffs, que son lo que esta
	 * plataforma cuida, quedaban con un cambio de todas las lineas que nadie
	 * hizo.
	 *
	 * Si la sintaxis original puede perder axiomas —Manchester, OBO— se guarda
	 * en RDF/XML con los prefijos que traia: cambiar la sintaxis es preferible
	 * a perder contenido.
	 *
	 * @param manager el manager de la ontologia.
	 * @param ontology la ontologia a guardar.
	 * @return el formato a usar.
	 */
	private static OWLDocumentFormat saveFormat(
			OWLOntologyManager manager, OWLOntology ontology) {
		OWLDocumentFormat loaded = manager.getOntologyFormat(ontology);
		if (loaded != null && isLossless(loaded)) {
			return loaded;
		}

		RDFXMLDocumentFormat rdfxml = new RDFXMLDocumentFormat();
		if (loaded != null && loaded.isPrefixOWLDocumentFormat()) {
			rdfxml.copyPrefixesFrom(loaded.asPrefixOWLDocumentFormat());
		}
		return rdfxml;
	}

	/**
	 * Las sintaxis en las que se puede exportar, por la clave que usa Django.
	 *
	 * Manchester se ofrece aunque no se guarde en ella: exportar es una copia
	 * que alguien pidio en esa sintaxis para leerla, no el archivo del
	 * proyecto.
	 */
	private static OWLDocumentFormat exportFormat(String key) {
		switch (key) {
			case "rdfxml":
				return new RDFXMLDocumentFormat();
			case "turtle":
				return new TurtleDocumentFormat();
			case "owlxml":
				return new OWLXMLDocumentFormat();
			case "functional":
				return new FunctionalSyntaxDocumentFormat();
			case "manchester":
				return new ManchesterSyntaxDocumentFormat();
			default:
				return null;
		}
	}

	/**
	 * Escribe un archivo de ontologia en otra sintaxis.
	 *
	 * Trabaja con un manager propio y no con la ontologia abierta: lo que se
	 * exporta es la version guardada, que Django saca del repositorio, y no lo
	 * que hay en memoria. En un proyecto compartido, exportar desde memoria le
	 * daria a cualquiera el trabajo sin guardar de quien esta editando.
	 *
	 * No es `synchronized` a proposito: no toca el estado de esta instancia, y
	 * convertir una ontologia grande tarda segundos que no tienen por que
	 * frenar las ediciones de otro.
	 *
	 * Los prefijos del archivo original pasan a la copia, asi los nombres
	 * cortos que el documento declaraba se siguen usando en la otra sintaxis.
	 *
	 * @param sourcePath el archivo a convertir.
	 * @param formatKey `rdfxml`, `turtle`, `owlxml`, `functional` o `manchester`.
	 * @param targetPath donde escribir la copia.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public String convertOntology(String sourcePath, String formatKey, String targetPath) {
		try {
			OWLDocumentFormat target = exportFormat(formatKey);
			if (target == null) {
				return "ERROR:Formato de exportacion desconocido: " + formatKey;
			}

			// Sin carpeta ni web: no se carga ningun import. Para cambiar de
			// sintaxis no hacen falta, y las declaraciones `owl:imports` quedan en
			// la copia porque son de la cabecera. Antes se intentaba bajar cada
			// uno, y la descarga esperaba el timeout de los que no respondian.
			OWLOntologyManager own = OntologyLoading.newManager(new SafeIriMapper(null, null));
			OWLOntology copy;
			try (ClosingFileSource source = new ClosingFileSource(new File(sourcePath))) {
				copy = own.loadOntologyFromOntologyDocument(source, OntologyLoading.configuration());
			}

			OWLDocumentFormat original = own.getOntologyFormat(copy);
			if (target.isPrefixOWLDocumentFormat() && original != null
					&& original.isPrefixOWLDocumentFormat()) {
				target.asPrefixOWLDocumentFormat()
						.copyPrefixesFrom(original.asPrefixOWLDocumentFormat());
			}

			try (FileOutputStream output = new FileOutputStream(new File(targetPath))) {
				own.saveOntology(copy, target, output);
			}
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Devuelve la IRI de la ontologia cargada, o vacio si es anonima.
	 *
	 * Vacio y no un texto como "(sin IRI)": quien la recibe la usa como dato, para
	 * mostrarla, editarla y armar las IRIs de las entidades nuevas.
	 */
	public synchronized String getOntologyIRI() {
		if (ontology == null) {
			return "ERROR:No hay ontologia cargada";
		}
		return ontology.getOntologyID().getOntologyIRI().map(Object::toString).orElse("");
	}

	/**
	 * Con que empiezan las IRIs de las entidades nuevas que siguen a la ontologia.
	 *
	 * Es la IRI de la ontologia o, si es anonima, una generada: una ontologia puede
	 * no tener IRI, pero una entidad la necesita. Protege hace lo mismo con una
	 * base fija. Esta lleva el id del proyecto para que dos proyectos nunca generen
	 * la misma IRI, y va con `urn:` porque es un nombre y no una direccion web.
	 *
	 * Es la unica regla: de aca salen las entidades que se crean por nombre, las
	 * que se crean con identificador y la vista previa de las preferencias.
	 *
	 * @return el inicio, sin separador si es el generado.
	 */
	public synchronized String getEntityIriStart() {
		String iri = getOntologyIRI();
		return iri.isEmpty() ? "urn:ontoitera:project:" + projectId : iri;
	}

	/** Devuelve una lista de IRIs de todas las clases, sin owl:Thing. */
	public synchronized List<String> getClasses() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		// Del cierre: una clase importada tiene que estar en el arbol.
		for (OWLClass owlClass : ontology.getClassesInSignature(Imports.INCLUDED)) {
			if (!owlClass.isOWLThing() && !owlClass.isOWLNothing()) {
				result.add(owlClass.getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Junta una lectura hecha sobre cada ontologia del cierre de imports.
	 *
	 * Los indices por entidad de la OWL API —los axiomas de una clase, las
	 * aserciones de un individuo— no aceptan `Imports`: miran una ontologia
	 * por vez.
	 *
	 * @param ontology la ontologia activa.
	 * @param reader que leer de cada una.
	 * @return lo leido de todas, la activa primero.
	 */
	static <T> List<T> inClosure(OWLOntology ontology,
			java.util.function.Function<OWLOntology, java.util.Collection<? extends T>> reader) {
		List<T> all = new ArrayList<>(reader.apply(ontology));
		for (OWLOntology current : ontology.getImportsClosure()) {
			if (!current.equals(ontology)) {
				all.addAll(reader.apply(current));
			}
		}
		return all;
	}

	/**
	 * Las anotaciones de una IRI en la ontologia y en todo lo que importa.
	 *
	 * Se lee del cierre y se escribe solo en la activa, como en Protege. La
	 * etiqueta de una clase importada vive en el import: leyendo solo la
	 * activa, esa clase aparecia como un casco sin nombre ni padre.
	 *
	 * Estatica porque tambien la usa `OntologyJson`, que recibe la ontologia.
	 *
	 * @param ontology la ontologia activa.
	 * @param iri de quien.
	 * @return sus anotaciones, de cualquiera de las ontologias del cierre.
	 */
	static List<OWLAnnotationAssertionAxiom> annotationsInClosure(OWLOntology ontology, IRI iri) {
		List<OWLAnnotationAssertionAxiom> all = new ArrayList<>();
		for (OWLOntology current : ontology.getImportsClosure()) {
			all.addAll(current.getAnnotationAssertionAxioms(iri));
		}
		return all;
	}

	/**
	 * Las entidades que vienen de un import y no son de la ontologia activa.
	 *
	 * Importada es la que ninguna declaracion de la activa nombra y algun
	 * import si. Una que la activa solo menciona —`Pizza SubClassOf Comida`,
	 * con Comida de otro archivo— sigue siendo de ese otro archivo: por eso no
	 * alcanza con estar en la firma de la activa.
	 *
	 * Sirve para no ofrecer lo que no se puede hacer: renombrarla o borrarla
	 * reescribiria axiomas de otro archivo, y eso rompe el modelo de un archivo
	 * por commit del que dependen el diario y la restauracion.
	 *
	 * @return las IRIs, de cualquier tipo de entidad.
	 */
	synchronized Set<String> importedEntityIris() {
		Set<String> imported = new LinkedHashSet<>();
		if (ontology == null) {
			return imported;
		}
		Set<OWLOntology> importedOntologies = new HashSet<>(ontology.getImportsClosure());
		importedOntologies.remove(ontology);
		if (importedOntologies.isEmpty()) {
			return imported;
		}
		for (OWLOntology other : importedOntologies) {
			for (OWLEntity entity : other.getSignature()) {
				if (!entity.isBuiltIn() && !ontology.isDeclared(entity)) {
					imported.add(entity.getIRI().toString());
				}
			}
		}
		return imported;
	}

	/** Devuelve una lista de IRIs de todas las object properties. */
	public synchronized List<String> getObjectProperties() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature(Imports.INCLUDED)) {
			if (!property.isOWLTopObjectProperty() && !property.isOWLBottomObjectProperty()) {
				result.add(property.getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Dominio y caracteristicas de TODAS las object properties, en una llamada.
	 *
	 * Formato por fila: iri||dominio||carac1,carac2
	 *
	 * Django arma la vista de estructura con esto en lugar de preguntar propiedad
	 * por propiedad: ahorra dos viajes py4j por cada una, y de paso recorre los
	 * axiomas de cada propiedad una sola vez en vez de una por dato.
	 *
	 * Devuelve las mismas propiedades y en el mismo orden que getObjectProperties().
	 */
	public synchronized List<String> getObjectPropertiesDetail() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature(Imports.INCLUDED)) {
			if (property.isOWLTopObjectProperty() || property.isOWLBottomObjectProperty()) {
				continue;
			}

			String domain = "";
			List<String> characteristics = new ArrayList<>();

			for (OWLAxiom axiom : ontology.getAxioms(property)) {
				if (axiom instanceof OWLObjectPropertyDomainAxiom) {
					if (domain.isEmpty()) {
						domain = describeDomain(((OWLObjectPropertyDomainAxiom) axiom).getDomain());
					}
				} else if (axiom instanceof OWLFunctionalObjectPropertyAxiom) {
					characteristics.add("functional");
				} else if (axiom instanceof OWLTransitiveObjectPropertyAxiom) {
					characteristics.add("transitive");
				} else if (axiom instanceof OWLSymmetricObjectPropertyAxiom) {
					characteristics.add("symmetric");
				} else if (axiom instanceof OWLAsymmetricObjectPropertyAxiom) {
					characteristics.add("asymmetric");
				}
			}

			Collections.sort(characteristics);
			result.add(property.getIRI() + "||" + domain + "||" + String.join(",", characteristics));
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Dominio, rango y caracteristicas de TODAS las data properties, en una llamada.
	 *
	 * Formato por fila: iri||dominio||rango||carac1,carac2
	 *
	 * El rango es el tipo de dato que lleva un valor de la propiedad (ver
	 * `valueDatatype`), no la expresión entera: es lo que necesita el formulario
	 * de agregar un valor.
	 *
	 * Devuelve las mismas propiedades y en el mismo orden que getDataProperties().
	 */
	public synchronized List<String> getDataPropertiesDetail() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		for (org.semanticweb.owlapi.model.OWLDataProperty property
				: ontology.getDataPropertiesInSignature(Imports.INCLUDED)) {
			if (property.isOWLTopDataProperty() || property.isOWLBottomDataProperty()) {
				continue;
			}

			String domain = "";
			String range = "";
			List<String> characteristics = new ArrayList<>();

			for (OWLAxiom axiom : ontology.getAxioms(property)) {
				if (axiom instanceof OWLDataPropertyDomainAxiom) {
					if (domain.isEmpty()) {
						domain = describeDomain(((OWLDataPropertyDomainAxiom) axiom).getDomain());
					}
				} else if (axiom instanceof OWLDataPropertyRangeAxiom) {
					if (range.isEmpty()) {
						range = valueDatatype(((OWLDataPropertyRangeAxiom) axiom).getRange());
					}
				} else if (axiom instanceof OWLFunctionalDataPropertyAxiom) {
					characteristics.add("functional");
				}
			}

			Collections.sort(characteristics);
			result.add(property.getIRI() + "||" + domain + "||" + range
					+ "||" + String.join(",", characteristics));
		}

		Collections.sort(result);
		return result;
	}

	/** Un dominio se describe por su IRI si es una clase, y por su forma si no. */
	private String describeDomain(OWLClassExpression domain) {
		return domain.isOWLClass() ? domain.asOWLClass().getIRI().toString() : domain.toString();
	}

	/**
	 * El tipo de dato que lleva un valor de una propiedad con ese rango.
	 *
	 * Un rango puede ser un tipo con nombre, como `xsd:decimal`, o una
	 * expresión: una restricción como `xsd:decimal[>= 0, <= 100]`, una
	 * enumeración o una unión. De una restricción sirve el tipo que restringe,
	 * porque todo valor válido es de ese tipo. Las demás expresiones no tienen
	 * un tipo único y se tratan como si la propiedad no tuviera rango.
	 *
	 * @param range el rango de la propiedad.
	 * @return la IRI del tipo, o "" si el rango no determina uno.
	 */
	private static String valueDatatype(OWLDataRange range) {
		if (range.isOWLDatatype()) {
			return range.asOWLDatatype().getIRI().toString();
		}
		if (range instanceof OWLDatatypeRestriction) {
			return ((OWLDatatypeRestriction) range).getDatatype().getIRI().toString();
		}
		return "";
	}

	/** Devuelve una lista de IRIs de todos los individuos. */
	public synchronized List<String> getIndividuals() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		for (OWLNamedIndividual individual : ontology.getIndividualsInSignature(Imports.INCLUDED)) {
			result.add(individual.getIRI().toString());
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Extrae las medidas base necesarias para calcular indicadores OQuaRE y
	 * OntoQA. Se devuelve un Map para que Py4J lo convierta directamente a un
	 * diccionario Python; las formulas y sus escalas se mantienen en Django.
	 */
	public synchronized Map<String, Double> getQualityBaseMetrics() {
		Map<String, Double> result = new HashMap<>();
		if (ontology == null) {
			return result;
		}

		// Lo importado que la activa solo menciona no es de esta ontologia: sin
		// esto una clase de un import contaba como "sin etiqueta" propia —la
		// etiqueta esta en el import— y bajaba el puntaje injustamente.
		Set<String> imported = importedEntityIris();

		Set<OWLClass> classes = new HashSet<>();
		for (OWLClass owlClass : ontology.getClassesInSignature()) {
			if (!owlClass.isOWLThing() && !owlClass.isOWLNothing()
					&& !imported.contains(owlClass.getIRI().toString())) {
				classes.add(owlClass);
			}
		}
		List<OWLObjectProperty> objectProperties = new ArrayList<>();
		for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature()) {
			if (!imported.contains(property.getIRI().toString())) {
				objectProperties.add(property);
			}
		}
		List<org.semanticweb.owlapi.model.OWLDataProperty> dataProperties = new ArrayList<>();
		for (org.semanticweb.owlapi.model.OWLDataProperty property
				: ontology.getDataPropertiesInSignature()) {
			if (!imported.contains(property.getIRI().toString())) {
				dataProperties.add(property);
			}
		}
		long individuals = ontology.getIndividualsInSignature().stream()
				.filter(individual -> !imported.contains(individual.getIRI().toString()))
				.count();

		Map<OWLClass, Set<OWLClass>> parents = new HashMap<>();
		Map<OWLClass, Set<OWLClass>> children = new HashMap<>();
		for (OWLClass owlClass : classes) {
			parents.put(owlClass, new HashSet<>());
			children.put(owlClass, new HashSet<>());
		}

		double subclassRelations = 0;
		for (OWLSubClassOfAxiom axiom : ontology.getAxioms(AxiomType.SUBCLASS_OF)) {
			if (!axiom.getSubClass().isAnonymous() && !axiom.getSuperClass().isAnonymous()) {
				OWLClass child = axiom.getSubClass().asOWLClass();
				OWLClass parent = axiom.getSuperClass().asOWLClass();
				if (!child.isOWLNothing() && !parent.isOWLThing()
						&& classes.contains(child) && classes.contains(parent)) {
					parents.get(child).add(parent);
					children.get(parent).add(child);
					subclassRelations++;
				}
			}
		}

		double leafClasses = 0;
		double rootClasses = 0;
		double multipleParents = 0;
		double totalDirectParents = 0;
		double totalDirectChildren = 0;
		double classesWithoutLabels = 0;
		for (OWLClass owlClass : classes) {
			Set<OWLClass> classParents = parents.get(owlClass);
			Set<OWLClass> classChildren = children.get(owlClass);
			if (classChildren.isEmpty()) leafClasses++;
			if (classParents.isEmpty()) rootClasses++;
			if (classParents.size() > 1) multipleParents++;
			totalDirectParents += classParents.size();
			totalDirectChildren += classChildren.size();
			boolean hasLabel = ontology.getAnnotationAssertionAxioms(owlClass.getIRI()).stream()
					.anyMatch(annotation -> annotation.getProperty().isLabel());
			if (!hasLabel) classesWithoutLabels++;
		}

		double objectPropertiesWithoutDomain = 0;
		double objectPropertiesWithoutRange = 0;
		for (OWLObjectProperty property : objectProperties) {
			if (ontology.getObjectPropertyDomainAxioms(property).isEmpty()) objectPropertiesWithoutDomain++;
			if (ontology.getObjectPropertyRangeAxioms(property).isEmpty()) objectPropertiesWithoutRange++;
		}

		double dataPropertiesWithoutDomain = 0;
		double dataPropertiesWithoutRange = 0;
		for (org.semanticweb.owlapi.model.OWLDataProperty property : dataProperties) {
			if (ontology.getDataPropertyDomainAxioms(property).isEmpty()) dataPropertiesWithoutDomain++;
			if (ontology.getDataPropertyRangeAxioms(property).isEmpty()) dataPropertiesWithoutRange++;
		}

		Set<OWLClass> populatedClasses = new HashSet<>();
		ontology.getAxioms(AxiomType.CLASS_ASSERTION).forEach(axiom -> {
			if (!axiom.getClassExpression().isAnonymous()) {
				OWLClass assertedClass = axiom.getClassExpression().asOWLClass();
				if (classes.contains(assertedClass)) populatedClasses.add(assertedClass);
			}
		});

		double annotationAssertions = classes.stream()
				.mapToLong(owlClass -> ontology.getAnnotationAssertionAxioms(owlClass.getIRI()).size())
				.sum();
		double propertyUsages = ontology.getAxioms(AxiomType.OBJECT_PROPERTY_ASSERTION).size()
				+ ontology.getAxioms(AxiomType.DATA_PROPERTY_ASSERTION).size();
		double maxDepth = 0;
		for (OWLClass leaf : classes) {
			if (children.get(leaf).isEmpty()) {
				maxDepth = Math.max(maxDepth, maximumDepth(leaf, parents, new HashSet<>()));
			}
		}

		result.put("classes", (double) classes.size());
		result.put("leaf_classes", leafClasses);
		result.put("root_classes", rootClasses);
		result.put("individuals", (double) individuals);
		result.put("populated_classes", (double) populatedClasses.size());
		result.put("object_properties", (double) objectProperties.size());
		result.put("data_properties", (double) dataProperties.size());
		result.put("annotation_assertions", annotationAssertions);
		result.put("property_usages", propertyUsages);
		result.put("subclass_relations", subclassRelations);
		result.put("classes_with_multiple_parents", multipleParents);
		result.put("classes_without_labels", classesWithoutLabels);
		result.put("object_properties_without_domain", objectPropertiesWithoutDomain);
		result.put("object_properties_without_range", objectPropertiesWithoutRange);
		result.put("data_properties_without_domain", dataPropertiesWithoutDomain);
		result.put("data_properties_without_range", dataPropertiesWithoutRange);
		result.put("maximum_depth", maxDepth);
		result.put("total_direct_parents", totalDirectParents);
		result.put("total_direct_children", totalDirectChildren);
		return result;
	}

	/**
	 * Cuantos niveles hay entre una clase y la raiz, por el camino mas largo.
	 *
	 * Es una de las metricas de calidad: un arbol muy profundo suele indicar
	 * sobre-especializacion, y uno demasiado plano, falta de estructura.
	 *
	 * Se lleva el camino recorrido para no caer en recursion infinita si la
	 * jerarquia tiene un ciclo. Un ciclo es un error de la ontologia, pero no
	 * tiene por que colgar la medicion.
	 *
	 * @param owlClass la clase desde la que se mide.
	 * @param parents las superclases directas de cada clase.
	 * @param currentPath por donde se viene bajando, para detectar ciclos.
	 * @return la profundidad maxima, o 0 si se detecto un ciclo.
	 */
	private int maximumDepth(OWLClass owlClass, Map<OWLClass, Set<OWLClass>> parents,
			Set<OWLClass> currentPath) {
		// Un ciclo no debe provocar recursion infinita; su deteccion detallada se
		// puede incorporar luego como un QualityFinding separado.
		if (!currentPath.add(owlClass)) return 0;
		Set<OWLClass> directParents = parents.getOrDefault(owlClass, Collections.emptySet());
		if (directParents.isEmpty()) return 1;
		int depth = 0;
		for (OWLClass parent : directParents) {
			depth = Math.max(depth, 1 + maximumDepth(parent, parents, new HashSet<>(currentPath)));
		}
		return depth;
	}

	/** La entidad que ya ocupa esa IRI, o null si esta libre. */
	private OWLEntity entityAt(IRI iri) {
		Set<OWLEntity> found = entitiesAt(iri, Imports.EXCLUDED);
		return found.isEmpty() ? null : found.iterator().next();
	}

	/**
	 * Las entidades de la firma que tienen esa IRI.
	 *
	 * Reemplaza a `getEntitiesInSignature(IRI)`, que en la OWL API 5.1 arma la
	 * firma entera y la filtra en cada llamada: preguntar por cada entidad de un
	 * espacio de nombres era recorrer la firma una vez por entidad, y mudar uno
	 * de veinte mil clases tardaba lo mismo que todo lo demas junto. Esto
	 * pregunta por cada uno de los seis tipos en el indice de referencias.
	 *
	 * Por `containsReference` y no por `containsEntityInSignature`: esa, cuando
	 * la entidad no esta en el indice —cinco de cada seis preguntas—, recorre
	 * las anotaciones de la ontologia y las ordena en cada llamada. Sobre
	 * go-basic eran la mitad de los trece segundos de mudar su espacio de
	 * nombres. Lo que el indice no ve son las propiedades que solo anotan la
	 * ontologia misma, y esas se miran aparte, como lo hacia la firma.
	 *
	 * `containsReference` esta deprecada, y la OWL API recomienda en su lugar
	 * justo la lenta. Las variantes por IRI no lo estan, pero arman un conjunto
	 * con las IRIs de todo el indice y lo tiran con cada cambio: cada edicion
	 * pagaria rearmarlo.
	 *
	 * El orden es el de la OWL API, que las ordena por tipo: quien se queda con
	 * la primera, como `entityAt`, sigue eligiendo la misma.
	 *
	 * @param iri la IRI.
	 * @param imports si tambien se mira en las ontologias importadas.
	 * @return a lo sumo una entidad por tipo; vacio si la IRI no nombra nada.
	 */
	@SuppressWarnings("deprecation")
	private Set<OWLEntity> entitiesAt(IRI iri, Imports imports) {
		OWLDataFactory factory = manager.getOWLDataFactory();
		Set<OWLEntity> found = new LinkedHashSet<>();
		for (OWLEntity candidate : List.of(
				factory.getOWLClass(iri), factory.getOWLObjectProperty(iri),
				factory.getOWLDataProperty(iri), factory.getOWLNamedIndividual(iri),
				factory.getOWLAnnotationProperty(iri), factory.getOWLDatatype(iri))) {
			if (ontology.containsReference(candidate, imports)
					|| candidate.isOWLAnnotationProperty()
							&& annotatesOntology(candidate.asOWLAnnotationProperty(), imports)) {
				found.add(candidate);
			}
		}
		return found;
	}

	/** Si la propiedad anota a la ontologia misma, que el indice de referencias no cuenta. */
	private boolean annotatesOntology(OWLAnnotationProperty property, Imports imports) {
		return imports.stream(ontology)
				.anyMatch(each -> each.annotations().anyMatch(a -> a.getProperty().equals(property)));
	}

	/**
	 * El error de crear una entidad con esa IRI, o null si la IRI esta libre.
	 *
	 * Crear sobre una IRI ocupada no falla solo: agregar una declaracion que ya
	 * esta es agregar un elemento a un conjunto que ya lo tiene, asi que no
	 * cambia nada y devuelve OK. El usuario cree que creo la entidad, el diario
	 * no registra nada porque nada cambio —y la auditoria dice, con razon, que
	 * ahi no paso nada—, y los axiomas que le ponga despues caen sobre la
	 * entidad que ya estaba. El dano no se ve en ninguna operacion suelta.
	 *
	 * Se mira la firma entera y no solo las entidades del tipo que se esta
	 * creando: una IRI que ya es object property y ademas se declara clase es
	 * punning, que OWL 2 DL admite bajo restricciones y practicamente nunca es
	 * lo que alguien quiso hacer. Sin imports, que es la pregunta que importa
	 * aca: lo que se esta por escribir es esta ontologia.
	 */
	private String iriInUse(String entityIRI) {
		OWLEntity occupant = entityAt(IRI.create(entityIRI));
		if (occupant == null) {
			return null;
		}

		return "ERROR:Esa IRI ya esta en uso en esta ontologia por "
				+ entityKindName(occupant)
				+ ". Elegi otra IRI, o edita la entidad que ya existe.";
	}

	/**
	 * Como nombrar el tipo de una entidad dentro de un mensaje de error.
	 *
	 * Decir que tipo la ocupa y no solo que esta ocupada: cuando la colision es
	 * con otro tipo —una clase contra una object property— el nombre es lo unico
	 * que explica por que una IRI que el usuario no ve entre las clases igual
	 * esta tomada.
	 */
	private String entityKindName(OWLEntity entity) {
		if (entity.isOWLClass()) {
			return "una clase";
		}
		if (entity.isOWLNamedIndividual()) {
			return "un individuo";
		}
		if (entity.isOWLObjectProperty()) {
			return "una object property";
		}
		if (entity.isOWLDataProperty()) {
			return "una data property";
		}
		if (entity.isOWLAnnotationProperty()) {
			return "una annotation property";
		}
		if (entity.isOWLDatatype()) {
			return "un datatype";
		}
		return "otra entidad";
	}

	/** Agrega una nueva clase con la IRI dada. */
	public synchronized String addClass(String classIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			String inUse = iriInUse(classIRI);
			if (inUse != null) {
				return inUse;
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLClass newClass = factory.getOWLClass(IRI.create(classIRI));
			OWLAxiom axiom = factory.getOWLDeclarationAxiom(newClass);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega la relacion SubClass: subClassIRI rdfs:subClassOf superClassIRI. */
	public synchronized String addSubClassOf(String subClassIRI, String superClassIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLClass subClass = factory.getOWLClass(IRI.create(subClassIRI));
			OWLClass superClass = factory.getOWLClass(IRI.create(superClassIRI));
			OWLAxiom axiom = factory.getOWLSubClassOfAxiom(subClass, superClass);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega una nueva object property con la IRI dada. */
	public synchronized String addObjectProperty(String propertyIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			String inUse = iriInUse(propertyIRI);
			if (inUse != null) {
				return inUse;
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
			OWLAxiom axiom = factory.getOWLDeclarationAxiom(property);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega un individuo nombrado con la IRI dada. */
	public synchronized String addIndividual(String individualIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			String inUse = iriInUse(individualIRI);
			if (inUse != null) {
				return inUse;
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
			OWLAxiom axiom = factory.getOWLDeclarationAxiom(individual);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega una asercion de clase a un individuo. */
	public synchronized String addClassAssertion(String individualIRI, String classIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
			OWLClass owlClass = factory.getOWLClass(IRI.create(classIRI));
			OWLAxiom axiom = factory.getOWLClassAssertionAxiom(owlClass, individual);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega una asercion de object property entre dos individuos. */
	public synchronized String addObjectPropertyAssertion(String subjectIRI, String propertyIRI, String objectIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLNamedIndividual subject = factory.getOWLNamedIndividual(IRI.create(subjectIRI));
			OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
			OWLNamedIndividual object = factory.getOWLNamedIndividual(IRI.create(objectIRI));
            OWLAxiom axiom = factory.getOWLObjectPropertyAssertionAxiom(property, subject, object);
            manager.addAxiom(ontology, axiom);
            return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Agrega una anotacion de texto plano. */
	public synchronized String addAnnotationAssertion(String subjectIRI, String propertyIRI, String value) {
		return addAnnotationAssertion(subjectIRI, propertyIRI, value, "", "");
	}

	/**
	 * Agrega una anotacion conservando el idioma y el tipo del literal.
	 *
	 * Sin esto, editar una anotacion en portugues la dejaba en un xsd:string sin
	 * idioma: la traduccion se perdia por el solo hecho de corregirle una letra.
	 */
	public synchronized String addAnnotationAssertion(String subjectIRI, String propertyIRI,
			String value, String lang, String datatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLAnnotationProperty property =
					factory.getOWLAnnotationProperty(annotationPropertyIri(propertyIRI));
			OWLAnnotation annotation = factory.getOWLAnnotation(
					property, literalOf(factory, value, lang, datatype));
			OWLAxiom axiom = factory.getOWLAnnotationAssertionAxiom(IRI.create(subjectIRI), annotation);
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * La IRI de una propiedad de anotacion, aceptando el prefijo corto.
	 *
	 * `rdfs:label` a secas es, para la OWL API, una IRI absoluta con esquema
	 * `rdfs`: la anotacion queda colgando de una propiedad que no es
	 * rdfs:label, la entidad nunca consigue etiqueta y el archivo guarda una
	 * IRI que no apunta a nada. Comprobado con `getLabelsOf`, que devuelve
	 * vacio. Las pantallas mandan la IRI entera y no caen en eso; esto es para
	 * que el metodo no dependa de que todos sus clientes lo recuerden.
	 *
	 * Solo se expanden los vocabularios estandar. Un prefijo que no esta en la
	 * tabla se deja como vino: inventarle un espacio de nombres seria peor que
	 * el error que el usuario va a ver.
	 *
	 * @param text la propiedad, como IRI entera o como `prefijo:nombre`.
	 * @return la IRI con la que se escribe el axioma.
	 */
	private static IRI annotationPropertyIri(String text) {
		if (text == null || text.isBlank() || text.contains("://")) {
			return IRI.create(text);
		}

		int cut = text.indexOf(':');
		if (cut > 0) {
			String namespace = ANNOTATION_PREFIXES.get(text.substring(0, cut));
			if (namespace != null) {
				return IRI.create(namespace + text.substring(cut + 1));
			}
		}
		return IRI.create(text);
	}

	/** Los vocabularios de anotacion que se nombran por prefijo. */
	private static final Map<String, String> ANNOTATION_PREFIXES = Map.of(
			"rdfs", "http://www.w3.org/2000/01/rdf-schema#",
			"rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
			"owl", "http://www.w3.org/2002/07/owl#",
			"dc", "http://purl.org/dc/elements/1.1/",
			"dcterms", "http://purl.org/dc/terms/",
			"skos", "http://www.w3.org/2004/02/skos/core#");

	/**
	 * Las propiedades de anotacion que se pueden usar, en JSON.
	 *
	 * Son las que la ontologia ya trae mas las de los vocabularios estandar.
	 * El formulario ofrecia dos escritas a mano —etiqueta y comentario—, y con
	 * eso no se puede anotar de verdad: una definicion, un sinonimo, la
	 * procedencia o una nota de curacion no tienen donde ir. En OBO, la
	 * definicion es `IAO_0000115` y sin esto no habia forma de escribirla.
	 *
	 * Cada fila lleva la IRI y con que nombre mostrarla.
	 *
	 * @return el JSON con `properties`.
	 */
	public synchronized String getAnnotationPropertiesJson() {
		Map<String, String> found = new LinkedHashMap<>();

		// Primero las estandar, para que aparezcan aunque la ontologia no las
		// declare: son las que casi siempre se quieren. Se nombran con su
		// prefijo —`rdfs:label`, `skos:definition`— porque asi las nombra todo
		// el mundo, y porque solo por el final de la IRI `rdfs:label` y una
		// propiedad propia llamada `label` serian indistinguibles.
		for (String iri : STANDARD_ANNOTATION_PROPERTIES) {
			found.put(iri, prefixedName(iri));
		}

		if (ontology != null) {
			for (OWLAnnotationProperty property : ontology.getAnnotationPropertiesInSignature()) {
				String iri = property.getIRI().toString();
				// `putIfAbsent` y no `put`: una estandar conserva el nombre con
				// prefijo que se le puso arriba. Casi toda ontologia declara
				// `rdfs:label`, `rdfs:comment` y `owl:versionInfo` en su firma,
				// y al pisarlas quedaban como "label", "comment" y
				// "versionInfo". Ademas de perder de que vocabulario son, el
				// orden alfabetico las desparramaba por toda la lista y parecia
				// que faltaban.
				found.putIfAbsent(iri, displayName(property.getIRI()));
			}
		}

		List<Map<String, String>> rows = new ArrayList<>();
		for (Map.Entry<String, String> row : found.entrySet()) {
			rows.add(row("iri", row.getKey(), "label", row.getValue()));
		}
		rows.sort((a, b) -> a.get("label").compareToIgnoreCase(b.get("label")));

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("properties", rows);
		return OntologyJson.write(payload);
	}

	/** El nombre con prefijo de una IRI de vocabulario estandar. */
	private static String prefixedName(String iri) {
		for (Map.Entry<String, String> prefix : ANNOTATION_PREFIXES.entrySet()) {
			if (iri.startsWith(prefix.getValue())) {
				return prefix.getKey() + ":" + iri.substring(prefix.getValue().length());
			}
		}
		return localNameOf(iri);
	}

	/**
	 * Las propiedades de anotacion que se ofrecen siempre.
	 *
	 * Las nueve primeras son las que OWL 2 define como propias del lenguaje, y
	 * son exactamente las que Protege ofrece de fabrica. Las tres de version
	 * -`priorVersion`, `backwardCompatibleWith`, `incompatibleWith`- faltaban,
	 * y son justo las que describen la relacion de una ontologia con las suyas
	 * anteriores: lo que se quiere escribir al publicar una revision.
	 *
	 * El resto son vocabularios que no son de OWL pero que se usan en casi toda
	 * ontologia publicada: Dublin Core para la ficha del documento y SKOS para
	 * las etiquetas y definiciones.
	 */
	private static final List<String> STANDARD_ANNOTATION_PROPERTIES = List.of(
			"http://www.w3.org/2000/01/rdf-schema#label",
			"http://www.w3.org/2000/01/rdf-schema#comment",
			"http://www.w3.org/2000/01/rdf-schema#seeAlso",
			"http://www.w3.org/2000/01/rdf-schema#isDefinedBy",
			"http://www.w3.org/2002/07/owl#versionInfo",
			"http://www.w3.org/2002/07/owl#deprecated",
			"http://www.w3.org/2002/07/owl#priorVersion",
			"http://www.w3.org/2002/07/owl#backwardCompatibleWith",
			"http://www.w3.org/2002/07/owl#incompatibleWith",
			"http://purl.org/dc/terms/title",
			"http://purl.org/dc/terms/description",
			"http://purl.org/dc/terms/creator",
			"http://purl.org/dc/terms/license",
			"http://www.w3.org/2004/02/skos/core#definition",
			"http://www.w3.org/2004/02/skos/core#altLabel",
			"http://www.w3.org/2004/02/skos/core#prefLabel",
			"http://www.w3.org/2004/02/skos/core#scopeNote");

	// ------------------------------------------------------------------
	// Refactorizaciones de una clase
	// ------------------------------------------------------------------

	/**
	 * Arma una refactorizacion de una clase y, si se pide, la aplica.
	 *
	 * Son los atajos del menu de Protege que hoy se hacian a mano, axioma por
	 * axioma. Se arman siempre primero para mostrarlos: la pantalla ensenia
	 * que axiomas entran y cuales salen antes de confirmar, porque varias de
	 * estas operaciones cambian lo que la ontologia dice de toda una rama.
	 *
	 * Las acciones:
	 *
	 * - `disjoint_subclasses`: sus subclases directas pasan a ser disjuntas
	 *   entre si. En pizza, las coberturas de carne no pueden ser tambien de
	 *   pescado.
	 * - `covering`: la clase es la union de sus subclases —no hay otra clase
	 *   de cosa que sea de ella—.
	 * - `closure`: por cada propiedad con restricciones `some`, un `only` con
	 *   la union de sus rellenos. `hasTopping some Mozzarella` y `some Tomato`
	 *   dan `hasTopping only (Mozzarella or Tomato)`: sin eso, OWL no descarta
	 *   que tenga otras coberturas.
	 * - `to_defined`: las condiciones necesarias pasan a ser necesarias y
	 *   suficientes, en un `EquivalentTo` con su interseccion.
	 * - `to_primitive`: la inversa. Cada `EquivalentTo` pasa a ser condiciones
	 *   necesarias, una por miembro de la interseccion. Deja de clasificar
	 *   automaticamente a lo que cumpla la definicion.
	 *
	 * Solo se toca la ontologia activa: lo que afirma un import se lee para
	 * armar, pero no se quita.
	 *
	 * @param action cual.
	 * @param classIRI la clase.
	 * @param optionsJson para `closure`, `{"properties": [...]}` elige cuales
	 *     cerrar; sin eso, todas.
	 * @param apply si se aplica o solo se muestra.
	 * @return el JSON con `add` y `remove` —cada uno axiomas en Manchester con
	 *     las IRIs enteras— y, para `closure`, `candidates`; o `ERROR:`.
	 */
	public synchronized String refactorClassJson(String action, String classIRI, String optionsJson,
			boolean apply) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLClass owlClass = factory.getOWLClass(IRI.create(classIRI));
			if (importedEntityIris().contains(classIRI)) {
				return "ERROR:La clase viene de un import: se refactoriza en ese archivo";
			}

			List<OWLAxiom> toAdd = new ArrayList<>();
			List<OWLAxiom> toRemove = new ArrayList<>();
			Map<String, Object> payload = new LinkedHashMap<>();

			switch (action) {
				case "disjoint_subclasses":
				case "covering": {
					List<OWLClassExpression> children = new ArrayList<>(directSubclasses(owlClass));
					if (children.size() < 2) {
						return "ERROR:Hacen falta al menos dos subclases directas";
					}
					OWLAxiom proposed = "covering".equals(action)
							? factory.getOWLSubClassOfAxiom(owlClass, factory.getOWLObjectUnionOf(children))
							: factory.getOWLDisjointClassesAxiom(children);
					// Si ya esta —aplicado antes, o escrito a mano— no se vuelve a
					// ofrecer: agregarlo no cambia nada, y el dialogo invitaba a
					// aplicar algo sin efecto. Con otras subclases es otro axioma,
					// y ese si se ofrece.
					if (ontology.getAxiomsIgnoreAnnotations(proposed).isEmpty()) {
						toAdd.add(proposed);
					}
					break;
				}
				case "closure": {
					Map<OWLObjectProperty, List<OWLClassExpression>> fillers = existentialFillers(owlClass);
					if (fillers.isEmpty()) {
						return "ERROR:La clase no tiene restricciones some que cerrar";
					}
					Set<String> selected = null;
					Map<String, Object> options = optionsJson == null || optionsJson.isBlank()
							? Map.of()
							: new com.fasterxml.jackson.databind.ObjectMapper().readValue(optionsJson,
									new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() { });
					if (options.get("properties") instanceof List<?> list) {
						selected = new HashSet<>();
						for (Object iri : list) {
							selected.add(String.valueOf(iri));
						}
					}
					List<Map<String, Object>> candidates = new ArrayList<>();
					for (Map.Entry<OWLObjectProperty, List<OWLClassExpression>> pair : fillers.entrySet()) {
						String property = pair.getKey().getIRI().toString();
						List<String> texts = new ArrayList<>();
						for (OWLClassExpression filler : pair.getValue()) {
							texts.add(renderManchesterExpression(filler).replaceAll("\\s+", " ").trim());
						}
						Map<String, Object> candidate = new LinkedHashMap<>();
						candidate.put("property", property);
						candidate.put("fillers", texts);
						candidates.add(candidate);
						if (selected != null && !selected.contains(property)) {
							continue;
						}
						OWLClassExpression union = pair.getValue().size() == 1
								? pair.getValue().get(0)
								: factory.getOWLObjectUnionOf(pair.getValue());
						OWLAxiom closure = factory.getOWLSubClassOfAxiom(owlClass,
								factory.getOWLObjectAllValuesFrom(pair.getKey(), union));
						if (ontology.getAxiomsIgnoreAnnotations(closure).isEmpty()) {
							toAdd.add(closure);
						}
					}
					payload.put("candidates", candidates);
					break;
				}
				case "to_defined": {
					List<OWLClassExpression> conditions = new ArrayList<>();
					for (OWLSubClassOfAxiom axiom : ontology.getSubClassAxiomsForSubClass(owlClass)) {
						conditions.add(axiom.getSuperClass());
						toRemove.add(axiom);
					}
					if (conditions.isEmpty()) {
						return "ERROR:La clase no tiene condiciones necesarias que convertir";
					}
					OWLClassExpression definition = conditions.size() == 1
							? conditions.get(0)
							: factory.getOWLObjectIntersectionOf(conditions);
					toAdd.add(factory.getOWLEquivalentClassesAxiom(owlClass, definition));
					break;
				}
				case "to_primitive": {
					Set<OWLAxiom> conditions = new LinkedHashSet<>();
					for (OWLEquivalentClassesAxiom axiom : ontology.getEquivalentClassesAxioms(owlClass)) {
						toRemove.add(axiom);
						List<OWLClassExpression> others = new ArrayList<>();
						for (OWLClassExpression operand : axiom.getClassExpressions()) {
							if (!operand.equals(owlClass)) {
								others.add(operand);
							}
						}
						// Una interseccion se abre en una condicion por miembro, como
						// las escribiria alguien a mano: es lo que `to_defined` junta.
						for (OWLClassExpression other : others) {
							for (OWLClassExpression conjunct : other.asConjunctSet()) {
								if (!conjunct.isOWLThing()) {
									conditions.add(factory.getOWLSubClassOfAxiom(owlClass, conjunct));
								}
							}
						}
						// `EquivalentClasses(A, B, C)` dice tambien que B y C son la
						// misma clase, y eso no es de A: se conserva sin ella.
						if (others.size() >= 2) {
							conditions.add(factory.getOWLEquivalentClassesAxiom(others));
						}
					}
					if (toRemove.isEmpty()) {
						return "ERROR:La clase no tiene definicion que convertir";
					}
					for (OWLAxiom condition : conditions) {
						if (ontology.getAxiomsIgnoreAnnotations(condition).isEmpty()) {
							toAdd.add(condition);
						}
					}
					break;
				}
				default:
					return "ERROR:Refactorizacion desconocida: " + action;
			}

			payload.put("add", axiomTexts(toAdd));
			payload.put("remove", axiomTexts(toRemove));
			if (apply) {
				if (toAdd.isEmpty() && toRemove.isEmpty()) {
					return "ERROR:No hay nada que cambiar.";
				}
				List<OWLOntologyChange> changes = new ArrayList<>();
				for (OWLAxiom axiom : toRemove) {
					changes.add(new RemoveAxiom(ontology, axiom));
				}
				for (OWLAxiom axiom : toAdd) {
					changes.add(new AddAxiom(ontology, axiom));
				}
				manager.applyChanges(changes);
			}
			return OntologyJson.write(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Las subclases con nombre directas, del cierre y sin repetir. */
	private Set<OWLClass> directSubclasses(OWLClass owlClass) {
		Set<OWLClass> children = new java.util.TreeSet<>();
		for (OWLSubClassOfAxiom axiom
				: inClosure(ontology, current -> current.getSubClassAxiomsForSuperClass(owlClass))) {
			if (axiom.getSubClass().isOWLClass() && !axiom.getSubClass().isOWLNothing()) {
				children.add(axiom.getSubClass().asOWLClass());
			}
		}
		return children;
	}

	/**
	 * Por propiedad, los rellenos de las restricciones `some` que la clase tiene
	 * como condicion necesaria, en el orden en que aparecen.
	 */
	private Map<OWLObjectProperty, List<OWLClassExpression>> existentialFillers(OWLClass owlClass) {
		Map<OWLObjectProperty, List<OWLClassExpression>> fillers = new java.util.TreeMap<>();
		for (OWLSubClassOfAxiom axiom
				: inClosure(ontology, current -> current.getSubClassAxiomsForSubClass(owlClass))) {
			OWLClassExpression condition = axiom.getSuperClass();
			if (condition instanceof org.semanticweb.owlapi.model.OWLObjectSomeValuesFrom someRestriction
					&& !someRestriction.getProperty().isAnonymous()) {
				List<OWLClassExpression> list = fillers.computeIfAbsent(
						someRestriction.getProperty().asOWLObjectProperty(), p -> new ArrayList<>());
				if (!list.contains(someRestriction.getFiller())) {
					list.add(someRestriction.getFiller());
				}
			}
		}
		return fillers;
	}

	/** Los axiomas en Manchester con las IRIs enteras, en una linea cada uno. */
	private List<String> axiomTexts(List<OWLAxiom> axioms) {
		List<String> texts = new ArrayList<>();
		for (OWLAxiom axiom : axioms) {
			texts.add(renderManchesterAxiomCompact(axiom).replaceAll("\\s+", " ").trim());
		}
		return texts;
	}

	// ------------------------------------------------------------------
	// Espacios de nombres
	// ------------------------------------------------------------------

	/** El espacio de nombres de una IRI: hasta el ultimo `#` o `/`, incluido. */
	private static String namespaceOf(String iri) {
		int cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
		return cut < 0 ? "" : iri.substring(0, cut + 1);
	}

	/**
	 * Los espacios de nombres de las entidades propias, con cuantas tiene cada uno.
	 *
	 * Es lo que se muestra para elegir cual cambiar. Solo las propias: las de
	 * un import se renombran en su archivo.
	 *
	 * @return el JSON con `namespaces`, filas `namespace` y `count`, de mas a menos.
	 */
	public synchronized String getNamespacesJson() {
		Map<String, Integer> count = new HashMap<>();
		if (ontology != null) {
			Set<String> imported = importedEntityIris();
			for (OWLEntity entity : ontology.getSignature()) {
				String iri = entity.getIRI().toString();
				if (entity.isBuiltIn() || imported.contains(iri)) {
					continue;
				}
				String namespace = namespaceOf(iri);
				if (!namespace.isEmpty()) {
					count.merge(namespace, 1, Integer::sum);
				}
			}
		}
		List<Map<String, Object>> rows = new ArrayList<>();
		count.entrySet().stream()
				.sorted((a, b) -> b.getValue() - a.getValue() != 0
						? b.getValue() - a.getValue()
						: a.getKey().compareTo(b.getKey()))
				.forEach(pair -> {
					Map<String, Object> row = new LinkedHashMap<>();
					row.put("namespace", pair.getKey());
					row.put("count", pair.getValue());
					rows.add(row);
				});
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("namespaces", rows);
		return OntologyJson.write(payload);
	}

	/**
	 * Mueve todas las entidades de un espacio de nombres a otro.
	 *
	 * Es renombrar cada una, con el mismo camino que un renombre suelto: el
	 * diario anota cada renombre como tal y no como bajas y altas de cada
	 * axioma. Van todas en un solo lote, que recorre la ontologia una vez: de
	 * a una, cada renombre la recorria entera, y con decenas de miles de
	 * entidades eran horas con el proyecto tomado. Antes de tocar nada se
	 * comprueba que ninguna IRI destino este ocupada: a mitad de camino
	 * quedaria la mitad movida.
	 *
	 * Ningun destino puede ser origen de otro renombre del lote: los origenes
	 * tienen su nombre local justo despues de `old`, y un destino tiene el
	 * espacio `created`, que es otro.
	 *
	 * Los prefijos que apuntaban al viejo pasan al nuevo: si no, `pizza:` seguiria
	 * abreviando un espacio que quedo vacio.
	 *
	 * @param oldNamespace el espacio actual, terminado en `#` o `/`.
	 * @param newNamespace el nuevo, tambien.
	 * @return el JSON con `renamed`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String changeNamespace(String oldNamespace, String newNamespace) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			String old = oldNamespace == null ? "" : oldNamespace.trim();
			String created = newNamespace == null ? "" : newNamespace.trim();
			if (!isAbsoluteIri(created) || !(created.endsWith("#") || created.endsWith("/"))) {
				return "ERROR:El espacio nuevo tiene que ser una IRI absoluta terminada en # o /";
			}
			if (old.equals(created)) {
				return "ERROR:El espacio nuevo es el mismo que el actual";
			}

			Set<String> imported = importedEntityIris();
			// Un conjunto y no una lista: con punning la misma IRI aparece una
			// vez por tipo, y preguntar si ya estaba en una lista costaba
			// recorrerla en cada entidad.
			Set<String> toMove = new LinkedHashSet<>();
			for (OWLEntity entity : ontology.getSignature()) {
				String iri = entity.getIRI().toString();
				if (!entity.isBuiltIn() && !imported.contains(iri) && namespaceOf(iri).equals(old)) {
					toMove.add(iri);
				}
			}
			if (toMove.isEmpty()) {
				return "ERROR:Ninguna entidad propia esta en " + old;
			}
			Map<IRI, IRI> renames = new LinkedHashMap<>();
			for (String iri : toMove) {
				String target = created + iri.substring(old.length());
				if (entityAt(IRI.create(target)) != null) {
					return "ERROR:" + target + " ya existe: moverla fusionaria dos entidades."
							+ " No se cambio nada.";
				}
				renames.put(IRI.create(iri), IRI.create(target));
			}

			applyRenames(renames);

			OWLDocumentFormat format = manager.getOntologyFormat(ontology);
			if (format != null && format.isPrefixOWLDocumentFormat()) {
				org.semanticweb.owlapi.formats.PrefixDocumentFormat prefixes =
						format.asPrefixOWLDocumentFormat();
				for (Map.Entry<String, String> prefix
						: new LinkedHashMap<>(prefixes.getPrefixName2PrefixMap()).entrySet()) {
					if (prefix.getValue().equals(old)) {
						prefixes.setPrefix(prefix.getKey(), created);
					}
				}
			}

			recordNamespaceChange(old, created);

			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("renamed", toMove.size());
			return OntologyJson.write(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Anota un cambio de espacio de nombres, componiendolo con los que ya habia.
	 *
	 * Mismo criterio que `recordRename`: `a -> b` seguido de `b -> c` es
	 * `a -> c`, y volver al original borra la entrada.
	 */
	private void recordNamespaceChange(String oldNamespace, String newNamespace) {
		String source = oldNamespace;
		for (Map.Entry<String, String> recorded : journalNamespaces.entrySet()) {
			if (recorded.getValue().equals(oldNamespace)) {
				source = recorded.getKey();
				break;
			}
		}
		journalNamespaces.remove(source);
		if (!source.equals(newNamespace)) {
			journalNamespaces.put(source, newNamespace);
		}
	}

	/**
	 * Las operaciones que agrupan varios cambios pendientes, para la auditoria.
	 *
	 * Los cambios en si siguen viajando sueltos —los renombres en `renames`, los
	 * axiomas de una fusion en `added` y `removed`—, porque de ellos depende
	 * poder reconstruir un estado. Esto solo dice cuales van juntos, y bajo que
	 * operacion:
	 *
	 * - `namespace`: los renombres que solo cambiaron de espacio, y los prefijos
	 *   que lo siguieron.
	 * - `merge`: los axiomas que movio una fusion y que siguen pendientes. Si una
	 *   edicion posterior deshizo alguno, ese ya no esta en el diario y no va.
	 *
	 * @param renames los renombres pendientes, como salen en el diff.
	 * @param header los cambios de cabecera pendientes.
	 * @return una fila por operacion; vacia si no hubo ninguna.
	 */
	List<Map<String, Object>> pendingGroups(Map<String, String> renames,
			List<Map<String, String>> header) {
		List<Map<String, Object>> groups = new ArrayList<>();

		for (Map.Entry<String, String> change : journalNamespaces.entrySet()) {
			String old = change.getKey();
			String created = change.getValue();
			List<String> moved = new ArrayList<>();
			for (Map.Entry<String, String> rename : renames.entrySet()) {
				String from = rename.getKey();
				String to = rename.getValue();
				// Solo lo que cambio de espacio y nada mas: si despues se le
				// cambio tambien el nombre, es otro renombre y va suelto.
				if (from.startsWith(old) && to.startsWith(created)
						&& namespaceOf(from).equals(old) && namespaceOf(to).equals(created)
						&& from.substring(old.length()).equals(to.substring(created.length()))) {
					moved.add(from);
				}
			}
			List<Map<String, String>> prefixes = new ArrayList<>();
			for (Map<String, String> row : header) {
				if ("prefix".equals(row.get("kind"))
						&& row.getOrDefault("before", "").endsWith(" " + old)
						&& row.getOrDefault("after", "").endsWith(" " + created)) {
					prefixes.add(Rows.row("before", row.get("before"), "after", row.get("after")));
				}
			}
			if (moved.isEmpty() && prefixes.isEmpty()) {
				continue;
			}
			Map<String, Object> group = new LinkedHashMap<>();
			group.put("kind", "namespace");
			group.put("old_namespace", old);
			group.put("new_namespace", created);
			group.put("renames", moved);
			group.put("prefixes", prefixes);
			groups.add(group);
		}

		for (MergeRecord merge : journalMerges) {
			List<String> added = new ArrayList<>();
			for (OWLAxiom axiom : merge.added) {
				if (journalAdded.contains(axiom)) {
					added.add(canonicalAxiom(axiom));
				}
			}
			List<String> removed = new ArrayList<>();
			for (OWLAxiom axiom : merge.removed) {
				if (journalRemoved.contains(axiom)) {
					removed.add(canonicalAxiom(axiom));
				}
			}
			if (added.isEmpty() && removed.isEmpty()) {
				continue;
			}
			Map<String, Object> group = new LinkedHashMap<>();
			group.put("kind", "merge");
			group.put("old_iri", merge.oldIri);
			group.put("new_iri", merge.newIri);
			group.put("entity_kind", entityTypeAt(merge.newIri));
			group.put("added", added);
			group.put("removed", removed);
			groups.add(group);
		}

		return groups;
	}

	// ------------------------------------------------------------------
	// Tipos de datos
	// ------------------------------------------------------------------

	/**
	 * Los tipos de datos disponibles: los de OWL 2 y los que la ontologia
	 * declara o usa, del cierre.
	 *
	 * Los de OWL 2 van siempre, como en Protege: son los que cualquier
	 * ontologia puede usar sin declararlos —`xsd:nonNegativeInteger`,
	 * `owl:real`, `rdf:langString`…—, y mostrar solo los usados escondia
	 * justamente los que se quieren elegir. Se ven, pero no se editan: los
	 * define el estandar.
	 *
	 * @return las IRIs, ordenadas y sin repetir.
	 */
	public synchronized List<String> getDatatypes() {
		Set<String> result = new java.util.TreeSet<>();
		for (org.semanticweb.owlapi.vocab.OWL2Datatype standard
				: org.semanticweb.owlapi.vocab.OWL2Datatype.values()) {
			result.add(standard.getIRI().toString());
		}
		if (ontology != null) {
			for (OWLDatatype type : ontology.getDatatypesInSignature(Imports.INCLUDED)) {
				result.add(type.getIRI().toString());
			}
		}
		return new ArrayList<>(result);
	}

	/**
	 * Las definiciones de un tipo de dato, para su panel.
	 *
	 * `edadAdulta EquivalentTo xsd:integer[>= 18]`: un tipo propio se define
	 * como un rango de datos —un tipo con facetas, una enumeracion, una
	 * combinacion—.
	 *
	 * @param datatypeIRI el tipo.
	 * @return una fila por definicion, con `expression` en Manchester con las
	 *     IRIs enteras, y si es importada y se puede quitar.
	 */
	public synchronized List<Map<String, Object>> getDatatypeDefinitions(String datatypeIRI) {
		List<Map<String, Object>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}
		OWLDatatype type = manager.getOWLDataFactory().getOWLDatatype(IRI.create(datatypeIRI));
		for (org.semanticweb.owlapi.model.OWLDatatypeDefinitionAxiom axiom
				: inClosure(ontology, current -> current.getDatatypeDefinitions(type))) {
			boolean imported = !ontology.containsAxiom(axiom);
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("expression",
					renderManchesterExpression(axiom.getDataRange()).replaceAll("\\s+", " ").trim());
			row.put("imported", imported);
			row.put("removable", !imported);
			row.put("axiomKey", axiomKey(ontology, axiom));
			row.put("annotationCount", axiom.getAnnotations().size());
			rows.add(row);
		}
		rows.sort((a, b) -> String.valueOf(a.get("expression")).compareTo(String.valueOf(b.get("expression"))));
		return rows;
	}

	/** Lee un rango de datos escrito en Manchester: `xsd:integer[>= 18]`. */
	private org.semanticweb.owlapi.model.OWLDataRange readDataRange(String text) {
		ManchesterOWLSyntaxParser parser = OWLManager.createManchesterParser();
		parser.setDefaultOntology(ontology);
		parser.setStringToParse(text.trim());
		return parser.parseDataRange();
	}

	/**
	 * Por que no se pudo leer un rango de datos, dicho para quien lo escribio.
	 *
	 * El mensaje del parser nombra la IRI entera y enumera todo lo que
	 * esperaba: en pantalla confunde mas de lo que ayuda. Lo que suele pasar
	 * es que se nombro una clase o un individuo donde va un tipo de dato, y
	 * eso se puede decir con el nombre que la persona escribio.
	 *
	 * @param exception el error del parser.
	 * @return el mensaje, sin el prefijo `ERROR:`.
	 */
	private String dataRangeProblem(
			org.semanticweb.owlapi.manchestersyntax.renderer.ParserException exception) {
		String token = exception.getCurrentToken() == null ? "" : exception.getCurrentToken().trim();
		if (token.isEmpty()
				|| org.semanticweb.owlapi.manchestersyntax.parser.ManchesterOWLSyntaxTokenizer.eof(token)) {
			return "La definicion esta incompleta.";
		}
		String written = token.startsWith("<") && token.endsWith(">")
				? token.substring(1, token.length() - 1)
				: token;
		String name = token.startsWith("<") ? localNameOf(written) : written;
		String kind = entityKindWord(written);
		if (kind != null) {
			return "\"" + name + "\" es " + kind
					+ ": una definicion solo puede usar tipos de datos y valores.";
		}
		return "No se entiende \"" + name + "\". Una definicion usa un tipo de dato (xsd:integer),"
				+ " una restriccion (xsd:integer[>= 18]) o una lista de valores ({\"a\", \"b\"}).";
	}

	/**
	 * Que es lo que nombra un texto, si no es un tipo de dato.
	 *
	 * Acepta la IRI entera o el nombre como se ve en pantalla: el final de la
	 * IRI o una etiqueta.
	 *
	 * @param written la IRI o el nombre.
	 * @return "una clase", "un individuo", etc., o null si no nombra nada de eso.
	 */
	private String entityKindWord(String written) {
		for (OWLEntity entity : ontology.getSignature(Imports.INCLUDED)) {
			if (entity.isOWLDatatype() || entity.isBuiltIn()) {
				continue;
			}
			String iri = entity.getIRI().toString();
			// Sin distinguir mayusculas: "cajun" no resuelve, pero quien lo
			// escribio queria decir Cajun, y eso es lo que hay que contarle.
			boolean matches = iri.equals(written) || localNameOf(iri).equalsIgnoreCase(written);
			if (!matches) {
				for (OWLAnnotationAssertionAxiom label : annotationsInClosure(ontology, entity.getIRI())) {
					if (label.getProperty().isLabel() && label.getValue().asLiteral()
							.map(literal -> literal.getLiteral().equalsIgnoreCase(written)).orElse(false)) {
						matches = true;
						break;
					}
				}
			}
			if (!matches) {
				continue;
			}
			if (entity.isOWLClass()) return "una clase";
			if (entity.isOWLObjectProperty()) return "una propiedad de objeto";
			if (entity.isOWLDataProperty()) return "una propiedad de datos";
			if (entity.isOWLNamedIndividual()) return "un individuo";
			if (entity.isOWLAnnotationProperty()) return "una propiedad de anotacion";
		}
		return null;
	}

	/** El axioma de definicion que armaria ese texto. */
	private OWLAxiom datatypeDefinition(String datatypeIRI, String expression) {
		OWLDataFactory factory = manager.getOWLDataFactory();
		return factory.getOWLDatatypeDefinitionAxiom(
				factory.getOWLDatatype(IRI.create(datatypeIRI)), readDataRange(expression));
	}

	/**
	 * Define un tipo de dato como un rango de datos.
	 *
	 * @param expression el rango en Manchester, como `xsd:integer[>= 18]` o
	 *     `{"rojo", "verde"}`.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String addDatatypeDefinition(String datatypeIRI, String expression) {
		try {
			if (ontology == null) return "ERROR:No hay ontologia cargada";
			OWLDatatype type = manager.getOWLDataFactory().getOWLDatatype(IRI.create(datatypeIRI));
			if (type.isBuiltIn()) {
				return "ERROR:Los tipos de XSD y de OWL ya estan definidos por el estandar";
			}
			if (expression == null || expression.isBlank()) {
				return "ERROR:Falta la definicion";
			}
			OWLAxiom axiom = datatypeDefinition(datatypeIRI, expression);
			if (!ontology.getAxiomsIgnoreAnnotations(axiom).isEmpty()) {
				return "ERROR:El tipo ya tiene esa definicion";
			}
			manager.addAxiom(ontology, axiom);
			return "OK";
		} catch (org.semanticweb.owlapi.manchestersyntax.renderer.ParserException exception) {
			return "ERROR:" + dataRangeProblem(exception);
		} catch (Exception exception) {
			return "ERROR:No se entiende la definicion: " + firstLine(exception.getMessage());
		}
	}

	/** Quita una definicion de un tipo de dato, dada como la muestra el panel. */
	public synchronized String removeDatatypeDefinition(String datatypeIRI, String expression) {
		try {
			if (ontology == null) return "ERROR:No hay ontologia cargada";
			Set<OWLAxiom> variants = ontology.getAxiomsIgnoreAnnotations(datatypeDefinition(datatypeIRI, expression));
			if (variants.isEmpty()) {
				return "ERROR:La definicion ya no esta en la ontologia";
			}
			manager.removeAxioms(ontology, variants);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Detalle de un tipo de dato, en JSON: ver `OntologyJson.datatypeDetails`. */
	public synchronized String getDatatypeDetailsJson(String datatypeIRI) {
		return OntologyJson.datatypeDetails(this, datatypeIRI);
	}

	/** Declara un tipo de dato propio. */
	public synchronized String addDatatype(String datatypeIRI) {
		try {
			if (ontology == null) return "ERROR:No hay ontologia cargada";
			String inUse = iriInUse(datatypeIRI);
			if (inUse != null) {
				return inUse;
			}
			OWLDataFactory factory = manager.getOWLDataFactory();
			manager.addAxiom(ontology, factory.getOWLDeclarationAxiom(
					factory.getOWLDatatype(IRI.create(datatypeIRI))));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Elimina un tipo de dato propio con todo lo que lo usa.
	 *
	 * Se van su definicion, los rangos que lo nombran y las restricciones que
	 * lo usan, y lo que se dice de el. Los valores que ya tienen ese tipo
	 * tambien: un literal de un tipo que no existe no se puede leer.
	 */
	public synchronized String removeDatatype(String datatypeIRI) {
		try {
			if (ontology == null) return "ERROR:No hay ontologia cargada";
			OWLDatatype type = manager.getOWLDataFactory().getOWLDatatype(IRI.create(datatypeIRI));
			if (type.isBuiltIn()) {
				return "ERROR:Los tipos de XSD y de OWL no se pueden eliminar";
			}
			List<OWLAxiom> toRemove = new ArrayList<>();
			for (OWLAxiom axiom : ontology.getAxioms()) {
				if (axiom.getDatatypesInSignature().contains(type)) {
					toRemove.add(axiom);
				}
			}
			toRemove.addAll(ontology.getAnnotationAssertionAxioms(type.getIRI()));
			manager.removeAxioms(ontology, toRemove);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** La primera linea de un mensaje: los del parser traen la lista entera de lo esperado. */
	private static String firstLine(String message) {
		if (message == null) {
			return "";
		}
		int cut = message.indexOf('\n');
		return cut < 0 ? message : message.substring(0, cut);
	}

	/** Las nueve propiedades de anotacion que define OWL 2. */
	private static final List<org.semanticweb.owlapi.vocab.OWLRDFVocabulary> OWL2_ANNOTATION_PROPERTIES =
			List.of(
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.RDFS_LABEL,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.RDFS_COMMENT,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.RDFS_SEE_ALSO,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.RDFS_IS_DEFINED_BY,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.OWL_VERSION_INFO,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.OWL_DEPRECATED,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.OWL_PRIOR_VERSION,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.OWL_BACKWARD_COMPATIBLE_WITH,
					org.semanticweb.owlapi.vocab.OWLRDFVocabulary.OWL_INCOMPATIBLE_WITH);

	/**
	 * Las propiedades de anotacion, para el explorador.
	 *
	 * Las nueve que define OWL 2 —`rdfs:label`, `rdfs:comment`,
	 * `owl:versionInfo`…— van siempre, como en Protege: cualquier ontologia
	 * puede usarlas sin declararlas, y mostrar solo las usadas escondia
	 * justamente las que uno quiere mirar. Despues, las que la ontologia
	 * declara o usa, del cierre de imports.
	 *
	 * @return las IRIs, ordenadas y sin repetir.
	 */
	public synchronized List<String> getAnnotationProperties() {
		Set<String> result = new java.util.TreeSet<>();
		for (org.semanticweb.owlapi.vocab.OWLRDFVocabulary standard : OWL2_ANNOTATION_PROPERTIES) {
			result.add(standard.getIRI().toString());
		}
		if (ontology != null) {
			for (OWLAnnotationProperty property
					: ontology.getAnnotationPropertiesInSignature(Imports.INCLUDED)) {
				result.add(property.getIRI().toString());
			}
		}
		return new ArrayList<>(result);
	}

	/**
	 * Que propiedad de anotacion es subpropiedad de cual, del cierre.
	 *
	 * En OBO es lo que ordena las suyas: `hasExactSynonym` cuelga de
	 * `hasSynonym`, por ejemplo.
	 *
	 * @return una fila `sub||super` por axioma.
	 */
	public synchronized List<String> getSubAnnotationPropertyRelations() {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}
		for (OWLSubAnnotationPropertyOfAxiom axiom
				: ontology.getAxioms(AxiomType.SUB_ANNOTATION_PROPERTY_OF, Imports.INCLUDED)) {
			result.add(axiom.getSubProperty().getIRI() + "||" + axiom.getSuperProperty().getIRI());
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Aplica un axioma sobre propiedades de anotacion, o lo quita.
	 *
	 * Quitar busca ignorando las anotaciones del axioma: uno anotado no es
	 * igual al mismo sin anotar, y sin esto no se encontraba.
	 */
	private String applyAnnotationPropertyAxiom(OWLAxiom axiom, boolean toRemove) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			if (!toRemove) {
				manager.addAxiom(ontology, axiom);
				return "OK";
			}
			Set<OWLAxiom> variants = ontology.getAxiomsIgnoreAnnotations(axiom);
			if (variants.isEmpty()) {
				return "ERROR:El axioma ya no esta en la ontologia";
			}
			manager.removeAxioms(ontology, variants);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Una propiedad de anotacion por su IRI. */
	private OWLAnnotationProperty annotationPropertyFor(String iri) {
		return manager.getOWLDataFactory().getOWLAnnotationProperty(IRI.create(iri.trim()));
	}

	/** Declara que una propiedad de anotacion es subpropiedad de otra. */
	public synchronized String addSubAnnotationPropertyOf(String childIRI, String parentIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		if (childIRI.trim().equals(parentIRI.trim())) {
			return "ERROR:Una propiedad no puede ser subpropiedad de si misma";
		}
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLSubAnnotationPropertyOfAxiom(
				annotationPropertyFor(childIRI), annotationPropertyFor(parentIRI)), false);
	}

	/** Quita que una propiedad de anotacion sea subpropiedad de otra. */
	public synchronized String removeSubAnnotationPropertyOf(String childIRI, String parentIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLSubAnnotationPropertyOfAxiom(
				annotationPropertyFor(childIRI), annotationPropertyFor(parentIRI)), true);
	}

	/**
	 * Declara de que tipo de cosa se anota con esta propiedad.
	 *
	 * @param domainIRI una IRI cualquiera, casi siempre una clase.
	 */
	public synchronized String addAnnotationPropertyDomain(String propertyIRI, String domainIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		if (!isAbsoluteIri(domainIRI.trim())) return "ERROR:El dominio tiene que ser una IRI absoluta";
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLAnnotationPropertyDomainAxiom(
				annotationPropertyFor(propertyIRI), IRI.create(domainIRI.trim())), false);
	}

	/** Quita un dominio de una propiedad de anotacion. */
	public synchronized String removeAnnotationPropertyDomain(String propertyIRI, String domainIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLAnnotationPropertyDomainAxiom(
				annotationPropertyFor(propertyIRI), IRI.create(domainIRI.trim())), true);
	}

	/**
	 * Declara que valores lleva esta propiedad.
	 *
	 * @param rangeIRI una IRI cualquiera: un tipo de dato como `xsd:string`, o
	 *     una clase si los valores son entidades.
	 */
	public synchronized String addAnnotationPropertyRange(String propertyIRI, String rangeIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		if (!isAbsoluteIri(rangeIRI.trim())) return "ERROR:El rango tiene que ser una IRI absoluta";
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLAnnotationPropertyRangeAxiom(
				annotationPropertyFor(propertyIRI), IRI.create(rangeIRI.trim())), false);
	}

	/** Quita un rango de una propiedad de anotacion. */
	public synchronized String removeAnnotationPropertyRange(String propertyIRI, String rangeIRI) {
		if (ontology == null) return "ERROR:No hay ontologia cargada";
		return applyAnnotationPropertyAxiom(manager.getOWLDataFactory().getOWLAnnotationPropertyRangeAxiom(
				annotationPropertyFor(propertyIRI), IRI.create(rangeIRI.trim())), true);
	}

	/**
	 * Elimina una propiedad de anotacion, con todo lo que la usa.
	 *
	 * Se van los axiomas que la nombran —cada anotacion hecha con ella, su
	 * jerarquia, su dominio y su rango— y tambien las anotaciones sobre ella
	 * misma: su etiqueta tiene a la propiedad como sujeto, que es una IRI y no
	 * figura en la firma del axioma.
	 *
	 * @param propertyIRI la propiedad.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String removeAnnotationProperty(String propertyIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			OWLAnnotationProperty property = annotationPropertyFor(propertyIRI);
			if (property.isBuiltIn()) {
				return "ERROR:Las propiedades de OWL y RDFS no se pueden eliminar";
			}
			List<OWLAxiom> toRemove = new ArrayList<>();
			for (OWLAxiom axiom : ontology.getAxioms()) {
				if (axiom.getSignature().contains(property)
						|| axiom.getAnnotationPropertiesInSignature().contains(property)) {
					toRemove.add(axiom);
				}
			}
			toRemove.addAll(ontology.getAnnotationAssertionAxioms(property.getIRI()));
			manager.removeAxioms(ontology, toRemove);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Crea una propiedad de anotacion propia.
	 *
	 * Hace falta para los vocabularios que no estan en la lista estandar: una
	 * ontologia OBO anota la definicion con `IAO_0000115`, y un proyecto puede
	 * querer las suyas.
	 *
	 * @param propertyIRI la IRI de la propiedad nueva.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String addAnnotationProperty(String propertyIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			String inUse = iriInUse(propertyIRI);
			if (inUse != null) {
				return inUse;
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			manager.addAxiom(ontology, factory.getOWLDeclarationAxiom(
					factory.getOWLAnnotationProperty(IRI.create(propertyIRI))));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * El axioma de anotacion que coincide con esos campos, o null.
	 *
	 * Se busca entre los del sujeto en vez de armar uno y preguntar si esta.
	 * En la OWL API un axioma **con** anotaciones propias no es igual al mismo
	 * sin ellas, y una anotacion anotada es lo normal en OBO: la definicion de
	 * un termino de GO lleva sus `hasDbXref`. Armandolo a mano, `containsAxiom`
	 * devolvia false y quitar o editar esa definicion respondia que no existia.
	 *
	 * @return el axioma tal como esta en la ontologia, con sus anotaciones.
	 */
	private OWLAnnotationAssertionAxiom findAnnotationAssertion(String subjectIRI,
			String propertyIRI, String value, String lang, String datatype) {
		OWLDataFactory factory = manager.getOWLDataFactory();
		IRI property = annotationPropertyIri(propertyIRI);
		OWLLiteral literal = literalOf(factory, value, lang, datatype);

		for (OWLAnnotationAssertionAxiom axiom
				: ontology.getAnnotationAssertionAxioms(IRI.create(subjectIRI))) {
			if (axiom.getProperty().getIRI().equals(property)
					&& axiom.getValue().equals(literal)) {
				return axiom;
			}
		}
		return null;
	}

	/**
	 * Cambia una anotacion por otra, conservando lo que cuelga de ella.
	 *
	 * No hay forma de editar un axioma: se quita y se pone otro. Hacerlo en dos
	 * llamadas desde la pantalla perdia las anotaciones **del axioma** —los
	 * `hasDbXref` de una definicion de GO—, porque la que se agregaba se armaba
	 * de cero. Aca se leen del axioma viejo y se le pasan al nuevo.
	 *
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String editAnnotationAssertion(String subjectIRI,
			String oldProperty, String oldValue, String oldLang, String oldDatatype,
			String newProperty, String newValue, String newLang, String newDatatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLAnnotationAssertionAxiom previous =
					findAnnotationAssertion(subjectIRI, oldProperty, oldValue, oldLang, oldDatatype);
			if (previous == null) {
				return "ERROR:La anotacion no existe tal como se la describio";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLAnnotationAssertionAxiom created = factory.getOWLAnnotationAssertionAxiom(
					factory.getOWLAnnotationProperty(annotationPropertyIri(newProperty)),
					previous.getSubject(),
					literalOf(factory, newValue, newLang, newDatatype),
					previous.getAnnotations());

			ontology.removeAxiom(previous);
			manager.addAxiom(ontology, created);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * La ficha de la ontologia abierta: que es y de que tamano.
	 *
	 * Cuenta sobre las firmas y los axiomas, que es barato, y no reusa
	 * `getQualityBaseMetrics`, que recorre cada clase leyendo sus etiquetas,
	 * dominios y rangos. Esto abre con la pantalla; aquello se pide cuando
	 * alguien quiere medir la calidad. Lo unico que mira clase por clase es si
	 * es obsoleta, con el indice de anotaciones por IRI, como el arbol.
	 *
	 * @return el JSON con la IRI, la version, los imports y los conteos.
	 */
	public synchronized String getOntologyOverviewJson() {
		Map<String, Object> payload = new LinkedHashMap<>();

		if (ontology == null) {
			payload.put("has_ontology", false);
			return OntologyJson.write(payload);
		}

		payload.put("has_ontology", true);
		payload.put("iri", getOntologyIRI());
		payload.put("version_iri",
				ontology.getOntologyID().getVersionIRI().map(IRI::toString).orElse(""));

		payload.put("imports", importsWithSource());

		payload.put("prefixes", prefixMap());

		// Las firmas y los conteos por tipo de axioma salen de los indices que
		// la OWL API ya mantiene.
		//
		// Lo propio y no el cierre: la ficha dice que tiene este documento,
		// igual que los conteos de axiomas de abajo. Y del estandar no se cuenta
		// nada como propio: `xsd:integer` o `rdfs:label` no son de esta ontologia
		// aunque la ontologia los use.
		//
		// Las pestanias del editor listan mas: lo importado, y en propiedades de
		// anotacion y tipos de datos, lo del estandar. Eso va aparte, en
		// `entity_extras`, para que al lado de cada numero se pueda decir por que
		// la lista tiene otra cantidad. Antes la ficha decia "5 tipos de datos"
		// y la pestania "ninguno propio": los cinco eran de XSD y RDF.
		Map<String, Object> entities = new LinkedHashMap<>();
		Map<String, Map<String, Integer>> extras = new LinkedHashMap<>();
		countEntities(entities, extras, "classes",
				ontology.getClassesInSignature(), ontology.getClassesInSignature(Imports.INCLUDED),
				OWLEntity::isBuiltIn);
		countEntities(entities, extras, "object_properties",
				ontology.getObjectPropertiesInSignature(),
				ontology.getObjectPropertiesInSignature(Imports.INCLUDED),
				OWLEntity::isBuiltIn);
		countEntities(entities, extras, "data_properties",
				ontology.getDataPropertiesInSignature(),
				ontology.getDataPropertiesInSignature(Imports.INCLUDED),
				OWLEntity::isBuiltIn);
		countEntities(entities, extras, "annotation_properties",
				ontology.getAnnotationPropertiesInSignature(),
				ontology.getAnnotationPropertiesInSignature(Imports.INCLUDED),
				ProjectOntology::isStandardEntity);
		countEntities(entities, extras, "individuals",
				ontology.getIndividualsInSignature(), ontology.getIndividualsInSignature(Imports.INCLUDED),
				OWLEntity::isBuiltIn);
		countEntities(entities, extras, "datatypes",
				ontology.getDatatypesInSignature(), ontology.getDatatypesInSignature(Imports.INCLUDED),
				ProjectOntology::isStandardEntity);
		// Lo del estandar que la lista muestra, se use o no: las nueve de OWL 2
		// entre las de anotacion, y todos los tipos de OWL 2.
		addExtra(extras, "annotation_properties", "standard", countStandard(getAnnotationProperties()));
		addExtra(extras, "datatypes", "standard", countStandard(getDatatypes()));
		// Las obsoletas, que el arbol deja afuera (ver `OntologyJson.core`).
		addExtra(extras, "classes", "deprecated", countDeprecatedClasses());
		payload.put("entity_counts", entities);
		payload.put("entity_extras", extras);

		Map<String, Object> axioms = new LinkedHashMap<>();
		axioms.put("axioms", ontology.getAxiomCount());
		axioms.put("logical_axioms", ontology.getLogicalAxiomCount());
		axioms.put("declarations", ontology.getAxiomCount(AxiomType.DECLARATION));
		axioms.put("subclass_of", ontology.getAxiomCount(AxiomType.SUBCLASS_OF));
		axioms.put("equivalent_classes", ontology.getAxiomCount(AxiomType.EQUIVALENT_CLASSES));
		axioms.put("disjoint_classes", ontology.getAxiomCount(AxiomType.DISJOINT_CLASSES));
		axioms.put("class_assertions", ontology.getAxiomCount(AxiomType.CLASS_ASSERTION));
		axioms.put("property_assertions",
				ontology.getAxiomCount(AxiomType.OBJECT_PROPERTY_ASSERTION)
						+ ontology.getAxiomCount(AxiomType.DATA_PROPERTY_ASSERTION));
		axioms.put("annotation_assertions", ontology.getAxiomCount(AxiomType.ANNOTATION_ASSERTION));
		// Los axiomas que no hablan de una clase con nombre: `A and B SubClassOf C`.
		// Protege los cuenta aparte porque no cuelgan de ninguna entidad y son
		// los que no aparecen en ningun panel del arbol.
		axioms.put("general_class_axioms", ontology.getGeneralClassAxioms().size());
		payload.put("axiom_counts", axioms);

		// Uno por tipo de axioma, con el nombre de la OWL API: son las
		// metricas de la ontologia de Protege. La pantalla los agrupa por lo
		// que describen —clases, propiedades, individuos, anotaciones—.
		Map<String, Integer> byType = new LinkedHashMap<>();
		for (AxiomType<?> type : AxiomType.AXIOM_TYPES) {
			byType.put(axiomTypeName(type), ontology.getAxiomCount(type));
		}
		payload.put("axioms_by_type", byType);

		return OntologyJson.write(payload);
	}

	/** Los espacios de nombres del vocabulario estandar: XSD, RDF, RDFS y OWL. */
	private static final List<String> STANDARD_NAMESPACES = List.of(
			"http://www.w3.org/2001/XMLSchema#",
			"http://www.w3.org/1999/02/22-rdf-syntax-ns#",
			"http://www.w3.org/2000/01/rdf-schema#",
			"http://www.w3.org/2002/07/owl#");

	/**
	 * Si una IRI es del vocabulario estandar.
	 *
	 * Es el mismo criterio con que la pantalla separa los tipos de datos "del
	 * estandar" de los de la ontologia (`isStandardIri` en el editor).
	 *
	 * @param iri la IRI.
	 * @return true si es de XSD, RDF, RDFS u OWL.
	 */
	static boolean isStandardVocabulary(String iri) {
		for (String namespace : STANDARD_NAMESPACES) {
			if (iri.startsWith(namespace)) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Si una entidad la define el estandar y no la ontologia.
	 *
	 * @param entity la entidad.
	 * @return true si es predefinida de OWL o del vocabulario estandar.
	 */
	static boolean isStandardEntity(OWLEntity entity) {
		return entity.isBuiltIn() || isStandardVocabulary(entity.getIRI().toString());
	}

	/**
	 * Cuenta un tipo de entidad para la ficha: las propias, y aparte las que
	 * suma el cierre de imports.
	 *
	 * @param entities donde va la cuenta de las propias.
	 * @param extras donde va, si hay, la de las importadas.
	 * @param key el tipo de entidad, como lo nombra la pantalla.
	 * @param own la firma del documento.
	 * @param closure la firma del cierre de imports.
	 * @param notOwn las que no se cuentan como de la ontologia.
	 */
	private static void countEntities(Map<String, Object> entities,
			Map<String, Map<String, Integer>> extras, String key,
			Set<? extends OWLEntity> own, Set<? extends OWLEntity> closure,
			java.util.function.Predicate<OWLEntity> notOwn) {
		entities.put(key, (int) own.stream().filter(entity -> !notOwn.test(entity)).count());
		addExtra(extras, key, "imported", (int) closure.stream()
				.filter(entity -> !own.contains(entity) && !notOwn.test(entity))
				.count());
	}

	/** Anota un dato aparte de un tipo de entidad, si no es cero. */
	private static void addExtra(Map<String, Map<String, Integer>> extras, String key,
			String kind, int count) {
		if (count > 0) {
			extras.computeIfAbsent(key, ignored -> new LinkedHashMap<>()).put(kind, count);
		}
	}

	/** Cuantas de esas IRIs son del vocabulario estandar. */
	private static int countStandard(List<String> iris) {
		return (int) iris.stream().filter(ProjectOntology::isStandardVocabulary).count();
	}

	/**
	 * Cuantas clases deja afuera el arbol por obsoletas.
	 *
	 * Es la misma cuenta que hace `OntologyJson.core` al armarlo: sobre las
	 * mismas clases y con las anotaciones del cierre.
	 *
	 * @return la cantidad.
	 */
	private int countDeprecatedClasses() {
		int count = 0;
		for (String iri : getClasses()) {
			for (OWLAnnotationAssertionAxiom axiom : annotationsInClosure(ontology, IRI.create(iri))) {
				if (axiom.isDeprecatedIRIAssertion()) {
					count++;
					break;
				}
			}
		}
		return count;
	}

	/**
	 * El nombre de un tipo de axioma, como lo usan Django y la pantalla.
	 *
	 * Es el de la OWL API salvo uno: la 5.1 nombra `IrrefexiveObjectProperty`,
	 * con una errata. Con ese nombre un axioma irreflexivo no coincidia con el
	 * tipo del editor —`IrreflexiveObjectProperty`—, caia en "otros" y no se
	 * podia editar como tal.
	 *
	 * @param type el tipo.
	 * @return su nombre.
	 */
	static String axiomTypeName(AxiomType<?> type) {
		return AxiomType.IRREFLEXIVE_OBJECT_PROPERTY.equals(type)
				? "IrreflexiveObjectProperty"
				: type.getName();
	}

	/**
	 * Los prefijos con los que se abrevian las IRIs en el documento.
	 *
	 * Salen del formato con el que se parseo el archivo, no de una lista
	 * propia: son los que el .owl trae escritos, y son los que hay que conocer
	 * para leer o escribir un nombre corto como `owl:versionInfo`.
	 *
	 * Un formato sin prefijos —OBO, por ejemplo— no es un error: devuelve
	 * vacio y la pantalla no dibuja la seccion.
	 *
	 * @return el mapa de nombre de prefijo a IRI, ordenado con el por defecto
	 *     primero y el resto alfabetico.
	 */
	private Map<String, String> prefixMap() {
		Map<String, String> prefixes = new LinkedHashMap<>();
		if (ontology == null || manager == null) {
			return prefixes;
		}

		OWLDocumentFormat format = manager.getOntologyFormat(ontology);
		if (format == null || !format.isPrefixOWLDocumentFormat()) {
			return prefixes;
		}

		Map<String, String> declared =
				format.asPrefixOWLDocumentFormat().getPrefixName2PrefixMap();
		List<String> names = new ArrayList<>(declared.keySet());
		// El prefijo por defecto va primero: es el espacio de nombres de la
		// ontologia, el que le toca a todo lo que se cree en el editor.
		names.sort((a, b) -> {
			if (a.equals(":")) return b.equals(":") ? 0 : -1;
			if (b.equals(":")) return 1;
			return a.compareTo(b);
		});
		for (String name : names) {
			prefixes.put(name, declared.get(name));
		}
		return prefixes;
	}

	/**
	 * Agrega, cambia o quita un prefijo del documento.
	 *
	 * Los prefijos son del formato con el que se guarda el archivo, no de la
	 * ontologia: no cambian ninguna IRI, solo como se abrevian al escribirlo.
	 *
	 * Una sola operacion para las tres cosas, como editar una anotacion: con
	 * `oldName` vacio agrega, con `name` vacio y `iri` vacia quita, y con los
	 * dos cambia —el nombre, la IRI o ambos—.
	 *
	 * @param oldName el nombre actual, sin los dos puntos; vacio si es nuevo.
	 * @param name el nombre nuevo, sin los dos puntos; vacio es el prefijo
	 *     por defecto.
	 * @param iri el espacio de nombres; vacio junto con `remove` para quitar.
	 * @param remove si se quita `oldName`.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String editPrefix(String oldName, String name, String iri, boolean remove) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			OWLDocumentFormat format = manager.getOntologyFormat(ontology);
			if (format == null || !format.isPrefixOWLDocumentFormat()) {
				return "ERROR:El formato del archivo no declara prefijos";
			}
			org.semanticweb.owlapi.formats.PrefixDocumentFormat prefixes =
					format.asPrefixOWLDocumentFormat();

			String previous = oldName == null ? null : withColon(oldName);
			if (previous != null && !prefixes.containsPrefixMapping(previous)) {
				return "ERROR:El documento no declara el prefijo " + previous;
			}
			if (remove) {
				if (previous == null) {
					return "ERROR:Falta el prefijo a quitar";
				}
				removePrefix(prefixes, previous);
				return "OK";
			}

			String created = withColon(name == null ? "" : name);
			String namespace = iri == null ? "" : iri.trim();
			if (!created.equals(":") && !created.matches("[A-Za-z_][A-Za-z0-9_.-]*:")) {
				return "ERROR:El nombre del prefijo tiene que empezar con una letra y seguir"
						+ " con letras, digitos, '_', '-' o '.'";
			}
			if (!isAbsoluteIri(namespace)) {
				return "ERROR:El espacio de nombres tiene que ser una IRI absoluta: " + namespace;
			}
			if (!created.equals(previous) && prefixes.containsPrefixMapping(created)) {
				return "ERROR:Ya hay un prefijo " + created;
			}

			if (previous != null) {
				removePrefix(prefixes, previous);
			}
			prefixes.setPrefix(created, namespace);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** El nombre de un prefijo como lo guarda la OWL API: con los dos puntos. */
	private static String withColon(String name) {
		String clean = name.trim();
		if (clean.endsWith(":")) {
			clean = clean.substring(0, clean.length() - 1);
		}
		return clean + ":";
	}

	/**
	 * Quita un prefijo por su nombre.
	 *
	 * La OWL API solo quita por espacio de nombres, y se lleva todos los
	 * prefijos que apuntan a el: los demas se vuelven a poner.
	 */
	private static void removePrefix(
			org.semanticweb.owlapi.formats.PrefixDocumentFormat prefixes, String name) {
		String namespace = prefixes.getPrefix(name);
		Map<String, String> before = new LinkedHashMap<>(prefixes.getPrefixName2PrefixMap());
		prefixes.unregisterNamespace(namespace);
		for (Map.Entry<String, String> other : before.entrySet()) {
			if (!other.getKey().equals(name) && other.getValue().equals(namespace)) {
				prefixes.setPrefix(other.getKey(), namespace);
			}
		}
	}

	/**
	 * Las anotaciones de la ontologia misma, en JSON.
	 *
	 * No son las de una entidad: cuelgan del documento. Ahi van el titulo, la
	 * version, quien la hizo y con que licencia se publica, que es lo primero
	 * que mira cualquiera que reciba un .owl y lo unico que el editor no tenia
	 * forma de escribir.
	 *
	 * @return el JSON con `annotations`: propiedad, valor, idioma y tipo.
	 */
	public synchronized String getOntologyAnnotationsJson() {
		List<Map<String, String>> rows = new ArrayList<>();

		if (ontology != null) {
			for (OWLAnnotation annotation : ontology.getAnnotations()) {
				String value = "";
				String language = "";
				String type = "";
				if (annotation.getValue().asLiteral().isPresent()) {
					OWLLiteral literal = annotation.getValue().asLiteral().get();
					value = literal.getLiteral();
					language = literal.getLang() == null ? "" : literal.getLang();
					// El tipo solo se informa cuando no es el que la OWL API
					// pone por defecto: decir xsd:string en cada fila es ruido.
					if (language.isEmpty() && !literal.isRDFPlainLiteral()
							&& !literal.getDatatype().getIRI().toString()
									.endsWith("XMLSchema#string")) {
						type = literal.getDatatype().getIRI().toString();
					}
				} else {
					// Una anotacion puede apuntar a una IRI y no a un texto:
					// `rdfs:seeAlso` a otra ontologia, por ejemplo.
					value = annotation.getValue().toString();
				}

				rows.add(row(
						"property", annotation.getProperty().getIRI().toString(),
						"value", value,
						"lang", language,
						"datatype", type));
			}
		}

		rows.sort((a, b) -> a.get("property").compareToIgnoreCase(b.get("property")));

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("annotations", rows);
		return OntologyJson.write(payload);
	}

	/**
	 * Anota la ontologia misma.
	 *
	 * @param propertyIRI la propiedad, como IRI entera o con prefijo conocido.
	 * @param value el texto.
	 * @param lang la marca de idioma, o vacio.
	 * @param datatype el tipo del literal, o vacio.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String addOntologyAnnotation(String propertyIRI, String value,
			String lang, String datatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLAnnotation annotation = factory.getOWLAnnotation(
					factory.getOWLAnnotationProperty(annotationPropertyIri(propertyIRI)),
					literalOf(factory, value, lang, datatype));
			manager.applyChange(new AddOntologyAnnotation(ontology, annotation));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Quita una anotacion de la ontologia. Los cuatro campos tienen que coincidir.
	 *
	 * Avisa si no habia nada que sacar: quitar algo que no esta no falla solo, y
	 * ese silencio es el que hace que la pantalla diga que se borro algo que
	 * sigue ahi.
	 *
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String removeOntologyAnnotation(String propertyIRI, String value,
			String lang, String datatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLAnnotation found =
					findOntologyAnnotation(propertyIRI, value, lang, datatype);
			if (found == null) {
				return "ERROR:La anotacion no existe tal como se la describio";
			}
			manager.applyChange(new RemoveOntologyAnnotation(ontology, found));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Busca la anotacion de la ontologia que coincide en los cuatro campos.
	 *
	 * Se busca en vez de armar una y preguntar si esta: en la OWL API una
	 * anotacion que lleva anotaciones propias no es igual a la misma sin ellas,
	 * y en OBO eso es lo normal.
	 *
	 * @return la encontrada, o null.
	 */
	private OWLAnnotation findOntologyAnnotation(String propertyIRI, String value,
			String lang, String datatype) {
		OWLDataFactory factory = manager.getOWLDataFactory();
		IRI property = annotationPropertyIri(propertyIRI);
		OWLLiteral literal = literalOf(factory, value, lang, datatype);

		for (OWLAnnotation annotation : ontology.getAnnotations()) {
			if (annotation.getProperty().getIRI().equals(property)
					&& annotation.getValue().equals(literal)) {
				return annotation;
			}
		}
		return null;
	}

	/**
	 * Cambia una anotacion de la ontologia por otra, sin perderle nada.
	 *
	 * En una sola operacion y no borrando y volviendo a escribir: las
	 * anotaciones que la anotacion lleva encima —los `hasDbXref` de una
	 * definicion de OBO— se conservan, y el diario anota un cambio y no dos.
	 *
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String editOntologyAnnotation(
			String oldProperty, String oldValue, String oldLang, String oldDatatype,
			String newProperty, String newValue, String newLang, String newDatatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLAnnotation previous =
					findOntologyAnnotation(oldProperty, oldValue, oldLang, oldDatatype);
			if (previous == null) {
				return "ERROR:La anotacion no existe tal como se la describio";
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLAnnotation created = factory.getOWLAnnotation(
					factory.getOWLAnnotationProperty(annotationPropertyIri(newProperty)),
					literalOf(factory, newValue, newLang, newDatatype),
					previous.getAnnotations());

			manager.applyChange(new RemoveOntologyAnnotation(ontology, previous));
			manager.applyChange(new AddOntologyAnnotation(ontology, created));
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Elimina una anotacion de texto plano. */
	public synchronized String removeAnnotationAssertion(String subjectIRI, String propertyIRI, String value) {
		return removeAnnotationAssertion(subjectIRI, propertyIRI, value, "", "");
	}

	/**
	 * Elimina una anotacion puntual. Los cinco campos tienen que coincidir.
	 *
	 * Devuelve ERROR si no habia nada que sacar. `removeAxiom` sobre un axioma
	 * inexistente no falla, y ese silencio era el problema: quitar una anotacion
	 * con etiqueta de idioma respondia OK y la dejaba intacta, porque se buscaba
	 * un xsd:string plano armado con el texto serializado.
	 */
	public synchronized String removeAnnotationAssertion(String subjectIRI, String propertyIRI,
			String value, String lang, String datatype) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			OWLAnnotationAssertionAxiom axiom =
					findAnnotationAssertion(subjectIRI, propertyIRI, value, lang, datatype);

			if (axiom == null) {
				return "ERROR:La anotacion no existe tal como se la describio";
			}
			ontology.removeAxiom(axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	// ------------------------------------------------------------------
	// Relaciones y aserciones
	//
	// Devuelven filas con columnas nombradas, que Jackson serializa como objetos
	// JSON. Antes viajaban como "a||b||c" dentro de un String: la lista tenia que
	// ser plana porque py4j entrega las colecciones por referencia, y un
	// List<Map> habria costado un viaje de red por cada campo de cada fila. Desde
	// que la respuesta se serializa aca, esa restriccion no existe y el separador
	// solo aportaba fragilidad: no estaba escapado, y el valor de una anotacion
	// es texto libre que puede contener "||".
	// ------------------------------------------------------------------

	/** Relaciones de herencia entre clases nombradas: {sub, super}. */
	public synchronized List<Map<String, String>> getSubClassRelations() {
		List<Map<String, String>> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		// Del cierre: la jerarquia de lo importado viene en el import.
		for (OWLSubClassOfAxiom axiom : ontology.getAxioms(AxiomType.SUBCLASS_OF, Imports.INCLUDED)) {
			if (axiom.getSubClass().isOWLClass() && axiom.getSuperClass().isOWLClass()) {
				Map<String, String> row = row(
						"sub", axiom.getSubClass().asOWLClass().getIRI().toString(),
						"super", axiom.getSuperClass().asOWLClass().getIRI().toString());
				// La que afirma un import se dibuja igual pero no se quita: la
				// marca va solo en esas, para no engordar el nucleo de una
				// ontologia sin imports.
				if (!ontology.containsAxiom(axiom)) {
					row.put("imported", "true");
				}
				result.add(row);
			}
		}

		sortRows(result, "sub", "super");
		return result;
	}

	/**
	 * Si esa clase nombrada cuenta como superclase al leerla dentro de una expresion.
	 *
	 * Es la regla de la jerarquia "told": la misma que aplica el indice del grafo
	 * y la que usa Protege en su arbol asertado. `owl:Thing` no aporta —toda
	 * clase es subclase suya— y una clase no es superclase de si misma.
	 */
	private static boolean countsAsToldParent(OWLClass named, String subjectIRI) {
		return !named.isOWLThing() && !named.isOWLNothing()
				&& !named.getIRI().toString().equals(subjectIRI);
	}

	/**
	 * Las clases nombradas que son operandos de una interseccion, aplanando anidadas.
	 *
	 * Solo entra en `and`. Una union no dice lo mismo: en `A EquivalentTo B or C`,
	 * A no es subclase de B, es superclase de las dos. Y un relleno de restriccion
	 * tampoco: en `hasTopping some Mozzarella`, Mozzarella no es superclase de
	 * nadie.
	 *
	 * Se la llama solo con expresiones compuestas: una superclase nombrada suelta
	 * ya la trae `getSubClassRelations`.
	 */
	private static void namedConjuncts(OWLClassExpression expression, String subjectIRI,
			Set<String> found) {
		if (expression instanceof OWLObjectIntersectionOf) {
			for (OWLClassExpression operand : ((OWLObjectIntersectionOf) expression).getOperands()) {
				namedConjuncts(operand, subjectIRI, found);
			}
			return;
		}

		if (expression.isOWLClass() && countsAsToldParent(expression.asOWLClass(), subjectIRI)) {
			found.add(expression.asOWLClass().getIRI().toString());
		}
	}

	/**
	 * La herencia que ningun `SubClassOf` entre clases nombradas declara.
	 *
	 * `MeatyPizza EquivalentTo Pizza and (hasTopping some MeatTopping)` no escribe
	 * ninguna superclase, pero dice que es una Pizza igual. Sin esto la clase no
	 * figura bajo Pizza en el arbol: figura colgando de owl:Thing, porque el arbol
	 * considera raiz a toda clase sin padre.
	 *
	 * No hay que razonar para verlo, alcanza con leer los operandos —es lo que
	 * Protege muestra en su arbol asertado, y lo que el grafo de esta misma
	 * aplicacion ya muestra—. Lo que **si** necesita un razonador queda afuera: en
	 * `A EquivalentTo (not (not B)) and (...)`, B no es un operando nombrado y
	 * esta funcion no lo ve.
	 *
	 * Va aparte de `getSubClassRelations` a proposito, y no sumada ahi: esa lista
	 * es la de axiomas `SubClassOf` editables, y cada fila suya se ofrece con un
	 * boton de borrar que llama a `removeSubClassOf`. Estas filas no tienen ningun
	 * axioma detras que borrar.
	 *
	 * `origin` dice de donde salio cada una, porque no significan lo mismo:
	 * `equivalence` es una clase definida —lo que Protege marca con el icono de
	 * equivalencia— y `conjunction` es un `SubClassOf` con la superclase escrita
	 * dentro de un `and`, que es herencia asertada comun.
	 */
	public synchronized List<Map<String, String>> getDerivedSubClassRelations() {
		List<Map<String, String>> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		for (OWLEquivalentClassesAxiom axiom
				: ontology.getAxioms(AxiomType.EQUIVALENT_CLASSES, Imports.INCLUDED)) {
			for (OWLClass named : axiom.getNamedClasses()) {
				String subject = named.getIRI().toString();
				Set<String> parents = new LinkedHashSet<>();
				for (OWLClassExpression expression : axiom.getClassExpressions()) {
					// `A EquivalentTo B` con las dos nombradas no entra: serian
					// superclase una de la otra y el arbol quedaria con un ciclo
					// donde no hay ninguna jerarquia que mostrar.
					if (!expression.isOWLClass()) {
						namedConjuncts(expression, subject, parents);
					}
				}
				for (String parent : parents) {
					result.add(row("sub", subject, "super", parent, "origin", "equivalence"));
				}
			}
		}

		for (OWLSubClassOfAxiom axiom : ontology.getAxioms(AxiomType.SUBCLASS_OF, Imports.INCLUDED)) {
			if (!axiom.getSubClass().isOWLClass() || axiom.getSuperClass().isOWLClass()) {
				continue;
			}

			String subject = axiom.getSubClass().asOWLClass().getIRI().toString();
			Set<String> parents = new LinkedHashSet<>();
			namedConjuncts(axiom.getSuperClass(), subject, parents);
			for (String parent : parents) {
				result.add(row("sub", subject, "super", parent, "origin", "conjunction"));
			}
		}

		sortRows(result, "sub", "super");
		return result;
	}

	/**
	 * Lo que describe a una clase, agrupado como lo agrupa Protege.
	 *
	 * El panel de la clase mostraba padres, hijas, individuos y anotaciones: todo
	 * lo que se puede decir con dos nombres. Lo que define a una clase, en cambio,
	 * casi siempre es una expresion —`Pizza and (hasTopping some MeatTopping)`— y
	 * no aparecia en ningun lado del editor. La pestania "Axiomas" los tiene, pero
	 * es global: lista los de la ontologia entera, no los de la clase que se esta
	 * mirando.
	 *
	 * Cuatro grupos, con las claves que espera el panel:
	 *
	 * - `equivalent_to`: las condiciones necesarias y suficientes. Es lo que hace
	 *   que la clase sea "definida" y de donde sale su herencia.
	 * - `subclass_of`: las condiciones necesarias, sean una expresion o una clase
	 *   con nombre. Las con nombre se ven tambien como "Clases padre": se repiten
	 *   a proposito, para que la pestania de axiomas tenga todos los de la clase.
	 * - `disjoint_with`: con quien no comparte individuos.
	 * - `disjoint_union_of`: la particion, cuando la clase es union disjunta.
	 *
	 * Cada fila viaja tres veces: `display` es el texto con nombres visibles,
	 * `expression` el mismo con las IRIs enteras —que es lo que un dia vuelve al
	 * parser si esto se hace editable— e `iri` la entidad cuando la expresion es
	 * una clase nombrada, para poder navegar hasta ella.
	 */
	synchronized Map<String, List<Map<String, String>>> getClassDescription(String classIRI) {
		Map<String, List<Map<String, String>>> groups = new LinkedHashMap<>();
		groups.put("equivalent_to", new ArrayList<>());
		groups.put("subclass_of", new ArrayList<>());
		groups.put("disjoint_with", new ArrayList<>());
		groups.put("disjoint_union_of", new ArrayList<>());

		if (ontology == null || classIRI == null || classIRI.isBlank()) {
			return groups;
		}

		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));

		// Del cierre: la definicion de una clase importada vive en el import.
		for (OWLOntology current : ontology.getImportsClosure()) {
			for (OWLEquivalentClassesAxiom axiom : current.getEquivalentClassesAxioms(owlClass)) {
				for (OWLClassExpression expression : axiom.getClassExpressions()) {
					if (!expression.equals(owlClass)) {
						groups.get("equivalent_to").add(describeExpression(expression, axiom));
					}
				}
			}

			for (OWLDisjointClassesAxiom axiom : current.getDisjointClassesAxioms(owlClass)) {
				for (OWLClassExpression expression : axiom.getClassExpressions()) {
					if (!expression.equals(owlClass)) {
						groups.get("disjoint_with").add(describeExpression(expression, axiom));
					}
				}
			}

			for (OWLDisjointUnionAxiom axiom : current.getDisjointUnionAxioms(owlClass)) {
				for (OWLClassExpression expression : axiom.getClassExpressions()) {
					groups.get("disjoint_union_of").add(describeExpression(expression, axiom));
				}
			}
		}

		// En un conjunto: un documento puede repetir una herencia que ya trae un
		// import, y es el mismo axioma.
		for (OWLSubClassOfAxiom axiom : new LinkedHashSet<>(inClosure(ontology,
				current -> current.getSubClassAxiomsForSubClass(owlClass)))) {
			groups.get("subclass_of").add(describeExpression(axiom.getSuperClass(), axiom));
		}

		// Orden estable: los axiomas vienen en conjuntos sin orden, y dos visitas
		// seguidas a la misma clase tienen que mostrar lo mismo en el mismo lugar.
		for (List<Map<String, String>> rows : groups.values()) {
			sortRows(rows, "display");
		}

		return groups;
	}

	/**
	 * Una fila del panel: como se lee, como se parsea, a donde va y de que axioma sale.
	 *
	 * `axiom` es el axioma **entero** renderizado desde el axioma real, no
	 * rearmado a partir de la expresion. Es lo que hace que borrarlo sea exacto:
	 * una disjuncion escrita entre cuatro clases se ve como cuatro filas, y
	 * mandar `A DisjointWith B` pediria quitar un axioma binario que no existe.
	 */
	private Map<String, String> describeExpression(OWLClassExpression expression, OWLAxiom source) {
		return row(
				"display", renderManchesterExpressionForDisplay(expression),
				"expression", renderManchesterExpression(expression),
				"axiom", renderManchesterAxiomCompact(source).replaceAll("\\s+", " ").trim(),
				"shared", Boolean.toString(isSharedAxiom(source)),
				"iri", expression.isOWLClass()
						? expression.asOWLClass().getIRI().toString()
						: "",
				// Para poder anotarlo: la clave sobrevive a la anotacion, y la
				// cuenta avisa que tiene sin tener que pedirlas.
				"axiomKey", axiomKey(ontology, source),
				"annotationCount", Integer.toString(source.getAnnotations().size()),
				// Si vive en un import: se ve, pero no se edita ni se quita.
				"imported", Boolean.toString(!ontology.containsAxiom(source)));
	}

	/**
	 * Si el axioma habla de mas de dos clases, y por eso una fila sola no lo agota.
	 *
	 * `DisjointClasses(A, B, C, D)` se ve como tres filas en el panel de A, pero es
	 * un axioma solo: quitar "la de B" no existe como operacion —habria que
	 * reescribirlo sin B— y borrar el axioma se llevaria tambien a C y a D. La
	 * interfaz usa esto para no ofrecer una X que haria mas de lo que dice.
	 */
	private static boolean isSharedAxiom(OWLAxiom axiom) {
		if (axiom instanceof OWLNaryClassAxiom) {
			return ((OWLNaryClassAxiom) axiom).getClassExpressions().size() > 2;
		}
		if (axiom instanceof OWLDisjointUnionAxiom) {
			return true;
		}
		return false;
	}

	/**
	 * Una expresion de clase en Manchester con nombres visibles, en una linea.
	 *
	 * Lo mismo que `renderManchesterForDisplay` hace con un axioma, incluida la
	 * cardinalidad sin calificar: la OWL API le pone `owl:Thing` de relleno, el
	 * archivo no lo dice y Protege tampoco lo muestra.
	 */
	private String renderManchesterExpressionForDisplay(OWLClassExpression expression) {
		ManchesterOWLSyntaxOWLObjectRendererImpl renderer =
				new ManchesterOWLSyntaxOWLObjectRendererImpl();
		renderer.setShortFormProvider(manchesterDisplayShortFormProvider());
		String text = renderer.render(expression).replaceAll("\\s+", " ").trim();
		return text.replaceAll(" (min|max|exactly) ([0-9]+) owl:Thing", " $1 $2");
	}

	/** Anotaciones de toda la ontologia: {subject, property, value}. */
	public synchronized List<Map<String, String>> getAnnotationAssertions() {
		return getAnnotationAssertions("");
	}

	/**
	 * Anotaciones que coinciden con `needle`, ordenadas.
	 *
	 * El filtro se aplica sobre el axioma y no sobre la fila ya armada: en una
	 * ontologia como GO son medio millon de anotaciones, y construir medio millon
	 * de mapas para descartar casi todos cuesta mas que recorrerlas. Medido, una
	 * busqueda pasaba de 1,4 s a decimas.
	 *
	 * La comparacion es contra el nombre local del sujeto y de la propiedad, y
	 * contra el valor entero, sin distinguir mayusculas.
	 *
	 * @param needle texto a buscar; vacio devuelve todas.
	 */
	public synchronized List<Map<String, String>> getAnnotationAssertions(String needle) {
		List<Map<String, String>> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		String target = needle == null ? "" : needle.trim().toLowerCase();

		for (OWLAnnotationAssertionAxiom axiom : ontology.getAxioms(AxiomType.ANNOTATION_ASSERTION)) {
			String subject = axiom.getSubject().toString();
			String property = axiom.getProperty().getIRI().toString();

			Map<String, String> row = OntologyJson.annotationRow(
					subject, property, axiom.getValue());

			if (!target.isEmpty() && !matches(target, subject, property, row.get("value"))) {
				continue;
			}
			result.add(row);
		}

		sortRows(result, "subject", "property", "value");
		return result;
	}

	/**
	 * Rearma el literal exacto que describe la terna (texto, idioma, tipo).
	 *
	 * Tiene que dar el MISMO literal que se leyo, o `removeAxiom` no encuentra
	 * el axioma y se va sin hacer nada ni avisar: asi es como borrar una
	 * anotacion con etiqueta de idioma devolvia OK y la dejaba donde estaba.
	 *
	 * El idioma manda sobre el tipo: un literal con etiqueta es siempre
	 * rdf:langString, y pasarle los dos a la vez es un literal invalido.
	 */
	private OWLLiteral literalOf(OWLDataFactory factory, String value, String lang,
			String datatype) {
		if (lang != null && !lang.isEmpty()) {
			return factory.getOWLLiteral(value, lang);
		}
		if (datatype != null && !datatype.isEmpty()) {
			return factory.getOWLLiteral(value, factory.getOWLDatatype(IRI.create(datatype)));
		}
		return factory.getOWLLiteral(value);
	}

	/** Si alguno de los tres campos contiene lo buscado, ya en minusculas. */
	private static boolean matches(String target, String subject, String property, String value) {
		return localNameLower(subject).contains(target)
				|| localNameLower(property).contains(target)
				|| value.toLowerCase().contains(target);
	}

	/** Ultima parte de una IRI, en minusculas, que es lo que el usuario escribe. */
	private static String localNameLower(String value) {
		int cut = Math.max(value.lastIndexOf('#'), value.lastIndexOf('/'));
		return (cut >= 0 ? value.substring(cut + 1) : value).toLowerCase();
	}

	/**
	 * Entidades buscables: clases e individuos, con su nombre visible.
	 *
	 * Cada entrada es {IRI, nombre, tipo, nombre en minusculas, cola de la IRI
	 * en minusculas}. Las dos ultimas estan precalculadas a proposito: el
	 * buscador compara contra ellas en cada tecleo, y bajarlas ahi mismo
	 * significaba asignar dos String por entidad y por pulsacion.
	 *
	 * Las clases obsoletas quedan afuera, igual que en el arbol: son historia
	 * que no se navega.
	 *
	 * @param rendering como nombra quien busca: se busca por lo que ve.
	 * @return el indice para esa forma de nombrar.
	 */
	synchronized List<String[]> getEntityIndex(EntityRendering rendering) {
		if (entityIndexesRevision != revision) {
			entityIndexes.clear();
			entityIndexesRevision = revision;
		}
		List<String[]> saved = entityIndexes.get(rendering.key());
		if (saved != null) {
			return saved;
		}

		List<String[]> index = new ArrayList<>();
		if (ontology != null) {
			for (OWLClass owlClass : ontology.getClassesInSignature(Imports.INCLUDED)) {
				if (owlClass.isOWLThing() || isDeprecated(owlClass.getIRI())) {
					continue;
				}
				String iri = owlClass.getIRI().toString();
				String name = rendering.nameOf(iri);
				index.add(new String[] {
						iri, name, "class", name.toLowerCase(), localNameLower(iri) });
			}
			for (OWLNamedIndividual individual : ontology.getIndividualsInSignature(Imports.INCLUDED)) {
				String iri = individual.getIRI().toString();
				String name = rendering.nameOf(iri);
				index.add(new String[] {
						iri, name, "individual", name.toLowerCase(), localNameLower(iri) });
			}
		}

		entityIndexes.put(rendering.key(), index);
		return index;
	}

	/**
	 * La forma de nombrar que pidio quien mira, sobre esta ontologia.
	 *
	 * Django la manda en cada pedido que nombra entidades: es la preferencia
	 * guardada del usuario, no algo que el gateway recuerde.
	 *
	 * @param json la configuracion; vacia o rota da la de fabrica, el nombre
	 *     corto.
	 * @return la configuracion, con los prefijos del documento.
	 */
	EntityRendering rendering(String json) {
		return EntityRendering.parse(json, ontology, prefixMap());
	}

	/**
	 * Las etiquetas de una entidad, por idioma.
	 *
	 * La clave es la marca de idioma del literal, y la cadena vacia son las
	 * etiquetas sin marcar. Una ontologia traducida trae la misma clase en
	 * varios idiomas, y quien muestra elige cual.
	 */
	synchronized Map<String, String> getLabelsOf(IRI iri) {
		Map<String, String> labels = new LinkedHashMap<>();
		if (ontology == null) {
			return labels;
		}
		for (OWLAnnotationAssertionAxiom axiom : annotationsInClosure(ontology, iri)) {
			if (!axiom.getProperty().isLabel() || !axiom.getValue().asLiteral().isPresent()) {
				continue;
			}
			OWLLiteral literal = axiom.getValue().asLiteral().get();
			if (!literal.getLiteral().isEmpty()) {
				labels.putIfAbsent(literal.getLang(), literal.getLiteral());
			}
		}
		return labels;
	}

	/**
	 * El final de la IRI, que es a lo que se cae cuando no hay etiqueta.
	 *
	 * En una ontologia OBO no dice nada —`GO_0003674`—, pero en una escrita a
	 * mano suele ser el nombre legible de la clase.
	 */
	static String localNameOf(String iri) {
		int cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
		return cut >= 0 ? iri.substring(cut + 1) : iri;
	}

	/**
	 * La etiqueta que se muestra cuando nadie eligio idioma.
	 *
	 * El orden es fijo a proposito: antes se devolvia la primera que apareciera,
	 * y los axiomas vienen en un `Set` que no promete orden, asi que en una
	 * ontologia traducida no habia forma de saber cual iba a salir.
	 */
	private static String preferredLabel(Map<String, String> labels) {
		for (String language : new String[] { "", "es", "en" }) {
			String label = labels.get(language);
			if (label != null) {
				return label;
			}
		}
		return labels.keySet().stream().sorted().findFirst().map(labels::get).orElse(null);
	}

	/** rdfs:label si existe; si no, el final de la IRI. */
	private String displayName(IRI iri) {
		if (ontology == null) {
			return localNameOf(iri.toString());
		}
		String label = preferredLabel(getLabelsOf(iri));
		return label != null ? label : localNameOf(iri.toString());
	}

	/**
	 * Con que se puede nombrar a las entidades de esta ontologia, en JSON.
	 *
	 * Es lo que puebla "Mostrar como": todas las propiedades de anotacion que
	 * lista el editor —las de OWL 2 y las que la ontologia declara o usa—, como
	 * el submenu de Protege, y para cada una en que idiomas tiene valores de
	 * texto y cuantos de cada uno. Una sin valores va igual, con cero: se puede
	 * elegir, aunque no nombre nada hasta que alguien la use. `rdfs:label` y
	 * `skos:prefLabel` van siempre primero: son las de fabrica.
	 *
	 * Cuenta el cierre de imports, porque de ahi salen tambien los nombres: la
	 * etiqueta de una clase importada vive en el import.
	 *
	 * @return `{"properties": [{iri, name, count, languages: [{code, count}]}],
	 *     "prefixes": {...}}`. La cadena vacia como codigo son los valores sin
	 *     marca de idioma.
	 */
	public synchronized String getRenderingOptionsJson() {
		if (renderingOptions != null && renderingOptionsRevision == revision) {
			return renderingOptions;
		}

		Map<String, Map<String, Integer>> byProperty = new LinkedHashMap<>();
		byProperty.put(EntityRendering.RDFS_LABEL, new HashMap<>());
		byProperty.put(EntityRendering.SKOS_PREF_LABEL, new HashMap<>());
		for (String iri : getAnnotationProperties()) {
			byProperty.putIfAbsent(iri, new HashMap<>());
		}
		if (ontology != null) {
			for (OWLAnnotationAssertionAxiom axiom
					: ontology.getAxioms(AxiomType.ANNOTATION_ASSERTION, Imports.INCLUDED)) {
				if (!axiom.getSubject().isIRI() || !axiom.getValue().asLiteral().isPresent()) {
					continue;
				}
				String language = axiom.getValue().asLiteral().get().getLang().toLowerCase(Locale.ROOT);
				byProperty.computeIfAbsent(axiom.getProperty().getIRI().toString(), key -> new HashMap<>())
						.merge(language, 1, Integer::sum);
			}
		}

		// Las propiedades se nombran con prefijo, como en el menu de Protege:
		// "label" a secas no dice de que vocabulario es.
		EntityRendering prefixed = EntityRendering.parse(
				"{\"mode\":\"prefixed\"}", ontology, prefixMap());
		List<Map<String, Object>> properties = new ArrayList<>();
		for (Map.Entry<String, Map<String, Integer>> property : byProperty.entrySet()) {
			List<Map<String, Object>> languages = new ArrayList<>();
			int total = 0;
			for (String code : property.getValue().keySet().stream().sorted().toList()) {
				int count = property.getValue().get(code);
				total += count;
				Map<String, Object> row = new LinkedHashMap<>();
				row.put("code", code);
				row.put("count", count);
				languages.add(row);
			}
			String iri = property.getKey();
			String name = prefixed.prefixedName(iri);
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("iri", iri);
			row.put("name", name != null ? name : EntityRendering.shortName(iri));
			row.put("count", total);
			row.put("languages", languages);
			properties.add(row);
		}
		// Las dos de fabrica quedan primero; el resto, por nombre.
		List<Map<String, Object>> rest = new ArrayList<>(properties.subList(2, properties.size()));
		rest.sort((a, b) -> String.valueOf(a.get("name")).compareToIgnoreCase(String.valueOf(b.get("name"))));
		List<Map<String, Object>> sorted = new ArrayList<>(properties.subList(0, 2));
		sorted.addAll(rest);

		Map<String, String> prefixes = new LinkedHashMap<>(EntityRendering.STANDARD_PREFIXES);
		prefixes.putAll(prefixMap());

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("properties", sorted);
		payload.put("prefixes", prefixes);
		renderingOptions = OntologyJson.write(payload);
		renderingOptionsRevision = revision;
		return renderingOptions;
	}

	/** Nombre visible de una entidad: su rdfs:label, o el final de la IRI. */
	public synchronized String getEntityLabel(String iri) {
		if (ontology == null || iri == null || iri.isBlank()) {
			return "";
		}
		return displayName(IRI.create(iri));
	}

	/**
	 * Un nivel del arbol de clases, en JSON. Sin padre devuelve las raices.
	 *
	 * @param rendering como nombra quien mira, en JSON.
	 */
	public synchronized String getClassTreeJson(String parentIri, String rendering) {
		return GraphJson.classTree(this, parentIri, rendering(rendering));
	}

	/**
	 * Entidades que coinciden con la busqueda, en JSON.
	 *
	 * @param rendering como nombra quien busca, en JSON: se busca por lo que ve.
	 */
	public synchronized String searchEntitiesJson(String query, int limit, String rendering) {
		return GraphJson.search(this, query, limit, rendering(rendering));
	}

	/**
	 * La jerarquia tal como la dibuja un arbol de clases.
	 *
	 * Hijas por padre, las clases del primer nivel, y cuales de esos vinculos
	 * salen de una definicion en vez de un axioma escrito.
	 */
	static final class ToldHierarchy {
		final Map<String, List<String>> children;
		final List<String> roots;
		/**
		 * Vinculos `padre>hija` que salen de una equivalencia.
		 *
		 * El arbol los marca: no significan lo mismo que un `SubClassOf` escrito
		 * y no hay ningun axioma detras que se pueda borrar.
		 */
		final Set<String> derivedEdges;

		ToldHierarchy(Map<String, List<String>> children, List<String> roots,
				Set<String> derivedEdges) {
			this.children = children;
			this.roots = roots;
			this.derivedEdges = derivedEdges;
		}
	}

	/**
	 * La jerarquia del arbol, armandola si la revision cambio.
	 *
	 * Las reglas son las mismas que aplica la pestania de edicion al armar su
	 * arbol, y eso es el punto: las dos pantallas muestran la misma ontologia, y
	 * que la jerarquia se vea distinta segun donde se la mire no es una
	 * diferencia de presentacion sino una contradiccion.
	 *
	 * - Las obsoletas quedan afuera, en todos los niveles.
	 * - Un par que esta escrito como `SubClassOf` y ademas se deduce de una
	 *   equivalencia cuenta una sola vez, y gana el escrito, que es el que tiene
	 *   un axioma detras.
	 * - Una clase que no cuelga de ninguna raiz sube al primer nivel aunque
	 *   tenga padre: dos clases definidas una en terminos de la otra son
	 *   superclase mutua, y sin esto no aparecerian en ningun lado.
	 *
	 * Se ordena por el nombre visible y no por la IRI: es el orden en el que se
	 * lee el arbol, y ademas es el que decide que entra cuando un nivel se
	 * recorta.
	 */
	private ToldHierarchy toldHierarchy() {
		if (toldHierarchy != null && toldHierarchyRevision == revision) {
			return toldHierarchy;
		}

		Map<String, List<String>> children = new HashMap<>();
		Map<String, List<String>> parents = new HashMap<>();
		Set<String> derived = new HashSet<>();
		List<String> roots = new ArrayList<>();

		if (ontology != null) {
			Set<String> alive = new LinkedHashSet<>();
			for (String iri : getClasses()) {
				if (!isDeprecatedClass(iri)) {
					alive.add(iri);
				}
			}

			List<Map<String, String>> rows = new ArrayList<>();
			Set<String> seen = new HashSet<>();
			for (Map<String, String> row : getSubClassRelations()) {
				if (acceptsTreeEdge(row, alive, seen)) {
					rows.add(row("sub", row.get("sub"), "super", row.get("super"),
							"origin", "asserted"));
				}
			}
			for (Map<String, String> row : getDerivedSubClassRelations()) {
				if (acceptsTreeEdge(row, alive, seen)) {
					rows.add(row);
				}
			}

			for (Map<String, String> row : rows) {
				String child = row.get("sub");
				String parent = row.get("super");
				children.computeIfAbsent(parent, key -> new ArrayList<>()).add(child);
				parents.computeIfAbsent(child, key -> new ArrayList<>()).add(parent);
				if ("equivalence".equals(row.get("origin"))) {
					derived.add(parent + ">" + child);
				}
			}

			// El nombre de cada clase se resuelve una vez y se ordena por el mapa.
			// Adentro del comparador, `getEntityLabel` —que recorre las anotaciones
			// de la entidad— se llamaria O(n log n) veces en vez de n: sobre las
			// 38.000 clases de go-basic son cientos de miles de recorridos.
			Map<String, String> name = new HashMap<>();
			for (String iri : alive) {
				name.put(iri, getEntityLabel(iri));
			}
			Comparator<String> byName = Comparator
					.comparing((String iri) -> name.getOrDefault(iri, iri),
							String.CASE_INSENSITIVE_ORDER)
					.thenComparing(Comparator.naturalOrder());
			for (List<String> childClasses : children.values()) {
				childClasses.sort(byName);
			}

			Set<String> orphans = new LinkedHashSet<>();
			for (String iri : alive) {
				if (!parents.containsKey(iri)) {
					orphans.add(iri);
				}
			}

			Set<String> reachable = new HashSet<>();
			Deque<String> pending = new ArrayDeque<>(orphans);
			while (!pending.isEmpty()) {
				String current = pending.pop();
				if (!reachable.add(current)) {
					continue;
				}
				pending.addAll(children.getOrDefault(current, Collections.emptyList()));
			}

			for (String iri : alive) {
				if (orphans.contains(iri) || !reachable.contains(iri)) {
					roots.add(iri);
				}
			}
			roots.sort(byName);
		}

		toldHierarchy = new ToldHierarchy(children, roots, derived);
		toldHierarchyRevision = revision;
		return toldHierarchy;
	}

	/** Si el vinculo entra al arbol: las dos puntas vivas, y sin repetir el par. */
	private static boolean acceptsTreeEdge(Map<String, String> row, Set<String> alive,
			Set<String> seen) {
		String child = row.get("sub");
		String parent = row.get("super");
		if (child == null || parent == null || !alive.contains(child) || !alive.contains(parent)) {
			return false;
		}
		return seen.add(child + " " + parent);
	}

	/** Las clases del primer nivel del arbol. */
	synchronized List<String> getToldRootClasses() {
		return toldHierarchy().roots;
	}

	/** Las hijas directas de una clase en el arbol, ya ordenadas. */
	synchronized List<String> getToldSubclassesOf(String classIRI) {
		return toldHierarchy().children.getOrDefault(classIRI, Collections.emptyList());
	}

	/** Si esa hija cuelga de ese padre por su definicion y no por un axioma. */
	synchronized boolean isDerivedEdge(String parentIRI, String childIRI) {
		return toldHierarchy().derivedEdges.contains(parentIRI + ">" + childIRI);
	}

	/**
	 * Si la clase esta marcada con owl:deprecated.
	 *
	 * Lo consulta el arbol del grafo, que las saltea en todos los niveles y no
	 * solo en la raiz: filtrarlas arriba y mostrarlas abajo dejaba un arbol que
	 * se contradecia a si mismo.
	 */
	synchronized boolean isDeprecatedClass(String iri) {
		return ontology != null && iri != null && !iri.isBlank()
				&& isDeprecated(IRI.create(iri));
	}

	/** Si la entidad esta marcada con owl:deprecated. */
	private boolean isDeprecated(IRI iri) {
		for (OWLAnnotationAssertionAxiom axiom : annotationsInClosure(ontology, iri)) {
			if (axiom.isDeprecatedIRIAssertion()) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Una restriccion de clase con los dos extremos nombrados.
	 *
	 * `quantifier` es el conector Manchester ("some", "min 1", "value"): junto
	 * con la propiedad, es lo que distingue dos restricciones entre las mismas
	 * dos clases.
	 *
	 * La propiedad va por su IRI y no por su nombre: el indice se arma una vez
	 * por revision, y el nombre depende de quien mira. Lo pone el grafo al
	 * dibujar la arista, en el modo de cada uno.
	 */
	record Restriction(String subject, String property, String quantifier, String filler) {
	}

	/**
	 * Cuantos vecinos tiene `iri`, calculandolo solo la primera vez.
	 *
	 * El calculo lo trae quien llama porque la definicion de "vecino" vive en
	 * `GraphJson` —herencia, individuos, equivalencias, disyunciones y
	 * restricciones—; aca solo se guarda el resultado hasta la proxima edicion.
	 */
	synchronized int cachedNeighborCount(String iri, ToIntFunction<String> computed) {
		if (neighborCountsRevision != revision) {
			neighborCounts.clear();
			neighborCountsRevision = revision;
		}

		Integer saved = neighborCounts.get(iri);
		if (saved != null) {
			return saved;
		}

		int value = computed.applyAsInt(iri);
		neighborCounts.put(iri, value);
		return value;
	}

	/** Las restricciones que salen de una clase. */
	synchronized List<Restriction> getRestrictionsFrom(String classIri) {
		buildRestrictionIndex();
		return restrictionsBySubject.getOrDefault(classIri, List.of());
	}

	/** Las restricciones de otras clases que apuntan a esta. */
	synchronized List<Restriction> getRestrictionsTo(String classIri) {
		buildRestrictionIndex();
		return restrictionsByFiller.getOrDefault(classIri, List.of());
	}

	/**
	 * Las clases nombradas que aparecen dentro de una expresion compuesta de esta.
	 *
	 * De ahi sale su herencia cuando no esta escrita como un axioma suelto. Pasa
	 * en las dos formas compuestas: la definicion de una clase —`InterestingPizza
	 * EquivalentTo Pizza and (hasTopping min 3)`, que es de lejos la mas comun— y
	 * una condicion necesaria compuesta —`A SubClassOf B and (p some C)`—.
	 *
	 * No hay ningun `SubClassOf` que lo diga, pero tampoco hace falta razonar: se
	 * desprende de leer los operandos. El razonador estructural de la OWL API, que
	 * no razona nada, reporta lo mismo. Sin esto una clase definida quedaba sin
	 * una sola conexion en el grafo.
	 *
	 * Solo las anidadas: una superclase suelta ya la trae `getSuperclassesOf`.
	 */
	synchronized List<String> getSuperclassesInExpression(String classIri) {
		buildRestrictionIndex();
		return superclassesInExpression.getOrDefault(classIri, List.of());
	}

	/**
	 * Los axiomas en los que participa una entidad, renderizados en Manchester.
	 *
	 * Va por el indice de referencias de la OWL API y no recorriendo todos los
	 * axiomas comparando firmas, que es lo que hace `getManchesterAxiomsForEntity`
	 * y que sobre go-basic significa medio millon de comparaciones por click.
	 * Devuelve JSON armado aca por el mismo motivo de siempre: una lista de Java
	 * por py4j es un viaje de red por elemento.
	 *
	 * @param limit corta el listado; una clase muy usada participa en miles.
	 * @param rendering como nombra las entidades quien mira.
	 */
	synchronized List<String> getEntityAxioms(String entityIri, int limit, EntityRendering rendering) {
		List<String> texts = new ArrayList<>();
		if (ontology == null || entityIri == null || entityIri.isBlank()) {
			return texts;
		}

		IRI iri = IRI.create(entityIri);
		Set<OWLAxiom> axioms = new LinkedHashSet<>();
		for (OWLEntity entity : entitiesAt(iri, Imports.EXCLUDED)) {
			axioms.addAll(ontology.getReferencingAxioms(entity));
		}

		List<OWLAxiom> sorted = new ArrayList<>();
		for (OWLAxiom axiom : axioms) {
			// Las declaraciones no dicen nada que el panel no muestre ya.
			if (axiom.getAxiomType() != AxiomType.DECLARATION) {
				sorted.add(axiom);
			}
		}
		// El orden se decide sobre el axioma y no sobre el texto: renderizar mil
		// para mostrar sesenta seria pagar por lo que se descarta.
		sorted.sort(Comparator.comparingInt(ProjectOntology::axiomRank)
				.thenComparing(Object::toString));

		for (OWLAxiom axiom : sorted) {
			texts.add(renderManchesterForDisplay(axiom, rendering));
			if (texts.size() >= limit) {
				break;
			}
		}

		return texts;
	}

	/**
	 * Que va primero en el panel de axiomas.
	 *
	 * Primero lo que define a la clase y despues el ruido, que es el orden en el
	 * que se lee una clase. Alfabeticamente, una Margherita de pizza mostraba sus
	 * cuatro primeras disyunciones y ninguna de las dos lineas que dicen que
	 * lleva tomate y mozzarella: tiene una treintena de disjointWith y un punado
	 * de axiomas que dicen algo.
	 */
	static int axiomRank(OWLAxiom axiom) {
		AxiomType<?> type = axiom.getAxiomType();
		if (type == AxiomType.EQUIVALENT_CLASSES) {
			return 0;
		}
		if (type == AxiomType.SUBCLASS_OF) {
			return 1;
		}
		if (type == AxiomType.DISJOINT_CLASSES) {
			return 3;
		}
		return 2;
	}

	/** Las clases en cuya expresion aparece esta. El otro sentido del anterior. */
	synchronized List<String> getSubclassesInExpression(String classIri) {
		buildRestrictionIndex();
		return subclassesInExpression.getOrDefault(classIri, List.of());
	}

	/** Arma los dos indices de restricciones, si la revision los invalido. */
	private void buildRestrictionIndex() {
		if (restrictionsBySubject != null && restrictionsRevision == revision) {
			return;
		}

		Map<String, List<Restriction>> bySubject = new HashMap<>();
		Map<String, List<Restriction>> byFiller = new HashMap<>();
		Map<String, Set<String>> kinds = new HashMap<>();
		Map<String, Set<String>> defined = new HashMap<>();

		if (ontology != null) {
			for (OWLSubClassOfAxiom axiom : ontology.getAxioms(AxiomType.SUBCLASS_OF)) {
				if (!axiom.getSubClass().isOWLClass()) {
					continue;
				}
				collectRestrictions(axiom.getSubClass().asOWLClass().getIRI().toString(),
						axiom.getSuperClass(), false, bySubject, byFiller, kinds, defined);
			}

			// Las equivalencias son donde viven las definiciones: una Margherita
			// se define como Pizza and hasTopping some Mozzarella, y esa es la
			// relacion que uno viene a mirar.
			for (OWLEquivalentClassesAxiom axiom
					: ontology.getAxioms(AxiomType.EQUIVALENT_CLASSES)) {
				for (OWLClass named : axiom.getNamedClasses()) {
					for (OWLClassExpression expression : axiom.getClassExpressions()) {
						if (expression.isOWLClass()) {
							continue;
						}
						collectRestrictions(named.getIRI().toString(), expression,
								false, bySubject, byFiller, kinds, defined);
					}
				}
			}
		}

		// Orden estable: expandir por tramos usa la posicion en la lista como
		// cursor, asi que dos pedidos consecutivos no pueden verla distinta. Por
		// IRI y no por nombre: el nombre depende de quien mira, y el cursor de un
		// tramo no puede cambiar porque alguien cambio "Mostrar como".
		for (List<Restriction> list : bySubject.values()) {
			list.sort(Comparator.comparing(Restriction::property)
					.thenComparing(Restriction::quantifier)
					.thenComparing(Restriction::filler));
		}
		for (List<Restriction> list : byFiller.values()) {
			list.sort(Comparator.comparing(Restriction::property)
					.thenComparing(Restriction::quantifier)
					.thenComparing(Restriction::subject));
		}

		superclassesInExpression = sortedLists(kinds);
		subclassesInExpression = sortedLists(defined);
		restrictionsBySubject = bySubject;
		restrictionsByFiller = byFiller;
		restrictionsRevision = revision;
	}

	/**
	 * Recoge las restricciones de una expresion, entrando solo en intersecciones.
	 *
	 * En una interseccion cada operando vale por si mismo, asi que `A and (p some
	 * B)` dice de A lo mismo que si la restriccion estuviera suelta. En una union
	 * o una negacion no: dibujar una arista por `not (p some B)` afirmaria justo
	 * lo contrario de lo que el axioma dice.
	 *
	 * Los operandos que son clases nombradas se anotan aparte: en `A EquivalentTo
	 * B and (p some C)`, ese B es de lo que A es un tipo. Vale igual dentro de un
	 * `SubClassOf`, que no es una definicion sino una condicion necesaria.
	 *
	 * @param nested si la expresion viene de adentro de una interseccion. Una
	 *        superclase suelta no se anota: ya la trae `getSuperclassesOf`.
	 */
	private void collectRestrictions(String subject, OWLClassExpression expression,
			boolean nested, Map<String, List<Restriction>> bySubject,
			Map<String, List<Restriction>> byFiller,
			Map<String, Set<String>> kinds, Map<String, Set<String>> defined) {
		if (expression instanceof OWLObjectIntersectionOf) {
			for (OWLClassExpression operand
					: ((OWLObjectIntersectionOf) expression).getOperands()) {
				collectRestrictions(subject, operand, true, bySubject, byFiller,
						kinds, defined);
			}
			return;
		}

		if (expression.isOWLClass()) {
			OWLClass named = expression.asOWLClass();
			String iri = named.getIRI().toString();
			if (nested && !named.isOWLThing() && !named.isOWLNothing()
					&& !iri.equals(subject)) {
				kinds.computeIfAbsent(subject, key -> new LinkedHashSet<>()).add(iri);
				defined.computeIfAbsent(iri, key -> new LinkedHashSet<>()).add(subject);
			}
			return;
		}

		Restriction restriction = asRestriction(subject, expression);
		if (restriction == null) {
			return;
		}
		bySubject.computeIfAbsent(restriction.subject(), key -> new ArrayList<>())
				.add(restriction);
		byFiller.computeIfAbsent(restriction.filler(), key -> new ArrayList<>())
				.add(restriction);
	}

	/** Pasa los conjuntos a listas ordenadas, para que el cursor no se mueva. */
	private static Map<String, List<String>> sortedLists(Map<String, Set<String>> source) {
		Map<String, List<String>> target = new HashMap<>();
		for (Map.Entry<String, Set<String>> entry : source.entrySet()) {
			List<String> list = new ArrayList<>(entry.getValue());
			Collections.sort(list);
			target.put(entry.getKey(), list);
		}
		return target;
	}

	/**
	 * La restriccion como par propiedad/relleno, o null si no se puede dibujar.
	 *
	 * Quedan afuera las que tienen la propiedad anonima (una inversa escrita en
	 * linea) o el relleno anonimo (otra expresion adentro): no hay un nodo del
	 * otro lado al que llevar la arista.
	 */
	private Restriction asRestriction(String subject, OWLClassExpression expression) {
		if (expression instanceof OWLQuantifiedObjectRestriction) {
			OWLQuantifiedObjectRestriction restriction =
					(OWLQuantifiedObjectRestriction) expression;
			if (restriction.getProperty().isAnonymous()
					|| !restriction.getFiller().isOWLClass()) {
				return null;
			}
			IRI propertyIri = restriction.getProperty().asOWLObjectProperty().getIRI();
			return new Restriction(subject, propertyIri.toString(), quantifier(expression),
					restriction.getFiller().asOWLClass().getIRI().toString());
		}

		if (expression instanceof OWLObjectHasValue) {
			OWLObjectHasValue hasValue = (OWLObjectHasValue) expression;
			if (hasValue.getProperty().isAnonymous() || !hasValue.getFiller().isNamed()) {
				return null;
			}
			IRI propertyIri = hasValue.getProperty().asOWLObjectProperty().getIRI();
			return new Restriction(subject, propertyIri.toString(), "value",
					hasValue.getFiller().asOWLNamedIndividual().getIRI().toString());
		}

		return null;
	}

	/** El conector Manchester de la restriccion: "some", "only", "min 2"... */
	private static String quantifier(OWLClassExpression expression) {
		if (expression instanceof OWLObjectSomeValuesFrom) {
			return "some";
		}
		if (expression instanceof OWLObjectAllValuesFrom) {
			return "only";
		}
		if (expression instanceof OWLObjectMinCardinality) {
			return "min " + ((OWLObjectMinCardinality) expression).getCardinality();
		}
		if (expression instanceof OWLObjectMaxCardinality) {
			return "max " + ((OWLObjectMaxCardinality) expression).getCardinality();
		}
		if (expression instanceof OWLObjectExactCardinality) {
			return "exactly " + ((OWLObjectExactCardinality) expression).getCardinality();
		}
		return "";
	}

	/** Obtiene las subclases directas de una clase. */
	public synchronized List<String> getSubclassesOf(String classIRI) {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		for (OWLSubClassOfAxiom axiom : inClosure(ontology, current -> current.getSubClassAxiomsForSuperClass(owlClass))) {
			if (axiom.getSubClass().isOWLClass()) {
				result.add(axiom.getSubClass().asOWLClass().getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/** Obtiene las superclases directas de una clase. */
	public synchronized List<String> getSuperclassesOf(String classIRI) {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		for (OWLSubClassOfAxiom axiom : inClosure(ontology, current -> current.getSubClassAxiomsForSubClass(owlClass))) {
			if (axiom.getSuperClass().isOWLClass()) {
				result.add(axiom.getSuperClass().asOWLClass().getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Las superclases con nombre que solo afirma un import.
	 *
	 * El panel las muestra con las demas pero sin ofrecer quitarlas: el
	 * axioma vive en otro archivo.
	 *
	 * @param classIRI la clase.
	 * @return las IRIs de esas superclases.
	 */
	public synchronized List<String> getImportedSuperclassesOf(String classIRI) {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		for (OWLSubClassOfAxiom axiom
				: inClosure(ontology, current -> current.getSubClassAxiomsForSubClass(owlClass))) {
			if (axiom.getSuperClass().isOWLClass() && !ontology.containsAxiom(axiom)) {
				result.add(axiom.getSuperClass().asOWLClass().getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/** Obtiene los individuos de una clase específica. */
	public synchronized List<String> getIndividualsOfClass(String classIRI) {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		for (OWLClassAssertionAxiom axiom : inClosure(ontology, current -> current.getClassAssertionAxioms(owlClass))) {
			if (axiom.getIndividual().isNamed()) {
				result.add(axiom.getIndividual().asOWLNamedIndividual().getIRI().toString());
			}
		}

		Collections.sort(result);
		return result;
	}

	/**
	 * Todos los dominios declarados de una propiedad.
	 *
	 * Todos y no el primero: en OWL una propiedad puede tener varios axiomas de
	 * dominio y valen todos a la vez —el dominio efectivo es la interseccion—.
	 * Devolviendo uno solo, el panel mostraba uno y escondia el resto, y como
	 * ademas solo ofrecia asignar cuando no habia ninguno, no habia forma de
	 * ver ni de tocar los otros.
	 *
	 * Un dominio anonimo —una union, una restriccion— se devuelve con su texto
	 * y no con una IRI. Se puede leer pero no quitar desde el panel, porque
	 * `removeObjectPropertyDomain` trabaja con clases con nombre; para eso esta
	 * la pestania de axiomas.
	 *
	 * @param propertyIRI la propiedad.
	 * @param kind `"data"` para una propiedad de datos, cualquier otra cosa
	 *     para una de objeto.
	 * @return las filas, cada una con `value` y si es `named`.
	 */
	public synchronized List<Map<String, Object>> getPropertyDomains(
			String propertyIRI, String kind) {
		List<Map<String, Object>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		// Del cierre: lo que dice un import tambien se ve, pero no se quita.
		for (OWLOntology current : ontology.getImportsClosure()) {
			int start = rows.size();
			OWLDataFactory factory = manager.getOWLDataFactory();
			if ("annotation".equals(kind)) {
				// El dominio de una de anotacion es una IRI y no una expresion:
				// OWL no razona con ellas, solo las documenta.
				OWLAnnotationProperty property =
						factory.getOWLAnnotationProperty(IRI.create(propertyIRI));
				for (OWLAnnotationPropertyDomainAxiom axiom
						: current.getAnnotationPropertyDomainAxioms(property)) {
					rows.add(boundRow(axiom.getDomain().toString(), true));
				}
			} else if ("data".equals(kind)) {
				OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
				for (OWLDataPropertyDomainAxiom axiom
						: current.getDataPropertyDomainAxioms(property)) {
					rows.add(classExpressionRow(axiom.getDomain()));
				}
			} else {
				OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
				for (OWLObjectPropertyDomainAxiom axiom
						: current.getObjectPropertyDomainAxioms(property)) {
					rows.add(classExpressionRow(axiom.getDomain()));
				}
			}
			markImported(rows, start, current);
		}

		sortByValue(rows);
		return rows;
	}

	/**
	 * Todos los rangos declarados de una propiedad.
	 *
	 * En una de objeto son clases; en una de datos, tipos de dato. Igual que
	 * con el dominio, valen todos a la vez.
	 *
	 * @param propertyIRI la propiedad.
	 * @param kind `"data"` o una de objeto.
	 * @return las filas, cada una con `value` y si es `named`.
	 */
	public synchronized List<Map<String, Object>> getPropertyRanges(
			String propertyIRI, String kind) {
		List<Map<String, Object>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		// Del cierre: lo que dice un import tambien se ve, pero no se quita.
		for (OWLOntology current : ontology.getImportsClosure()) {
			int start = rows.size();
			OWLDataFactory factory = manager.getOWLDataFactory();
			if ("annotation".equals(kind)) {
				OWLAnnotationProperty property =
						factory.getOWLAnnotationProperty(IRI.create(propertyIRI));
				for (OWLAnnotationPropertyRangeAxiom axiom
						: current.getAnnotationPropertyRangeAxioms(property)) {
					rows.add(boundRow(axiom.getRange().toString(), true));
				}
			} else if ("data".equals(kind)) {
				OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
				for (OWLDataPropertyRangeAxiom axiom
						: current.getDataPropertyRangeAxioms(property)) {
					OWLDataRange range = axiom.getRange();
					// Un rango que no es un tipo de dato con nombre es una
					// enumeracion o un tipo con facetas: se lee, no se edita aca.
					rows.add(range.isOWLDatatype()
							? boundRow(range.asOWLDatatype().getIRI().toString(), true)
							: boundRow(range.toString(), false));
				}
			} else {
				OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
				for (OWLObjectPropertyRangeAxiom axiom
						: current.getObjectPropertyRangeAxioms(property)) {
					rows.add(classExpressionRow(axiom.getRange()));
				}
			}
			markImported(rows, start, current);
		}

		sortByValue(rows);
		return rows;
	}

	/** Una expresion de clase como fila: su IRI si tiene nombre, su texto si no. */
	private static Map<String, Object> classExpressionRow(OWLClassExpression expression) {
		return expression.isAnonymous()
				? boundRow(expression.toString(), false)
				: boundRow(expression.asOWLClass().getIRI().toString(), true);
	}

	/** Una fila de dominio o rango. `named` va como booleano y no como texto:
	 *  del otro lado se usa para decidir si se puede quitar. */
	private static Map<String, Object> boundRow(String value, boolean named) {
		Map<String, Object> row = new LinkedHashMap<>();
		row.put("value", value);
		row.put("named", named);
		// Por defecto se puede quitar si tiene nombre, que es el caso de un
		// dominio o un rango. Las relaciones entre propiedades lo pisan: una
		// disjuncion entre tres no se deshace sacandole una.
		row.put("removable", named);
		return row;
	}

	/**
	 * Marca como importadas las filas agregadas desde `start`, si salieron de un import.
	 *
	 * Se escribe solo en la ontologia activa: quitar un axioma que vive en
	 * otro archivo no tiene donde hacerse, y el panel no tiene que ofrecerlo.
	 *
	 * @param rows las filas del panel.
	 * @param start la primera fila que salio de `current`.
	 * @param current la ontologia del cierre de la que salieron.
	 */
	private void markImported(List<Map<String, Object>> rows, int start, OWLOntology current) {
		boolean imported = !current.equals(ontology);
		for (int i = start; i < rows.size(); i++) {
			rows.get(i).put("imported", imported);
			if (imported) {
				rows.get(i).put("removable", false);
			}
		}
	}

	/** Deja las filas en un orden estable: vienen de un Set sin orden. */
	private static void sortByValue(List<Map<String, Object>> rows) {
		rows.sort((a, b) -> String.valueOf(a.get("value"))
				.compareToIgnoreCase(String.valueOf(b.get("value"))));
	}

	/**
	 * Las propiedades con las que otra se relaciona, para el panel de detalle.
	 *
	 * Son las secciones que Protege muestra en la descripcion de una propiedad
	 * y que aca no estaban: de quien es subpropiedad, con cuales es
	 * equivalente, cual es su inversa y con cuales es disjunta. Los axiomas ya
	 * se podian escribir desde la pestania de axiomas; lo que faltaba era
	 * verlos y tocarlos donde se esta mirando la propiedad.
	 *
	 * Cada fila dice si se puede quitar desde el panel. Dos casos no se pueden:
	 * una expresion anonima -`inverse(p)` como superpropiedad- porque no tiene
	 * IRI con la cual nombrarla, y una disjuncion escrita entre tres o mas
	 * propiedades, porque sacar una sola de ahi no es quitar el axioma sino
	 * reescribirlo. Las dos se muestran igual: esconderlas seria mentir sobre
	 * lo que la ontologia dice.
	 *
	 * @param propertyIRI la propiedad que se esta mirando.
	 * @param kind `"data"` para una propiedad de datos, cualquier otra cosa
	 *     para una de objeto.
	 * @param relation `"super"`, `"equivalent"`, `"inverse"` o `"disjoint"`.
	 * @return las filas, con `value`, `named` y `removable`.
	 */
	public synchronized List<Map<String, Object>> getPropertyRelations(
			String propertyIRI, String kind, String relation) {
		List<Map<String, Object>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		// Del cierre: lo que dice un import tambien se ve, pero no se quita.
		for (OWLOntology current : ontology.getImportsClosure()) {
			int start = rows.size();
			OWLDataFactory factory = manager.getOWLDataFactory();
			if ("annotation".equals(kind)) {
				// Solo la jerarquia: OWL 2 no tiene equivalencia, inversa ni
				// disjuncion entre propiedades de anotacion.
				OWLAnnotationProperty property =
						factory.getOWLAnnotationProperty(IRI.create(propertyIRI));
				if ("super".equals(relation)) {
					for (OWLSubAnnotationPropertyOfAxiom axiom
							: current.getSubAnnotationPropertyOfAxioms(property)) {
						rows.add(boundRow(axiom.getSuperProperty().getIRI().toString(), true));
					}
				}
			} else if ("data".equals(kind)) {
				OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
				switch (relation) {
					case "super":
						for (OWLSubDataPropertyOfAxiom axiom
								: current.getDataSubPropertyAxiomsForSubProperty(property)) {
							rows.add(dataPropertyRow(axiom.getSuperProperty()));
						}
						break;
					case "equivalent":
						for (OWLEquivalentDataPropertiesAxiom axiom
								: current.getEquivalentDataPropertiesAxioms(property)) {
							addOtherDataProperties(rows, axiom.getProperties(), property, true);
						}
						break;
					case "disjoint":
						for (OWLDisjointDataPropertiesAxiom axiom
								: current.getDisjointDataPropertiesAxioms(property)) {
							addOtherDataProperties(rows, axiom.getProperties(), property,
									axiom.getProperties().size() == 2);
						}
						break;
					default:
						// OWL no tiene inversa de una propiedad de datos: su valor
						// es un literal, y un literal no apunta a nadie.
						break;
				}
			} else {
				OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
				switch (relation) {
					case "super":
						for (OWLSubObjectPropertyOfAxiom axiom
								: current.getObjectSubPropertyAxiomsForSubProperty(property)) {
							rows.add(objectPropertyRow(axiom.getSuperProperty()));
						}
						break;
					case "equivalent":
						for (OWLEquivalentObjectPropertiesAxiom axiom
								: current.getEquivalentObjectPropertiesAxioms(property)) {
							addOtherObjectProperties(rows, axiom.getProperties(), property, true);
						}
						break;
					case "inverse":
						for (OWLInverseObjectPropertiesAxiom axiom
								: current.getInverseObjectPropertyAxioms(property)) {
							addOtherObjectProperties(rows, axiom.getProperties(), property, true);
						}
						break;
					case "disjoint":
						for (OWLDisjointObjectPropertiesAxiom axiom
								: current.getDisjointObjectPropertiesAxioms(property)) {
							addOtherObjectProperties(rows, axiom.getProperties(), property,
									axiom.getProperties().size() == 2);
						}
						break;
					default:
						break;
				}
			}
			markImported(rows, start, current);
		}

		sortByValue(rows);
		return rows;
	}

	/** Las propiedades de un axioma menos la que se esta mirando. */
	private static void addOtherObjectProperties(List<Map<String, Object>> rows,
			Set<OWLObjectPropertyExpression> properties,
			OWLObjectProperty visited, boolean removable) {
		for (OWLObjectPropertyExpression other : properties) {
			if (other.equals(visited)) {
				continue;
			}
			Map<String, Object> row = objectPropertyRow(other);
			row.put("removable", removable && Boolean.TRUE.equals(row.get("named")));
			rows.add(row);
		}
	}

	/** Lo mismo para las de datos, que nunca son anonimas. */
	private static void addOtherDataProperties(List<Map<String, Object>> rows,
			Set<OWLDataPropertyExpression> properties,
			OWLDataProperty visited, boolean removable) {
		for (OWLDataPropertyExpression other : properties) {
			if (other.equals(visited)) {
				continue;
			}
			Map<String, Object> row = dataPropertyRow(other);
			row.put("removable", removable);
			rows.add(row);
		}
	}

	/** Una propiedad de objeto como fila. Puede ser anonima: `inverse(p)`. */
	private static Map<String, Object> objectPropertyRow(OWLObjectPropertyExpression expression) {
		return expression.isAnonymous()
				? boundRow(expression.toString(), false)
				: boundRow(expression.asOWLObjectProperty().getIRI().toString(), true);
	}

	/** Una propiedad de datos como fila. */
	private static Map<String, Object> dataPropertyRow(OWLDataPropertyExpression expression) {
		return boundRow(expression.asOWLDataProperty().getIRI().toString(), true);
	}

	/**
	 * Con que individuos es el mismo, o de cuales es distinto.
	 *
	 * Lo mismo que `getPropertyRelations` para las propiedades: los axiomas ya
	 * se escribian desde la pestania de axiomas, y faltaba verlos donde se
	 * esta mirando al individuo.
	 *
	 * Una declaracion escrita entre tres o mas no se ofrece quitar desde el
	 * panel. Es lo normal en "todos distintos": en pizza los cinco paises estan
	 * en un solo axioma, y sacar uno de ahi no es quitar el axioma sino
	 * reescribirlo. Se muestra igual, porque esconderla seria mentir sobre lo
	 * que la ontologia dice.
	 *
	 * @param individualIRI el individuo.
	 * @param relation `"same"` o `"different"`.
	 * @return las filas, con `value`, `named` y `removable`.
	 */
	public synchronized List<Map<String, Object>> getIndividualRelations(
			String individualIRI, String relation) {
		List<Map<String, Object>> rows = new ArrayList<>();
		if (ontology == null) {
			return rows;
		}

		OWLNamedIndividual individual =
				manager.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));
		// Del cierre: lo que dice un import tambien se ve, pero no se quita.
		for (OWLOntology current : ontology.getImportsClosure()) {
			int start = rows.size();
			java.util.Collection<? extends OWLNaryIndividualAxiom> axioms = "same".equals(relation)
					? current.getSameIndividualAxioms(individual)
					: current.getDifferentIndividualAxioms(individual);

			for (OWLNaryIndividualAxiom axiom : axioms) {
				boolean removable = axiom.getIndividuals().size() == 2;
				for (OWLIndividual other : axiom.getIndividuals()) {
					if (other.equals(individual)) {
						continue;
					}
					// Un individuo anonimo no tiene IRI con la cual nombrarlo ni
					// quitarlo: se muestra por su texto.
					Map<String, Object> row = other.isNamed()
							? boundRow(other.asOWLNamedIndividual().getIRI().toString(), true)
							: boundRow(other.toString(), false);
					row.put("removable", removable && other.isNamed());
					rows.add(row);
				}
			}
			markImported(rows, start, current);
		}

		sortByValue(rows);
		return rows;
	}

	/**
	 * Donde se usa una entidad: los axiomas de OTRAS entidades que la nombran.
	 *
	 * Es la vista "Usage" de Protege, y la que hace falta antes de borrar o
	 * renombrar: el borrado en cascada avisa de las subclases, pero no de que
	 * `MeatyPizza` tiene una restriccion que nombra a `MeatTopping`.
	 *
	 * Se dejan afuera los axiomas propios de la entidad —su marco, en la jerga
	 * de la OWL API: sus superclases, sus equivalencias, el dominio de una
	 * propiedad— porque ya estan en su panel. Tambien su declaracion y sus
	 * anotaciones, que son su descripcion y no un uso. Lo que queda es lo que
	 * no se ve mirandola a ella.
	 *
	 * Van agrupados por quien la usa, que es a donde hay que ir para cambiarlo.
	 * Un axioma sin una entidad duena —`A and B SubClassOf C`— va en un grupo
	 * con sujeto vacio.
	 *
	 * @param entityIRI la entidad.
	 * @param limit cuantos axiomas describir como mucho; el total va entero.
	 * @return el JSON con `total`, `truncated` y `groups`.
	 */
	public synchronized String getEntityUsageJson(String entityIRI, int limit) {
		Map<String, Object> payload = new LinkedHashMap<>();
		List<Map<String, Object>> groups = new ArrayList<>();
		payload.put("total", 0);
		payload.put("truncated", false);
		payload.put("groups", groups);
		if (ontology == null) {
			return OntologyJson.write(payload);
		}

		IRI iri = IRI.create(entityIRI);
		Set<OWLEntity> entities = entitiesAt(iri, Imports.EXCLUDED);

		// Lo que la nombra, menos lo propio.
		Set<OWLAxiom> own = new HashSet<>();
		Set<OWLAxiom> usages = new LinkedHashSet<>();
		for (OWLEntity entity : entities) {
			own.addAll(ownAxioms(entity));
			usages.addAll(ontology.getReferencingAxioms(entity));
		}
		// Las anotaciones de otras entidades que la apuntan —un rdfs:seeAlso—
		// la nombran por IRI y no como entidad, asi que no vienen arriba.
		for (OWLAnnotationAssertionAxiom annotation
				: ontology.getAxioms(AxiomType.ANNOTATION_ASSERTION)) {
			if (iri.equals(annotation.getValue()) && !iri.equals(annotation.getSubject())) {
				usages.add(annotation);
			}
		}
		usages.removeAll(own);

		// Un tipo de dato esta en cada literal de ese tipo: en pizza, cada
		// `rdfs:label "..."@en` es un rdf:langString, y los usos de ese tipo
		// salian 118 cuando la ontologia no lo nombra en ningun lado. Como en
		// Protege, cuenta solo el axioma que nombra el tipo: un rango, una
		// restriccion, una definicion.
		for (OWLEntity entity : entities) {
			if (entity.isOWLDatatype()) {
				usages.removeIf(axiom -> !mentionsOutsideLiterals(axiom, entity));
			}
		}

		// Orden estable: por duenio y despues por texto. Los axiomas vienen de
		// Sets sin orden, y dos pedidos seguidos tienen que decir lo mismo.
		List<OWLAxiom> sorted = new ArrayList<>(usages);
		sorted.sort(Comparator.comparing((OWLAxiom a) -> usageOwner(a, iri))
				.thenComparing(Object::toString));

		Map<String, List<Map<String, Object>>> byOwner = new LinkedHashMap<>();
		int described = 0;
		for (OWLAxiom axiom : sorted) {
			if (described >= limit) {
				break;
			}
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("typeId", describeAxiom(axiom).get("typeId"));
			row.put("manchesterIris",
					renderManchesterAxiomCompact(axiom).replaceAll("\\s+", " ").trim());
			byOwner.computeIfAbsent(usageOwner(axiom, iri), k -> new ArrayList<>()).add(row);
			described++;
		}

		for (Map.Entry<String, List<Map<String, Object>>> group : byOwner.entrySet()) {
			Map<String, Object> row = new LinkedHashMap<>();
			row.put("subject", group.getKey());
			row.put("kind", group.getKey().isEmpty() ? "" : entityTypeAt(group.getKey()));
			row.put("axioms", group.getValue());
			groups.add(row);
		}

		payload.put("total", usages.size());
		payload.put("truncated", usages.size() > described);
		return OntologyJson.write(payload);
	}

	/**
	 * Si un objeto nombra a la entidad en algun lado que no sea un literal.
	 *
	 * Se recorre por sus componentes y se saltea cada literal entero: el tipo
	 * de `"30"^^xsd:integer` no es una mencion de `xsd:integer`. Las
	 * anotaciones del axioma tambien se recorren, y sus literales tambien se
	 * saltean.
	 *
	 * @param object el axioma, o una parte de el.
	 * @param entity la buscada.
	 * @return si la nombra.
	 */
	private static boolean mentionsOutsideLiterals(Object object, OWLEntity entity) {
		if (object instanceof OWLLiteral) {
			return false;
		}
		if (object instanceof OWLEntity) {
			return object.equals(entity);
		}
		if (object instanceof org.semanticweb.owlapi.model.OWLObject owlObject) {
			return owlObject.components().anyMatch(part -> mentionsOutsideLiterals(part, entity));
		}
		if (object instanceof java.util.Collection<?> collection) {
			return collection.stream().anyMatch(part -> mentionsOutsideLiterals(part, entity));
		}
		if (object instanceof java.util.stream.Stream<?> elements) {
			return elements.anyMatch(part -> mentionsOutsideLiterals(part, entity));
		}
		return false;
	}

	/**
	 * El primer operando con nombre de un axioma entre varios, sin la usada.
	 *
	 * Solo los operandos de primer nivel: lo que esta adentro de una
	 * expresion no es de quien es el axioma. Ordenados por IRI para que dos
	 * pedidos seguidos digan lo mismo.
	 */
	private static String firstNamedOperand(
			java.util.Collection<? extends OWLObject> operands, IRI used) {
		return operands.stream()
				.filter(operand -> operand instanceof OWLEntity)
				.map(operand -> ((OWLEntity) operand).getIRI())
				.filter(iri -> !iri.equals(used))
				.map(IRI::toString)
				.sorted()
				.findFirst()
				.orElse("");
	}

	/**
	 * Los axiomas que son de la entidad: su marco, su declaracion y sus
	 * anotaciones. Es lo que se ve en su panel.
	 */
	private Set<OWLAxiom> ownAxioms(OWLEntity entity) {
		Set<OWLAxiom> own = new HashSet<>();
		if (entity.isOWLClass()) {
			own.addAll(ontology.getAxioms(entity.asOWLClass()));
		} else if (entity.isOWLObjectProperty()) {
			own.addAll(ontology.getAxioms(entity.asOWLObjectProperty()));
		} else if (entity.isOWLDataProperty()) {
			own.addAll(ontology.getAxioms(entity.asOWLDataProperty()));
		} else if (entity.isOWLNamedIndividual()) {
			own.addAll(ontology.getAxioms(entity.asOWLNamedIndividual()));
		} else if (entity.isOWLAnnotationProperty()) {
			own.addAll(ontology.getAxioms(entity.asOWLAnnotationProperty()));
		}
		own.addAll(ontology.getDeclarationAxioms(entity));
		own.addAll(ontology.getAnnotationAssertionAxioms(entity.getIRI()));
		return own;
	}

	/**
	 * De que entidad es un axioma que usa a otra: a donde hay que ir para
	 * cambiarlo.
	 *
	 * El sujeto de la oracion: la subclase de un SubClassOf, el individuo de
	 * una asercion, la propiedad de un dominio. En un axioma entre varios
	 * —equivalentes, disjuntas— el operando con nombre que no sea la entidad
	 * usada, y nunca algo que aparece adentro de una expresion: en
	 * `Country EquivalentTo DomainConcept and {America, Italy}` la duenia es
	 * Country y no America, aunque America tambien tenga nombre. Vacio si no
	 * hay ninguno, como en `A and B SubClassOf C`.
	 *
	 * @param axiom el axioma que la usa.
	 * @param used la IRI de la entidad usada, que nunca es la duenia.
	 * @return la IRI de la duenia, o vacio.
	 */
	private static String usageOwner(OWLAxiom axiom, IRI used) {
		OWLObject subject = null;
		if (axiom instanceof OWLSubClassOfAxiom sub) {
			// Un axioma general —la subclase es una expresion— no es de nadie:
			// atribuirselo a una de las clases de la expresion seria arbitrario.
			if (sub.getSubClass().isAnonymous()) {
				return "";
			}
			subject = sub.getSubClass();
		} else if (axiom instanceof OWLClassAssertionAxiom assertion) {
			subject = assertion.getIndividual();
		} else if (axiom instanceof OWLPropertyAssertionAxiom<?, ?> assertion) {
			subject = assertion.getSubject();
		} else if (axiom instanceof OWLUnaryPropertyAxiom<?> unary) {
			// Dominio, rango y caracteristicas: son de la propiedad.
			subject = unary.getProperty();
		} else if (axiom instanceof OWLSubPropertyAxiom<?> subProperty) {
			subject = subProperty.getSubProperty();
		} else if (axiom instanceof OWLSubPropertyChainOfAxiom chain) {
			subject = chain.getSuperProperty();
		} else if (axiom instanceof OWLDisjointUnionAxiom union) {
			subject = union.getOWLClass();
		} else if (axiom instanceof OWLHasKeyAxiom key) {
			subject = key.getClassExpression();
		} else if (axiom instanceof org.semanticweb.owlapi.model.OWLDatatypeDefinitionAxiom definition) {
			// Es del tipo que define: el ultimo recurso de abajo solo mira
			// clases, individuos y propiedades, y lo dejaba sin duenio.
			subject = definition.getDatatype();
		} else if (axiom instanceof OWLNaryClassAxiom multiple) {
			return firstNamedOperand(multiple.getClassExpressions(), used);
		} else if (axiom instanceof OWLNaryPropertyAxiom<?> multiple) {
			return firstNamedOperand(multiple.getProperties(), used);
		} else if (axiom instanceof OWLNaryIndividualAxiom several) {
			return firstNamedOperand(several.getIndividuals(), used);
		} else if (axiom instanceof OWLAnnotationAssertionAxiom annotation) {
			return annotation.getSubject() instanceof IRI owner ? owner.toString() : "";
		}

		if (subject instanceof OWLEntity entity && !entity.getIRI().equals(used)) {
			return entity.getIRI().toString();
		}

		// Ultimo recurso, para un tipo de axioma que no se contempla arriba: el
		// primero con nombre de la firma que no sea la usada.
		return axiom.getSignature().stream()
				.filter(entity -> !entity.getIRI().equals(used))
				.filter(entity -> entity.isOWLClass() || entity.isOWLNamedIndividual()
						|| entity.isOWLObjectProperty() || entity.isOWLDataProperty())
				.filter(entity -> !entity.isBuiltIn())
				.map(entity -> entity.getIRI().toString())
				.sorted()
				.findFirst()
				.orElse("");
	}

	/**
	 * La identidad de un axioma sin sus anotaciones.
	 *
	 * Es la forma funcional del axioma pelado. Con anotaciones, la OWL API
	 * considera distintos a `SubClassOf(A B)` y al mismo anotado, asi que
	 * anotarlo le cambiaria la identidad a mitad de camino: la clave tiene que
	 * sobrevivir a la edicion que la usa.
	 *
	 * Estatica porque tambien la usa `OntologyJson` al armar las filas.
	 *
	 * @param ontology de donde se toman los prefijos del render.
	 * @param axiom el axioma.
	 * @return su clave, en una linea.
	 */
	static String axiomKey(OWLOntology ontology, OWLAxiom axiom) {
		StringWriter writer = new StringWriter();
		FunctionalSyntaxObjectRenderer renderer =
				new FunctionalSyntaxObjectRenderer(ontology, writer);
		renderer.setPrefixManager(new DefaultPrefixManager());
		axiom.getAxiomWithoutAnnotations().accept(renderer);
		return writer.toString().replaceAll("\\s+", " ").trim();
	}

	/**
	 * Los axiomas de una entidad que tienen esa clave.
	 *
	 * Se busca entre los que la nombran y sus anotaciones, que es donde puede
	 * estar cualquier fila que la pantalla muestre de ella. Normalmente es uno;
	 * pueden ser mas si el archivo trae el mismo axioma con y sin anotaciones,
	 * y en ese caso se ven como una sola fila y se tratan juntos.
	 */
	private List<OWLAxiom> axiomsByKey(String subjectIRI, String key) {
		IRI iri = IRI.create(subjectIRI);
		Set<OWLAxiom> candidates = new LinkedHashSet<>();
		for (OWLEntity entity : entitiesAt(iri, Imports.EXCLUDED)) {
			candidates.addAll(ontology.getReferencingAxioms(entity));
		}
		candidates.addAll(ontology.getAnnotationAssertionAxioms(iri));

		List<OWLAxiom> found = new ArrayList<>();
		for (OWLAxiom candidate : candidates) {
			if (key.equals(axiomKey(ontology, candidate))) {
				found.add(candidate);
			}
		}
		return found;
	}

	/**
	 * Las anotaciones de un axioma, en JSON.
	 *
	 * Es el boton `@` que Protege pone en cada fila: la procedencia de un
	 * SubClassOf, los `hasDbXref` de una definicion de OBO. Se conservaban al
	 * editar, pero no habia forma de verlas.
	 *
	 * @param subjectIRI la entidad en cuyo panel esta el axioma.
	 * @param axiomKey la clave del axioma, ver `axiomKey`.
	 * @return el JSON con `annotations`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String getAxiomAnnotationsJson(String subjectIRI, String axiomKey) {
		if (ontology == null) {
			return "ERROR:No hay ontologia cargada";
		}
		List<OWLAxiom> axioms = axiomsByKey(subjectIRI, axiomKey);
		if (axioms.isEmpty()) {
			return "ERROR:El axioma ya no esta en la ontologia";
		}

		List<Map<String, String>> rows = new ArrayList<>();
		Set<OWLAnnotation> seen = new HashSet<>();
		for (OWLAxiom axiom : axioms) {
			for (OWLAnnotation annotation : axiom.getAnnotations()) {
				if (seen.add(annotation)) {
					rows.add(OntologyJson.annotationRow("",
							annotation.getProperty().getIRI().toString(), annotation.getValue()));
				}
			}
		}
		rows.sort((a, b) -> (a.get("property") + a.get("value"))
				.compareTo(b.get("property") + b.get("value")));

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("annotations", rows);
		return OntologyJson.write(payload);
	}

	/**
	 * Reemplaza las anotaciones de un axioma por las de la lista.
	 *
	 * Una sola operacion para agregar, editar y quitar: la pantalla arma la
	 * lista nueva y esto la aplica de una vez, sacando el axioma viejo y
	 * poniendo el mismo con las anotaciones nuevas. Es atomico, y el diario lo
	 * ve como lo que es: salio un axioma y entro otro, distinguibles en la
	 * auditoria porque su forma canonica incluye las anotaciones.
	 *
	 * Las anotaciones que no cambian se reusan tal cual estaban, en vez de
	 * rearmarlas desde lo que manda la pantalla. Asi no se pierde lo que traen
	 * adentro —una anotacion puede tener las suyas— ni un valor que es una IRI
	 * y no un texto, que la pantalla recibe como texto.
	 *
	 * @param subjectIRI la entidad en cuyo panel esta el axioma.
	 * @param axiomKey la clave del axioma.
	 * @param annotationsJson la lista nueva: `[{property, value, lang, datatype}]`.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
	public synchronized String setAxiomAnnotations(String subjectIRI, String axiomKey,
			String annotationsJson) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			List<OWLAxiom> axioms = axiomsByKey(subjectIRI, axiomKey);
			if (axioms.isEmpty()) {
				return "ERROR:El axioma ya no esta en la ontologia";
			}

			// Las que ya estaban, por como las ve la pantalla, para reusarlas.
			Map<Map<String, String>, OWLAnnotation> existing = new HashMap<>();
			for (OWLAxiom axiom : axioms) {
				for (OWLAnnotation annotation : axiom.getAnnotations()) {
					existing.put(comparableRow(OntologyJson.annotationRow("",
							annotation.getProperty().getIRI().toString(),
							annotation.getValue())), annotation);
				}
			}

			OWLDataFactory factory = manager.getOWLDataFactory();
			List<Map<String, String>> requestedItems = new com.fasterxml.jackson.databind.ObjectMapper()
					.readValue(annotationsJson,
							new com.fasterxml.jackson.core.type.TypeReference<
									List<Map<String, String>>>() { });

			Set<OWLAnnotation> created = new LinkedHashSet<>();
			for (Map<String, String> requested : requestedItems) {
				String property = requested.getOrDefault("property", "").trim();
				String value = requested.getOrDefault("value", "");
				if (property.isEmpty() || value.trim().isEmpty()) {
					return "ERROR:Cada anotacion necesita una propiedad y un valor";
				}
				OWLAnnotation reused = existing.get(comparableRow(requested));
				created.add(reused != null
						? reused
						: factory.getOWLAnnotation(
								factory.getOWLAnnotationProperty(annotationPropertyIri(property)),
								literalOf(factory, value,
										requested.getOrDefault("lang", ""),
										requested.getOrDefault("datatype", ""))));
			}

			OWLAxiom coreExpression = axioms.get(0).getAxiomWithoutAnnotations();
			OWLAxiom newOne = coreExpression.getAnnotatedAxiom(created);

			List<OWLOntologyChange> changes = new ArrayList<>();
			for (OWLAxiom old : axioms) {
				changes.add(new RemoveAxiom(ontology, old));
			}
			changes.add(new AddAxiom(ontology, newOne));
			manager.applyChanges(changes);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Una fila de anotacion reducida a lo que la identifica. */
	private static Map<String, String> comparableRow(Map<String, String> row) {
		Map<String, String> key = new HashMap<>();
		key.put("property", row.getOrDefault("property", ""));
		key.put("value", row.getOrDefault("value", ""));
		key.put("lang", row.getOrDefault("lang", ""));
		key.put("datatype", row.getOrDefault("datatype", ""));
		return key;
	}

	/** Una IRI que termina en un identificador: base, prefijo y numero. */
	private static final java.util.regex.Pattern IRI_WITH_ID =
			java.util.regex.Pattern.compile("^(.*[/#])([A-Za-z][A-Za-z0-9]*_)?([0-9]+)$");

	/**
	 * Como nombra sus entidades esta ontologia, para sugerirlo al configurar.
	 *
	 * Mira las IRIs de las clases y busca el patron base + prefijo + numero
	 * mas frecuente. En go-basic sale `http://purl.obolibrary.org/obo` + `/` +
	 * `GO_` + 7 cifras. Si mas de la mitad de las clases lo siguen, la
	 * ontologia nombra por identificador; si no, por nombre, como pizza.
	 *
	 * Tambien sugiere el idioma de las etiquetas: el que mas usan. En GO las
	 * etiquetas no tienen idioma, y ponerle uno a las nuevas las haria
	 * distintas de las 38.000 que ya estan.
	 *
	 * Es solo una sugerencia: la politica la decide el equipo y la guarda
	 * Django. Deducirla sin decir nada podria elegir mal en una ontologia
	 * mezclada, y el error recien se veria despues de crear.
	 *
	 * @return el JSON con la politica sugerida —las mismas claves que guarda
	 *     Django— mas `matching` y `total`.
	 */
	public synchronized String suggestEntityNamingJson() {
		Map<String, Object> payload = new LinkedHashMap<>();
		if (ontology == null) {
			payload.put("mode", "name");
			return OntologyJson.write(payload);
		}

		Map<String, Integer> byPattern = new HashMap<>();
		Map<String, Map<Integer, Integer>> digitsByPattern = new HashMap<>();
		int total = 0;
		for (OWLClass owlClass : ontology.getClassesInSignature()) {
			if (owlClass.isBuiltIn()) {
				continue;
			}
			total++;
			java.util.regex.Matcher parts = IRI_WITH_ID.matcher(owlClass.getIRI().toString());
			if (parts.matches()) {
				String key = parts.group(1) + "\u0000" + (parts.group(2) == null ? "" : parts.group(2));
				byPattern.merge(key, 1, Integer::sum);
				digitsByPattern.computeIfAbsent(key, k -> new HashMap<>())
						.merge(parts.group(3).length(), 1, Integer::sum);
			}
		}

		String best = byPattern.entrySet().stream()
				.max(Map.Entry.comparingByValue())
				.map(Map.Entry::getKey)
				.orElse(null);
		int matching = best == null ? 0 : byPattern.get(best);

		payload.put("id_kind", "numeric");
		payload.put("id_suffix", "");
		payload.put("label_property", "");
		if (best != null && total > 0 && matching * 2 > total) {
			String[] parts = best.split("\u0000", -1);
			int digits = digitsByPattern.get(best).entrySet().stream()
					.max(Map.Entry.comparingByValue())
					.map(Map.Entry::getKey)
					.orElse(7);
			// La base con su separador aparte, como se configura: el patron
			// siempre termina en / o #.
			String base = parts[0];
			payload.put("mode", "id");
			payload.put("iri_start", "specified");
			payload.put("iri_base", base.substring(0, base.length() - 1));
			payload.put("separator", base.substring(base.length() - 1));
			payload.put("id_prefix", parts[1]);
			payload.put("id_digits", digits);
		} else {
			String iri = ontology.getOntologyID().getOntologyIRI().map(IRI::toString).orElse("");
			payload.put("mode", "name");
			payload.put("iri_start", "ontology");
			payload.put("iri_base", "");
			payload.put("separator", iri.endsWith("/") ? "/" : "#");
			payload.put("id_prefix", "");
			payload.put("id_digits", 7);
		}
		payload.put("label_lang", mostUsedLabelLanguage());
		payload.put("matching", matching);
		payload.put("total", total);
		return OntologyJson.write(payload);
	}

	/** El idioma que mas usan las etiquetas de las clases; vacio si no llevan. */
	private String mostUsedLabelLanguage() {
		Map<String, Integer> byLanguage = new HashMap<>();
		IRI label = manager.getOWLDataFactory().getRDFSLabel().getIRI();
		for (OWLAnnotationAssertionAxiom axiom : ontology.getAxioms(AxiomType.ANNOTATION_ASSERTION)) {
			if (axiom.getProperty().getIRI().equals(label)
					&& axiom.getValue().asLiteral().isPresent()) {
				String language = axiom.getValue().asLiteral().get().getLang();
				byLanguage.merge(language == null ? "" : language, 1, Integer::sum);
			}
		}
		return byLanguage.entrySet().stream()
				.max(Map.Entry.comparingByValue())
				.map(Map.Entry::getKey)
				.orElse("");
	}

	/**
	 * Como se arma la IRI de una entidad nueva: lo que se configura en la
	 * ficha, con los mismos pasos que la pestania "New entities" de Protege.
	 *
	 * La IRI es inicio + separador + final. El inicio es la IRI de la
	 * ontologia o una escrita a mano; el final, el nombre que se escribe o un
	 * identificador generado —prefijo, numero o UUID, sufijo—.
	 */
	private static final class NamingPolicy {
		/** `name`: termina con el nombre escrito; `id`: con un identificador. */
		String mode = "name";
		/** `ontology` o `specified`. */
		String iriStart = "ontology";
		/** La IRI escrita, cuando el inicio es `specified`. */
		String base = "";
		/** `#`, `/`, `:`, o vacio para decidirlo por el inicio. */
		String separator = "";
		/** `numeric` o `uuid`. */
		String idKind = "numeric";
		String idPrefix = "";
		String idSuffix = "";
		int digitCount = 7;
		long rangeFrom;
		long rangeTo;
		/** La propiedad de la etiqueta; vacia es `rdfs:label`. */
		String labelProperty = "";
		String language = "";
		/** El primer y el ultimo numero entregados por cada clave de contador, que guarda Django. */
		Map<String, long[]> issued = new HashMap<>();
	}

	/**
	 * Lee la politica que manda Django.
	 *
	 * Como JSON y no como argumentos sueltos: son once datos, y en fila por
	 * el puente con Python cualquier cambio corria todas las posiciones.
	 *
	 * @param json la politica, con las claves con las que la guarda Django.
	 * @return la politica.
	 */
	private static NamingPolicy readPolicy(String json) throws java.io.IOException {
		Map<String, Object> data = new com.fasterxml.jackson.databind.ObjectMapper().readValue(
				json == null || json.isBlank() ? "{}" : json,
				new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() { });
		NamingPolicy policy = new NamingPolicy();
		policy.mode = stringField(data, "mode", "name");
		policy.iriStart = stringField(data, "iri_start", "ontology");
		policy.base = stringField(data, "iri_base", "");
		policy.separator = stringField(data, "separator", "");
		policy.idKind = stringField(data, "id_kind", "numeric");
		policy.idPrefix = stringField(data, "id_prefix", "");
		policy.idSuffix = stringField(data, "id_suffix", "");
		String digits = stringField(data, "id_digits", "7");
		policy.digitCount = digits.isEmpty() ? 0 : Integer.parseInt(digits);
		policy.rangeFrom = parseRangeNumber(stringField(data, "range_start", ""));
		policy.rangeTo = parseRangeNumber(stringField(data, "range_end", ""));
		policy.labelProperty = stringField(data, "label_property", "");
		policy.language = stringField(data, "label_lang", "");
		if (data.get("issued_ids") instanceof Map<?, ?> issued) {
			for (Map.Entry<?, ?> entry : issued.entrySet()) {
				if (entry.getValue() instanceof List<?> span && span.size() == 2) {
					policy.issued.put(String.valueOf(entry.getKey()), new long[] {
							Long.parseLong(String.valueOf(span.get(0)).trim()),
							Long.parseLong(String.valueOf(span.get(1)).trim())});
				}
			}
		}
		return policy;
	}

	/** Un dato de la politica como texto, sin espacios alrededor. */
	private static String stringField(Map<String, Object> data, String key, String fallback) {
		Object value = data.get(key);
		return value == null ? fallback : value.toString().trim();
	}

	/**
	 * Inicio + separador: todo lo que va antes del nombre o del identificador.
	 *
	 * El inicio pierde el separador con el que termine y lleva el elegido: una
	 * IRI de ontologia `…/pizza.owl#` con `/` queda `…/pizza.owl/`, no
	 * `…/pizza.owl#/`. Sin separador elegido se respeta el del inicio, y si
	 * no tiene, `#`: es como se nombraba antes de poder configurarlo.
	 *
	 * @return el espacio de nombres, o un texto que empieza con `ERROR:`.
	 */
	private String policyNamespace(NamingPolicy policy) {
		String start;
		if ("specified".equals(policy.iriStart)) {
			start = policy.base;
			if (!isAbsoluteIri(start)) {
				return "ERROR:La IRI especificada tiene que ser absoluta, como http://ejemplo.org/onto";
			}
		} else if ("ontology".equals(policy.iriStart)) {
			start = getEntityIriStart();
		} else {
			return "ERROR:Inicio desconocido: " + policy.iriStart;
		}

		String separator = policy.separator;
		if (separator.isEmpty()) {
			return start.endsWith("#") || start.endsWith("/") || start.endsWith(":")
					? start
					: start + "#";
		}
		if (!separator.equals("#") && !separator.equals("/") && !separator.equals(":")) {
			return "ERROR:El separador tiene que ser #, / o :";
		}
		if (start.endsWith("#") || start.endsWith("/") || start.endsWith(":")) {
			start = start.substring(0, start.length() - 1);
		}
		return start + separator;
	}

	/** Un error si la parte del identificador no sirve, o null. */
	private static String validateIdentifier(NamingPolicy policy) {
		if (!"numeric".equals(policy.idKind) && !"uuid".equals(policy.idKind)) {
			return "ERROR:Tipo de identificador desconocido: " + policy.idKind;
		}
		if (!policy.idPrefix.matches("[A-Za-z0-9_.-]*")) {
			return "ERROR:El prefijo solo puede tener letras, numeros, _, - o .";
		}
		if (!policy.idSuffix.matches("[A-Za-z0-9_.-]*")) {
			return "ERROR:El sufijo solo puede tener letras, numeros, _, - o .";
		}
		if ("numeric".equals(policy.idKind)) {
			if (policy.digitCount < 1 || policy.digitCount > 12) {
				return "ERROR:La cantidad de cifras tiene que estar entre 1 y 12";
			}
			return validateRange(policy.rangeFrom, policy.rangeTo);
		}
		return null;
	}

	/**
	 * Una IRI generada, con lo que Django necesita para no volver a darla.
	 *
	 * @param iri la IRI.
	 * @param counterKey la clave del contador; vacia con UUID.
	 * @param number el numero que se uso; 0 con UUID.
	 */
	private record IssuedIri(String iri, String counterKey, long number) { }

	/**
	 * La clave con la que Django guarda los numeros entregados de una serie.
	 *
	 * Lleva todo lo que distingue a una serie: el inicio con el prefijo, el
	 * sufijo y el rango. Dentro de una serie cada numero es mayor que el
	 * anterior, asi que alcanza con guardar el primero y el ultimo para saber
	 * que tramo pudo usarse. El rango entra en la clave para que eso se
	 * cumpla: volver a un rango mas bajo despues de usar otro rompia el orden.
	 *
	 * `|` separa las partes porque no puede ir en una IRI sin escapar, y el
	 * prefijo y el sufijo solo admiten letras, numeros, `_`, `-` y `.`.
	 */
	private static String counterKey(String begin, NamingPolicy policy) {
		return begin + "|" + policy.idSuffix + "|"
				+ (policy.rangeFrom > 0 ? policy.rangeFrom : "") + "-"
				+ (policy.rangeTo > 0 ? policy.rangeTo : "");
	}

	/**
	 * El mayor numero ya entregado que cae en el rango actual.
	 *
	 * Mira todas las series con este inicio y sufijo, no solo la del rango
	 * actual: lo entregado con otro rango, o sin rango, puede caer adentro de
	 * este. De cada serie cuenta el tramo entre su primer y su ultimo numero.
	 * Contar desde el comienzo de su rango daba por agotado un rango propio
	 * solo porque antes se habia creado sin rango, con numeros mas altos.
	 *
	 * @return el mayor, o 0 si ninguno cae en el rango.
	 */
	private static long largestIssued(String begin, NamingPolicy policy) {
		String series = begin + "|" + policy.idSuffix + "|";
		long start = policy.rangeFrom;
		long end = policy.rangeTo > 0 ? policy.rangeTo : Long.MAX_VALUE;
		long largest = 0;
		for (Map.Entry<String, long[]> entry : policy.issued.entrySet()) {
			if (!entry.getKey().startsWith(series)) {
				continue;
			}
			long low = Math.max(entry.getValue()[0], start);
			long high = Math.min(entry.getValue()[1], end);
			if (low <= high) {
				largest = Math.max(largest, high);
			}
		}
		return largest;
	}

	/**
	 * El siguiente identificador libre.
	 *
	 * Es uno mas que el mayor entre tres: el ultimo entregado, que guarda
	 * Django; el mayor que hay en la ontologia y en sus imports; y el anterior
	 * al comienzo del rango. Mirar solo la ontologia, como se hacia, devolvia
	 * el numero de una entidad borrada, y quien tuviera guardada la IRI vieja
	 * pasaba a apuntar a otra cosa. Un numero entregado en una sesion que
	 * despues se descarta queda salteado, como en OBO.
	 *
	 * Con rango, el mayor se busca solo adentro. En OBO cada editor tiene un
	 * rango asignado —el archivo *-idranges.owl de cada ontologia— para que
	 * dos personas no generen el mismo numero por separado. Sin rango, en
	 * go-basic el mayor es GO_7770088, que esta en el rango de otro: el
	 * siguiente caeria ahi.
	 *
	 * UUID: uno al azar, que no choca con nada sin tener que mirar.
	 *
	 * @param namespace el inicio y el separador ya resueltos.
	 * @return la IRI, con su clave de contador y su numero.
	 * @throws IllegalStateException si el rango se agoto.
	 */
	private IssuedIri nextIri(String namespace, NamingPolicy policy) {
		String begin = namespace + policy.idPrefix;
		String suffix = policy.idSuffix;
		if ("uuid".equals(policy.idKind)) {
			return new IssuedIri(begin + java.util.UUID.randomUUID() + suffix, "", 0);
		}

		long start = policy.rangeFrom;
		long end = policy.rangeTo;
		long largest = Math.max(start > 0 ? start - 1 : 0, largestIssued(begin, policy));
		// Con los imports: un numero que ya usa una ontologia importada tambien
		// esta tomado.
		for (OWLEntity entity : ontology.getSignature(Imports.INCLUDED)) {
			String iri = entity.getIRI().toString();
			if (!iri.startsWith(begin) || !iri.endsWith(suffix)
					|| iri.length() < begin.length() + suffix.length()) {
				continue;
			}
			String rest = iri.substring(begin.length(), iri.length() - suffix.length());
			if (!rest.isEmpty() && rest.length() <= 18
					&& rest.chars().allMatch(Character::isDigit)) {
				long number = Long.parseLong(rest);
				boolean inRange = (start == 0 || number >= start) && (end == 0 || number <= end);
				if (inRange) {
					largest = Math.max(largest, number);
				}
			}
		}

		long number = largest + 1;
		String candidate = begin + zeroPadded(number, policy.digitCount) + suffix;
		// Por si algo ocupa la IRI sin estar en la firma como se espera —una
		// IRI que solo tiene anotaciones—: se avanza hasta una libre en vez de
		// pisar nada.
		while (iriTaken(IRI.create(candidate))) {
			number++;
			candidate = begin + zeroPadded(number, policy.digitCount) + suffix;
		}
		if (end > 0 && number > end) {
			throw new IllegalStateException(
					"Se agoto el rango de identificadores: el ultimo es " + end);
		}
		return new IssuedIri(candidate, counterKey(begin, policy), number);
	}

	/** Si la IRI ya nombra algo, aca o en un import, o tiene anotaciones. */
	private boolean iriTaken(IRI iri) {
		if (!entitiesAt(iri, Imports.INCLUDED).isEmpty()) {
			return true;
		}
		return ontology.importsClosure()
				.anyMatch(each -> !each.getAnnotationAssertionAxioms(iri).isEmpty());
	}

	/** El numero con ceros a la izquierda hasta las cifras pedidas. */
	private static String zeroPadded(long number, int digits) {
		String text = Long.toString(number);
		return text.length() >= digits ? text : "0".repeat(digits - text.length()) + text;
	}

	/** Un numero de rango que viene como texto: vacio es sin rango. */
	private static long parseRangeNumber(String text) {
		return text == null || text.isBlank() ? 0 : Long.parseLong(text.trim());
	}

	/** Un error si el rango no sirve, o null. */
	private static String validateRange(long start, long end) {
		if (start < 0 || end < 0) {
			return "ERROR:El rango no puede tener numeros negativos";
		}
		if (start > 0 && end > 0 && start > end) {
			return "ERROR:El rango empieza despues de donde termina";
		}
		return null;
	}

	/**
	 * Como quedaria la IRI de la proxima entidad con esa politica, sin crearla.
	 *
	 * Para el configurador: ver el resultado antes de guardar es lo que evita
	 * descubrir una base mal escrita despues de crear. Tambien valida: Django
	 * lo llama antes de guardar una politica, con las mismas reglas con las
	 * que despues se crea.
	 *
	 * @param policyJson la politica, como la guarda Django.
	 * @return el JSON con `namespace` y, si termina con un identificador,
	 *     `iri` —con UUID, uno de ejemplo— y `counter_key`; o un texto que
	 *     empieza con `ERROR:`.
	 */
	public synchronized String peekNextEntityIri(String policyJson) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			NamingPolicy policy = readPolicy(policyJson);
			String namespace = policyNamespace(policy);
			if (namespace.startsWith("ERROR:")) {
				return namespace;
			}
			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("namespace", namespace);
			if ("id".equals(policy.mode)) {
				String error = validateIdentifier(policy);
				if (error != null) {
					return error;
				}
				IssuedIri next = nextIri(namespace, policy);
				payload.put("iri", next.iri());
				payload.put("counter_key", next.counterKey());
			}
			return OntologyJson.write(payload);
		} catch (NumberFormatException exception) {
			return "ERROR:Las cifras y el rango tienen que ser numeros enteros";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Crea una entidad con el siguiente identificador libre y su etiqueta.
	 *
	 * Es como se crea un termino en una ontologia OBO: la IRI es un codigo
	 * permanente —`GO_0099999`— y el nombre va en la etiqueta, donde se puede
	 * corregir sin tocar la identidad.
	 *
	 * Todo en un solo cambio y bajo el candado del gateway: el numero se elige
	 * y se ocupa sin que otra alta pueda tomar el mismo en el medio, y la
	 * entidad no puede quedar creada sin su etiqueta.
	 *
	 * @param kind `class`, `object`, `data`, `annotation` o `individual`.
	 * @param policyJson la politica del proyecto, como la guarda Django.
	 * @param label el nombre, con espacios si hace falta.
	 * @return el JSON con `iri`, `counter_key` y `number` —lo que Django
	 *     guarda para no volver a dar ese numero—, o un texto que empieza con
	 *     `ERROR:`.
	 */
	public synchronized String createEntityWithId(String kind, String policyJson, String label) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			NamingPolicy policy = readPolicy(policyJson);
			String namespace = policyNamespace(policy);
			if (namespace.startsWith("ERROR:")) {
				return namespace;
			}
			String error = validateIdentifier(policy);
			if (error != null) {
				return error;
			}
			if (label == null || label.isBlank()) {
				return "ERROR:Falta la etiqueta";
			}

			IssuedIri next = nextIri(namespace, policy);
			String iri = next.iri();
			OWLDataFactory factory = manager.getOWLDataFactory();
			IRI created = IRI.create(iri);
			OWLEntity entity;
			switch (kind) {
				case "class":
					entity = factory.getOWLClass(created);
					break;
				case "object":
					entity = factory.getOWLObjectProperty(created);
					break;
				case "data":
					entity = factory.getOWLDataProperty(created);
					break;
				case "individual":
					entity = factory.getOWLNamedIndividual(created);
					break;
				case "annotation":
					entity = factory.getOWLAnnotationProperty(created);
					break;
				case "datatype":
					entity = factory.getOWLDatatype(created);
					break;
				default:
					return "ERROR:Tipo de entidad desconocido: " + kind;
			}

			OWLAnnotationProperty property = policy.labelProperty.isEmpty()
					? factory.getRDFSLabel()
					: factory.getOWLAnnotationProperty(annotationPropertyIri(policy.labelProperty));

			List<OWLOntologyChange> changes = new ArrayList<>();
			changes.add(new AddAxiom(ontology, factory.getOWLDeclarationAxiom(entity)));
			changes.add(new AddAxiom(ontology, factory.getOWLAnnotationAssertionAxiom(
					property, created, literalOf(factory, label.trim(), policy.language, ""))));
			manager.applyChanges(changes);

			Map<String, Object> payload = new LinkedHashMap<>();
			payload.put("iri", iri);
			payload.put("counter_key", next.counterKey());
			payload.put("number", next.number());
			return OntologyJson.write(payload);
		} catch (NumberFormatException exception) {
			return "ERROR:Las cifras y el rango tienen que ser numeros enteros";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * La serie de numeros de una politica, sin buscar el siguiente.
	 *
	 * Django la pide antes de crear: si todavia no guardo nada para esa clave,
	 * busca en la auditoria los numeros de la serie que se hayan usado, y asi
	 * tampoco vuelve uno entregado antes de que existiera el contador. No
	 * recorre la ontologia, asi que cuesta lo mismo con go-basic que con una
	 * vacia.
	 *
	 * @param policyJson la politica, como la guarda Django.
	 * @return el JSON con `counter_key` —vacio si la politica no numera—,
	 *     `begin` y `suffix`; o un texto que empieza con `ERROR:`.
	 */
	public synchronized String entityCounterKeyJson(String policyJson) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}
			NamingPolicy policy = readPolicy(policyJson);
			Map<String, Object> payload = new LinkedHashMap<>();
			if (!"id".equals(policy.mode) || !"numeric".equals(policy.idKind)) {
				payload.put("counter_key", "");
				return OntologyJson.write(payload);
			}
			String namespace = policyNamespace(policy);
			if (namespace.startsWith("ERROR:")) {
				return namespace;
			}
			String error = validateIdentifier(policy);
			if (error != null) {
				return error;
			}
			String begin = namespace + policy.idPrefix;
			payload.put("counter_key", counterKey(begin, policy));
			payload.put("begin", begin);
			payload.put("suffix", policy.idSuffix);
			return OntologyJson.write(payload);
		} catch (NumberFormatException exception) {
			return "ERROR:Las cifras y el rango tienen que ser numeros enteros";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Obtiene el domain de una propiedad de objeto (si está definido). */
	public synchronized String getPropertyDomain(String propertyIRI) {
		if (ontology == null) {
			return "";
		}

		OWLObjectProperty prop = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		for (OWLAxiom axiom : ontology.getAxioms(prop)) {
			if (axiom instanceof OWLObjectPropertyDomainAxiom) {
				OWLObjectPropertyDomainAxiom domainAxiom = (OWLObjectPropertyDomainAxiom) axiom;
				if (domainAxiom.getDomain().isOWLClass()) {
					return domainAxiom.getDomain().asOWLClass().getIRI().toString();
				}
				return domainAxiom.getDomain().toString();
			}
		}
		return "";
	}

	/** Características lógicas ya presentes en una propiedad de objeto (functional, transitive, symmetric, asymmetric). */
	public synchronized List<String> getObjectPropertyCharacteristics(String propertyIRI) {
		List<String> result = new ArrayList<>();
		if (ontology == null) {
			return result;
		}

		OWLObjectProperty prop = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		for (OWLAxiom axiom : ontology.getAxioms(prop)) {
			// Las siete de OWL 2. Informaba cuatro, asi que una propiedad
			// declarada reflexiva en el archivo se veia sin caracteristicas y
			// la pantalla ofrecia ponersela de nuevo.
			if (axiom instanceof OWLFunctionalObjectPropertyAxiom) {
				result.add("functional");
			} else if (axiom instanceof OWLInverseFunctionalObjectPropertyAxiom) {
				result.add("inverse_functional");
			} else if (axiom instanceof OWLTransitiveObjectPropertyAxiom) {
				result.add("transitive");
			} else if (axiom instanceof OWLSymmetricObjectPropertyAxiom) {
				result.add("symmetric");
			} else if (axiom instanceof OWLAsymmetricObjectPropertyAxiom) {
				result.add("asymmetric");
			} else if (axiom instanceof OWLReflexiveObjectPropertyAxiom) {
				result.add("reflexive");
			} else if (axiom instanceof OWLIrreflexiveObjectPropertyAxiom) {
				result.add("irreflexive");
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Crea una propiedad de objeto con domain y range opcionales. */
	public synchronized String addObjectPropertyWithDomainRange(String propertyIRI, String domainIRI, String rangeIRI) {
		try {
			if (ontology == null) {
				return "ERROR:No hay ontologia cargada";
			}

			// Tambien crea una entidad, asi que rechaza igual que addObjectProperty.
			// Sin esto el domain y el range se le colgarian a la entidad que ya
			// estaba, que es peor que el no-op: ahi el pedido si escribe algo.
			String inUse = iriInUse(propertyIRI);
			if (inUse != null) {
				return inUse;
			}

			OWLDataFactory dataFactory = manager.getOWLDataFactory();
			OWLObjectProperty prop = dataFactory.getOWLObjectProperty(IRI.create(propertyIRI));

			List<OWLAxiom> axioms = new ArrayList<>();
			axioms.add(dataFactory.getOWLDeclarationAxiom(prop));

			if (domainIRI != null && !domainIRI.isEmpty()) {
				OWLClass domainClass = dataFactory.getOWLClass(IRI.create(domainIRI));
				axioms.add(dataFactory.getOWLObjectPropertyDomainAxiom(prop, domainClass));
			}

			if (rangeIRI != null && !rangeIRI.isEmpty()) {
				OWLClass rangeClass = dataFactory.getOWLClass(IRI.create(rangeIRI));
				axioms.add(dataFactory.getOWLObjectPropertyRangeAxiom(prop, rangeClass));
			}

			manager.addAxioms(ontology, axioms);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Elimina una clase con todo lo que la nombra y lo que se dice de ella.
	 *
	 * @param classIRI la clase.
	 * @return `"OK"`, o un texto que empieza con `ERROR:`.
	 */
    public synchronized String removeClass(String classIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
            if (owlClass.isBuiltIn()) {
                return BUILT_IN_CLASS_ERROR;
            }
            manager.removeAxioms(ontology, axiomsOfClasses(List.of(owlClass)));
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    private static final String BUILT_IN_CLASS_ERROR =
            "ERROR:owl:Thing y owl:Nothing son parte de OWL y no se pueden eliminar";

    /**
     * Los axiomas que se van al borrar estas clases.
     *
     * Va por el indice de referencias de la OWL API, y no recorriendo todos los
     * axiomas y armando la firma de cada uno: sobre go-basic eso es medio millon
     * de firmas por cada clase que se borra.
     *
     * Suma las anotaciones cuyo sujeto es la clase, que el indice no devuelve:
     * el sujeto de una anotacion es una IRI, no una entidad de la firma, y sin
     * esto la etiqueta quedaba huerfana. Si la misma IRI nombra tambien a otra
     * entidad —un individuo o una propiedad con el mismo nombre—, las
     * anotaciones quedan, porque tambien son de ella.
     *
     * @param classes las clases que se borran.
     * @return los axiomas, sin repetir y en un orden estable.
     */
    private Set<OWLAxiom> axiomsOfClasses(Collection<OWLClass> classes) {
        Set<OWLAxiom> axioms = new LinkedHashSet<>();
        for (OWLClass owlClass : classes) {
            axioms.addAll(ontology.getReferencingAxioms(owlClass));
            boolean punned = entitiesAt(owlClass.getIRI(), Imports.EXCLUDED).stream()
                    .anyMatch(entity -> !entity.equals(owlClass));
            if (!punned) {
                axioms.addAll(ontology.getAnnotationAssertionAxioms(owlClass.getIRI()));
            }
        }
        return axioms;
    }

    /**
     * Las clases que cuelgan de esta, en cualquier nivel.
     *
     * Usa la misma jerarquia que el arbol del editor: los `SubClassOf` entre
     * clases nombradas **y** la herencia que vive adentro de una equivalencia.
     * Si contara solo la primera, "borrar con sus descendientes" dejaria en pie
     * justo a las clases definidas, que en pizza son once de las doce que
     * cuelgan de Pizza, y el usuario veria sobrevivir lo que la pantalla le
     * mostraba como hijas.
     *
     * Lleva el registro de por donde paso: la jerarquia told puede tener ciclos
     * —dos clases definidas una en terminos de la otra— y sin eso el recorrido
     * no termina.
     *
     * No pasa por las clases de OWL: con un `owl:Nothing SubClassOf X` escrito,
     * seguir por owl:Nothing llevaria a cada clase escrita como subclase de
     * owl:Nothing, que no cuelgan de X. Y deja afuera las importadas: se
     * recorre a traves de ellas, pero no se borran desde aca, asi que tampoco
     * se anuncian.
     *
     * @param classIRI la clase de la que se cuelga.
     * @return las descendientes propias, ordenadas, sin la clase misma.
     */
    public synchronized List<String> getDescendantClasses(String classIRI) {
        List<String> result = new ArrayList<>();
        if (ontology == null || classIRI == null || classIRI.isBlank()) {
            return result;
        }

        OWLDataFactory factory = manager.getOWLDataFactory();
        Set<String> seen = new LinkedHashSet<>();
        Deque<String> pending = new ArrayDeque<>();
        pending.push(classIRI);

        while (!pending.isEmpty()) {
            String current = pending.pop();
            List<String> children = new ArrayList<>(getSubclassesOf(current));
            children.addAll(getSubclassesInExpression(current));
            for (String child : children) {
                if (!factory.getOWLClass(IRI.create(child)).isBuiltIn() && seen.add(child)) {
                    pending.push(child);
                }
            }
        }

        // La clase de partida puede volver a aparecer si hay un ciclo; no es
        // descendiente de si misma.
        seen.remove(classIRI);
        for (String iri : seen) {
            if (!importedOnly(factory.getOWLClass(IRI.create(iri)))) {
                result.add(iri);
            }
        }
        Collections.sort(result);
        return result;
    }

    /**
     * Si la clase es solo de una importada: la ontologia activa no la declara
     * y alguna importada la nombra.
     *
     * Pregunta por esa clase y no arma la firma de todas las importadas, que
     * con una ontologia grande importada son cientos de miles de IRIs.
     */
    private boolean importedOnly(OWLClass owlClass) {
        if (ontology.isDeclared(owlClass)) {
            return false;
        }
        for (OWLOntology imported : ontology.getImports()) {
            if (imported.containsEntityInSignature(owlClass, Imports.INCLUDED)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Las descendientes de una clase, en JSON.
     *
     * Serializado por el motivo de siempre: py4j devuelve un puntero y resuelve
     * un elemento por llamada de red, y un subarbol puede tener cientos.
     *
     * @param classIRI la clase de la que se cuelga.
     * @return `{"descendants": [...]}`.
     */
    public synchronized String getDescendantClassesJson(String classIRI) {
        // Serializa `OntologyJson`, que es donde vive el ObjectMapper del
        // gateway. Esta clase no conoce jackson y no tiene por que empezar.
        return OntologyJson.write(Map.of("descendants", getDescendantClasses(classIRI)));
    }

    /**
     * Elimina una clase y todo lo que cuelga de ella.
     *
     * La otra forma —`removeClass`— saca solo esa clase, y sus hijas quedan
     * colgando de owl:Thing. Las dos son operaciones legitimas y distintas, asi
     * que la pantalla pregunta cual antes de borrar: es lo mismo que ofrece
     * Protege.
     *
     * @param classIRI la clase raiz de lo que se borra.
     * @return `"OK:<n>"` con cuantas clases se borraron, o `ERROR:`.
     */
    public synchronized String removeClassWithDescendants(String classIRI) {
        try {
            if (ontology == null) {
                return "ERROR:No hay ontologia cargada";
            }

            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass root = factory.getOWLClass(IRI.create(classIRI));
            // Con owl:Thing se irian todas las ramas que tienen un SubClassOf
            // owl:Thing escrito, ademas de los axiomas que la nombran.
            if (root.isBuiltIn()) {
                return BUILT_IN_CLASS_ERROR;
            }
            Set<OWLClass> doomed = new LinkedHashSet<>();
            doomed.add(root);
            for (String descendant : getDescendantClasses(classIRI)) {
                doomed.add(factory.getOWLClass(IRI.create(descendant)));
            }

            manager.removeAxioms(ontology, axiomsOfClasses(doomed));
            return "OK:" + doomed.size();
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Elimina la relacion de subclase específica (A SubClassOf B). */
    public synchronized String removeSubClassOf(String subClassIRI, String superClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass subClass = factory.getOWLClass(IRI.create(subClassIRI));
            OWLClass superClass = factory.getOWLClass(IRI.create(superClassIRI));
            OWLAxiom axiom = factory.getOWLSubClassOfAxiom(subClass, superClass);

            // Sacar algo que no esta no falla solo: es quitar un elemento de un
            // conjunto que no lo tiene, asi que no cambia nada y devolvia "OK".
            // Importa desde que el arbol muestra herencia derivada de una
            // equivalencia: esa relacion se ve igual que las demas y no tiene
            // ningun SubClassOf detras, asi que borrarla decia que si y dejaba
            // la clase donde estaba. Se pregunta sin mirar las anotaciones: uno
            // anotado tambien esta escrito.
            if (ontology.getAxiomsIgnoreAnnotations(axiom).isEmpty()) {
                return "ERROR:Esa relacion no esta escrita como un axioma SubClassOf. "
                        + "Si la clase hereda por su definicion, se cambia editando la equivalencia.";
            }

            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Añade clases equivalentes (A = B). */
    public synchronized String addEquivalentClasses(String classA_IRI, String classB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass classA = factory.getOWLClass(IRI.create(classA_IRI));
            OWLClass classB = factory.getOWLClass(IRI.create(classB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentClassesAxiom(classA, classB);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Elimina una aserción de equivalencia entre dos clases. */
    public synchronized String removeEquivalentClasses(String classA_IRI, String classB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass classA = factory.getOWLClass(IRI.create(classA_IRI));
            OWLClass classB = factory.getOWLClass(IRI.create(classB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentClassesAxiom(classA, classB);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Declara disjuntas entre si a todas las clases de la lista, en un solo axioma. */
    public synchronized String addDisjointClasses(List<String> classIRIs) {
        return this.<OWLClass>applyNaryAxiom(classIRIs, OWLDataFactory::getOWLClass,
                OWLDataFactory::getOWLDisjointClassesAxiom, true);
    }

    /** Añade una unión disjunta: A es equivalente a la unión disjunta de un set de clases. */
    public synchronized String addDisjointUnion(String targetClassIRI, List<String> componentClassIRIs) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass targetClass = factory.getOWLClass(IRI.create(targetClassIRI));
            List<OWLClass> components = new ArrayList<>();
            for (String iri : componentClassIRIs) {
                components.add(factory.getOWLClass(IRI.create(iri)));
            }
            OWLAxiom axiom = factory.getOWLDisjointUnionAxiom(targetClass, components);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    // ------------------------------------------------------------------
    // Axiomas entre varios miembros
    //
    // Equivalencias, disjunciones y mismos o distintos individuos se pueden
    // escribir entre mas de dos: `DisjointClasses` entre diez clases es un
    // axioma solo, no diez pares. El editor estructurado los muestra como una
    // lista, y estas versiones reciben la lista entera. Las de dos argumentos
    // siguen para quien arma un par.
    // ------------------------------------------------------------------

    /**
     * Agrega o quita un axioma entre varios miembros, con todos a la vez.
     *
     * Quitar busca sin mirar las anotaciones, como `removeManchesterAxiom`: la
     * lista de miembros no las trae, y un axioma anotado no es igual al mismo
     * sin anotar. Si el axioma no esta, lo dice en vez de responder OK sin
     * haber cambiado nada.
     *
     * @param iris los miembros; tienen que ser al menos dos distintos.
     * @param member arma cada miembro a partir de su IRI.
     * @param build arma el axioma con los miembros.
     * @param add true para agregar, false para quitar.
     * @return "OK", o un texto que empieza con "ERROR:" y explica que fallo.
     */
    private <T> String applyNaryAxiom(List<String> iris, BiFunction<OWLDataFactory, IRI, T> member,
            BiFunction<OWLDataFactory, List<T>, ? extends OWLAxiom> build, boolean add) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            Set<String> distinct = new LinkedHashSet<>(iris == null ? List.of() : iris);
            if (distinct.size() < 2) {
                return "ERROR:Hacen falta al menos dos miembros distintos";
            }
            OWLDataFactory factory = manager.getOWLDataFactory();
            List<T> members = new ArrayList<>();
            for (String iri : distinct) {
                members.add(member.apply(factory, IRI.create(iri)));
            }
            OWLAxiom axiom = build.apply(factory, members);
            if (add) {
                manager.addAxiom(ontology, axiom);
                return "OK";
            }
            Set<OWLAxiom> variants = ontology.getAxiomsIgnoreAnnotations(axiom);
            if (variants.isEmpty()) {
                return "ERROR:La ontologia no tiene ese axioma con esos miembros";
            }
            manager.removeAxioms(ontology, variants);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Declara equivalentes a todas las clases de la lista, en un solo axioma. */
    public synchronized String addEquivalentClasses(List<String> classIRIs) {
        return this.<OWLClass>applyNaryAxiom(classIRIs, OWLDataFactory::getOWLClass,
                OWLDataFactory::getOWLEquivalentClassesAxiom, true);
    }

    /** Quita la equivalencia escrita entre exactamente esas clases. */
    public synchronized String removeEquivalentClasses(List<String> classIRIs) {
        return this.<OWLClass>applyNaryAxiom(classIRIs, OWLDataFactory::getOWLClass,
                OWLDataFactory::getOWLEquivalentClassesAxiom, false);
    }

    /** Declara equivalentes a todas las propiedades de objeto de la lista. */
    public synchronized String addEquivalentObjectProperties(List<String> propertyIRIs) {
        return this.<OWLObjectProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLObjectProperty,
                OWLDataFactory::getOWLEquivalentObjectPropertiesAxiom, true);
    }

    /** Quita la equivalencia escrita entre exactamente esas propiedades de objeto. */
    public synchronized String removeEquivalentObjectProperties(List<String> propertyIRIs) {
        return this.<OWLObjectProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLObjectProperty,
                OWLDataFactory::getOWLEquivalentObjectPropertiesAxiom, false);
    }

    /** Declara equivalentes a todas las propiedades de datos de la lista. */
    public synchronized String addEquivalentDataProperties(List<String> propertyIRIs) {
        return this.<OWLDataProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLDataProperty,
                OWLDataFactory::getOWLEquivalentDataPropertiesAxiom, true);
    }

    /** Quita la equivalencia escrita entre exactamente esas propiedades de datos. */
    public synchronized String removeEquivalentDataProperties(List<String> propertyIRIs) {
        return this.<OWLDataProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLDataProperty,
                OWLDataFactory::getOWLEquivalentDataPropertiesAxiom, false);
    }

    /** Declara que todos los individuos de la lista son el mismo. */
    public synchronized String addSameIndividual(List<String> individualIRIs) {
        return this.<OWLNamedIndividual>applyNaryAxiom(individualIRIs, OWLDataFactory::getOWLNamedIndividual,
                OWLDataFactory::getOWLSameIndividualAxiom, true);
    }

    /** Quita la igualdad escrita entre exactamente esos individuos. */
    public synchronized String removeSameIndividual(List<String> individualIRIs) {
        return this.<OWLNamedIndividual>applyNaryAxiom(individualIRIs, OWLDataFactory::getOWLNamedIndividual,
                OWLDataFactory::getOWLSameIndividualAxiom, false);
    }

    /** Declara distintos entre si a todos los individuos de la lista. */
    public synchronized String addDifferentIndividuals(List<String> individualIRIs) {
        return this.<OWLNamedIndividual>applyNaryAxiom(individualIRIs, OWLDataFactory::getOWLNamedIndividual,
                OWLDataFactory::getOWLDifferentIndividualsAxiom, true);
    }

    /** Quita la diferencia escrita entre exactamente esos individuos. */
    public synchronized String removeDifferentIndividuals(List<String> individualIRIs) {
        return this.<OWLNamedIndividual>applyNaryAxiom(individualIRIs, OWLDataFactory::getOWLNamedIndividual,
                OWLDataFactory::getOWLDifferentIndividualsAxiom, false);
    }

	/** Elimina una propiedad de objeto y sus axiomas relacionados. */
    public synchronized String removeObjectProperty(String propertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            
            List<OWLAxiom> toRemove = new ArrayList<>();
            for (OWLAxiom axiom : ontology.getAxioms()) {
                if (axiom.getSignature().contains(property)) {
                    toRemove.add(axiom);
                }
            }
            manager.removeAxioms(ontology, toRemove);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Añade una subpropiedad de objeto (P SubObjectPropertyOf Q). */
    public synchronized String addSubObjectPropertyOf(String subPropertyIRI, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty subProp = factory.getOWLObjectProperty(IRI.create(subPropertyIRI));
            OWLObjectProperty superProp = factory.getOWLObjectProperty(IRI.create(superPropertyIRI));
            OWLAxiom axiom = factory.getOWLSubObjectPropertyOfAxiom(subProp, superProp);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Configura una característica de la propiedad (funcional, transitiva, simétrica, asimétrica). */
    public synchronized String addObjectPropertyCharacteristic(String propertyIRI, String characteristic) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));

            // El mismo constructor que usa `remove`, que ya cubre las siete de
            // OWL 2. Cuando `add` tenia su propio switch con cuatro, reflexiva,
            // irreflexiva e inversa funcional se podian quitar pero no poner.
            OWLAxiom axiom = buildObjectPropertyCharacteristicAxiom(factory, property, characteristic);
            if (axiom == null) {
                return "ERROR:Caracteristica no soportada: " + characteristic;
            }

            // Agregar un axioma que ya esta no hace nada y devuelve OK: es un
            // conjunto, no una lista.
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Las cadenas que implican a una propiedad, para su panel.
     *
     * `tieneMadre o tieneHermano SubPropertyOf tieneTia`: la cadena es la
     * lista, en orden, y se muestra en la propiedad de la derecha, como hace
     * Protege.
     *
     * @param propertyIRI la propiedad implicada.
     * @return una fila por axioma, con `chain` —las IRIs en orden—, y si es
     *     importada y se puede quitar.
     */
    public synchronized List<Map<String, Object>> getPropertyChains(String propertyIRI) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (ontology == null) {
            return rows;
        }
        OWLObjectProperty property =
                manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
        for (OWLSubPropertyChainOfAxiom axiom
                : ontology.getAxioms(AxiomType.SUB_PROPERTY_CHAIN_OF, Imports.INCLUDED)) {
            if (!axiom.getSuperProperty().equals(property)) {
                continue;
            }
            List<String> chain = new ArrayList<>();
            boolean named = true;
            for (OWLObjectPropertyExpression link : axiom.getPropertyChain()) {
                if (link.isAnonymous()) {
                    named = false;
                    chain.add(link.toString());
                } else {
                    chain.add(link.asOWLObjectProperty().getIRI().toString());
                }
            }
            boolean imported = !ontology.containsAxiom(axiom);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("chain", chain);
            // Un eslabon anonimo —`inverse(p)`— no se puede nombrar para
            // quitarlo desde el panel: se quita desde la pestania Axiomas.
            row.put("named", named);
            row.put("imported", imported);
            row.put("removable", named && !imported);
            row.put("axiomKey", axiomKey(ontology, axiom));
            row.put("annotationCount", axiom.getAnnotations().size());
            rows.add(row);
        }
        rows.sort((a, b) -> a.get("chain").toString().compareTo(b.get("chain").toString()));
        return rows;
    }

    /**
     * Quita una cadena.
     *
     * Se busca ignorando las anotaciones del axioma, como al quitar cualquier
     * otro: uno anotado no es igual al mismo sin anotar.
     */
    public synchronized String removeSubPropertyChain(List<String> chainIRIs, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            List<OWLObjectProperty> chain = new ArrayList<>();
            for (String iri : chainIRIs) {
                chain.add(factory.getOWLObjectProperty(IRI.create(iri)));
            }
            OWLAxiom axiom = factory.getOWLSubPropertyChainOfAxiom(
                    chain, factory.getOWLObjectProperty(IRI.create(superPropertyIRI)));
            Set<OWLAxiom> variants = ontology.getAxiomsIgnoreAnnotations(axiom);
            if (variants.isEmpty()) {
                return "ERROR:La cadena ya no esta en la ontologia";
            }
            manager.removeAxioms(ontology, variants);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Añade una cadena de roles (Object Property Chain): P o Q o ... -> R */
    public synchronized String addSubPropertyChain(List<String> chainIRIs, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            // OWL 2 pide al menos dos: una cadena de uno es un SubPropertyOf.
            if (chainIRIs == null || chainIRIs.size() < 2) {
                return "ERROR:Una cadena necesita al menos dos propiedades";
            }
            OWLDataFactory factory = manager.getOWLDataFactory();
            List<OWLObjectProperty> chain = new ArrayList<>();
            for (String iri : chainIRIs) {
                chain.add(factory.getOWLObjectProperty(IRI.create(iri)));
            }
            OWLObjectProperty superProp = factory.getOWLObjectProperty(IRI.create(superPropertyIRI));
            OWLAxiom axiom = factory.getOWLSubPropertyChainOfAxiom(chain, superProp);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

	/** Devuelve una lista de IRIs de todas las data properties. */
	public synchronized List<String> getDataProperties() {
		List<String> result = new ArrayList<>();
		if (ontology == null) return result;

		for (org.semanticweb.owlapi.model.OWLDataProperty property : ontology.getDataPropertiesInSignature(Imports.INCLUDED)) {
			if (!property.isOWLTopDataProperty() && !property.isOWLBottomDataProperty()) {
				result.add(property.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

    /** Obtiene el domain de una data property (si está definido). */
    public synchronized String getDataPropertyDomain(String propertyIRI) {
        if (ontology == null) {
            return "";
        }

        org.semanticweb.owlapi.model.OWLDataProperty prop =
                manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
        for (OWLAxiom axiom : ontology.getAxioms(prop)) {
            if (axiom instanceof OWLDataPropertyDomainAxiom) {
                OWLDataPropertyDomainAxiom domainAxiom = (OWLDataPropertyDomainAxiom) axiom;
                if (domainAxiom.getDomain().isOWLClass()) {
                    return domainAxiom.getDomain().asOWLClass().getIRI().toString();
                }
                return domainAxiom.getDomain().toString();
            }
        }
        return "";
    }

    /**
     * El tipo de dato del rango de una data property, como en getDataPropertiesDetail().
     *
     * @param propertyIRI la propiedad.
     * @return la IRI del tipo (ver `valueDatatype`), o "" si no tiene un rango que lo determine.
     */
    public synchronized String getDataPropertyRange(String propertyIRI) {
        if (ontology == null) {
            return "";
        }

        org.semanticweb.owlapi.model.OWLDataProperty prop =
                manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
        for (OWLAxiom axiom : ontology.getAxioms(prop)) {
            if (axiom instanceof OWLDataPropertyRangeAxiom) {
                String datatype = valueDatatype(((OWLDataPropertyRangeAxiom) axiom).getRange());
                if (!datatype.isEmpty()) {
                    return datatype;
                }
            }
        }
        return "";
    }

    /** Características lógicas ya presentes en una data property (por ahora, solo "functional"). */
    public synchronized List<String> getDataPropertyCharacteristics(String propertyIRI) {
        List<String> result = new ArrayList<>();
        if (ontology == null) {
            return result;
        }

        org.semanticweb.owlapi.model.OWLDataProperty prop =
                manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
        for (OWLAxiom axiom : ontology.getAxioms(prop)) {
            if (axiom instanceof OWLFunctionalDataPropertyAxiom) {
                result.add("functional");
            }
        }
        return result;
    }

    /** Añade una DataProperty básica. */
    public synchronized String addDataProperty(String propertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";

            String inUse = iriInUse(propertyIRI);
            if (inUse != null) {
                return inUse;
            }

            OWLDataFactory factory = manager.getOWLDataFactory();
            org.semanticweb.owlapi.model.OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLAxiom axiom = factory.getOWLDeclarationAxiom(property);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Elimina una DataProperty de la ontología. */
    public synchronized String removeDataProperty(String propertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            org.semanticweb.owlapi.model.OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            
            List<OWLAxiom> toRemove = new ArrayList<>();
            for (OWLAxiom axiom : ontology.getAxioms()) {
                if (axiom.getSignature().contains(property)) {
                    toRemove.add(axiom);
                }
            }
            manager.removeAxioms(ontology, toRemove);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Añade jerarquía a una DataProperty (R SubDataPropertyOf S). */
    public synchronized String addSubDataPropertyOf(String subPropertyIRI, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            org.semanticweb.owlapi.model.OWLDataProperty subProp = factory.getOWLDataProperty(IRI.create(subPropertyIRI));
            org.semanticweb.owlapi.model.OWLDataProperty superProp = factory.getOWLDataProperty(IRI.create(superPropertyIRI));
            OWLAxiom axiom = factory.getOWLSubDataPropertyOfAxiom(subProp, superProp);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Define el dominio (clase) y rango (tipo de dato, por ejemplo xsd:string) para una DataProperty. */
    public synchronized String addDataPropertyDomainRange(String propertyIRI, String domainClassIRI, String rangeDataTypeIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            org.semanticweb.owlapi.model.OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            List<OWLAxiom> axioms = new ArrayList<>();

            if (domainClassIRI != null && !domainClassIRI.isEmpty()) {
                OWLClass domainClass = factory.getOWLClass(IRI.create(domainClassIRI));
                axioms.add(factory.getOWLDataPropertyDomainAxiom(property, domainClass));
            }
            if (rangeDataTypeIRI != null && !rangeDataTypeIRI.isEmpty()) {
                org.semanticweb.owlapi.model.OWLDatatype dataType = factory.getOWLDatatype(IRI.create(rangeDataTypeIRI));
                axioms.add(factory.getOWLDataPropertyRangeAxiom(property, dataType));
            }

            manager.addAxioms(ontology, axioms);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Hace que una DataProperty sea funcional. */
    public synchronized String addDataPropertyFunctional(String propertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            if (getDataPropertyCharacteristics(propertyIRI).contains("functional")) {
                return "OK";
            }
            OWLDataFactory factory = manager.getOWLDataFactory();
            org.semanticweb.owlapi.model.OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLAxiom axiom = factory.getOWLFunctionalDataPropertyAxiom(property);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

	/** Elimina un individuo y todas las aserciones donde aparezca. */
    public synchronized String removeIndividual(String individualIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            
            List<OWLAxiom> toRemove = new ArrayList<>();
            for (OWLAxiom axiom : ontology.getAxioms()) {
                if (axiom.getSignature().contains(individual)) {
                    toRemove.add(axiom);
                }
            }
            manager.removeAxioms(ontology, toRemove);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Elimina la aserción de que un individuo pertenece a una clase. */
    public synchronized String removeClassAssertion(String individualIRI, String classIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            OWLClass owlClass = factory.getOWLClass(IRI.create(classIRI));
            OWLAxiom axiom = factory.getOWLClassAssertionAxiom(owlClass, individual);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Añade una aserción de propiedad de datos conectando un individuo a un literal string/entero básico. */
    public synchronized String addDataPropertyAssertion(String individualIRI, String propertyIRI, String value) {
        return addDataPropertyAssertion(individualIRI, propertyIRI, value, "", "");
    }

    /**
     * Le da un valor tipado a un individuo.
     *
     * Antes todo valor se guardaba como texto: "30" en una propiedad con
     * rango `xsd:integer` quedaba como `"30"^^xsd:string`, y "treinta" se
     * aceptaba igual. Ahora el valor lleva su tipo y se valida contra el.
     *
     * @param datatype el tipo del valor; vacio toma el rango de la propiedad,
     *     y si no tiene uno, texto.
     * @param lang el idioma, para un texto con idioma; manda sobre el tipo.
     * @return `"OK"`, o un texto que empieza con `ERROR:`.
     */
    public synchronized String addDataPropertyAssertion(String individualIRI, String propertyIRI,
            String value, String datatype, String lang) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            org.semanticweb.owlapi.model.OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLLiteral literal = typedLiteral(property, value, datatype, lang);

            // No se exige que el individuo ya este en el dominio: en OWL el
            // dominio no restringe, deduce. Afirmar el valor hace que el
            // razonador lo ubique en el dominio, como en Protege.
            OWLAxiom axiom = factory.getOWLDataPropertyAssertionAxiom(property, individual, literal);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Quita una aserción de data property puntual (individuo+propiedad+valor deben coincidir). */
    public synchronized String removeDataPropertyAssertion(String individualIRI, String propertyIRI, String value) {
        return removeDataPropertyAssertion(individualIRI, propertyIRI, value, "", "");
    }

    /**
     * Quita un valor de un individuo, con su tipo si se conoce.
     *
     * Con tipo e idioma se quita exactamente ese: dos valores con el mismo
     * texto y distinto tipo —"1" entero y "1" texto— son dos axiomas.
     */
    public synchronized String removeDataPropertyAssertion(String individualIRI, String propertyIRI,
            String value, String datatype, String lang) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));

            // Se busca el que esta y no se arma uno para preguntar: ver
            // `sameValue`.
            for (OWLDataPropertyAssertionAxiom axiom
                    : ontology.getDataPropertyAssertionAxioms(individual)) {
                if (axiom.getProperty().equals(property)
                        && sameValue(axiom.getObject(), value, datatype, lang)) {
                    ontology.removeAxiom(axiom);
                    return "OK";
                }
            }
            return "ERROR:El individuo no tiene ese valor en esa propiedad";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Si un literal es el valor que se ve en pantalla.
     *
     * Por su texto y nada mas. El panel muestra el texto —"42"— y es lo que
     * manda al quitar. Antes se armaba un literal de texto plano con eso y se
     * pedia quitarlo, pero un valor que vino del archivo suele estar tipado
     * ("42"^^xsd:int), y un literal plano no es igual a uno tipado. Como quitar
     * un axioma que no esta no falla, la respuesta era OK y el valor seguia ahi.
     *
     * Dos valores de la misma propiedad con el mismo texto y distinto tipo se
     * ven iguales en el panel; en ese caso se quita el primero que aparezca,
     * que es lo mismo que el usuario ve.
     */
    private static boolean sameValue(OWLLiteral literal, String value) {
        return literal.getLiteral().equals(value);
    }

    /** Lo mismo, y ademas el tipo y el idioma cuando vienen. */
    private static boolean sameValue(OWLLiteral literal, String value, String datatype, String lang) {
        if (!sameValue(literal, value)) {
            return false;
        }
        if (lang != null && !lang.isEmpty()) {
            return lang.equalsIgnoreCase(literal.getLang());
        }
        if (datatype != null && !datatype.isEmpty()) {
            return literal.getDatatype().getIRI().toString().equals(datatype);
        }
        return true;
    }

    /** La IRI de xsd:date. */
    private static final String XSD_DATE = "http://www.w3.org/2001/XMLSchema#date";

    /** Si un texto es una fecha xsd:date: AAAA-MM-DD que exista, y zona opcional. */
    private static boolean isDate(String text) {
        java.util.regex.Matcher parts = java.util.regex.Pattern
                .compile("(-?\\d{4,}-\\d{2}-\\d{2})(Z|[+-]\\d{2}:\\d{2})?")
                .matcher(text.trim());
        if (!parts.matches()) {
            return false;
        }
        try {
            java.time.LocalDate.parse(parts.group(1));
            return true;
        } catch (java.time.format.DateTimeParseException exception) {
            return false;
        }
    }

    /** La IRI de rdf:langString: el tipo de un texto con idioma. */
    private static final String RDF_LANG_STRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";

    /**
     * El literal de un valor, con su tipo, validado.
     *
     * Sin tipo pedido se usa el rango de la propiedad si es un tipo con nombre
     * y uno solo; si no, texto. Un tipo de los de OWL 2 se valida contra su
     * espacio lexico: "treinta" no es un `xsd:integer`, y "2024-13-01" no es
     * una fecha. Un tipo propio no se valida: su definicion puede ser
     * cualquier cosa.
     *
     * @throws IllegalArgumentException si el valor no es de ese tipo.
     */
    private OWLLiteral typedLiteral(OWLDataProperty property, String value, String datatype,
            String lang) {
        OWLDataFactory factory = manager.getOWLDataFactory();
        String language = lang == null ? "" : lang.trim();
        String type = datatype == null ? "" : datatype.trim();
        if (!language.isEmpty() || RDF_LANG_STRING.equals(type)) {
            if (language.isEmpty()) {
                throw new IllegalArgumentException("Un texto con idioma necesita el idioma");
            }
            return factory.getOWLLiteral(value, language);
        }
        if (type.isEmpty()) {
            type = singleDatatypeRange(property);
        }
        if (type.isEmpty()) {
            return factory.getOWLLiteral(value);
        }
        IRI iri = IRI.create(type);
        // xsd:date no esta en el mapa de tipos de OWL 2 —si dateTime— y la OWL
        // API no lo valida; es de los que ofrece el formulario, asi que se
        // valida aca: fecha real, con zona horaria opcional.
        if (XSD_DATE.equals(type) && !isDate(value)) {
            throw new IllegalArgumentException("\"" + value + "\" no es un valor valido de xsd:date");
        }
        if (org.semanticweb.owlapi.vocab.OWL2Datatype.isBuiltIn(iri)) {
            org.semanticweb.owlapi.vocab.OWL2Datatype known =
                    org.semanticweb.owlapi.vocab.OWL2Datatype.getDatatype(iri);
            if (!known.isInLexicalSpace(value)) {
                throw new IllegalArgumentException("\"" + value + "\" no es un valor valido de "
                        + known.getPrefixedName());
            }
        }
        return factory.getOWLLiteral(value, factory.getOWLDatatype(iri));
    }

    /** El rango de una propiedad de datos si es un unico tipo con nombre; si no, vacio. */
    private String singleDatatypeRange(OWLDataProperty property) {
        List<String> types = new ArrayList<>();
        for (OWLDataPropertyRangeAxiom axiom
                : inClosure(ontology, current -> current.getDataPropertyRangeAxioms(property))) {
            if (axiom.getRange().isOWLDatatype()) {
                types.add(axiom.getRange().asOWLDatatype().getIRI().toString());
            }
        }
        return types.size() == 1 ? types.get(0) : "";
    }

    /** Declara que dos individuos son el mismo (sameAs). */
    public synchronized String addSameIndividual(String indA_IRI, String indB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual indA = factory.getOWLNamedIndividual(IRI.create(indA_IRI));
            OWLNamedIndividual indB = factory.getOWLNamedIndividual(IRI.create(indB_IRI));
            OWLAxiom axiom = factory.getOWLSameIndividualAxiom(indA, indB);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /** Declara que dos individuos son explícitamente distintos (differentFrom). */
    public synchronized String addDifferentIndividuals(String indA_IRI, String indB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual indA = factory.getOWLNamedIndividual(IRI.create(indA_IRI));
            OWLNamedIndividual indB = factory.getOWLNamedIndividual(IRI.create(indB_IRI));
            OWLAxiom axiom = factory.getOWLDifferentIndividualsAxiom(indA, indB);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * El duplicador que cambia unas IRIs por otras, como el de `OWLEntityRenamer`.
     *
     * Sin remapear los individuos anonimos: con la configuracion de fabrica el
     * duplicador les da un nodo nuevo, y un axioma con un individuo anonimo
     * dejaria de ser igual al que esta en la ontologia.
     */
    private OWLObjectDuplicator renamingDuplicator(Map<IRI, IRI> renames) {
        return new OWLObjectDuplicator(manager, renames,
                new RemappingIndividualProvider(false, manager.getOWLDataFactory()));
    }

    /**
     * Los mismos axiomas pero hablando de las IRIs nuevas.
     *
     * Hace falta porque el diario puede tener anotaciones previas al renombre:
     * si alguien agrego `SubClassOf(b, X)` y despues renombro `b -> a`, el
     * diario seguiria diciendo que entro un axioma sobre `b`, que ya no existe.
     * Al guardar, la auditoria registraria un axioma que la ontologia no tiene.
     *
     * @param axioms los axiomas anotados en el diario.
     * @param duplicator el de `renamingDuplicator`.
     * @return los axiomas reescritos.
     */
    private static Set<OWLAxiom> rewrite(Set<OWLAxiom> axioms, OWLObjectDuplicator duplicator) {
        if (axioms.isEmpty()) {
            return axioms;
        }

        Set<OWLAxiom> rewritten = new LinkedHashSet<>();
        for (OWLAxiom axiom : axioms) {
            rewritten.add(duplicator.duplicateObject(axiom));
        }
        return rewritten;
    }

    /**
     * Los axiomas de la ontologia que mencionan alguna de estas IRIs.
     *
     * Son los mismos que junta `referencingAxioms(IRI)` de la OWL API, que es
     * lo que usa `OWLEntityRenamer.changeIRI`, pero para todas las IRIs a la
     * vez. Esa version recorre todas las anotaciones y todos los axiomas
     * anotados **en cada llamada**: renombrar una por una las entidades de un
     * espacio de nombres era recorrer la ontologia entera por cada una.
     *
     * Lo que tiene indice se pide por indice: los axiomas que nombran a la
     * entidad y las anotaciones que la tienen de sujeto. Lo que no, se busca en
     * una sola pasada: la IRI como valor de una anotacion, como dominio o rango
     * de una propiedad de anotacion, o adentro de la anotacion de un axioma.
     *
     * @param iris las IRIs que se renombran.
     * @return los axiomas, sin repetir.
     */
    private Set<OWLAxiom> axiomsMentioning(Set<IRI> iris) {
        Set<OWLAxiom> axioms = new LinkedHashSet<>();
        for (IRI iri : iris) {
            for (OWLEntity entity : entitiesAt(iri, Imports.EXCLUDED)) {
                axioms.addAll(ontology.getReferencingAxioms(entity));
            }
            axioms.addAll(ontology.getAnnotationAssertionAxioms(iri));
        }
        for (OWLAnnotationAssertionAxiom axiom : ontology.getAxioms(AxiomType.ANNOTATION_ASSERTION)) {
            if (axiom.getValue().asIRI().filter(iris::contains).isPresent()) {
                axioms.add(axiom);
            }
        }
        for (OWLAnnotationPropertyDomainAxiom axiom : ontology.getAxioms(AxiomType.ANNOTATION_PROPERTY_DOMAIN)) {
            if (iris.contains(axiom.getDomain())) {
                axioms.add(axiom);
            }
        }
        for (OWLAnnotationPropertyRangeAxiom axiom : ontology.getAxioms(AxiomType.ANNOTATION_PROPERTY_RANGE)) {
            if (iris.contains(axiom.getRange())) {
                axioms.add(axiom);
            }
        }
        for (OWLAxiom axiom : ontology.getAxioms()) {
            if (axiom.isAnnotated() && annotationsMention(axiom.getAnnotations(), iris)) {
                axioms.add(axiom);
            }
        }
        return axioms;
    }

    /** Si alguna de estas anotaciones, o de las anotaciones de ellas, tiene de valor una de las IRIs. */
    private static boolean annotationsMention(Collection<OWLAnnotation> annotations, Set<IRI> iris) {
        for (OWLAnnotation annotation : annotations) {
            if (annotation.getValue().asIRI().filter(iris::contains).isPresent()
                    || annotationsMention(annotation.getAnnotations(), iris)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Los cambios que renombran, sin aplicarlos.
     *
     * Lo mismo que arma `OWLEntityRenamer.changeIRI`: cada axioma que menciona
     * una de las IRIs sale y entra reescrito, y lo mismo las anotaciones de la
     * ontologia.
     *
     * @param renames IRI vieja -> IRI nueva.
     * @param duplicator el de `renamingDuplicator` para esos renombres.
     * @return los cambios, en pares de baja y alta.
     */
    private List<OWLOntologyChange> renameChanges(Map<IRI, IRI> renames, OWLObjectDuplicator duplicator) {
        List<OWLOntologyChange> changes = new ArrayList<>();
        for (OWLAxiom axiom : axiomsMentioning(renames.keySet())) {
            OWLAxiom renamed = duplicator.duplicateObject(axiom);
            if (!renamed.equals(axiom)) {
                changes.add(new RemoveAxiom(ontology, axiom));
                changes.add(new AddAxiom(ontology, renamed));
            }
        }
        for (OWLAnnotation annotation : ontology.getAnnotations()) {
            OWLAnnotation renamed = duplicator.duplicateObject(annotation);
            if (!renamed.equals(annotation)) {
                changes.add(new RemoveOntologyAnnotation(ontology, annotation));
                changes.add(new AddOntologyAnnotation(ontology, renamed));
            }
        }
        return changes;
    }

    /**
     * Aplica renombres que no fusionan nada, y los anota como renombres.
     *
     * Es el camino de un renombre suelto y el de mudar un espacio de nombres,
     * que son miles a la vez: todo va en un solo recorrido, un solo
     * `applyChanges` y una sola reescritura del diario. Uno por uno, cada
     * renombre volvia a recorrer la ontologia y a copiar el diario entero.
     *
     * Quien llama ya comprobo que ninguna IRI destino este ocupada, y que
     * ningun destino es a la vez origen de otro renombre del mismo lote.
     *
     * @param renames IRI vieja -> IRI nueva.
     */
    private void applyRenames(Map<IRI, IRI> renames) {
        OWLObjectDuplicator duplicator = renamingDuplicator(renames);
        List<OWLOntologyChange> changes = renameChanges(renames, duplicator);

        // El diario es un listener, asi que va a ver estos cambios como N
        // bajas y N altas. Se lo deja como estaba y despues se reescribe:
        // un renombre no es una edicion de cada axioma que toca.
        Set<OWLAxiom> addedBefore = new LinkedHashSet<>(journalAdded);
        Set<OWLAxiom> removedBefore = new LinkedHashSet<>(journalRemoved);

        manager.applyChanges(changes);

        journalAdded.clear();
        journalAdded.addAll(rewrite(addedBefore, duplicator));
        journalRemoved.clear();
        journalRemoved.addAll(rewrite(removedBefore, duplicator));
        // Las fusiones anteriores hablan de axiomas del diario: si no se
        // reescriben igual, dejan de encontrarlos.
        for (MergeRecord record : journalMerges) {
            record.added = rewrite(record.added, duplicator);
            record.removed = rewrite(record.removed, duplicator);
            IRI survivor = renames.get(IRI.create(record.newIri));
            if (survivor != null) {
                record.newIri = survivor.toString();
            }
        }

        for (Map.Entry<IRI, IRI> rename : renames.entrySet()) {
            recordRename(rename.getKey().toString(), rename.getValue().toString());
        }
    }

    /**
     * Anota un renombre, componiendolo con los que ya habia.
     *
     * `a -> b` seguido de `b -> c` es `a -> c`: los pasos intermedios no son
     * estados a los que nadie pueda volver. Y si vuelve al origen, la entrada
     * desaparece en vez de quedar como un renombre a si mismo.
     *
     * @param oldIRI la IRI que tenia.
     * @param newIRI la que pasa a tener.
     */
    private void recordRename(String oldIRI, String newIRI) {
        String source = journalRenameSources.getOrDefault(oldIRI, oldIRI);

        String previous = journalRenames.remove(source);
        if (previous != null) {
            journalRenameSources.remove(previous);
        }
        if (!source.equals(newIRI)) {
            journalRenames.put(source, newIRI);
            journalRenameSources.put(newIRI, source);
        }
    }

    /**
     * Renombra sin permitir fusionar.
     *
     * Es el caso normal: si la IRI destino esta ocupada se rechaza y avisa, para
     * que la pantalla pueda ofrecer la confirmacion.
     *
     * @param oldIRIStr la IRI actual.
     * @param newIRIStr la IRI nueva.
     * @return `"OK"`, o un texto que empieza con `ERROR:`.
     */
    public synchronized String renameEntity(String oldIRIStr, String newIRIStr) {
        return renameEntity(oldIRIStr, newIRIStr, false);
    }

    /**
     * Le cambia la IRI a una entidad, en todos los axiomas que la mencionan.
     *
     * No es un cambio local: renombrar una clase reescribe cada axioma donde
     * aparece. Se arma la lista de cambios entera y se aplica de una vez.
     *
     * Rechaza si la IRI destino ya esta ocupada. La OWL API no lo impide: sin
     * el chequeo, `changeIRI` fusiona las dos entidades en una sola y sin
     * avisar, que es tambien lo que hace Protege. Una fusion no se deshace
     * renombrando de vuelta —los axiomas de las dos quedan mezclados sin forma
     * de saber cuales eran de cual—, asi que tampoco se puede auditar como un
     * renombre.
     *
     * @param oldIRIStr la IRI actual.
     * @param newIRIStr la IRI nueva.
     * @param allowMerge si se acepta fusionar con la entidad que ya tiene esa IRI.
     * @return `"OK"`, `"OK:MERGED"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String renameEntity(String oldIRIStr, String newIRIStr, boolean allowMerge) {
        try {
            if (ontology == null) {
                return "ERROR:No hay ontologia cargada";
            }

            IRI oldIRI = IRI.create(oldIRIStr);
            IRI newIRI = IRI.create(newIRIStr);

            // Renombrar a la misma IRI no cambia nada y no es un error: la
            // entidad ya se llama asi. Va antes del chequeo de ocupacion, que
            // si no la encontraria a ella misma ocupando su propia IRI.
            if (oldIRI.equals(newIRI)) {
                return "OK";
            }

            // Renombrar sobre una IRI ocupada no renombra: fusiona las dos
            // entidades en una sola, y eso no se deshace renombrando de vuelta
            // —se perdio que axiomas eran de cual—. Asi que no se hace sin que
            // alguien lo pida sabiendo: el codigo al final del mensaje es lo que
            // le permite a la pantalla ofrecer la confirmacion en vez de mostrar
            // un error cualquiera.
            OWLEntity occupant = entityAt(newIRI);
            OWLEntity renamed = entityAt(oldIRI);

            // Si la IRI la ocupa una entidad de OTRO tipo, esto no fusiona nada:
            // deja la IRI siendo las dos cosas a la vez, que es punning. Y no se
            // puede deshacer, por un motivo peor que el de una fusion: como
            // `changeIRI` trabaja sobre la IRI y no sobre la entidad, renombrar
            // de vuelta se lleva tambien a la que ya estaba. Comprobado: una
            // propiedad que nadie toco termina con el nombre de la clase.
            //
            // Asi que no se ofrece confirmar. Sin codigo al final, la pantalla lo
            // muestra como lo que es: algo que no se va a hacer.
            if (occupant != null && renamed != null
                    && !occupant.getEntityType().equals(renamed.getEntityType())) {
                return "ERROR:Esa IRI ya la usa " + entityKindName(occupant)
                        + ", y lo que estas renombrando es " + entityKindName(renamed)
                        + ". Quedarian compartiendo la misma IRI, y despues no hay"
                        + " forma de separarlas: renombrar de vuelta se llevaria"
                        + " tambien a la que ya estaba. Elegi otra IRI.";
            }

            if (occupant != null && !allowMerge) {
                return "ERROR:Ya existe " + entityKindName(occupant)
                        + " con esa IRI. Continuar fusionaria las dos entidades"
                        + " en una sola.|IRI_EN_USO";
            }

            if (occupant == null) {
                applyRenames(Map.of(oldIRI, newIRI));
                return "OK";
            }

            // Una fusion si se audita axioma por axioma: es la unica forma de
            // poder volver atras, porque enumera en vez de inferir. El diario
            // la ve como bajas y altas, que es lo que se quiere, y se anota
            // aparte cuales fueron, para mostrarlos bajo la fusion.
            Map<IRI, IRI> merge = Map.of(oldIRI, newIRI);
            List<OWLOntologyChange> changes = renameChanges(merge, renamingDuplicator(merge));
            manager.applyChanges(changes);

            MergeRecord record = new MergeRecord();
            record.oldIri = oldIRIStr;
            record.newIri = newIRIStr;
            for (OWLOntologyChange change : changes) {
                if (change.isAddAxiom()) {
                    record.added.add(change.getAxiom());
                } else if (change.isRemoveAxiom()) {
                    record.removed.add(change.getAxiom());
                }
            }
            journalMerges.add(record);
            return "OK:MERGED";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }


    /**
     * Deja de relacionar dos individuos por una propiedad.
     *
     * @param subjectIRI el individuo de origen.
     * @param propertyIRI la propiedad.
     * @param objectIRI el individuo de destino.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
	public synchronized String removeObjectPropertyAssertion(String subjectIRI, String propertyIRI, String objectIRI) {
		try {
			if (ontology == null) return "ERROR:No hay ontologia cargada";
			OWLDataFactory factory = manager.getOWLDataFactory();
			OWLNamedIndividual subject = factory.getOWLNamedIndividual(IRI.create(subjectIRI));
			OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
			OWLNamedIndividual object = factory.getOWLNamedIndividual(IRI.create(objectIRI));
			OWLAxiom axiom = factory.getOWLObjectPropertyAssertionAxiom(property, subject, object);
			removeIgnoringAnnotations(axiom);
			return "OK";
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

    /**
     * Deja de declarar que esas clases no comparten individuos.
     *
     * @param classIRIs las clases del axioma, todas: quitar no lo reescribe sin alguna.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDisjointClasses(List<String> classIRIs) {
        return this.<OWLClass>applyNaryAxiom(classIRIs, OWLDataFactory::getOWLClass,
                OWLDataFactory::getOWLDisjointClassesAxiom, false);
    }

    /**
     * Deja de declarar que una clase es exactamente la union de otras, disjuntas entre si.
     *
     * @param classIRI la clase.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDisjointUnion(String targetClassIRI, List<String> componentClassIRIs) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLClass targetClass = factory.getOWLClass(IRI.create(targetClassIRI));
            List<OWLClass> components = new ArrayList<>();
            for (String iri : componentClassIRIs) {
                components.add(factory.getOWLClass(IRI.create(iri)));
            }
            OWLAxiom axiom = factory.getOWLDisjointUnionAxiom(targetClass, components);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que una propiedad de objeto es subpropiedad de otra.
     *
     * @param subIRI la subpropiedad.
     * @param superIRI la superpropiedad.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeSubObjectPropertyOf(String subPropertyIRI, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty subProp = factory.getOWLObjectProperty(IRI.create(subPropertyIRI));
            OWLObjectProperty superProp = factory.getOWLObjectProperty(IRI.create(superPropertyIRI));
            OWLAxiom axiom = factory.getOWLSubObjectPropertyOfAxiom(subProp, superProp);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Le saca una caracteristica logica a una propiedad de objeto.
     *
     * @param propertyIRI la propiedad.
     * @param characteristic cual: functional, transitive, symmetric....
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeObjectPropertyCharacteristic(String propertyIRI, String characteristic) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLAxiom axiom = buildObjectPropertyCharacteristicAxiom(factory, property, characteristic);
            if (axiom == null) {
                return "ERROR:Caracteristica no soportada: " + characteristic;
            }
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Arma el axioma que le da una caracteristica logica a una propiedad.
     *
     * Cada caracteristica es un tipo de axioma distinto en la OWL API, asi que el
     * nombre que llega por HTTP se traduce aca a la fabrica que corresponde.
     *
     * @param factory la fabrica de objetos de la OWL API.
     * @param propertyIRI la propiedad.
     * @param characteristic cual: functional, transitive, symmetric....
     * @return el axioma, o null si la caracteristica no se reconoce.
     */
    private OWLAxiom buildObjectPropertyCharacteristicAxiom(
            OWLDataFactory factory, OWLObjectProperty property, String characteristic) {
        switch (characteristic.toLowerCase()) {
            case "functional":
                return factory.getOWLFunctionalObjectPropertyAxiom(property);
            case "inverse_functional":
                return factory.getOWLInverseFunctionalObjectPropertyAxiom(property);
            case "transitive":
                return factory.getOWLTransitiveObjectPropertyAxiom(property);
            case "symmetric":
                return factory.getOWLSymmetricObjectPropertyAxiom(property);
            case "asymmetric":
                return factory.getOWLAsymmetricObjectPropertyAxiom(property);
            case "reflexive":
                return factory.getOWLReflexiveObjectPropertyAxiom(property);
            case "irreflexive":
                return factory.getOWLIrreflexiveObjectPropertyAxiom(property);
            default:
                return null;
        }
    }

    /**
     * Declara que dos propiedades de objeto significan lo mismo.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addEquivalentObjectProperties(String propertyA_IRI, String propertyB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty propA = factory.getOWLObjectProperty(IRI.create(propertyA_IRI));
            OWLObjectProperty propB = factory.getOWLObjectProperty(IRI.create(propertyB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentObjectPropertiesAxiom(propA, propB);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos propiedades de objeto significan lo mismo.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeEquivalentObjectProperties(String propertyA_IRI, String propertyB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty propA = factory.getOWLObjectProperty(IRI.create(propertyA_IRI));
            OWLObjectProperty propB = factory.getOWLObjectProperty(IRI.create(propertyB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentObjectPropertiesAxiom(propA, propB);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que esas propiedades de objeto nunca se dan a la vez entre los mismos individuos.
     *
     * @param propertyIRIs las propiedades, al menos dos.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addDisjointObjectProperties(List<String> propertyIRIs) {
        return this.<OWLObjectProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLObjectProperty,
                OWLDataFactory::getOWLDisjointObjectPropertiesAxiom, true);
    }

    /**
     * Deja de declarar que esas propiedades de objeto nunca se dan a la vez entre los mismos individuos.
     *
     * @param propertyIRIs las propiedades del axioma, todas.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDisjointObjectProperties(List<String> propertyIRIs) {
        return this.<OWLObjectProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLObjectProperty,
                OWLDataFactory::getOWLDisjointObjectPropertiesAxiom, false);
    }

    /**
     * Declara que dos propiedades de objeto son inversas: si vale una en un sentido, vale la otra en el contrario.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addInverseObjectProperties(String propertyIRI, String inversePropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLObjectProperty inverseProp = factory.getOWLObjectProperty(IRI.create(inversePropertyIRI));
            OWLAxiom axiom = factory.getOWLInverseObjectPropertiesAxiom(prop, inverseProp);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos propiedades de objeto son inversas: si vale una en un sentido, vale la otra en el contrario.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeInverseObjectProperties(String propertyIRI, String inversePropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLObjectProperty inverseProp = factory.getOWLObjectProperty(IRI.create(inversePropertyIRI));
            OWLAxiom axiom = factory.getOWLInverseObjectPropertiesAxiom(prop, inverseProp);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara de que clase salen las relaciones de una propiedad de objeto.
     *
     * @param propertyIRI la propiedad.
     * @param domainClassIRI la clase de origen.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addObjectPropertyDomain(String propertyIRI, String domainClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLClass domainClass = factory.getOWLClass(IRI.create(domainClassIRI));
            OWLAxiom axiom = factory.getOWLObjectPropertyDomainAxiom(prop, domainClass);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar de que clase salen las relaciones de una propiedad de objeto.
     *
     * @param propertyIRI la propiedad.
     * @param domainClassIRI la clase de origen.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeObjectPropertyDomain(String propertyIRI, String domainClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLClass domainClass = factory.getOWLClass(IRI.create(domainClassIRI));
            OWLAxiom axiom = factory.getOWLObjectPropertyDomainAxiom(prop, domainClass);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara a que clase llegan las relaciones de una propiedad de objeto.
     *
     * @param propertyIRI la propiedad.
     * @param rangeClassIRI la clase de destino.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addObjectPropertyRange(String propertyIRI, String rangeClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLClass rangeClass = factory.getOWLClass(IRI.create(rangeClassIRI));
            OWLAxiom axiom = factory.getOWLObjectPropertyRangeAxiom(prop, rangeClass);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar a que clase llegan las relaciones de una propiedad de objeto.
     *
     * @param propertyIRI la propiedad.
     * @param rangeClassIRI la clase de destino.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeObjectPropertyRange(String propertyIRI, String rangeClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLObjectProperty prop = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLClass rangeClass = factory.getOWLClass(IRI.create(rangeClassIRI));
            OWLAxiom axiom = factory.getOWLObjectPropertyRangeAxiom(prop, rangeClass);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que una propiedad de datos es subpropiedad de otra.
     *
     * @param subIRI la subpropiedad.
     * @param superIRI la superpropiedad.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeSubDataPropertyOf(String subPropertyIRI, String superPropertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty subProp = factory.getOWLDataProperty(IRI.create(subPropertyIRI));
            OWLDataProperty superProp = factory.getOWLDataProperty(IRI.create(superPropertyIRI));
            OWLAxiom axiom = factory.getOWLSubDataPropertyOfAxiom(subProp, superProp);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que dos propiedades de datos significan lo mismo.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addEquivalentDataProperties(String propertyA_IRI, String propertyB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty propA = factory.getOWLDataProperty(IRI.create(propertyA_IRI));
            OWLDataProperty propB = factory.getOWLDataProperty(IRI.create(propertyB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentDataPropertiesAxiom(propA, propB);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos propiedades de datos significan lo mismo.
     *
     * @param firstIRI una propiedad.
     * @param secondIRI la otra.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeEquivalentDataProperties(String propertyA_IRI, String propertyB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty propA = factory.getOWLDataProperty(IRI.create(propertyA_IRI));
            OWLDataProperty propB = factory.getOWLDataProperty(IRI.create(propertyB_IRI));
            OWLAxiom axiom = factory.getOWLEquivalentDataPropertiesAxiom(propA, propB);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que esas propiedades de datos nunca se dan a la vez sobre el mismo individuo.
     *
     * @param propertyIRIs las propiedades, al menos dos.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addDisjointDataProperties(List<String> propertyIRIs) {
        return this.<OWLDataProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLDataProperty,
                OWLDataFactory::getOWLDisjointDataPropertiesAxiom, true);
    }

    /**
     * Deja de declarar que esas propiedades de datos nunca se dan a la vez sobre el mismo individuo.
     *
     * @param propertyIRIs las propiedades del axioma, todas.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDisjointDataProperties(List<String> propertyIRIs) {
        return this.<OWLDataProperty>applyNaryAxiom(propertyIRIs, OWLDataFactory::getOWLDataProperty,
                OWLDataFactory::getOWLDisjointDataPropertiesAxiom, false);
    }

    /**
     * Declara de que clase salen los valores de una propiedad de datos.
     *
     * @param propertyIRI la propiedad.
     * @param domainClassIRI la clase de origen.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addDataPropertyDomain(String propertyIRI, String domainClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLClass domainClass = factory.getOWLClass(IRI.create(domainClassIRI));
            OWLAxiom axiom = factory.getOWLDataPropertyDomainAxiom(property, domainClass);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar de que clase salen los valores de una propiedad de datos.
     *
     * @param propertyIRI la propiedad.
     * @param domainClassIRI la clase de origen.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDataPropertyDomain(String propertyIRI, String domainClassIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLClass domainClass = factory.getOWLClass(IRI.create(domainClassIRI));
            OWLAxiom axiom = factory.getOWLDataPropertyDomainAxiom(property, domainClass);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara de que tipo son los valores de una propiedad de datos.
     *
     * @param propertyIRI la propiedad.
     * @param rangeIRI el tipo de dato.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addDataPropertyRange(String propertyIRI, String rangeDataTypeIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLDatatype dataType = factory.getOWLDatatype(IRI.create(rangeDataTypeIRI));
            OWLAxiom axiom = factory.getOWLDataPropertyRangeAxiom(property, dataType);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar de que tipo son los valores de una propiedad de datos.
     *
     * @param propertyIRI la propiedad.
     * @param rangeIRI el tipo de dato.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDataPropertyRange(String propertyIRI, String rangeDataTypeIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLDatatype dataType = factory.getOWLDatatype(IRI.create(rangeDataTypeIRI));
            OWLAxiom axiom = factory.getOWLDataPropertyRangeAxiom(property, dataType);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que una propiedad de datos admite un solo valor por individuo.
     *
     * @param propertyIRI la propiedad.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDataPropertyFunctional(String propertyIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLAxiom axiom = factory.getOWLFunctionalDataPropertyAxiom(property);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que dos individuos **no** estan relacionados por una propiedad.
     *
     * No es lo mismo que no declarar la relacion: esto afirma que no se da, y
     * un razonador lo usa para detectar contradicciones.
     *
     * @param subjectIRI el individuo de origen.
     * @param propertyIRI la propiedad.
     * @param objectIRI el individuo de destino.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addNegativeObjectPropertyAssertion(String subjectIRI, String propertyIRI, String objectIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual subject = factory.getOWLNamedIndividual(IRI.create(subjectIRI));
            OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLNamedIndividual object = factory.getOWLNamedIndividual(IRI.create(objectIRI));
            OWLAxiom axiom = factory.getOWLNegativeObjectPropertyAssertionAxiom(property, subject, object);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos individuos no estan relacionados por una propiedad.
     *
     * @param subjectIRI el individuo de origen.
     * @param propertyIRI la propiedad.
     * @param objectIRI el individuo de destino.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeNegativeObjectPropertyAssertion(String subjectIRI, String propertyIRI, String objectIRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual subject = factory.getOWLNamedIndividual(IRI.create(subjectIRI));
            OWLObjectProperty property = factory.getOWLObjectProperty(IRI.create(propertyIRI));
            OWLNamedIndividual object = factory.getOWLNamedIndividual(IRI.create(objectIRI));
            OWLAxiom axiom = factory.getOWLNegativeObjectPropertyAssertionAxiom(property, subject, object);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que un individuo **no** tiene ese valor en esa propiedad.
     *
     * @param subjectIRI el individuo.
     * @param propertyIRI la propiedad.
     * @param value el valor negado.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addNegativeDataPropertyAssertion(String individualIRI, String propertyIRI, String value) {
        return addNegativeDataPropertyAssertion(individualIRI, propertyIRI, value, "", "");
    }

    /** Declara que un individuo no tiene ese valor, con su tipo. */
    public synchronized String addNegativeDataPropertyAssertion(String individualIRI,
            String propertyIRI, String value, String datatype, String lang) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));
            OWLAxiom axiom = factory.getOWLNegativeDataPropertyAssertionAxiom(
                    property, individual, typedLiteral(property, value, datatype, lang));
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que un individuo no tiene ese valor.
     *
     * @param subjectIRI el individuo.
     * @param propertyIRI la propiedad.
     * @param value el valor.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeNegativeDataPropertyAssertion(String individualIRI, String propertyIRI, String value) {
        return removeNegativeDataPropertyAssertion(individualIRI, propertyIRI, value, "", "");
    }

    /** Deja de declarar que un individuo no tiene ese valor; con tipo, exactamente ese. */
    public synchronized String removeNegativeDataPropertyAssertion(String individualIRI,
            String propertyIRI, String value, String datatype, String lang) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual individual = factory.getOWLNamedIndividual(IRI.create(individualIRI));
            OWLDataProperty property = factory.getOWLDataProperty(IRI.create(propertyIRI));

            for (OWLNegativeDataPropertyAssertionAxiom axiom
                    : ontology.getNegativeDataPropertyAssertionAxioms(individual)) {
                if (axiom.getProperty().equals(property)
                        && sameValue(axiom.getObject(), value, datatype, lang)) {
                    ontology.removeAxiom(axiom);
                    return "OK";
                }
            }
            return "ERROR:El individuo no tiene declarado que no tenga ese valor";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos individuos son la misma cosa con dos nombres.
     *
     * @param firstIRI un individuo.
     * @param secondIRI el otro.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeSameIndividual(String indA_IRI, String indB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual indA = factory.getOWLNamedIndividual(IRI.create(indA_IRI));
            OWLNamedIndividual indB = factory.getOWLNamedIndividual(IRI.create(indB_IRI));
            OWLAxiom axiom = factory.getOWLSameIndividualAxiom(indA, indB);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar que dos individuos son cosas distintas.
     *
     * Sin esta declaracion dos individuos podrian ser el mismo: OWL no asume
     * que nombres distintos nombren cosas distintas.
     *
     * @param firstIRI un individuo.
     * @param secondIRI el otro.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeDifferentIndividuals(String indA_IRI, String indB_IRI) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLNamedIndividual indA = factory.getOWLNamedIndividual(IRI.create(indA_IRI));
            OWLNamedIndividual indB = factory.getOWLNamedIndividual(IRI.create(indB_IRI));
            OWLAxiom axiom = factory.getOWLDifferentIndividualsAxiom(indA, indB);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Declara que ciertas propiedades identifican univocamente a los individuos de una clase.
     *
     * Es la clave primaria de la clase: dos individuos con los mismos valores en
     * esas propiedades son el mismo individuo.
     *
     * @param classIRI la clase.
     * @param objectPropertyIRIs las propiedades de objeto que forman la clave.
     * @param dataPropertyIRIs las propiedades de datos que forman la clave.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String addHasKey(String classIRI, List<String> objectPropertyIRIs, List<String> dataPropertyIRIs) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLAxiom axiom = buildHasKeyAxiom(factory, classIRI, objectPropertyIRIs, dataPropertyIRIs);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Deja de declarar la clave de una clase.
     *
     * @param classIRI la clase.
     * @return `"OK"`, o un texto que empieza con `ERROR:` y explica que fallo.
     */
    public synchronized String removeHasKey(String classIRI, List<String> objectPropertyIRIs, List<String> dataPropertyIRIs) {
        try {
            if (ontology == null) return "ERROR:No hay ontologia cargada";
            OWLDataFactory factory = manager.getOWLDataFactory();
            OWLAxiom axiom = buildHasKeyAxiom(factory, classIRI, objectPropertyIRIs, dataPropertyIRIs);
            removeIgnoringAnnotations(axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Arma el axioma que declara la clave de una clase.
     *
     * @param factory la fabrica de objetos de la OWL API.
     * @param classIRI la clase.
     * @param objectPropertyIRIs las propiedades de objeto de la clave.
     * @param dataPropertyIRIs las propiedades de datos de la clave.
     * @return el axioma armado.
     */
    private OWLAxiom buildHasKeyAxiom(
            OWLDataFactory factory, String classIRI, List<String> objectPropertyIRIs, List<String> dataPropertyIRIs) {
        OWLClass owlClass = factory.getOWLClass(IRI.create(classIRI));
        List<OWLPropertyExpression> keyProperties = new ArrayList<>();
        if (objectPropertyIRIs != null) {
            for (String iri : objectPropertyIRIs) {
                keyProperties.add(factory.getOWLObjectProperty(IRI.create(iri)));
            }
        }
        if (dataPropertyIRIs != null) {
            for (String iri : dataPropertyIRIs) {
                keyProperties.add(factory.getOWLDataProperty(IRI.create(iri)));
            }
        }
        return factory.getOWLHasKeyAxiom(owlClass, keyProperties);
    }

    /**
     * Los axiomas que declaran que una propiedad de objeto es subpropiedad de otra.
     *
     * @return una fila por axioma, con sus columnas nombradas.
     */
    public synchronized List<String> getSubObjectPropertyRelations() {
        List<String> result = new ArrayList<>();
        if (ontology == null) return result;

        for (OWLSubObjectPropertyOfAxiom axiom : ontology.getAxioms(AxiomType.SUB_OBJECT_PROPERTY)) {
            if (axiom.getSubProperty().isNamed() && axiom.getSuperProperty().isNamed()) {
                String sub = axiom.getSubProperty().asOWLObjectProperty().getIRI().toString();
                String sup = axiom.getSuperProperty().asOWLObjectProperty().getIRI().toString();
                result.add(sub + "||" + sup);
            }
        }
        Collections.sort(result);
        return result;
    }

    /**
     * Los axiomas que declaran que una propiedad de datos es subpropiedad de otra.
     *
     * @return una fila por axioma, con sus columnas nombradas.
     */
    public synchronized List<String> getSubDataPropertyRelations() {
        List<String> result = new ArrayList<>();
        if (ontology == null) return result;

        for (OWLSubDataPropertyOfAxiom axiom : ontology.getAxioms(AxiomType.SUB_DATA_PROPERTY)) {
            if (!axiom.getSubProperty().isAnonymous() && !axiom.getSuperProperty().isAnonymous()) {
                String sub = axiom.getSubProperty().asOWLDataProperty().getIRI().toString();
                String sup = axiom.getSuperProperty().asOWLDataProperty().getIRI().toString();
                result.add(sub + "||" + sup);
            }
        }
        Collections.sort(result);
        return result;
    }

    /**
     * Describe como el editor puede presentar un axioma.
     *
     * Una entrada estructurada contiene los campos que necesita el editor
     * existente. Los constructos no soportados conservan el mismo tipo de
     * axioma OWL pero exponen un mapa de campos vacio, para que el frontend
     * use el editor Manchester sin perder la semantica original.
     */
    private static final class AxiomListEntry {
        private final String typeId;
        private final String category;
        private final boolean structured;
        private final Map<String, String> fields;
        private final String logic;
        /** La misma notacion logica, con las IRIs sin resolver. */
        private final String logicIris;
        private final String manchester;

        /** Arma la descripcion de un axioma para el panel. */
        private AxiomListEntry(
                String typeId,
                String category,
                boolean structured,
                Map<String, String> fields,
                String logic,
                String logicIris,
                String manchester) {
            this.typeId = typeId;
            this.category = category;
            this.structured = structured;
            this.fields = fields;
            this.logic = logic;
            this.logicIris = logicIris;
            this.manchester = manchester;
        }
    }

    /** El orden de la pestania de axiomas: por categoria, tipo y notacion logica. */
    private static final Comparator<AxiomListEntry> AXIOM_LIST_ORDER =
            Comparator.comparing((AxiomListEntry e) -> e.category)
                    .thenComparing(e -> e.typeId)
                    .thenComparing(e -> e.logic);

    /**
     * Registra los cambios de axiomas en la ontología.
     *
     * Si un axioma entra y después sale, entonces deja las cosas como estaban.
     *
     * Solo cuenta lo que le pasa a ESTA ontologia. Un manager puede tener varias
     * cargadas —las que entran por `owl:imports` viven ahi tambien— y el listener
     * va sobre el manager, asi que se entera de todas. El commit guarda este
     * archivo y no las importadas: anotar un cambio de una importada diria que
     * cambio algo que el guardado no contiene.
     *
     * Y solo los cambios de axiomas. Cambiar la IRI de la ontologia o anotarla
     * si va al archivo y no llega por aca: un `SetOntologyID` y un
     * `AddOntologyAnnotation` no traen axioma. Eso se mide por foto, en
     * `headerRows`. Declarar un `owl:imports` todavia no tiene endpoint; si
     * algun dia lo tiene, hay que sumarlo a la foto o va a quedar guardado sin
     * figurar en la auditoria.
     */
    private void journal(List<? extends OWLOntologyChange> changes) {
        synchronized (this) {
            for (OWLOntologyChange change : changes) {
                if (!change.isAxiomChange() || !change.getOntology().equals(ontology)) {
                    continue;
                }

                OWLAxiom axiom = change.getAxiom();
                if (axiomEdit != null) {
                    (change.isAddAxiom() ? axiomEdit.added : axiomEdit.removed).add(axiom);
                }
                if (change.isAddAxiom()) {
                    if (!journalRemoved.remove(axiom)) {
                        journalAdded.add(axiom);
                    }
                } else if (!journalAdded.remove(axiom)) {
                    journalRemoved.add(axiom);
                }
            }
        }
    }

    /**
     * Quita un axioma armado a partir de sus partes, con o sin anotaciones.
     *
     * Los metodos de quitar arman el axioma que se pidio, y ese axioma no trae
     * anotaciones: preguntar por el tal cual no encontraba uno anotado —la
     * procedencia de un SubClassOf en OBO, un comentario puesto con el `@`—, y
     * no se quitaba aunque se respondiera OK. Se van con sus anotaciones, que
     * son suyas, como en `removeManchesterAxiom`.
     *
     * @param axiom el axioma, sin anotaciones.
     */
    private void removeIgnoringAnnotations(OWLAxiom axiom) {
        manager.removeAxioms(ontology, ontology.getAxiomsIgnoreAnnotations(axiom));
    }

    /**
     * Lo que entra y sale mientras se edita un axioma.
     *
     * Editar un axioma es quitar el de antes y agregar el nuevo, por los mismos
     * caminos que cualquier alta y baja, que son muchos: un metodo por tipo en el
     * editor estructurado, y el parser en el de Manchester. En vez de que cada
     * uno sepa de anotaciones, el diario anota aca lo que pasa entre
     * `beginAxiomEdit` y `finishAxiomEdit`: lo que sale llega con sus
     * anotaciones puestas, y al cerrar pasan a lo que entro.
     */
    private static final class AxiomEdit {
        final List<OWLAxiom> removed = new ArrayList<>();
        final List<OWLAxiom> added = new ArrayList<>();
    }

    /** La edicion de axioma en curso, o null. */
    private AxiomEdit axiomEdit;

    /**
     * Empieza a editar un axioma: lo que se quite y agregue hasta
     * `finishAxiomEdit` es una sola edicion.
     *
     * Empezar descarta una edicion anterior que no se cerro: la dejo un pedido
     * que se corto, y lo suyo ya quedo aplicado como altas y bajas sueltas.
     *
     * @return "OK", o un texto que empieza con "ERROR:".
     */
    public synchronized String beginAxiomEdit() {
        if (ontology == null) return "ERROR:No hay ontologia cargada";
        axiomEdit = new AxiomEdit();
        return "OK";
    }

    /**
     * Cierra la edicion: el axioma nuevo se queda con las anotaciones del de antes.
     *
     * Es lo que hace Protege al editar un axioma. Las anotaciones de todo lo que
     * salio se juntan, sin repetir, con las que el nuevo ya tuviera. Si no entro
     * nada —el axioma nuevo ya estaba en la ontologia—, no hay a quien pasarselas
     * y la respuesta lo dice.
     *
     * @return `{"carried": cuantas anotaciones tenia lo que salio, "annotated":
     *         a cuantos axiomas nuevos se les pasaron}`, o un "ERROR:".
     */
    public synchronized String finishAxiomEdit() {
        AxiomEdit edit = axiomEdit;
        // Antes de tocar nada: lo que se haga desde aca no es parte de la edicion.
        axiomEdit = null;
        if (edit == null) return "ERROR:No hay una edicion de axioma en curso";

        Set<OWLAnnotation> carried = new LinkedHashSet<>();
        for (OWLAxiom removed : edit.removed) {
            carried.addAll(removed.getAnnotations());
        }
        int annotated = 0;
        if (!carried.isEmpty()) {
            for (OWLAxiom added : edit.added) {
                if (!ontology.containsAxiom(added)) {
                    continue;
                }
                Set<OWLAnnotation> merged = new LinkedHashSet<>(added.getAnnotations());
                merged.addAll(carried);
                if (merged.size() == added.getAnnotations().size()) {
                    continue;
                }
                manager.removeAxiom(ontology, added);
                manager.addAxiom(ontology, added.getAxiomWithoutAnnotations().getAnnotatedAxiom(merged));
                annotated++;
            }
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("carried", carried.size());
        payload.put("annotated", annotated);
        return OntologyJson.write(payload);
    }

    /**
     * Deshace la edicion: vuelve lo que salio, tal cual, y se va lo que entro.
     *
     * Es para cuando el axioma nuevo no se pudo agregar —no parsea, nombra algo
     * que no existe—: el de antes vuelve con sus anotaciones, y no rearmado a
     * partir de su texto, que las perderia.
     *
     * @return "OK".
     */
    public synchronized String abortAxiomEdit() {
        AxiomEdit edit = axiomEdit;
        axiomEdit = null;
        if (edit != null && ontology != null) {
            for (OWLAxiom added : edit.added) {
                manager.removeAxiom(ontology, added);
            }
            for (OWLAxiom removed : edit.removed) {
                manager.addAxiom(ontology, removed);
            }
        }
        return "OK";
    }

    /**
     * Si hay algun cambio neto sin guardar.
     *
     * No alcanza con comparar numeros de revision: agregar una clase y borrarla
     * mueve la revision dos veces y deja el modelo igual que antes.
     */
    public synchronized boolean hasPendingChanges() {
        return !journalAdded.isEmpty() || !journalRemoved.isEmpty()
                || !journalRenames.isEmpty() || !pendingHeaderChanges().isEmpty();
    }

    /**
     * Los cambios netos desde el ultimo guardado, en JSON.
     *
     * Misma forma que el diff entre dos archivos, asi que del otro lado la
     * auditoria se arma con el mismo codigo venga de un guardado o de una
     * restauracion.
     */
    public synchronized String getPendingChangesJson(int limit) {
        return DiffJson.fromAxioms(this, journalAdded, journalRemoved, journalRenames, limit);
    }

    /**
     * Los axiomas que se sacaron por su forma canonica, tal cual estaban.
     *
     * Volver a agregar uno rechazado tiene que dejar exactamente el axioma que
     * habia, y la forma canonica aplasta los espacios de los literales: por eso
     * se guarda el objeto que se saco y se usa ese al restaurarlo.
     */
    private final Map<String, OWLAxiom> removedByCanonical = new HashMap<>();

    /**
     * Si cada axioma, dado por su forma canonica, esta en la ontologia cargada.
     *
     * Es lo que usa la revision de un enriquecimiento para saber cuales de las
     * sugerencias de la API siguen en pie y cuales rechazo la persona, sin
     * depender de por donde las rechazo (el panel de revision o cualquier otra
     * edicion).
     *
     * @param canonicals los axiomas, en la forma de `canonicalAxiom`.
     * @return JSON con una lista de booleanos, en el mismo orden.
     */
    public synchronized String findCanonicalAxiomsJson(List<String> canonicals) {
        List<String> wanted = canonicals == null ? List.of() : new ArrayList<>(canonicals);
        Map<String, OWLAxiom> parsed = CanonicalAxioms.parse(wanted, this::canonicalAxiom);

        List<Boolean> present = new ArrayList<>(wanted.size());
        for (String canonical : wanted) {
            present.add(CanonicalAxioms.find(
                    ontology, canonical, parsed.get(canonical), this::canonicalAxiom) != null);
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("present", present);
        payload.put("unparsed", wanted.size() - parsed.size());
        try {
            return CANONICAL_MAPPER.writeValueAsString(payload);
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Agrega o saca axiomas dados por su forma canonica.
     *
     * Es como se rechaza (o se vuelve a aceptar) una sugerencia de la API de
     * enriquecimiento: rechazar un axioma que la API agrego es sacarlo, y
     * rechazar uno que quito es volver a ponerlo. Pasa por el manager como
     * cualquier edicion, asi que el diario de cambios lo registra igual.
     *
     * @param canonicals los axiomas.
     * @param add true para agregarlos, false para sacarlos.
     * @return JSON con `applied` (cuantos cambiaron), `unchanged` (los que ya
     *     estaban como se pedia) y `failed` (los que no se pudieron leer).
     */
    public synchronized String applyCanonicalAxiomsJson(List<String> canonicals, boolean add) {
        if (ontology == null) {
            return "ERROR:No hay ontologia cargada";
        }

        List<String> wanted = canonicals == null ? List.of() : new ArrayList<>(canonicals);
        Map<String, OWLAxiom> parsed = CanonicalAxioms.parse(wanted, this::canonicalAxiom);

        int applied = 0;
        List<String> unchanged = new ArrayList<>();
        List<String> failed = new ArrayList<>();
        for (String canonical : wanted) {
            if (add) {
                // Lo que se saco desde aca vuelve tal cual, y se pregunta por ese
                // objeto y no por la forma: con nodos en blanco, otro axioma con
                // la misma forma (el topping de al lado) haria creer que ya esta,
                // y de dos rechazados volvia uno solo.
                OWLAxiom removed = removedByCanonical.remove(canonical);
                if (removed != null) {
                    if (ontology.containsAxiom(removed)) {
                        unchanged.add(canonical);
                    } else {
                        manager.addAxiom(ontology, removed);
                        applied++;
                    }
                    continue;
                }
                if (CanonicalAxioms.find(
                        ontology, canonical, parsed.get(canonical), this::canonicalAxiom) != null) {
                    unchanged.add(canonical);
                    continue;
                }
                OWLAxiom axiom = parsed.get(canonical);
                if (axiom == null) {
                    failed.add(canonical);
                    continue;
                }
                manager.addAxiom(ontology, axiom);
                applied++;
            } else {
                OWLAxiom existing = CanonicalAxioms.find(
                        ontology, canonical, parsed.get(canonical), this::canonicalAxiom);
                if (existing == null) {
                    if (parsed.get(canonical) == null) {
                        failed.add(canonical);
                    } else {
                        unchanged.add(canonical);
                    }
                    continue;
                }
                manager.removeAxiom(ontology, existing);
                removedByCanonical.put(canonical, existing);
                applied++;
            }
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("applied", applied);
        payload.put("unchanged", unchanged);
        payload.put("failed", failed);
        try {
            return CANONICAL_MAPPER.writeValueAsString(payload);
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper CANONICAL_MAPPER =
            new com.fasterxml.jackson.databind.ObjectMapper();

    /**
     * Todos los axiomas de la ontologia cargada.
     *
     * Sin filtrar nada, a diferencia de `getAxioms()`: el diff que compara dos
     * estados necesita tambien las declaraciones y las anotaciones. Crear una
     * clase produce una sola declaracion y ponerle un rdfs:label una sola
     * anotacion; dejarlas afuera haria que esos cambios no figuren en ningun
     * lado.
     */
    synchronized Set<OWLAxiom> allAxioms() {
        return ontology == null ? Set.of() : new LinkedHashSet<>(ontology.getAxioms());
    }

    /**
     * La IRI de la entidad sobre la que trata el axioma, cuando se puede decir.
     *
     * La auditoria la necesita: identifica la entidad y es lo que se busca. El
     * Manchester ya no sirve para sacarla, porque va con nombres visibles.
     *
     * Solo los casos que `fields` no cubre. Para los axiomas estructurados, del
     * otro lado ya se resuelve el sujeto a partir de sus campos, que llevan la
     * IRI completa.
     */
    private String axiomSubject(OWLAxiom axiom) {
        if (axiom instanceof OWLDeclarationAxiom declaration) {
            return declaration.getEntity().getIRI().toString();
        }
        if (axiom instanceof OWLAnnotationAssertionAxiom annotation
                && annotation.getSubject() instanceof IRI subject) {
            return subject.toString();
        }
        return "";
    }

    /**
     * Que clase de entidad es el sujeto: clase, individuo o propiedad.
     *
     * Sin esto una declaracion se audita como "Axiom", que no dice nada. Crear
     * una clase tiene que quedar registrado como una clase.
     */
    private String axiomSubjectKind(OWLAxiom axiom) {
        if (!(axiom instanceof OWLDeclarationAxiom declaration)) {
            return "";
        }
        return entityTypeValue(declaration.getEntity());
    }

    /**
     * El tipo de una entidad tal como lo nombra la auditoria.
     *
     * Son los valores de `OntologyEntityType` del lado de Django. Una propiedad
     * de anotacion o un tipo de dato no tienen el suyo y devuelven vacio: quien
     * llama decide con que caer.
     *
     * @param entity la entidad.
     * @return el valor, o vacio si la auditoria no tiene uno para su tipo.
     */
    static String entityTypeValue(OWLEntity entity) {
        if (entity.isOWLClass()) {
            return "OntologyClass";
        }
        if (entity.isOWLNamedIndividual()) {
            return "Individual";
        }
        if (entity.isOWLObjectProperty()) {
            return "ObjectProperty";
        }
        if (entity.isOWLDataProperty()) {
            return "DataProperty";
        }
        if (entity.isOWLAnnotationProperty()) {
            return "AnnotationProperty";
        }
        if (entity.isOWLDatatype()) {
            return "Datatype";
        }
        return "";
    }

    /**
     * El tipo de la entidad que ocupa una IRI, como lo nombra la auditoria.
     *
     * Lo usa el renombre. La auditoria se arma antes de guardar, con la
     * ontologia todavia en memoria, y ahi la entidad renombrada ya esta bajo su
     * IRI nueva; renombrar no le cambia el tipo, asi que preguntarle a la nueva
     * es preguntarle a la vieja.
     *
     * @param iri la IRI.
     * @return el valor, o vacio si esta libre o su tipo no tiene uno.
     */
    synchronized String entityTypeAt(String iri) {
        if (ontology == null) {
            return "";
        }
        OWLEntity entity = entityAt(IRI.create(iri));
        return entity == null ? "" : entityTypeValue(entity);
    }

    /**
     * Si esa declaracion no aporta nada, porque algo mas nombra a la entidad.
     *
     * Una declaracion es contabilidad: dice que la entidad existe. Cuando otro
     * axioma ya la nombra, esa informacion esta igual y el serializador puede
     * escribirla o no sin cambiar el significado. En pizza los paises estan
     * escritos como `owl:Thing` y al guardar se normalizan a
     * `owl:NamedIndividual`, asi que aparecian cinco declaraciones "nuevas" que
     * nadie creo.
     *
     * Cuando nada mas la nombra, en cambio, la declaracion **es** el cambio:
     * crear una clase suelta no produce ningun otro axioma.
     */
    synchronized boolean isRedundantDeclaration(OWLAxiom axiom) {
        if (ontology == null || axiom.getAxiomType() != AxiomType.DECLARATION) {
            return false;
        }

        OWLEntity entity = ((OWLDeclarationAxiom) axiom).getEntity();
        for (OWLAxiom other : ontology.getReferencingAxioms(entity)) {
            if (other.getAxiomType() != AxiomType.DECLARATION) {
                return true;
            }
        }
        return false;
    }

    /**
     * Un axioma descrito como lo describe el listado del editor.
     *
     * Misma forma que `toAxiomJson`, pero como mapa: quien la consume la
     * serializa junto al resto en un solo JSON, en vez de una cadena por
     * elemento.
     *
     * El Manchester va con nombres visibles y no con las IRIs completas. El
     * listado del editor las escribe enteras porque ese texto vuelve al parser
     * al editar un axioma; esto es solo para leer —el diff de una restauracion—
     * y una IRI de pizza ocupa tres renglones.
     */
    synchronized Map<String, Object> describeAxiom(OWLAxiom axiom) {
        AxiomListEntry entry = buildAxiomListEntry(axiom);

        Map<String, Object> row = new LinkedHashMap<>();
        row.put("typeId", entry.typeId);
        row.put("category", entry.category);
        row.put("editor", entry.structured ? "structured" : "manchester");
        row.put("logic", entry.logic);
        // Para mostrar va 'manchester'.
        row.put("manchester", renderManchesterForDisplay(axiom));
        // El mismo Manchester pero con las IRIs enteras, que es lo que guarda la
        // auditoria. Un texto con los nombres ya resueltos queda congelado con
        // el modo de nombre que estaba puesto en ese momento, y despues el
        // historial mostraba `BaseDaPizza` mientras el arbol, con el mismo modo,
        // mostraba `PizzaBase`. Con las IRIs, el nombre se resuelve al dibujar y
        // toda la aplicacion dice lo mismo.
        row.put("manchesterIris", renderManchesterForAudit(axiom));
        // Para la auditoria va 'canonical'.
        row.put("canonical", canonicalAxiom(axiom));
        row.put("subject", axiomSubject(axiom));
        row.put("subjectKind", axiomSubjectKind(axiom));
        row.put("fields", new LinkedHashMap<>(entry.fields));
        // Las anotaciones del axioma, para mostrarlas. El Manchester no las
        // trae, asi que anotar un axioma se veia en la auditoria como dos filas
        // iguales —salio "A SubClassOf B", entro "A SubClassOf B"— aunque la
        // forma canonica las distinguiera.
        List<Map<String, String>> annotations = new ArrayList<>();
        for (OWLAnnotation annotation : axiom.getAnnotations()) {
            Map<String, String> entryRow = OntologyJson.annotationRow("",
                    annotation.getProperty().getIRI().toString(), annotation.getValue());
            entryRow.remove("subject");
            entryRow.remove("datatype");
            if (entryRow.get("lang").isEmpty()) {
                entryRow.remove("lang");
            }
            annotations.add(entryRow);
        }
        annotations.sort((a, b) -> (a.get("property") + a.get("value"))
                .compareTo(b.get("property") + b.get("value")));
        row.put("annotations", annotations);
        // El axioma como sujeto, relacion y objeto: lo que muestra la auditoria.
        row.put("sro", axiomParts(axiom));
        return row;
    }

    /**
     * El axioma en Manchester valido, con su marco, para la auditoria.
     *
     * La forma compacta (`A EquivalentTo B`) no es Manchester: le falta el
     * marco, y copiada a Protege no parsea. Se usa el mismo renderizador que
     * la pestania de axiomas (`Class: A EquivalentTo: B`) y se le suma el
     * marco de las anotaciones, que ahi no hace falta porque se editan desde
     * su panel. Lo que no tiene marco en Manchester —un axioma general como
     * `A and B SubClassOf C`— queda en la forma compacta.
     *
     * @param axiom el axioma.
     * @return el texto en una linea, con las IRIs enteras.
     */
    private String renderManchesterForAudit(OWLAxiom axiom) {
        String framed = renderManchesterFrame(axiom);
        if (framed == null && axiom instanceof OWLAnnotationAssertionAxiom annotation
                && annotation.getSubject() instanceof IRI subjectIri) {
            OWLEntity entity = entityAt(subjectIri);
            if (entity != null) {
                framed = manchesterFrameKeyword(entity) + ": " + manchesterShortForm(entity)
                        + " Annotations: " + manchesterShortForm(annotation.getProperty())
                        + " " + renderManchesterExpression(annotation.getValue());
            }
        }
        String text = framed != null ? framed : renderManchesterAxiomCompact(axiom);
        return text.replaceAll("\\s+", " ").trim();
    }

    /** La palabra con que abre el marco Manchester de una entidad. */
    private static String manchesterFrameKeyword(OWLEntity entity) {
        if (entity.isOWLClass()) return "Class";
        if (entity.isOWLObjectProperty()) return "ObjectProperty";
        if (entity.isOWLDataProperty()) return "DataProperty";
        if (entity.isOWLAnnotationProperty()) return "AnnotationProperty";
        if (entity.isOWLNamedIndividual()) return "Individual";
        return "Datatype";
    }

    // ------------------------------------------------------------------
    // Sujeto, relacion y objeto de un axioma
    // ------------------------------------------------------------------

    /**
     * Un axioma dicho como sujeto, relacion y objeto.
     *
     * Un axioma relaciona varias cosas, y mostrarlo por una sola entidad deja
     * la otra mitad afuera: `Food EquivalentTo Hot or Medium or Mild` no tiene
     * una "entidad", tiene dos lados. Casi todos los axiomas entran en tres
     * partes, y eso le da a la auditoria columnas que significan lo mismo en
     * todas las filas.
     *
     * Cada parte dice que es: una entidad con su tipo, una expresion anonima
     * con su forma (union, restriccion existencial...), un literal con su
     * idioma o su tipo, o una IRI suelta. La relacion es una palabra clave
     * (`subClassOf`) o, en una asercion o una anotacion, la propiedad misma.
     *
     * Los axiomas entre varios —clases disjuntas, individuos iguales— no tienen
     * un sujeto natural: va el primero con nombre, y el resto como objetos.
     *
     * @param axiom el axioma.
     * @return `subject`, `relation`, `objects` y `negated`; o null si el tipo de
     *     axioma no se contempla, y la pantalla lo muestra como antes.
     */
    Map<String, Object> axiomParts(OWLAxiom axiom) {
        if (axiom instanceof OWLSubClassOfAxiom a) {
            return parts(part(a.getSubClass()), keyword("subClassOf"), part(a.getSuperClass()));
        }
        if (axiom instanceof OWLEquivalentClassesAxiom a) {
            return nary(a.getOperandsAsList(), "equivalentTo", "equivalentAll");
        }
        if (axiom instanceof OWLDisjointClassesAxiom a) {
            return nary(a.getOperandsAsList(), "disjointWith", "disjointAll");
        }
        if (axiom instanceof OWLDisjointUnionAxiom a) {
            return parts(part(a.getOWLClass()), keyword("disjointUnionOf"),
                    partsOf(a.getClassExpressions()));
        }
        if (axiom instanceof OWLSubObjectPropertyOfAxiom a) {
            return parts(part(a.getSubProperty()), keyword("subPropertyOf"), part(a.getSuperProperty()));
        }
        if (axiom instanceof OWLSubDataPropertyOfAxiom a) {
            return parts(part(a.getSubProperty()), keyword("subPropertyOf"), part(a.getSuperProperty()));
        }
        if (axiom instanceof OWLSubAnnotationPropertyOfAxiom a) {
            return parts(part(a.getSubProperty()), keyword("subPropertyOf"), part(a.getSuperProperty()));
        }
        if (axiom instanceof OWLEquivalentObjectPropertiesAxiom a) {
            return nary(sortedObjects(a.getProperties()), "equivalentTo", "equivalentAll");
        }
        if (axiom instanceof OWLDisjointObjectPropertiesAxiom a) {
            return nary(sortedObjects(a.getProperties()), "disjointWith", "disjointAll");
        }
        if (axiom instanceof OWLEquivalentDataPropertiesAxiom a) {
            return nary(sortedObjects(a.getProperties()), "equivalentTo", "equivalentAll");
        }
        if (axiom instanceof OWLDisjointDataPropertiesAxiom a) {
            return nary(sortedObjects(a.getProperties()), "disjointWith", "disjointAll");
        }
        if (axiom instanceof OWLInverseObjectPropertiesAxiom a) {
            return parts(part(a.getFirstProperty()), keyword("inverseOf"), part(a.getSecondProperty()));
        }
        if (axiom instanceof OWLObjectPropertyDomainAxiom a) {
            return parts(part(a.getProperty()), keyword("domain"), part(a.getDomain()));
        }
        if (axiom instanceof OWLObjectPropertyRangeAxiom a) {
            return parts(part(a.getProperty()), keyword("range"), part(a.getRange()));
        }
        if (axiom instanceof OWLDataPropertyDomainAxiom a) {
            return parts(part(a.getProperty()), keyword("domain"), part(a.getDomain()));
        }
        if (axiom instanceof OWLDataPropertyRangeAxiom a) {
            return parts(part(a.getProperty()), keyword("range"), part(a.getRange()));
        }
        if (axiom instanceof OWLAnnotationPropertyDomainAxiom a) {
            return parts(part(a.getProperty()), keyword("domain"), part(a.getDomain()));
        }
        if (axiom instanceof OWLAnnotationPropertyRangeAxiom a) {
            return parts(part(a.getProperty()), keyword("range"), part(a.getRange()));
        }
        if (axiom instanceof OWLSubPropertyChainOfAxiom a) {
            return parts(part(a.getSuperProperty()), keyword("chainOf"),
                    partsOf(a.getPropertyChain()));
        }
        String characteristic = CHARACTERISTIC_KEYS.get(axiom.getAxiomType());
        if (characteristic != null && axiom instanceof OWLUnaryPropertyAxiom<?> a) {
            return parts(part(a.getProperty()), keyword("is"), keyword(characteristic));
        }
        if (axiom instanceof OWLClassAssertionAxiom a) {
            return parts(part(a.getIndividual()), keyword("type"), part(a.getClassExpression()));
        }
        if (axiom instanceof OWLNegativeObjectPropertyAssertionAxiom a) {
            return negated(parts(part(a.getSubject()), part(a.getProperty()), part(a.getObject())));
        }
        if (axiom instanceof OWLNegativeDataPropertyAssertionAxiom a) {
            return negated(parts(part(a.getSubject()), part(a.getProperty()), part(a.getObject())));
        }
        if (axiom instanceof OWLObjectPropertyAssertionAxiom a) {
            return parts(part(a.getSubject()), part(a.getProperty()), part(a.getObject()));
        }
        if (axiom instanceof OWLDataPropertyAssertionAxiom a) {
            return parts(part(a.getSubject()), part(a.getProperty()), part(a.getObject()));
        }
        if (axiom instanceof OWLSameIndividualAxiom a) {
            return nary(a.getIndividualsAsList(), "sameAs", "sameAll");
        }
        if (axiom instanceof OWLDifferentIndividualsAxiom a) {
            return nary(a.getIndividualsAsList(), "differentFrom", "differentAll");
        }
        if (axiom instanceof OWLAnnotationAssertionAxiom a) {
            return parts(part(a.getSubject()), part(a.getProperty()), part(a.getValue()));
        }
        if (axiom instanceof OWLHasKeyAxiom a) {
            return parts(part(a.getClassExpression()), keyword("hasKey"),
                    partsOf(sortedObjects(a.getPropertyExpressions())));
        }
        if (axiom instanceof org.semanticweb.owlapi.model.OWLDatatypeDefinitionAxiom a) {
            return parts(part(a.getDatatype()), keyword("equivalentTo"), part(a.getDataRange()));
        }
        if (axiom instanceof OWLDeclarationAxiom a) {
            return parts(part(a.getEntity()), keyword("declaredAs"),
                    keyword(entityGlyphKind(a.getEntity())));
        }
        return null;
    }

    /** La palabra con que se dice cada caracteristica de una propiedad. */
    private static final Map<AxiomType<?>, String> CHARACTERISTIC_KEYS = Map.of(
            AxiomType.FUNCTIONAL_OBJECT_PROPERTY, "functional",
            AxiomType.FUNCTIONAL_DATA_PROPERTY, "functional",
            AxiomType.INVERSE_FUNCTIONAL_OBJECT_PROPERTY, "inverseFunctional",
            AxiomType.TRANSITIVE_OBJECT_PROPERTY, "transitive",
            AxiomType.SYMMETRIC_OBJECT_PROPERTY, "symmetric",
            AxiomType.ASYMMETRIC_OBJECT_PROPERTY, "asymmetric",
            AxiomType.REFLEXIVE_OBJECT_PROPERTY, "reflexive",
            AxiomType.IRREFLEXIVE_OBJECT_PROPERTY, "irreflexive");

    /** Sujeto, relacion y uno o varios objetos. */
    private static Map<String, Object> parts(Map<String, Object> subject,
            Map<String, Object> relation, Object objects) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("subject", subject);
        result.put("relation", relation);
        result.put("objects", objects instanceof List<?> list ? list : List.of(objects));
        result.put("negated", false);
        return result;
    }

    /** El mismo, para una asercion negativa: "no se relaciona con". */
    private static Map<String, Object> negated(Map<String, Object> parts) {
        parts.put("negated", true);
        return parts;
    }

    /**
     * Un axioma entre varios: el primero con nombre es el sujeto.
     *
     * Con dos operandos se lee como una relacion (`A disjunta con B`); con mas,
     * como una propiedad del conjunto (`A, B, C disjuntas entre si`).
     */
    private Map<String, Object> nary(List<? extends OWLObject> operands, String pairKey, String allKey) {
        List<OWLObject> ordered = new ArrayList<>(operands);
        for (int i = 0; i < ordered.size(); i++) {
            if (ordered.get(i) instanceof OWLEntity) {
                ordered.add(0, ordered.remove(i));
                break;
            }
        }
        if (ordered.isEmpty()) {
            return null;
        }
        return parts(part(ordered.get(0)), keyword(ordered.size() > 2 ? allKey : pairKey),
                partsOf(ordered.subList(1, ordered.size())));
    }

    /** Ordenados por su texto, para que dos pedidos seguidos digan lo mismo. */
    private static List<OWLObject> sortedObjects(java.util.Collection<? extends OWLObject> objects) {
        List<OWLObject> sorted = new ArrayList<>(objects);
        sorted.sort(Comparator.comparing(Object::toString));
        return sorted;
    }

    private List<Map<String, Object>> partsOf(java.util.Collection<? extends OWLObject> objects) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (OWLObject object : objects) {
            result.add(part(object));
        }
        return result;
    }

    private static Map<String, Object> keyword(String key) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("kind", "keyword");
        result.put("key", key);
        return result;
    }

    /** Si la entidad aparece en algun axioma de la ontologia cargada. */
    synchronized boolean mentionsEntity(OWLEntity entity) {
        return ontology != null && ontology.containsEntityInSignature(entity);
    }

    /**
     * Una parte del axioma, diciendo que es.
     *
     * Una IRI suelta —el sujeto o el valor de una anotacion— se resuelve a la
     * entidad si la ontologia la tiene, para poder mostrarla con su tipo.
     */
    private Map<String, Object> part(Object object) {
        Map<String, Object> result = new LinkedHashMap<>();
        if (object instanceof OWLEntity entity) {
            result.put("kind", "entity");
            result.put("iri", entity.getIRI().toString());
            result.put("entityKind", entityGlyphKind(entity));
            return result;
        }
        if (object instanceof IRI iri) {
            OWLEntity entity = entityAt(iri);
            if (entity != null) {
                return part(entity);
            }
            result.put("kind", "iri");
            result.put("iri", iri.toString());
            return result;
        }
        if (object instanceof OWLLiteral literal) {
            result.put("kind", "literal");
            result.put("value", literal.getLiteral());
            result.put("lang", literal.getLang());
            result.put("datatype", literal.getDatatype().getIRI().toString());
            return result;
        }
        result.put("kind", "expression");
        if (object instanceof OWLClassExpression expression) {
            result.put("exprType", expression.getClassExpressionType().getName());
        } else if (object instanceof OWLDataRange range) {
            result.put("exprType", range.getDataRangeType().getName());
        } else if (object instanceof OWLObjectPropertyExpression) {
            result.put("exprType", "ObjectInverseOf");
        } else if (object instanceof OWLIndividual) {
            result.put("exprType", "AnonymousIndividual");
        } else {
            result.put("exprType", "");
        }
        result.put("text", object instanceof OWLObject owlObject
                ? renderManchesterExpression(owlObject).replaceAll("\\s+", " ").trim()
                : String.valueOf(object));
        return result;
    }

    /** El tipo de una entidad con el nombre que usa el frontend para su dibujo. */
    private static String entityGlyphKind(OWLEntity entity) {
        if (entity.isOWLClass()) return "class";
        if (entity.isOWLObjectProperty()) return "object";
        if (entity.isOWLDataProperty()) return "data";
        if (entity.isOWLAnnotationProperty()) return "annotation";
        if (entity.isOWLNamedIndividual()) return "individual";
        return "datatype";
    }

    /**
     * Los nombres de estas entidades en el modo de quien mira, y los
     * prefijos del documento.
     *
     * La auditoria guarda IRIs y resuelve el nombre al dibujar, como el resto
     * de la aplicacion. Esto es esa resolucion para una pantalla que no tiene
     * la estructura de la ontologia cargada.
     *
     * @param irisJson las IRIs, como un arreglo JSON.
     * @param rendering como nombra quien mira, en JSON.
     * @return el JSON con `names` (solo las que no se llaman como el final de
     *     su IRI), `prefixes` y `ontology_iri`.
     */
    public synchronized String getEntityNamesJson(String irisJson, String rendering) {
        Map<String, Object> payload = new LinkedHashMap<>();
        try {
            List<String> iris = new com.fasterxml.jackson.databind.ObjectMapper().readValue(
                    irisJson == null || irisJson.isBlank() ? "[]" : irisJson,
                    new com.fasterxml.jackson.core.type.TypeReference<List<String>>() { });
            payload.put("names", rendering(rendering).namesOf(iris));
            payload.put("prefixes", ontology == null ? Map.of() : prefixMap());
            // Para reconocer las entidades propias aunque el documento no les
            // declare un prefijo con nombre.
            payload.put("ontology_iri", ontology == null ? "" : getOntologyIRI());
            return OntologyJson.write(payload);
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Que cambiaria si esta ontologia pasara a ser la del archivo dado, en JSON.
     *
     * Es lo que le da a un revert su lista de cambios. Carga el otro archivo
     * entero, asi que mientras dura hay dos ontologias en memoria y el proyecto
     * queda tomado: es una accion explicita del usuario, no algo de fondo.
     */
    public synchronized String diffAxiomsJson(String targetPath, int limit) {
        return DiffJson.diff(this, targetPath, limit, projectFolder);
    }

    /**
     * Que cambiaria al pasar un archivo del estado que tiene al de otro, en JSON.
     *
     * No usa la ontologia cargada: un proyecto puede tener varias y la que se
     * restaura no tiene por que ser la que esta abierta. Compara un archivo
     * consigo mismo en otro momento, que es la unica pregunta con sentido.
     *
     * @param projectFolder la carpeta del proyecto, de donde salen los imports
     *     de las dos copias. Nunca la del archivo: el estado viejo es un temporal
     *     del sistema.
     */
    public synchronized String diffFilesJson(String currentPath, String targetPath, int limit,
            String projectFolder) {
        return DiffJson.diffFiles(currentPath, targetPath, limit, folderOf(projectFolder));
    }

    private Set<OWLClass> getDeprecatedClasses() {
        Set<OWLClass> result = new HashSet<>();
        if (ontology == null) {
            return result;
        }
        for (OWLClass owlClass : ontology.getClassesInSignature()) {
            for (OWLAnnotationAssertionAxiom axiom : ontology.getAnnotationAssertionAxioms(owlClass.getIRI())) {
                if (axiom.isDeprecatedIRIAssertion()) {
                    result.add(owlClass); // Se guarda el objeto directamente, sin pasar por IRI ni String
                    break;
                }
            }
        }
        return result;
    }

    private static boolean referencesDeprecatedClass(OWLAxiom axiom, Set<OWLClass> deprecatedClasses) {
        if (deprecatedClasses.isEmpty()) {
            return false;
        }
        // La búsqueda en un HashSet de objetos es infinitamente más rápida
        for (OWLClass owlClass : axiom.getClassesInSignature()) {
            if (deprecatedClasses.contains(owlClass)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Axiomas de la ontologia que coinciden con `query` y `category`, ya
     * ordenados.
     *
     * Mismo criterio que `getAnnotationAssertions(needle)`: el filtro se
     * aplica mientras se recorre `ontology.getAxioms()`, antes de construir
     * cada entrada, en vez de armar todas las filas para descartar casi
     * todas despues. Los axiomas que referencian alguna clase obsoleta se
     * descartan en el mismo paso, por la misma razon: la vista de axiomas ya
     * no muestra clases obsoletas en ningun otro lado (arbol, listas de
     * clases), asi que un axioma "Perro ⊑ Mamifero obsoleta" es ruido que
     * ademas no se puede editar desde ahi (la clase referenciada ni siquiera
     * aparece en el selector).
     *
     * La comparacion de `query` es contra el tipo de axioma y contra las dos
     * representaciones que ya se calculan para cada entrada (logica y
     * Manchester), sin distinguir mayusculas. Con `rendering`, tambien contra
     * el texto que ve quien busca: el axioma con cada entidad nombrada en su
     * modo "Mostrar como". Sin eso, con el modo en una etiqueta en espaniol,
     * la pantalla decia `CoberturaDeCarne` y buscar eso no encontraba nada.
     * `category` es una igualdad exacta contra una de las cinco que devuelve
     * `categoryForAxiomType`.
     *
     * @param query texto a buscar; vacio devuelve todos.
     * @param category categoria exacta a la que debe pertenecer el axioma;
     *     vacia o "all" no filtra por categoria.
     * @param rendering como nombra quien busca, o null.
     */
    public synchronized List<Map<String, Object>> getAxiomEntries(String query, String category) {
        return getAxiomEntries(query, category, null);
    }

    synchronized List<Map<String, Object>> getAxiomEntries(String query, String category,
            EntityRendering rendering) {
        if (ontology == null) {
            return new ArrayList<>();
        }
        // Los nombres ya resueltos, para no volver a buscar la etiqueta de la
        // misma entidad en cada axioma que la nombra.
        Map<String, String> names = new HashMap<>();

        String normalizedQuery = query == null ? "" : query.trim().toLowerCase();
        String wantedCategory = (category == null || category.isEmpty() || category.equals("all"))
                ? null
                : category;

        Set<OWLClass> deprecatedClasses = getDeprecatedClasses();

        List<AxiomListEntry> entries = new ArrayList<>();
        for (OWLAxiom axiom : ontology.getAxioms()) {
            if (axiom.getAxiomType() == AxiomType.DECLARATION
                    || axiom.getAxiomType() == AxiomType.ANNOTATION_ASSERTION) {
                continue;
            }

            if (referencesDeprecatedClass(axiom, deprecatedClasses)) {
                continue;
            }

            AxiomListEntry entry = buildAxiomListEntry(axiom);
            if (wantedCategory != null && !wantedCategory.equals(entry.category)) {
                continue;
            }
            if (!normalizedQuery.isEmpty() && !matchesAxiom(normalizedQuery, entry)
                    && (rendering == null || !shownText(entry, rendering, names).contains(normalizedQuery))) {
                continue;
            }
            entries.add(entry);
        }

        // List.sort() muta la lista original sin crear copias adicionales
        entries.sort(AXIOM_LIST_ORDER);

        // Preasignar el tamaño exacto evita que el array interno crezca en medio del bucle
        List<Map<String, Object>> result = new ArrayList<>(entries.size());
        for (AxiomListEntry entry : entries) {
            result.add(axiomEntryToMap(entry));
        }
        return result;
    }

    private static final java.util.regex.Pattern BRACKETED_IRI = java.util.regex.Pattern.compile("<([^<>\\s]+)>");

    /**
     * El axioma como lo ve quien busca, en minusculas: cada IRI de la notacion
     * logica reemplazada por el nombre en su modo, que es lo que muestra la
     * pantalla.
     *
     * @param names nombres ya resueltos, compartidos entre axiomas.
     */
    private String shownText(AxiomListEntry entry, EntityRendering rendering, Map<String, String> names) {
        java.util.regex.Matcher matcher = BRACKETED_IRI.matcher(entry.logicIris);
        StringBuilder shown = new StringBuilder();
        while (matcher.find()) {
            String iri = matcher.group(1);
            String name = names.computeIfAbsent(iri, rendering::nameOf);
            matcher.appendReplacement(shown, java.util.regex.Matcher.quoteReplacement(name));
        }
        matcher.appendTail(shown);
        return shown.toString().toLowerCase();
    }

    /** Si el tipo de axioma o alguna de sus dos representaciones contiene lo buscado. */
    private static boolean matchesAxiom(String normalizedQuery, AxiomListEntry entry) {
        return entry.typeId.toLowerCase().contains(normalizedQuery)
                || entry.logic.toLowerCase().contains(normalizedQuery)
                || entry.manchester.toLowerCase().contains(normalizedQuery);
    }

    /**
     * Convierte una entrada a un mapa simple, que Jackson serializa
     * directamente del lado de `OntologyJson` (mismo mecanismo que el resto
     * de las secciones, en vez de armar el JSON a mano campo por campo).
     */
    private Map<String, Object> axiomEntryToMap(AxiomListEntry entry) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("typeId", entry.typeId);
        map.put("category", entry.category);
        map.put("editor", entry.structured ? "structured" : "manchester");
        map.put("logic", entry.logic);
        // Las IRIs sin resolver: el frontend las nombra con el modo "Mostrar
        // como" de quien mira, que el gateway no conoce al armar la fila.
        map.put("logicIris", entry.logicIris);
        map.put("manchester", entry.manchester);
        map.put("fields", entry.fields);
        return map;
    }

    /**
     * Pestania de axiomas (Logica): una pagina de los que coinciden con
     * `query` y `category`, en JSON.
     *
     * Mismo esquema que `getAnnotationsJson`: Java filtra (texto y
     * categoria) y corta antes de serializar, asi que Django no arma ni
     * transporta lo que la pantalla no va a mostrar.
     */
    public synchronized String getAxiomsJson(String query, String category, int limit, int offset) {
        return OntologyJson.axioms(this, query, category, null, limit, offset);
    }

    /**
     * Lo mismo, buscando tambien por los nombres en el modo de quien busca.
     *
     * @param rendering como nombra quien busca, en JSON.
     */
    public synchronized String getAxiomsJson(String query, String category, String rendering, int limit, int offset) {
        return OntologyJson.axioms(this, query, category, rendering(rendering), limit, offset);
    }

    /**
     * La pestania de axiomas abierta desde el panel de una entidad: los axiomas
     * que la nombran, con el elegido primero.
     *
     * Es a donde lleva el boton de cada fila de "Axiomas" en el panel de una
     * clase. No se pide el axioma solo porque editarlo le cambia la clave, y la
     * lista quedaria vacia justo despues de usarla: con los demas axiomas de la
     * entidad alrededor, lo editado sigue a la vista.
     *
     * @param subjectIri la entidad del panel.
     * @param key la clave del axioma elegido (ver `axiomKey`); vacia no destaca ninguno.
     * @param limit el tamanio de la pagina.
     * @param offset desde donde.
     * @return la pagina, con la misma forma que `getAxiomsJson`.
     */
    public synchronized String getAxiomsForJson(String subjectIri, String key, int limit, int offset) {
        return OntologyJson.axiomPage(this, getAxiomEntriesFor(subjectIri, key), limit, offset);
    }

    /**
     * Las filas de `getAxiomsForJson`, sin paginar.
     *
     * Las mismas que lista la pestania —sin declaraciones ni aserciones de
     * anotacion— y en el mismo orden, salvo la del axioma elegido, que va
     * primero para caer en la primera pagina aunque la entidad tenga cientos.
     * Si el archivo trae el mismo axioma con y sin anotaciones, van las dos.
     *
     * @param subjectIri la entidad del panel.
     * @param key la clave del axioma elegido; vacia no destaca ninguno.
     * @return las filas, como las arma `axiomEntryToMap`.
     */
    synchronized List<Map<String, Object>> getAxiomEntriesFor(String subjectIri, String key) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (ontology == null || subjectIri == null || subjectIri.isBlank()) {
            return result;
        }

        Set<OWLAxiom> candidates = new LinkedHashSet<>();
        for (OWLEntity entity : entitiesAt(IRI.create(subjectIri), Imports.EXCLUDED)) {
            candidates.addAll(ontology.getReferencingAxioms(entity));
        }

        List<AxiomListEntry> chosen = new ArrayList<>();
        List<AxiomListEntry> rest = new ArrayList<>();
        for (OWLAxiom axiom : candidates) {
            if (axiom.getAxiomType() == AxiomType.DECLARATION
                    || axiom.getAxiomType() == AxiomType.ANNOTATION_ASSERTION) {
                continue;
            }
            boolean isChosen = key != null && !key.isBlank() && key.equals(axiomKey(ontology, axiom));
            (isChosen ? chosen : rest).add(buildAxiomListEntry(axiom));
        }
        rest.sort(AXIOM_LIST_ORDER);

        for (AxiomListEntry entry : chosen) {
            result.add(axiomEntryToMap(entry));
        }
        for (AxiomListEntry entry : rest) {
            result.add(axiomEntryToMap(entry));
        }
        return result;
    }

    /**
     * Arma los metadatos de editor para un axioma OWLAPI.
     *
     * Los casos estructurados reflejan los tipos de editor que ya expone
     * Django. Un mismo tipo de axioma OWL puede terminar usando Manchester
     * si alguna de sus expresiones de clase/propiedad es anonima o mas
     * compleja de lo que el editor estructurado puede representar.
     */
    private AxiomListEntry buildAxiomListEntry(OWLAxiom axiom) {
        String typeId = axiomTypeName(axiom.getAxiomType());
        String category = categoryForAxiomType(typeId);
        Map<String, String> fields = new LinkedHashMap<>();
        boolean structured = populateStructuredFields(axiom, fields);

        String logic = renderLogicalAxiom(axiom);
        String logicIris = renderLogicalAxiomWithIris(axiom);
        String manchester = renderManchesterAxiom(axiom);

        return new AxiomListEntry(
                typeId,
                category,
                structured,
                fields,
                logic,
                logicIris,
                manchester);
    }

    /**
     * Llena los campos separados de un axioma, si el editor sabe mostrarlo asi.
     *
     * Un axioma con una expresion compleja no entra en campos: para esos el
     * editor cae al Manchester, donde se escribe la expresion entera a mano.
     *
     * @param axiom el axioma.
     * @param fields el mapa que se va llenando.
     * @return true si el axioma entra en un formulario de campos separados.
     */
    private boolean populateStructuredFields(OWLAxiom axiom, Map<String, String> fields) {
        // Los de propiedades de anotacion: los campos dicen sobre que es el
        // cambio en la auditoria, pero el formulario de la pestania Axiomas
        // no los tiene, asi que se editan en Manchester o desde el panel.
        if (axiom instanceof OWLSubAnnotationPropertyOfAxiom) {
            OWLSubAnnotationPropertyOfAxiom sub = (OWLSubAnnotationPropertyOfAxiom) axiom;
            fields.put("child", sub.getSubProperty().getIRI().toString());
            fields.put("parent", sub.getSuperProperty().getIRI().toString());
            return false;
        }
        if (axiom instanceof OWLAnnotationPropertyDomainAxiom) {
            OWLAnnotationPropertyDomainAxiom domain = (OWLAnnotationPropertyDomainAxiom) axiom;
            fields.put("prop", domain.getProperty().getIRI().toString());
            fields.put("domain", domain.getDomain().toString());
            return false;
        }
        if (axiom instanceof OWLAnnotationPropertyRangeAxiom) {
            OWLAnnotationPropertyRangeAxiom range = (OWLAnnotationPropertyRangeAxiom) axiom;
            fields.put("prop", range.getProperty().getIRI().toString());
            fields.put("range", range.getRange().toString());
            return false;
        }

        if (axiom instanceof OWLSubClassOfAxiom) {
            OWLSubClassOfAxiom subClassAxiom = (OWLSubClassOfAxiom) axiom;
            if (subClassAxiom.getSubClass().isOWLClass()
                    && subClassAxiom.getSuperClass().isOWLClass()) {
                fields.put("child", subClassAxiom.getSubClass().asOWLClass().getIRI().toString());
                fields.put("parent", subClassAxiom.getSuperClass().asOWLClass().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLEquivalentClassesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLClassExpression expression
                    : ((OWLEquivalentClassesAxiom) axiom).getOperandsAsList()) {
                if (!expression.isOWLClass()) {
                    return false;
                }
                names.add(expression.asOWLClass().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("classA", names.get(0));
                fields.put("classB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDisjointClassesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLClassExpression expression
                    : ((OWLDisjointClassesAxiom) axiom).getOperandsAsList()) {
                if (!expression.isOWLClass()) {
                    return false;
                }
                names.add(expression.asOWLClass().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("classA", names.get(0));
                fields.put("classB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDisjointUnionAxiom) {
            OWLDisjointUnionAxiom disjointUnion = (OWLDisjointUnionAxiom) axiom;
            List<String> names = new ArrayList<>();
            for (OWLClassExpression expression : disjointUnion.getClassExpressions()) {
                if (!expression.isOWLClass()) {
                    return false;
                }
                names.add(expression.asOWLClass().getIRI().toString());
            }
            if (names.isEmpty()) {
                return false;
            }
            fields.put("parent", disjointUnion.getOWLClass().getIRI().toString());
            fields.put("members", String.join(", ", names));
            return true;
        }

        if (axiom instanceof OWLSubObjectPropertyOfAxiom) {
            OWLSubObjectPropertyOfAxiom subProperty = (OWLSubObjectPropertyOfAxiom) axiom;
            if (subProperty.getSubProperty().isNamed() && subProperty.getSuperProperty().isNamed()) {
                fields.put("child", subProperty.getSubProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("parent", subProperty.getSuperProperty().asOWLObjectProperty().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLEquivalentObjectPropertiesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLObjectPropertyExpression expression
                    : ((OWLEquivalentObjectPropertiesAxiom) axiom).getProperties()) {
                if (!expression.isNamed()) {
                    return false;
                }
                names.add(expression.asOWLObjectProperty().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("propA", names.get(0));
                fields.put("propB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDisjointObjectPropertiesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLObjectPropertyExpression expression
                    : ((OWLDisjointObjectPropertiesAxiom) axiom).getProperties()) {
                if (!expression.isNamed()) {
                    return false;
                }
                names.add(expression.asOWLObjectProperty().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("propA", names.get(0));
                fields.put("propB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLInverseObjectPropertiesAxiom) {
            OWLInverseObjectPropertiesAxiom inverse = (OWLInverseObjectPropertiesAxiom) axiom;
            if (inverse.getFirstProperty().isNamed() && inverse.getSecondProperty().isNamed()) {
                fields.put("prop", inverse.getFirstProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("inverse", inverse.getSecondProperty().asOWLObjectProperty().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLObjectPropertyDomainAxiom) {
            OWLObjectPropertyDomainAxiom domainAxiom = (OWLObjectPropertyDomainAxiom) axiom;
            if (domainAxiom.getProperty().isNamed() && domainAxiom.getDomain().isOWLClass()) {
                fields.put("prop", domainAxiom.getProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("domain", domainAxiom.getDomain().asOWLClass().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLObjectPropertyRangeAxiom) {
            OWLObjectPropertyRangeAxiom rangeAxiom = (OWLObjectPropertyRangeAxiom) axiom;
            if (rangeAxiom.getProperty().isNamed() && rangeAxiom.getRange().isOWLClass()) {
                fields.put("prop", rangeAxiom.getProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("range", rangeAxiom.getRange().asOWLClass().getIRI().toString());
                return true;
            }
            return false;
        }

        String characteristic = objectPropertyCharacteristicType(axiom);
        if (characteristic != null) {
            OWLObjectPropertyExpression property = objectPropertyCharacteristicProperty(axiom);
            if (property != null && property.isNamed()) {
                fields.put("prop", property.asOWLObjectProperty().getIRI().toString());
                fields.put("characteristic", characteristic);
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLSubDataPropertyOfAxiom) {
            OWLSubDataPropertyOfAxiom subProperty = (OWLSubDataPropertyOfAxiom) axiom;
            if (!subProperty.getSubProperty().isAnonymous()
                    && !subProperty.getSuperProperty().isAnonymous()) {
                fields.put("child", subProperty.getSubProperty().asOWLDataProperty().getIRI().toString());
                fields.put("parent", subProperty.getSuperProperty().asOWLDataProperty().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLEquivalentDataPropertiesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLDataPropertyExpression expression
                    : ((OWLEquivalentDataPropertiesAxiom) axiom).getProperties()) {
                if (expression.isAnonymous()) {
                    return false;
                }
                names.add(expression.asOWLDataProperty().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("propA", names.get(0));
                fields.put("propB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDisjointDataPropertiesAxiom) {
            List<String> names = new ArrayList<>();
            for (OWLDataPropertyExpression expression
                    : ((OWLDisjointDataPropertiesAxiom) axiom).getProperties()) {
                if (expression.isAnonymous()) {
                    return false;
                }
                names.add(expression.asOWLDataProperty().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("propA", names.get(0));
                fields.put("propB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDataPropertyDomainAxiom) {
            OWLDataPropertyDomainAxiom domainAxiom = (OWLDataPropertyDomainAxiom) axiom;
            if (!domainAxiom.getProperty().isAnonymous() && domainAxiom.getDomain().isOWLClass()) {
                fields.put("prop", domainAxiom.getProperty().asOWLDataProperty().getIRI().toString());
                fields.put("domain", domainAxiom.getDomain().asOWLClass().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLDataPropertyRangeAxiom) {
            OWLDataPropertyRangeAxiom rangeAxiom = (OWLDataPropertyRangeAxiom) axiom;
            // Un rango que no es un tipo con nombre, como `xsd:decimal[>= 0]`,
            // no entra en el campo de tipo: va a Manchester, como los dominios
            // complejos.
            if (!rangeAxiom.getProperty().isAnonymous() && rangeAxiom.getRange().isOWLDatatype()) {
                fields.put("prop", rangeAxiom.getProperty().asOWLDataProperty().getIRI().toString());
                fields.put("range", rangeAxiom.getRange().asOWLDatatype().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLFunctionalDataPropertyAxiom) {
            OWLFunctionalDataPropertyAxiom functional = (OWLFunctionalDataPropertyAxiom) axiom;
            if (!functional.getProperty().isAnonymous()) {
                fields.put("prop", functional.getProperty().asOWLDataProperty().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLClassAssertionAxiom) {
            OWLClassAssertionAxiom assertion = (OWLClassAssertionAxiom) axiom;
            if (assertion.getClassExpression().isOWLClass() && assertion.getIndividual().isNamed()) {
                fields.put("individual", assertion.getIndividual().asOWLNamedIndividual().getIRI().toString());
                fields.put("cls", assertion.getClassExpression().asOWLClass().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLObjectPropertyAssertionAxiom) {
            OWLObjectPropertyAssertionAxiom assertion = (OWLObjectPropertyAssertionAxiom) axiom;
            if (assertion.getSubject().isNamed()
                    && assertion.getProperty().isNamed()
                    && assertion.getObject().isNamed()) {
                fields.put("subject", assertion.getSubject().asOWLNamedIndividual().getIRI().toString());
                fields.put("prop", assertion.getProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("object", assertion.getObject().asOWLNamedIndividual().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLNegativeObjectPropertyAssertionAxiom) {
            OWLNegativeObjectPropertyAssertionAxiom assertion =
                    (OWLNegativeObjectPropertyAssertionAxiom) axiom;
            if (assertion.getSubject().isNamed()
                    && assertion.getProperty().isNamed()
                    && assertion.getObject().isNamed()) {
                fields.put("subject", assertion.getSubject().asOWLNamedIndividual().getIRI().toString());
                fields.put("prop", assertion.getProperty().asOWLObjectProperty().getIRI().toString());
                fields.put("object", assertion.getObject().asOWLNamedIndividual().getIRI().toString());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLDataPropertyAssertionAxiom) {
            OWLDataPropertyAssertionAxiom assertion = (OWLDataPropertyAssertionAxiom) axiom;
            if (assertion.getSubject().isNamed() && !assertion.getProperty().isAnonymous()) {
                fields.put("individual", assertion.getSubject().asOWLNamedIndividual().getIRI().toString());
                fields.put("prop", assertion.getProperty().asOWLDataProperty().getIRI().toString());
                fields.put("value", assertion.getObject().getLiteral());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLNegativeDataPropertyAssertionAxiom) {
            OWLNegativeDataPropertyAssertionAxiom assertion = (OWLNegativeDataPropertyAssertionAxiom) axiom;
            if (assertion.getSubject().isNamed() && !assertion.getProperty().isAnonymous()) {
                fields.put("individual", assertion.getSubject().asOWLNamedIndividual().getIRI().toString());
                fields.put("prop", assertion.getProperty().asOWLDataProperty().getIRI().toString());
                fields.put("value", assertion.getObject().getLiteral());
                return true;
            }
            return false;
        }

        if (axiom instanceof OWLSameIndividualAxiom) {
            List<String> names = new ArrayList<>();
            for (org.semanticweb.owlapi.model.OWLIndividual individual
                    : ((OWLSameIndividualAxiom) axiom).getIndividuals()) {
                if (!individual.isNamed()) {
                    return false;
                }
                names.add(individual.asOWLNamedIndividual().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("indA", names.get(0));
                fields.put("indB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLDifferentIndividualsAxiom) {
            List<String> names = new ArrayList<>();
            for (org.semanticweb.owlapi.model.OWLIndividual individual
                    : ((OWLDifferentIndividualsAxiom) axiom).getIndividuals()) {
                if (!individual.isNamed()) {
                    return false;
                }
                names.add(individual.asOWLNamedIndividual().getIRI().toString());
            }
            if (names.size() < 2) {
                return false;
            }
            if (names.size() == 2) {
                fields.put("indA", names.get(0));
                fields.put("indB", names.get(1));
            } else {
                fields.put("members", String.join(", ", names));
            }
            return true;
        }

        if (axiom instanceof OWLHasKeyAxiom) {
            OWLHasKeyAxiom hasKey = (OWLHasKeyAxiom) axiom;
            if (!hasKey.getClassExpression().isOWLClass()) {
                return false;
            }

            List<String> keys = new ArrayList<>();
            for (OWLObjectPropertyExpression expression : hasKey.getObjectPropertyExpressions()) {
                if (!expression.isNamed()) {
                    return false;
                }
                keys.add(expression.asOWLObjectProperty().getIRI().toString());
            }
            for (OWLDataPropertyExpression expression : hasKey.getDataPropertyExpressions()) {
                if (expression.isAnonymous()) {
                    return false;
                }
                keys.add(expression.asOWLDataProperty().getIRI().toString());
            }
            if (keys.isEmpty()) {
                return false;
            }
            fields.put("cls", hasKey.getClassExpression().asOWLClass().getIRI().toString());
            fields.put("keys", String.join(", ", keys));
            return true;
        }

        return false;
    }

    /**
     * En que grupo del panel cae un tipo de axioma.
     *
     * El panel los agrupa por a que se refieren —clases, propiedades,
     * individuos— porque una lista plana de treinta tipos no se recorre.
     *
     * @param axiomType el tipo.
     * @return la categoria.
     */
    private String categoryForAxiomType(String typeId) {
        switch (typeId) {
            case "SubClassOf":
            case "EquivalentClasses":
            case "DisjointClasses":
            case "DisjointUnion":
                return "class";
            case "SubObjectPropertyOf":
            case "EquivalentObjectProperties":
            case "DisjointObjectProperties":
            case "InverseObjectProperties":
            case "ObjectPropertyDomain":
            case "ObjectPropertyRange":
            case "FunctionalObjectProperty":
            case "InverseFunctionalObjectProperty":
            case "TransitiveObjectProperty":
            case "SymmetricObjectProperty":
            case "AsymmetricObjectProperty":
            case "ReflexiveObjectProperty":
            case "IrreflexiveObjectProperty":
            case "SubPropertyChainOf":
                return "objectProperty";
            case "SubDataPropertyOf":
            case "EquivalentDataProperties":
            case "DisjointDataProperties":
            case "DataPropertyDomain":
            case "DataPropertyRange":
            case "FunctionalDataProperty":
                return "dataProperty";
            case "ClassAssertion":
            case "ObjectPropertyAssertion":
            case "NegativeObjectPropertyAssertion":
            case "DataPropertyAssertion":
            case "NegativeDataPropertyAssertion":
            case "SameIndividual":
            case "DifferentIndividuals":
                return "individual";
            default:
                return "other";
        }
    }

    /**
     * Que caracteristica declara un axioma, si declara alguna.
     *
     * @param axiom el axioma.
     * @return el nombre de la caracteristica, o vacio.
     */
    private String objectPropertyCharacteristicType(OWLAxiom axiom) {
        if (axiom instanceof OWLFunctionalObjectPropertyAxiom) {
            return "functional";
        }
        if (axiom instanceof OWLInverseFunctionalObjectPropertyAxiom) {
            return "inverse_functional";
        }
        if (axiom instanceof OWLTransitiveObjectPropertyAxiom) {
            return "transitive";
        }
        if (axiom instanceof OWLSymmetricObjectPropertyAxiom) {
            return "symmetric";
        }
        if (axiom instanceof OWLAsymmetricObjectPropertyAxiom) {
            return "asymmetric";
        }
        if (axiom instanceof OWLReflexiveObjectPropertyAxiom) {
            return "reflexive";
        }
        if (axiom instanceof OWLIrreflexiveObjectPropertyAxiom) {
            return "irreflexive";
        }
        return null;
    }

    /**
     * Sobre que propiedad recae un axioma de caracteristica.
     *
     * @param axiom el axioma.
     * @return la propiedad, o null si el axioma no declara una caracteristica.
     */
    private OWLObjectPropertyExpression objectPropertyCharacteristicProperty(OWLAxiom axiom) {
        if (axiom instanceof OWLFunctionalObjectPropertyAxiom) {
            return ((OWLFunctionalObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLInverseFunctionalObjectPropertyAxiom) {
            return ((OWLInverseFunctionalObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLTransitiveObjectPropertyAxiom) {
            return ((OWLTransitiveObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLSymmetricObjectPropertyAxiom) {
            return ((OWLSymmetricObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLAsymmetricObjectPropertyAxiom) {
            return ((OWLAsymmetricObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLReflexiveObjectPropertyAxiom) {
            return ((OWLReflexiveObjectPropertyAxiom) axiom).getProperty();
        }
        if (axiom instanceof OWLIrreflexiveObjectPropertyAxiom) {
            return ((OWLIrreflexiveObjectPropertyAxiom) axiom).getProperty();
        }
        return null;
    }

    /**
     * Genera la representacion en logica descriptiva legible que usa la UI.
     * Manchester y esta representacion se derivan del mismo OWLAxiom.
     */
    private String renderLogicalAxiom(OWLAxiom axiom) {
        return renderLogicalAxiom(axiom, false);
    }

    /**
     * El axioma en notacion logica, con las IRIs enteras entre angulos.
     *
     * Misma notacion que `renderLogicalAxiom`, pero sin resolver los nombres.
     * El listado del editor los resuelve al dibujar, con el modo que el usuario
     * eligio: un texto con los nombres ya puestos queda congelado con el modo
     * que habia cuando se armo, y la pantalla terminaba mostrando el nombre
     * corto de la IRI mientras el arbol de al lado mostraba la etiqueta.
     */
    private String renderLogicalAxiomWithIris(OWLAxiom axiom) {
        return renderLogicalAxiom(axiom, true);
    }

    private String renderLogicalAxiom(OWLAxiom axiom, boolean withIris) {
        DLSyntaxObjectRenderer renderer = new DLSyntaxObjectRenderer() {
            // Un literal entre comillas, con su idioma. Sin comillas,
            // `∃ hasName.{pizza linda}` se leia como un conjunto de individuos,
            // y la pantalla no podia saber que lo de adentro es texto: le
            // acortaba las IRIs que tuviera escritas.
            @Override
            public void visit(OWLLiteral literal) {
                String text = literal.getLiteral().replace("\\", "\\\\").replace("\"", "\\\"");
                write("\"" + text + "\"" + (literal.hasLang() ? "@" + literal.getLang() : ""));
            }

            // Un DisjointClasses se escribe como un unico axioma. Con dos
            // clases: "A ⊓ B ⊑ ⊥". Con mas, la notacion indexada de la
            // literatura DL, cuyo largo crece lineal con la cantidad de clases
            // (la expansion por pares de OWLAPI crece con n(n-1)/2):
            //   Cᵢ ⊓ Cⱼ ⊑ ⊥  (i ≠ j),  Cᵢ ∈ {A, B, C}
            // Los operandos pasan por accept(this), asi que los nombres salen
            // del ShortFormProvider (y como <iri> en modo withIris). "Cᵢ" y
            // "Cⱼ" son texto fijo, sin angulos, asi que no se toman por una
            // IRI a resolver.
            @Override
            public void visit(OWLDisjointClassesAxiom axiom) {
                List<OWLClassExpression> operands = axiom.getOperandsAsList();
                if (operands.size() == 2) {
                    writeConjunct(operands.get(0));
                    write(" ⊓ ");
                    writeConjunct(operands.get(1));
                    write(" ⊑ ⊥");
                    return;
                }
                write("Cᵢ ⊓ Cⱼ ⊑ ⊥  (i ≠ j),  Cᵢ ∈ {");
                for (int i = 0; i < operands.size(); i++) {
                    if (i > 0) {
                        write(", ");
                    }
                    operands.get(i).accept(this);
                }
                write("}");
            }

            // Una expresion compuesta va entre parentesis al lado de "⊓": sin
            // ellos, "A ⊔ B ⊓ C ⊑ ⊥" no dice cual de las dos lecturas es.
            private void writeConjunct(OWLClassExpression operand) {
                if (operand.isAnonymous()) {
                    write("(");
                    operand.accept(this);
                    write(")");
                } else {
                    operand.accept(this);
                }
            }
        };
        renderer.setShortFormProvider(new ShortFormProvider() {
            @Override
            public String getShortForm(org.semanticweb.owlapi.model.OWLEntity entity) {
                if (withIris) {
                    // Entre angulos, que es la marca que ya usa el resto de la
                    // aplicacion para decir "aca va un nombre a resolver".
                    return "<" + entity.getIRI().toString() + ">";
                }
                String shortForm = entity.getIRI().getShortForm();
                return shortForm == null || shortForm.isEmpty()
                        ? entity.getIRI().toString()
                        : shortForm;
            }

            @Override
            public void dispose() {
            }
        });
        return renderer.render(axiom);
    }

    /**
     * Parsea un axioma escrito en sintaxis Manchester OWL, usando la
     * ontologia cargada como vocabulario/contexto para resolver entidades.
     *
     * Ejemplo:
     *   Person and (hasParent some Person) SubClassOf PersonWithParent
     *
     * El objeto devuelto es la representacion OWLAPI del axioma, asi que el
     * mismo parser sirve tanto para validar como para modificar la ontologia.
     */
    private OWLAxiom parseManchesterAxiomInternal(String manchesterAxiom) {
        if (ontology == null) {
            throw new IllegalStateException("No hay ontologia cargada");
        }

        if (manchesterAxiom == null || manchesterAxiom.trim().isEmpty()) {
            throw new IllegalArgumentException("El axioma Manchester no puede estar vacio");
        }

        String trimmed = manchesterAxiom.trim();

        // 1) Forma "compacta" (sin frame de entidad): "sujeto PALABRA_CLAVE
        //    expresion", p. ej. "PizzaBase SubClassOf (...)". Es la forma que
        //    este backend acepto historicamente y que siguen usando los
        //    axiomas ya guardados, asi que se intenta primero sin cambios.
        try {
            return parseManchesterAxiomCompact(trimmed);
        } catch (RuntimeException compactFailure) {
            // 2) Forma Manchester "real", con frame de entidad, p. ej.
            //    "Class: PizzaBase SubClassOf: (...)", "ObjectProperty: hasBase
            //    Domain: PizzaBase" o "Individual: x Types: C". En vez de
            //    adivinar a mano (con regex) que parte del texto "real" hay
            //    que sacar para que el parser de "un axioma suelto" lo acepte
            //    -algo que resulto ser distinto para cada palabra clave: unas
            //    (SubClassOf/EquivalentTo/DisjointWith entre expresiones de
            //    clase) aceptan la forma sin ":" pero otras (Types, Domain,
            //    Range, EquivalentTo entre propiedades, Characteristics,
            //    HasKey, DisjointUnionOf, los grupos "Misc" de 3+ miembros,
            //    etc.) exigen la forma "real" con ":" y devuelven errores de
            //    columna que no coinciden con lo que se penso que se le
            //    mandaba al parser-, se parsea el texto TAL CUAL LO ESCRIBE/
            //    MUESTRA ESTE BACKEND, usando el parser de DOCUMENTOS
            //    Manchester de OWLAPI (el mismo que usa Protege para abrir un
            //    archivo .omn), envuelto en una mini-ontologia descartable.
            //    Esto cubre TODAS las palabras clave de la gramatica real sin
            //    necesidad de mantener una lista a mano de cuales llevan ":"
            //    y cuales no.
            try {
                return parseManchesterFrameAxiom(trimmed);
            } catch (RuntimeException frameFailure) {
                // Se informa el error del intento que correspondia al texto. Si
                // no empieza con un frame ("Class:", "Individual:"...), el error
                // del parser de documentos habla de una mini-ontologia que nadie
                // escribio —"linea 5, se esperaba Class:"—, y el que sirve es el
                // del axioma suelto.
                boolean framed = MANCHESTER_FRAME_START.matcher(trimmed).find();
                throw wrapManchesterParseError(trimmed, framed ? frameFailure : compactFailure);
            }
        }
    }

    /**
     * IRI ficticia de la mini-ontologia descartable que usa
     * {@link #parseManchesterFrameAxiom}. Nunca se persiste ni se expone:
     * vive solo mientras dura el parseo de un texto.
     */
    private static final IRI TEMP_MANCHESTER_PARSE_ONTOLOGY_IRI =
            IRI.create("urn:prgrado:temp-manchester-axiom-parse");

    /**
     * Parsea un frame "real" de sintaxis Manchester (con "Class:"/
     * "ObjectProperty:"/"DataProperty:"/"Individual:" y sus secciones, tal
     * cual las renderiza {@link #renderManchesterFrame}) usando el parser de
     * DOCUMENTOS Manchester de OWLAPI, en vez de tratar de reducirlo a mano a
     * la forma que acepta {@link #parseManchesterAxiomCompact}.
     *
     * Se envuelve el frame en una mini-ontologia temporal, con su propio
     * OWLOntologyManager (no comparte nada con `manager`/`ontology`, asi que
     * no hace falta ningun candado extra). Como todas las entidades se
     * renderizan con su IRI completa entre "<...>" (ver
     * {@link #manchesterShortFormProvider}, salvo los reservados "owl:..."
     * que el parser ya conoce), no hace falta copiarle prefijos de la
     * ontologia real: el axioma resultante queda armado sobre las MISMAS
     * IRIs, y por lo tanto se puede agregar tal cual a `ontology`.
     *
     * El parser declara automaticamente cada entidad "nueva" que encuentra
     * (una mini-ontologia arranca vacia), asi que el resultado trae, ademas
     * del axioma que el usuario querido, un OWLDeclarationAxiom por cada
     * entidad mencionada; esos se descartan aca. Si despues de descartarlos
     * no queda exactamente un axioma, se informa como error en vez de
     * devolver silenciosamente cualquiera de varios.
     */
    private OWLAxiom parseManchesterFrameAxiom(String frameText) {
        StringBuilder documentBuilder = new StringBuilder();
        documentBuilder.append("Ontology: <").append(TEMP_MANCHESTER_PARSE_ONTOLOGY_IRI).append(">\n");
        appendManchesterDeclarationsForReferencedEntities(documentBuilder, frameText);
        documentBuilder.append(frameText);
        String document = documentBuilder.toString();

        // Sin carpeta ni web: lo que se escribe en el campo es un axioma, y un
        // `Import: <...>` metido ahi no puede hacer que el servidor salga a buscar
        // nada. Con un manager comun, la OWL API lo bajaba.
        OWLOntologyManager tempManager = OntologyLoading.newManager(new SafeIriMapper(null, null));

        OWLOntology tempOntology;
        try {
            tempOntology = tempManager.loadOntologyFromOntologyDocument(
                    new StringDocumentSource(
                            document,
                            TEMP_MANCHESTER_PARSE_ONTOLOGY_IRI,
                            new ManchesterSyntaxDocumentFormat(),
                            null),
                    OntologyLoading.configuration());
        } catch (OWLOntologyCreationException e) {
            throw new IllegalArgumentException("Error de sintaxis Manchester: " + e.getMessage(), e);
        }

        List<OWLAxiom> nonDeclarations = new ArrayList<>();
        for (OWLAxiom axiom : tempOntology.getAxioms()) {
            if (axiom.getAxiomType() != AxiomType.DECLARATION) {
                nonDeclarations.add(axiom);
            }
        }

        if (nonDeclarations.size() != 1) {
            throw new IllegalArgumentException(
                    "El texto Manchester debe describir exactamente un axioma (se encontraron "
                            + nonDeclarations.size() + ")");
        }
        return nonDeclarations.get(0);
    }

    /**
     * Declara, en sintaxis Manchester (una linea "Class: &lt;iri&gt;",
     * "ObjectProperty: &lt;iri&gt;", etc., SIN secciones), cada entidad de la
     * ontologia real que aparece mencionada por su IRI completa entre
     * "&lt;...&gt;" en {@code frameText}.
     *
     * Sin esto, la mini-ontologia de {@link #parseManchesterFrameAxiom}
     * arranca completamente vacia, y el parser de documentos solo se entera
     * del tipo de una entidad (clase/propiedad de objeto/.../individuo)
     * cuando esa entidad es el SUJETO de un frame ("Class: X ..."). Una
     * entidad que solo aparece REFERENCIADA dentro del cuerpo (p. ej. "Pizza"
     * en "Class: GlutenFreeBase EquivalentTo: Pizza") le resulta
     * desconocida y el parseo falla con un error de tipo "Expected one of:
     * Class name Object property name ...". Declarando de antemano cada
     * entidad realmente mencionada (comparando el texto, para no listar toda
     * la ontologia en cada parseo) el parser ya sabe de que tipo es antes de
     * llegar al axioma en si.
     *
     * Frames declarativos repetidos para la misma entidad (uno vacio, de
     * aca, y el "real" del axioma) son validos en sintaxis Manchester: se
     * combinan como si fueran uno solo.
     */
    private void appendManchesterDeclarationsForReferencedEntities(StringBuilder document, String frameText) {
        for (OWLClass entity : ontology.getClassesInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "Class", entity.getIRI(), frameText);
        }
        for (org.semanticweb.owlapi.model.OWLObjectProperty entity : ontology.getObjectPropertiesInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "ObjectProperty", entity.getIRI(), frameText);
        }
        for (OWLDataProperty entity : ontology.getDataPropertiesInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "DataProperty", entity.getIRI(), frameText);
        }
        for (OWLNamedIndividual entity : ontology.getIndividualsInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "Individual", entity.getIRI(), frameText);
        }
        for (OWLAnnotationProperty entity : ontology.getAnnotationPropertiesInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "AnnotationProperty", entity.getIRI(), frameText);
        }
        for (OWLDatatype entity : ontology.getDatatypesInSignature()) {
            appendManchesterDeclarationIfMentioned(document, "Datatype", entity.getIRI(), frameText);
        }
    }

    private void appendManchesterDeclarationIfMentioned(
            StringBuilder document, String manchesterKeyword, IRI iri, String frameText) {
        String bracketed = "<" + iri + ">";
        if (frameText.contains(bracketed)) {
            document.append(manchesterKeyword).append(": ").append(bracketed).append('\n');
        }
    }

    /**
     * Envuelve un error de parseo Manchester (de OWLAPI o de la
     * construccion directa de HasKey/DisjointUnionOf) agregando, cuando es
     * posible identificarlos, los nombres del texto que no coinciden con
     * ninguna clase, propiedad, individuo o datatype de la ontologia
     * cargada (la causa mas comun de este tipo de error: un nombre mal
     * escrito o inexistente, como "mamaaa" en vez de "mama").
     *
     * Si no se encuentra ningun nombre asi, se devuelve la excepcion
     * original sin modificar (el mensaje de OWLAPI, aunque tecnico, sigue
     * siendo mejor que no decir nada).
     */
    private RuntimeException wrapManchesterParseError(String attemptedText, RuntimeException cause) {
        List<String> unknownNames = findUnknownManchesterNames(attemptedText);
        if (unknownNames.isEmpty()) {
            // Sin un nombre puntual que senialar, se dice que encontro el parser
            // y que esperaba, como Protege. El mensaje crudo de la OWL API trae
            // el registro de cada parser que probo y su pila de llamadas.
            return new IllegalArgumentException(manchesterSyntaxProblem(cause), cause);
        }

        String message = "No se reconocen estos nombres en la ontologia cargada: "
                + unknownNames.stream().map(name -> "'" + name + "'").collect(java.util.stream.Collectors.joining(", "))
                + ". Revisa que existan y que esten escritos exactamente igual (mayusculas y minusculas incluidas).";
        return new IllegalArgumentException(message, cause);
    }

    /** Un texto que empieza con un frame de Manchester: "Class:", "Individual:"... */
    private static final java.util.regex.Pattern MANCHESTER_FRAME_START = java.util.regex.Pattern.compile(
            "^(Class|ObjectProperty|DataProperty|AnnotationProperty|Individual|Datatype"
                    + "|DisjointClasses|EquivalentClasses|DisjointProperties|EquivalentProperties"
                    + "|SameIndividual|DifferentIndividuals)\\s*:");

    /**
     * Por que no se pudo leer un texto Manchester, en una linea.
     *
     * Lo que encontro el parser y lo que esperaba en su lugar, como lo muestra
     * Protege: "No se entiende "abc": se esperaba un individuo". Las IRIs se
     * muestran por su nombre corto, que es como se escribieron.
     *
     * @param failure el error del parser, o uno que lo traiga adentro.
     * @return el mensaje.
     */
    private String manchesterSyntaxProblem(Throwable failure) {
        org.semanticweb.owlapi.manchestersyntax.renderer.ParserException parse = findManchesterParserException(failure);
        if (parse == null) {
            String message = failure.getMessage() == null ? "" : failure.getMessage().trim();
            // Los errores propios (un axioma de mas, uno de menos) ya vienen en
            // una linea; los de la OWL API, no.
            return message.isEmpty() || message.contains("\n") || message.length() > 200
                    ? "No se pudo leer el texto en sintaxis Manchester."
                    : message;
        }

        String expected = expectedInManchester(parse);
        String token = parse.getCurrentToken() == null ? "" : parse.getCurrentToken().trim();
        if (token.isEmpty() || org.semanticweb.owlapi.manchestersyntax.parser.ManchesterOWLSyntaxTokenizer.eof(token)) {
            return "El texto quedo incompleto" + (expected.isEmpty() ? "." : ": falta " + expected + ".");
        }
        String shown = token.startsWith("<") && token.endsWith(">")
                ? "\"" + localNameOf(token.substring(1, token.length() - 1)) + "\""
                // Un literal ya trae sus comillas.
                : token.startsWith("\"") ? token : "\"" + token + "\"";
        return "No se entiende " + shown
                + (expected.isEmpty() ? "." : ": se esperaba " + expected + ".");
    }

    /**
     * El error de sintaxis que hay adentro de lo que tiro el parser.
     *
     * El parser de axiomas lo tira directo; el de documentos lo envuelve, a
     * veces en una excepcion de carga que guarda uno por cada parser probado.
     */
    private static org.semanticweb.owlapi.manchestersyntax.renderer.ParserException findManchesterParserException(
            Throwable failure) {
        java.util.Set<Throwable> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        java.util.Deque<Throwable> pending = new java.util.ArrayDeque<>();
        pending.add(failure);
        while (!pending.isEmpty()) {
            Throwable current = pending.poll();
            if (current == null || !seen.add(current)) {
                continue;
            }
            if (current instanceof org.semanticweb.owlapi.manchestersyntax.renderer.ParserException parse) {
                return parse;
            }
            if (current instanceof org.semanticweb.owlapi.io.UnparsableOntologyException unparsable) {
                pending.addAll(unparsable.getExceptions().values());
            }
            if (current.getCause() != null) {
                pending.add(current.getCause());
            }
        }
        return null;
    }

    /**
     * Lo que el parser esperaba, dicho en castellano: "un nombre de clase,
     * "(" o "{"". Los literales se nombran una vez aunque el parser liste
     * cada forma —con idioma, con tipo—.
     */
    private static String expectedInManchester(org.semanticweb.owlapi.manchestersyntax.renderer.ParserException parse) {
        java.util.LinkedHashSet<String> parts = new java.util.LinkedHashSet<>();
        if (parse.isClassNameExpected()) {
            parts.add("un nombre de clase");
        }
        if (parse.isObjectPropertyNameExpected()) {
            parts.add("una propiedad de objeto");
        }
        if (parse.isDataPropertyNameExpected()) {
            parts.add("una propiedad de datos");
        }
        if (parse.isIndividualNameExpected()) {
            parts.add("un individuo");
        }
        if (parse.isDatatypeNameExpected()) {
            parts.add("un tipo de dato");
        }
        if (parse.isAnnotationPropertyNameExpected()) {
            parts.add("una propiedad de anotacion");
        }
        if (parse.isIntegerExpected()) {
            parts.add("un numero entero");
        }
        for (String keyword : parse.getExpectedKeywords()) {
            if (keyword.contains("$Literal$")) {
                parts.add("un texto entre comillas dobles");
            } else if (keyword.equals("$integer$")) {
                parts.add("un numero entero");
            } else if (keyword.equals("$float$") || keyword.equals("$double$")) {
                parts.add("un numero");
            } else if (keyword.equals("true") || keyword.equals("false")) {
                parts.add("true o false");
            } else if (!keyword.isBlank()) {
                parts.add("\"" + keyword + "\"");
            }
        }
        List<String> list = new ArrayList<>(parts);
        if (list.isEmpty()) {
            return "";
        }
        if (list.size() == 1) {
            return list.get(0);
        }
        return String.join(", ", list.subList(0, list.size() - 1)) + " o " + list.get(list.size() - 1);
    }

    /**
     * Palabras reservadas de la sintaxis Manchester (frames, conectores
     * logicos, restricciones, caracteristicas de propiedades, literales,
     * prefijos conocidos) que nunca deben tratarse como un posible nombre
     * de entidad al buscar errores de tipeo. Ver
     * {@link #findUnknownManchesterNames}.
     */
    private static final java.util.Set<String> MANCHESTER_RESERVED_WORDS = new java.util.HashSet<>(
            java.util.Arrays.asList(
                    "Class", "ObjectProperty", "DataProperty", "AnnotationProperty", "Individual", "Datatype",
                    "SubClassOf", "EquivalentTo", "DisjointWith", "DisjointUnionOf", "HasKey",
                    "SubPropertyOf", "Domain", "Range", "InverseOf", "Characteristics",
                    "Types", "Type", "Facts", "SameAs", "DifferentFrom",
                    "EquivalentClasses", "DisjointClasses", "EquivalentProperties", "DisjointProperties",
                    "Functional", "InverseFunctional", "Transitive", "Symmetric", "Asymmetric",
                    "Reflexive", "Irreflexive",
                    "FunctionalProperty", "InverseFunctionalProperty", "TransitiveProperty",
                    "SymmetricProperty", "AsymmetricProperty", "ReflexiveProperty", "IrreflexiveProperty",
                    "and", "or", "not", "some", "only", "min", "max", "exactly", "value", "self", "inverse",
                    "that", "Thing", "Nothing", "true", "false",
                    "length", "minLength", "maxLength", "pattern", "langRange",
                    "owl", "rdf", "rdfs", "xsd"));

    // El literal admite comillas escapadas adentro ("una \"pizza\" rara"): sin
    // eso se cortaba en la primera, y las palabras que seguian se informaban
    // como nombres desconocidos.
    private static final java.util.regex.Pattern MANCHESTER_CANDIDATE_NAME_PATTERN = java.util.regex.Pattern.compile(
            "\"(?:[^\"\\\\]|\\\\.)*\"|[A-Za-z_][A-Za-z0-9_.\\-]*(?::[A-Za-z_][A-Za-z0-9_.\\-]*)?");

    private static final java.util.regex.Pattern MANCHESTER_BRACKETED_IRI_PATTERN =
            java.util.regex.Pattern.compile("<([^<>]+)>");

    /**
     * Busca, en el texto Manchester que el usuario intento parsear, los
     * nombres que no coinciden con ninguna clase, propiedad, individuo o
     * datatype de la ontologia cargada. Es una heuristica (no vuelve a
     * implementar la gramatica completa), pensada para cubrir el caso mas
     * comun de error: un nombre de entidad mal escrito o inexistente.
     *
     * Las referencias "&lt;IRI completa&gt;" (la forma en que el frontend
     * envuelve un nombre que no pudo resolver contra la ontologia, ver
     * expandManchesterText) se tratan como una sola unidad: se compara la
     * IRI entera y, si no coincide con ninguna entidad conocida, se agrega
     * solo su nombre local (el fragmento o ultimo segmento) a la lista, en
     * vez de trocear el resto de la URL (dominio, namespace, etc.) en
     * "nombres" sueltos que no tienen sentido mostrar.
     */
    private List<String> findUnknownManchesterNames(String text) {
        List<String> unknown = new ArrayList<>();
        if (text == null || ontology == null) {
            return unknown;
        }
        java.util.Set<String> known = collectKnownManchesterLocalNames();
        java.util.Set<String> knownIris = collectKnownManchesterIris();
        java.util.LinkedHashSet<String> candidates = new java.util.LinkedHashSet<>();

        java.util.regex.Matcher iriMatcher = MANCHESTER_BRACKETED_IRI_PATTERN.matcher(text);
        StringBuilder remainingText = new StringBuilder();
        int lastEnd = 0;
        while (iriMatcher.find()) {
            remainingText.append(text, lastEnd, iriMatcher.start());
            lastEnd = iriMatcher.end();
            String iriString = iriMatcher.group(1).trim();
            if (!knownIris.contains(iriString)) {
                candidates.add(manchesterLocalNameOfIri(iriString));
            }
        }
        remainingText.append(text.substring(lastEnd));

        java.util.regex.Matcher matcher = MANCHESTER_CANDIDATE_NAME_PATTERN.matcher(remainingText);
        while (matcher.find()) {
            String token = matcher.group();
            if (token.startsWith("\"")) {
                continue; // literal de texto entre comillas, no es un nombre
            }
            if (token.contains(":")) {
                continue; // nombre con prefijo (xsd:, owl:, un prefijo propio, etc.): no se valida aca
            }
            if (token.chars().allMatch(Character::isDigit)) {
                continue; // numero
            }
            if (MANCHESTER_RESERVED_WORDS.contains(token) || known.contains(token)) {
                continue;
            }
            candidates.add(token);
        }
        unknown.addAll(candidates);
        return unknown;
    }

    /**
     * El nombre corto con el que una IRI aparece en una expresion Manchester.
     *
     * @param iri la IRI completa.
     * @return su nombre local.
     */
    private String manchesterLocalNameOfIri(String iriString) {
        try {
            IRI iri = IRI.create(iriString);
            String fragment = iri.getFragment();
            return fragment != null && !fragment.isEmpty() ? fragment : iriString;
        } catch (RuntimeException malformedIri) {
            return iriString;
        }
    }

    /**
     * Todas las IRIs que la ontologia conoce, para resolver nombres cortos.
     *
     * Cuando alguien escribe `Pizza` en una expresion hay que saber a que IRI
     * corresponde. Sin este catalogo no habria contra que resolverlo.
     *
     * @return las IRIs de todas sus entidades.
     */
    private java.util.Set<String> collectKnownManchesterIris() {
        java.util.Set<String> iris = new java.util.HashSet<>();
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getClassesInSignature(Imports.INCLUDED)) {
            iris.add(entity.getIRI().toString());
        }
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getObjectPropertiesInSignature(Imports.INCLUDED)) {
            iris.add(entity.getIRI().toString());
        }
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getDataPropertiesInSignature(Imports.INCLUDED)) {
            iris.add(entity.getIRI().toString());
        }
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getIndividualsInSignature(Imports.INCLUDED)) {
            iris.add(entity.getIRI().toString());
        }
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getDatatypesInSignature()) {
            iris.add(entity.getIRI().toString());
        }
        for (org.semanticweb.owlapi.model.OWLEntity entity : ontology.getAnnotationPropertiesInSignature()) {
            iris.add(entity.getIRI().toString());
        }
        return iris;
    }

    /**
     * Los nombres cortos de todas las entidades, para reconocerlos al parsear.
     *
     * @return los nombres locales.
     */
    private java.util.Set<String> collectKnownManchesterLocalNames() {
        java.util.Set<String> names = new java.util.HashSet<>();
        addManchesterLocalNames(names, ontology.getClassesInSignature(Imports.INCLUDED));
        addManchesterLocalNames(names, ontology.getObjectPropertiesInSignature(Imports.INCLUDED));
        addManchesterLocalNames(names, ontology.getDataPropertiesInSignature(Imports.INCLUDED));
        addManchesterLocalNames(names, ontology.getIndividualsInSignature(Imports.INCLUDED));
        addManchesterLocalNames(names, ontology.getDatatypesInSignature());
        addManchesterLocalNames(names, ontology.getAnnotationPropertiesInSignature());
        return names;
    }

    /**
     * Suma al catalogo los nombres cortos de esas entidades.
     *
     * @param names el catalogo que se va llenando.
     * @param entities las entidades a agregar.
     */
    private void addManchesterLocalNames(
            java.util.Set<String> names,
            java.util.Collection<? extends org.semanticweb.owlapi.model.OWLEntity> entities) {
        for (org.semanticweb.owlapi.model.OWLEntity entity : entities) {
            IRI iri = entity.getIRI();
            String fragment = iri.getFragment();
            names.add(fragment != null && !fragment.isEmpty() ? fragment : iri.toString());
            names.add(iri.toString());
        }
    }

    /**
     * Interpreta una expresion Manchester y devuelve el axioma que describe.
     *
     * Es el camino inverso del render: lo que la persona escribio vuelve a ser un
     * objeto de la OWL API.
     *
     * @param typeId que tipo de axioma se espera.
     * @param text la expresion escrita.
     * @return el axioma, listo para aplicar.
     */
    private OWLAxiom parseManchesterAxiomCompact(String manchesterAxiom) {
        ManchesterOWLSyntaxParser parser = OWLManager.createManchesterParser();
        parser.setDefaultOntology(ontology);
        parser.setStringToParse(manchesterAxiom);
        return parser.parseAxiom();
    }


    /**
     * IRIs de las entidades predefinidas de OWL 2 (Thing/Nothing y las
     * propiedades top/bottom). La sintaxis Manchester las trata como
     * palabras clave reservadas ("owl:Thing", "owl:Nothing", etc.), no como
     * referencias de entidad arbitrarias: por eso {@link #renderManchesterAxiom}
     * las emite tal cual en vez de envolverlas entre "<...>" junto con el
     * resto de las entidades (ver el comentario en ese método).
     */
    private static final String OWL_THING_IRI = "http://www.w3.org/2002/07/owl#Thing";
    private static final String OWL_NOTHING_IRI = "http://www.w3.org/2002/07/owl#Nothing";
    private static final String OWL_TOP_OBJECT_PROPERTY_IRI = "http://www.w3.org/2002/07/owl#topObjectProperty";
    private static final String OWL_BOTTOM_OBJECT_PROPERTY_IRI = "http://www.w3.org/2002/07/owl#bottomObjectProperty";
    private static final String OWL_TOP_DATA_PROPERTY_IRI = "http://www.w3.org/2002/07/owl#topDataProperty";
    private static final String OWL_BOTTOM_DATA_PROPERTY_IRI = "http://www.w3.org/2002/07/owl#bottomDataProperty";

    /**
     * Convierte un axioma OWLAPI a sintaxis Manchester usando IRIs
     * explicitas. Esto evita colisiones cuando dos entidades comparten el
     * mismo nombre local, y hace que el resultado sea seguro para enviar de
     * vuelta a Django.
     *
     * Excepcion: Thing/Nothing y las propiedades top/bottom de OWL se
     * escriben con su palabra clave Manchester ("owl:Thing", etc.) en vez de
     * "<IRI completa>". Se detectó que, para restricciones de cardinalidad
     * calificadas explícitamente con owl:Thing (p. ej. "hasBase min 1
     * <http://www.w3.org/2002/07/owl#Thing>"), el propio parser de OWLAPI no
     * siempre puede releer ese texto (falla con "Expected one of: Class name
     * ( {" justo al llegar a esa IRI) — es decir, el render no era
     * bidireccional con el parser para este caso puntual. Emitir la palabra
     * clave reservada evita el problema y además es la forma estándar en la
     * que cualquier herramienta Manchester (p. ej. Protégé) muestra estas
     * entidades.
     */
    /**
     * La palabra clave Manchester de una entidad predefinida, o null.
     *
     * Thing/Nothing y las propiedades top/bottom se escriben con su palabra
     * reservada y no con su IRI, tanto para mostrar como para volver al parser.
     */
    private static String owlKeyword(String iri) {
        if (iri.equals(OWL_THING_IRI)) {
            return "owl:Thing";
        }
        if (iri.equals(OWL_NOTHING_IRI)) {
            return "owl:Nothing";
        }
        if (iri.equals(OWL_TOP_OBJECT_PROPERTY_IRI)) {
            return "owl:topObjectProperty";
        }
        if (iri.equals(OWL_BOTTOM_OBJECT_PROPERTY_IRI)) {
            return "owl:bottomObjectProperty";
        }
        if (iri.equals(OWL_TOP_DATA_PROPERTY_IRI)) {
            return "owl:topDataProperty";
        }
        if (iri.equals(OWL_BOTTOM_DATA_PROPERTY_IRI)) {
            return "owl:bottomDataProperty";
        }
        return null;
    }

    /**
     * Nombres visibles en vez de IRIs, para leer el axioma.
     *
     * El otro proveedor escribe la IRI completa a proposito: ese texto vuelve al
     * parser cuando se edita un axioma, y un nombre corto puede ser ambiguo si
     * dos entidades lo comparten. Para mostrar no sirve —un axioma de pizza
     * ocupaba media pantalla de URLs— asi que aca se usa el mismo nombre que el
     * grafo pone en los nodos: el rdfs:label si existe, y si no el final de la
     * IRI. Este render es de solo lectura: no vuelve al parser.
     */
    private ShortFormProvider manchesterDisplayShortFormProvider() {
        return manchesterDisplayShortFormProvider(iri -> displayName(IRI.create(iri)));
    }

    /**
     * Lo mismo, nombrando cada entidad como la nombra quien mira.
     *
     * @param nameOf el nombre de una entidad, a partir de su IRI.
     * @return el proveedor de nombres.
     */
    private ShortFormProvider manchesterDisplayShortFormProvider(
            java.util.function.Function<String, String> nameOf) {
        return new ShortFormProvider() {
            @Override
            public String getShortForm(org.semanticweb.owlapi.model.OWLEntity entity) {
                String reserved = owlKeyword(entity.getIRI().toString());
                if (reserved != null) {
                    return reserved;
                }
                // Manchester encomilla los nombres que no se pueden escribir
                // sueltos; muchos labels tienen espacios ("biological process").
                return EntityRendering.manchesterToken(nameOf.apply(entity.getIRI().toString()));
            }

            @Override
            public void dispose() {
            }
        };
    }

    /**
     * El axioma en su forma canonica: sintaxis funcional con las IRIs enteras.
     *
     * Es la identidad del axioma, no su presentacion. La auditoria la necesita
     * porque de esas filas depende poder reconstruir a que estado volver, y para
     * eso hay que poder decir si el axioma que entro en un commit es *el mismo*
     * que salio en otro.
     *
     * El Manchester de mostrar no sirve para eso, y no es un defecto suyo:
     *
     * - Usa el `rdfs:label`, y dos entidades pueden compartirlo. Dos axiomas
     *   distintos quedarian escritos igual.
     * - El label cambia con el tiempo. El mismo axioma quedaria escrito de una
     *   forma en un commit y de otra en el siguiente, y al comparar pareceria
     *   que uno salio y otro entro.
     * - Aplasta saltos de linea y borra el `owl:Thing` de relleno de las
     *   cardinalidades, a proposito, porque para leer molesta.
     *
     * El `DefaultPrefixManager` vacio es lo que fuerza las IRIs enteras. Sin el,
     * el render abrevia con el prefijo por defecto de la ontologia contra la que
     * se renderiza —`:Margherita` en vez de la IRI— y el texto pasaria a
     * depender de contra cual se renderizo. Los prefijos que quedan (`rdfs:`,
     * `owl:`, `xsd:`) los fija la especificacion, asi que son estables.
     */
    String canonicalAxiom(OWLAxiom axiom) {
        if (axiom == null) {
            return "";
        }

        StringWriter writer = new StringWriter();
        FunctionalSyntaxObjectRenderer renderer =
                new FunctionalSyntaxObjectRenderer(ontology, writer);
        renderer.setPrefixManager(new DefaultPrefixManager());
        axiom.accept(renderer);

        // Una sola linea, para que dos textos iguales se comparen como iguales.
        // Ojo con "\\s": desde Java 15 es un escape valido y significa un espacio,
        // asi que sin duplicar la barra esto no tocaria los saltos.
        return writer.toString().replaceAll("\\s+", " ").trim();
    }

    /** El axioma en Manchester con nombres visibles, en una sola linea. */
    private String renderManchesterForDisplay(OWLAxiom axiom) {
        return renderManchesterForDisplay(axiom, manchesterDisplayShortFormProvider());
    }

    /**
     * El axioma en Manchester, con cada entidad nombrada en el modo de quien mira.
     *
     * @param axiom el axioma.
     * @param rendering como nombra quien mira.
     * @return el texto, en una sola linea.
     */
    private String renderManchesterForDisplay(OWLAxiom axiom, EntityRendering rendering) {
        return renderManchesterForDisplay(axiom, manchesterDisplayShortFormProvider(rendering::nameOf));
    }

    private String renderManchesterForDisplay(OWLAxiom axiom, ShortFormProvider names) {
        ManchesterOWLSyntaxOWLObjectRendererImpl renderer =
                new ManchesterOWLSyntaxOWLObjectRendererImpl();
        renderer.setShortFormProvider(names);
        // Los saltos de linea del render se aplastan: en el panel cada axioma es
        // un renglon. Ojo con "\\s": desde Java 15 es un escape valido y significa
        // un espacio, asi que sin duplicar la barra esto no tocaria los saltos.
        String text = renderer.render(axiom).replaceAll("\\s+", " ").trim();

        // Una cardinalidad sin calificar tiene owl:Thing de relleno adentro de la
        // OWL API, pero el archivo no lo dice y Protege tampoco lo muestra:
        // `hasTopping min 3`, no `hasTopping min 3 owl:Thing`. El panel muestra
        // lo que el axioma dice.
        return text.replaceAll(" (min|max|exactly) ([0-9]+) owl:Thing", " $1 $2");
    }

    /**
     * Como nombrar cada entidad al renderizar una expresion para el parser.
     *
     * Escribe la IRI entera a proposito: ese texto vuelve al parser cuando se
     * edita un axioma, y un nombre corto puede ser ambiguo.
     *
     * @return el proveedor de nombres.
     */
    private ShortFormProvider manchesterShortFormProvider() {
        return new ShortFormProvider() {
            @Override
            public String getShortForm(org.semanticweb.owlapi.model.OWLEntity entity) {
                String iri = entity.getIRI().toString();
                String reserved = owlKeyword(iri);
                if (reserved != null) {
                    return reserved;
                }
                return "<" + iri + ">";
            }

            @Override
            public void dispose() {
            }
        };
    }

    /**
     * Renderiza un axioma en sintaxis Manchester. Cuando el tipo de axioma
     * tiene una forma con "frame" de entidad inequivoca (ver
     * {@link #renderManchesterFrame}), se usa esa forma "real"
     * ("Class: X SubClassOf: ...", "ObjectProperty: p Domain: ...", etc.),
     * tal como la muestran Protégé u otras herramientas Manchester. Esto
     * incluye las aserciones sobre individuos ("Individual: x Types: ...",
     * "Individual: x Facts: ...", "SameAs:", "DifferentFrom:"), las
     * caracteristicas de propiedades ("Characteristics: Functional", etc.),
     * "HasKey:", "DisjointUnionOf:" y las agrupaciones "Misc" de 3 o mas
     * miembros ("EquivalentClasses:"/"DisjointClasses:"/etc., sin frame de
     * entidad). Para el resto de los axiomas (GCIs con subclase anonima,
     * aserciones negativas de propiedad, cadenas de subpropiedades, etc.)
     * se mantiene la representacion compacta anterior ("sujeto SubClassOf
     * expresion", sin "Class:"), que sigue siendo Manchester valido aunque
     * no tenga el prefijo de frame.
     */
    private String renderManchesterAxiom(OWLAxiom axiom) {
        String framed = renderManchesterFrame(axiom);
        if (framed != null) {
            return framed;
        }
        return renderManchesterAxiomCompact(axiom);
    }

    /**
     * El axioma en Manchester con las IRIs enteras.
     *
     * Este texto vuelve al parser cuando se edita el axioma, asi que las IRIs van
     * completas: un nombre corto es ambiguo si dos entidades lo comparten. Para
     * mostrar en pantalla esta `renderManchesterForDisplay`.
     *
     * @param axiom el axioma.
     * @return la expresion, en una linea.
     */
    private String renderManchesterAxiomCompact(OWLAxiom axiom) {
        // El renderer de la OWL API no escribe nada para una definicion de
        // tipo: en Manchester solo existe dentro de su frame. Sin esto, los
        // usos de xsd:integer contaban el axioma y lo mostraban vacio.
        if (axiom instanceof org.semanticweb.owlapi.model.OWLDatatypeDefinitionAxiom definition) {
            return "Datatype: " + manchesterShortForm(definition.getDatatype())
                    + " EquivalentTo: " + renderManchesterExpression(definition.getDataRange());
        }
        ManchesterOWLSyntaxOWLObjectRendererImpl renderer =
                new ManchesterOWLSyntaxOWLObjectRendererImpl();
        renderer.setShortFormProvider(manchesterShortFormProvider());
        return renderer.render(axiom);
    }

    /**
     * Una expresion de clase en Manchester, con las IRIs enteras.
     *
     * @param object la expresion.
     * @return su texto.
     */
    private String renderManchesterExpression(org.semanticweb.owlapi.model.OWLObject object) {
        ManchesterOWLSyntaxOWLObjectRendererImpl renderer =
                new ManchesterOWLSyntaxOWLObjectRendererImpl();
        renderer.setShortFormProvider(manchesterShortFormProvider());
        return renderer.render(object);
    }

    /**
     * Como se escribe una entidad dentro de una expresion que vuelve al parser.
     *
     * @param entity la entidad.
     * @return su IRI entre angulos, o la palabra reservada si es una de OWL.
     */
    private String manchesterShortForm(org.semanticweb.owlapi.model.OWLEntity entity) {
        return manchesterShortFormProvider().getShortForm(entity);
    }

    /**
     * Intenta renderizar un axioma con el frame de entidad Manchester
     * "real" ("Class:"/"ObjectProperty:"/"DataProperty:" + una unica
     * seccion). Sólo cubre los casos donde esa forma es inequivoca; el texto
     * vuelve al gateway por {@link #parseManchesterFrameAxiom}, que lo lee
     * con el parser de documentos, asi que agregar/quitar un axioma con el
     * texto que este metodo genera funciona siempre. Devuelve null si el axioma no
     * corresponde a ninguno de estos casos, para que el llamador use la
     * representacion compacta.
     */
    private String renderManchesterFrame(OWLAxiom axiom) {
        if (axiom instanceof OWLSubClassOfAxiom) {
            OWLSubClassOfAxiom subClassAxiom = (OWLSubClassOfAxiom) axiom;
            if (subClassAxiom.getSubClass().isOWLClass()) {
                return "Class: " + manchesterShortForm(subClassAxiom.getSubClass().asOWLClass())
                        + " SubClassOf: " + renderManchesterExpression(subClassAxiom.getSuperClass());
            }
            return null;
        }

        if (axiom instanceof OWLEquivalentClassesAxiom) {
            List<OWLClassExpression> expressions =
                    ((OWLEquivalentClassesAxiom) axiom).getOperandsAsList();
            if (expressions.size() == 2 && expressions.get(0).isOWLClass()) {
                return "Class: " + manchesterShortForm(expressions.get(0).asOWLClass())
                        + " EquivalentTo: " + renderManchesterExpression(expressions.get(1));
            }
            if (expressions.size() >= 3) {
                // Agrupacion "Misc" (3 o mas miembros): no hay una unica
                // entidad "sujeto" natural, asi que se usa la forma
                // Manchester real sin frame de entidad ("EquivalentClasses:
                // A, B, C").
                return "EquivalentClasses: " + expressions.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLDisjointClassesAxiom) {
            List<OWLClassExpression> expressions =
                    ((OWLDisjointClassesAxiom) axiom).getOperandsAsList();
            if (expressions.size() == 2 && expressions.get(0).isOWLClass()) {
                return "Class: " + manchesterShortForm(expressions.get(0).asOWLClass())
                        + " DisjointWith: " + renderManchesterExpression(expressions.get(1));
            }
            if (expressions.size() >= 3) {
                return "DisjointClasses: " + expressions.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLSubObjectPropertyOfAxiom) {
            OWLSubObjectPropertyOfAxiom subProperty = (OWLSubObjectPropertyOfAxiom) axiom;
            if (subProperty.getSubProperty().isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(subProperty.getSubProperty().asOWLObjectProperty())
                        + " SubPropertyOf: " + renderManchesterExpression(subProperty.getSuperProperty());
            }
            return null;
        }

        if (axiom instanceof OWLEquivalentObjectPropertiesAxiom) {
            List<OWLObjectPropertyExpression> properties =
                    new ArrayList<>(((OWLEquivalentObjectPropertiesAxiom) axiom).getProperties());
            if (properties.size() == 2 && properties.get(0).isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(properties.get(0).asOWLObjectProperty())
                        + " EquivalentTo: " + renderManchesterExpression(properties.get(1));
            }
            if (properties.size() >= 3) {
                return "EquivalentProperties: " + properties.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLDisjointObjectPropertiesAxiom) {
            List<OWLObjectPropertyExpression> properties =
                    new ArrayList<>(((OWLDisjointObjectPropertiesAxiom) axiom).getProperties());
            if (properties.size() == 2 && properties.get(0).isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(properties.get(0).asOWLObjectProperty())
                        + " DisjointWith: " + renderManchesterExpression(properties.get(1));
            }
            if (properties.size() >= 3) {
                return "DisjointProperties: " + properties.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLObjectPropertyDomainAxiom) {
            OWLObjectPropertyDomainAxiom domainAxiom = (OWLObjectPropertyDomainAxiom) axiom;
            if (domainAxiom.getProperty().isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(domainAxiom.getProperty().asOWLObjectProperty())
                        + " Domain: " + renderManchesterExpression(domainAxiom.getDomain());
            }
            return null;
        }

        if (axiom instanceof OWLObjectPropertyRangeAxiom) {
            OWLObjectPropertyRangeAxiom rangeAxiom = (OWLObjectPropertyRangeAxiom) axiom;
            if (rangeAxiom.getProperty().isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(rangeAxiom.getProperty().asOWLObjectProperty())
                        + " Range: " + renderManchesterExpression(rangeAxiom.getRange());
            }
            return null;
        }

        if (axiom instanceof OWLClassAssertionAxiom) {
            OWLClassAssertionAxiom classAssertion = (OWLClassAssertionAxiom) axiom;
            if (classAssertion.getIndividual().isNamed()) {
                return "Individual: " + manchesterShortForm(classAssertion.getIndividual().asOWLNamedIndividual())
                        + " Types: " + renderManchesterExpression(classAssertion.getClassExpression());
            }
            return null;
        }

        if (axiom instanceof OWLObjectPropertyAssertionAxiom) {
            OWLObjectPropertyAssertionAxiom fact = (OWLObjectPropertyAssertionAxiom) axiom;
            if (fact.getSubject().isNamed() && fact.getProperty().isNamed() && fact.getObject().isNamed()) {
                return "Individual: " + manchesterShortForm(fact.getSubject().asOWLNamedIndividual())
                        + " Facts: " + manchesterShortForm(fact.getProperty().asOWLObjectProperty())
                        + " " + manchesterShortForm(fact.getObject().asOWLNamedIndividual());
            }
            return null;
        }

        if (axiom instanceof OWLDataPropertyAssertionAxiom) {
            OWLDataPropertyAssertionAxiom fact = (OWLDataPropertyAssertionAxiom) axiom;
            if (fact.getSubject().isNamed() && !fact.getProperty().isAnonymous()) {
                return "Individual: " + manchesterShortForm(fact.getSubject().asOWLNamedIndividual())
                        + " Facts: " + manchesterShortForm(fact.getProperty().asOWLDataProperty())
                        + " " + renderManchesterExpression(fact.getObject());
            }
            return null;
        }

        if (axiom instanceof OWLSameIndividualAxiom) {
            List<org.semanticweb.owlapi.model.OWLIndividual> individuals =
                    new ArrayList<>(((OWLSameIndividualAxiom) axiom).getIndividuals());
            if (individuals.size() == 2 && individuals.get(0).isNamed() && individuals.get(1).isNamed()) {
                return "Individual: " + manchesterShortForm(individuals.get(0).asOWLNamedIndividual())
                        + " SameAs: " + manchesterShortForm(individuals.get(1).asOWLNamedIndividual());
            }
            return null;
        }

        if (axiom instanceof OWLDifferentIndividualsAxiom) {
            List<org.semanticweb.owlapi.model.OWLIndividual> individuals =
                    new ArrayList<>(((OWLDifferentIndividualsAxiom) axiom).getIndividuals());
            if (individuals.size() == 2 && individuals.get(0).isNamed() && individuals.get(1).isNamed()) {
                return "Individual: " + manchesterShortForm(individuals.get(0).asOWLNamedIndividual())
                        + " DifferentFrom: " + manchesterShortForm(individuals.get(1).asOWLNamedIndividual());
            }
            return null;
        }

        if (axiom instanceof OWLFunctionalObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLFunctionalObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Functional";
            }
            return null;
        }

        if (axiom instanceof OWLInverseFunctionalObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLInverseFunctionalObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: InverseFunctional";
            }
            return null;
        }

        if (axiom instanceof OWLTransitiveObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLTransitiveObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Transitive";
            }
            return null;
        }

        if (axiom instanceof OWLSymmetricObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLSymmetricObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Symmetric";
            }
            return null;
        }

        if (axiom instanceof OWLAsymmetricObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLAsymmetricObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Asymmetric";
            }
            return null;
        }

        if (axiom instanceof OWLReflexiveObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLReflexiveObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Reflexive";
            }
            return null;
        }

        if (axiom instanceof OWLIrreflexiveObjectPropertyAxiom) {
            OWLObjectPropertyExpression property = ((OWLIrreflexiveObjectPropertyAxiom) axiom).getProperty();
            if (property.isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(property.asOWLObjectProperty())
                        + " Characteristics: Irreflexive";
            }
            return null;
        }

        if (axiom instanceof OWLFunctionalDataPropertyAxiom) {
            OWLDataPropertyExpression property = ((OWLFunctionalDataPropertyAxiom) axiom).getProperty();
            if (!property.isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(property.asOWLDataProperty())
                        + " Characteristics: Functional";
            }
            return null;
        }

        if (axiom instanceof OWLHasKeyAxiom) {
            OWLHasKeyAxiom hasKey = (OWLHasKeyAxiom) axiom;
            if (hasKey.getClassExpression().isOWLClass()) {
                String properties = hasKey.getPropertyExpressions().stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
                if (properties.isEmpty()) {
                    return null;
                }
                return "Class: " + manchesterShortForm(hasKey.getClassExpression().asOWLClass())
                        + " HasKey: " + properties;
            }
            return null;
        }

        if (axiom instanceof OWLDisjointUnionAxiom) {
            OWLDisjointUnionAxiom disjointUnion = (OWLDisjointUnionAxiom) axiom;
            String members = disjointUnion.getClassExpressions().stream()
                    .map(this::renderManchesterExpression)
                    .collect(java.util.stream.Collectors.joining(", "));
            if (members.isEmpty()) {
                return null;
            }
            return "Class: " + manchesterShortForm(disjointUnion.getOWLClass())
                    + " DisjointUnionOf: " + members;
        }

        if (axiom instanceof OWLInverseObjectPropertiesAxiom) {
            OWLInverseObjectPropertiesAxiom inverse = (OWLInverseObjectPropertiesAxiom) axiom;
            if (inverse.getFirstProperty().isNamed()) {
                return "ObjectProperty: " + manchesterShortForm(inverse.getFirstProperty().asOWLObjectProperty())
                        + " InverseOf: " + renderManchesterExpression(inverse.getSecondProperty());
            }
            return null;
        }

        if (axiom instanceof OWLSubDataPropertyOfAxiom) {
            OWLSubDataPropertyOfAxiom subProperty = (OWLSubDataPropertyOfAxiom) axiom;
            if (!subProperty.getSubProperty().isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(subProperty.getSubProperty().asOWLDataProperty())
                        + " SubPropertyOf: " + renderManchesterExpression(subProperty.getSuperProperty());
            }
            return null;
        }

        if (axiom instanceof OWLEquivalentDataPropertiesAxiom) {
            List<OWLDataPropertyExpression> properties =
                    new ArrayList<>(((OWLEquivalentDataPropertiesAxiom) axiom).getProperties());
            if (properties.size() == 2 && !properties.get(0).isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(properties.get(0).asOWLDataProperty())
                        + " EquivalentTo: " + renderManchesterExpression(properties.get(1));
            }
            if (properties.size() >= 3) {
                return "EquivalentProperties: " + properties.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLDisjointDataPropertiesAxiom) {
            List<OWLDataPropertyExpression> properties =
                    new ArrayList<>(((OWLDisjointDataPropertiesAxiom) axiom).getProperties());
            if (properties.size() == 2 && !properties.get(0).isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(properties.get(0).asOWLDataProperty())
                        + " DisjointWith: " + renderManchesterExpression(properties.get(1));
            }
            if (properties.size() >= 3) {
                return "DisjointProperties: " + properties.stream()
                        .map(this::renderManchesterExpression)
                        .collect(java.util.stream.Collectors.joining(", "));
            }
            return null;
        }

        if (axiom instanceof OWLDataPropertyDomainAxiom) {
            OWLDataPropertyDomainAxiom domainAxiom = (OWLDataPropertyDomainAxiom) axiom;
            if (!domainAxiom.getProperty().isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(domainAxiom.getProperty().asOWLDataProperty())
                        + " Domain: " + renderManchesterExpression(domainAxiom.getDomain());
            }
            return null;
        }

        if (axiom instanceof OWLDataPropertyRangeAxiom) {
            OWLDataPropertyRangeAxiom rangeAxiom = (OWLDataPropertyRangeAxiom) axiom;
            if (!rangeAxiom.getProperty().isAnonymous()) {
                return "DataProperty: " + manchesterShortForm(rangeAxiom.getProperty().asOWLDataProperty())
                        + " Range: " + renderManchesterExpression(rangeAxiom.getRange());
            }
            return null;
        }

        return null;
    }

    /**
     * Agrega un axioma OWL arbitrario expresado en sintaxis Manchester OWL.
     *
     * El parser resuelve los nombres de entidad contra la ontologia
     * cargada, asi que las expresiones de clase complejas, restricciones,
     * cardinalidades, expresiones de propiedad y demas constructos OWL
     * soportados no necesitan un metodo Java dedicado para cada uno.
     */
    public synchronized String addManchesterAxiom(String manchesterAxiom) {
        try {
            OWLAxiom axiom = parseManchesterAxiomInternal(manchesterAxiom);
            manager.addAxiom(ontology, axiom);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Elimina el axioma OWL representado por la expresion Manchester dada.
     * OWLAPI compara los axiomas de forma estructural, asi que las
     * diferencias de formato no afectan la eliminacion mientras ambos
     * textos describan el mismo axioma logico.
     */
    public synchronized String removeManchesterAxiom(String manchesterAxiom) {
        try {
            OWLAxiom axiom = parseManchesterAxiomInternal(manchesterAxiom);

            // Sacar algo que no esta no falla solo: es quitar un elemento de un
            // conjunto que no lo tiene, asi que no cambiaba nada y devolvia "OK".
            // El texto puede parsear bien y describir un axioma que la ontologia
            // no tiene —una disjuncion binaria cuando la escrita tiene cuatro
            // miembros, por ejemplo—, y ahi el usuario veia que si y la fila
            // seguia en su lugar.
            //
            // Se busca sin mirar las anotaciones: el texto Manchester no las
            // trae, y un axioma anotado no es igual al mismo sin anotar. Antes
            // se preguntaba por el axioma pelado, y cualquier axioma con
            // anotaciones —la procedencia de un SubClassOf en OBO— no se podia
            // quitar desde el panel. Se van con sus anotaciones, que son suyas.
            Set<OWLAxiom> variants = ontology.getAxiomsIgnoreAnnotations(axiom);
            if (variants.isEmpty()) {
                return "ERROR:La ontologia no tiene ese axioma tal como esta escrito";
            }

            manager.removeAxioms(ontology, variants);
            return "OK";
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Parsea un axioma Manchester sin modificar la ontologia y devuelve la
     * representacion Manchester normalizada que produce OWLAPI.
     *
     * Sirve para que Django valide el texto ingresado antes de persistirlo
     * y para obtener una representacion canonica para el editor.
     */
    public synchronized String parseManchesterAxiom(String manchesterAxiom) {
        try {
            OWLAxiom axiom = parseManchesterAxiomInternal(manchesterAxiom);
            return renderManchesterAxiom(axiom);
        } catch (Exception exception) {
            return "ERROR:" + exception.getMessage();
        }
    }

    /**
     * Verifica si un axioma Manchester ya esta presente en la ontologia.
     * La comparacion se hace sobre el axioma OWLAPI ya parseado, no sobre
     * el texto de origen, asi que las diferencias de espacios o formato se
     * ignoran. Las anotaciones tambien: el texto no las trae, y un axioma
     * anotado esta igual.
     */
    public synchronized boolean containsManchesterAxiom(String manchesterAxiom) {
        try {
            OWLAxiom axiom = parseManchesterAxiomInternal(manchesterAxiom);
            return !ontology.getAxiomsIgnoreAnnotations(axiom).isEmpty();
        } catch (Exception exception) {
            return false;
        }
    }

	// ------------------------------------------------------------------
	// Razonador (HermiT o ELK, a eleccion): activacion lazy, igual que
	// Protege Desktop.
	//
	// Cada usuario prende el suyo, y los que eligen el mismo tipo comparten
	// la instancia (ver ReasonerRun). Activar solo corre `isConsistent()`;
	// todo lo demas (jerarquia, detalle de una entidad, axiomas inferidos) se
	// pide despues, a demanda, con la instancia de la corrida del usuario.
	//
	// Una edicion deja viejas las corridas sin apagarlas; cargar otra
	// ontologia se lleva las instancias y descargar el proyecto, todo
	// (`OWLGateway.unloadIdle`/`unload`).
	//
	// Cual razonador se instancia lo decide `ReasonerType`; de ahi para abajo
	// todo el codigo habla con la interfaz OWLReasoner y no distingue cual es.
	// La unica excepcion es ELK, parcial: ver `TolerantReasoner`.
	// ------------------------------------------------------------------

	/** La corrida que tiene prendida el usuario, o null. */
	synchronized ReasonerRun reasonerRunOf(String user) {
		if (user == null || user.isEmpty()) {
			return null;
		}
		for (ReasonerRun run : reasonerRuns.values()) {
			if (run.users().contains(user)) {
				return run;
			}
		}
		return null;
	}

	/**
	 * La instancia con la que se le contesta al usuario, o null si no tiene el
	 * razonador prendido, no hay resultados o la ontologia es inconsistente.
	 *
	 * Puede ser de una revision anterior: lo viejo se muestra marcado, como
	 * pidio quien lo usa. Con la ontologia inconsistente no se infiere nada:
	 * una ontologia inconsistente implica cualquier cosa, y Protege hace lo
	 * mismo (corta y ofrece explicarla).
	 */
	synchronized OWLReasoner usableReasoner(String user) {
		ReasonerRun run = reasonerRunOf(user);
		return run != null && run.usable() ? run.reasoner() : null;
	}

	/** Si lo que se le muestra al usuario es de antes de la ultima edicion. */
	synchronized boolean isReasonerStale(String user) {
		ReasonerRun run = reasonerRunOf(user);
		return run != null && run.stale(revision);
	}

	/**
	 * Prende el razonador pedido para el usuario.
	 *
	 * Si otro ya tiene prendido el mismo tipo, se suma a esa corrida; si esa
	 * corrida estaba vieja, la recalcula (para todos los que la comparten).
	 * Si el usuario tenia otro tipo prendido, lo deja.
	 *
	 * Ejecuta UNICAMENTE `isConsistent()`: el resto se pide aparte.
	 *
	 * @param reasonerId id de `ReasonerType` ("hermit", "elk"). Nulo o vacio
	 *                   elige el predeterminado.
	 * @param user       quien lo prende, como lo identifica Django.
	 */
	public synchronized String activateReasonerJson(String reasonerId, String user) {
		ReasonerType chosenType;
		try {
			chosenType = ReasonerType.fromId(reasonerId);
		} catch (IllegalArgumentException exception) {
			return "ERROR:" + exception.getMessage();
		}
		if (ontology == null) {
			return "ERROR:No hay ontologia cargada";
		}

		ReasonerRun run = reasonerRuns.get(chosenType);
		boolean created = run == null;
		if (created) {
			run = new ReasonerRun(chosenType);
		}
		if (run.stale(revision)) {
			String failure = startReasonerRun(run);
			if (failure != null) {
				// El que tenia prendido sigue: recien se lo deja cuando el nuevo
				// arranco bien.
				return failure;
			}
		}
		if (created) {
			reasonerRuns.put(chosenType, run);
		}
		leaveReasoner(user, chosenType);
		run.users().add(user);
		return OntologyJson.reasonerStatus(this, user);
	}

	/**
	 * Suma al usuario a la corrida de ese tipo que ya esta prendida, sin
	 * calcular nada aunque este vieja.
	 *
	 * Es lo que puede hacer quien mira mientras otro edita (ver
	 * `activate_reasoner` en Django): calcular ocupa el proyecto y cambia lo
	 * que ven los que comparten la corrida, y mientras alguien edita eso lo
	 * decide solo quien edita. Se ve lo mismo que los demas que la comparten,
	 * marcado como viejo si lo es.
	 *
	 * @param reasonerId id de `ReasonerType`. Nulo o vacio elige el
	 *                   predeterminado.
	 * @param user       quien lo prende, como lo identifica Django.
	 * @return el estado del usuario, como `activateReasonerJson`; o, si nadie
	 *         tiene prendido ese tipo, `{"joined": false, "reasoner_name"}` sin
	 *         cambiar nada, porque prenderlo seria calcularlo.
	 */
	public synchronized String joinReasonerJson(String reasonerId, String user) {
		ReasonerType chosenType;
		try {
			chosenType = ReasonerType.fromId(reasonerId);
		} catch (IllegalArgumentException exception) {
			return "ERROR:" + exception.getMessage();
		}
		if (ontology == null) {
			return "ERROR:No hay ontologia cargada";
		}

		ReasonerRun run = reasonerRuns.get(chosenType);
		if (run == null) {
			return OntologyJson.reasonerNotRunning(chosenType);
		}
		leaveReasoner(user, chosenType);
		run.users().add(user);
		return OntologyJson.reasonerStatus(this, user);
	}

	/** Apaga el razonador del usuario: se va de su corrida, que sigue para los demas. */
	public synchronized String deactivateReasonerJson(String user) {
		leaveReasoner(user, null);
		return OntologyJson.reasonerStatus(this, user);
	}

	/**
	 * Recalcula la corrida del usuario sobre la ontologia actual, como el
	 * "Synchronize reasoner" de Protege. Vale para todos los que la comparten.
	 */
	public synchronized String syncReasonerJson(String user) {
		ReasonerRun run = reasonerRunOf(user);
		if (run != null && ontology != null) {
			String failure = startReasonerRun(run);
			if (failure != null) {
				return failure;
			}
		}
		return OntologyJson.reasonerStatus(this, user);
	}

	/** Si el usuario tiene el razonador prendido, cual, y si lo calculado esta al dia. */
	public synchronized String reasonerStatusJson(String user) {
		return OntologyJson.reasonerStatus(this, user);
	}

	/**
	 * Crea la instancia de la corrida sobre la ontologia actual.
	 *
	 * @return null si salio bien, o el `ERROR:` para devolver. Un fallo se
	 *         informa como error de la operacion y no como caida del gateway.
	 */
	private String startReasonerRun(ReasonerRun run) {
		try {
			run.start(ontology, revision);
			// Cambio lo que ven todos los que comparten la corrida.
			reasonerStamp++;
			return null;
		} catch (org.semanticweb.owlapi.reasoner.TimeOutException timeout) {
			return "ERROR:" + run.type().displayName() + " tardo mas de "
					+ (ReasonerType.timeoutMillis() / 1000) + " s y se corto. La ontologia puede"
					+ " ser demasiado compleja para el; ELK es mucho mas rapido, aunque deduce menos.";
		} catch (Exception | LinkageError failure) {
			String reason = failure.getMessage() != null
					? failure.getMessage()
					: failure.getClass().getSimpleName();
			return "ERROR:No se pudo activar " + run.type().displayName() + ": " + reason;
		}
	}

	/**
	 * Saca al usuario de las corridas, salvo de la del tipo `keep`. Una corrida
	 * sin nadie se libera en el acto: HermiT reserva estructuras internas y ELK
	 * hilos de trabajo que solo terminan con el dispose.
	 */
	private void leaveReasoner(String user, ReasonerType keep) {
		java.util.Iterator<Map.Entry<ReasonerType, ReasonerRun>> it = reasonerRuns.entrySet().iterator();
		while (it.hasNext()) {
			Map.Entry<ReasonerType, ReasonerRun> entry = it.next();
			if (entry.getKey() == keep) {
				continue;
			}
			ReasonerRun run = entry.getValue();
			run.users().remove(user);
			if (run.users().isEmpty()) {
				run.dispose();
				it.remove();
			}
		}
	}

	/**
	 * Los razonadores que se pueden activar, para el selector del editor.
	 *
	 * No depende de la ontologia ni del estado del razonador: vive aca solo
	 * porque Django habla con el gateway a traves del ProjectOntology del
	 * proyecto, y no hay otro punto de entrada por proyecto.
	 */
	public String availableReasonersJson() {
		return OntologyJson.availableReasoners();
	}

	/**
	 * Libera todos los razonadores, al descargar el proyecto.
	 *
	 * HermiT reserva estructuras internas; ELK ademas usa hilos de trabajo que
	 * solo terminan con el dispose. Sin esto quedarian vivos indefinidamente.
	 */
	synchronized void disposeReasoners() {
		for (ReasonerRun run : reasonerRuns.values()) {
			run.dispose();
		}
		reasonerRuns.clear();
	}

	/**
	 * Jerarquia de clases inferida COMPLETA, en una sola llamada: igual que
	 * el arbol asertado (`core`/`getSubClassRelations`), pero segun el
	 * razonador. Fuerza la clasificacion completa, asi que el cliente la pide
	 * una unica vez al abrir la vista "Jerarquia Inferida" (o al reactivar el
	 * razonador), no en cada expansion de nodo.
	 */
	public synchronized String getInferredHierarchyJson(String user) {
		return OntologyJson.inferredHierarchy(this, user);
	}

	/**
	 * Jerarquia de clases COMPLETA segun el razonador: super-clase directa
	 * inferida de cada clase con nombre (sin owl:Thing), en el mismo formato
	 * {sub, super} que usa `getSubClassRelations()` para la jerarquia asertada.
	 *
	 * Las insatisfacibles cuelgan de owl:Nothing, como en Protege. Preguntarle
	 * al razonador por sus superclases directas devuelve todas las hojas del
	 * arbol (owl:Nothing esta debajo de todo), y una sola aparecia repetida
	 * bajo decenas de padres.
	 *
	 * Fuerza la clasificacion completa (mismo costo que
	 * `getUnsatisfiableClassesJson`): se calcula una unica vez al entrar a la
	 * vista "Jerarquia Inferida", igual que la asertada se calcula una unica
	 * vez al cargar la ontologia, en vez de pedir los hijos de cada nodo por
	 * separado a medida que se expande.
	 */
	synchronized List<Map<String, String>> getInferredSubClassRelations(OWLReasoner reasoner) {
		List<Map<String, String>> result = new ArrayList<>();
		if (reasoner == null || ontology == null) {
			return result;
		}
		org.semanticweb.owlapi.reasoner.Node<OWLClass> bottom = reasoner.getBottomClassNode();
		for (String iri : getClasses()) {
			OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(iri));
			if (bottom.contains(owlClass)) {
				result.add(row("sub", iri, "super", OWL_NOTHING_IRI));
				continue;
			}
			for (OWLClass superClass : reasoner.getSuperClasses(owlClass, true).getFlattened()) {
				if (superClass.isOWLThing() || superClass.isOWLNothing() || superClass.equals(owlClass)) {
					continue;
				}
				result.add(row("sub", iri, "super", superClass.getIRI().toString()));
			}
		}
		sortRows(result, "sub", "super");
		return result;
	}

	/**
	 * Los axiomas que deduce el razonador y la ontologia todavia no tiene.
	 *
	 * Lo mismo que Protege exporta como axiomas inferidos: solo lo directo. Si
	 * A esta debajo de B y B debajo de C, "A SubClassOf C" no se lista: no dice
	 * nada que el arbol no muestre, y materializarlo llenaria la ontologia de
	 * axiomas redundantes que despues hay que mantener a mano (borrar "B
	 * SubClassOf C" ya no alcanzaria para sacar a A de C). Lo mismo con
	 * dominios, rangos, subpropiedades y tipos de un individuo.
	 *
	 * owl:Thing nunca es superclase, dominio, rango ni tipo inferido: es
	 * verdad de todo y no aporta. Una clase insatisfacible se informa una vez,
	 * como equivalente a owl:Nothing: con la consulta ingenua aparece debajo
	 * de cada hoja, porque owl:Nothing es subclase de todo.
	 *
	 * Se descarta lo que la ontologia (o una importada) ya afirma, lo que
	 * nombra una clase obsoleta, y lo que nombra algo que ya no existe (con una
	 * corrida vieja, despues de borrar).
	 *
	 * No se calcula al activar el razonador: fuerza la clasificacion completa.
	 *
	 * @param reasoner la instancia del usuario.
	 */
	synchronized List<OWLAxiom> inferredAxioms(OWLReasoner reasoner) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLDataFactory df = manager.getOWLDataFactory();
		Set<OWLAxiom> found = new LinkedHashSet<>();
		org.semanticweb.owlapi.reasoner.Node<OWLClass> bottom = reasoner.getBottomClassNode();

		// Clases.
		for (OWLClass owlClass : ontology.getClassesInSignature()) {
			if (owlClass.isOWLThing() || owlClass.isOWLNothing()) {
				continue;
			}
			if (bottom.contains(owlClass)) {
				found.add(df.getOWLEquivalentClassesAxiom(owlClass, df.getOWLNothing()));
				continue;
			}
			for (OWLClass superClass : reasoner.getSuperClasses(owlClass, true).getFlattened()) {
				if (!superClass.isOWLThing() && !superClass.equals(owlClass)) {
					found.add(df.getOWLSubClassOfAxiom(owlClass, superClass));
				}
			}
			for (OWLClass equivalent : reasoner.getEquivalentClasses(owlClass).getEntitiesMinus(owlClass)) {
				if (!equivalent.isOWLNothing()) {
					found.add(df.getOWLEquivalentClassesAxiom(owlClass, equivalent));
				}
			}
		}
		// Propiedades de objeto.
		org.semanticweb.owlapi.reasoner.Node<OWLObjectPropertyExpression> bottomObject =
				reasoner.getBottomObjectPropertyNode();
		for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature()) {
			if (property.isOWLTopObjectProperty() || property.isOWLBottomObjectProperty()
					|| bottomObject.contains(property)) {
				continue;
			}
			for (OWLObjectPropertyExpression superProperty
					: reasoner.getSuperObjectProperties(property, true).getFlattened()) {
				if (!superProperty.isAnonymous() && !superProperty.isOWLTopObjectProperty()
						&& !superProperty.equals(property)) {
					found.add(df.getOWLSubObjectPropertyOfAxiom(property, superProperty));
				}
			}
			for (OWLObjectPropertyExpression equivalent
					: reasoner.getEquivalentObjectProperties(property).getEntitiesMinus(property)) {
				// Los razonadores dicen "p es inversa de q" como equivalencia entre
				// p e inverse(q): se lo pasa al tipo de axioma que entiende el editor.
				found.add(equivalent.isAnonymous()
						? df.getOWLInverseObjectPropertiesAxiom(property, equivalent.getNamedProperty())
						: df.getOWLEquivalentObjectPropertiesAxiom(property, equivalent));
			}
			for (OWLClass domain : reasoner.getObjectPropertyDomains(property, true).getFlattened()) {
				if (!domain.isOWLThing()) {
					found.add(df.getOWLObjectPropertyDomainAxiom(property, domain));
				}
			}
			for (OWLClass range : reasoner.getObjectPropertyRanges(property, true).getFlattened()) {
				if (!range.isOWLThing()) {
					found.add(df.getOWLObjectPropertyRangeAxiom(property, range));
				}
			}
		}
		found.addAll(new InferredInverseObjectPropertiesAxiomGenerator().createAxioms(df, reasoner));
		found.addAll(new InferredObjectPropertyCharacteristicAxiomGenerator().createAxioms(df, reasoner));

		// Propiedades de datos.
		for (OWLDataProperty property : ontology.getDataPropertiesInSignature()) {
			if (property.isOWLTopDataProperty() || property.isOWLBottomDataProperty()) {
				continue;
			}
			for (OWLDataProperty superProperty : reasoner.getSuperDataProperties(property, true).getFlattened()) {
				if (!superProperty.isOWLTopDataProperty() && !superProperty.equals(property)) {
					found.add(df.getOWLSubDataPropertyOfAxiom(property, superProperty));
				}
			}
			for (OWLDataProperty equivalent : reasoner.getEquivalentDataProperties(property).getEntitiesMinus(property)) {
				found.add(df.getOWLEquivalentDataPropertiesAxiom(property, equivalent));
			}
			for (OWLClass domain : reasoner.getDataPropertyDomains(property, true).getFlattened()) {
				if (!domain.isOWLThing()) {
					found.add(df.getOWLDataPropertyDomainAxiom(property, domain));
				}
			}
		}
		found.addAll(new InferredDataPropertyCharacteristicAxiomGenerator().createAxioms(df, reasoner));

		// Individuos.
		for (OWLNamedIndividual individual : ontology.getIndividualsInSignature()) {
			for (OWLClass type : reasoner.getTypes(individual, true).getFlattened()) {
				if (!type.isOWLThing()) {
					found.add(df.getOWLClassAssertionAxiom(type, individual));
				}
			}
			for (OWLNamedIndividual same : reasoner.getSameIndividuals(individual).getEntitiesMinus(individual)) {
				found.add(df.getOWLSameIndividualAxiom(individual, same));
			}
			for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature()) {
				for (OWLNamedIndividual value : reasoner.getObjectPropertyValues(individual, property).getFlattened()) {
					found.add(df.getOWLObjectPropertyAssertionAxiom(property, individual, value));
				}
			}
			for (OWLDataProperty property : ontology.getDataPropertiesInSignature()) {
				for (OWLLiteral value : reasoner.getDataPropertyValues(individual, property)) {
					found.add(df.getOWLDataPropertyAssertionAxiom(property, individual, value));
				}
			}
		}

		Set<OWLClass> deprecatedClasses = getDeprecatedClasses();
		List<OWLAxiom> result = new ArrayList<>();
		for (OWLAxiom axiom : found) {
			// Sin anotaciones: lo que arma el razonador no las trae, y un axioma
			// asertado con alguna no coincidiria con containsAxiom a secas.
			if (ontology.containsAxiom(axiom, Imports.INCLUDED,
					org.semanticweb.owlapi.model.parameters.AxiomAnnotations.IGNORE_AXIOM_ANNOTATIONS)
					|| referencesDeprecatedClass(axiom, deprecatedClasses)
					|| !allEntitiesKnown(axiom)) {
				continue;
			}
			result.add(axiom);
		}
		return result;
	}

	/**
	 * Si todo lo que nombra el axioma sigue en la ontologia. Una corrida vieja
	 * puede nombrar algo que se borro o se renombro despues.
	 */
	private boolean allEntitiesKnown(OWLAxiom axiom) {
		for (OWLEntity entity : axiom.getSignature()) {
			if (!entity.isBuiltIn() && !ontology.containsEntityInSignature(entity, Imports.INCLUDED)) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Los axiomas inferidos como filas de la pestania de axiomas, con el mismo
	 * formateador que la lista asertada, filtrados y ordenados.
	 *
	 * @param category categoria ("class", "objectProperty", ...) o tipo de
	 *                 axioma; vacia o "all" no filtra.
	 */
	synchronized List<Map<String, Object>> getInferredAxiomEntries(
			OWLReasoner reasoner, String query, String category) {
		String normalizedQuery = query == null ? "" : query.trim().toLowerCase();
		String wantedCategory = (category == null || category.isEmpty() || category.equals("all")) ? null : category;

		List<AxiomListEntry> entries = new ArrayList<>();
		Set<String> seenAxioms = new HashSet<>();
		for (OWLAxiom axiom : inferredAxioms(reasoner)) {
			AxiomListEntry entry = buildAxiomListEntry(axiom);
			if (wantedCategory != null && !wantedCategory.equals(entry.category)
					&& !wantedCategory.equals(entry.typeId)) {
				continue;
			}
			if (!normalizedQuery.isEmpty() && !matchesAxiom(normalizedQuery, entry)) {
				continue;
			}
			if (seenAxioms.add(entry.logic)) {
				entries.add(entry);
			}
		}

		entries.sort(Comparator.comparing((AxiomListEntry e) -> e.category)
				.thenComparing(e -> e.typeId)
				.thenComparing(e -> e.logic));
		List<Map<String, Object>> result = new ArrayList<>(entries.size());
		for (AxiomListEntry entry : entries) {
			result.add(axiomEntryToMap(entry));
		}
		return result;
	}

	/**
	 * Pestania de axiomas: los inferidos que todavia no estan asertados, en
	 * JSON. Ver `getInferredAxiomEntries`.
	 */
	public synchronized String getInferredAxiomsJson(String user) {
		return OntologyJson.inferredAxioms(this, user);
	}

	/**
	 * Agrega a la ontologia todos los axiomas inferidos que todavia no estaban
	 * asertados. La revision la sube el decorador de mutaciones de Django
	 * cuando esta operacion responde.
	 *
	 * Exige el razonador del usuario al dia: materializar lo de una foto
	 * vieja asertaria algo que quizas ya no se deduce.
	 */
	public synchronized String materializeInferredAxiomsJson(String user) {
		Map<String, Object> payload = new LinkedHashMap<>();
		OWLReasoner reasoner = isReasonerStale(user) ? null : usableReasoner(user);
		payload.put("reasoner_usable", reasoner != null);
		if (reasoner == null || ontology == null) {
			payload.put("added_count", 0);
			return OntologyJson.write(payload);
		}

		// Los mismos axiomas que lista la pestania, tal cual los armo el
		// razonador: pasarlos a texto y volver a leerlos era fragil (alguno se
		// perdia sin aviso) y lento en una ontologia grande.
		Set<OWLAxiom> additions = new LinkedHashSet<>(inferredAxioms(reasoner));
		manager.addAxioms(ontology, additions);
		payload.put("added_count", additions.size());
		return OntologyJson.write(payload);
	}

	/**
	 * Clases insatisfacibles (equivalentes a owl:Nothing), para resaltarlas
	 * en el arbol donde aparezcan.
	 *
	 * Deliberadamente NO se calcula en `activateReasonerJson`: a diferencia
	 * de `isConsistent()`, esto fuerza la clasificacion completa, que en una
	 * ontologia grande puede ser cara y no hace falta pagar si el usuario
	 * nunca llega a mirar la jerarquia de clases. Se pide aparte, a demanda.
	 */
	public synchronized String getUnsatisfiableClassesJson(String user) {
		return OntologyJson.unsatisfiableClasses(this, user);
	}

	synchronized List<String> getUnsatisfiableClassesList(OWLReasoner reasoner) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		List<String> result = new ArrayList<>();
		for (OWLClass owlClass : reasoner.getUnsatisfiableClasses().getEntitiesMinusBottom()) {
			result.add(owlClass.getIRI().toString());
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Explicacion de la inconsistencia: un subconjunto minimal de axiomas
	 * responsable (una "justificacion", en la terminologia de Protege), en
	 * Sintaxis Manchester. Solo tiene sentido pedirla con el razonador activo
	 * e inconsistente; en cualquier otro caso no hay nada que explicar.
	 *
	 * La busqueda son muchas corridas del razonador, asi que no se hace con el
	 * proyecto tomado: se copian los axiomas, se suelta el candado, se busca, y
	 * recien para nombrar los axiomas se vuelve a tomar. Si mientras tanto la
	 * ontologia cambio, lo encontrado es de otra version y se responde como
	 * desactualizado. Tiene un plazo total (`ReasonerType.explanationMillis`).
	 *
	 * Hay a lo sumo una busqueda por proyecto: sin el candado nada las ponia en
	 * fila, y abrir el dialogo varias veces dejaba corriendo varias a la vez,
	 * cada una con su copia de la ontologia. La segunda responde `busy`, y lo
	 * sabe antes de copiar nada: la copia es casi la ontologia entera.
	 *
	 * @param user quien pide, como lo identifica Django.
	 * @return el JSON de `OntologyJson.explanation`.
	 */
	public String explainInconsistencyJson(String user) {
		if (!explaining.compareAndSet(false, true)) {
			return OntologyJson.explanationBusy();
		}
		OWLOntology searched;
		long searchedRevision;
		Justification found;
		try {
			ReasonerType type;
			List<OWLAxiom> axioms;
			synchronized (this) {
				ReasonerRun run = reasonerRunOf(user);
				boolean stale = run != null && run.stale(revision);
				if (run == null || !run.inconsistent() || stale || ontology == null) {
					return OntologyJson.explanation(false, stale, true, List.of());
				}
				type = run.type();
				searched = ontology;
				searchedRevision = revision;
				axioms = ontology.logicalAxioms(Imports.INCLUDED)
						.collect(java.util.stream.Collectors.toCollection(ArrayList::new));
			}

			long deadline = System.nanoTime() + ReasonerType.explanationMillis() * 1_000_000L;
			found = findJustification(type, axioms, deadline);
		} finally {
			explaining.set(false);
		}

		synchronized (this) {
			if (ontology != searched || revision != searchedRevision) {
				return OntologyJson.explanation(true, true, found.complete(), List.of());
			}
			List<Map<String, Object>> rows = new ArrayList<>();
			for (OWLAxiom axiom : found.axioms()) {
				Map<String, Object> item = new LinkedHashMap<>();
				item.put("axiom", renderManchesterAxiom(axiom));
				item.put("imported", !ontology.containsAxiom(axiom));
				rows.add(item);
			}
			rows.sort(Comparator.comparing(item -> (String) item.get("axiom")));
			return OntologyJson.explanation(true, false, found.complete(), rows);
		}
	}

	/** Si hay una busqueda de explicacion corriendo en este proyecto. */
	private final java.util.concurrent.atomic.AtomicBoolean explaining =
			new java.util.concurrent.atomic.AtomicBoolean();

	/**
	 * Cuantos axiomas se muestran, como mucho, de una busqueda que no termino.
	 *
	 * Lo que queda al vencer el plazo sigue causando la inconsistencia, pero si
	 * es grande no explica nada: al principio de la busqueda es casi la
	 * ontologia entera, y nombrarla toda seria tomar el proyecto para armar una
	 * lista que nadie va a leer.
	 */
	static final int EXPLANATION_MAX_PARTIAL = 100;

	/**
	 * Lo que encontro la busqueda de una justificacion.
	 *
	 * @param axioms los axiomas responsables; vacio si no se pudo armar.
	 * @param complete si la busqueda termino con todas sus pruebas. Si se le
	 *     acabo el plazo, o alguna prueba no llego a decidir, los axiomas siguen
	 *     siendo responsables, pero puede sobrar alguno.
	 */
	record Justification(List<OWLAxiom> axioms, boolean complete) { }

	/** Lo que respondio una prueba sobre un subconjunto de axiomas. */
	private enum Probe {
		/** El subconjunto ya es inconsistente. */
		INCONSISTENT,
		/** No lo es. */
		CONSISTENT,
		/** El razonador no llego a decidirlo a tiempo. */
		TIMED_OUT,
		/** El razonador fallo con ese subconjunto. */
		FAILED
	}

	/**
	 * Encuentra UN subconjunto minimo de axiomas responsable de la
	 * inconsistencia (una "justificacion", como la llama Protege).
	 *
	 * Algoritmo de caja negra, apoyado solo en el razonador: se parte de todos
	 * los axiomas logicos, los de la ontologia y los de sus importadas (la
	 * causa puede estar en una importada, y sin ellas la "explicacion" era la
	 * ontologia propia entera), y se van sacando los que no hacen falta. Un
	 * bloque que se puede sacar sin que la ontologia deje de ser inconsistente
	 * no era responsable y se descarta entero; si no, se sigue con el
	 * siguiente. Los bloques arrancan en la mitad y se van partiendo hasta
	 * llegar a axiomas sueltos.
	 *
	 * Con bloques, lo irrelevante (casi todo, en una ontologia real) cae de a
	 * muchos axiomas por corrida en vez de uno por corrida. La ultima pasada,
	 * de a uno, deja un conjunto minimo: cada axioma que queda hace falta.
	 *
	 * Una prueba que no decide —se corta por tiempo o el razonador falla— deja
	 * el bloque adentro: mejor una justificacion un poco mas grande que perder
	 * un axioma que si era responsable. Pero entonces la busqueda ya no es
	 * completa, y se dice.
	 *
	 * No toca el estado del proyecto: trabaja sobre la copia de los axiomas y
	 * sobre ontologias de descarte, asi que corre sin el candado. Cada prueba
	 * tiene como tope lo que queda del plazo; al vencer, se devuelve lo que se
	 * llego a reducir, si es chico.
	 *
	 * @param type el razonador que la encontro inconsistente.
	 * @param axioms los axiomas logicos, propios e importados.
	 * @param deadline cuando vence el plazo, en `System.nanoTime`.
	 * @return los axiomas responsables, y si la busqueda termino.
	 */
	static Justification findJustification(ReasonerType type, List<OWLAxiom> axioms, long deadline) {
		List<OWLAxiom> working = new ArrayList<>(axioms);
		OWLOntologyManager scratchManager = OWLManager.createOWLOntologyManager();
		Probe first = probe(type, scratchManager, working, deadline);
		if (first != Probe.INCONSISTENT) {
			// Sin conjunto que mostrar. Si el razonador no llego a decidirlo a
			// tiempo, se dice eso; si fallo, o es inconsistente solo por algo
			// que no es un axioma logico, la busqueda termino sin resultado.
			return new Justification(List.of(), first != Probe.TIMED_OUT);
		}

		boolean exact = true;
		int block = Math.max(1, working.size() / 2);
		while (true) {
			int start = 0;
			while (start < working.size()) {
				if (System.nanoTime() >= deadline) {
					return partial(working);
				}
				int end = Math.min(start + block, working.size());
				List<OWLAxiom> without = new ArrayList<>(working.subList(0, start));
				without.addAll(working.subList(end, working.size()));
				Probe result = probe(type, scratchManager, without, deadline);
				if (result == Probe.INCONSISTENT) {
					// No hacia falta: afuera, y el siguiente bloque ocupa su lugar.
					working = without;
				} else {
					exact &= result == Probe.CONSISTENT;
					start = end;
				}
			}
			if (block == 1) {
				break;
			}
			block = Math.max(1, block / 2);
		}
		return exact ? new Justification(working, true) : partial(working);
	}

	/** Lo que se llego a reducir, si es chico para mostrarlo; si no, nada. */
	private static Justification partial(List<OWLAxiom> working) {
		return new Justification(
				working.size() <= EXPLANATION_MAX_PARTIAL ? working : List.of(), false);
	}

	/**
	 * Si el subconjunto de axiomas dado, solo y aislado, ya es inconsistente.
	 *
	 * Arma una ontologia de descarte con exactamente esos axiomas y corre un
	 * reasoner nuevo (del mismo tipo que el activo) sobre ella. Es el paso caro de
	 * `findJustification`. El razonador tiene como tope lo que le queda al
	 * plazo, o el de siempre si es menor.
	 */
	private static Probe probe(ReasonerType type, OWLOntologyManager scratchManager,
			java.util.Collection<OWLAxiom> axioms, long deadline) {
		long left = (deadline - System.nanoTime()) / 1_000_000L;
		if (left <= 0) {
			return Probe.TIMED_OUT;
		}
		OWLReasoner probe = null;
		OWLOntology scratch = null;
		try {
			scratch = scratchManager.createOntology();
			scratchManager.addAxioms(scratch, axioms);
			probe = type.createRaw(scratch, Math.min(left, ReasonerType.timeoutMillis()));
			return probe.isConsistent() ? Probe.CONSISTENT : Probe.INCONSISTENT;
		} catch (org.semanticweb.owlapi.reasoner.TimeOutException timeout) {
			return Probe.TIMED_OUT;
		} catch (Exception exception) {
			return Probe.FAILED;
		} finally {
			if (probe != null) {
				probe.dispose();
			}
			if (scratch != null) {
				scratchManager.removeOntology(scratch);
			}
		}
	}

	// ------------------------------------------------------------------
	// Helpers de "que ya estaba asertado", usados por los getInferred*
	// de mas abajo para restar lo asertado del resultado del reasoner.
	// Cada uno junta SOLO entidades con nombre (ignora expresiones anonimas,
	// que no tienen un IRI que comparar contra lo que devuelve el reasoner).
	// ------------------------------------------------------------------

	private Set<String> getAssertedEquivalentClasses(OWLClass owlClass) {
		Set<String> result = new HashSet<>();
		for (OWLEquivalentClassesAxiom axiom : ontology.getEquivalentClassesAxioms(owlClass)) {
			for (OWLClassExpression expr : axiom.getClassExpressionsMinus(owlClass)) {
				if (expr.isOWLClass()) {
					result.add(expr.asOWLClass().getIRI().toString());
				}
			}
		}
		return result;
	}

	private Set<String> getAssertedEquivalentObjectProperties(OWLObjectProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLEquivalentObjectPropertiesAxiom axiom : ontology.getEquivalentObjectPropertiesAxioms(property)) {
			for (OWLObjectPropertyExpression expr : axiom.getPropertiesMinus(property)) {
				if (!expr.isAnonymous()) {
					result.add(expr.asOWLObjectProperty().getIRI().toString());
				}
			}
		}
		return result;
	}

	private Set<String> getAssertedObjectPropertyDomains(OWLObjectProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLObjectPropertyDomainAxiom axiom : ontology.getObjectPropertyDomainAxioms(property)) {
			if (axiom.getDomain().isOWLClass()) {
				result.add(axiom.getDomain().asOWLClass().getIRI().toString());
			}
		}
		return result;
	}

	private Set<String> getAssertedObjectPropertyRanges(OWLObjectProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLObjectPropertyRangeAxiom axiom : ontology.getObjectPropertyRangeAxioms(property)) {
			if (axiom.getRange().isOWLClass()) {
				result.add(axiom.getRange().asOWLClass().getIRI().toString());
			}
		}
		return result;
	}

	private Set<String> getAssertedInverseObjectProperties(OWLObjectProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLInverseObjectPropertiesAxiom axiom : ontology.getInverseObjectPropertyAxioms(property)) {
			OWLObjectPropertyExpression other = axiom.getFirstProperty().equals(property)
					? axiom.getSecondProperty()
					: axiom.getFirstProperty();
			if (!other.isAnonymous()) {
				result.add(other.asOWLObjectProperty().getIRI().toString());
			}
		}
		return result;
	}

	private Set<String> getAssertedEquivalentDataProperties(org.semanticweb.owlapi.model.OWLDataProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLEquivalentDataPropertiesAxiom axiom : ontology.getEquivalentDataPropertiesAxioms(property)) {
			for (OWLDataPropertyExpression expr : axiom.getPropertiesMinus(property)) {
				if (!expr.isAnonymous()) {
					result.add(expr.asOWLDataProperty().getIRI().toString());
				}
			}
		}
		return result;
	}

	private Set<String> getAssertedDataPropertyDomains(org.semanticweb.owlapi.model.OWLDataProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLDataPropertyDomainAxiom axiom : ontology.getDataPropertyDomainAxioms(property)) {
			if (axiom.getDomain().isOWLClass()) {
				result.add(axiom.getDomain().asOWLClass().getIRI().toString());
			}
		}
		return result;
	}

	/**
	 * Superpropiedades de objeto directas ya asertadas (`getSuperObjectProperties`
	 * ya existe para clases via `getSuperclassesOf`, pero no hay equivalente
	 * para propiedades porque hasta ahora nada lo necesitaba).
	 */
	private Set<String> getAssertedSuperObjectProperties(OWLObjectProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLSubObjectPropertyOfAxiom axiom : ontology.getObjectSubPropertyAxiomsForSubProperty(property)) {
			if (!axiom.getSuperProperty().isAnonymous()) {
				result.add(axiom.getSuperProperty().asOWLObjectProperty().getIRI().toString());
			}
		}
		return result;
	}

	private Set<String> getAssertedSuperDataProperties(org.semanticweb.owlapi.model.OWLDataProperty property) {
		Set<String> result = new HashSet<>();
		for (OWLSubDataPropertyOfAxiom axiom : ontology.getDataSubPropertyAxiomsForSubProperty(property)) {
			if (!axiom.getSuperProperty().isAnonymous()) {
				result.add(axiom.getSuperProperty().asOWLDataProperty().getIRI().toString());
			}
		}
		return result;
	}

	private Set<String> getAssertedSameIndividuals(OWLNamedIndividual individual) {
		Set<String> result = new HashSet<>();
		for (OWLSameIndividualAxiom axiom : ontology.getSameIndividualAxioms(individual)) {
			for (org.semanticweb.owlapi.model.OWLIndividual other : axiom.getIndividuals()) {
				if (!other.equals(individual) && !other.isAnonymous()) {
					result.add(other.asOWLNamedIndividual().getIRI().toString());
				}
			}
		}
		return result;
	}

	// ------------------------------------------------------------------
	// Enriquecimiento de detalle de entidad con inferencias puntuales
	// (Seccion 2.4 de la propuesta). Cada metodo consulta el reasoner SOLO
	// para la entidad pedida, nunca para el resto de la ontologia, y todos
	// devuelven vacio si el razonador no esta activo y consistente.
	// ------------------------------------------------------------------

	/**
	 * Clases equivalentes inferidas a la dada (sin ella misma, sin Thing/Nothing).
	 *
	 * Una insatisfacible es equivalente a todas las demas insatisfacibles: no
	 * dice nada, y el panel ya la marca como insatisfacible.
	 */
	synchronized List<String> getInferredEquivalentClasses(OWLReasoner reasoner, String classIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		if (reasoner.getBottomClassNode().contains(owlClass)) {
			return new ArrayList<>();
		}
		Set<String> asserted = getAssertedEquivalentClasses(owlClass);
		List<String> result = new ArrayList<>();
		for (OWLClass equivalent : reasoner.getEquivalentClasses(owlClass).getEntities()) {
			if (!equivalent.equals(owlClass) && !equivalent.isOWLThing() && !equivalent.isOWLNothing()
					&& !asserted.contains(equivalent.getIRI().toString())) {
				result.add(equivalent.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Superclases directas inferidas que no estaban ya asertadas.
	 *
	 * Ninguna para una insatisfacible: el razonador devuelve todas las hojas
	 * del arbol, porque owl:Nothing esta debajo de todo.
	 */
	synchronized List<String> getInferredSuperclasses(OWLReasoner reasoner, String classIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		if (reasoner.getBottomClassNode().contains(owlClass)) {
			return new ArrayList<>();
		}
		Set<String> asserted = new HashSet<>(getSuperclassesOf(classIRI));
		List<String> result = new ArrayList<>();
		for (OWLClass superClass : reasoner.getSuperClasses(owlClass, true).getFlattened()) {
			if (!superClass.isOWLThing() && !superClass.equals(owlClass)
					&& !asserted.contains(superClass.getIRI().toString())) {
				result.add(superClass.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Subclases directas inferidas que no estaban ya asertadas.
	 *
	 * Sin las insatisfacibles: para una hoja, sus subclases directas son las
	 * de owl:Nothing, y aparecian como hijas de cada hoja.
	 */
	synchronized List<String> getInferredSubclasses(OWLReasoner reasoner, String classIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		org.semanticweb.owlapi.reasoner.Node<OWLClass> bottom = reasoner.getBottomClassNode();
		Set<String> asserted = new HashSet<>(getSubclassesOf(classIRI));
		List<String> result = new ArrayList<>();
		for (OWLClass subClass : reasoner.getSubClasses(owlClass, true).getFlattened()) {
			if (!bottom.contains(subClass) && !subClass.equals(owlClass)
					&& !asserted.contains(subClass.getIRI().toString())) {
				result.add(subClass.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Propiedades de objeto equivalentes inferidas a la dada. */
	synchronized List<String> getInferredEquivalentObjectProperties(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLObjectProperty property = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedEquivalentObjectProperties(property);
		List<String> result = new ArrayList<>();
		for (OWLObjectPropertyExpression equivalent : reasoner.getEquivalentObjectProperties(property).getEntities()) {
			if (!equivalent.equals(property) && !equivalent.isAnonymous()
					&& !asserted.contains(equivalent.asOWLObjectProperty().getIRI().toString())) {
				result.add(equivalent.asOWLObjectProperty().getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Superpropiedades de objeto directas inferidas que no estaban ya asertadas. */
	synchronized List<String> getInferredSuperObjectProperties(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLObjectProperty property = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedSuperObjectProperties(property);
		List<String> result = new ArrayList<>();
		for (OWLObjectPropertyExpression superProperty
				: reasoner.getSuperObjectProperties(property, true).getFlattened()) {
			if (superProperty.isAnonymous() || superProperty.equals(property)) {
				continue;
			}
			OWLObjectProperty superAsNamed = superProperty.asOWLObjectProperty();
			if (!superAsNamed.isOWLTopObjectProperty() && !asserted.contains(superAsNamed.getIRI().toString())) {
				result.add(superAsNamed.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Dominios inferidos de una propiedad de objeto. */
	synchronized List<String> getInferredObjectPropertyDomains(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLObjectProperty property = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedObjectPropertyDomains(property);
		List<String> result = new ArrayList<>();
		for (OWLClass domain : reasoner.getObjectPropertyDomains(property, true).getFlattened()) {
			if (!domain.isOWLThing() && !asserted.contains(domain.getIRI().toString())) {
				result.add(domain.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Rangos inferidos de una propiedad de objeto. */
	synchronized List<String> getInferredObjectPropertyRanges(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLObjectProperty property = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedObjectPropertyRanges(property);
		List<String> result = new ArrayList<>();
		for (OWLClass range : reasoner.getObjectPropertyRanges(property, true).getFlattened()) {
			if (!range.isOWLThing() && !asserted.contains(range.getIRI().toString())) {
				result.add(range.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Propiedades de objeto inversas inferidas.
	 *
	 * No alcanza con `reasoner.getInverseObjectProperties`: cuando lo unico
	 * que hay es una equivalencia con inversa (`P equivalentTo Q^-1`, que es
	 * logicamente lo mismo que "P e Q son inversas"), HermiT deja a
	 * `ObjectInverseOf(Q)` como miembro anonimo de la clase de equivalencia
	 * de P en vez de exponerlo tambien por este camino. Sin este segundo
	 * bucle esa inversa se veia en la pestania de Axiomas (que arma el
	 * axioma de equivalencia sin filtrar expresiones anonimas) pero
	 * desaparecia del detalle de la propiedad.
	 */
	synchronized List<String> getInferredInverseObjectProperties(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLObjectProperty property = manager.getOWLDataFactory().getOWLObjectProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedInverseObjectProperties(property);
		Set<String> result = new HashSet<>();
		for (OWLObjectPropertyExpression inverse : reasoner.getInverseObjectProperties(property).getEntities()) {
			if (!inverse.isAnonymous() && !asserted.contains(inverse.asOWLObjectProperty().getIRI().toString())) {
				result.add(inverse.asOWLObjectProperty().getIRI().toString());
			}
		}
		for (OWLObjectPropertyExpression equivalent : reasoner.getEquivalentObjectProperties(property).getEntities()) {
			// Una expresion anonima en una clase de equivalencia de objeto SIEMPRE
			// es ObjectInverseOf(Q) (es la unica forma anonima que existe para
			// propiedades de objeto), asi que el cast es seguro.
			if (equivalent instanceof OWLObjectInverseOf) {
				OWLObjectProperty inverseNamed = ((OWLObjectInverseOf) equivalent).getInverse().asOWLObjectProperty();
				String inverseIri = inverseNamed.getIRI().toString();
				if (!asserted.contains(inverseIri)) {
					result.add(inverseIri);
				}
			}
		}
		List<String> sorted = new ArrayList<>(result);
		Collections.sort(sorted);
		return sorted;
	}

	/** Propiedades de datos equivalentes inferidas a la dada. */
	synchronized List<String> getInferredEquivalentDataProperties(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLDataProperty property = manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedEquivalentDataProperties(property);
		List<String> result = new ArrayList<>();
		for (OWLDataProperty equivalent : reasoner.getEquivalentDataProperties(property).getEntities()) {
			if (!equivalent.equals(property) && !asserted.contains(equivalent.getIRI().toString())) {
				result.add(equivalent.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Superpropiedades de datos directas inferidas que no estaban ya asertadas. */
	synchronized List<String> getInferredSuperDataProperties(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLDataProperty property = manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedSuperDataProperties(property);
		List<String> result = new ArrayList<>();
		for (OWLDataProperty superProperty : reasoner.getSuperDataProperties(property, true).getFlattened()) {
			if (!superProperty.equals(property) && !superProperty.isOWLTopDataProperty()
					&& !asserted.contains(superProperty.getIRI().toString())) {
				result.add(superProperty.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Dominios inferidos de una propiedad de datos.
	 *
	 * No hay equivalente de "rangos inferidos": el rango de una propiedad de
	 * datos es un datatype, no una clase, y no tiene sentido de inferencia
	 * mas alla de lo ya asertado (ver la tabla de la propuesta, seccion 2.4).
	 */
	synchronized List<String> getInferredDataPropertyDomains(OWLReasoner reasoner, String propertyIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLDataProperty property = manager.getOWLDataFactory().getOWLDataProperty(IRI.create(propertyIRI));
		Set<String> asserted = getAssertedDataPropertyDomains(property);
		List<String> result = new ArrayList<>();
		for (OWLClass domain : reasoner.getDataPropertyDomains(property, true).getFlattened()) {
			if (!domain.isOWLThing() && !asserted.contains(domain.getIRI().toString())) {
				result.add(domain.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Individuos inferidos de una clase que no estaban ya asertados: la
	 * relacion espejo de `getInferredTypes` (que va de individuo a clase).
	 * Faltaba por completo: `classDetails` nunca pedia esto, asi que la
	 * seccion "Individuos de esta clase" del editor jamas iba a mostrar uno
	 * inferido, sin importar la ontologia.
	 */
	synchronized List<String> getInferredIndividualsOfClass(OWLReasoner reasoner, String classIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLClass owlClass = manager.getOWLDataFactory().getOWLClass(IRI.create(classIRI));
		Set<String> asserted = new HashSet<>(getIndividualsOfClass(classIRI));
		List<String> result = new ArrayList<>();
		for (OWLNamedIndividual individual : reasoner.getInstances(owlClass, true).getFlattened()) {
			if (!asserted.contains(individual.getIRI().toString())) {
				result.add(individual.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Tipos inferidos de un individuo que no estaban ya asertados. */
	synchronized List<String> getInferredTypes(OWLReasoner reasoner, String individualIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLNamedIndividual individual = manager.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));

		Set<String> asserted = new HashSet<>();
		for (OWLClassAssertionAxiom axiom : ontology.getClassAssertionAxioms(individual)) {
			if (!axiom.getClassExpression().isAnonymous()) {
				asserted.add(axiom.getClassExpression().asOWLClass().getIRI().toString());
			}
		}

		List<String> result = new ArrayList<>();
		for (OWLClass type : reasoner.getTypes(individual, true).getFlattened()) {
			if (!type.isOWLThing() && !asserted.contains(type.getIRI().toString())) {
				result.add(type.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/** Otros individuos inferidos como el mismo (sameAs) que la dada. */
	synchronized List<String> getInferredSameIndividuals(OWLReasoner reasoner, String individualIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLNamedIndividual individual = manager.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));
		Set<String> asserted = getAssertedSameIndividuals(individual);
		List<String> result = new ArrayList<>();
		for (OWLNamedIndividual same : reasoner.getSameIndividuals(individual).getEntities()) {
			if (!same.equals(individual) && !asserted.contains(same.getIRI().toString())) {
				result.add(same.getIRI().toString());
			}
		}
		Collections.sort(result);
		return result;
	}

	/**
	 * Aserciones de propiedades de objeto inferidas sobre un individuo que no
	 * estaban ya asertadas.
	 *
	 * Se recorren las propiedades de objeto DECLARADAS EN LA ONTOLOGIA (no las
	 * clases ni los individuos) y se le pregunta al reasoner por cada una para
	 * este unico individuo. Es aceptable porque el numero de propiedades de
	 * una ontologia tipica es chico comparado con el de clases o individuos,
	 * a diferencia de lo que hacia el codigo anterior recorriendo la
	 * jerarquia completa.
	 */
	synchronized List<Map<String, String>> getInferredObjectPropertyAssertions(OWLReasoner reasoner, String individualIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLNamedIndividual individual = manager.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));

		Set<String> asserted = new HashSet<>();
		for (OWLObjectPropertyAssertionAxiom axiom : ontology.getObjectPropertyAssertionAxioms(individual)) {
			if (axiom.getObject().isNamed() && !axiom.getProperty().isAnonymous()) {
				asserted.add(axiom.getProperty().asOWLObjectProperty().getIRI().toString()
						+ "|" + axiom.getObject().asOWLNamedIndividual().getIRI().toString());
			}
		}

		List<Map<String, String>> result = new ArrayList<>();
		for (OWLObjectProperty property : ontology.getObjectPropertiesInSignature()) {
			for (OWLNamedIndividual value : reasoner.getObjectPropertyValues(individual, property).getFlattened()) {
				String key = property.getIRI().toString() + "|" + value.getIRI().toString();
				if (!asserted.contains(key)) {
					result.add(row(
							"subject", individualIRI,
							"property", property.getIRI().toString(),
							"object", value.getIRI().toString()));
				}
			}
		}
		sortRows(result, "subject", "property", "object");
		return result;
	}

	/** Igual que getInferredObjectPropertyAssertions, para propiedades de datos. */
	synchronized List<Map<String, String>> getInferredDataPropertyAssertions(OWLReasoner reasoner, String individualIRI) {
		if (reasoner == null || ontology == null) {
			return new ArrayList<>();
		}
		OWLNamedIndividual individual = manager.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));

		Set<String> asserted = new HashSet<>();
		for (OWLDataPropertyAssertionAxiom axiom : ontology.getDataPropertyAssertionAxioms(individual)) {
			if (!axiom.getProperty().isAnonymous()) {
				asserted.add(axiom.getProperty().asOWLDataProperty().getIRI().toString()
						+ "|" + axiom.getObject().getLiteral());
			}
		}

		List<Map<String, String>> result = new ArrayList<>();
		for (OWLDataProperty property : ontology.getDataPropertiesInSignature()) {
			for (OWLLiteral value : reasoner.getDataPropertyValues(individual, property)) {
				String key = property.getIRI().toString() + "|" + value.getLiteral();
				if (!asserted.contains(key)) {
					result.add(row(
							"individual", individualIRI,
							"property", property.getIRI().toString(),
							"value", value.getLiteral()));
				}
			}
		}
		sortRows(result, "individual", "property", "value");
		return result;
	}

	// ------------------------------------------------------------------
	// Lecturas serializadas en JSON
	//
	// py4j devuelve las colecciones como un puntero y las resuelve un elemento
	// por llamada de red, asi que armar la estructura del lado de Python costaba
	// una llamada por fila. Estos metodos devuelven la respuesta ya serializada:
	// un solo viaje, sin importar el tamanio de la ontologia.
	//
	// Las filas conservan el formato "a||b||c" de los metodos que ya existian,
	// porque es el que parsea el frontend. Lo unico que cambia es el transporte.
	// ------------------------------------------------------------------

	/**
	 * La ontologia cargada, para que OntologyJson consulte los indices de la
	 * OWL API directamente (anotaciones y aserciones de UNA entidad).
	 *
	 * Sin visibilidad publica: es estado interno, y solo lo usa el serializador
	 * del mismo paquete. Devuelve null si no hay nada cargado.
	 */
	OWLOntology ontology() {
		return ontology;
	}

	/** Cabecera del editor (IRI y catalogos), en JSON. */
	public synchronized String getSummaryJson() {
		return OntologyJson.summary(this);
	}

	// Las cuatro secciones de la estructura. Estan separadas porque el editor
	// muestra una pestania por vez: pedir la ontologia entera para dibujar el
	// arbol de clases era traer las anotaciones de todo el archivo sin usarlas.
	//
	// Cada una lleva su numero de revision, leido bajo el mismo candado que arma
	// los datos, asi que el cliente sabe a que foto corresponde lo que tiene.

	/**
	 * La seccion nucleo, con los nombres en el modo de quien mira.
	 *
	 * @param rendering como nombra quien mira, en JSON; ver `EntityRendering`.
	 * @return la seccion en JSON.
	 */
	public synchronized String getCoreJson(String rendering) {
		return OntologyJson.core(this, rendering(rendering));
	}

	/** El arbol de clases con la forma de nombrar de fabrica.
	 *
	 * @return la seccion en JSON.
	 */
	public synchronized String getCoreJson() {
		return getCoreJson(null);
	}

	/** Listado de individuos, con los nombres en el modo de quien mira. */
	public synchronized String getIndividualsJson(String rendering) {
		return OntologyJson.individuals(this, rendering(rendering));
	}

	/** Listados de propiedades, con los rangos de las de datos. */
	public synchronized String getPropertiesJson(String rendering) {
		return OntologyJson.properties(this, rendering(rendering));
	}

	/** Una pagina de las anotaciones que coinciden con la busqueda. */
	public synchronized String getAnnotationsJson(String query, int limit, int offset) {
		return OntologyJson.annotations(this, query, limit, offset);
	}

	/**
	 * Vecindario del grafo, en JSON.
	 *
	 * @param rootIri desde donde arrancar; vacio arranca por las clases raiz.
	 * @param limit   tope de nodos.
	 * @param rendering como nombra quien mira, en JSON.
	 */
	public synchronized String getGraphJson(String rootIri, int limit, String rendering) {
		return GraphJson.graph(this, rootIri, limit, rendering(rendering));
	}

	/**
	 * Un salto alrededor de un nodo del grafo, en JSON.
	 *
	 * `offset` saltea los primeros vecinos: es lo que permite recorrer entero un
	 * nodo con cientos, trayendo un tramo por pedido.
	 */
	public synchronized String getGraphNeighborsJson(String nodeIri, int limit, int offset,
			String rendering) {
		return GraphJson.neighbors(this, nodeIri, limit, offset, rendering(rendering));
	}

	/**
	 * Los vecinos de un nodo listados uno por uno, en JSON.
	 *
	 * Es el menu para elegir cual traer, en vez de expandir el vecindario
	 * entero. `offset` cuenta vecinos, no aristas.
	 */
	public synchronized String getGraphNeighborListJson(String nodeIri, int limit, int offset,
			String rendering) {
		return GraphJson.neighborList(this, nodeIri, limit, offset, rendering(rendering));
	}

	/**
	 * Las aristas que unen entre si a los nodos dados, en JSON.
	 *
	 * El lienzo se arma pidiendo un vecindario por vez, y las relaciones entre
	 * esos vecindarios no vienen en ninguna respuesta. Esto las completa.
	 */
	public synchronized String getGraphClosureJson(List<String> nodeIris, String rendering) {
		return GraphJson.closure(this, nodeIris, rendering(rendering));
	}

	/**
	 * El grafo formado por esos nodos y las relaciones entre ellos.
	 *
	 * Es con lo que se abre una vista guardada: se guardaron las IRIs del
	 * lienzo y las aristas se reconstruyen ahora.
	 *
	 * Sirve tambien para renombrar el lienzo cuando quien mira cambia
	 * "Mostrar como": los mismos nodos, con los nombres nuevos.
	 *
	 * @param nodeIris los nodos de la vista.
	 * @param rendering como nombra quien mira, en JSON.
	 * @return el grafo en JSON. Las IRIs que la ontologia ya no conoce se
	 *         ignoran, asi que una vista guardada sobrevive a que se borre una
	 *         clase.
	 */
	public synchronized String getGraphForNodesJson(List<String> nodeIris, String rendering) {
		return GraphJson.forNodes(this, nodeIris, rendering(rendering));
	}

	/**
	 * Los axiomas en los que participa una entidad, en JSON.
	 *
	 * Es lo que el panel del grafo muestra al lado de las relaciones: el dibujo
	 * es una proyeccion y sin el axioma no hay forma de saber de donde sale cada
	 * arista.
	 */
	public synchronized String getEntityAxiomsJson(String entityIri, int limit, String rendering) {
		return GraphJson.entityAxioms(this, entityIri, limit, rendering(rendering));
	}

	// Los detalles van con o sin usuario: con usuario, y su razonador prendido,
	// traen tambien lo que el razonador deduce de la entidad.

	/** Detalle de una clase, en JSON. */
	public synchronized String getClassDetailsJson(String classIRI) {
		return OntologyJson.classDetails(this, classIRI, null);
	}

	public synchronized String getClassDetailsJson(String classIRI, String user) {
		return OntologyJson.classDetails(this, classIRI, user);
	}

	/** Detalle de una propiedad, en JSON; `kind` es "data" u "object". */
	public synchronized String getPropertyDetailsJson(String propertyIRI, String kind) {
		return OntologyJson.propertyDetails(this, propertyIRI, kind, null);
	}

	public synchronized String getPropertyDetailsJson(String propertyIRI, String kind, String user) {
		return OntologyJson.propertyDetails(this, propertyIRI, kind, user);
	}

	/** Detalle de un individuo, en JSON. */
	public synchronized String getIndividualDetailsJson(String individualIRI) {
		return OntologyJson.individualDetails(this, individualIRI, null);
	}

	public synchronized String getIndividualDetailsJson(String individualIRI, String user) {
		return OntologyJson.individualDetails(this, individualIRI, user);
	}

}
