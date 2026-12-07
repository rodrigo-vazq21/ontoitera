// Sintaxis Manchester: el vocabulario y la conversión entre lo que se muestra
// y lo que entiende el parser.
//
// Vive fuera del editor porque lo usan el campo de expresiones, el formulario
// de axiomas y el panel de detalle, y porque son funciones de texto sin nada
// de React: así se pueden leer —y probar— sin montar una pantalla.
import { localName } from "../ontology/iri";

/**
 * Las palabras que son sintaxis y no nombres de entidad.
 *
 * Incluye los encabezados de frame de la sintaxis Manchester "real" (p. ej.
 * `Class: X SubClassOf: ...`). El backend acepta tanto esa forma como la
 * compacta (`X SubClassOf ...`), y siempre entrega la forma con frame cuando
 * el tipo de axioma la soporta.
 */
export const MANCHESTER_KEYWORDS = [
  "Class",
  "ObjectProperty",
  "DataProperty",
  "Individual",
  "AnnotationProperty",
  "Datatype",
  "SubClassOf",
  "SubPropertyOf",
  "EquivalentTo",
  "EquivalentClasses",
  "EquivalentProperties",
  "DisjointClasses",
  "DisjointProperties",
  "DisjointUnion",
  "DisjointUnionOf",
  "DisjointWith",
  "InverseOf",
  "Domain",
  "Range",
  "Characteristics",
  "Functional",
  "InverseFunctional",
  "Transitive",
  "Symmetric",
  "Asymmetric",
  "Reflexive",
  "Irreflexive",
  "Types",
  "Facts",
  "SameAs",
  "DifferentFrom",
  "HasKey",
  "Type",
  "some",
  "only",
  "min",
  "max",
  "exactly",
  "value",
  "and",
  "or",
  "not",
  "inverse",
  "self",
  "that",
  "Thing",
  "Nothing",
];

/**
 * Las entidades de OWL que se escriben con su palabra reservada.
 *
 * Nunca se convierten a IRI: así las escribe el gateway, y es la forma que su
 * parser lee siempre. `hasBase min 1 <…owl#Thing>`, en cambio, no lo lee.
 */
const OWL_RESERVED_NAMES = [
  "owl:Thing",
  "owl:Nothing",
  "owl:topObjectProperty",
  "owl:bottomObjectProperty",
  "owl:topDataProperty",
  "owl:bottomDataProperty",
];

/** Los cuantificadores: después de uno viene un relleno, no otra propiedad. */
export const QUANTIFIER_WORDS = ["some", "only", "min", "max", "exactly", "value"];

/**
 * Un nombre con prefijo: `pizza:Margherita`, o `:Margherita` con el prefijo
 * por defecto.
 *
 * Es como nombra el modo "Nombre con prefijo", y Manchester lo lee como una sola
 * pieza. Lo que va después de los dos puntos tiene que estar pegado: `Class: X`
 * es un encabezado de frame seguido de un nombre, no un nombre con prefijo.
 */
const PREFIXED_NAME = "(?:[A-Za-z_][\\w.-]*)?:\\w[\\w.-]*";

/** Un nombre que se puede escribir suelto, sin comillas: una palabra o uno con prefijo. */
const BARE_NAME = new RegExp(`^(?:[A-Za-z_][\\w.-]*|${PREFIXED_NAME})$`);

/**
 * Una IRI entera entre ángulos.
 *
 * Es el nombre que se ve en los modos con prefijo cuando ningún prefijo le
 * corresponde a la entidad, como en Protégé; así escrita, Manchester ya la lee.
 */
const BRACKETED_IRI = /^<[^<>\s]+>$/;

/**
 * Un nombre escrito como se escribe en Manchester.
 *
 * Suelto si se puede; entre comillas simples si no. Hace falta desde que el
 * campo trabaja con el nombre que se ve y no con el final de la IRI: una
 * etiqueta puede tener espacios (`molecular function`), empezar con un dígito
 * o coincidir con una palabra reservada, y así escrita el parser la leería
 * como otra cosa. Es lo mismo que hace Protégé.
 *
 * Args:
 *   name: el nombre visible de la entidad.
 *
 * Returns:
 *   El nombre listo para insertar en una expresión.
 */
export function manchesterToken(name: string): string {
  if (BRACKETED_IRI.test(name)) {
    return name;
  }
  if (BARE_NAME.test(name) && !MANCHESTER_KEYWORDS.includes(name)) {
    return name;
  }
  return "'" + name.split("'").join("\\'") + "'";
}

/**
 * Reemplaza las IRIs de una expresión Manchester por nombres legibles.
 *
 * El gateway entrega la expresión con IRIs completas porque ese texto vuelve
 * al parser al editar. Para leerla en pantalla, una sola IRI de pizza ocupa
 * tres renglones.
 *
 * Args:
 *   text: la expresión con IRIs entre ángulos.
 *   nameOf: cómo nombrar cada entidad. Por defecto el final de la IRI; las
 *     pantallas le pasan el que respeta el modo elegido.
 *   quote: si un nombre que lo necesite se entrecomilla. Lo pide el campo
 *     editable, cuyo texto tiene que volver a parsearse; para mostrar y nada
 *     más, las comillas son ruido.
 *
 * Returns:
 *   La misma expresión con nombres legibles.
 */
export function shortenManchesterText(
  text: string,
  nameOf: (iri: string) => string = localName,
  { quote = false }: { quote?: boolean } = {},
): string {
  return replaceIris(text, (iri) => (quote ? manchesterToken(nameOf(iri)) : nameOf(iri)));
}

/**
 * Cambia cada `<IRI>` de un texto, salvo las que están adentro de un literal.
 *
 * Lo que va entre comillas dobles es un valor y se muestra tal cual: un
 * literal que dice `"<http://…#PizzaBase> fina"` tiene que verse así, y no como
 * `"PizzaBase fina"`, que es otro valor. Una IRI no lleva espacios, así que
 * las facetas de un tipo de dato (`[<= 18, >= 5]`) tampoco se confunden.
 *
 * Args:
 *   text: Manchester o sintaxis funcional, con IRIs entre ángulos.
 *   replace: qué poner en lugar de cada una; recibe la IRI y el texto entero.
 *
 * Returns:
 *   El texto con las IRIs cambiadas.
 */
export function replaceIris(text: string, replace: (iri: string, whole: string) => string): string {
  return text.replace(/"(?:[^"\\]|\\.)*"|<([^<>\s]+)>/g, (match: string, iri?: string) =>
    iri === undefined ? match : replace(iri, match),
  );
}

/**
 * Un literal, un nombre entre comillas o uno suelto.
 *
 * El literal va primero y se devuelve tal cual: lo que va entre comillas
 * dobles es un valor de texto, y sus palabras no son nombres. Sin esto,
 * `hasName value "PizzaBase fina"` se guardaba como
 * `"<http://…#PizzaBase> fina"`. El idioma (`@es`) es parte del literal; el
 * tipo después de `^^` (`xsd:string`) sí es un nombre y sigue su camino.
 *
 * El nombre citado va antes que el suelto para que `'a b'` se lea entero y no
 * como dos tokens, y el que lleva prefijo antes que la palabra suelta para que
 * `pizza:Margherita` no se corte en los dos puntos. Una IRI entera entre `< >`
 * también se deja: es como se escribe una entidad cuyo nombre y final de IRI
 * comparten otras (ver `manchesterNames`), y el nombre que se ve de una sin
 * prefijo en los modos con prefijo.
 */
const NAME_TOKEN = new RegExp(
  `"(?:[^"\\\\]|\\\\.)*"(?:@[A-Za-z][\\w-]*)?|<[^<>\\s]+>|'((?:[^'\\\\]|\\\\.)*)'|${PREFIXED_NAME}|[A-Za-z_][\\w.-]*`,
  "g",
);

/** Qué entidades responden a cada nombre, y cómo escribir cada una sin dudas. */
export type ManchesterNames = {
  /** Las IRIs que responden a un nombre. Más de una es un nombre ambiguo. */
  owners: (name: string) => string[];
  /**
   * Cómo escribir una entidad para que la conversión la encuentre: su nombre
   * visible; si otra entidad lo comparte, el final de su IRI; y si también
   * ese se repite, la IRI entera entre < >. Una IRI que no es de ninguna
   * entidad conocida se escribe con `shown`.
   */
  tokenFor: (iri: string, shown: string) => string;
};

/**
 * Los nombres con que se escriben las entidades en Manchester.
 *
 * Cada entidad responde a dos: el que se ve —el del modo "Mostrar como"— y el
 * final de su IRI. El primero es el que la persona escribe, porque es el que
 * la pantalla muestra, igual que en Protégé; el segundo se acepta igual, para
 * no romperle la costumbre a quien lo escribía así y porque una entidad sin
 * etiqueta no tiene otro.
 *
 * Un nombre que comparten dos entidades no se resuelve a ninguna: es mejor
 * avisar que adivinar mal. Pasa con datos reales: en la pizza, FourSeasons y
 * QuattroFormaggi tienen la misma etiqueta en portugués, "QuatroQueijos". Para
 * esas, `tokenFor` da otra forma de escribirlas que sí es única, y es la que
 * usan el texto que se edita y el autocompletado.
 *
 * Args:
 *   knownEntities: las entidades de la ontología, con su nombre visible.
 *
 * Returns:
 *   Las consultas sobre esos nombres.
 */
export function manchesterNames(knownEntities: readonly { value: string; label: string }[]): ManchesterNames {
  const byName = new Map<string, Set<string>>();
  const known = new Set<string>();
  const add = (name: string, iri: string) => {
    if (!name) return;
    let iris = byName.get(name);
    if (!iris) {
      iris = new Set();
      byName.set(name, iris);
    }
    iris.add(iri);
  };
  for (const entity of knownEntities) {
    add(entity.label, entity.value);
    add(localName(entity.value), entity.value);
    known.add(entity.value);
  }

  const onlyOf = (name: string, iri: string) => {
    const iris = byName.get(name);
    return iris !== undefined && iris.size === 1 && iris.has(iri);
  };

  return {
    owners: (name) => [...(byName.get(name) ?? [])],
    tokenFor: (iri, shown) => {
      if (!known.has(iri) || onlyOf(shown, iri)) return manchesterToken(shown);
      const local = localName(iri);
      if (onlyOf(local, iri)) return manchesterToken(local);
      return `<${iri}>`;
    },
  };
}

/**
 * El camino inverso: de nombres legibles a IRIs completas.
 *
 * Cada nombre se resuelve con `manchesterNames`: el visible o el final de la
 * IRI, y solo si es de una sola entidad. Uno ambiguo se deja tal cual, y la
 * revisión de `manchesterProblem` lo avisa antes de mandar.
 *
 * Args:
 *   text: la expresión con nombres legibles.
 *   knownEntities: las entidades de la ontología, con su nombre visible.
 *
 * Returns:
 *   La expresión con IRIs completas.
 */
export function expandManchesterText(
  text: string,
  knownEntities: readonly { value: string; label: string }[],
): string {
  const names = manchesterNames(knownEntities);
  return text.replace(NAME_TOKEN, (match: string, quoted?: string) => {
    if (match.startsWith('"') || match.startsWith("<")) return match;
    const isQuoted = quoted !== undefined;
    const name = isQuoted ? quoted.split("\\'").join("'") : match;
    // Una palabra reservada escrita suelta es sintaxis, no una entidad. Entre
    // comillas sí es una entidad: es la única forma de nombrar a una clase
    // que se llame, por ejemplo, "value".
    if (!isQuoted && MANCHESTER_KEYWORDS.includes(name)) return match;
    if (!isQuoted && OWL_RESERVED_NAMES.includes(name)) return match;
    const owners = names.owners(name);
    return owners.length === 1 ? `<${owners[0]}>` : match;
  });
}

/**
 * Las piezas en que se revisa un texto antes de mandarlo: literales, nombres
 * citados, algo entre `<…>`, comillas sueltas y palabras.
 *
 * Lo de `<…>` tiene que empezar con algo que no sea espacio, `=` ni un dígito
 * y no cruzar corchetes ni comas: así no se confunde con las facetas de un
 * tipo de dato, `xsd:integer[<= 18, >= 5]`. Un nombre con prefijo es una sola
 * pieza, como en `NAME_TOKEN`.
 */
const CHECK_TOKEN = new RegExp(
  `"(?:[^"\\\\]|\\\\.)*"(?:@[A-Za-z][\\w-]*)?|'(?:[^'\\\\]|\\\\.)*'|<(?![=\\s\\d])[^<>[\\],]*>|["']|${PREFIXED_NAME}|[A-Za-z_][\\w.-]*`,
  "g",
);

/**
 * Lo que se está escribiendo al final de un texto: una palabra, o un nombre
 * con prefijo a medio escribir (`pizza:Mar`, `pizza:`).
 *
 * Lo usa el autocompletado para saber qué reemplazar al elegir una sugerencia:
 * sin el prefijo, elegir `pizza:Margherita` mientras se escribía `pizza:Mar`
 * dejaba `pizza:pizza:Margherita`.
 */
export const PARTIAL_NAME = /(?:(?:[A-Za-z_][\w.-]*)?:[\w.-]*|[A-Za-z_][\w.-]*)$/;

/** Las palabras que arman un axioma: en un campo que pide solo la expresión, sobran. */
const AXIOM_WORDS = [
  "SubClassOf",
  "EquivalentTo",
  "EquivalentClasses",
  "DisjointWith",
  "DisjointClasses",
  "DisjointUnionOf",
  "SubPropertyOf",
  "InverseOf",
  "Domain",
  "Range",
  "Characteristics",
  "Types",
  "Facts",
  "SameAs",
  "DifferentFrom",
  "HasKey",
];

/** Un texto que empieza con un frame: `Class: Pizza …`. */
const FRAME_START = /^\s*(Class|ObjectProperty|DataProperty|AnnotationProperty|Individual|Datatype)\s*:/;

/**
 * Lo que está mal en un texto Manchester, antes de mandarlo.
 *
 * Revisa lo que el parser del gateway no puede explicar bien porque recibe el
 * texto ya convertido a IRIs: una comilla sin cerrar, algo escrito entre
 * `<…>`, un nombre entre comillas simples que no existe, un nombre que
 * comparten varias entidades y, en los campos que piden solo la expresión, un
 * axioma entero. Lo dice con lo que la persona escribió, como Protégé, en vez
 * de con el registro interno del parser.
 *
 * Un nombre suelto que no existe no se revisa acá: lo informa el gateway, que
 * ya lo lista con el nombre escrito. `<IRI>` se acepta solo cuando es la única
 * forma de nombrar a una entidad (ver `manchesterNames`).
 *
 * Args:
 *   text: lo escrito, con los nombres visibles.
 *   knownEntities: las entidades de la ontología, con su nombre visible.
 *   expressionOnly: el campo pide solo la expresión, porque la clase y la
 *     relación las pone el formulario ("Esta clase SubClassOf …").
 *
 * Returns:
 *   El problema, para mostrarlo tal cual, o null si no se encontró ninguno.
 */
export function manchesterProblem(
  text: string,
  knownEntities: readonly { value: string; label: string }[],
  { expressionOnly = false }: { expressionOnly?: boolean } = {},
): string | null {
  const names = manchesterNames(knownEntities);
  const labelOf = new Map(knownEntities.map((entity) => [entity.value, entity.label]));
  const tokenOf = (iri: string) => names.tokenFor(iri, labelOf.get(iri) ?? localName(iri));
  // Un nombre que responde a varias entidades: se dice cuáles, cada una
  // escrita de la forma que sí la identifica.
  const isAmbiguous = (written: string, owners: string[]) =>
    `"${written}" es el nombre de ${owners.length} entidades: escribí ${owners
      .map(tokenOf)
      .join(" o ")}, o elegila de la lista.`;
  // La entidad que alguien quiso nombrar: por la IRI, por el nombre visible o
  // por el final de la IRI, y si no, sin distinguir mayúsculas.
  const lookup = (written: string) =>
    knownEntities.find(
      (entity) =>
        entity.value === written || entity.label === written || localName(entity.value) === written,
    ) ??
    knownEntities.find(
      (entity) =>
        entity.label.toLowerCase() === written.toLowerCase() ||
        localName(entity.value).toLowerCase() === written.toLowerCase(),
    );

  if (expressionOnly) {
    const frame = text.match(FRAME_START);
    if (frame) {
      return `Acá va solo la expresión, sin "${frame[1]}:": la clase y la relación ya las pone el formulario.`;
    }
  }

  for (const [token] of text.matchAll(CHECK_TOKEN)) {
    if (token === '"') {
      return 'Falta cerrar un texto: hay unas comillas dobles (") que no se cierran.';
    }
    if (token === "'") {
      return "Falta cerrar un nombre: hay una comilla simple (') que no se cierra.";
    }
    if (token.startsWith('"')) continue;

    if (token.startsWith("<")) {
      const inner = token.slice(1, -1).trim();
      // La IRI entera es válida cuando es la única forma de nombrar a esa
      // entidad: su nombre y el final de su IRI los comparten otras.
      if (labelOf.has(inner) && tokenOf(inner).startsWith("<")) continue;
      const entity = lookup(inner);
      if (entity) {
        return `"${token}": las entidades se escriben por su nombre, sin < >. Escribí ${tokenOf(entity.value)}.`;
      }
      if (/\s/.test(inner)) {
        return `"${token}": un texto va entre comillas dobles ("${inner}"), y una entidad se escribe por su nombre, sin < >.`;
      }
      return `"${token}": las entidades se escriben por su nombre, sin < >, y no hay ninguna que se llame ${inner}.`;
    }

    if (token.startsWith("'")) {
      const name = token.slice(1, -1).split("\\'").join("'");
      const owners = names.owners(name);
      if (owners.length === 1) continue;
      if (owners.length > 1) return isAmbiguous(name, owners);
      const similar = lookup(name);
      if (similar) {
        return `No hay ninguna entidad llamada ${token}. ¿Quisiste decir ${tokenOf(similar.value)}?`;
      }
      return `No hay ninguna entidad llamada ${token}. Las comillas simples son para un nombre con espacios, como se muestra; un texto va entre comillas dobles.`;
    }

    if (expressionOnly && AXIOM_WORDS.includes(token)) {
      return `Acá va solo la expresión, sin "${token}": la clase y la relación ya las pone el formulario.`;
    }

    // Un nombre suelto que no existe lo informa el gateway; uno que existe
    // dos veces, se dice acá: allá llegaría sin traducir y se leería como
    // desconocido.
    if (!MANCHESTER_KEYWORDS.includes(token)) {
      const owners = names.owners(token);
      if (owners.length > 1) return isAmbiguous(token, owners);
    }
  }
  return null;
}
