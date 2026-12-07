package com.prgrado.gateway;

import java.io.File;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.fasterxml.jackson.databind.ObjectMapper;

import org.semanticweb.owlapi.model.OWLAxiom;
import org.semanticweb.owlapi.model.OWLDeclarationAxiom;
import org.semanticweb.owlapi.model.OWLEntity;

/**
 * Que cambiaria si la ontologia cargada pasara a ser la de otro archivo.
 *
 * Es lo que convierte "restaurar la version 0.3" en una lista de cambios
 * concreta: sin esto, revertir quedaria auditado como una linea suelta que no
 * dice que se agrego ni que se saco. El mismo calculo sirve para comparar dos
 * versiones cualesquiera sin restaurar nada.
 *
 * Cada axioma se describe igual que en el listado del editor —mismo `typeId`,
 * mismos `fields`, mismo Manchester—, asi que del otro lado se reusa la
 * normalizacion que ya existe en vez de escribir otra.
 *
 * Lo que cuesta, medido: sobre pizza el diff son 178 ms y nada de memoria;
 * sobre go-basic, 9,4 segundos y unos 750 MB de mas mientras dura, que es la
 * segunda ontologia entera. Entra en el heap de 4 GB, pero no es algo para
 * disparar solo: mientras corre, el proyecto queda tomado.
 *
 * Guardar y volver a leer no siempre da los mismos axiomas: en pizza los paises
 * estan escritos como `owl:Thing` y el serializador los normaliza, asi que
 * aparecian cinco declaraciones de individuo que nadie creo. Por eso se descarta
 * la declaracion cuya entidad ya nombra algun otro axioma: ahi solo es
 * contabilidad, y escribirla o no da lo mismo. La de una entidad que nadie mas
 * nombra si queda, porque ahi la declaracion es el cambio —crear una clase
 * suelta no produce ningun otro axioma—.
 */
final class DiffJson {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	/** Clase de utilidades: no se instancia. */
	private DiffJson() {
	}

	/**
	 * El diff de ir desde la ontologia cargada hacia la del archivo dado.
	 *
	 * `added` son los axiomas que el destino tiene y el actual no; `removed`,
	 * al reves. Cada lado se describe con la ontologia de la que salio, para que
	 * las etiquetas sean las suyas: una clase que solo existe en el estado viejo
	 * no tiene nombre en el actual.
	 *
	 * @param targetPath archivo con el estado al que se quiere ir.
	 * @param limit      tope de axiomas descritos por lado.
	 * @param projectFolder la carpeta del proyecto, de donde salen los imports.
	 */
	static String diff(ProjectOntology current, String targetPath, int limit, File projectFolder) {
		int cap = capFor(limit);

		if (targetPath == null || targetPath.isBlank()) {
			return "ERROR:falta el archivo de destino";
		}

		// Una segunda ontologia entera en memoria mientras dura el calculo. Es
		// el costo de poder decir que cambia; se suelta al terminar.
		ProjectOntology target = new ProjectOntology();
		String loaded = target.load(new File(targetPath), projectFolder, false);
		if (loaded == null || !loaded.startsWith("OK:")) {
			return "ERROR:no se pudo leer el estado de destino: " + loaded;
		}

		return between(current, target, cap);
	}

	/**
	 * El diff entre dos archivos, sin depender de lo que haya cargado.
	 *
	 * Es lo que hace falta para restaurar: se compara un archivo consigo mismo en
	 * otro momento. Comparar contra la ontologia que el gateway tiene en memoria
	 * era un error cuando el proyecto tiene varias y la cargada no es la que se
	 * restaura: decia que entra go-basic entero y sale pizza entera, cuando lo
	 * unico que cambia es go-basic respecto de su propia version anterior.
	 *
	 * Las dos copias resuelven sus imports con las ontologias del proyecto, para
	 * que las etiquetas de lo importado se lean igual que en el editor, pero no
	 * bajan nada de la web: para comparar axiomas no hace falta, y la vista
	 * previa se pide pagina por pagina. Nunca de la carpeta del archivo: el
	 * estado viejo es un temporal del sistema, y al lado puede haber de todo.
	 *
	 * @param projectFolder la carpeta del proyecto.
	 */
	static String diffFiles(String currentPath, String targetPath, int limit, File projectFolder) {
		int cap = capFor(limit);

		if (currentPath == null || currentPath.isBlank()) {
			return "ERROR:falta el archivo actual";
		}
		if (targetPath == null || targetPath.isBlank()) {
			return "ERROR:falta el archivo de destino";
		}

		ProjectOntology current = new ProjectOntology();
		String loadedCurrent = current.load(new File(currentPath), projectFolder, false);
		if (loadedCurrent == null || !loadedCurrent.startsWith("OK:")) {
			return "ERROR:no se pudo leer el estado actual: " + loadedCurrent;
		}

		ProjectOntology target = new ProjectOntology();
		String loadedTarget = target.load(new File(targetPath), projectFolder, false);
		if (loadedTarget == null || !loadedTarget.startsWith("OK:")) {
			return "ERROR:no se pudo leer el estado de destino: " + loadedTarget;
		}

		return between(current, target, cap);
	}

	/**
	 * El mismo payload, a partir de dos conjuntos de axiomas ya resueltos.
	 *
	 * Lo usa el diario del gateway, que sabe que entro y que salio sin comparar
	 * nada. Los dos lados se describen con la misma ontologia porque es la unica
	 * que hay: lo que salio ya no esta, y su etiqueta cae al final de la IRI si la
	 * entidad tampoco quedo.
	 */
	static String fromAxioms(ProjectOntology source, Collection<OWLAxiom> added,
			Collection<OWLAxiom> removed, Map<String, String> renames, int limit) {
		List<Map<String, String>> header = source.pendingHeaderChanges();
		return write(source, source, new ArrayList<>(added), new ArrayList<>(removed),
				renames, header, source.pendingGroups(renames, header), capFor(limit));
	}

	/**
	 * Cuantas filas describir: un `limit` positivo lo acota, cero o menos pide todo.
	 *
	 * Quien llama elige, porque los dos pedidos son distintos. Para **mostrar**,
	 * restaurar un estado lejano sobre una ontologia grande mueve decenas de
	 * miles de axiomas y describirlos todos seria armar un payload que nadie va
	 * a leer; los totales van completos igual. Para **auditar** no hay tope
	 * posible: una lista recortada describe un estado que no es, y de esas filas
	 * depende poder reconstruir a que estado volver.
	 *
	 * Antes cero caia en el tope de a 500, asi que no habia forma de pedir la
	 * lista entera ni sabiendo que hacia falta.
	 */
	private static int capFor(int limit) {
		return limit > 0 ? limit : Integer.MAX_VALUE;
	}

	/** Que cambiaria al pasar de `current` a `target`. */
	private static String between(ProjectOntology current, ProjectOntology target, int cap) {
		Set<OWLAxiom> here = current.allAxioms();
		Set<OWLAxiom> there = target.allAxioms();

		// Se descartan las declaraciones que no aportan: guardar y volver a leer
		// las agrega o las quita sin que nadie lo pida, y llenaban el diff de
		// cambios que el usuario no hizo. La de una entidad que nada mas nombra
		// si queda: ahi la declaracion es el cambio.
		// Los axiomas con individuos anonimos (nodos en blanco) no se pueden
		// comparar por igualdad: cada carga les da un id nuevo (`_:genid...`),
		// asi que el mismo axioma leido de dos archivos nunca es `equals`. Esos
		// se comparan por su forma canonica con el id borrado, contando
		// repeticiones.
		Map<String, Integer> anonymousHere = anonymousKeys(current, here, there);
		Map<String, Integer> anonymousThere = anonymousKeys(target, there, here);

		List<OWLAxiom> added = new ArrayList<>();
		for (OWLAxiom axiom : there) {
			if (here.contains(axiom) || isBookkeeping(axiom, target, current)) {
				continue;
			}
			if (hasAnonymous(axiom) && take(anonymousHere, anonymousKey(target, axiom))) {
				continue;
			}
			added.add(axiom);
		}

		List<OWLAxiom> removed = new ArrayList<>();
		for (OWLAxiom axiom : here) {
			if (there.contains(axiom) || isBookkeeping(axiom, current, target)) {
				continue;
			}
			if (hasAnonymous(axiom) && take(anonymousThere, anonymousKey(current, axiom))) {
				continue;
			}
			removed.add(axiom);
		}

		return write(current, target, added, removed, cap);
	}

	/** Si el axioma nombra algun individuo anonimo (nodo en blanco). */
	private static boolean hasAnonymous(OWLAxiom axiom) {
		return axiom.anonymousIndividuals().findAny().isPresent();
	}

	/** La forma canonica del axioma sin los ids de sus nodos en blanco. */
	static String anonymousKey(ProjectOntology owner, OWLAxiom axiom) {
		return CanonicalAxioms.withoutBlankIds(owner.canonicalAxiom(axiom));
	}

	/**
	 * Cuantas veces aparece cada clave entre los axiomas con nodos en blanco de
	 * `side` que no estan, tal cual, del otro lado.
	 */
	private static Map<String, Integer> anonymousKeys(
			ProjectOntology owner, Set<OWLAxiom> side, Set<OWLAxiom> other) {
		Map<String, Integer> keys = new HashMap<>();
		for (OWLAxiom axiom : side) {
			if (!other.contains(axiom) && hasAnonymous(axiom)) {
				keys.merge(anonymousKey(owner, axiom), 1, Integer::sum);
			}
		}
		return keys;
	}

	/** Descuenta una aparicion de la clave; false si no quedaba ninguna. */
	private static boolean take(Map<String, Integer> keys, String key) {
		Integer count = keys.get(key);
		if (count == null || count == 0) {
			return false;
		}
		keys.put(key, count - 1);
		return true;
	}

	/**
	 * Si una declaracion que aparece de un solo lado es pura contabilidad.
	 *
	 * Lo es cuando algo mas nombra a la entidad en su ontologia
	 * (`isRedundantDeclaration`) **y** la entidad tambien existe del otro lado:
	 * ahi es el serializador escribiendola o no. Si del otro lado la entidad no
	 * existe, la declaracion es justo lo que dice que la entidad es nueva (o que
	 * se fue): una clase que agrego el enriquecimiento con su subclase y su
	 * etiqueta tiene que figurar como clase nueva, no solo como dos axiomas.
	 *
	 * @param axiom el axioma que esta de un solo lado.
	 * @param owner la ontologia donde esta.
	 * @param other la del otro lado.
	 */
	private static boolean isBookkeeping(OWLAxiom axiom, ProjectOntology owner, ProjectOntology other) {
		if (!owner.isRedundantDeclaration(axiom)) {
			return false;
		}
		OWLEntity entity = ((OWLDeclarationAxiom) axiom).getEntity();
		return other.mentionsEntity(entity);
	}

	/**
	 * Que cambio en la cabecera entre dos fotos de `ProjectOntology.headerRows`.
	 *
	 * La IRI y la version son una sola cada una, asi que cambiar de valor es
	 * una fila con los dos lados. Las anotaciones son un conjunto: entran y
	 * salen, y editar una queda como una baja y un alta, igual que editar un
	 * axioma. Juntar las dos en una fila "modificada" solo se puede cuando no
	 * hay ambiguedad, y ya se probo con los axiomas: la misma edicion daba a
	 * veces una fila y a veces cuatro, sin forma de saber por que.
	 *
	 * @param before la foto anterior.
	 * @param after la foto actual.
	 * @return una fila por cambio, con `kind`, `before` y `after`.
	 */
	static List<Map<String, String>> headerDiff(
			List<Map<String, String>> before, List<Map<String, String>> after) {
		List<Map<String, String>> rows = new ArrayList<>();

		for (String kind : new String[] {"ontology_iri", "version_iri"}) {
			String previous = singleValue(before, kind);
			String current = singleValue(after, kind);
			if (!previous.equals(current)) {
				rows.add(Rows.row("kind", kind, "before", previous, "after", current));
			}
		}

		// Las anotaciones y los imports son conjuntos: entran y salen.
		for (String kind : new String[] {"annotation", "import"}) {
			List<String> previous = valuesOf(before, kind);
			List<String> current = valuesOf(after, kind);

			for (String text : current) {
				if (!previous.contains(text)) {
					rows.add(Rows.row("kind", kind, "before", "", "after", text));
				}
			}
			for (String text : previous) {
				if (!current.contains(text)) {
					rows.add(Rows.row("kind", kind, "before", text, "after", ""));
				}
			}
		}

		// Un prefijo, en cambio, es un nombre con un valor: si el nombre sigue y
		// cambio a donde apunta, se modifico, y eso es una fila con los dos
		// lados. Sin ambiguedad posible, porque en un documento el nombre es
		// unico. Antes llegaba como una baja y un alta del mismo `:`, que en la
		// auditoria se leian como dos cambios distintos.
		Map<String, String> previousPrefixes = indexByName(valuesOf(before, "prefix"));
		Map<String, String> currentPrefixes = indexByName(valuesOf(after, "prefix"));
		for (Map.Entry<String, String> current : currentPrefixes.entrySet()) {
			String previous = previousPrefixes.get(current.getKey());
			if (previous == null) {
				rows.add(Rows.row("kind", "prefix", "before", "", "after", current.getValue()));
			} else if (!previous.equals(current.getValue())) {
				rows.add(Rows.row("kind", "prefix", "before", previous, "after", current.getValue()));
			}
		}
		for (Map.Entry<String, String> previous : previousPrefixes.entrySet()) {
			if (!currentPrefixes.containsKey(previous.getKey())) {
				rows.add(Rows.row("kind", "prefix", "before", previous.getValue(), "after", ""));
			}
		}

		return rows;
	}

	/**
	 * Las filas de prefijo indexadas por su nombre.
	 *
	 * Cada una es `"nombre: espacio"`, como la escribe `headerRows`.
	 */
	private static Map<String, String> indexByName(List<String> texts) {
		Map<String, String> byName = new LinkedHashMap<>();
		for (String text : texts) {
			int cut = text.indexOf(' ');
			byName.put(cut < 0 ? text : text.substring(0, cut), text);
		}
		return byName;
	}

	/** El valor de un dato que aparece una sola vez, o vacio si no esta. */
	private static String singleValue(List<Map<String, String>> rows, String kind) {
		List<String> found = valuesOf(rows, kind);
		return found.isEmpty() ? "" : found.get(0);
	}

	/** Los valores de todas las filas de ese tipo. */
	private static List<String> valuesOf(List<Map<String, String>> rows, String kind) {
		List<String> found = new ArrayList<>();
		for (Map<String, String> row : rows) {
			if (kind.equals(row.get("kind"))) {
				found.add(row.getOrDefault("value", ""));
			}
		}
		return found;
	}

	/** Arma la respuesta: cada lado descrito con la ontologia de la que salio. */
	private static String write(ProjectOntology current, ProjectOntology target,
			List<OWLAxiom> added, List<OWLAxiom> removed, int cap) {
		return write(current, target, added, removed, Map.of(),
				headerDiff(current.headerRows(), target.headerRows()), List.of(), cap);
	}

	/**
	 * El mismo payload mas los renombres, que no son axiomas sino substituciones.
	 *
	 * Viajan aparte y no mezclados con `added`/`removed` porque se aplican
	 * despues: primero las altas y las bajas, y recien entonces los renombres.
	 * Al reves, una entidad renombrada podria chocar con una que todavia no se
	 * quito.
	 */
	private static String write(ProjectOntology current, ProjectOntology target,
			List<OWLAxiom> added, List<OWLAxiom> removed,
			Map<String, String> renames, List<Map<String, String>> header,
			List<Map<String, Object>> groups, int cap) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("added_total", added.size());
		payload.put("removed_total", removed.size());
		payload.put("added", describe(target, added, cap));
		payload.put("removed", describe(current, removed, cap));
		payload.put("truncated", added.size() > cap || removed.size() > cap);

		List<Map<String, String>> renameRows = new ArrayList<>();
		for (Map.Entry<String, String> rename : renames.entrySet()) {
			// El tipo se pregunta a la IRI nueva: es donde esta la entidad
			// ahora, y renombrar no le cambia el tipo. Sin esto la auditoria
			// dejaba la columna "Entidad" vacia en cada renombre.
			renameRows.add(Rows.row(
					"old_iri", rename.getKey(),
					"new_iri", rename.getValue(),
					"kind", target.entityTypeAt(rename.getValue())));
		}
		payload.put("renames", renameRows);
		// La cabecera no son axiomas y por eso no entra en added/removed. Va
		// igual: se escribe en el archivo, asi que tiene que poder guardarse y
		// tiene que figurar en la auditoria.
		payload.put("header", header);
		// Que cambios de los de arriba fueron una sola operacion: un cambio de
		// espacio de nombres, una fusion. No reemplaza a las filas sueltas, que
		// son las que permiten volver atras; solo dice como agruparlas. Entre
		// dos archivos no hay operaciones que conocer, y va vacio.
		payload.put("groups", groups);

		try {
			return MAPPER.writeValueAsString(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/**
	 * Describe los primeros `cap` axiomas, en orden de lectura.
	 *
	 * Primero lo que define a las clases y despues el ruido, igual que el panel
	 * de axiomas: restaurar una ontologia entera mueve cientos de etiquetas y
	 * declaraciones, y si van mezcladas alfabeticamente lo unico que se ve son
	 * `rdfs:label`.
	 *
	 * Se ordenan los axiomas y no las filas ya armadas: renderizar mil para
	 * mostrar quinientas seria pagar por lo que se descarta. El desempate va por
	 * el texto porque los axiomas vienen en un `Set` que no promete ningun
	 * orden, y dos pedidos seguidos tienen que devolver lo mismo.
	 */
	private static List<Map<String, Object>> describe(
			ProjectOntology source, List<OWLAxiom> axioms, int cap) {
		List<OWLAxiom> sorted = new ArrayList<>(axioms);
		sorted.sort(Comparator.comparingInt(ProjectOntology::axiomRank)
				.thenComparing(Object::toString));

		List<Map<String, Object>> rows = new ArrayList<>();
		for (OWLAxiom axiom : sorted) {
			rows.add(source.describeAxiom(axiom));
			if (rows.size() >= cap) {
				break;
			}
		}

		return rows;
	}
}
