import { ENTITY_GLYPHS } from "./entityGlyphs";
import type { EntityGlyphKind } from "./entityGlyphs";

/**
 * El dibujo de un tipo de entidad: su forma, en su color.
 *
 * Args (props):
 *   kind: qué tipo de entidad.
 *   title: qué dice al pasar el mouse; sin él, es decorativo.
 *
 * Returns:
 *   El dibujo, de 12 × 12.
 */
export function EntityGlyph({ kind, title }: { kind: EntityGlyphKind; title?: string }) {
  const { color, shape } = ENTITY_GLYPHS[kind];
  return (
    <svg
      className="entity-glyph"
      viewBox="0 0 12 12"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      {shape === "circle" && <circle cx="6" cy="6" r="5.5" fill={color} />}
      {shape === "bar" && <rect x="0.5" y="2.5" width="11" height="7" rx="2" fill={color} />}
      {shape === "diamond" && <polygon points="6,0.3 11.7,6 6,11.7 0.3,6" fill={color} />}
      {shape === "hexagon" && <polygon points="3.2,0.8 8.8,0.8 11.6,6 8.8,11.2 3.2,11.2 0.4,6" fill={color} />}
    </svg>
  );
}
