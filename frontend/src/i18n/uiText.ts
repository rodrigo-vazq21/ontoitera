// El idioma para el código que no es un componente: las funciones de `api/` y
// los helpers de render no pueden llamar a `useLanguage`, porque los hooks solo
// se llaman desde componentes u otros hooks. Por eso esta copia del idioma vive
// en una variable de módulo, que `LanguageProvider` mantiene actualizada. Una
// variable de módulo se crea una sola vez al importar el archivo y la comparten
// todos quienes lo importan. No forma parte del estado de React, así que
// cambiarla no provoca un render.
import type { Language } from "./LanguageContext";

const STORAGE_KEY = "ontoitera.interface-language";
let activeLanguage: Language | null = null;

function storedLanguage(): Language {
  return window.localStorage.getItem(STORAGE_KEY) === "en" ? "en" : "es";
}

/** Traduce helpers de render que viven fuera de un componente React. */
export function uiText(spanish: string, english: string) {
  const language = activeLanguage ?? storedLanguage();
  return language === "en" ? english : spanish;
}

/** Mantiene esos helpers sincronizados con el contexto de la interfaz. */
export function setActiveUiLanguage(language: Language) {
  activeLanguage = language;
}
