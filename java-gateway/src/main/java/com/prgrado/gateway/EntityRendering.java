package com.prgrado.gateway;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotation;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLLiteral;
import org.semanticweb.owlapi.model.OWLOntology;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Con qué texto se nombra cada entidad, según la preferencia de quien mira.
 *
 * Son los cuatro modos de Protégé, con sus mismas reglas:
 *
 * - **Nombre corto**: el final de la IRI.
 * - **Nombre con prefijo**: `pizza:Margherita`, con los prefijos del documento
 *   y los de los vocabularios estándar. Sin prefijo que le corresponda, la IRI
 *   entera entre ángulos.
 * - **Por propiedad de anotación**: se recorren las propiedades en orden, y
 *   gana la primera que tenga un valor en un idioma aceptado; dentro de ella,
 *   el idioma mejor ubicado en su lista. Un valor en un idioma que no está en
 *   la lista se ignora. Sin valor en ninguna, el nombre corto.
 * - **Por propiedad de anotación con prefijo**: lo mismo, con el prefijo del
 *   espacio de nombres de la entidad adelante. Sin valor, el nombre con prefijo.
 *
 * Cada propiedad lleva su propia lista de idiomas. Protégé guarda una sola para
 * todas; acá se puede pedir, por ejemplo, `rdfs:label` en portugués y
 * `skos:prefLabel` en cualquier idioma. La cadena vacía en la lista son los
 * valores sin marca de idioma, que en Protégé se escriben `!`.
 *
 * Toda propiedad arranca con el orden de idiomas de Protégé,
 * `DEFAULT_LANGUAGES`. Una lista vacía acepta cualquier idioma, como en
 * Protégé, pero ya no es el default: es algo que alguien elige. Ahí Protégé
 * se queda con el primero que encuentra, y los axiomas vienen en un conjunto
 * sin orden: entre varios idiomas no se sabría cuál sale. Acá el orden es
 * fijo: sin idioma, español, inglés y el resto alfabético.
 *
 * Es el único lugar que resuelve nombres para mostrar. El editor, el grafo, el
 * buscador y la auditoría lo usan todos, así que la misma entidad se ve igual
 * en todas las pantallas.
 */
final class EntityRendering {

	/** Los cuatro modos de Protégé. */
	enum Mode {
		SHORT("short"),
		PREFIXED("prefixed"),
		ANNOTATION("annotation"),
		PREFIXED_ANNOTATION("prefixed_annotation");

		final String code;

		Mode(String code) {
			this.code = code;
		}

		/**
		 * El modo de su código, o el nombre corto si no se reconoce.
		 *
		 * @param code el código, como lo guarda Django.
		 * @return el modo.
		 */
		static Mode of(String code) {
			for (Mode mode : values()) {
				if (mode.code.equals(code)) {
					return mode;
				}
			}
			return SHORT;
		}
	}

	/**
	 * Una propiedad de anotación y en qué idiomas se la acepta, en orden.
	 *
	 * @param iri la propiedad.
	 * @param languages las marcas de idioma, en minúsculas; la cadena vacía son
	 *     los valores sin marca. Vacía acepta cualquiera.
	 */
	record Annotation(String iri, List<String> languages) {
	}

	static final String RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
	static final String SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel";

	/**
	 * El orden de idiomas con que arranca toda propiedad, el de Protégé: el
	 * idioma del sistema, su variante regional, sin idioma y el inglés. Acá el
	 * idioma es el de la interfaz. En minúsculas, que es como se comparan.
	 */
	static final List<String> DEFAULT_LANGUAGES = List.of("es", "es-es", "", "en");

	/** Las propiedades de fábrica, las mismas de Protégé, con su orden de idiomas. */
	static final List<Annotation> DEFAULT_ANNOTATIONS = List.of(
			new Annotation(RDFS_LABEL, DEFAULT_LANGUAGES),
			new Annotation(SKOS_PREF_LABEL, DEFAULT_LANGUAGES));

	/**
	 * Cómo escribe Protégé la falta de marca de idioma en la lista.
	 *
	 * La interfaz de acá manda la cadena vacía, pero se acepta también este, que
	 * es el que conoce quien viene de Protégé.
	 */
	private static final String NO_LANGUAGE_TOKEN = "!";

	/**
	 * El orden entre idiomas cuando la lista está vacía.
	 *
	 * Sin marca primero, porque suele ser el nombre "de fábrica" de la
	 * entidad; después el idioma de la interfaz y el inglés.
	 */
	private static final List<String> ANY_LANGUAGE_ORDER = List.of("", "es", "en");

	/**
	 * Las entidades de OWL que se nombran siempre con su palabra reservada.
	 *
	 * Es como las escribe Manchester, y como las muestra Protégé en cualquier
	 * modo: `owl:Thing`, nunca "Thing".
	 */
	private static final Map<String, String> OWL_KEYWORDS = Map.of(
			"http://www.w3.org/2002/07/owl#Thing", "owl:Thing",
			"http://www.w3.org/2002/07/owl#Nothing", "owl:Nothing",
			"http://www.w3.org/2002/07/owl#topObjectProperty", "owl:topObjectProperty",
			"http://www.w3.org/2002/07/owl#bottomObjectProperty", "owl:bottomObjectProperty",
			"http://www.w3.org/2002/07/owl#topDataProperty", "owl:topDataProperty",
			"http://www.w3.org/2002/07/owl#bottomDataProperty", "owl:bottomDataProperty");

	/**
	 * Los prefijos de los vocabularios estándar.
	 *
	 * Protégé los suma siempre a los del documento, que pisan a estos si
	 * declaran el mismo nombre: así `xsd:integer` o `skos:prefLabel` se leen
	 * con prefijo aunque el archivo no lo declare.
	 */
	static final Map<String, String> STANDARD_PREFIXES = Map.of(
			"owl:", "http://www.w3.org/2002/07/owl#",
			"rdf:", "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
			"rdfs:", "http://www.w3.org/2000/01/rdf-schema#",
			"xsd:", "http://www.w3.org/2001/XMLSchema#",
			"xml:", "http://www.w3.org/XML/1998/namespace",
			"skos:", "http://www.w3.org/2004/02/skos/core#",
			"dc:", "http://purl.org/dc/elements/1.1/",
			"dcterms:", "http://purl.org/dc/terms/");

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private final Mode mode;
	private final List<Annotation> annotations;
	/** Posición de cada propiedad en la lista; si se repite, vale la primera. */
	private final Map<String, Integer> annotationIndex = new HashMap<>();
	private final OWLOntology ontology;
	/** Nombre del prefijo (con sus dos puntos) a su espacio de nombres. */
	private final Map<String, String> prefixes;

	private EntityRendering(Mode mode, List<Annotation> annotations, OWLOntology ontology,
			Map<String, String> prefixes) {
		this.mode = mode;
		this.annotations = annotations;
		this.ontology = ontology;
		this.prefixes = prefixes;
		for (int i = 0; i < annotations.size(); i++) {
			annotationIndex.putIfAbsent(annotations.get(i).iri(), i);
		}
	}

	/**
	 * La configuración que llega de Django, lista para nombrar.
	 *
	 * Tolera lo que no entiende en vez de fallar: un pedido con la preferencia
	 * rota tiene que mostrar la ontología igual, aunque sea con el nombre corto.
	 *
	 * @param json `{"mode": ..., "annotations": [{"iri": ..., "languages": [...]}]}`,
	 *     o vacío para la de fábrica.
	 * @param ontology la ontología activa, de cuyo cierre salen las anotaciones.
	 * @param documentPrefixes los prefijos que declara el documento, con sus dos
	 *     puntos (`pizza:`, `:`).
	 * @return la configuración.
	 */
	static EntityRendering parse(String json, OWLOntology ontology,
			Map<String, String> documentPrefixes) {
		Mode mode = Mode.SHORT;
		List<Annotation> annotations = new ArrayList<>();

		if (json != null && !json.isBlank()) {
			try {
				JsonNode root = MAPPER.readTree(json);
				mode = Mode.of(root.path("mode").asText(""));
				for (JsonNode row : root.path("annotations")) {
					String iri = row.path("iri").asText("").trim();
					if (iri.isEmpty()) {
						continue;
					}
					List<String> languages = new ArrayList<>();
					for (JsonNode language : row.path("languages")) {
						String code = language.asText("").trim().toLowerCase(Locale.ROOT);
						if (NO_LANGUAGE_TOKEN.equals(code)) {
							code = "";
						}
						if (!languages.contains(code)) {
							languages.add(code);
						}
					}
					annotations.add(new Annotation(iri, List.copyOf(languages)));
				}
			} catch (Exception exception) {
				mode = Mode.SHORT;
				annotations.clear();
			}
		}

		if (annotations.isEmpty()) {
			annotations.addAll(DEFAULT_ANNOTATIONS);
		}

		Map<String, String> prefixes = new LinkedHashMap<>(STANDARD_PREFIXES);
		if (documentPrefixes != null) {
			prefixes.putAll(documentPrefixes);
		}
		return new EntityRendering(mode, List.copyOf(annotations), ontology, prefixes);
	}

	/** El modo elegido. */
	Mode mode() {
		return mode;
	}

	/**
	 * El rdfs:label de la ontología, no el de una entidad.
	 *
	 * Prefiere español, sin idioma e inglés, pero acepta cualquier idioma como
	 * último recurso. Entre dos candidatos equivalentes elige de forma estable.
	 */
	String ontologyLabel() {
		if (ontology == null) {
			return "";
		}
		String bestValue = null;
		String bestLanguage = null;
		int bestRank = Integer.MAX_VALUE;
		for (OWLAnnotation annotation : ontology.getAnnotations()) {
			if (!RDFS_LABEL.equals(annotation.getProperty().getIRI().toString())
					|| !annotation.getValue().asLiteral().isPresent()) {
				continue;
			}
			OWLLiteral literal = annotation.getValue().asLiteral().get();
			String value = oneLine(literal.getLiteral());
			if (value.isEmpty()) {
				continue;
			}
			String language = literal.getLang().toLowerCase(Locale.ROOT);
			int candidateRank = DEFAULT_LANGUAGES.indexOf(language);
			if (candidateRank < 0) {
				candidateRank = DEFAULT_LANGUAGES.size() + rank(List.of(), language);
			}
			if (bestValue == null || better(candidateRank, language, value, bestRank, bestLanguage, bestValue)) {
				bestValue = value;
				bestLanguage = language;
				bestRank = candidateRank;
			}
		}
		return bestValue == null ? "" : bestValue;
	}

	/**
	 * Una forma estable de la configuración, para usarla de clave de un caché.
	 *
	 * @return el modo y las propiedades con sus idiomas, en una línea.
	 */
	String key() {
		StringBuilder key = new StringBuilder(mode.code);
		if (mode == Mode.ANNOTATION || mode == Mode.PREFIXED_ANNOTATION) {
			for (Annotation annotation : annotations) {
				key.append('|').append(annotation.iri()).append('=')
						.append(String.join(",", annotation.languages()));
			}
		}
		return key.toString();
	}

	/**
	 * El nombre de una entidad en este modo.
	 *
	 * Nunca vacío: si no hay nada mejor, el final de la IRI, y si eso tampoco
	 * dice nada, la IRI entera.
	 *
	 * @param iri la entidad.
	 * @return el nombre, en un solo renglón.
	 */
	String nameOf(String iri) {
		if (iri == null || iri.isEmpty()) {
			return "";
		}
		String keyword = OWL_KEYWORDS.get(iri);
		if (keyword != null) {
			return keyword;
		}

		switch (mode) {
			case PREFIXED:
				return prefixedOrQuoted(iri);
			case ANNOTATION: {
				String value = annotationValue(iri);
				return value != null ? value : shortName(iri);
			}
			case PREFIXED_ANNOTATION: {
				String value = annotationValue(iri);
				if (value == null) {
					return prefixedOrQuoted(iri);
				}
				String prefix = prefixFor(iri);
				if (prefix == null) {
					return "<" + iri + ">";
				}
				// El prefijo por defecto no se escribe: `:Pizza linda` no dice
				// nada que `Pizza linda` no diga. Es lo que hace Protégé.
				return ":".equals(prefix) ? value : prefix + value;
			}
			default:
				return shortName(iri);
		}
	}

	/**
	 * Los nombres de estas entidades que no son su nombre corto.
	 *
	 * La pantalla cae al final de la IRI cuando una entidad no figura, así que
	 * mandar las que coinciden sería repetir lo que ya sabe: en go-basic, en
	 * modo nombre corto, son 38.000 entradas de más.
	 *
	 * @param iris las entidades.
	 * @return IRI a nombre, solo las que difieren de su nombre corto.
	 */
	Map<String, String> namesOf(Collection<String> iris) {
		Map<String, String> names = new LinkedHashMap<>();
		for (String iri : iris) {
			String name = nameOf(iri);
			if (!name.equals(shortName(iri))) {
				names.put(iri, name);
			}
		}
		return names;
	}

	/**
	 * El final de una IRI, como lo calcula la pantalla.
	 *
	 * Tiene que dar exactamente lo mismo que `localName` del frontend: de eso
	 * depende que `namesOf` pueda omitir las que coinciden. El `#` gana sobre la
	 * `/` —en `http://ej.org/a#b/c` el nombre es `b/c`—, y lo escapado se
	 * decodifica, salvo que no se pueda.
	 *
	 * @param iri la IRI.
	 * @return lo que va después del separador, o la IRI entera si no queda nada.
	 */
	static String shortName(String iri) {
		int hash = iri.lastIndexOf('#');
		int slash = iri.lastIndexOf('/');
		String raw = hash != -1 ? iri.substring(hash + 1)
				: slash != -1 ? iri.substring(slash + 1)
				: iri;
		if (raw.isEmpty()) {
			return iri;
		}
		if (raw.indexOf('%') < 0) {
			return raw;
		}
		return percentDecoded(raw);
	}

	/**
	 * Lo escapado con `%`, decodificado como lo hace `decodeURIComponent`.
	 *
	 * No alcanza con `URLDecoder`: lee el `+` como espacio, y una secuencia que
	 * no es UTF-8 válido la cambia por `�` en vez de rendirse. El navegador se
	 * rinde y muestra el texto crudo, y si los dos lados no dieran lo mismo,
	 * `namesOf` omitiría un nombre que la pantalla no sabe reconstruir.
	 *
	 * @param raw el texto con escapes.
	 * @return el texto decodificado, o el original si algún escape está mal.
	 */
	private static String percentDecoded(String raw) {
		java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
		for (int i = 0; i < raw.length(); i++) {
			char c = raw.charAt(i);
			if (c != '%') {
				byte[] encoded = String.valueOf(c).getBytes(StandardCharsets.UTF_8);
				bytes.write(encoded, 0, encoded.length);
				continue;
			}
			if (i + 2 >= raw.length()
					|| Character.digit(raw.charAt(i + 1), 16) < 0
					|| Character.digit(raw.charAt(i + 2), 16) < 0) {
				return raw;
			}
			bytes.write(Integer.parseInt(raw.substring(i + 1, i + 3), 16));
			i += 2;
		}
		try {
			return StandardCharsets.UTF_8.newDecoder()
					.onMalformedInput(CodingErrorAction.REPORT)
					.onUnmappableCharacter(CodingErrorAction.REPORT)
					.decode(ByteBuffer.wrap(bytes.toByteArray()))
					.toString();
		} catch (CharacterCodingException malformed) {
			return raw;
		}
	}

	/**
	 * El nombre con prefijo, o null si ningún prefijo le corresponde.
	 *
	 * @param iri la entidad.
	 * @return `pizza:Margherita`, `:Margherita` con el prefijo por defecto, o null.
	 */
	String prefixedName(String iri) {
		String prefix = prefixFor(iri);
		return prefix == null ? null : prefix + iri.substring(prefixes.get(prefix).length());
	}

	/**
	 * El prefijo que le corresponde a una IRI.
	 *
	 * El espacio de nombres más largo que la contiene, siempre que lo que sobra
	 * sea un nombre y no un camino: `http://ej.org/` no es el prefijo de
	 * `http://ej.org/a/b`. Entre dos con el mismo espacio de nombres gana el
	 * que tiene nombre sobre el por defecto: `pizza:Margherita` dice más que
	 * `:Margherita`.
	 *
	 * @param iri la entidad.
	 * @return el nombre del prefijo con sus dos puntos, o null.
	 */
	private String prefixFor(String iri) {
		String best = null;
		for (Map.Entry<String, String> prefix : prefixes.entrySet()) {
			String namespace = prefix.getValue();
			if (namespace == null || namespace.isEmpty() || !iri.startsWith(namespace)) {
				continue;
			}
			String rest = iri.substring(namespace.length());
			if (rest.isEmpty() || rest.indexOf('/') >= 0 || rest.indexOf('#') >= 0) {
				continue;
			}
			if (best == null || preferred(prefix.getKey(), namespace, best, prefixes.get(best))) {
				best = prefix.getKey();
			}
		}
		return best;
	}

	/** Si un prefijo le gana a otro: más largo, después con nombre, después alfabético. */
	private static boolean preferred(String name, String namespace, String bestName,
			String bestNamespace) {
		if (namespace.length() != bestNamespace.length()) {
			return namespace.length() > bestNamespace.length();
		}
		boolean isDefault = ":".equals(name);
		if (isDefault != ":".equals(bestName)) {
			return !isDefault;
		}
		return name.compareTo(bestName) < 0;
	}

	/** Un nombre que Manchester lee suelto: palabra, con prefijo o IRI entre ángulos. */
	private static final java.util.regex.Pattern BARE_NAME = java.util.regex.Pattern.compile(
			"[A-Za-z_][\\w.-]*|(?:[A-Za-z_][\\w.-]*)?:\\w[\\w.-]*|<[^<>\\s]+>");

	/**
	 * Las palabras de la sintaxis Manchester.
	 *
	 * Un nombre que es una de ellas va entre comillas: una clase que se llama
	 * "and" escrita suelta convierte `hasPart some 'and'` en otra cosa. Es la
	 * lista de `MANCHESTER_KEYWORDS` del frontend, y las dos tienen que ser la
	 * misma: `EntityRenderingTest` las compara.
	 */
	static final Set<String> MANCHESTER_KEYWORDS = Set.of(
			"Class", "ObjectProperty", "DataProperty", "Individual", "AnnotationProperty",
			"Datatype", "SubClassOf", "SubPropertyOf", "EquivalentTo", "EquivalentClasses",
			"EquivalentProperties", "DisjointClasses", "DisjointProperties", "DisjointUnion",
			"DisjointUnionOf", "DisjointWith", "InverseOf", "Domain", "Range", "Characteristics",
			"Functional", "InverseFunctional", "Transitive", "Symmetric", "Asymmetric",
			"Reflexive", "Irreflexive", "Types", "Facts", "SameAs", "DifferentFrom", "HasKey",
			"Type", "some", "only", "min", "max", "exactly", "value", "and", "or", "not",
			"inverse", "self", "that", "Thing", "Nothing");

	/**
	 * Un nombre escrito como se escribe en Manchester.
	 *
	 * Suelto si se puede; si no —tiene espacios, o es una palabra de la
	 * sintaxis—, entre comillas simples, con las de adentro escapadas. Es la
	 * misma regla que `manchesterToken` del frontend, que es donde se escribe:
	 * acá solo se usa para mostrar.
	 *
	 * @param name el nombre visible.
	 * @return el nombre listo para ir adentro de una expresión.
	 */
	static String manchesterToken(String name) {
		if (BARE_NAME.matcher(name).matches() && !MANCHESTER_KEYWORDS.contains(name)) {
			return name;
		}
		return "'" + name.replace("'", "\\'") + "'";
	}

	/** El nombre con prefijo, o la IRI entera entre ángulos, como Protégé. */
	private String prefixedOrQuoted(String iri) {
		String prefixed = prefixedName(iri);
		return prefixed != null ? prefixed : "<" + iri + ">";
	}

	/**
	 * El valor de anotación que nombra a la entidad, o null si no tiene.
	 *
	 * Una sola pasada por sus anotaciones, guardando el mejor candidato de
	 * cada propiedad configurada; después gana la primera propiedad que tenga
	 * alguno. Entre dos del mismo idioma, el menor alfabéticamente, para que
	 * el resultado no dependa del orden en que la OWL API los devuelve.
	 */
	private String annotationValue(String iri) {
		if (ontology == null) {
			return null;
		}

		int size = annotations.size();
		String[] bestValue = new String[size];
		String[] bestLanguage = new String[size];
		int[] bestRank = new int[size];

		for (OWLAnnotationAssertionAxiom axiom
				: ProjectOntology.annotationsInClosure(ontology, IRI.create(iri))) {
			Integer index = annotationIndex.get(axiom.getProperty().getIRI().toString());
			if (index == null || !axiom.getValue().asLiteral().isPresent()) {
				continue;
			}
			OWLLiteral literal = axiom.getValue().asLiteral().get();
			String value = oneLine(literal.getLiteral());
			if (value.isEmpty()) {
				continue;
			}
			String language = literal.getLang().toLowerCase(Locale.ROOT);
			int rank = rank(annotations.get(index).languages(), language);
			if (rank < 0) {
				continue;
			}
			if (bestValue[index] == null || better(rank, language, value,
					bestRank[index], bestLanguage[index], bestValue[index])) {
				bestValue[index] = value;
				bestLanguage[index] = language;
				bestRank[index] = rank;
			}
		}

		for (String value : bestValue) {
			if (value != null) {
				return value;
			}
		}
		return null;
	}

	/**
	 * Qué tan bueno es un idioma para esta lista: menor es mejor, -1 no sirve.
	 *
	 * Con la lista vacía sirve cualquiera, en el orden fijo de
	 * `ANY_LANGUAGE_ORDER` y el resto después.
	 */
	private static int rank(List<String> languages, String language) {
		if (languages.isEmpty()) {
			int fixed = ANY_LANGUAGE_ORDER.indexOf(language);
			return fixed >= 0 ? fixed : ANY_LANGUAGE_ORDER.size();
		}
		return languages.indexOf(language);
	}

	/** Si el candidato nuevo le gana al guardado: idioma, después marca, después texto. */
	private static boolean better(int rank, String language, String value,
			int bestRank, String bestLanguage, String bestValue) {
		if (rank != bestRank) {
			return rank < bestRank;
		}
		int byLanguage = language.compareTo(bestLanguage);
		if (byLanguage != 0) {
			return byLanguage < 0;
		}
		return value.compareTo(bestValue) < 0;
	}

	/**
	 * El valor en un solo renglón.
	 *
	 * Un `skos:definition` puede traer saltos de línea, y el nombre va adentro
	 * de un árbol, de un desplegable y de una expresión Manchester de una
	 * línea. Se aplasta acá y no en cada pantalla para que el texto que se
	 * escribe y el que se busca sean el mismo.
	 */
	private static String oneLine(String value) {
		// Ojo con "\\s": desde Java 15 es un escape valido y significa un
		// espacio, asi que sin duplicar la barra esto no tocaria los saltos.
		return value.replaceAll("\\s+", " ").trim();
	}
}
