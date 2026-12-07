/** Los tipos de entidad que tienen un dibujo propio. */
export type EntityGlyphKind =
  | "class"
  | "object"
  | "data"
  | "annotation"
  | "individual"
  | "datatype";

/**
 * El color y la forma de cada tipo de entidad.
 *
 * Los de Protégé, que es donde la mayoría aprendió a leerlos: la clase es un
 * círculo, las propiedades son rectángulos que se distinguen por color, el
 * individuo es un rombo. Cada tipo con un color que no usa ningún otro: con
 * las propiedades de objeto y los individuos en el mismo violeta, la ficha
 * pedía leer la etiqueta para saber de qué se hablaba.
 */
export const ENTITY_GLYPHS: Record<
  EntityGlyphKind,
  { color: string; tint: string; shape: "circle" | "bar" | "diamond" | "hexagon" }
> = {
  class: { color: "#f0a020", tint: "#fdf0d6", shape: "circle" },
  // Azul hacia celeste: el azul oscuro se confundía con el de los enlaces.
  object: { color: "#1d93d8", tint: "#dcf0fb", shape: "bar" },
  data: { color: "#1f9d55", tint: "#dcf3e5", shape: "bar" },
  annotation: { color: "#a0522d", tint: "#f5e6dc", shape: "bar" },
  individual: { color: "#8a4fb3", tint: "#efe4f7", shape: "diamond" },
  datatype: { color: "#c2334d", tint: "#fae1e5", shape: "hexagon" },
};
