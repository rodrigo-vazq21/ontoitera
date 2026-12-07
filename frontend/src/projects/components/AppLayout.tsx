import { lazy, Suspense, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  CircleHelp,
  FolderClosed,
  House,
  LogOut,
  Menu,
  Plus,
  Settings,
  User,
} from "lucide-react";
import type { AuthUser } from "../../auth/api/authApi";
import { useClickOutside } from "../../hooks/useClickOutside";
import { NotificationsBell } from "../../notifications/components/NotificationsBell";
import type { AccountPulseHandle } from "../hooks/useAccountPulse";
import { useLanguage } from "../../i18n/LanguageContext";

/** Secciones de primer nivel. "settings" no está en el sidebar: se llega desde
 * el menú de usuario. */
export type AppSection = "projects" | "create" | "help" | "settings";

// Se baja aparte: es WebGL, y no tiene por qué demorar la primera pintura.
const ContentBackground = lazy(() => import("./ContentBackground"));

const SIDEBAR_ITEMS: { section: AppSection; label: [string, string]; icon: typeof Plus }[] = [
  { section: "create", label: ["Nuevo proyecto", "New project"], icon: Plus },
  { section: "projects", label: ["Proyectos", "Projects"], icon: FolderClosed },
  { section: "help", label: ["Ayuda", "Help"], icon: CircleHelp },
];

export /** El círculo con las iniciales de una persona.
 *
 * Args (props):
 *   user: de quién son las iniciales.
 *
 * Returns:
 *   El avatar.
 */
function UserAvatar({ user }: { user: AuthUser }) {
  const profileImageUrl = user.profile_image_url;

  if (profileImageUrl) {
    return (
      <>
        <User aria-hidden="true" />
        <img
          key={profileImageUrl}
          className="user-profile-image"
          src={profileImageUrl}
          alt=""
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      </>
    );
  }

  return <User aria-hidden="true" />;
}

/** Lo que el armazón de la aplicación necesita para dibujarse. */
type AppLayoutProps = {
  user: AuthUser;
  onLogout: () => void;
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  /** Vuelve al inicio de la seccion de proyectos desde el icono de la barra. */
  onGoHome: () => void;
  /** Sidebar alternativo (ej. la navegacion propia de un proyecto abierto).
   * Si se pasa, reemplaza a la navegacion global. */
  sidebar?: ReactNode;
  /** El pulso de la cuenta, con el que la campana se entera de avisos nuevos. */
  accountPulse?: AccountPulseHandle;
  /** Cada vez que cambia, el fondo suelta un anillo de luz desde el centro. */
  backgroundPulse?: number;
  children: ReactNode;
};

/**
 * Marco comun de la aplicacion: barra superior y navegacion lateral.
 *
 * Todas las pantallas cuelgan de acá, asi la campana de notificaciones, el
 * menu de usuario y el sidebar se comportan igual en cualquier seccion.
 */
export function AppLayout({
  user,
  onLogout,
  activeSection,
  onNavigate,
  onGoHome,
  sidebar,
  accountPulse,
  backgroundPulse,
  children,
}: AppLayoutProps) {
  const { t } = useLanguage();
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () => !window.matchMedia("(max-width: 900px)").matches,
  );
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  // Ref al elemento que contiene el menú: `useClickOutside` lo usa para saber
  // si un clic cayó afuera.
  const userMenuWrapRef = useRef<HTMLDivElement>(null);

  useClickOutside(userMenuWrapRef, () => setIsUserMenuOpen(false), isUserMenuOpen);

  return (
    <div className="app-shell">
      <header className="app-topbar">
        <div className="app-topbar-left">
          <button
            className="toolbar-icon"
            type="button"
            onClick={() => setIsSidebarOpen((open) => !open)}
            aria-label={isSidebarOpen ? t("Ocultar menú lateral", "Hide sidebar") : t("Mostrar menú lateral", "Show sidebar")}
            aria-expanded={isSidebarOpen}
          >
            <Menu aria-hidden="true" />
          </button>
          {/* Lleva al inicio, igual que la casita: es lo que se espera del
              nombre de la aplicación en la barra. El logo es el de
              `ontoitera-icon.png` recortado al dibujo y sin el fondo gris: el
              original pesa 2 MB y a este tamaño era un rectángulo gris. */}
          <button
            className="app-brand"
            type="button"
            onClick={onGoHome}
            title={t("Ir al inicio", "Go home")}
          >
            <img src="/ontoitera-logo.png" alt="" />
            OntoItera
          </button>
        </div>

        <nav className="app-topbar-actions" aria-label={t("Acciones de usuario", "User actions")}>
          <button className="toolbar-icon" type="button" onClick={onGoHome} aria-label={t("Ir al inicio", "Go home")}>
            <House aria-hidden="true" />
          </button>
          <NotificationsBell pulse={accountPulse} />
          <div className="user-menu-wrap" ref={userMenuWrapRef}>
            <button
              className="user-avatar"
              type="button"
              aria-label={`${t("Usuario", "User")} ${user.username}`}
              aria-expanded={isUserMenuOpen}
              aria-haspopup="menu"
              onClick={() => setIsUserMenuOpen((isOpen) => !isOpen)}
            >
              <UserAvatar user={user} />
            </button>

            {isUserMenuOpen && (
              <div className="user-menu" role="menu">
                <div className="user-menu-header">
                  <span className="user-menu-avatar">
                    <UserAvatar user={user} />
                  </span>
                  <span className="user-menu-name">{user.username}</span>
                </div>
                <button
                  className="user-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onNavigate("settings");
                  }}
                >
                  <Settings aria-hidden="true" />
                  {t("Configuración", "Settings")}
                </button>
                <button
                  className="user-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onLogout();
                  }}
                >
                  <LogOut aria-hidden="true" />
                  {t("Cerrar sesión", "Sign out")}
                </button>
              </div>
            )}
          </div>
        </nav>
      </header>

      <div className={`app-body ${isSidebarOpen ? "" : "app-body-collapsed"}`}>
        <aside
          className="app-sidebar"
          aria-label={t("Navegación principal", "Main navigation")}
          onClick={(event) => {
            if (
              window.matchMedia("(max-width: 900px)").matches &&
              event.target instanceof Element &&
              event.target.closest("button")
            ) {
              setIsSidebarOpen(false);
            }
          }}
        >
          {sidebar ?? (
            <nav>
              {SIDEBAR_ITEMS.map(({ section, label, icon: Icon }) => (
                <button
                  key={section}
                  className={`sidebar-item ${activeSection === section ? "sidebar-item-active" : ""}`}
                  type="button"
                  onClick={() => onNavigate(section)}
                  aria-current={activeSection === section ? "page" : undefined}
                >
                  <Icon aria-hidden="true" />
                  <span>{t(label[0], label[1])}</span>
                </button>
              ))}
            </nav>
          )}
        </aside>

        <main className="app-content">
          {/* Primero de todo: queda fijo arriba de `.app-content` (ver
              App.css). Vive en el marco y no en cada sección, así que
              cambiar de sección no lo vuelve a montar. */}
          <Suspense fallback={null}>
            <ContentBackground pulse={backgroundPulse} />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
}
