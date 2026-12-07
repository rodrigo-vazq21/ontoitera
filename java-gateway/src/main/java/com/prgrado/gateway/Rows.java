package com.prgrado.gateway;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Filas de resultado con columnas nombradas.
 *
 * Las lecturas del editor devuelven listas de registros —una relacion de
 * herencia es un par, una anotacion es una terna—, y Jackson las serializa como
 * objetos JSON.
 *
 * Son mapas y no cadenas con separador porque el valor de una anotacion es
 * texto libre: cualquier separador que se elija puede aparecer adentro del
 * dato. Serializar del lado de Java lo evita sin tener que escapar nada.
 *
 * Vive en su propia clase y no en ProjectOntology ni en OntologyJson porque las
 * usan las dos: la primera arma las filas y la segunda las serializa.
 */
final class Rows {

	/** Clase de utilidades: no se instancia. */
	private Rows() {
	}

	/**
	 * Arma una fila a partir de pares clave/valor consecutivos.
	 *
	 * El orden de insercion se conserva, asi que es tambien el orden en que
	 * aparecen las columnas en el JSON.
	 *
	 * @param keysAndValues clave, valor, clave, valor... en ese orden.
	 * @return la fila, con las columnas en el orden en que se pasaron.
	 * @throws IllegalArgumentException si no viene un valor por cada clave.
	 */
	static Map<String, String> row(String... keysAndValues) {
		if (keysAndValues.length % 2 != 0) {
			throw new IllegalArgumentException(
					"row() espera pares clave/valor; llegaron " + keysAndValues.length + " argumentos");
		}

		Map<String, String> result = new LinkedHashMap<>();
		for (int i = 0; i < keysAndValues.length; i += 2) {
			result.put(keysAndValues[i], keysAndValues[i + 1]);
		}
		return result;
	}

	/**
	 * Ordena las filas por las columnas dadas, en ese orden de prioridad.
	 *
	 * Compara columna por columna y no la fila entera como texto: cuando un
	 * valor es prefijo de otro, las dos formas dan resultados distintos.
	 *
	 * @param rows las filas, que se ordenan en el lugar.
	 * @param keys por que columnas ordenar, en orden de prioridad.
	 */
	static void sortRows(List<Map<String, String>> rows, String... keys) {
		rows.sort((left, right) -> {
			for (String key : keys) {
				int comparison = left.getOrDefault(key, "").compareTo(right.getOrDefault(key, ""));
				if (comparison != 0) {
					return comparison;
				}
			}
			return 0;
		});
	}
}
