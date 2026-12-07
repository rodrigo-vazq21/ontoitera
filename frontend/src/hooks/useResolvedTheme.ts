// El tema que se ve en pantalla, con "sistema" ya resuelto.
//
// La preferencia guardada puede ser "system", y el CSS lo resuelve solo con
// `light-dark()`. Lo que no es CSS —un fondo WebGL que recibe sus colores por
// props— necesita saber cuál de los dos es.
import { useSyncExternalStore } from "react";
import { useLanguage } from "../i18n/LanguageContext";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeToSystemTheme(onChange: () => void) {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function systemIsDark() {
  return window.matchMedia(DARK_QUERY).matches;
}

/**
 * Si la pantalla se ve clara u oscura.
 *
 * Con la preferencia en "sistema", sigue al sistema: si cambia de tema con la
 * pantalla abierta, el valor cambia y quien lo use se vuelve a dibujar.
 *
 * Returns:
 *   `"light"` o `"dark"`.
 */
export function useResolvedTheme(): "light" | "dark" {
  const { theme } = useLanguage();
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, systemIsDark);
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}
