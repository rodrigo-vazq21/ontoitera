// El fondo animado de la pantalla de acceso.
//
// Va en su propio módulo para cargarse con `lazy`: es WebGL y solo se ve antes
// de entrar, así que no tiene por qué viajar con el resto de la aplicación.
import GhostFibers from "./GhostFibers";
import { useResolvedTheme } from "../../hooks/useResolvedTheme";

/** Fibras animadas detrás de la pantalla de acceso, con los colores de la app.
 *
 * El componente no conoce el tema de la aplicación: tiene un modo claro que hay
 * que prenderle, y lo sigue aunque el sistema cambie de tema con la pantalla
 * abierta (ver `useResolvedTheme`).
 *
 * Sin WebGL2 no dibuja nada y queda el fondo liso de siempre.
 */
export default function AuthBackground() {
  const dark = useResolvedTheme() === "dark";

  return (
    <div className="auth-background" aria-hidden="true">
      <GhostFibers
        lightMode={!dark}
        glowColor={dark ? "#58adff" : "#0877dc"}
        secondaryColor={dark ? "#1688ea" : "#58adff"}
      />
    </div>
  );
}
