import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { setActiveUiLanguage } from "./uiText";

export type Language = "es" | "en";
export type TextSize = "small" | "medium" | "large";
export type Theme = "system" | "light" | "dark";

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  textSize: TextSize;
  setTextSize: (textSize: TextSize) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  t: (spanish: string, english: string) => string;
};

// **Contexto de React.** Permite que cualquier componente lea un valor sin
// recibirlo por props en cada nivel del árbol. Tiene tres partes:
//
// - `createContext(valorPorDefecto)` crea el contexto. Acá el valor por defecto
//   es null, y `useLanguage` lo usa para detectar un uso fuera del provider.
// - `<LanguageContext.Provider value={...}>` define el valor para todos los
//   componentes que están dentro de él en el árbol.
// - `useContext(LanguageContext)` lee ese valor desde cualquiera de ellos.
//
// Cuando cambia `value`, React vuelve a ejecutar todos los componentes que leen
// el contexto. La comparación es por referencia, y por eso `value` se arma con
// `useMemo` más abajo.
const STORAGE_KEY = "ontoitera.interface-language";
const TEXT_SIZE_STORAGE_KEY = "ontoitera.text-size";
const THEME_STORAGE_KEY = "ontoitera.theme";
const LanguageContext = createContext<LanguageContextValue | null>(null);

function storedLanguage(): Language {
  return window.localStorage.getItem(STORAGE_KEY) === "en" ? "en" : "es";
}

function storedTextSize(): TextSize {
  const stored = window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY);
  return stored === "small" || stored === "large" ? stored : "medium";
}

function storedTheme(): Theme {
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Inicialización diferida: si `useState` recibe una función, React la ejecuta
  // una sola vez, al montar, y usa su resultado como valor inicial. Evita leer
  // `localStorage` en cada render. `localStorage` guarda texto por sitio y
  // persiste al cerrar el navegador, a diferencia de `sessionStorage`, que es
  // por pestaña.
  const [language, setLanguageState] = useState<Language>(() => {
    const initialLanguage = storedLanguage();
    setActiveUiLanguage(initialLanguage);
    return initialLanguage;
  });
  const [textSize, setTextSizeState] = useState<TextSize>(storedTextSize);
  const [theme, setThemeState] = useState<Theme>(storedTheme);

  // `useCallback` devuelve la misma función en todos los renders mientras no
  // cambien sus dependencias, que acá son ninguna. Importa porque estas
  // funciones están en las dependencias de un efecto de `App`: una función
  // nueva en cada render haría que ese efecto se repitiera.
  const setLanguage = useCallback((nextLanguage: Language) => {
    setActiveUiLanguage(nextLanguage);
    setLanguageState(nextLanguage);
    window.localStorage.setItem(STORAGE_KEY, nextLanguage);
  }, []);

  const setTextSize = useCallback((nextTextSize: TextSize) => {
    setTextSizeState(nextTextSize);
    window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, nextTextSize);
  }, []);

  const setTheme = useCallback((nextTheme: Theme) => {
    setThemeState(nextTheme);
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  }, []);

  // `useLayoutEffect` es igual a `useEffect`, pero corre después de modificar
  // el DOM y antes de que el navegador pinte. Con `useEffect` se vería un
  // cuadro con el tema o el tamaño de texto anterior.
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.textSize = textSize;
    document.documentElement.dataset.theme = theme;
  }, [language, textSize, theme]);

  // `useMemo` guarda el resultado de la función y lo recalcula solo si cambia
  // alguna dependencia. Sin esto, cada render crearía un objeto nuevo, y el
  // contexto obligaría a volver a ejecutar todos los componentes que lo leen
  // aunque ningún dato hubiera cambiado.
  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      textSize,
      setTextSize,
      theme,
      setTheme,
      t: (spanish, english) => (language === "en" ? english : spanish),
    }),
    [language, setLanguage, setTextSize, setTheme, textSize, theme],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

// Hook propio que envuelve a `useContext`: agrega la comprobación de que hay un
// provider, y le da a TypeScript un valor que no es null.
//
// El hook comparte el contexto con el provider; ambos deben salir del mismo módulo.
// eslint-disable-next-line react-refresh/only-export-components
export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage debe usarse dentro de LanguageProvider");
  return context;
}
