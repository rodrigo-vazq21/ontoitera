package com.prgrado.gateway;

import java.io.IOException;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Lee el JSON que devuelve el gateway con su tipo genérico completo.
 *
 * Con `List.class` o `Map.class` Jackson devuelve el tipo crudo, y asignarlo a
 * un `List<String>` es una conversión sin control: el compilador avisa, y
 * cada test lo tapaba con `@SuppressWarnings`. Con un `TypeReference` el tipo
 * viaja entero y no hay nada que suprimir.
 */
final class TestJson {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	private TestJson() {
	}

	/**
	 * Un objeto JSON como mapa.
	 *
	 * @param json el texto.
	 * @return el mapa de claves a valores.
	 * @throws IOException si el texto no es un objeto JSON.
	 */
	static Map<String, Object> object(String json) throws IOException {
		return MAPPER.readValue(json, new TypeReference<Map<String, Object>>() { });
	}

	/**
	 * Un arreglo de textos.
	 *
	 * @param value un `JsonNode` o un valor ya leído de un mapa.
	 * @return la lista de textos.
	 */
	static List<String> stringList(Object value) {
		return MAPPER.convertValue(value, new TypeReference<List<String>>() { });
	}

	/**
	 * Un arreglo de objetos.
	 *
	 * @param value un `JsonNode` o un valor ya leído de un mapa.
	 * @return la lista de mapas.
	 */
	static List<Map<String, Object>> objectList(Object value) {
		return MAPPER.convertValue(value, new TypeReference<List<Map<String, Object>>>() { });
	}

	/**
	 * Un arreglo de objetos cuyos valores son todos texto, como las filas de
	 * anotaciones.
	 *
	 * @param value un `JsonNode` o un valor ya leído de un mapa.
	 * @return la lista de mapas.
	 */
	static List<Map<String, String>> stringMapList(Object value) {
		return MAPPER.convertValue(value, new TypeReference<List<Map<String, String>>>() { });
	}

	/** rdfs:label, que es por lo que nombran casi todos los tests. */
	static final String RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";

	/**
	 * La configuración de "Mostrar como" que Django manda al gateway.
	 *
	 * @param mode `short`, `prefixed`, `annotation` o `prefixed_annotation`.
	 * @param property la propiedad de anotación por la que se nombra.
	 * @param languages sus idiomas, en orden; ninguno acepta cualquiera.
	 * @return el JSON.
	 * @throws IOException si no se puede escribir, que no pasa.
	 */
	static String rendering(String mode, String property, String... languages) throws IOException {
		return MAPPER.writeValueAsString(Map.of(
				"mode", mode,
				"annotations", List.of(Map.of("iri", property, "languages", List.of(languages)))));
	}

	/**
	 * Nombrar por rdfs:label en esos idiomas, o en cualquiera si no se dice.
	 *
	 * @param languages los idiomas, en orden.
	 * @return el JSON.
	 * @throws IOException si no se puede escribir, que no pasa.
	 */
	static String byLabel(String... languages) throws IOException {
		return rendering("annotation", RDFS_LABEL, languages);
	}
}
