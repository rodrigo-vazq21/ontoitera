import { useEffect, useState } from "react";
import "./App.css";
import { AuthScreen } from "./auth/components/AuthScreen";
import { getSession, logoutUser } from "./auth/api/authApi";
import type { AuthSession, AuthUser } from "./auth/api/authApi";
import { ProjectDashboard } from "./projects/components/ProjectDashboard";
import { useLanguage } from "./i18n/LanguageContext";

/**
 * La raíz de la aplicación: decide si mostrar el acceso o el contenido.
 *
 * Un componente de React devuelve lo que hay que dibujar, y se vuelve a
 * ejecutar cada vez que cambia alguno de sus estados. Acá los estados son dos:
 * quién está conectado, y si todavía se está averiguando.
 *
 * El tercer caso —"cargando"— existe porque saber si hay sesión es un viaje al
 * servidor. Sin él, la primera pintura mostraría la pantalla de acceso a
 * alguien que sí tiene sesión, y cambiaría sola un instante después.
 *
 * Returns:
 *   La pantalla de acceso, el escritorio de proyectos, o un cartel de carga.
 */
function App() {
  const { setLanguage, setTextSize, setTheme, t } = useLanguage();
  // `useState` devuelve un par: el valor de este render y la función que lo
  // cambia. El argumento es el valor inicial, que React usa solo al montar.
  // `<AuthSession>` es un parámetro de tipo de TypeScript: declara qué forma
  // tiene el valor. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const [session, setSession] = useState<AuthSession>({
    authenticated: false,
    user: null,
  });
  const [isLoadingSession, setIsLoadingSession] = useState(true);

  useEffect(() => {
    // Este efecto corre al montar, después del primer dibujo. Las tres
    // funciones de la lista de dependencias vienen de `useCallback` sin
    // dependencias, así que nunca cambian y el efecto no se repite. Están en la
    // lista porque se usan adentro: la regla `react-hooks/exhaustive-deps` de
    // ESLint exige declarar todo lo que el efecto lee.
    getSession()
      .then((nextSession) => {
        setSession(nextSession);
        if (nextSession.user) {
          setLanguage(nextSession.user.language);
          setTextSize(nextSession.user.text_size);
          setTheme(nextSession.user.theme);
        }
      })
      .catch(() => setSession({ authenticated: false, user: null }))
      .finally(() => setIsLoadingSession(false));
  }, [setLanguage, setTextSize, setTheme]);

  const handleLogout = async () => {
    try {
      const nextSession = await logoutUser();
      setSession(nextSession);
    } catch (err) {
      console.error(err);
      setSession({ authenticated: false, user: null });
    }
  };

  // Renderizado condicional: un componente es una función, y según el estado
  // devuelve una cosa u otra. Los hooks de arriba tienen que quedar antes de
  // cualquier `return`, porque React los identifica por el orden en que se
  // llaman en cada render. Las funciones `handle...` de abajo no son hooks y no
  // tienen esa restricción.
  if (isLoadingSession) {
    return <main className="auth-shell auth-loading">{t("Cargando sesión...", "Loading session...")}</main>;
  }

  const handleUserUpdated = (user: AuthUser) => {
    // Actualización funcional: en vez de un valor, `setSession` recibe una
    // función que toma el valor vigente y devuelve el nuevo. Se usa cuando el
    // valor nuevo depende del anterior. `{ ...current, user }` copia el objeto
    // cambiando `user`: el estado no se modifica en el lugar porque React
    // compara por referencia, y un mismo objeto mutado no provoca un render.
    setSession((current) => ({ ...current, user }));
    setLanguage(user.language);
    setTextSize(user.text_size);
    setTheme(user.theme);
  };

  const handleAuthenticated = (nextSession: AuthSession) => {
    setSession(nextSession);
    if (nextSession.user) {
      setLanguage(nextSession.user.language);
      setTextSize(nextSession.user.text_size);
      setTheme(nextSession.user.theme);
    }
  };

  // Los atributos de una etiqueta JSX son las **props**: los argumentos que
  // recibe ese componente. Los datos pasan de padre a hijo por props. En
  // sentido contrario pasan por funciones: `onLogout` es una función de `App`
  // que `ProjectDashboard` llama cuando corresponde.
  if (session.authenticated && session.user) {
    return (
      <ProjectDashboard
        user={session.user}
        onLogout={handleLogout}
        onUserUpdated={handleUserUpdated}
      />
    );
  }

  return <AuthScreen onAuthenticated={handleAuthenticated} />;
}

export default App;
