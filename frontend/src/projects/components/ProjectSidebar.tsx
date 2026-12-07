import type { ComponentType, SVGProps } from "react";
import {
  ChartColumn,
  CircleHelp,
  LayoutDashboard,
  ScrollText,
  Sparkles,
  SquarePen,
} from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

/** Componente de icono compatible tanto con los de lucide como con el propio. */
type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/**
 * Icono de grafo: un nodo central con radios hacia varios nodos alrededor,
 * al estilo de un diagrama de nodos. Se dibuja a mano porque lucide no tiene
 * uno con esta forma de "hub".
 */
function GraphNodesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <line x1="12" y1="12" x2="12" y2="4" />
      <line x1="12" y1="12" x2="19.5" y2="9.5" />
      <line x1="12" y1="12" x2="16.5" y2="18.5" />
      <line x1="12" y1="12" x2="7.5" y2="18.5" />
      <line x1="12" y1="12" x2="4.5" y2="9.5" />
      <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="4" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="19.5" cy="9.5" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="16.5" cy="18.5" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="7.5" cy="18.5" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="4.5" cy="9.5" r="1.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Secciones internas de un proyecto abierto. */
export type ProjectNav =
  | "general"
  | "graph"
  | "metrics"
  | "editing"
  | "audit"
  | "enrichment"
  | "help";

const ITEMS: {
  id: ProjectNav;
  label: [string, string];
  icon: IconComponent;
  enabled: boolean;
  /** Muestra la marca "Beta" junto al nombre. */
  beta?: boolean;
}[] = [
  { id: "general", label: ["Información general", "General information"], icon: LayoutDashboard, enabled: true },
  { id: "graph", label: ["Vista de grafo", "Graph view"], icon: GraphNodesIcon, enabled: true },
  { id: "metrics", label: ["Métricas", "Metrics"], icon: ChartColumn, enabled: true },
  { id: "editing", label: ["Edición", "Editing"], icon: SquarePen, enabled: true },
  { id: "audit", label: ["Auditoría", "Audit"], icon: ScrollText, enabled: true },
  { id: "enrichment", label: ["Enriquecimiento", "Enrichment"], icon: Sparkles, enabled: true },
  { id: "help", label: ["Ayuda", "Help"], icon: CircleHelp, enabled: true },
];

/**
 * Navegación lateral que reemplaza a la global cuando se abre un proyecto.
 *
 * Las opciones aún no implementadas se muestran deshabilitadas como anticipo.
 */
export function ProjectSidebar({
  active,
  onSelect,
}: {
  active: ProjectNav;
  onSelect: (section: ProjectNav) => void;
}) {
  const { t } = useLanguage();
  return (
    <nav aria-label={t("Navegación del proyecto", "Project navigation")}>
      {ITEMS.map(({ id, label, icon: Icon, enabled, beta }) => (
        <button
          key={id}
          className={`sidebar-item ${active === id ? "sidebar-item-active" : ""}`}
          type="button"
          disabled={!enabled}
          onClick={() => enabled && onSelect(id)}
          aria-current={active === id ? "page" : undefined}
          title={enabled ? undefined : t("Próximamente", "Coming soon")}
        >
          <Icon aria-hidden="true" />
          <span>{t(label[0], label[1])}</span>
          {!enabled && <span className="sidebar-item-soon">{t("Pronto", "Soon")}</span>}
          {enabled && beta && <span className="sidebar-item-beta">Beta</span>}
        </button>
      ))}
    </nav>
  );
}