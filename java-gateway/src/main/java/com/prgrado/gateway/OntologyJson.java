package com.prgrado.gateway;

import static com.prgrado.gateway.Rows.row;
import static com.prgrado.gateway.Rows.sortRows;

import com.fasterxml.jackson.databind.ObjectMapper;

import org.semanticweb.owlapi.model.AxiomType;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLAnnotationAssertionAxiom;
import org.semanticweb.owlapi.model.OWLAnnotationValue;
import org.semanticweb.owlapi.model.OWLLiteral;
import org.semanticweb.owlapi.model.OWLClassAssertionAxiom;
import org.semanticweb.owlapi.model.OWLDataPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLNegativeObjectPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLNegativeDataPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLNamedIndividual;
import org.semanticweb.owlapi.model.OWLObjectPropertyAssertionAxiom;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.model.parameters.Imports;
import org.semanticweb.owlapi.reasoner.OWLReasoner;
import org.semanticweb.owlapi.vocab.OWLRDFVocabulary;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Arma en JSON las respuestas de lectura que Django reenvia al navegador.
 *
 * El motivo es de transporte, no de formato. py4j no transfiere colecciones:
 * devuelve un puntero al objeto Java y resuelve un elemento por llamada de red,
 * asi que materializar la estructura de una ontologia grande del lado de Python
 * costaba una llamada por fila (cientos de miles). Serializando aca, la
 * respuesta entera viaja en una sola.
 *
 * Las relaciones y aserciones salen como objetos con columnas nombradas (ver
 * Rows). Los get*PropertiesDetail siguen devolviendo filas "a||b||c" porque hay
 * tests de Java sobre ese formato, pero se desarman aca: ese separador no sale
 * de la JVM.
 *
 * Los metodos reciben el ProjectOntology y le piden los datos por sus metodos
 * publicos, en vez de recorrer la ontologia por su cuenta: el formato de cada
 * fila queda definido en un solo lugar. Se los llama desde metodos
 * `synchronized` de ProjectOntology, asi que el armado completo es atomico
 * respecto de las ediciones.
 */
final class OntologyJson {

	private static final ObjectMapper MAPPER = new ObjectMapper();

	/** Clase de utilidades: no se instancia. */
	private OntologyJson() {
	}

	/** Serializa a JSON, o devuelve el protocolo de error que Django ya entiende. */
	/** Serializa el payload. Package-private: lo usa `ProjectOntology`. */
	static String write(Object payload) {
		try {
			return MAPPER.writeValueAsString(payload);
		} catch (Exception exception) {
			return "ERROR:" + exception.getMessage();
		}
	}

	/** Cabecera del editor: IRI y catalogos de entidades. */
	static String summary(ProjectOntology project) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("iri", project.getOntologyIRI());
		payload.put("classes", project.getClasses());
		payload.put("object_properties", project.getObjectProperties());
		payload.put("individuals", project.getIndividuals());
		payload.put("data_properties", project.getDataProperties());
		return write(payload);
	}

	/**
	 * Nucleo: lo que el editor necesita siempre, con los nombres en el modo de
	 * quien mira.
	 *
	 * El arbol de clases y los selectores de clase aparecen en todas las
	 * pestanias, asi que esto se carga al entrar y no se pide de nuevo mientras
	 * la revision no cambie.
	 *
	 * Los nombres se resuelven aca y no en el cliente: mandar todas las
	 * anotaciones de las 38.092 clases de go-basic multiplicaria una seccion que
	 * ya pesa 10,44 MB.
	 *
	 * @param rendering como nombra quien mira.
	 */
	static String core(ProjectOntology project, EntityRendering rendering) {
		OWLOntology ontology = project.ontology();

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", project.getRevision());
		// La revision vuelve a empezar en cada recarga: con el epoch, quien guarda
		// esta respuesta distingue la 3 de antes de soltar el proyecto de la 3 de despues.
		payload.put("epoch", project.epoch());
		payload.put("iri", project.getOntologyIRI());
		payload.put("ontology_label", rendering.ontologyLabel());
		payload.put("entity_iri_start", project.getEntityIriStart());

		if (ontology == null) {
			payload.put("classes", Collections.emptyList());
			payload.put("class_labels", Collections.emptyMap());
			payload.put("deprecated_classes", 0);
			payload.put("subclass_relations", Collections.emptyList());
			payload.put("imported_entities", Collections.emptyList());
			return write(payload);
		}

		Set<String> deprecated = new HashSet<>();
		List<String> classes = new ArrayList<>();

		for (String iri : project.getClasses()) {
			boolean isDeprecated = false;
			for (OWLAnnotationAssertionAxiom axiom
					: ProjectOntology.annotationsInClosure(ontology, IRI.create(iri))) {
				if (axiom.isDeprecatedIRIAssertion()) {
					isDeprecated = true;
					break;
				}
			}
			if (isDeprecated) {
				deprecated.add(iri);
			} else {
				classes.add(iri);
			}
		}
		Map<String, String> labels = rendering.namesOf(classes);

		// Las obsoletas quedan fuera del arbol, como hace Protege. Sin esto una
		// ontologia como GO muestra ~14.000 raices bajo owl:Thing —las obsoletas
		// no tienen superclase— en vez de las tres reales, y el arbol se redibuja
		// entero en cada clic.
		List<Map<String, String>> relations = new ArrayList<>();
		Set<String> seen = new HashSet<>();
		for (Map<String, String> row : project.getSubClassRelations()) {
			if (!deprecated.contains(row.get("sub")) && !deprecated.contains(row.get("super"))) {
				seen.add(row.get("sub") + " " + row.get("super"));
				Map<String, String> withOrigin = new LinkedHashMap<>(row);
				withOrigin.put("origin", "asserted");
				relations.add(withOrigin);
			}
		}

		// La herencia que vive adentro de una equivalencia o de un `and`. Sin
		// esto una clase definida como `MeatyPizza EquivalentTo Pizza and (...)`
		// no cuelga de Pizza sino de owl:Thing, porque no hay ningun SubClassOf
		// que lo diga.
		//
		// El par que ya vino asertado no se repite: cuando estan el axioma suelto
		// y la equivalencia, es una sola relacion y el arbol la dibujaria dos
		// veces. Gana el asertado, que es el que tiene un axioma detras.
		for (Map<String, String> row : project.getDerivedSubClassRelations()) {
			if (deprecated.contains(row.get("sub")) || deprecated.contains(row.get("super"))) {
				continue;
			}
			if (seen.add(row.get("sub") + " " + row.get("super"))) {
				relations.add(row);
			}
		}

		payload.put("classes", classes);
		// El nombre de cada clase en el modo de quien mira, solo de las que no se
		// llaman como el final de su IRI: la interfaz cae a ese por su cuenta.
		// En GO, con etiquetas, "molecular_function" en vez de "GO_0003674".
		payload.put("class_labels", labels);
		payload.put("deprecated_classes", deprecated.size());
		payload.put("subclass_relations", relations);
		// Lo que viene de un import, de cualquier tipo: se muestra pero no se
		// ofrece renombrarlo ni borrarlo, porque vive en otro archivo.
		payload.put("imported_entities", new ArrayList<>(project.importedEntityIris()));
		return write(payload);
	}

	/**
	 * Pestania de individuos: solo el listado.
	 *
	 * Las aserciones de cada individuo salen de individualDetails cuando se lo
	 * selecciona. Antes viajaban todas las de la ontologia para que el cliente
	 * armara un indice y usara una sola entrada por vez.
	 */
	static String individuals(ProjectOntology project, EntityRendering rendering) {
		List<String> individuals = project.getIndividuals();

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", project.getRevision());
		// La revision vuelve a empezar en cada recarga: con el epoch, quien guarda
		// esta respuesta distingue la 3 de antes de soltar el proyecto de la 3 de despues.
		payload.put("epoch", project.epoch());
		payload.put("individuals", individuals);
		// Sin esto el editor los nombraba siempre por el final de la IRI, sin
		// importar el modo elegido: en una ontologia OBO la pantalla mostraba el
		// nombre de las clases y el codigo de los individuos, uno al lado del otro.
		payload.put("individual_labels", rendering.namesOf(individuals));
		return write(payload);
	}

	/**
	 * Pestania de propiedades: los dos listados y los rangos de las de datos.
	 *
	 * El rango viaja para todas porque el formulario de agregar un valor lo
	 * necesita antes de elegir la propiedad. Dominio y caracteristicas no: eso
	 * es del panel de detalle, que se pide por propiedad.
	 */
	static String properties(ProjectOntology project, EntityRendering rendering) {
		List<String> objectProperties = new ArrayList<>(project.getObjectProperties());
		Collections.sort(objectProperties);

		List<String> dataProperties = new ArrayList<>();
		Map<String, String> dataRanges = new LinkedHashMap<>();
		for (String row : project.getDataPropertiesDetail()) {
			String[] parts = splitRow(row, 4);
			if (parts == null) {
				continue;
			}
			dataProperties.add(parts[0]);
			// El rango solo se informa si existe, como hacia Django.
			if (!parts[2].isEmpty()) {
				dataRanges.put(parts[0], parts[2]);
			}
		}
		// Ordenado por IRI y no por la fila entera: getDataPropertiesDetail ordena
		// "iri||dominio||rango||caracs", y cuando una IRI es prefijo de otra eso no
		// coincide con ordenar las IRIs sueltas ("|" es 124, mayor que casi
		// cualquier caracter de una IRI). El editor las lista en el orden en que
		// llegan, asi que tiene que ser el mismo de getDataProperties().
		Collections.sort(dataProperties);

		// Las de anotacion tambien son propiedades: el explorador las muestra
		// como tercer tipo, con su jerarquia, como en Protege.
		List<String> annotationProperties = project.getAnnotationProperties();

		List<String> datatypes = project.getDatatypes();

		List<String> all = new ArrayList<>(objectProperties);
		all.addAll(dataProperties);
		all.addAll(annotationProperties);
		// Los tipos de datos tambien se nombran: con prefijo, `xsd:integer` y no
		// "integer", igual que las clases al lado.
		all.addAll(datatypes);

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", project.getRevision());
		// La revision vuelve a empezar en cada recarga: con el epoch, quien guarda
		// esta respuesta distingue la 3 de antes de soltar el proyecto de la 3 de despues.
		payload.put("epoch", project.epoch());
		payload.put("object_properties", objectProperties);
		payload.put("data_properties", dataProperties);
		payload.put("annotation_properties", annotationProperties);
		// Los tipos de datos viajan con las propiedades: son el rango de las de
		// datos y el tipo de un valor, y los propios hay que poder elegirlos.
		payload.put("datatypes", datatypes);
		payload.put("data_property_ranges", dataRanges);
		// La jerarquia, para que el explorador cuelgue cada propiedad de la
		// suya en vez de listarlas todas al mismo nivel. Las dos clases de
		// propiedad en la misma lista: el explorador muestra una por vez y
		// filtra por la que este mirando.
		List<Map<String, String>> hierarchy = new ArrayList<>();
		for (String row : project.getSubObjectPropertyRelations()) {
			addRelation(hierarchy, row);
		}
		for (String row : project.getSubDataPropertyRelations()) {
			addRelation(hierarchy, row);
		}
		for (String row : project.getSubAnnotationPropertyRelations()) {
			addRelation(hierarchy, row);
		}
		payload.put("subproperty_relations", hierarchy);
		// Un solo mapa para los dos listados: el editor nombra una propiedad sin
		// saber de que tipo es —un combo mezcla, un axioma tambien—, asi que
		// separarlos obligaria a buscar en dos lados en cada nombre.
		payload.put("property_labels", rendering.namesOf(all));
		return write(payload);
	}

	/** Pasa una fila `sub||super` del gateway a una con sus columnas nombradas. */
	private static void addRelation(List<Map<String, String>> rows, String row) {
		String[] parts = splitRow(row, 2);
		if (parts != null) {
			rows.add(Rows.row("sub", parts[0], "super", parts[1]));
		}
	}

	/**
	 * Pestania de anotaciones: una pagina de las que coinciden con la busqueda.
	 *
	 * Devolverlas todas no escala. Medido sobre go-basic: 78 MB de JSON y 2,15 s
	 * solo en armarlo, para una pantalla que muestra un par de cientos de filas.
	 * Filtrar y cortar aca evita construir y serializar el resto.
	 *
	 * La busqueda compara contra el nombre local del sujeto y de la propiedad, y
	 * contra el valor entero, sin distinguir mayusculas.
	 *
	 * @param query texto a buscar; vacio trae todas.
	 * @param limit cuantas filas devolver como maximo.
	 * @param offset desde cual empezar.
	 */
	static String annotations(ProjectOntology project, String query, int limit, int offset) {
		int start = Math.max(offset, 0);
		int count = Math.max(limit, 0);

		// El filtro lo aplica ProjectOntology durante el recorrido de los
		// axiomas: armar medio millon de filas para descartar casi todas costaba
		// mas que la busqueda entera.
		List<Map<String, String>> matches = project.getAnnotationAssertions(query);

		// El total cuenta todas las coincidencias, no solo las devueltas: la
		// pantalla dice "mostrando N de M".
		int total = matches.size();
		List<Map<String, String>> page = matches.subList(
				Math.min(start, total), Math.min(start + count, total));

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", project.getRevision());
		// La revision vuelve a empezar en cada recarga: con el epoch, quien guarda
		// esta respuesta distingue la 3 de antes de soltar el proyecto de la 3 de despues.
		payload.put("epoch", project.epoch());
		payload.put("annotation_assertions", page);
		payload.put("total", total);
		payload.put("offset", start);
		payload.put("limit", count);
		return write(payload);
	}

	/**
	 * Pestania de axiomas (Logica): una pagina de los que coinciden con la
	 * busqueda y la categoria.
	 *
	 * Mismo criterio que `annotations`: el filtro y el corte los hace
	 * ProjectOntology mientras recorre `ontology.getAxioms()`, para no
	 * construir ni serializar las entradas que la pantalla no va a mostrar.
	 *
	 * `query` compara contra el tipo de axioma y contra sus dos
	 * representaciones (logica y Manchester), sin distinguir mayusculas.
	 * `category` es una igualdad exacta (class/objectProperty/dataProperty/
	 * individual/other); vacia o "all" no filtra.
	 *
	 * @param query texto a buscar; vacio trae todos.
	 * @param category categoria exacta; vacia o "all" trae todas.
	 * @param limit cuantos devolver como maximo.
	 * @param offset desde cual empezar.
	 */
	static String axioms(ProjectOntology project, String query, String category,
			EntityRendering rendering, int limit, int offset) {
		return axiomPage(project, project.getAxiomEntries(query, category, rendering), limit, offset);
	}

	/**
	 * Una pagina de filas de la pestania de axiomas, ya filtradas y ordenadas.
	 *
	 * @param project el proyecto, por su revision.
	 * @param matches todas las filas que coinciden.
	 * @param limit el tamanio de la pagina.
	 * @param offset desde donde.
	 * @return `{revision, axioms, total, offset, limit}`.
	 */
	static String axiomPage(ProjectOntology project, List<Map<String, Object>> matches, int limit, int offset) {
		int start = Math.max(offset, 0);
		int count = Math.max(limit, 0);

		// El total cuenta todas las coincidencias, no solo las devueltas: la
		// pantalla dice "mostrando N de M", igual que en anotaciones.
		int total = matches.size();
		List<Map<String, Object>> page = matches.subList(
				Math.min(start, total), Math.min(start + count, total));

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", project.getRevision());
		// La revision vuelve a empezar en cada recarga: con el epoch, quien guarda
		// esta respuesta distingue la 3 de antes de soltar el proyecto de la 3 de despues.
		payload.put("epoch", project.epoch());
		payload.put("axioms", page);
		payload.put("total", total);
		payload.put("offset", start);
		payload.put("limit", count);
		return write(payload);
	}

	/**
	 * Detalle de una clase.
	 *
	 * Las anotaciones salen del indice por IRI de la OWL API. Antes Django se
	 * traia TODAS las de la ontologia y filtraba en Python, que sobre go-basic
	 * son cientos de miles de filas para quedarse con un punado.
	 */
	static String classDetails(ProjectOntology project, String classIRI) {
		return classDetails(project, classIRI, null);
	}

	/** Con usuario: si tiene el razonador prendido, suma lo que deduce. */
	static String classDetails(ProjectOntology project, String classIRI, String user) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("iri", classIRI);
		payload.put("superclasses", project.getSuperclassesOf(classIRI));
		payload.put("imported_superclasses", project.getImportedSuperclassesOf(classIRI));
		payload.put("subclasses", project.getSubclassesOf(classIRI));
		payload.put("individuals", project.getIndividualsOfClass(classIRI));
		payload.put("annotations", annotationsFor(project.ontology(), classIRI));

		// Lo que define a la clase, que casi nunca se puede decir con dos nombres:
		// `Pizza and (hasTopping some MeatTopping)` no entra en un chip de "Clases
		// padre". Va en el detalle y no en la estructura porque es por clase y se
		// pide al hacer clic; mandarlo para todas seria la ontologia entera.
		payload.putAll(project.getClassDescription(classIRI));
		OWLReasoner reasoner = project.usableReasoner(user);
		if (reasoner != null) {
			OWLOntology ontology = project.ontology();
			Map<String, Object> inferred = new LinkedHashMap<>();
			inferred.put("equivalent_classes", known(ontology, project.getInferredEquivalentClasses(reasoner, classIRI)));
			inferred.put("superclasses", known(ontology, project.getInferredSuperclasses(reasoner, classIRI)));
			inferred.put("subclasses", known(ontology, project.getInferredSubclasses(reasoner, classIRI)));
			inferred.put("individuals", known(ontology, project.getInferredIndividualsOfClass(reasoner, classIRI)));
			payload.put("inferred", inferred);
			payload.put("inferred_stale", project.isReasonerStale(user));
		}
		return write(payload);
	}

	/**
	 * Las IRIs que la ontologia todavia conoce.
	 *
	 * Lo que dice un razonador viejo puede nombrar algo que despues se borro o
	 * se renombro: eso no se muestra, no hay nada a que llevar al usuario.
	 */
	private static List<String> known(OWLOntology ontology, List<String> iris) {
		List<String> result = new ArrayList<>(iris.size());
		for (String iri : iris) {
			if (isKnown(ontology, iri)) {
				result.add(iri);
			}
		}
		return result;
	}

	/** Si la ontologia conoce la IRI. owl:Thing y owl:Nothing existen siempre. */
	private static boolean isKnown(OWLOntology ontology, String iri) {
		return iri.equals(OWLRDFVocabulary.OWL_THING.getIRI().toString())
				|| iri.equals(OWLRDFVocabulary.OWL_NOTHING.getIRI().toString())
				|| ontology.containsEntityInSignature(IRI.create(iri), Imports.INCLUDED);
	}

	/** Las filas cuyas IRIs, en las columnas dadas, la ontologia todavia conoce. */
	private static List<Map<String, String>> knownRows(
			OWLOntology ontology, List<Map<String, String>> rows, String... keys) {
		List<Map<String, String>> result = new ArrayList<>(rows.size());
		for (Map<String, String> row : rows) {
			boolean all = true;
			for (String key : keys) {
				if (!isKnown(ontology, row.get(key))) {
					all = false;
					break;
				}
			}
			if (all) {
				result.add(row);
			}
		}
		return result;
	}

	/**
	 * Detalle de un tipo de dato: sus anotaciones y sus definiciones.
	 *
	 * Uno de XSD o de OWL viene marcado como `builtin`: lo define el estandar,
	 * y el panel no ofrece editarlo.
	 */
	static String datatypeDetails(ProjectOntology project, String datatypeIRI) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("iri", datatypeIRI);
		payload.put("builtin", org.semanticweb.owlapi.vocab.OWL2Datatype.isBuiltIn(IRI.create(datatypeIRI))
				|| datatypeIRI.startsWith("http://www.w3.org/2001/XMLSchema#"));
		payload.put("annotations", annotationsFor(project.ontology(), datatypeIRI));
		payload.put("definitions", project.getDatatypeDefinitions(datatypeIRI));
		return write(payload);
	}

	/** Detalle de una propiedad; `kind` es "data" u "object". */
	static String propertyDetails(ProjectOntology project, String propertyIRI, String kind) {
		return propertyDetails(project, propertyIRI, kind, null);
	}

	static String propertyDetails(ProjectOntology project, String propertyIRI, String kind, String user) {
		boolean isData = "data".equals(kind);
		boolean isAnnotation = "annotation".equals(kind);

		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("iri", propertyIRI);
		payload.put("kind", isAnnotation ? "annotation" : isData ? "data" : "object");
		// Todos y no el primero: una propiedad puede declarar varios dominios y
		// varios rangos, y valen todos a la vez. El panel mostraba uno solo y
		// escondia el resto sin decirlo.
		payload.put("domains", project.getPropertyDomains(propertyIRI, kind));
		payload.put("ranges", project.getPropertyRanges(propertyIRI, kind));
		// Las mismas secciones que Protege muestra en la descripcion de una
		// propiedad. Los axiomas ya se escribian desde la pestania de axiomas;
		// faltaba verlos donde se esta mirando la propiedad.
		payload.put("super_properties",
				project.getPropertyRelations(propertyIRI, kind, "super"));
		payload.put("equivalent_properties",
				project.getPropertyRelations(propertyIRI, kind, "equivalent"));
		payload.put("inverse_properties",
				project.getPropertyRelations(propertyIRI, kind, "inverse"));
		payload.put("disjoint_properties",
				project.getPropertyRelations(propertyIRI, kind, "disjoint"));
		// Solo las de objeto: en OWL 2 no hay cadenas de propiedades de datos.
		payload.put("property_chains", isData || isAnnotation
				? Collections.emptyList()
				: project.getPropertyChains(propertyIRI));
		payload.put("characteristics", isAnnotation
				? Collections.emptyList()
				: isData
				? project.getDataPropertyCharacteristics(propertyIRI)
				: project.getObjectPropertyCharacteristics(propertyIRI));
		payload.put("annotations", annotationsFor(project.ontology(), propertyIRI));
		// Las anotaciones hechas con una de anotacion estan en "Usos": en OBO
		// son decenas de miles, y no van en el panel.
		payload.put("assertions", isAnnotation
				? Collections.emptyList()
				: assertionsForProperty(project.ontology(), propertyIRI, isData));
		// Una de anotacion no tiene semantica: el razonador no dice nada de ella.
		OWLReasoner reasoner = isAnnotation ? null : project.usableReasoner(user);
		if (reasoner != null) {
			OWLOntology ontology = project.ontology();
			Map<String, Object> inferred = new LinkedHashMap<>();
			if (isData) {
				inferred.put("equivalent_properties",
						known(ontology, project.getInferredEquivalentDataProperties(reasoner, propertyIRI)));
				inferred.put("superproperties",
						known(ontology, project.getInferredSuperDataProperties(reasoner, propertyIRI)));
				inferred.put("domains", known(ontology, project.getInferredDataPropertyDomains(reasoner, propertyIRI)));
				// Sin "rangos": ver el comentario de
				// ProjectOntology.getInferredDataPropertyDomains.
			} else {
				inferred.put("equivalent_properties",
						known(ontology, project.getInferredEquivalentObjectProperties(reasoner, propertyIRI)));
				inferred.put("superproperties",
						known(ontology, project.getInferredSuperObjectProperties(reasoner, propertyIRI)));
				inferred.put("domains", known(ontology, project.getInferredObjectPropertyDomains(reasoner, propertyIRI)));
				inferred.put("ranges", known(ontology, project.getInferredObjectPropertyRanges(reasoner, propertyIRI)));
				inferred.put("inverse_properties",
						known(ontology, project.getInferredInverseObjectProperties(reasoner, propertyIRI)));
			}
			payload.put("inferred", inferred);
			payload.put("inferred_stale", project.isReasonerStale(user));
		}
		return write(payload);
	}

	/**
	 * Detalle de un individuo.
	 *
	 * Los cuatro bloques salen de indices de la OWL API. Era el peor caso del
	 * codigo anterior: cuatro recorridos completos de la ontologia por cada clic.
	 */
	static String individualDetails(ProjectOntology project, String individualIRI) {
		return individualDetails(project, individualIRI, null);
	}

	static String individualDetails(ProjectOntology project, String individualIRI, String user) {
		OWLOntology ontology = project.ontology();
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("iri", individualIRI);

		List<String> classes = new ArrayList<>();
		List<String> importedClasses = new ArrayList<>();
		List<Map<String, String>> objectAssertions = new ArrayList<>();
		List<Map<String, String>> dataAssertions = new ArrayList<>();
		List<Map<String, String>> negativeObjectAssertions = new ArrayList<>();
		List<Map<String, String>> negativeDataAssertions = new ArrayList<>();

		if (ontology != null && individualIRI != null && !individualIRI.isEmpty()) {
			OWLNamedIndividual individual = ontology.getOWLOntologyManager()
					.getOWLDataFactory().getOWLNamedIndividual(IRI.create(individualIRI));

			for (OWLClassAssertionAxiom axiom : ProjectOntology.inClosure(ontology, member -> member.getClassAssertionAxioms(individual))) {
				if (!axiom.getClassExpression().isAnonymous()) {
					String classIri = axiom.getClassExpression().asOWLClass().getIRI().toString();
					classes.add(classIri);
					if (!ontology.containsAxiom(axiom)) {
						importedClasses.add(classIri);
					}
				}
			}
			for (OWLObjectPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getObjectPropertyAssertionAxioms(individual))) {
				if (axiom.getObject().isNamed() && !axiom.getProperty().isAnonymous()) {
					Map<String, String> row = row(
							"subject", individualIRI,
							"property", axiom.getProperty().asOWLObjectProperty().getIRI().toString(),
							"object", axiom.getObject().asOWLNamedIndividual().getIRI().toString());
					row.put("imported", Boolean.toString(!ontology.containsAxiom(axiom)));
					objectAssertions.add(row);
				}
			}
			for (OWLDataPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getDataPropertyAssertionAxioms(individual))) {
				if (!axiom.getProperty().isAnonymous()) {
					Map<String, String> row = row(
							"individual", individualIRI,
							"property", axiom.getProperty().asOWLDataProperty().getIRI().toString(),
							"value", axiom.getObject().getLiteral(),
							"datatype", axiom.getObject().getDatatype().getIRI().toString(),
							"lang", axiom.getObject().getLang());
					row.put("imported", Boolean.toString(!ontology.containsAxiom(axiom)));
					dataAssertions.add(row);
				}
			}
			// Lo que se afirma que NO pasa: que esta pizza no tiene tal cobertura,
			// o que no tiene tantas calorias. Misma forma que las positivas, asi
			// la pantalla las dibuja con el mismo codigo.
			for (OWLNegativeObjectPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getNegativeObjectPropertyAssertionAxioms(individual))) {
				if (axiom.getObject().isNamed() && !axiom.getProperty().isAnonymous()) {
					Map<String, String> row = row(
							"subject", individualIRI,
							"property", axiom.getProperty().asOWLObjectProperty().getIRI().toString(),
							"object", axiom.getObject().asOWLNamedIndividual().getIRI().toString());
					row.put("imported", Boolean.toString(!ontology.containsAxiom(axiom)));
					negativeObjectAssertions.add(row);
				}
			}
			for (OWLNegativeDataPropertyAssertionAxiom axiom
					: ProjectOntology.inClosure(ontology, member -> member.getNegativeDataPropertyAssertionAxioms(individual))) {
				if (!axiom.getProperty().isAnonymous()) {
					Map<String, String> row = row(
							"individual", individualIRI,
							"property", axiom.getProperty().asOWLDataProperty().getIRI().toString(),
							"value", axiom.getObject().getLiteral(),
							"datatype", axiom.getObject().getDatatype().getIRI().toString(),
							"lang", axiom.getObject().getLang());
					row.put("imported", Boolean.toString(!ontology.containsAxiom(axiom)));
					negativeDataAssertions.add(row);
				}
			}
		}

		Collections.sort(classes);
		sortRows(objectAssertions, "subject", "property", "object");
		sortRows(dataAssertions, "individual", "property", "value");
		sortRows(negativeObjectAssertions, "subject", "property", "object");
		sortRows(negativeDataAssertions, "individual", "property", "value");

		payload.put("classes", classes);
		payload.put("imported_classes", importedClasses);
		payload.put("object_property_assertions", objectAssertions);
		payload.put("data_property_assertions", dataAssertions);
		payload.put("negative_object_property_assertions", negativeObjectAssertions);
		payload.put("negative_data_property_assertions", negativeDataAssertions);
		payload.put("same_as", project.getIndividualRelations(individualIRI, "same"));
		payload.put("different_from", project.getIndividualRelations(individualIRI, "different"));
		payload.put("annotations", annotationsFor(ontology, individualIRI));
		OWLReasoner reasoner = project.usableReasoner(user);
		if (reasoner != null) {
			Map<String, Object> inferred = new LinkedHashMap<>();
			inferred.put("types", known(ontology, project.getInferredTypes(reasoner, individualIRI)));
			inferred.put("same_individuals",
					known(ontology, project.getInferredSameIndividuals(reasoner, individualIRI)));
			inferred.put("object_property_assertions", knownRows(ontology,
					project.getInferredObjectPropertyAssertions(reasoner, individualIRI), "property", "object"));
			inferred.put("data_property_assertions", knownRows(ontology,
					project.getInferredDataPropertyAssertions(reasoner, individualIRI), "property"));
			payload.put("inferred", inferred);
			payload.put("inferred_stale", project.isReasonerStale(user));
		}
		return write(payload);
	}

	/**
	 * El razonador de un usuario: si lo tiene prendido, cual, y que se sabe.
	 *
	 * No incluye clases insatisfacibles ni ninguna otra inferencia: eso se pide
	 * aparte, a demanda (ver `unsatisfiableClasses` e `inferredHierarchy`), para
	 * que prenderlo siga siendo la operacion minima.
	 *
	 * `stale` dice que lo calculado es de antes de la ultima edicion (o que no
	 * hay nada calculado: `has_results` en false); `reasoner_revision` es la
	 * revision de la foto, con la que el cliente sabe si tiene que volver a
	 * pedir lo inferido. `users` cuenta a todos los que comparten la corrida.
	 */
	static String reasonerStatus(ProjectOntology project, String user) {
		ReasonerRun run = project.reasonerRunOf(user);
		long revision = project.getRevision();
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("revision", revision);
		payload.put("reasoner_active", run != null);
		// Cual razonador quedo prendido, para que el cliente muestre el que
		// realmente corre y no el que creyo haber pedido. Null si esta apagado.
		payload.put("reasoner_id", run != null ? run.type().id() : null);
		payload.put("consistent", run == null || !run.inconsistent());
		payload.put("has_results", run != null && run.hasResults());
		payload.put("stale", run != null && run.stale(revision));
		payload.put("reasoner_revision", run != null && run.hasResults() ? run.revision() : null);
		payload.put("users", run != null ? run.users().size() : 0);
		return write(payload);
	}

	/**
	 * Lo que responde `joinReasonerJson` cuando nadie tiene prendido ese tipo:
	 * no hay a que sumarse. El nombre es para el mensaje que arma Django.
	 */
	static String reasonerNotRunning(ReasonerType type) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("joined", false);
		payload.put("reasoner_name", type.displayName());
		return write(payload);
	}

	/**
	 * Los razonadores que el editor puede activar, para armar el selector.
	 *
	 * Sale de ReasonerType, unica fuente de verdad: sumar un razonador no
	 * exige tocar el frontend. `complete` en false marca los que no
	 * implementan toda la interfaz OWLReasoner (ver TolerantReasoner).
	 */
	static String availableReasoners() {
		List<Map<String, Object>> reasoners = new ArrayList<>();
		for (ReasonerType type : ReasonerType.values()) {
			Map<String, Object> item = new LinkedHashMap<>();
			item.put("id", type.id());
			item.put("name", type.displayName());
			item.put("version", type.version());
			item.put("description", type.description());
			item.put("complete", type.isComplete());
			reasoners.add(item);
		}
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("default", ReasonerType.DEFAULT.id());
		payload.put("reasoners", reasoners);
		return write(payload);
	}

	// Método auxiliar para verificar si una clase concreta está obsoleta
	private static boolean isClassDeprecated(OWLOntology ontology, String classIRI) {
		if (ontology == null || classIRI == null) {
			return false;
		}
		for (OWLAnnotationAssertionAxiom axiom : ontology.getAnnotationAssertionAxioms(IRI.create(classIRI))) {
			if (axiom.isDeprecatedIRIAssertion()) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Clases insatisfacibles (equivalentes a owl:Nothing) de toda la
	 * ontologia, para que el frontend las resalte donde aparezcan en el
	 * arbol. Es la unica consulta de este archivo que recorre la ontologia
	 * entera en vez de una sola entidad: a diferencia de la jerarquia o el
	 * detalle de una entidad, esta lista no tiene una forma "por nodo"
	 * razonable, y se pide aparte (nunca en la activacion) precisamente
	 * porque calcularla fuerza la clasificacion completa.
	 */
	static String unsatisfiableClasses(ProjectOntology project, String user) {
		OWLReasoner reasoner = project.usableReasoner(user);
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("reasoner_usable", reasoner != null);
		payload.put("unsatisfiable_classes", reasoner == null
				? Collections.emptyList()
				: known(project.ontology(), project.getUnsatisfiableClassesList(reasoner)));
		return write(payload);
	}

	/**
	 * Jerarquia de clases inferida COMPLETA, en el mismo formato
	 * `subclass_relations` que usa `core()` para la asertada. Se pide una
	 * unica vez al abrir la vista "Jerarquia Inferida" y el cliente arma el
	 * arbol entero de entrada, en vez de pedir los hijos de cada nodo a
	 * medida que se expande.
	 *
	 * Las obsoletas quedan afuera igual que en la asertada (ver el
	 * comentario de `core`): de lo contrario, cualquier clase obsoleta que el
	 * razonador siga viendo como subclase de otra aparece en un arbol que se
	 * supone que ya las filtra.
	 */
	static String inferredHierarchy(ProjectOntology project, String user) {
		OWLOntology ontology = project.ontology();
		OWLReasoner reasoner = project.usableReasoner(user);
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("reasoner_usable", reasoner != null);

		if (reasoner == null || ontology == null) {
			payload.put("subclass_relations", Collections.emptyList());
			return write(payload);
		}

		List<Map<String, String>> relations = new ArrayList<>();
		for (Map<String, String> row : knownRows(ontology,
				project.getInferredSubClassRelations(reasoner), "sub", "super")) {
			if (!isClassDeprecated(ontology, row.get("sub")) && !isClassDeprecated(ontology, row.get("super"))) {
				relations.add(row);
			}
		}

		payload.put("subclass_relations", relations);
		payload.put("stale", project.isReasonerStale(user));
		return write(payload);
	}

	/**
	 * Axiomas inferidos por el razonador que todavia no estan asertados, en
	 * el mismo formato que usa `axioms()` para cada entrada (typeId,
	 * category, editor, logic, manchester, fields). Se pide una unica vez al
	 * abrir la pestania "Axiomas" con el razonador activo, igual criterio que
	 * `inferredHierarchy`.
	 */
	static String inferredAxioms(ProjectOntology project, String user) {
		OWLReasoner reasoner = project.usableReasoner(user);
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("reasoner_usable", reasoner != null);
		payload.put("axioms", reasoner != null
				? project.getInferredAxiomEntries(reasoner, null, null)
				: Collections.emptyList());
		payload.put("stale", project.isReasonerStale(user));
		return write(payload);
	}

	/**
	 * Explicacion de la inconsistencia: un subconjunto minimal de axiomas
	 * responsable, en Sintaxis Manchester. `applicable` es false (y la lista
	 * vacia) si el usuario no tiene el razonador prendido, la ontologia es
	 * consistente, o lo calculado es viejo: la explicacion se busca sobre la
	 * ontologia de ahora, y con un resultado viejo podria no haber nada que
	 * explicar.
	 *
	 * @param applicable si habia algo que explicar.
	 * @param stale si lo calculado por el razonador, o la ontologia mientras se
	 *     buscaba, cambio.
	 * @param complete si la busqueda termino con todas sus pruebas; si no, el
	 *     conjunto es responsable pero puede sobrar algun axioma.
	 * @param justification los axiomas, cada uno con `axiom` e `imported`.
	 * @return el JSON.
	 */
	static String explanation(boolean applicable, boolean stale, boolean complete,
			List<Map<String, Object>> justification) {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("applicable", applicable);
		payload.put("stale", stale);
		payload.put("busy", false);
		// Inconsistente pero sin conjunto: el razonador fallo, o no llego a
		// tiempo, al probar las ontologias de descarte. No es lo mismo que "no
		// hay nada que explicar".
		payload.put("failed", applicable && !stale && justification.isEmpty());
		payload.put("complete", complete);
		payload.put("justification", justification);
		return write(payload);
	}

	/**
	 * Que ya hay una busqueda de explicacion corriendo en el proyecto.
	 *
	 * @return el JSON, con `busy` en true y sin axiomas.
	 */
	static String explanationBusy() {
		Map<String, Object> payload = new LinkedHashMap<>();
		payload.put("applicable", true);
		payload.put("stale", false);
		payload.put("busy", true);
		payload.put("failed", false);
		payload.put("complete", false);
		payload.put("justification", List.of());
		return write(payload);
	}

	// ------------------------------------------------------------------
	// Auxiliares
	// ------------------------------------------------------------------

	/**
	 * La fila de una anotacion, con el literal descompuesto en sus tres partes.
	 *
	 * `value` es el TEXTO del literal, no su serializacion. `toString()` devuelve
	 * "Mapa"@pt -con comillas y etiqueta- y, como al escribir se crea un literal
	 * cuyo texto es lo que se recibe, cada ida y vuelta metia el literal anterior
	 * adentro de uno nuevo. El idioma y el tipo viajan aparte porque son parte de
	 * la identidad del axioma: sin ellos no se lo puede volver a encontrar para
	 * quitarlo.
	 *
	 * Una anotacion puede apuntar a una IRI o a un nodo anonimo en vez de a un
	 * literal. Esos viajan con `datatype` vacio, que es la marca de "no es un
	 * literal": no se pueden rearmar y la pantalla no ofrece editarlos.
	 */
	static Map<String, String> annotationRow(String subject, String property,
			OWLAnnotationValue raw) {
		String value;
		String lang = "";
		String datatype = "";

		if (raw.isLiteral()) {
			OWLLiteral literal = raw.asLiteral().get();
			value = literal.getLiteral();
			lang = literal.getLang();
			datatype = literal.getDatatype().getIRI().toString();
		} else {
			value = raw.toString();
		}

		return row(
				"subject", subject,
				"property", property,
				"value", value,
				"lang", lang,
				"datatype", datatype);
	}

	/** Anotaciones cuyo sujeto es la IRI dada, en el formato sujeto||propiedad||valor. */
	private static List<Map<String, String>> annotationsFor(OWLOntology ontology, String subjectIRI) {
		List<Map<String, String>> result = new ArrayList<>();
		if (ontology == null || subjectIRI == null || subjectIRI.isEmpty()) {
			return result;
		}

		for (OWLAnnotationAssertionAxiom axiom
				: ProjectOntology.annotationsInClosure(ontology, IRI.create(subjectIRI))) {
			// Por el helper y no a mano: estos paneles tambien ofrecen quitar la
			// anotacion, y con el literal serializado el axioma no se encuentra.
			Map<String, String> row = annotationRow(
					axiom.getSubject().toString(),
					axiom.getProperty().getIRI().toString(),
					axiom.getValue());
			// La anotacion es un axioma, y como tal puede llevar las suyas: los
			// hasDbXref de una definicion de OBO.
			row.put("axiomKey", ProjectOntology.axiomKey(ontology, axiom));
			row.put("annotationCount", Integer.toString(axiom.getAnnotations().size()));
			// La que viene de un import se ve pero no se edita: vive en otro archivo.
			row.put("imported", Boolean.toString(!ontology.containsAxiom(axiom)));
			result.add(row);
		}

		sortRows(result, "subject", "property", "value");
		return result;
	}

	/** Aserciones en las que participa la propiedad dada. */
	private static List<Map<String, String>> assertionsForProperty(OWLOntology ontology,
			String propertyIRI, boolean isData) {
		List<Map<String, String>> result = new ArrayList<>();
		if (ontology == null || propertyIRI == null || propertyIRI.isEmpty()) {
			return result;
		}

		IRI iri = IRI.create(propertyIRI);
		if (isData) {
			for (OWLDataPropertyAssertionAxiom axiom
					: ontology.getAxioms(AxiomType.DATA_PROPERTY_ASSERTION)) {
				if (axiom.getSubject().isNamed() && !axiom.getProperty().isAnonymous()
						&& axiom.getProperty().asOWLDataProperty().getIRI().equals(iri)) {
					result.add(row(
							"individual", axiom.getSubject().asOWLNamedIndividual().getIRI().toString(),
							"property", propertyIRI,
							"value", axiom.getObject().getLiteral()));
				}
			}
		} else {
			for (OWLObjectPropertyAssertionAxiom axiom
					: ontology.getAxioms(AxiomType.OBJECT_PROPERTY_ASSERTION)) {
				if (axiom.getSubject().isNamed() && axiom.getObject().isNamed()
						&& !axiom.getProperty().isAnonymous()
						&& axiom.getProperty().asOWLObjectProperty().getIRI().equals(iri)) {
					result.add(row(
							"subject", axiom.getSubject().asOWLNamedIndividual().getIRI().toString(),
							"property", propertyIRI,
							"object", axiom.getObject().asOWLNamedIndividual().getIRI().toString()));
				}
			}
		}

		sortRows(result, isData ? "individual" : "subject", "property",
				isData ? "value" : "object");
		return result;
	}

	/**
	 * Parte una fila de detalle en exactamente `fields` columnas.
	 *
	 * Devuelve null si no tiene las columnas esperadas, para que la fila se
	 * descarte en vez de corromper el mapa de propiedades.
	 */
	private static String[] splitRow(String row, int fields) {
		String[] parts = row.split("\\|\\|", fields);
		return parts.length == fields ? parts : null;
	}

}
