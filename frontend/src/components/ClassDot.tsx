/** El circulo con el que se dibuja una clase en un arbol.
 *
 * Lo comparten el arbol del editor y el del grafo: son la misma jerarquia de
 * la misma ontologia y verla distinta segun la pantalla se lee como si fueran
 * dos cosas.
 *
 * Args (props):
 *   defined: si la clase cuelga de su padre por su definicion y no por un
 *     axioma `SubClassOf` escrito. Lleva adentro las barras de equivalencia,
 *     como el icono propio que Protege les da.
 *   title: que dice al pasar el mouse, cuando hay algo que explicar.
 *   color: de que color va el circulo. El arbol de propiedades usa el mismo
 *     dibujo con otro color, como Protege, para que se vea de un vistazo que
 *     no es la misma clase de entidad.
 *
 * Returns:
 *   El circulo.
 */
export function ClassDot({
  defined,
  title,
  color = "#f0a020",
}: {
  defined?: boolean;
  title?: string;
  color?: string;
}) {
  return (
    <svg
      className="class-dot"
      viewBox="0 0 12 12"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <circle cx="6" cy="6" r="5.5" fill={color} />
      {defined && (
        // Tres barras, que es equivalencia. Con dos se lee como igualdad.
        <g stroke="#ffffff" strokeWidth="1" strokeLinecap="round">
          <line x1="3.3" y1="3.9" x2="8.7" y2="3.9" />
          <line x1="3.3" y1="6" x2="8.7" y2="6" />
          <line x1="3.3" y1="8.1" x2="8.7" y2="8.1" />
        </g>
      )}
    </svg>
  );
}
