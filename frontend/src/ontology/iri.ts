// Lectura de IRIs de OWL, compartida por el grafo, el editor y la auditoria.
//
// Vive aca y no en ninguna de las tres pantallas porque era de las tres antes
// de ser de ninguna: cada una tenia su propia version y las tres nombraban la
// misma entidad distinto.

/** El nombre local de una IRI, que es lo que la gente reconoce.
 *
 * Una IRI como `http://…/pizza#Margherita` se lee como "Margherita". Mostrarla
 * entera ocuparia media pantalla y no agregaria nada.
 *
 * El `#` gana sobre la `/` y no se toma el ultimo separador que aparezca: en
 * RDF el numeral es lo que separa el espacio de nombres del nombre local, asi
 * que en `http://ej.org/a#b/c` el nombre es `b/c` y no `c`.
 *
 * Se decodifica lo que venga escapado, para cubrir nombres creados fuera de la
 * aplicacion —por ejemplo "patata%20padre"—, que si no se leerian con el `%20`
 * crudo. Una IRI con un `%` que no abre un escape se devuelve tal cual en vez
 * de romper.
 *
 * Args:
 *   iri: la IRI completa.
 *
 * Returns:
 *   Lo que va despues del `#`, o de la ultima `/` si no hay numeral. Si no
 *   queda nada despues del separador, la IRI entera: un nombre vacio no se
 *   puede mostrar.
 */
export function localName(iri: string): string {
  const hashIndex = iri.lastIndexOf("#");
  const slashIndex = iri.lastIndexOf("/");
  const raw =
    hashIndex !== -1
      ? iri.slice(hashIndex + 1)
      : slashIndex !== -1
        ? iri.slice(slashIndex + 1)
        : iri;

  if (!raw) return iri;

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Las entidades de OWL que se nombran siempre con su palabra reservada.
 *
 * Es como las escribe Manchester y como las muestra Protege en cualquier modo:
 * `owl:Thing`, nunca "Thing". Es el mismo mapa que `OWL_KEYWORDS` del gateway,
 * que las nombra asi cuando las manda; esto cubre las que llegan sin nombre,
 * como owl:Thing cuando es padre de una raiz.
 */
const OWL_KEYWORDS: Readonly<Record<string, string>> = {
  "http://www.w3.org/2002/07/owl#Thing": "owl:Thing",
  "http://www.w3.org/2002/07/owl#Nothing": "owl:Nothing",
  "http://www.w3.org/2002/07/owl#topObjectProperty": "owl:topObjectProperty",
  "http://www.w3.org/2002/07/owl#bottomObjectProperty": "owl:bottomObjectProperty",
  "http://www.w3.org/2002/07/owl#topDataProperty": "owl:topDataProperty",
  "http://www.w3.org/2002/07/owl#bottomDataProperty": "owl:bottomDataProperty",
};

/** El nombre para mostrar de una entidad que no trae uno resuelto.
 *
 * No reemplaza a `localName`: ese tiene que dar lo mismo que el `shortName`
 * del gateway, y sirve para comparar y para escribir Manchester. Este es solo
 * para la pantalla.
 *
 * Args:
 *   iri: la IRI completa.
 *
 * Returns:
 *   La palabra reservada si es una entidad de OWL (`owl:Thing`), y si no el
 *   nombre local.
 */
export function entityDisplayName(iri: string): string {
  return OWL_KEYWORDS[iri] ?? localName(iri);
}
