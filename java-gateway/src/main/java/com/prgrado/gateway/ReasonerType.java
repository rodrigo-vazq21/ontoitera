package com.prgrado.gateway;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;

import org.semanticweb.owlapi.model.OWLClass;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.reasoner.Node;
import org.semanticweb.owlapi.reasoner.NodeSet;
import org.semanticweb.owlapi.reasoner.OWLReasoner;
import org.semanticweb.owlapi.reasoner.OWLReasonerFactory;
import org.semanticweb.owlapi.reasoner.SimpleConfiguration;
import org.semanticweb.owlapi.reasoner.UnsupportedEntailmentTypeException;
import org.semanticweb.owlapi.reasoner.impl.OWLClassNode;
import org.semanticweb.owlapi.reasoner.impl.OWLClassNodeSet;

/**
 * Razonadores que el editor sabe instanciar.
 *
 * Es el unico lugar que conoce las clases concretas de cada razonador: el resto
 * de ProjectOntology trabaja contra la interfaz OWLReasoner de OWL API y no se
 * entera de cual hay detras. Sumar uno nuevo es agregar una constante aca (y su
 * dependencia en el pom).
 *
 * Solo estan HermiT y ELK: los dos que trae la distribucion oficial de
 * Protege.
 *
 * La fabrica se pide con un Supplier, y no con `new` en el constructor, para que
 * la clase del razonador solo se cargue cuando alguien lo pide: la lista del
 * selector carga la de la fabrica para leer la version, pero un razonador que
 * nadie prende no llega a crearse.
 */
enum ReasonerType {

	HERMIT(
			"hermit",
			"HermiT",
			"Razonador completo para OWL 2 DL. Es el predeterminado y cubre todo lo que muestra el editor.",
			true,
			() -> new org.semanticweb.HermiT.ReasonerFactory()),

	/**
	 * ELK implementa solo una parte de la interfaz OWLReasoner (clasificacion,
	 * satisfacibilidad, instancias y tipos) y solo entiende el perfil OWL 2 EL:
	 * los axiomas fuera del perfil los ignora. Por eso `complete` es false y sus
	 * consultas se envuelven en TolerantReasoner.
	 */
	ELK(
			"elk",
			"ELK",
			"Muy rápido, pero solo cubre el perfil OWL 2 EL: ignora los axiomas que quedan fuera de él y no calcula "
					+ "disyunciones, dominios y rangos, inversas ni propiedades de datos. Un resultado «consistente» "
					+ "puede no serlo bajo OWL 2 DL.",
			false,
			() -> new org.semanticweb.elk.owlapi.ElkReasonerFactory());

	/** El que se usa cuando el cliente no elige ninguno. */
	static final ReasonerType DEFAULT = HERMIT;

	private final String id;
	private final String displayName;
	private final String description;
	private final boolean complete;
	private final Supplier<OWLReasonerFactory> factory;
	/** La version, leida la primera vez que se pide; "" si el jar no la dice. */
	private volatile String version;

	ReasonerType(String id, String displayName, String description, boolean complete,
			Supplier<OWLReasonerFactory> factory) {
		this.id = id;
		this.displayName = displayName;
		this.description = description;
		this.complete = complete;
		this.factory = factory;
	}

	/** Identificador estable que viaja entre el navegador, Django y el gateway. */
	String id() {
		return id;
	}

	/** Nombre para mostrar en el selector. */
	String displayName() {
		return displayName;
	}

	/** Alcance y limitaciones, en una frase que se muestra al elegirlo. */
	String description() {
		return description;
	}

	/**
	 * La version de la libreria, como "1.4.5.519", o null si no se sabe.
	 *
	 * Sale del manifiesto del jar y no de `OWLReasoner.getReasonerVersion()`:
	 * HermiT 1.4.5.519 contesta ahi 1.4.1.513, y para preguntar habria que
	 * crear un razonador. El manifiesto trae ademas la fecha de compilacion
	 * ("1.4.5.519.2020-02-18T20:48:14Z"), que se saca.
	 *
	 * Pedirla carga la clase de la fabrica, pero no crea ningun razonador.
	 */
	String version() {
		String known = version;
		if (known == null) {
			String raw = factory.get().getClass().getPackage().getImplementationVersion();
			known = raw == null ? "" : raw.replaceFirst("\\.\\d{4}-\\d{2}-\\d{2}T.*$", "");
			version = known;
		}
		return known.isEmpty() ? null : known;
	}

	/**
	 * Si implementa toda la interfaz OWLReasoner. Cuando es false, las consultas
	 * que el razonador no soporta devuelven vacio en vez de abortar la respuesta
	 * entera (ver TolerantReasoner).
	 */
	boolean isComplete() {
		return complete;
	}

	/**
	 * El razonador pedido. Sin id (null o vacio) es el predeterminado; un id que
	 * no existe es un error del cliente y se informa con su nombre.
	 */
	static ReasonerType fromId(String id) {
		if (id == null || id.isBlank()) {
			return DEFAULT;
		}
		String wanted = id.trim();
		for (ReasonerType type : values()) {
			if (type.id.equalsIgnoreCase(wanted)) {
				return type;
			}
		}
		throw new IllegalArgumentException("Razonador desconocido: " + id);
	}

	/**
	 * Crea el razonador sobre la ontologia, listo para las consultas del editor.
	 *
	 * Los que no implementan toda la interfaz salen envueltos para que una
	 * consulta no soportada no tire abajo una respuesta que mezcla muchas.
	 */
	OWLReasoner create(OWLOntology ontology) {
		OWLReasoner reasoner = createRaw(ontology);
		return complete ? reasoner : TolerantReasoner.wrap(reasoner);
	}

	/**
	 * Crea el razonador sin envolver. Es para quien solo pregunta por
	 * consistencia (la busqueda de la justificacion de una inconsistencia), que
	 * todos soportan.
	 *
	 * Con tope de tiempo por tarea (`timeoutMillis`): una ontologia armada para
	 * eso puede dejar a HermiT razonando indefinidamente, y el razonador corre
	 * con el proyecto tomado. Pasado el tope tira `TimeOutException`.
	 */
	OWLReasoner createRaw(OWLOntology ontology) {
		return createRaw(ontology, timeoutMillis());
	}

	/**
	 * Lo mismo, con otro tope: la busqueda de una justificacion le da a cada
	 * prueba lo que le queda de su propio plazo.
	 *
	 * @param ontology la ontologia.
	 * @param timeoutMillis el tope de cada tarea, en milisegundos.
	 * @return el razonador.
	 */
	OWLReasoner createRaw(OWLOntology ontology, long timeoutMillis) {
		return factory.get().createReasoner(ontology, new SimpleConfiguration(timeoutMillis));
	}

	/**
	 * Cuanto puede tardar en total la busqueda de una justificacion.
	 *
	 * Son muchas corridas del razonador, y el tope de cada una no acota la
	 * suma. Cinco minutos quedan por debajo del tope de gunicorn para un pedido.
	 *
	 * @return el tope, en milisegundos.
	 */
	static long explanationMillis() {
		return Long.getLong("ontoitera.reasoner.explanationMillis", 300_000L);
	}

	/**
	 * Cuanto puede tardar cada tarea del razonador, en milisegundos.
	 *
	 * Se lee cada vez, y no al cargar la clase, para que se pueda ajustar al
	 * arrancar el gateway y en los tests. Dos minutos alcanzan para clasificar
	 * go-basic con ELK y una ontologia de dominio grande con HermiT.
	 *
	 * @return el tope.
	 */
	static long timeoutMillis() {
		return Long.getLong("ontoitera.reasoner.timeoutMillis", 120_000L);
	}

	/**
	 * Envuelve un razonador parcial (ELK) para que una consulta no soportada
	 * devuelva "nada inferido" en vez de una excepcion.
	 *
	 * Hace falta porque `ProjectOntology` (`getInferredAxiomEntries`, el
	 * detalle de una entidad) recorre muchos tipos de inferencia en un mismo
	 * metodo: ELK lanza `UnsupportedOperationException` en dominios, rangos,
	 * inversas, disyunciones y propiedades de datos, y sin este proxy esa
	 * excepcion tiraria abajo tambien lo que si sabe calcular.
	 *
	 * Es un proxy dinamico sobre la interfaz, asi ninguna llamada
	 * `reasoner.getXxx(...)` tiene que saber que el razonador es parcial. Solo
	 * se usa con razonadores marcados `complete = false`; con HermiT no hay
	 * proxy, asi que un error real suyo no queda tapado.
	 *
	 * Solo se traga excepciones de "no soportado". Cualquier otra se propaga.
	 */
	private static final class TolerantReasoner implements InvocationHandler {

		private final OWLReasoner delegate;

		private TolerantReasoner(OWLReasoner delegate) {
			this.delegate = delegate;
		}

		static OWLReasoner wrap(OWLReasoner delegate) {
			return (OWLReasoner) Proxy.newProxyInstance(
					OWLReasoner.class.getClassLoader(),
					new Class<?>[] { OWLReasoner.class },
					new TolerantReasoner(delegate));
		}

		@Override
		public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
			try {
				return method.invoke(delegate, args);
			} catch (InvocationTargetException wrapper) {
				Throwable cause = wrapper.getCause();
				if (isUnsupported(cause)) {
					return emptyResultFor(method, cause);
				}
				throw cause;
			}
		}

		private static boolean isUnsupported(Throwable cause) {
			return cause instanceof UnsupportedOperationException
					|| cause instanceof UnsupportedEntailmentTypeException;
		}

		/**
		 * El "no hay nada" que corresponde al tipo que devolveria el metodo.
		 *
		 * Los nodos y conjuntos de nodos se crean como los de clases aunque la
		 * consulta sea sobre propiedades o individuos: los genericos se borran en
		 * ejecucion y, al estar vacios, nadie llega a leer un elemento con el tipo
		 * equivocado. Si el metodo devuelve algo que no se sabe vaciar, se
		 * relanza la excepcion original en vez de inventar un valor.
		 */
		private static Object emptyResultFor(Method method, Throwable original) throws Throwable {
			Class<?> type = method.getReturnType();
			if (NodeSet.class.isAssignableFrom(type)) {
				return new OWLClassNodeSet();
			}
			if (Node.class.isAssignableFrom(type)) {
				return new OWLClassNode(Collections.<OWLClass>emptySet());
			}
			if (Set.class.isAssignableFrom(type)) {
				return Collections.emptySet();
			}
			if (List.class.isAssignableFrom(type)) {
				return Collections.emptyList();
			}
			if (type == boolean.class) {
				return Boolean.FALSE;
			}
			throw original;
		}
	}
}
