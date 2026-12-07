package com.prgrado.gateway;

/**
 * Un TriG como Turtle: los mismos triples, con los grafos juntados en uno.
 *
 * La API de enriquecimiento devuelve TriG: la TBox en el grafo por defecto y el
 * ABox en grafos con nombre, uno por documento. El editor trabaja con un solo
 * grafo, asi que los grafos con nombre se juntan; de que documento vino cada
 * triple queda en el manifiesto de la API.
 *
 * Por que no se lee el TriG con el parser de la OWL API: ese parser es el de
 * rdf4j (Rio), y tiene un defecto. Ante un bloque `[ ... ] .` suelto en el grafo
 * por defecto (la forma en que la OWL API escribe en Turtle las anotaciones de
 * axioma) agrega un triple de mas: el ultimo sujeto y predicado de la sentencia
 * anterior apuntando a un nodo en blanco vacio. En una ontologia con muchas
 * anotaciones de axioma son miles de triples que no estan en el archivo, y el
 * diff los toma por sugerencias de la API. El parser Turtle propio de la OWL API
 * no tiene el problema.
 *
 * Por eso aca se sacan las etiquetas de grafo y las llaves, que es justamente lo
 * que hay que hacer con los grafos con nombre, y la OWL API lee Turtle. Es un
 * recorrido por tokens: no interpreta el RDF, solo sabe donde hay cadenas, IRIs
 * y comentarios, para no tomar una llave dentro de un literal por una llave de
 * grafo.
 *
 * Esta escrito a mano y no con expresiones regulares a proposito: las de Java
 * son recursivas en las repeticiones con alternativas, y un literal largo (una
 * definicion de varios KB) puede terminar en StackOverflowError.
 */
final class TrigFlattener {

	/** Clase de utilidades: no se instancia. */
	private TrigFlattener() {
	}

	/** El TriG no se puede aplanar: llaves o corchetes que no cierran. */
	static final class TrigSyntaxException extends Exception {
		private static final long serialVersionUID = 1L;

		TrigSyntaxException(String message) {
			super(message);
		}
	}

	/**
	 * Aplana un TriG.
	 *
	 * @param text el TriG.
	 * @return el Turtle.
	 * @throws TrigSyntaxException si las llaves o los corchetes no cierran.
	 */
	static String flatten(CharSequence text) throws TrigSyntaxException {
		int length = text.length();
		StringBuilder out = new StringBuilder(length + 64);
		int depth = 0; // corchetes y parentesis abiertos
		boolean inGraph = false;
		char lastSignificant = 0; // ultimo caracter que no es espacio ni comentario
		// Una directiva `PREFIX`/`BASE` al estilo SPARQL, reescrita como
		// `@prefix`/`@base`: a la IRI que la cierra le falta el punto.
		boolean directiveOpen = false;

		int i = 0;
		while (i < length) {
			char c = text.charAt(i);

			if (c == '"' || c == '\'') {
				int end = stringEnd(text, i);
				out.append(text, i, end);
				lastSignificant = c;
				i = end;
				continue;
			}
			if (c == '<') {
				int end = iriEnd(text, i);
				if (end > 0) {
					out.append(text, i, end);
					lastSignificant = '>';
					if (directiveOpen) {
						out.append(" .");
						lastSignificant = '.';
						directiveOpen = false;
					}
					i = end;
					continue;
				}
				// No es una IRI: un caracter comun.
			}
			if (c == '#') {
				int end = i;
				while (end < length && text.charAt(end) != '\n') {
					end++;
				}
				out.append(text, i, end);
				i = end;
				continue;
			}

			if (depth == 0 && !directiveOpen && startsStatement(lastSignificant)) {
				String keyword = sparqlDirective(text, i);
				if (keyword != null) {
					out.append('@').append(keyword.toLowerCase(java.util.Locale.ROOT));
					lastSignificant = 'x';
					directiveOpen = true;
					i += keyword.length();
					continue;
				}
			}

			if (c == '[' || c == '(') {
				depth++;
			} else if (c == ']' || c == ')') {
				depth--;
				if (depth < 0) {
					throw new TrigSyntaxException("El TriG tiene un corchete que cierra sin abrir.");
				}
			} else if (c == '{' && depth == 0) {
				if (inGraph) {
					throw new TrigSyntaxException("El TriG tiene grafos anidados.");
				}
				removeGraphLabel(out);
				lastSignificant = lastNonSpace(out);
				out.append('\n');
				inGraph = true;
				i++;
				continue;
			} else if (c == '}' && depth == 0) {
				if (!inGraph) {
					throw new TrigSyntaxException("El TriG tiene una llave que cierra sin abrir.");
				}
				// Adentro de un grafo el ultimo triple puede no llevar punto.
				if (lastSignificant != 0 && lastSignificant != '.') {
					out.append(" .");
				}
				out.append('\n');
				lastSignificant = '.';
				inGraph = false;
				i++;
				continue;
			}

			out.append(c);
			if (!Character.isWhitespace(c)) {
				lastSignificant = c;
			}
			i++;
		}

		if (depth != 0 || inGraph) {
			throw new TrigSyntaxException("El TriG termina con un grafo o un corchete sin cerrar.");
		}
		return out.toString();
	}

	/** Si despues de ese caracter puede empezar una sentencia o una directiva. */
	private static boolean startsStatement(char lastSignificant) {
		return lastSignificant == 0 || lastSignificant == '.';
	}

	/** `PREFIX` o `BASE` (en cualquier caja) si empieza en `start` como palabra suelta. */
	private static String sparqlDirective(CharSequence text, int start) {
		for (String keyword : new String[] {"PREFIX", "BASE"}) {
			int end = start + keyword.length();
			if (end < text.length()
					&& text.subSequence(start, end).toString().equalsIgnoreCase(keyword)
					&& Character.isWhitespace(text.charAt(end))
					&& (start == 0 || Character.isWhitespace(text.charAt(start - 1)))) {
				return text.subSequence(start, end).toString();
			}
		}
		return null;
	}

	/** Donde termina la cadena que empieza en `start` (larga o corta). */
	private static int stringEnd(CharSequence text, int start) throws TrigSyntaxException {
		int length = text.length();
		char quote = text.charAt(start);
		boolean isLong = start + 2 < length && text.charAt(start + 1) == quote && text.charAt(start + 2) == quote;

		int i = start + (isLong ? 3 : 1);
		while (i < length) {
			char c = text.charAt(i);
			if (c == '\\') {
				i += 2;
				continue;
			}
			if (isLong) {
				if (c == quote && i + 2 < length
						&& text.charAt(i + 1) == quote && text.charAt(i + 2) == quote) {
					// Una cadena larga puede terminar en comillas: `""""a""""` es
					// `"a"`. Las comillas de mas antes del cierre son contenido.
					int end = i + 3;
					while (end < length && text.charAt(end) == quote) {
						end++;
					}
					return end;
				}
			} else {
				if (c == quote) {
					return i + 1;
				}
				if (c == '\n' || c == '\r') {
					throw new TrigSyntaxException("El TriG tiene una cadena sin cerrar.");
				}
			}
			i++;
		}
		throw new TrigSyntaxException("El TriG tiene una cadena sin cerrar.");
	}

	/** Donde termina la IRI que empieza en `start`, o -1 si no es una IRI. */
	private static int iriEnd(CharSequence text, int start) {
		int length = text.length();
		for (int i = start + 1; i < length; i++) {
			char c = text.charAt(i);
			if (c == '>') {
				return i + 1;
			}
			if (c == '<' || c == '"' || c == '{' || c == '}' || c == '|' || c == '^' || c == '`'
					|| c == '\\' || Character.isWhitespace(c)) {
				return -1;
			}
		}
		return -1;
	}

	private static char lastNonSpace(StringBuilder out) {
		for (int i = out.length() - 1; i >= 0; i--) {
			char c = out.charAt(i);
			if (!Character.isWhitespace(c)) {
				return c;
			}
		}
		return 0;
	}

	/** Si un caracter corta un nombre con prefijo (`ex:grafo`). */
	private static boolean isNameDelimiter(char c) {
		return Character.isWhitespace(c) || c == '{' || c == '}' || c == '[' || c == ']' || c == '('
				|| c == ')' || c == '<' || c == '>' || c == '"' || c == '\'' || c == ';' || c == ',';
	}

	/**
	 * Borra la etiqueta del grafo que se esta abriendo, que es lo ultimo emitido.
	 *
	 * La etiqueta es una IRI, un nombre con prefijo, un nodo en blanco (`_:g` o
	 * `[]`), o nada (el grafo por defecto entre llaves); puede ir precedida de
	 * `GRAPH`. Si lo ultimo emitido termina una sentencia (un punto) o es la IRI
	 * de una directiva `PREFIX` o `BASE`, no hay etiqueta.
	 */
	private static void removeGraphLabel(StringBuilder out) {
		int end = out.length();
		while (end > 0 && Character.isWhitespace(out.charAt(end - 1))) {
			end--;
		}
		if (end == 0) {
			return;
		}

		int start;
		char last = out.charAt(end - 1);
		if (last == '>') {
			start = out.lastIndexOf("<", end - 1);
			if (start < 0) {
				return;
			}
		} else if (last == ']') {
			int open = end - 2;
			while (open >= 0 && Character.isWhitespace(out.charAt(open))) {
				open--;
			}
			if (open < 0 || out.charAt(open) != '[') {
				return;
			}
			start = open;
		} else {
			start = end;
			while (start > 0 && !isNameDelimiter(out.charAt(start - 1))) {
				start--;
			}
			if (start == end || out.charAt(start) == '.' || last == '.') {
				return;
			}
		}

		if (isDirectiveArgument(out, start)) {
			return;
		}

		// `GRAPH` antes de la etiqueta.
		int keywordEnd = start;
		while (keywordEnd > 0 && Character.isWhitespace(out.charAt(keywordEnd - 1))) {
			keywordEnd--;
		}
		int keywordStart = keywordEnd - "GRAPH".length();
		if (keywordStart >= 0 && keywordEnd < start
				&& "GRAPH".equalsIgnoreCase(out.substring(keywordStart, keywordEnd))
				&& (keywordStart == 0 || isNameDelimiter(out.charAt(keywordStart - 1)))) {
			start = keywordStart;
		}

		out.setLength(start);
	}

	/** Si lo que empieza en `start` es el argumento de `PREFIX x:` o `BASE`. */
	private static boolean isDirectiveArgument(StringBuilder out, int start) {
		int lineStart = out.lastIndexOf("\n", start - 1) + 1;
		String line = out.substring(lineStart, start).trim().toLowerCase(java.util.Locale.ROOT);
		return line.startsWith("prefix") || line.startsWith("base")
				|| line.startsWith("@prefix") || line.startsWith("@base");
	}
}
