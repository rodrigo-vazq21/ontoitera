/**
 * En qué orden se muestra lo que coincide con una búsqueda.
 *
 * Buscar un texto en cualquier parte del nombre trae mucho de más: "ss" está en
 * "process", y en go-basic eso son miles de clases. No se esconde nada, se
 * ordena, para que arriba quede lo que se quiso buscar.
 */
import { localName } from "../ontology/iri";
import type { DropdownOption } from "./Dropdown";

/** Cuántos niveles distintos da `matchRank`. */
export const MATCH_RANKS = 6;

/** Si lo buscado aparece al comienzo de una palabra que no es la primera.
 *
 * Args:
 *   name: el nombre, en minúsculas.
 *   needle: lo buscado, en minúsculas.
 *
 * Returns:
 *   `true` si alguna aparición viene después de algo que no es letra ni número.
 */
function startsLaterWord(name: string, needle: string) {
  for (let at = name.indexOf(needle, 1); at !== -1; at = name.indexOf(needle, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(name.charAt(at - 1))) return true;
  }
  return false;
}

/** Cuánto se parece una entidad a lo buscado.
 *
 * El nombre que se ve pesa más que el final de la IRI: es lo que la persona está
 * leyendo cuando escribe. Sin esto, buscar "Pizza" ofrece antes "BaseDaPizza"
 * —cuya IRI es `PizzaBase`— que la clase que se llama justamente Pizza. Por lo
 * mismo, una palabra del nombre va antes que el comienzo de la IRI: en go-basic
 * todas empiezan con `GO_`, y buscar "go" enterraría a "cis-Golgi network".
 *
 * Args:
 *   name: el nombre que se ve, en minúsculas.
 *   tail: el final de la IRI, en minúsculas.
 *   needle: lo buscado, en minúsculas.
 *
 * Returns:
 *   El nivel, desde 0 para el nombre idéntico, de mejor a peor. `null` si no
 *   coincide.
 */
export function matchRank(name: string, tail: string, needle: string) {
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (startsLaterWord(name, needle)) return 2;
  if (tail.startsWith(needle)) return 3;
  if (name.includes(needle)) return 4;
  if (tail.includes(needle)) return 5;
  return null;
}

/** Si una entidad coincide con lo buscado.
 *
 * Con el criterio de `matchRank`: el nombre que se ve o el final de la IRI. La
 * IRI entera se mira solo si lo escrito es un pedazo de una —trae `://` o `#`—,
 * para poder pegarla. Si no, buscar "pizza" traería a toda la ontología de
 * pizzas, porque todas sus IRIs empiezan igual.
 *
 * Args:
 *   iri: la entidad.
 *   name: el nombre que se ve.
 *   needle: lo buscado, en minúsculas y sin espacios alrededor.
 *
 * Returns:
 *   `true` si coincide.
 */
export function matchesEntity(iri: string, name: string, needle: string) {
  if (name.toLowerCase().includes(needle)) return true;
  if (needle.includes("://") || needle.includes("#")) return iri.toLowerCase().includes(needle);
  return localName(iri).toLowerCase().includes(needle);
}

/** Las opciones de un desplegable que coinciden con lo buscado, las mejores primero.
 *
 * Se busca en el nombre que se ve y en el final del valor, que en una entidad es
 * su identificador (`GO_0000001`). El valor entero no: todas las IRIs de una
 * ontología comparten el comienzo, y buscar "pizza" las traería a todas.
 *
 * Entre las que se parecen igual queda el orden en que vienen. Un grupo no se
 * parte: se ordena por dentro y los grupos siguen en su orden, porque el
 * desplegable pone un título cada vez que cambia de grupo.
 *
 * Args:
 *   options: entre cuáles buscar.
 *   query: lo que se escribió.
 *
 * Returns:
 *   Las que coinciden, o todas si no se escribió nada.
 */
export function rankOptions(
  options: readonly DropdownOption[],
  query: string,
): readonly DropdownOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return options;

  const groups = new Map<string | undefined, { option: DropdownOption; rank: number }[]>();
  for (const option of options) {
    const rank = matchRank(
      option.label.toLowerCase(),
      localName(option.value).toLowerCase(),
      needle,
    );
    if (rank === null) continue;
    const members = groups.get(option.group) ?? [];
    members.push({ option, rank });
    groups.set(option.group, members);
  }

  return [...groups.values()].flatMap((members) =>
    members.sort((a, b) => a.rank - b.rank).map(({ option }) => option),
  );
}
