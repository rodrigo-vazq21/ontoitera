// Punto de entrada del frontend: es el primer módulo que ejecuta el navegador.
//
// `index.html` contiene un único elemento vacío, `<div id="root">`.
// `createRoot` crea sobre él una raíz de React, y `render` le entrega el árbol
// de componentes. Desde ese momento React es quien modifica el DOM (la
// estructura de elementos de la página) dentro de `#root`; el código de la
// aplicación no lo toca directamente.
//
// **JSX.** Las etiquetas como `<App />` no son HTML. Es una sintaxis que Vite
// compila a llamadas de función: cada etiqueta produce un objeto JavaScript que
// describe qué dibujar, y React compara esos objetos con lo que ya hay en
// pantalla para aplicar solo las diferencias.
//
// **StrictMode.** Activa comprobaciones que corren solo en desarrollo: ejecuta
// dos veces cada componente y monta, desmonta y vuelve a montar cada efecto,
// para que un efecto sin limpieza se note enseguida. Por eso en desarrollo un
// pedido hecho desde un `useEffect` puede aparecer dos veces en la pestaña de
// red del navegador. En el build de producción no ocurre.
//
// **Provider.** `LanguageProvider` envuelve a `App` para que cualquier
// componente pueda leer el idioma, el tamaño de texto y el tema. Ver
// `i18n/LanguageContext.tsx`.
//
// El `!` después de `getElementById` es de TypeScript: declara que el resultado
// no es null, porque el compilador no puede saber que `#root` existe en
// `index.html`.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { LanguageProvider } from './i18n/LanguageContext.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>,
)
