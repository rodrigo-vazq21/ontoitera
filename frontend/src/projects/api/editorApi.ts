/**
 * Todo lo que la aplicación le pide al backend sobre la ontología abierta.
 *
 * Es el módulo más grande porque cubre tres cosas distintas:
 *
 * 1. **Leer** la estructura de la ontología, que llega partida en secciones
 *    (núcleo, individuos, propiedades, anotaciones) para no traerla entera.
 * 2. **Modificar** la ontología. Cada función corresponde a un endpoint que
 *    aplica un cambio sobre la ontología cargada en el gateway Java. Nada de
 *    esto escribe el archivo: eso lo hace `saveOntology`.
 * 3. **El modo edición**, que es el permiso temporal para modificar. Dentro de
 *    un proyecto edita una persona a la vez.
 *
 * Mismo criterio de sesión y CSRF que `auth/api/authApi.ts`, donde está
 * explicado.
 */
import { csrfFailureMessage, failureMessage, fetchServer } from "../../api/serverErrors";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** Lee una cookie del navegador.
 *
 * Args:
 *   name: nombre de la cookie.
 *
 * Returns:
 *   Su valor ya decodificado, o cadena vacía si no está.
 */
function getCookie(name: string) {
  const cookie = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));

  return cookie ? decodeURIComponent(cookie.split("=")[1]) : "";
}

/** El token CSRF de esta sesión. Ver `auth/api/authApi.ts`.
 *
 * Se exporta para los POST del grafo (`ontologyGraphApi.ts`), que no pasan por
 * `writeJson` porque traducen los errores a su manera.
 *
 * Returns:
 *   El token.
 *
 * Throws:
 *   Error si el backend no responde.
 */
export async function ensureCsrfToken() {
  const response = await fetchServer(`${API_BASE_URL}/api/auth/csrf/`, {
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(await csrfFailureMessage(response));
  }

  const data = (await response.json()) as { csrfToken: string };
  return data.csrfToken || getCookie("csrftoken");
}

/** Error de la API que conserva el `code` que mando el backend, si vino, y el
 * código HTTP. Sin `status` no hubo una respuesta que leer. */
export type ApiError = Error & { code?: string; status?: number };

/** El error a lanzar por una respuesta que no salio bien.
 *
 * Arrastra el `code` porque no todo rechazo es una falla: guardar sin cambios
 * responde 400 y la interfaz lo muestra como aviso. Distinguirlo por el texto
 * del mensaje seria atarse a como esta redactado.
 */
function apiError(data: { error?: unknown; code?: unknown }, status?: number): ApiError {
  const error: ApiError = new Error(readError(data, status));
  error.status = status;
  if (typeof data.code === "string") {
    error.code = data.code;
  }
  if (error.code === EDIT_ACCESS_LOST) {
    editAccessLostListeners.forEach((listener) => listener());
  }
  return error;
}

/** El backend lo manda cuando rechaza una edición porque quien la pide ya no
 * tiene el permiso o el modo edición. */
const EDIT_ACCESS_LOST = "edit_access_lost";

const editAccessLostListeners = new Set<() => void>();

/** Avisa cada vez que el backend rechaza una edición por falta de permiso o de
 * modo edición.
 *
 * Es la forma de enterarse en el acto de que a uno le quitaron el permiso
 * mientras editaba, sin esperar al siguiente heartbeat. Se escucha acá, donde pasan todos los pedidos del
 * editor, y no en cada uno de sus manejadores de error.
 *
 * Args:
 *   listener: qué hacer cuando pase.
 *
 * Returns:
 *   La función que deja de escuchar.
 */
export function onEditAccessLost(listener: () => void) {
  editAccessLostListeners.add(listener);
  return () => {
    editAccessLostListeners.delete(listener);
  };
}

/** El mensaje de error de una respuesta. Ver `failureMessage`.
 *
 * Args:
 *   data: el cuerpo de la respuesta ya parseado.
 *   status: código HTTP, si hubo una respuesta fallida.
 *
 * Returns:
 *   El mensaje para mostrar.
 */
function readError(data: { error?: unknown; code?: unknown }, status = 500) {
  // nginx corta un pedido demasiado grande antes de que llegue a Django, con
  // una página HTML y sin detalle.
  if (status === 413 && data.error === undefined) {
    return "El envío supera el tamaño máximo que acepta el servidor.";
  }

  return failureMessage(data, status);
}

/** Hace un pedido y devuelve su JSON, convirtiendo los errores en excepciones.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   options: lo que acepta `fetch`.
 *
 * Returns:
 *   El cuerpo ya parseado.
 *
 * Throws:
 *   ApiError con el mensaje del backend, y su `code` si lo mandó.
 */
export async function requestJson<T>(
  path: string,
  options: RequestInit = {},
) {
  const response = await fetchServer(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw apiError(data, response.status);
  }

  return data as T;
}

/** Como `requestJson`, pero para los pedidos que escriben.
 *
 * Consigue el token CSRF antes, que es lo único que los distingue de una
 * lectura.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   method: verbo HTTP.
 *   body: lo que va en el cuerpo, si va algo.
 *
 * Returns:
 *   El cuerpo de la respuesta ya parseado.
 *
 * Throws:
 *   ApiError si la respuesta no fue exitosa.
 */
export async function writeJson<T>(
  path: string,
  method: string,
  body?: unknown,
) {
  const csrfToken = await ensureCsrfToken();

  return requestJson<T>(path, {
    method,
    headers: { "X-CSRFToken": csrfToken },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Sube un archivo con `multipart/form-data`.
 *
 * Aparte de `writeJson` porque un archivo no viaja como JSON, y porque acá el
 * navegador tiene que poner él mismo el `Content-Type` —lleva un separador que
 * genera al armar el cuerpo—.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   formData: el formulario con el archivo.
 *
 * Returns:
 *   El cuerpo de la respuesta ya parseado.
 *
 * Throws:
 *   Error con el mensaje del backend si la respuesta no fue exitosa.
 */
export async function writeFormData<T>(
  path: string,
  formData: FormData,
) {
  const csrfToken = await ensureCsrfToken();

  const response = await fetchServer(`${API_BASE_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "X-CSRFToken": csrfToken },
    body: formData,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw apiError(data, response.status);
  }

  return data as T;
}

// Tipos: cada "*Assertion"/"*Relation" llega como objeto con sus campos ya
// separados. Antes viajaban como texto "a||b||c" y cada componente los partia a
// mano; el gateway ahora serializa la respuesta en JSON, asi que no hace falta.

/**
 * Relacion de herencia entre dos clases nombradas.
 *
 * `origin` dice de donde sale, porque no todas estan escritas como un axioma:
 *
 * - `asserted`: hay un `SubClassOf` entre las dos. Es la unica que se puede
 *   borrar desde el panel de axiomas.
 * - `equivalence`: sale de la definicion de la clase —`MeatyPizza EquivalentTo
 *   Pizza and (hasTopping some MeatTopping)`—, que dice que es una Pizza sin
 *   declararlo. El arbol la marca, como hace Protege.
 * - `conjunction`: un `SubClassOf` con la superclase adentro de un `and`.
 *   Herencia asertada igual, solo que escrita dentro de una expresion.
 */
export type SubClassRelation = {
  sub: string;
  super: string;
  origin?: "asserted" | "equivalence" | "conjunction";
  /** "true" si la afirma un import: se dibuja, pero no se quita. */
  imported?: string;
};

/** Pertenencia de un individuo a una clase. */
export type ClassAssertion = { individual: string; class: string };

/** Asercion de propiedad de objeto entre dos individuos. */
export type ObjectPropertyAssertion = {
  subject: string;
  property: string;
  object: string;
  /** Viene de un import, como texto: se ve pero no se edita ni se quita,
   *  porque vive en otro archivo. */
  imported?: string;
};

/** Asercion de propiedad de datos sobre un individuo. */
export type DataPropertyAssertion = {
  individual: string;
  property: string;
  value: string;
  /** El tipo del valor: `xsd:integer`, `xsd:string`… Falta con un gateway
   *  anterior a que viajara. */
  datatype?: string;
  /** El idioma, si es un texto con idioma. */
  lang?: string;
  /** Viene de un import, como texto: se ve pero no se edita ni se quita,
   *  porque vive en otro archivo. */
  imported?: string;
};

/** Anotacion sobre cualquier entidad (clase, propiedad o individuo). */
export type AnnotationAssertion = {
  /** La clave del axioma de la anotación, para anotarla a ella: una
   *  definición de OBO lleva sus `hasDbXref`. Falta en las de la ontología. */
  axiomKey?: string;
  /** Cuántas anotaciones lleva encima, como texto. */
  annotationCount?: string;
  /** Viene de un import, como texto: se ve pero no se edita ni se quita,
   *  porque vive en otro archivo. */
  imported?: string;
  subject: string;
  property: string;
  /** El texto del literal, ya sin comillas ni marca de idioma. */
  value: string;
  /**
   * Etiqueta de idioma del literal; vacia si no tiene.
   *
   * Viaja porque es parte de la identidad del axioma: un `"Casa"@es` y un
   * `"Casa"@pt` son dos anotaciones distintas, y sin el idioma no se puede
   * volver a encontrar la que se quiere quitar.
   */
  lang?: string;
  /**
   * IRI del tipo de dato del literal.
   *
   * Vacio marca que el valor NO es un literal -una anotacion puede apuntar a
   * una IRI o a un nodo anonimo-. Eso no se puede rearmar, asi que la pantalla
   * no ofrece editarlo.
   */
  datatype?: string;
};

/** Lo que trae toda seccion de la estructura, sean cuales sean sus datos. */
export type SectionCommon = {
  has_ontology: boolean;
  /** Numero de revision al que corresponde esta foto de la ontologia. */
  revision: number;
  /**
   * La instancia de la ontologia en el gateway. La revision vuelve a empezar
   * cada vez que se la vuelve a leer del archivo —al restaurar, al descartar—,
   * asi que sola no alcanza para saber si esta foto sigue valiendo. Falta con
   * un gateway anterior.
   */
  epoch?: string;
  /** Hay ediciones sin guardar. Sale del repositorio, no del estado del editor. */
  has_unsaved_changes: boolean;
  current_file: string | null;
};

/** Nucleo: hace falta siempre, porque el arbol y los selectores estan en todas. */
export type OntologyCore = SectionCommon & {
  iri: string | null;
  /** rdfs:label declarado sobre la ontología, si tiene uno. */
  ontology_label?: string;
  /** Con qué empiezan las IRIs de las entidades nuevas que siguen a la ontología:
   *  su IRI o, si es anónima, una generada para el proyecto. */
  entity_iri_start?: string;
  /**
   * Clases visibles. No incluye las marcadas `owl:deprecated`.
   *
   * En GO son casi 14.000 terminos obsoletos, y como no tienen superclase
   * caerian todos como raiz del arbol. Protege tampoco los muestra.
   */
  classes: string[];
  /**
   * El nombre de cada clase en el "Mostrar como" de quien mira.
   *
   * Solo vienen las que no se llaman como el final de su IRI: la pantalla cae a
   * ese por su cuenta. Con etiquetas, en GO, "molecular_function" y no
   * "GO_0003674".
   */
  class_labels: Record<string, string>;
  /** Cuantas quedaron fuera, para poder decirlo en la interfaz. */
  deprecated_classes: number;
  subclass_relations: SubClassRelation[];
  /** Las entidades que vienen de un import, de cualquier tipo. Se muestran
   *  pero no se renombran ni se borran: viven en otro archivo. */
  imported_entities?: string[];
};

/** Los individuos de la ontología, con las clases a las que pertenecen. */
export type OntologyIndividuals = SectionCommon & {
  individuals: string[];
  /**
   * El nombre de cada individuo en el "Mostrar como" de quien mira.
   *
   * Lo resuelve el backend, igual que `class_labels`, y con la misma regla: solo
   * los que no se llaman como el final de su IRI. Sin esto la pantalla los
   * nombraba siempre por el final de la IRI: en una ontología OBO se veían las
   * clases con su etiqueta y los individuos con su código, en la misma lista.
   */
  individual_labels: Record<string, string>;
};

/** Las propiedades de objeto y de datos, con sus dominios y rangos. */
export type OntologyProperties = SectionCommon & {
  object_properties: string[];
  data_properties: string[];
  /** Las de anotación que la ontología declara o usa. Falta con un gateway
   *  anterior a que se listaran. */
  annotation_properties?: string[];
  /** Los tipos de datos que la ontología declara o usa, propios y de XSD. */
  datatypes?: string[];
  /**
   * Rango de cada propiedad de datos.
   *
   * Viaja para todas porque el formulario de agregar un valor lo necesita
   * antes de que se elija la propiedad. Dominio y caracteristicas no estan:
   * eso lo sirve el detalle, que se pide por propiedad.
   */
  data_property_ranges: Record<string, string>;
  /**
   * La jerarquía de propiedades: qué es subpropiedad de qué.
   *
   * Las de objeto y las de datos en una sola lista. El explorador muestra una
   * clase de propiedad por vez, así que filtra por la que esté mirando; y una
   * propiedad de objeto nunca puede ser subpropiedad de una de datos, de modo
   * que las dos jerarquías no se cruzan.
   */
  subproperty_relations: SubClassRelation[];
  /**
   * El nombre de cada propiedad —de objeto, de datos y de anotación— y de cada
   * tipo de dato, en un solo mapa y con la regla de `class_labels`.
   *
   * Van juntas porque quien nombra una propiedad no siempre sabe de qué tipo
   * es —un combo las mezcla, un axioma también—, y separarlas obligaría a
   * buscar en dos lados cada vez. Los tipos de dato están para que con prefijo
   * se lean `xsd:integer`, como las clases de al lado.
   */
  property_labels: Record<string, string>;
};

/**
 * Las anotaciones. Vienen paginadas: en una ontología grande son decenas de
 * miles y casi ninguna se mira.
 */
export type OntologyAnnotations = SectionCommon & {
  /** La pagina pedida, no todas: en go-basic son 78 MB de JSON. */
  annotation_assertions: AnnotationAssertion[];
  /** Cuantas coinciden con la busqueda, para el "mostrando N de M". */
  total: number;
  offset: number;
};

/** En qué partes está dividida la estructura. Cada una es un pedido aparte. */
export type StructureSection = "core" | "individuals" | "properties" | "annotations";

/**
 * Lo que el editor tiene cargado de la ontologia.
 *
 * `OntologyAnnotations` NO entra: las anotaciones no se cachean acá, se piden
 * por separado y paginadas porque traerlas todas son decenas de MB en ontologías grandes.
 */
export type OntologyStructure = SectionCommon &
  Partial<
    Omit<
      OntologyCore & OntologyIndividuals & OntologyProperties,
      keyof SectionCommon
    >
  >;

/**
 * Todo lo que se sabe de una clase: padres, hijos, individuos y axiomas.
 *
 * Es lo que llena el panel de la derecha al hacer clic en el árbol.
 */
/**
 * Una expresión de clase, como se lee y como se parsea.
 *
 * `display` usa los nombres visibles; `expression` las IRIs enteras, que es lo
 * que vuelve al parser si algún día se edita desde acá; `iri` está solo cuando
 * la expresión es una clase nombrada, para poder navegar hasta ella.
 */
export type ClassExpression = {
  display: string;
  expression: string;
  /**
   * El axioma entero que origina la fila, en Manchester con IRIs enteras.
   *
   * Es lo que se manda para borrarla. Va renderizado desde el axioma real y no
   * rearmado desde la expresión: una disjunción escrita entre cuatro clases se
   * ve como cuatro filas, y pedir `A DisjointWith B` querría quitar un axioma
   * binario que no existe.
   */
  axiom: string;
  /**
   * `"true"` cuando el axioma habla de más de dos clases.
   *
   * `DisjointClasses(A, B, C, D)` son tres filas en el panel de A pero un solo
   * axioma: quitar «la de B» no existe como operación, y borrar el axioma se
   * llevaría también a C y a D. La interfaz no ofrece la X en esas filas.
   */
  shared: string;
  iri: string;
  /** La clave del axioma: su forma funcional sin anotaciones. Sobrevive a
   *  anotarlo, que es para lo que existe. */
  axiomKey?: string;
  /** Cuántas anotaciones tiene el axioma, como texto. */
  annotationCount?: string;
  /** Viene de un import, como texto: se ve pero no se edita ni se quita,
   *  porque vive en otro archivo. */
  imported?: string;
};

export type ClassDetails = {
  iri: string;
  superclasses: string[];
  /** Las superclases que solo afirma un import: no se ofrece quitarlas. */
  imported_superclasses?: string[];
  subclasses: string[];
  individuals: string[];
  annotations: AnnotationAssertion[];
  /** Condiciones necesarias y suficientes: lo que hace "definida" a la clase. */
  equivalent_to?: ClassExpression[];
  /** Condiciones necesarias, sean una expresión o una clase con nombre. Las
   *  con nombre se repiten en "Clases padre". */
  subclass_of?: ClassExpression[];
  /** Clases con las que no comparte individuos. */
  disjoint_with?: ClassExpression[];
  /** La partición, cuando la clase es unión disjunta. */
  disjoint_union_of?: ClassExpression[];
  /** Solo presente si el razonador está activo y la ontología es consistente. */
  inferred?: ClassInferredInfo;
};

/**
 * Bloque de inferencias puntuales de una clase (sección 2.4 de la
 * propuesta). Cada lista ya viene sin lo que estaba asertado: es lo nuevo
 * que aporta el razonador, para que el panel lo muestre aparte.
 */
export type ClassInferredInfo = {
  equivalent_classes: string[];
  superclasses: string[];
  subclasses: string[];
  /** Individuos que el razonador ubica en esta clase y todavía no tienen la
   * aserción `ClassAssertion` guardada en la ontología. */
  individuals: string[];
};

/** Todo lo que se sabe de una propiedad: dominio, rango y características. */
/** Un dominio o un rango declarado.
 *
 * `named` dice si es una clase o un tipo de dato con nombre. Cuando no lo es
 * —una union, una restriccion, un tipo con facetas— se muestra pero no se
 * puede quitar desde el panel: para eso está la pestaña de axiomas. */
export type PropertyBound = {
  value: string;
  /** Si es una entidad con nombre; si no, es una expresión que se muestra
   *  tal cual. */
  named: boolean;
  /** Si se puede quitar desde el panel. No se puede una expresión anónima,
   *  que no tiene IRI, ni un miembro de una disjunción escrita entre tres o
   *  más: sacar uno de ahí no es quitar el axioma sino reescribirlo. */
  removable: boolean;
  /** Si lo afirma un import: entonces tampoco se puede quitar. */
  imported?: boolean;
};

export type PropertyDetails = {
  iri: string;
  kind: "object" | "data";
  /** Todos los dominios declarados. En OWL valen todos a la vez: el dominio
   *  efectivo es la intersección. */
  domains: PropertyBound[];
  /** Todos los rangos declarados, con la misma semántica. */
  ranges: PropertyBound[];
  /** De qué propiedades es subpropiedad. */
  super_properties: PropertyBound[];
  /** Con qué propiedades es equivalente. */
  equivalent_properties: PropertyBound[];
  /** Su inversa. Siempre vacío en una propiedad de datos: OWL no la tiene,
   *  porque un literal no apunta a nadie. */
  inverse_properties: PropertyBound[];
  /** Con qué propiedades es disjunta. */
  disjoint_properties: PropertyBound[];
  characteristics: string[];
  annotations: AnnotationAssertion[];
  /** Aserciones en las que participa la propiedad; su forma depende de `kind`. */
  assertions: (ObjectPropertyAssertion | DataPropertyAssertion)[];
  /** Las cadenas que implican a esta propiedad. Solo las de objeto. */
  property_chains?: PropertyChain[];
  /** Solo presente si el razonador está activo y la ontología es consistente. */
  inferred?: PropertyInferredInfo;
};

/**
 * Una cadena de propiedades: `tieneMadre ∘ tieneHermano` implica `tieneTia`.
 *
 * `chain` va en orden: la cadena dice "siguiendo estas, una tras otra".
 */
export type PropertyChain = {
  chain: string[];
  /** Si todos los eslabones tienen nombre; si no, no se quita desde el panel. */
  named: boolean;
  imported: boolean;
  removable: boolean;
  axiomKey?: string;
  annotationCount?: number;
};

/**
 * Bloque de inferencias puntuales de una propiedad. `ranges` e
 * `inverse_properties` solo vienen para propiedades de objeto: una de datos
 * no tiene rango inferible mas allá de lo asertado (es un datatype, no una
 * clase) ni inversa.
 */
export type PropertyInferredInfo = {
  equivalent_properties: string[];
  superproperties: string[];
  domains: string[];
  ranges?: string[];
  inverse_properties?: string[];
};

/** Todo lo que se sabe de un individuo: sus clases y sus aserciones. */
export type IndividualDetails = {
  iri: string;
  classes: string[];
  /** Las clases que solo afirma un import: no se ofrece quitarlas. */
  imported_classes?: string[];
  object_property_assertions: ObjectPropertyAssertion[];
  data_property_assertions: DataPropertyAssertion[];
  /** Lo que se afirma que no pasa: que no está relacionado con aquel. */
  negative_object_property_assertions: ObjectPropertyAssertion[];
  /** Valores que se afirma que no tiene. */
  negative_data_property_assertions: DataPropertyAssertion[];
  /** Con quiénes es el mismo individuo. */
  same_as: PropertyBound[];
  /** De quiénes es distinto. */
  different_from: PropertyBound[];
  annotations: AnnotationAssertion[];
  /** Solo presente si el razonador está activo y la ontología es consistente. */
  inferred?: IndividualInferredInfo;
};

/** Bloque de inferencias puntuales de un individuo. */
export type IndividualInferredInfo = {
  types: string[];
  same_individuals: string[];
  object_property_assertions: ObjectPropertyAssertion[];
  data_property_assertions: DataPropertyAssertion[];
};

/**
 * Los .owl que tiene el proyecto y cuál está activo.
 *
 * Un proyecto puede tener varios; se edita el que esté seleccionado.
 */
export type OntologyFiles = {
  files: string[];
  current_file: string | null;
  /**
   * Las mismas, con su id. El id no cambia al renombrar: es lo que permite
   * seguir a una ontología cuando cambia de nombre. Falta con un backend
   * anterior.
   */
  ontologies?: ProjectOntologyFile[];
  /** El id de la que está en uso, o null si no hay ninguna. */
  current_id?: number | null;
};

/** Una ontología del proyecto, como la lista la ventana que las administra. */
export type ProjectOntologyFile = {
  id: number;
  filename: string;
  /** Cuándo entró al proyecto, en ISO 8601. */
  created_at: string;
  /** Quién la trajo, ya nombrado; null si no se sabe. */
  created_by: string | null;
  /** Si es la que se abre al editar. */
  is_current: boolean;
};

/**
 * El razonador de quien mira.
 *
 * Cada usuario prende el suyo; los que eligen el mismo comparten la
 * instancia. No trae clases insatisfacibles ni ninguna otra inferencia:
 * prenderlo es deliberadamente la operación mínima (solo `isConsistent()`),
 * igual que en Protégé. Todo lo demás se pide aparte, a demanda.
 */
export type ReasonerStatus = {
  revision: number;
  reasoner_active: boolean;
  consistent: boolean;
  /** Id del razonador que quedó activo; null si está apagado. */
  reasoner_id: string | null;
  /** Si hay algo calculado. Se pierde al cargar otra ontología. */
  has_results?: boolean;
  /** Lo calculado es de antes de la última edición: se muestra marcado. */
  stale?: boolean;
  /** La revisión de la foto calculada; cambia al sincronizar. */
  reasoner_revision?: number | null;
  /** Cuántos comparten la corrida, contando a quien mira. */
  users?: number;
};

/**
 * Un razonador que el gateway sabe activar. `complete` en false marca los
 * que no implementan toda la interfaz del editor (ELK): lo que no soporta
 * se ve como "nada inferido", no como error.
 */
export type ReasonerOption = {
  id: string;
  name: string;
  /** La de la librería ("1.4.5.519"); null si el gateway no la sabe. */
  version: string | null;
  description: string;
  complete: boolean;
};

export type AvailableReasoners = {
  default: string;
  reasoners: ReasonerOption[];
};

/** Lo que se muestra en el selector mientras no llega la lista del gateway, o si el pedido falla. */
export const DEFAULT_REASONER_OPTIONS: ReasonerOption[] = [
  { id: "hermit", name: "HermiT", version: null, description: "", complete: true },
];

/**
 * Jerarquía de clases inferida COMPLETA, en el mismo formato
 * `subclass_relations` que trae `structure/classes` para la asertada. Se
 * pide una única vez al abrir la vista "Jerarquía Inferida" (fuerza la
 * clasificación completa del lado del razonador, igual costo que
 * `fetchUnsatisfiableClasses`), y el cliente arma el árbol entero de
 * entrada en vez de ir pidiendo los hijos de cada nodo al expandirlo.
 */
export type InferredHierarchyResult = {
  reasoner_usable: boolean;
  subclass_relations: SubClassRelation[];
};

/**
 * Clases insatisfacibles (equivalentes a owl:Nothing) de toda la ontología.
 * A diferencia del resto de las consultas del razonador no es "por nodo": se
 * pide aparte porque calcularla fuerza la clasificación completa.
 */
export type UnsatisfiableClassesResult = {
  reasoner_usable: boolean;
  unsatisfiable_classes: string[];
};

/**
 * Explicación de una inconsistencia: un conjunto mínimo de axiomas
 * responsable, en sintaxis Manchester. `applicable` es false (y la lista
 * vacía) si el razonador no está activo, está desactualizado o la ontología
 * es consistente.
 */
export type InconsistencyExplanation = {
  applicable: boolean;
  stale?: boolean;
  /** Es inconsistente pero no se pudo armar el conjunto: el razonador falló, o no llegó a tiempo. */
  failed?: boolean;
  /**
   * Si la búsqueda terminó con todas sus pruebas. En false se le acabó el
   * plazo, o alguna prueba no llegó a decidir: los axiomas que trae causan la
   * inconsistencia, pero puede sobrar alguno.
   */
  complete?: boolean;
  /** Ya hay una búsqueda corriendo en este proyecto: hay una a la vez. */
  busy?: boolean;
  justification: {
    axiom: string;
    /** Viene de una ontología importada: no se corrige desde este archivo. */
    imported: boolean;
  }[];
};

/** La ruta de un endpoint del editor para un proyecto.
 *
 * Todos cuelgan del proyecto, así que se arma en un solo lugar en vez de
 * repetir el prefijo en cada función.
 *
 * Args:
 *   projectId: el proyecto.
 *   path: lo que sigue, empezando con barra.
 *
 * Returns:
 *   La ruta completa.
 */
function editorPath(projectId: number, path: string) {
  return `/api/editor/${projectId}${path}`;
}

// Lectura

/** Pide una sección de la estructura de la ontología.
 *
 * La estructura llega partida porque una ontología grande no entra de una: el
 * árbol de clases se pide al abrir, y las anotaciones solo si alguien va a esa
 * pestaña.
 *
 * Args:
 *   projectId: el proyecto.
 *   section: qué parte se quiere.
 *
 * Returns:
 *   La sección pedida.
 */
function fetchSection<T extends SectionCommon>(
  projectId: number,
  section: StructureSection,
) {
  return requestJson<T>(editorPath(projectId, `/structure/${section}/`));
}

/**
 * Todo lo que se sabe de una clase.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la clase.
 *
 * Returns:
 *   Sus padres, hijos, individuos y axiomas.
 */
export function fetchClassDetails(
  projectId: number,
  iri: string,
  signal?: AbortSignal,
) {
  return requestJson<ClassDetails>(
    editorPath(
      projectId,
      `/class/details/?iri=${encodeURIComponent(iri)}`,
    ),
    { signal },
  );
}

/**
 * Todo lo que se sabe de una propiedad.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad.
 *   kind: si es de objeto o de datos.
 *
 * Returns:
 *   Su dominio, su rango y sus características.
 */
export function fetchPropertyDetails(
  projectId: number,
  iri: string,
  kind: "object" | "data" | "annotation" = "object",
) {
  return requestJson<PropertyDetails>(
    editorPath(
      projectId,
      `/property/details/?iri=${encodeURIComponent(iri)}&kind=${kind}`,
    ),
  );
}

/**
 * Todo lo que se sabe de un individuo.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: el individuo.
 *
 * Returns:
 *   Sus clases y sus aserciones.
 */
export function fetchIndividualDetails(
  projectId: number,
  iri: string,
) {
  return requestJson<IndividualDetails>(
    editorPath(
      projectId,
      `/individual/details/?iri=${encodeURIComponent(iri)}`,
    ),
  );
}

/** Razonadores que se pueden activar, para armar el selector del editor. */
export function fetchAvailableReasoners(projectId: number) {
  return requestJson<AvailableReasoners>(
    editorPath(projectId, "/reasoner/available/"),
  );
}

/**
 * Activa un razonador sobre la ontología cargada.
 *
 * `reasonerId` es uno de los `id` de `fetchAvailableReasoners`; sin él el
 * backend usa el predeterminado.
 *
 * Corre únicamente la comprobación de consistencia: no precomputa la
 * jerarquía ni materializa inferencias de toda la ontología. El resto se
 * pide aparte, a demanda, con las funciones de más abajo, igual que hace
 * Protégé Desktop.
 */
export function activateReasoner(projectId: number, reasonerId?: string) {
  return writeJson<ReasonerStatus>(
    editorPath(projectId, "/reasoner/activate/"),
    "POST",
    reasonerId ? { reasoner: reasonerId } : undefined,
  );
}

/** Desactiva el razonador y libera su memoria del lado del gateway. */
export function deactivateReasoner(projectId: number) {
  return writeJson<ReasonerStatus>(
    editorPath(projectId, "/reasoner/deactivate/"),
    "POST",
  );
}

/**
 * Recalcula el razonador sobre la ontología actual, como el "Synchronize
 * reasoner" de Protégé. Lo comparten quienes eligieron el mismo: se recalcula
 * para todos.
 */
export function syncReasoner(projectId: number) {
  return writeJson<ReasonerStatus>(editorPath(projectId, "/reasoner/sync/"), "POST");
}

/** El razonador de quien mira, para ponerse al día al abrir el editor. */
export function fetchReasonerStatus(projectId: number) {
  return requestJson<ReasonerStatus>(editorPath(projectId, "/reasoner/status/"));
}

/**
 * Apaga el razonador al cerrar o recargar la página.
 *
 * Va aparte de los demás pedidos por dos motivos: el token CSRF se toma de la
 * cookie en vez de pedirlo, porque durante el cierre no hay tiempo para un viaje
 * extra, y `keepalive` hace que el pedido sobreviva a la descarga. No se usa
 * `navigator.sendBeacon` porque no permite headers propios, y esta API exige el
 * token en uno.
 */
export function deactivateReasonerOnUnload(projectId: number) {
  return fetch(`${API_BASE_URL}${editorPath(projectId, "/reasoner/deactivate/")}`, {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: { "X-CSRFToken": getCookie("csrftoken") },
  }).catch(() => undefined);
}

/**
 * Jerarquía de clases inferida completa, en una sola llamada: igual que la
 * asertada sale entera de `structure/classes`, pero según el razonador. Se
 * pide al abrir la vista "Jerarquía Inferida" (o al reactivar el razonador
 * mientras esa vista está abierta), no en cada expansión de nodo.
 */
export function fetchInferredHierarchy(projectId: number) {
  return requestJson<InferredHierarchyResult>(
    editorPath(projectId, "/reasoner/inferred-hierarchy/"),
  );
}

/**
 * Clases insatisfacibles (equivalentes a owl:Nothing) de toda la ontología,
 * para resaltarlas donde aparezcan en el árbol.
 */
export function fetchUnsatisfiableClasses(projectId: number) {
  return requestJson<UnsatisfiableClassesResult>(
    editorPath(projectId, "/reasoner/unsatisfiable/"),
  );
}

/**
 * Un subconjunto minimal de axiomas responsable de la inconsistencia, en
 * Sintaxis Manchester. Solo tiene sentido pedirla con el razonador activo e
 * inconsistente.
 */
export function fetchInconsistencyExplanation(projectId: number) {
  return requestJson<InconsistencyExplanation>(
    editorPath(projectId, "/reasoner/explanation/"),
  );
}

/**
 * Los .owl que tiene el proyecto y cuál está activo.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   La lista y el archivo seleccionado.
 */
export function fetchOntologyFiles(projectId: number) {
  return requestJson<OntologyFiles>(
    editorPath(projectId, "/ontologies/"),
  );
}

// ---------------------------------------------------------------------------
// Axiomas
// ---------------------------------------------------------------------------

export type AxiomEditor = "structured" | "manchester";

/** En qué grupo cae un axioma dentro del panel que los lista. */
export type AxiomCategory =
  | "class"
  | "objectProperty"
  | "dataProperty"
  | "individual"
  | "other";

/** Los campos de un axioma estructurado, por nombre. Los valores son IRIs. */
export type AxiomFields = Record<string, string>;

/**
 * Un axioma tal como lo muestra el panel.
 *
 * `editor` dice cómo se edita: `structured` con campos separados, o
 * `manchester` escribiendo la expresión a mano cuando es demasiado compleja
 * para un formulario.
 */
export type AxiomListEntry = {
  id: string;
  /**
   * Identifica el tipo OWL del axioma, independientemente del editor usado
   * para modificarlo.
   *
   * Ejemplo:
   *   "SubClassOf"
   *   "DisjointUnion"
   *   "HasKey"
   */
  typeId: string;

  category: AxiomCategory;

  /**
   * Determina qué editor puede representar directamente los campos del axioma.
   *
   * `structured` conserva los editores específicos existentes.
   * `manchester` se utiliza para axiomas que no tienen una edición estructurada.
   */
  editor: AxiomEditor;

  /**
   * Representación lógica preparada por OWLAPI para mostrar en la interfaz.
   */
  logic: string;

  /**
   * Representación Manchester preparada por OWLAPI.
   *
   * El frontend debe mostrarla tal cual y no reconstruirla a partir de
   * `typeId` + `fields`.
   */
  manchester: string;

  /**
   * Campos del editor estructurado.
   *
   * En axiomas Manchester puede venir como `{}` porque no existe un esquema
   * de campos específico para ese axioma.
   */
  fields: AxiomFields;
};

/** Los axiomas de una entidad, con el total para poder paginar. */
export type AxiomsListResponse = {
  has_ontology: boolean;
  /** La página pedida, no todas: mismo criterio que `annotation_assertions`. */
  axioms: AxiomListEntry[];
  /** Cuantos axiomas coinciden con la búsqueda + categoría, para el "mostrando N de M". */
  total: number;
  offset: number;
  /** El tamaño de página que aplicó el servidor. */
  limit?: number;
};

/**
 * Axiomas inferidos por el razonador que todavía no están asertados en la
 * ontología: la contraparte de `InferredHierarchyResult` pero para la
 * pestaña "Axiomas" en vez de la jerarquía de clases.
 */
export type InferredAxiomsResult = {
  reasoner_usable: boolean;
  axioms: AxiomListEntry[];
};

export type MaterializeInferredAxiomsResult = {
  reasoner_usable: boolean;
  /** Cuántos se agregaron: los mismos que se listaban. */
  added_count: number;
};

/**
 * Una página de axiomas, filtrada por texto y/o categoría.
 *
 * Igual que `fetchOntologyAnnotations`: el filtro y el corte los hace el
 * backend (Java, dentro de `getAxiomsJson`), así que acá sólo se arma la
 * query string y se pide de nuevo cuando cambia la búsqueda o la categoría.
 *
 * Con `subject` es la pestaña abierta desde el panel de esa entidad: los
 * axiomas que la nombran, con el de `key` primero. El backend ignora ahí la
 * búsqueda y la categoría.
 */
export function fetchAxioms(
  projectId: number,
  {
    query = "",
    category = "",
    offset = 0,
    subject = "",
    key = "",
  }: {
    query?: string;
    category?: AxiomCategory | "all" | "";
    offset?: number;
    /** IRI de la entidad desde cuyo panel se abrió la pestaña. */
    subject?: string;
    /** Clave del axioma elegido en ese panel: la misma de sus anotaciones. */
    key?: string;
  } = {},
) {
  const params = new URLSearchParams();
  if (subject) {
    params.set("subject", subject);
    if (key) params.set("key", key);
  } else {
    if (query) params.set("q", query);
    if (category && category !== "all") params.set("category", category);
  }
  if (offset) params.set("offset", String(offset));
  const queryString = params.toString();
  return requestJson<AxiomsListResponse>(
    editorPath(projectId, `/axioms/${queryString ? `?${queryString}` : ""}`),
  );
}

/**
 * Axiomas inferidos por el razonador que todavía no están asertados, para
 * mostrarlos primero y resaltados en la pestaña "Axiomas". Igual criterio
 * que `fetchInferredHierarchy`: se pide una única vez al abrir la pestaña
 * (o al reactivar el razonador mientras está abierta), fuerza la
 * clasificación completa, así que no se repite en cada búsqueda o cambio de
 * categoría (esos filtros se aplican del lado del cliente sobre esta misma
 * lista, que no depende de `query`/`category`).
 */
export function fetchInferredAxioms(projectId: number) {
  return requestJson<InferredAxiomsResult>(
    editorPath(projectId, "/reasoner/inferred-axioms/"),
  );
}

/** Un axioma que se aplica con sus campos separados. */
export type StructuredAxiomPayload = {
  type: string;
  editor: "structured";
  fields: AxiomFields;
};

/** Un axioma que se aplica escribiendo la expresión Manchester entera. */
export type ManchesterAxiomPayload = {
  type: string;
  editor: "manchester";
  manchester: string;
};

/** Cualquiera de las dos formas de mandar un axioma. */
export type AxiomPayload =
  | StructuredAxiomPayload
  | ManchesterAxiomPayload;

/**
 * Agrega un axioma utilizando el editor estructurado actual.
 *
 * Esta función conserva la forma de llamada existente para no obligar a los
 * consumidores actuales a conocer el nuevo formato Manchester.
 */
/**
 * Agrega un axioma con sus campos separados.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   typeId: qué tipo de axioma.
 *   fields: sus campos, con IRIs.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addAxiom(
  projectId: number,
  typeId: string,
  fields: AxiomFields,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/axioms/add/"),
    "POST",
    {
      type: typeId,
      editor: "structured",
      fields,
    } satisfies StructuredAxiomPayload,
  );
}

/**
 * Elimina un axioma utilizando el editor estructurado actual.
 */
/**
 * Quita un axioma identificándolo por sus campos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   typeId: qué tipo de axioma.
 *   fields: sus campos, con IRIs.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeAxiom(
  projectId: number,
  typeId: string,
  fields: AxiomFields,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/axioms/remove/"),
    "POST",
    {
      type: typeId,
      editor: "structured",
      fields,
    } satisfies StructuredAxiomPayload,
  );
}

/**
 * Agrega un axioma escrito directamente en Manchester OWL Syntax.
 *
 * `typeId` conserva el tipo OWL del axioma para que el contrato sea
 * consistente con las entradas del listado; la semántica concreta se obtiene
 * parseando `manchester` en OWLAPI.
 */
/**
 * Agrega un axioma escrito en Manchester.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   typeId: qué tipo de axioma.
 *   manchester: la expresión.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addManchesterAxiom(
  projectId: number,
  typeId: string,
  manchester: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/axioms/add/"),
    "POST",
    {
      type: typeId,
      editor: "manchester",
      manchester,
    } satisfies ManchesterAxiomPayload,
  );
}

/**
 * Elimina un axioma Manchester.
 *
 * OWLAPI interpreta el texto y busca el OWLAxiom estructural equivalente, por
 * lo que el frontend no necesita reconstruir fields para poder eliminarlo.
 */
/**
 * Quita un axioma escrito en Manchester.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   typeId: qué tipo de axioma.
 *   manchester: la expresión.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeManchesterAxiom(
  projectId: number,
  typeId: string,
  manchester: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/axioms/remove/"),
    "POST",
    {
      type: typeId,
      editor: "manchester",
      manchester,
    } satisfies ManchesterAxiomPayload,
  );
}

/**
 * Edita un axioma: sale `previous` y entra `next`, en una sola operación.
 *
 * El nuevo se queda con las anotaciones del de antes, como en Protégé. Si el
 * nuevo no entra —no parsea, le falta un campo—, el servidor deja el de antes
 * tal cual, anotaciones incluidas, y responde el error.
 *
 * Returns:
 *   `carried`: cuántas anotaciones tenía el de antes; `annotated`: a cuántos
 *   axiomas nuevos se les pasaron. `carried` sin `annotated` quiere decir que
 *   el nuevo ya estaba en la ontología y no hubo a quién pasárselas.
 */
export function replaceAxiom(projectId: number, previous: AxiomPayload, next: AxiomPayload) {
  return writeJson<{ ok: true; carried: number; annotated: number }>(
    editorPath(projectId, "/axioms/replace/"),
    "POST",
    { old: previous, new: next },
  );
}

/**
 * Numero de revision de la ontologia: cambia con cada modificacion.
 *
 * Es deliberadamente barato (~1ms) para poder consultarlo seguido, a diferencia
 * de fetchOntologyStructure, que cuesta cientos de milisegundos. La idea es
 * preguntar aca y recargar la estructura solo cuando el numero cambio: asi un
 * usuario ve los cambios en curso de otro sin polling pesado.
 */
export function fetchOntologyRevision(projectId: number) {
  return requestJson<{
    revision: number;
    /** La instancia de la ontologia en el gateway; vacio si no hay nada cargado. */
    epoch?: string;
    has_unsaved_changes: boolean;
    /** El razonador de quien pregunta: una edición lo deja viejo. Null si no se pudo leer. */
    reasoner?: ReasonerStatus | null;
  }>(editorPath(projectId, "/revision/"));
}

// Ultima respuesta de cada seccion, para no volver a pedirla al cambiar de
// pestania.
//
// El editor se desmonta al salir de Edicion, asi que sin esto volver a entrar
// reconstruye y reenvia la ontologia aunque no haya cambiado nada: sobre
// go-basic son varios segundos por cada ida y vuelta.
//
// La clave incluye el proyecto, asi que alternar entre dos no mezcla datos.
const cachedSections = new Map<string, SectionCommon>();

// Revision con la que se lleno la cache de cada proyecto.
//
// Aparte de las secciones y no dentro de cada una: la revision es de la
// ontologia entera, asi que cualquier edicion mueve la de todas. Compararla por
// seccion haria que agregar una clase invalidara tambien las anotaciones, que
// es justo lo que se quiere evitar.
const cachedRevision = new Map<number, number>();

// La instancia del gateway de la que salio lo guardado de cada proyecto.
//
// La revision sola no alcanza: al restaurar o descartar, el gateway suelta la
// ontologia y la vuelve a leer del archivo, y la revision vuelve a empezar. Si
// lo guardado era de la revision 1 y la recarga tambien quedo en 1, se seguia
// mostrando la ontologia de antes hasta recargar la pagina.
const cachedEpoch = new Map<number, string>();

/**
 * Descarta lo guardado para forzar una recarga.
 *
 * Sin argumentos limpia todo, que es lo que corresponde cuando cambio la
 * ontologia. Con una lista limpia solo esas secciones: agregar una clase no
 * invalida las anotaciones.
 */
export function invalidateStructureCache(sections?: StructureSection[]) {
  if (!sections) {
    cachedSections.clear();
    return;
  }
  for (const key of [...cachedSections.keys()]) {
    if (sections.some((section) => key.endsWith(`:${section}`))) {
      cachedSections.delete(key);
    }
  }
}

/**
 * Da por conocida una revision, sin descartar nada.
 *
 * Es lo que se llama despues de editar: la revision cambio, pero quien edita ya
 * sabe que secciones toco y acaba de invalidarlas a mano. Sin esto la proxima
 * sincronizacion veria un numero distinto y tiraria la cache entera.
 */
export function acceptStructureRevision(projectId: number, revision: number) {
  cachedRevision.set(projectId, revision);
}

/**
 * Comprueba si la ontologia cambio desde afuera y, si cambio, descarta todo.
 *
 * Una sola consulta para todas las secciones, no una por cada una. Devuelve el
 * estado leido, que ademas trae si hay cambios sin guardar.
 */
export async function syncStructureCache(projectId: number) {
  const state = await fetchOntologyRevision(projectId);
  const knownEpoch = cachedEpoch.get(projectId);
  // Otra instancia: la ontologia se volvio a leer del archivo, aunque el numero
  // de revision coincida.
  const reloaded = Boolean(state.epoch) && knownEpoch !== undefined && knownEpoch !== state.epoch;
  if (cachedRevision.get(projectId) !== state.revision || reloaded) {
    invalidateStructureCache();
    cachedRevision.set(projectId, state.revision);
    // Lo que se pida ahora trae el suyo.
    cachedEpoch.delete(projectId);
  }
  return state;
}

/** Una seccion, reusando la ultima respuesta si sigue siendo valida. */
async function fetchSectionCached<T extends SectionCommon>(
  projectId: number,
  section: StructureSection,
): Promise<T> {
  const key = `${projectId}:${section}`;
  const cached = cachedSections.get(key) as T | undefined;
  if (cached) return cached;

  const fresh = await fetchSection<T>(projectId, section);
  cachedSections.set(key, fresh);
  cachedRevision.set(projectId, fresh.revision);
  if (fresh.epoch) cachedEpoch.set(projectId, fresh.epoch);
  return fresh;
}

/**
 * El árbol de clases y sus relaciones de herencia.
 *
 * Es lo primero que se pide al abrir el editor.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   La sección núcleo.
 */
export function fetchOntologyCore(projectId: number) {
  return fetchSectionCached<OntologyCore>(projectId, "core");
}

/**
 * Los individuos de la ontología.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   La sección de individuos.
 */
export function fetchOntologyIndividuals(projectId: number) {
  return fetchSectionCached<OntologyIndividuals>(projectId, "individuals");
}

/**
 * Las propiedades de objeto y de datos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   La sección de propiedades.
 */
export function fetchOntologyProperties(projectId: number) {
  return fetchSectionCached<OntologyProperties>(projectId, "properties");
}

/**
 * Una pagina de aserciones de anotacion: las anotaciones de las entidades.
 *
 * El nombre las distingue de las anotaciones de la ontologia misma, que son
 * otra cosa —titulo, version, licencia— y las trae `fetchOntologyAnnotations`.
 *
 * No se cachea como las otras secciones: la respuesta depende de la busqueda y
 * del desplazamiento, y ahora es barata porque el gateway filtra y corta antes
 * de serializar.
 */
export function fetchAnnotationAssertions(
  projectId: number,
  { query = "", offset = 0 }: { query?: string; offset?: number } = {},
) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (offset) params.set("offset", String(offset));
  const queryString = params.toString();

  return requestJson<OntologyAnnotations>(
    editorPath(projectId, `/structure/annotations/${queryString ? `?${queryString}` : ""}`),
  );
}

// Ontologia: subir / elegir / guardar

/**
 * Respuesta de las dos operaciones que cargan una ontologia en el gateway.
 *
 * `missing_imports` son las IRIs de los owl:imports que no se pudieron
 * resolver: la ontologia se carga igual sin ellos, pero los axiomas que venian
 * de ahi no estan, asi que hay que avisarlo.
 */
export type OntologyLoadResult = {
  ok: true;
  iri: string;
  file: string;
  missing_imports: string[];
};

/**
 * Importa un .owl al proyecto.
 *
 * No puede pisar un archivo que ya exista con ese nombre: el backend lo
 * rechaza. Para subir una versión corregida se importa con otro nombre y se
 * la selecciona.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   file: el archivo elegido.
 *
 * Returns:
 *   La ontología cargada, y los imports que no se pudieron resolver.
 */
export function uploadOntology(
  projectId: number,
  file: File,
) {
  const formData = new FormData();
  formData.append("file", file);

  return writeFormData<OntologyLoadResult>(
    editorPath(projectId, "/upload/"),
    formData,
  );
}

/**
 * Cambia cuál de las ontologías del proyecto está activa.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   filename: el .owl que pasa a editarse.
 *
 * Returns:
 *   La ontología cargada, y los imports que no se pudieron resolver.
 */
export function selectOntology(
  projectId: number,
  filename: string,
) {
  return writeJson<OntologyLoadResult>(
    editorPath(projectId, "/ontologies/select/"),
    "POST",
    { filename },
  );
}

/** Lo que devuelve crear, renombrar o eliminar una ontología. */
export type OntologyFileResult = {
  file: string;
  ontology_id?: number;
  /** El guardado que dejó la operación. */
  commit: OntologyCommit | null;
  /** Al eliminar: si era la que estaba abierta. */
  was_current?: boolean;
  /** Al crear: la IRI con la que quedó. */
  iri?: string;
};

/**
 * Crea una ontología vacía en el proyecto y la deja abierta.
 *
 * Como al cargar una, lo que hubiera sin guardar en la abierta se descarta:
 * quien llama pregunta antes.
 *
 * Args:
 *   projectId: el proyecto.
 *   data: el nombre del archivo, la IRI de la ontología y, si tiene, la de
 *     versión.
 *
 * Returns:
 *   El archivo creado y su guardado.
 */
export function createOntology(
  projectId: number,
  data: { filename: string; iri: string; version_iri?: string },
) {
  return writeJson<OntologyFileResult>(
    editorPath(projectId, "/ontologies/create/"),
    "POST",
    data,
  );
}

/**
 * Cambia el nombre del archivo de una ontología. La IRI no cambia.
 *
 * Args:
 *   projectId: el proyecto.
 *   ontologyId: la ontología.
 *   filename: el nombre nuevo; se le agrega `.owl` si falta.
 *   justification: texto opcional para la auditoría.
 *
 * Returns:
 *   El nombre con que quedó y su guardado.
 */
export function renameOntology(
  projectId: number,
  ontologyId: number,
  filename: string,
  justification = "",
) {
  return writeJson<OntologyFileResult>(
    editorPath(projectId, `/ontologies/${ontologyId}/rename/`),
    "POST",
    { filename, justification },
  );
}

/**
 * Saca una ontología del proyecto. Se recupera restaurando cualquiera de sus
 * guardados desde la auditoría.
 *
 * Args:
 *   projectId: el proyecto.
 *   ontologyId: la ontología.
 *   justification: texto opcional para la auditoría.
 *
 * Returns:
 *   El guardado de la eliminación, y si era la que estaba abierta.
 */
export function deleteOntology(
  projectId: number,
  ontologyId: number,
  justification = "",
) {
  return writeJson<OntologyFileResult>(
    editorPath(projectId, `/ontologies/${ontologyId}/delete/`),
    "POST",
    { justification },
  );
}

/** El guardado que produjo una escritura, con su etiqueta y su versión. */
export type OntologyCommit = {
  hash: string;
  /** Etiqueta de la iteracion: v0.1, v0.2, v1.1... */
  label: string;
  /** Version a la que pertenece: v0, v1... */
  version: string;
};

/**
 * Escribe la ontología al archivo y la commitea.
 *
 * Hasta acá los cambios viven solo en memoria del gateway. Este es el
 * momento en que quedan en el disco y en la historia.
 * 
 * Rechaza con 400 y `code: "no_changes"` cuando la ontología quedó igual que
 * en el último commit: no hay estado nuevo que guardar.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   filename: cuál guardar. Por defecto, la activa.
 *   justification: opcional; queda como justificación del guardado en la
 *     auditoría. Exige el permiso JUSTIFY_CHANGES.
 *
 * Returns:
 *   El commit creado.
 */
export function saveOntology(
  projectId: number,
  filename?: string,
  justification?: string,
) {
  // Rechaza con 400 y `code: "no_changes"` cuando la ontologia quedo igual que
  // en el ultimo commit: no hay estado nuevo que guardar. `changes` en false es
  // el otro caso, mas raro: el gateway reescribio el archivo identico y git no
  // encontro nada, asi que no hay commit ni se consume un numero de iteracion.
  return writeJson<{
    ok: true;
    saved_to: string;
    changes: boolean;
    commit: OntologyCommit | null;
  }>(
    editorPath(projectId, "/save/"),
    "POST",
    {
      filename,
      commit_description: justification || undefined,
    },
  );
}

// Clases

/**
 * Crea una clase.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la IRI de la clase nueva.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addClass(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/class/add/"),
    "POST",
    { iri },
  );
}

/**
 * Borra una clase y todo lo que la menciona.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la clase.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeClass(
  projectId: number,
  iri: string,
  withDescendants = false,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/class/remove/"),
    "POST",
    { iri, with_descendants: withDescendants },
  );
}

/** Las clases que cuelgan de esa, en cualquier nivel.
 *
 * Se pide antes de borrar para que el diálogo diga exactamente qué se va a
 * llevar. Sale del mismo recorrido que hace el borrado, así que lo anunciado y
 * lo borrado no pueden diferir.
 *
 * Args:
 *   projectId: el proyecto.
 *   iri: la clase de la que se cuelga.
 *
 * Returns:
 *   Las IRIs descendientes, sin la clase misma.
 */
export function fetchClassDescendants(projectId: number, iri: string) {
  return requestJson<{ descendants: string[] }>(
    editorPath(projectId, `/class/descendants/?iri=${encodeURIComponent(iri)}`),
  );
}

/**
 * Declara que una clase hereda de otra.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   sub: la subclase.
 *   superClass: la superclase.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addSubclass(
  projectId: number,
  sub: string,
  superClass: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/class/subclass/"),
    "POST",
    {
      sub,
      super: superClass,
    },
  );
}

/**
 * Deshace una relación de herencia.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   sub: la subclase.
 *   superClass: la superclase.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeSubclass(
  projectId: number,
  sub: string,
  superClass: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/class/subclass/remove/"),
    "POST",
    {
      sub,
      super: superClass,
    },
  );
}

// Object properties

/**
 * Crea una propiedad de objeto.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad nueva.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addObjectProperty(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/property/add/"),
    "POST",
    { iri },
  );
}

/**
 * Crea una propiedad de objeto con su dominio y su rango.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad nueva.
 *   domain: de qué clase sale.
 *   range: a qué clase llega.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addObjectPropertyWithDetails(
  projectId: number,
  iri: string,
  domain?: string,
  range?: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/property/add/detailed/"),
    "POST",
    {
      iri,
      domain,
      range,
    },
  );
}

/**
 * Borra una propiedad de objeto.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeObjectProperty(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/property/remove/"),
    "POST",
    { iri },
  );
}

/**
 * Le da una característica lógica a una propiedad.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad.
 *   characteristic: cuál: funcional, transitiva, simétrica...
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addPropertyCharacteristic(
  projectId: number,
  iri: string,
  characteristic: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/property/characteristic/add/"),
    "POST",
    {
      iri,
      characteristic,
    },
  );
}

/**
 * Declara que una propiedad es subpropiedad de otra.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   sub: la subpropiedad.
 *   superProperty: la superpropiedad.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addSubobjectProperty(
  projectId: number,
  sub: string,
  superProperty: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/property/subproperty/add/"),
    "POST",
    {
      sub,
      super: superProperty,
    },
  );
}

// Data properties

/**
 * Crea una propiedad de datos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad nueva.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addDataProperty(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/dataproperty/add/"),
    "POST",
    { iri },
  );
}

/**
 * Borra una propiedad de datos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeDataProperty(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/dataproperty/remove/"),
    "POST",
    { iri },
  );
}

/**
 * Configura dominio, rango y si es funcional, en un solo pedido.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: la propiedad.
 *   options: lo que se quiera fijar.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function configDataProperty(
  projectId: number,
  iri: string,
  options: {
    domain?: string;
    range?: string;
    functional?: boolean;
    subOf?: string;
  },
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/dataproperty/config/"),
    "POST",
    {
      iri,
      domain: options.domain,
      range: options.range,
      functional: options.functional,
      sub_of: options.subOf,
    },
  );
}

// Individuos y aserciones

/**
 * Crea un individuo.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: el individuo nuevo.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addIndividual(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/individual/add/"),
    "POST",
    { iri },
  );
}

/**
 * Borra un individuo y sus aserciones.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   iri: el individuo.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeIndividual(
  projectId: number,
  iri: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/individual/remove/"),
    "POST",
    { iri },
  );
}

/**
 * Declara que un individuo pertenece a una clase.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   individual: el individuo.
 *   owlClass: la clase.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addClassAssertion(
  projectId: number,
  individual: string,
  owlClass: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/assertion/class/add/"),
    "POST",
    {
      individual,
      class: owlClass,
    },
  );
}

/**
 * Deshace la pertenencia de un individuo a una clase.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   individual: el individuo.
 *   owlClass: la clase.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeClassAssertion(
  projectId: number,
  individual: string,
  owlClass: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/assertion/class/remove/"),
    "POST",
    {
      individual,
      class: owlClass,
    },
  );
}

/**
 * Relaciona dos individuos a través de una propiedad.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   subject: el individuo de origen.
 *   property: la propiedad.
 *   object: el individuo de destino.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addObjectPropertyAssertion(
  projectId: number,
  subject: string,
  property: string,
  object: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/object_property/add/",
    ),
    "POST",
    {
      subject,
      property,
      object,
    },
  );
}

/**
 * Deshace una relación entre dos individuos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   subject: el individuo de origen.
 *   property: la propiedad.
 *   object: el individuo de destino.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeObjectPropertyAssertion(
  projectId: number,
  subject: string,
  property: string,
  object: string,
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/object_property/remove/",
    ),
    "POST",
    {
      subject,
      property,
      object,
    },
  );
}

/**
 * Le da un valor a un individuo.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   individual: el individuo.
 *   property: la propiedad de datos.
 *   value: el valor.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function addDataPropertyAssertion(
  projectId: number,
  individual: string,
  property: string,
  value: string,
  type: DataValueType = { datatype: "", lang: "" },
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/data_property/add/",
    ),
    "POST",
    {
      individual,
      property,
      value,
      datatype: type.datatype,
      lang: type.lang,
    },
  );
}

/**
 * El tipo de un valor de datos.
 *
 * `datatype` vacío deja que el backend tome el rango de la propiedad; `lang`
 * es para un texto con idioma.
 */
export type DataValueType = { datatype: string; lang: string };

/**
 * Quita un valor de un individuo.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   individual: el individuo.
 *   property: la propiedad de datos.
 *   value: el valor.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeDataPropertyAssertion(
  projectId: number,
  individual: string,
  property: string,
  value: string,
  type: DataValueType = { datatype: "", lang: "" },
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/data_property/remove/",
    ),
    "POST",
    {
      individual,
      property,
      value,
      // Con el tipo se quita ese y no otro con el mismo texto.
      datatype: type.datatype,
      lang: type.lang,
    },
  );
}

// Anotaciones

/**
 * Anota una entidad: una etiqueta, un comentario.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   subject: la entidad anotada.
 *   property: qué anotación.
 *   value: el texto.
 *   lang: código de idioma, si aplica.
 *   datatype: tipo del valor, si no es texto suelto.
 *
 * Returns:
 *   La confirmación del gateway.
 */
/**
 * Cambia una anotación por otra, en una sola operación.
 *
 * No hay forma de editar un axioma: se quita y se pone otro. Hacerlo en dos
 * llamadas desde acá perdía las anotaciones **del axioma** —los `hasDbXref` de
 * una definición de GO—, porque la nueva se armaba de cero.
 */
export function editAnnotationAssertion(
  projectId: number,
  subject: string,
  before: { property: string; value: string; lang?: string; datatype?: string },
  after: { property: string; value: string; lang?: string; datatype?: string },
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/assertion/annotation/edit/"),
    "POST",
    { subject, before, after },
  );
}

/** Los conteos de la ficha. Van sueltos porque el gateway agrega y quita
 *  métricas sin que esto tenga que enterarse. */
export type OntologyCounts = Record<string, number>;

/**
 * Un owl:imports de la ontología abierta.
 *
 * `project` se cargó de un archivo del proyecto, `web` se bajó de la IRI y
 * `missing` no se pudo cargar. `document` es el archivo o la dirección.
 */
export type OntologyImport = {
  iri: string;
  source: "project" | "web" | "missing";
  document: string;
};

/** Lo que separa un número de la ficha de lo que lista su pestaña. */
export type OntologyEntityExtras = {
  imported?: number;
  standard?: number;
  deprecated?: number;
};

/** La ficha de la ontología abierta. */
export type OntologyOverview = {
  has_ontology: boolean;
  /** El gateway que respondió es anterior a esta pantalla. */
  stale_gateway: boolean;
  iri: string;
  version_iri: string;
  /** Los owl:imports declarados y de dónde se cargó cada uno. */
  imports: OntologyImport[];
  /** Los prefijos que el documento declara: nombre corto a espacio de nombres. */
  prefixes: Record<string, string>;
  /** Cuántas clases, propiedades, individuos y tipos de datos son de este
   *  documento, sin los del vocabulario estándar (XSD, RDF, RDFS, OWL). */
  entity_counts: OntologyCounts;
  /** Lo que la pestaña de cada tipo lista además (`imported`: las que suman
   *  los imports; `standard`: las del estándar) o deja afuera (`deprecated`:
   *  las clases obsoletas, fuera del árbol). Sin la clave, cero. */
  entity_extras: Record<string, OntologyEntityExtras>;
  /** Cuántos axiomas hay, en total y por tipo. */
  axiom_counts: OntologyCounts;
  /** Cuántos axiomas hay de cada tipo, por su nombre en la OWL API
   *  (`SubClassOf`, `ClassAssertion`…). Vacío con un gateway anterior. */
  axioms_by_type: OntologyCounts;
};

/**
 * Qué es y de qué tamaño es la ontología abierta.
 *
 * No es `fetchOntologyInfo`: eso trae la lista entera de clases, propiedades
 * e individuos, y acá solo se muestran los totales.
 */
export async function fetchOntologyOverview(projectId: number) {
  const data = await requestJson<Partial<OntologyOverview>>(
    editorPath(projectId, "/ontology-overview/"),
  );
  const hasOntology = data.has_ontology ?? false;
  return {
    has_ontology: hasOntology,
    // Con una ontología abierta, el gateway siempre manda los conteos. Que
    // falten solo puede significar que la JVM que contesta tiene las clases de
    // antes de recompilar, y entonces tampoco mandó los prefijos: sin esto la
    // pantalla afirmaría que el documento no declara ninguno.
    stale_gateway: hasOntology && data.entity_counts === undefined,
    iri: data.iri ?? "",
    version_iri: data.version_iri ?? "",
    // Un gateway anterior mandaba solo las IRIs.
    imports: (data.imports ?? []).map((item: OntologyImport | string) =>
      typeof item === "string"
        ? { iri: item, source: "project" as const, document: "" }
        : item,
    ),
    prefixes: data.prefixes ?? {},
    entity_counts: data.entity_counts ?? {},
    entity_extras: data.entity_extras ?? {},
    axiom_counts: data.axiom_counts ?? {},
    axioms_by_type: data.axioms_by_type ?? {},
  } satisfies OntologyOverview;
}

/** Cómo se nombran unas entidades, y los prefijos del documento. */
export type EntityNames = {
  /** Solo las que tienen etiqueta en el modo del usuario; el resto va por su IRI. */
  names: Record<string, string>;
  /** Nombre corto con sus dos puntos (`pizza:`) → espacio de nombres. */
  prefixes: Record<string, string>;
  /** La IRI de la ontología, para reconocer sus entidades. Falta con un
   *  gateway anterior. */
  ontology_iri?: string;
};

/**
 * Los nombres de estas entidades con el modo "Mostrar como" del usuario.
 *
 * Es para las pantallas que muestran IRIs sin tener la ontología cargada,
 * como la auditoría: así nombran las entidades igual que el editor.
 *
 * Args:
 *   projectId: el proyecto.
 *   iris: las IRIs a nombrar.
 *
 * Returns:
 *   Los nombres y los prefijos. Vacíos si el proyecto no tiene ontología.
 */
export function fetchEntityNames(projectId: number, iris: string[]) {
  return writeJson<EntityNames>(editorPath(projectId, "/names/"), "POST", { iris });
}

/**
 * Cambia la IRI de la ontología y la de versión.
 *
 * No toca ninguna entidad: las clases y las propiedades conservan sus IRIs.
 */
export function setOntologyId(
  projectId: number,
  iri: string,
  versionIri: string,
) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/ontology-id/"), "POST", {
    iri,
    version_iri: versionIri,
  });
}

/**
 * Agrega, cambia o quita un prefijo del documento.
 *
 * Los nombres van sin los dos puntos; vacío es el prefijo por defecto.
 */
export function editPrefix(
  projectId: number,
  change:
    | { action: "add"; name: string; iri: string }
    | { action: "edit"; oldName: string; name: string; iri: string }
    | { action: "remove"; oldName: string },
) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/prefixes/"), "POST", {
    action: change.action,
    old_name: "oldName" in change ? change.oldName : null,
    name: "name" in change ? change.name : "",
    iri: "iri" in change ? change.iri : "",
  });
}

/**
 * Agrega o quita un owl:imports.
 *
 * Agregar carga lo importado —primero de los archivos del proyecto, si no de
 * la IRI— y falla si no se puede. `missing_imports` trae lo que el import
 * trae a su vez y no se pudo cargar: la ontología queda sin esos axiomas,
 * igual que al abrirla.
 */
export function editImport(projectId: number, action: "add" | "remove", iri: string) {
  return writeJson<{ ok: true; missing_imports?: string[] }>(
    editorPath(projectId, "/imports/"),
    "POST",
    { action, iri },
  );
}

/**
 * Cómo se arma la IRI de las entidades nuevas del proyecto.
 *
 * Los mismos pasos que la pestaña "New entities" de Protégé: la IRI es
 * inicio + separador + final. El final es el nombre que se escribe o un
 * identificador generado; con identificador, lo escrito va a la etiqueta.
 *
 * Los extremos del rango van como texto porque pueden pasar del entero de 32
 * bits; vacíos, no hay rango.
 */
export type NamingPolicy = {
  /** Con qué termina la IRI: el nombre escrito o un identificador. */
  mode: "name" | "id";
  /** Con qué empieza: la IRI de la ontología o una escrita a mano. */
  iri_start: "ontology" | "specified";
  /** La IRI escrita a mano, sin el separador. */
  iri_base: string;
  /** Vacío solo sin política guardada: se respeta el que traiga la ontología. */
  separator: "#" | "/" | ":" | "";
  id_kind: "numeric" | "uuid";
  id_prefix: string;
  id_suffix: string;
  /** Cuántas cifras lleva el número, completando con ceros a la izquierda. */
  id_digits: number;
  range_start: string;
  range_end: string;
  /** Dónde va lo escrito; vacío es `rdfs:label`. */
  label_property: string;
  label_lang: string;
};

/** Lo que la ontología sugiere, con cuántas clases siguen el patrón. */
export type NamingSuggestion = Omit<NamingPolicy, "range_start" | "range_end"> & {
  matching: number;
  total: number;
};

export function fetchNamingPolicy(projectId: number) {
  return requestJson<NamingPolicy>(editorPath(projectId, "/naming/"));
}

export function fetchNamingSuggestion(projectId: number) {
  return requestJson<NamingSuggestion>(editorPath(projectId, "/naming/suggestion/"));
}

/** Guarda la política. El backend la valida con las mismas reglas con las que
 *  después crea, y devuelve cómo quedó. */
export function saveNamingPolicy(projectId: number, policy: NamingPolicy) {
  return writeJson<NamingPolicy>(editorPath(projectId, "/naming/save/"), "POST", policy);
}

/**
 * Cómo quedaría la próxima entidad con esa política, sin crearla.
 *
 * `namespace` es todo lo que va antes del final; `iri`, la IRI entera cuando
 * termina con un identificador —con UUID, una de ejemplo—.
 */
export function previewNextEntityIri(projectId: number, policy: NamingPolicy) {
  const params = new URLSearchParams(
    Object.entries(policy).map(([key, value]) => [key, String(value)]),
  );
  return requestJson<{ namespace: string; iri?: string }>(
    editorPath(projectId, `/naming/next/?${params}`),
  );
}

/**
 * Crea una entidad con el siguiente identificador y su etiqueta, en un solo
 * cambio. Devuelve la IRI, para seguir con lo demás: el dominio de una
 * propiedad, la clase de un individuo.
 */
export function createEntityWithId(
  projectId: number,
  kind: "class" | "object" | "data" | "annotation" | "datatype" | "individual",
  label: string,
) {
  return writeJson<{ iri: string }>(editorPath(projectId, "/entity/create-with-id/"), "POST", {
    kind,
    label,
  });
}

/** Una anotación de un axioma, tal como la manda y la recibe el backend. */
export type AxiomAnnotation = {
  property: string;
  value: string;
  lang: string;
  datatype: string;
};

/** Las anotaciones de un axioma. */
export async function fetchAxiomAnnotations(projectId: number, subject: string, key: string) {
  const data = await requestJson<{ annotations?: AxiomAnnotation[] }>(
    editorPath(
      projectId,
      `/axiom/annotations/?subject=${encodeURIComponent(subject)}&key=${encodeURIComponent(key)}`,
    ),
  );
  return data.annotations ?? [];
}

/**
 * Reemplaza las anotaciones de un axioma por las de la lista.
 *
 * Agregar, editar y quitar son casos de esto: la pantalla arma la lista nueva
 * y el backend la aplica de una vez. Las que vuelven tal cual llegaron se
 * reusan, así no se pierde lo que traen adentro.
 */
export function setAxiomAnnotations(
  projectId: number,
  subject: string,
  key: string,
  annotations: AxiomAnnotation[],
) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/axiom/annotations/set/"), "POST", {
    subject,
    key,
    annotations,
  });
}

/** Un axioma que usa a una entidad, con las IRIs enteras: el nombre se
 *  resuelve al dibujar, con el modo de etiqueta elegido. */
export type UsageAxiom = { typeId: string; manchesterIris: string };

/** Los usos que hace de una entidad otra en particular. */
export type UsageGroup = {
  /** Quién la usa. Vacío para un axioma general, que no es de nadie. */
  subject: string;
  /** Qué es quien la usa: `OntologyClass`, `ObjectProperty`, `DataProperty`,
   *  `Individual`, o vacío si no es ninguna de esas. */
  kind: string;
  axioms: UsageAxiom[];
};

export type EntityUsage = {
  /** Cuántos axiomas la usan, aunque no vengan todos descritos. */
  total: number;
  truncated: boolean;
  groups: UsageGroup[];
};

/** Dónde se usa una entidad: los axiomas de otras que la nombran. */
export function fetchEntityUsage(projectId: number, iri: string) {
  return requestJson<EntityUsage>(
    editorPath(projectId, `/entity/usage/?iri=${encodeURIComponent(iri)}`),
  );
}

/** Las sintaxis en las que se puede exportar. La clave es la que entiende
 *  el backend; el orden es el del selector. */
export const EXPORT_FORMATS = [
  { value: "rdfxml", label: "RDF/XML (.owl)", extension: "owl" },
  { value: "turtle", label: "Turtle (.ttl)", extension: "ttl" },
  { value: "owlxml", label: "OWL/XML (.owx)", extension: "owx" },
  { value: "functional", label: "Sintaxis funcional (.ofn)", extension: "ofn" },
  { value: "manchester", label: "Manchester (.omn)", extension: "omn" },
] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number]["value"];

/**
 * Descarga la última versión guardada de la ontología en otra sintaxis.
 *
 * Con `fetch` y no con un enlace: convertir una ontología grande tarda, y un
 * enlace no deja mostrar que está en curso ni decir qué salió mal —un error
 * bajaba como un archivo con el JSON adentro—.
 *
 * El nombre del archivo lo decide el backend, en `Content-Disposition`.
 */
export async function downloadOntologyExport(projectId: number, format: ExportFormat) {
  const response = await fetchServer(
    `${API_BASE_URL}${editorPath(projectId, `/export/?format=${format}`)}`,
    { credentials: "include" },
  );

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw apiError(data);
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  // El respaldo es por si el encabezado no llega —un proxy que lo saca—: con
  // la extensión correcta, que es lo que decide con qué se abre el archivo.
  const extension = EXPORT_FORMATS.find((option) => option.value === format)?.extension;
  const fileName =
    /filename="([^"]+)"/.exec(disposition)?.[1] ?? `ontologia.${extension ?? "owl"}`;

  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = fileName;
  link.click();
  // Se suelta en el siguiente ciclo: soltarlo en el mismo que el clic corta
  // la descarga en algunos navegadores antes de que empiece.
  window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

/** Una anotación de la ontología misma. */
export type OntologyAnnotation = {
  property: string;
  value: string;
  lang: string;
  datatype: string;
};

/**
 * Las anotaciones del documento, no las de una entidad.
 *
 * Título, versión, autoría y licencia: lo primero que mira cualquiera que
 * reciba un `.owl`.
 */
export async function fetchOntologyAnnotations(projectId: number) {
  const data = await requestJson<{
    has_ontology: boolean;
    annotations?: OntologyAnnotation[];
  }>(editorPath(projectId, "/ontology-annotations/"));
  return data.annotations ?? [];
}

/** Anota la ontología misma. */
export function addOntologyAnnotation(
  projectId: number,
  property: string,
  value: string,
  { lang = "", datatype = "" }: { lang?: string; datatype?: string } = {},
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/ontology-annotation/add/"),
    "POST",
    { property, value, lang, datatype },
  );
}

/** Cambia una anotación de la ontología por otra, conservándole las suyas. */
export function editOntologyAnnotation(
  projectId: number,
  before: { property: string; value: string; lang?: string; datatype?: string },
  after: { property: string; value: string; lang?: string; datatype?: string },
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/ontology-annotation/edit/"),
    "POST",
    { before, after },
  );
}

/** Quita una anotación de la ontología. Los cuatro campos tienen que coincidir. */
export function removeOntologyAnnotation(
  projectId: number,
  property: string,
  value: string,
  { lang = "", datatype = "" }: { lang?: string; datatype?: string } = {},
) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/ontology-annotation/remove/"),
    "POST",
    { property, value, lang, datatype },
  );
}

/** Una propiedad con la que se puede anotar. */
export type AnnotationProperty = { iri: string; label: string };

/**
 * Con qué se puede anotar: las de la ontología más las estándar.
 *
 * El formulario ofrecía `rdfs:label` y `rdfs:comment` escritas a mano, y con
 * eso no se puede anotar de verdad: una definición, un sinónimo o la
 * procedencia no tenían dónde ir.
 */
export async function fetchAnnotationProperties(projectId: number) {
  const data = await requestJson<{
    has_ontology: boolean;
    properties?: AnnotationProperty[];
  }>(editorPath(projectId, "/annotation-properties/"));
  return data.properties ?? [];
}

/** Crea una propiedad de anotación propia, para un vocabulario que no está. */
export function addAnnotationProperty(projectId: number, iri: string) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/annotation-property/add/"),
    "POST",
    { iri },
  );
}

/** Las refactorizaciones de una clase, como las del menú de Protégé. */
export type ClassRefactor =
  | "disjoint_subclasses"
  | "covering"
  | "closure"
  | "to_defined"
  | "to_primitive";

/**
 * Lo que haría una refactorización: los axiomas que entran y los que salen,
 * en Manchester con las IRIs enteras. La clausura trae además qué
 * propiedades se pueden cerrar y con qué rellenos.
 */
export type RefactorPlan = {
  add: string[];
  remove: string[];
  candidates?: { property: string; fillers: string[] }[];
};

/** Muestra qué haría una refactorización, sin aplicarla. */
export function previewClassRefactor(
  projectId: number,
  action: ClassRefactor,
  iri: string,
  properties?: string[],
) {
  const params = new URLSearchParams({ action, iri });
  if (properties) params.set("properties", properties.join(","));
  return requestJson<RefactorPlan>(editorPath(projectId, `/class/refactor/?${params}`));
}

/** Aplica una refactorización. */
export function applyClassRefactor(
  projectId: number,
  action: ClassRefactor,
  iri: string,
  properties?: string[],
) {
  return writeJson<RefactorPlan>(editorPath(projectId, "/class/refactor/apply/"), "POST", {
    action,
    iri,
    ...(properties ? { properties } : {}),
  });
}

/** Los espacios de nombres de las entidades propias, con cuántas tiene cada uno. */
export async function fetchNamespaces(projectId: number) {
  const data = await requestJson<{ namespaces?: { namespace: string; count: number }[] }>(
    editorPath(projectId, "/namespaces/"),
  );
  return data.namespaces ?? [];
}

/** Muda todas las entidades propias de un espacio de nombres a otro. */
export function changeNamespace(projectId: number, oldNamespace: string, newNamespace: string) {
  return writeJson<{ renamed: number }>(editorPath(projectId, "/namespaces/change/"), "POST", {
    old: oldNamespace,
    new: newNamespace,
  });
}

/** Una definición de un tipo de dato: un rango de datos en Manchester. */
export type DatatypeDefinition = {
  expression: string;
  imported: boolean;
  removable: boolean;
  axiomKey?: string;
  annotationCount?: number;
};

/** Todo lo que se sabe de un tipo de dato. */
export type DatatypeDetails = {
  iri: string;
  /** De XSD o de OWL: lo define el estándar y no se edita. */
  builtin: boolean;
  annotations: AnnotationAssertion[];
  definitions: DatatypeDefinition[];
};

export function fetchDatatypeDetails(projectId: number, iri: string) {
  return requestJson<DatatypeDetails>(
    editorPath(projectId, `/datatype/details/?iri=${encodeURIComponent(iri)}`),
  );
}

/**
 * Declara, elimina o define un tipo de dato.
 *
 * `define` y `undefine` llevan la definición en Manchester, como
 * `xsd:integer[>= 18]`.
 */
export function editDatatype(
  projectId: number,
  change:
    | { action: "add" | "remove"; iri: string }
    | { action: "define" | "undefine"; iri: string; expression: string },
) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/datatype/"), "POST", change);
}

/** Elimina una propiedad de anotación, con cada anotación hecha con ella. */
export function removeAnnotationProperty(projectId: number, iri: string) {
  return writeJson<{ ok: true }>(
    editorPath(projectId, "/annotation-property/remove/"),
    "POST",
    { iri },
  );
}

/** Agrega una cadena: seguir `chain` en orden implica `superProperty`. */
export function addPropertyChain(projectId: number, chain: string[], superProperty: string) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/property/chain/add/"), "POST", {
    chain,
    super: superProperty,
  });
}

/** Quita una cadena. */
export function removePropertyChain(projectId: number, chain: string[], superProperty: string) {
  return writeJson<{ ok: true }>(editorPath(projectId, "/property/chain/remove/"), "POST", {
    chain,
    super: superProperty,
  });
}

export function addAnnotationAssertion(
  projectId: number,
  subject: string,
  property: string,
  value: string,
  lang = "",
  datatype = "",
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/annotation/add/",
    ),
    "POST",
    {
      subject,
      property,
      value,
      lang,
      datatype,
    },
  );
}

/**
 * Quita una anotación de una entidad.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   subject: la entidad anotada.
 *   property: qué anotación.
 *   value: el texto.
 *   lang: código de idioma, si aplica.
 *   datatype: tipo del valor, si no es texto suelto.
 *
 * Returns:
 *   La confirmación del gateway.
 */
export function removeAnnotationAssertion(
  projectId: number,
  subject: string,
  property: string,
  value: string,
  lang = "",
  datatype = "",
) {
  return writeJson<{ ok: true }>(
    editorPath(
      projectId,
      "/assertion/annotation/remove/",
    ),
    "POST",
    {
      subject,
      property,
      value,
      lang,
      datatype,
    },
  );
}

// Renombrado

export function renameEntity(
  projectId: number,
  oldIri: string,
  newIri: string,
  allowMerge = false,
) {
  return writeJson<{ ok: true; merged: boolean }>(
    editorPath(projectId, "/entity/rename/"),
    "POST",
    {
      old_iri: oldIri,
      new_iri: newIri,
      allow_merge: allowMerge,
    },
  );
}

// Modo edicion
//
// Dentro de un proyecto edita un solo usuario a la vez. El modo se toma
// explicitamente y se sostiene con heartbeats mientras el editor este abierto:
// sin tomarlo, todos los endpoints que modifican responden 409.
//
// Vive bajo /api/versioning/ y no bajo /api/editor/ porque el lock es parte del
// ciclo de versiones: no se puede cerrar una version mientras alguien edita, ni
// editar mientras hay un cierre esperando aprobacion.

export type EditingStatus = {
  /** Si quien pregunta puede editar según sus roles actuales, calculado por el
   *  servidor. Manda sobre la copia de los roles que tenga la pantalla. */
  can_edit: boolean;
  locked: boolean;
  locked_by_me: boolean;
  /** Nombre de usuario de quien lo tiene. */
  locked_by: string | null;
  /** Como se lo muestra: el nombre completo si lo cargo. */
  locked_by_name?: string | null;
  acquired_at: string | null;
  last_heartbeat: string | null;
  can_acquire: boolean;
  finish_pending: boolean;
  /** La ontología que quien tiene el modo edición está cargando, con cuándo
   *  empezó. La ve todo el proyecto; null si no se carga nada. */
  loading?: { file: string; since: string } | null;

  /** Solo en la respuesta de acquire: se tomo un lock vencido de otro usuario
   * y se descartaron sus cambios sin guardar. */
  took_over?: boolean;

  /** Solo en la respuesta de release. */
  released?: boolean;
};

/**
 * La ruta de los endpoints del modo edición de un proyecto.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *   action: qué acción, si es alguna en particular.
 *
 * Returns:
 *   La ruta completa.
 */
function editingPath(
  projectId: number,
  action = "",
) {
  return `/api/versioning/projects/${projectId}/editing/${action}`;
}

/**
 * Quién tiene el modo edición de este proyecto.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   El estado: quién lo tiene, desde cuándo, y si se puede tomar.
 */
export function fetchEditingStatus(projectId: number) {
  return requestJson<EditingStatus>(
    editingPath(projectId),
  );
}

/**
 * Toma el modo edición.
 *
 * Sin el modo tomado, todo endpoint que modifique responde 409.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   El estado del modo edición ya tomado.
 */
export function acquireEditing(projectId: number) {
  return writeJson<EditingStatus>(
    editingPath(projectId, "acquire/"),
    "POST",
  );
}

/**
 * Avisa que se sigue editando, para que el modo no venza.
 *
 * El backend lo vence a los diez minutos sin señales. Se manda cada minuto,
 * que deja margen para baches de red.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   El estado del modo edición.
 */
export function sendEditingHeartbeat(projectId: number) {
  return writeJson<EditingStatus>(
    editingPath(projectId, "heartbeat/"),
    "POST",
  );
}

/**
 * Suelta el modo edición, descartando lo que no se haya guardado.
 *
 * Los cambios sin guardar se pierden, así que hay que avisar antes.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 *
 * Returns:
 *   El estado del modo edición ya libre.
 */
export function releaseEditing(projectId: number) {
  return writeJson<EditingStatus>(
    editingPath(projectId, "release/"),
    "POST",
  );
}

/**
 * Avisa que la página se está yendo, para que el modo edición venza enseguida
 * si no vuelve. Es lo que hace que cerrar la pestaña lo suelte sin que recargar
 * lo pierda: ver `announce_leaving` en el backend.
 *
 * Va aparte de los demás pedidos por lo mismo que `deactivateReasonerOnUnload`.
 * Es best-effort: un cierre forzado o un corte de luz no mandan nada, y ahí el
 * lock vence solo a los diez minutos.
 *
 * Args:
 *   projectId: el proyecto cuya ontología se está editando.
 */
export function announceEditingLeaving(projectId: number) {
  return fetch(`${API_BASE_URL}${editingPath(projectId, "leaving/")}`, {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: { "X-CSRFToken": getCookie("csrftoken") },
  }).catch(() => undefined);
}

/** Aserta de una vez todos los axiomas que dedujo el razonador. */
export function materializeInferredAxioms(projectId: number) {
  return writeJson<MaterializeInferredAxiomsResult>(
    editorPath(projectId, "/reasoner/materialize/"),
    "POST",
    {},
  );
}
