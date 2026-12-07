// El fondo del área de contenido: el punteado de `.app-content`, con física.
//
// Va en su propio módulo para cargarse con `lazy`, igual que el del acceso.
// Mientras baja se ve el punteado CSS, que en reposo es idéntico.
import DotGrid from "./DotGrid";
import { useResolvedTheme } from "../../hooks/useResolvedTheme";

// Se pregunta una vez, al cargar el módulo. Sin WebGL2 el componente no se
// dibuja, y como `.app-content` solo apaga su punteado CSS cuando este fondo
// está, queda el de siempre.
const HAS_WEBGL2 = (() => {
  const context = document.createElement("canvas").getContext("webgl2");
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return context !== null;
})();

/** Los puntos detrás del contenido, que se mueven cerca del cursor.
 *
 * En reposo se ven como el punteado CSS que reemplazan: mismo tamaño, misma
 * separación y mismo color. El componente solo acepta colores hex sin
 * transparencia, así que el del punteado va ya mezclado con el fondo de cada
 * tema.
 *
 * Sin la onda al hacer clic: en una pantalla de trabajo saltaría con cada
 * botón y cada tarjeta.
 *
 * Args (props):
 *   pulse: cada vez que cambia sale un anillo de luz desde el centro, como el
 *     de la entrada. Varios seguidos se superponen.
 */
export default function ContentBackground({ pulse }: { pulse?: number }) {
  const dark = useResolvedTheme() === "dark";
  if (!HAS_WEBGL2) return null;

  return (
    <div className="content-background" aria-hidden="true">
      <DotGrid
        dotSize={2}
        gap={24}
        baseColor={dark ? "#132435" : "#e3effa"}
        activeColor={dark ? "#58adff" : "#0877dc"}
        clickShock={false}
        pulse={pulse}
      />
    </div>
  );
}
