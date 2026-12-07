import {
  Bell,
  ChartColumn,
  CircleHelp,
  FolderClosed,
  LayoutDashboard,
  LockKeyhole,
  Network,
  Plus,
  ScrollText,
  Settings,
  Sparkles,
  SquarePen,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";
import type { AppSection } from "./AppLayout";
import type { ProjectNav } from "./ProjectSidebar";

type HelpCardProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  items?: string[];
  action?: string;
  onAction?: () => void;
  muted?: boolean;
};

/** Un bloque breve de ayuda: qué resuelve una sección y qué se hace allí. */
function HelpCard({
  icon: Icon,
  title,
  description,
  items = [],
  action,
  onAction,
  muted = false,
}: HelpCardProps) {
  return (
    <article className={`help-card ${muted ? "help-card-muted" : ""}`}>
      <div className="help-card-heading">
        <span className="help-card-icon"><Icon aria-hidden="true" /></span>
        <h2>{title}</h2>
      </div>
      <p>{description}</p>
      {items.length > 0 && (
        <ul className="help-list">
          {items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}
      {action && onAction && (
        <button className="button-ghost" type="button" onClick={onAction}>
          {action}
        </button>
      )}
    </article>
  );
}

/** Ayuda general, accesible antes de abrir un proyecto. */
export function HelpSection({ onNavigate }: { onNavigate: (section: AppSection) => void }) {
  const { t } = useLanguage();

  return (
    <section className="help-page" aria-label={t("Ayuda", "Help")}>
      <header className="page-header">
        <h1>{t("Cómo usar OntoItera", "How to use OntoItera")}</h1>
        <p>{t("Una guía breve para empezar y encontrar cada herramienta.", "A short guide to get started and find each tool.")}</p>
        <p>
          {t("Ante cualquier duda, podés comunicarte con", "If you have any questions, contact")} {" "}
          <a href="mailto:ontoiterasoporte@gmail.com">ontoiterasoporte@gmail.com</a>.
        </p>
      </header>

      <section className="help-start card" aria-labelledby="help-start-title">
        <div className="help-start-heading">
          <CircleHelp aria-hidden="true" />
          <div>
            <h2 id="help-start-title">{t("Empezá por acá", "Start here")}</h2>
            <p>{t("El recorrido habitual tiene cuatro pasos.", "The usual workflow has four steps.")}</p>
          </div>
        </div>
        <ol className="help-steps">
          <li><span>1</span>{t("Creá un proyecto y describí su objetivo.", "Create a project and describe its goal.")}</li>
          <li><span>2</span>{t("Sumá participantes y asignales los roles adecuados.", "Add participants and assign the appropriate roles.")}</li>
          <li><span>3</span>{t("Abrí el proyecto y trabajá con la ontología desde sus secciones.", "Open the project and work with the ontology from its sections.")}</li>
          <li><span>4</span>{t("Consultá las métricas y la auditoría para revisar la evolución.", "Check metrics and audit to review its evolution.")}</li>
        </ol>
        <button className="button-primary" type="button" onClick={() => onNavigate("create")}>
          <Plus aria-hidden="true" />
          {t("Crear un proyecto", "Create a project")}
        </button>
      </section>

      <div className="help-grid">
        <HelpCard
          icon={FolderClosed}
          title={t("Proyectos", "Projects")}
          description={t("Reúne los proyectos en los que participás.", "Lists the projects you take part in.")}
          items={[
            t("Buscá por nombre y ordená por fecha o nombre.", "Search by name and sort by date or name."),
            t("Filtrá entre propios, compartidos y favoritos.", "Filter owned, shared, and favorite projects."),
            t("Abrí una tarjeta para entrar al espacio del proyecto.", "Open a card to enter the project workspace."),
          ]}
          action={t("Ver proyectos", "View projects")}
          onAction={() => onNavigate("projects")}
        />

        <HelpCard
          icon={Users}
          title={t("Nuevo proyecto", "New project")}
          description={t("El asistente pide los datos del proyecto y su equipo.", "The wizard asks for project details and its team.")}
          items={[
            t("Completá nombre y descripción.", "Enter a name and description."),
            t("Elegí participantes, roles y quién puede aprobar versiones.", "Choose participants, roles, and who can approve versions."),
            t("Revisá todo antes de confirmar.", "Review everything before confirming."),
          ]}
          action={t("Ir al asistente", "Open wizard")}
          onAction={() => onNavigate("create")}
        />

        <HelpCard
          icon={LayoutDashboard}
          title={t("Dentro de un proyecto", "Inside a project")}
          description={t("El menú lateral cambia para mostrar las herramientas del proyecto.", "The sidebar changes to show project tools.")}
          items={[
            t("Información general: resumen, integrantes y datos del proyecto.", "General information: summary, members, and project details."),
            t("Grafo, Métricas, Edición y Auditoría: trabajo sobre la ontología.", "Graph, Metrics, Editing, and Audit: ontology work."),
            t("Ayuda: instrucciones concretas para cada sección.", "Help: practical instructions for each section."),
          ]}
        />

        <HelpCard
          icon={Bell}
          title={t("Barra superior", "Top bar")}
          description={t("Está disponible en toda la aplicación.", "It is available throughout the application.")}
          items={[
            t("La casa vuelve al listado de proyectos.", "The home button returns to the project list."),
            t("La campana muestra, marca como leídas o elimina notificaciones.", "The bell shows, marks as read, or deletes notifications."),
            t("Tu avatar abre Configuración y Cerrar sesión.", "Your avatar opens Settings and Sign out."),
          ]}
        />

        <HelpCard
          icon={Settings}
          title={t("Configuración", "Settings")}
          description={t("Personalizá tu cuenta y la forma de ver la interfaz.", "Customize your account and how the interface looks.")}
          items={[
            t("Actualizá nombre visible, correo y foto de perfil.", "Update your display name, email, and profile picture."),
            t("Cambiá contraseña, idioma, tamaño del texto y tema.", "Change password, language, text size, and theme."),
            t("El nombre de usuario no se puede cambiar.", "The username cannot be changed."),
          ]}
          action={t("Abrir configuración", "Open settings")}
          onAction={() => onNavigate("settings")}
        />

        <HelpCard
          icon={LockKeyhole}
          title={t("Roles y permisos", "Roles and permissions")}
          description={t("Cada proyecto define qué puede hacer cada integrante.", "Each project defines what every member can do.")}
          items={[
            t("Una persona puede tener más de un rol.", "A person can have more than one role."),
            t("Las acciones que no permite tu rol no se muestran o quedan deshabilitadas.", "Actions not allowed by your role are hidden or disabled."),
            t("Los permisos pueden ser distintos en cada proyecto.", "Permissions can differ between projects."),
          ]}
        />
      </div>
    </section>
  );
}

/** Guía contextual disponible en el menú de un proyecto abierto. */
export function ProjectHelp({
  projectName,
  onNavigate,
}: {
  projectName: string;
  onNavigate: (section: ProjectNav) => void;
}) {
  const { t } = useLanguage();

  return (
    <section className="help-page project-help-page" aria-label={t(`Ayuda de ${projectName}`, `${projectName} help`)}>
      <header className="page-header">
        <h1>{t("Ayuda del proyecto", "Project help")}</h1>
        <p>{t("Elegí una sección según lo que necesites hacer.", "Choose a section based on what you need to do.")}</p>
        <p>
          {t("Ante cualquier duda, podés comunicarte con", "If you have any questions, contact")} {" "}
          <a href="mailto:ontoiterasoporte@gmail.com">ontoiterasoporte@gmail.com</a>.
        </p>
      </header>

      <div className="help-permission-note">
        <LockKeyhole aria-hidden="true" />
        <span>{t("Algunas acciones dependen de tus roles dentro de este proyecto.", "Some actions depend on your roles in this project.")}</span>
      </div>

      <div className="help-grid">
        <HelpCard
          icon={LayoutDashboard}
          title={t("Información general", "General information")}
          description={t("Consultá el resumen, la descripción y los integrantes.", "View the summary, description, and members.")}
          items={[
            t("Marcá el proyecto como favorito desde la estrella.", "Use the star to mark the project as a favorite."),
            t("Si tenés permiso, editá sus datos o administrá integrantes y roles.", "If permitted, edit its details or manage members and roles."),
          ]}
          action={t("Ir a Información general", "Go to General information")}
          onAction={() => onNavigate("general")}
        />

        <HelpCard
          icon={Network}
          title={t("Vista de grafo", "Graph view")}
          description={t("Explorá visualmente las clases, individuos y relaciones de la ontología.", "Visually explore ontology classes, individuals, and relations.")}
          items={[
            t("Buscá una entidad o seleccioná un nodo para ver sus detalles.", "Search for an entity or select a node to view its details."),
            t("Expandí vecinos, ajustá el zoom y reacomodá el grafo.", "Expand neighbors, adjust zoom, and rearrange the graph."),
            t("Guardá vistas para recuperar una selección de nodos.", "Save views to restore a node selection."),
          ]}
          action={t("Abrir el grafo", "Open graph")}
          onAction={() => onNavigate("graph")}
        />

        <HelpCard
          icon={ChartColumn}
          title={t("Métricas", "Metrics")}
          description={t("Evaluá la estructura y la calidad de una ontología.", "Evaluate an ontology's structure and quality.")}
          items={[
            t("Seleccioná una ontología y una versión.", "Select an ontology and a version."),
            t("Calculá o recalculá para analizar el estado actual.", "Calculate or recalculate to analyze the current state."),
            t("Revisá puntuaciones, estadísticas, indicadores y problemas detectados.", "Review scores, statistics, indicators, and detected issues."),
          ]}
          action={t("Ver métricas", "View metrics")}
          onAction={() => onNavigate("metrics")}
        />

        <HelpCard
          icon={SquarePen}
          title={t("Edición", "Editing")}
          description={t("Modificá el contenido de los archivos OWL cuando tengas permiso.", "Modify OWL file contents when permitted.")}
          items={[
            t("Trabajá con clases, propiedades, individuos, anotaciones y axiomas.", "Work with classes, properties, individuals, annotations, and axioms."),
            t("Activá el razonador para comprobar consistencia y consultar inferencias.", "Enable the reasoner to check consistency and inspect inferences."),
            t("Guardá los cambios para registrarlos en la historia del proyecto.", "Save changes to record them in the project history."),
          ]}
          action={t("Abrir Edición", "Open Editing")}
          onAction={() => onNavigate("editing")}
        />

        <HelpCard
          icon={ScrollText}
          title={t("Auditoría", "Audit")}
          description={t("Consultá quién cambió qué y cuándo.", "See who changed what and when.")}
          items={[
            t("Filtrá por fecha, persona, acción o texto y exportá el resultado.", "Filter by date, person, action, or text and export the result."),
            t("Abrí un evento para ver su detalle y sus cambios.", "Open an event to view its details and changes."),
            t("Con los permisos necesarios podés justificar, cerrar versiones o restaurar estados.", "With the required permissions, you can justify, close versions, or restore states."),
          ]}
          action={t("Abrir Auditoría", "Open Audit")}
          onAction={() => onNavigate("audit")}
        />

        <HelpCard
          icon={Sparkles}
          title={t("Enriquecimiento", "Enrichment")}
          description={t(
            "Usá documentos del proyecto para obtener cambios sugeridos sobre una ontología.",
            "Use project documents to get suggested changes for an ontology.",
          )}
          items={[
            t(
              "Subí o elegí documentos PDF o TXT y seleccioná la ontología a enriquecer.",
              "Upload or select PDF or TXT documents and choose the ontology to enrich.",
            ),
            t(
              "Elegí el modo rápido para una corrida completa o el iterativo para trabajar con una sesión.",
              "Choose Quick mode for a complete run or Iterative mode to work with a session.",
            ),
            t(
              "Cargá el resultado en Edición, rechazá las sugerencias que no quieras y guardá las restantes.",
              "Load the result in Editing, reject unwanted suggestions, and save the remaining ones.",
            ),
          ]}
          action={t("Ir a Enriquecimiento", "Go to Enrichment")}
          onAction={() => onNavigate("enrichment")}
        />
      </div>
    </section>
  );
}
