import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileStack,
  FolderCog,
  GitBranch,
  GitCommit,
  ScrollText,
  Users,
} from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { OntologySpinner } from "../../components/OntologySpinner";

import type { AuthUser } from "../../auth/api/authApi";
import type { Project, ProjectRole } from "../api/projectsApi";
import {
  fetchHistoryEntry,
  fetchHistoryFilters,
  fetchProjectHistory,
  historyExportUrl,
} from "../api/auditApi";
import type {
  HistoryChange,
  HistoryEntry,
  HistoryFilters,
  HistoryQuery,
  VersionSummary,
} from "../api/auditApi";
import { AuditEntryDetail } from "./AuditEntryDetail";
import { Dropdown } from "../../components/Dropdown";
import { ErrorBanner } from "../../components/ErrorBanner";
import { VersionClose } from "./VersionClose";
import { EVENT_TONE, enrichmentMetadata, eventLabel, eventMessage, originLabel, targetLabel } from "./auditFormat";
import { ChangesTable } from "./auditAxiom";
import { documentOf, mentionedIris, useEntityNames } from "./auditAxiomModel";
import type { EntryDocument } from "./auditAxiomModel";
import { useLanguage } from "../../i18n/LanguageContext";
import { usePulse } from "../hooks/useProjectPulse";
import { MemberAvatar } from "./MemberAvatar";

const PAGE_SIZE = 15;

/** Cuanto se resaltan las filas que llegaron solas. */
const NEW_ROW_MS = 4000;

const TEAM_EVENTS = ["MEMBER_ADDED", "MEMBER_REMOVED", "ROLES_CHANGED", "APPROVER_CHANGED"];
// Lo que le pasa a una ontología: su contenido, o su archivo.
const ONTOLOGY_EVENTS = [
  "COMMIT", "ONTOLOGY_REVERTED", "ONTOLOGY_CREATED", "ONTOLOGY_RENAMED", "ONTOLOGY_DELETED",
];
// La configuración del proyecto: sus datos y cuál es la ontología activa. No
// cambian el contenido de ninguna, así que no van con los guardados; ni son de
// personas, así que tampoco van con el equipo.
const PROJECT_EVENTS = ["PROJECT_UPDATED", "ONTOLOGY_SELECTED"];
// Crear el proyecto abre la v0, así que es parte del ciclo de versiones.
const VERSION_EVENTS = [
  "PROJECT_CREATED",
  "VERSION_FINISH_REQUESTED",
  "VERSION_FINISH_APPROVED",
  "VERSION_FINISH_REJECTED",
];

const FAMILIES: Record<string, string[]> = {
  ontology: ONTOLOGY_EVENTS,
  team: TEAM_EVENTS,
  version: VERSION_EVENTS,
  project: PROJECT_EVENTS,
};

/** Lo que se dice del estado de una versión en su separador. */
function versionState(
  version: VersionSummary,
  t: (spanish: string, english: string) => string,
  language: "es" | "en",
) {
  if (version.status === "closed") {
    const date = version.finish_date ? formatDateTime(version.finish_date, language) : null;
    const closed = date ? t(`Cerrada el ${date}`, `Closed on ${date}`) : t("Cerrada", "Closed");
    return version.approved_by
      ? `${closed} · ${t(`aprobó ${version.approved_by}`, `approved by ${version.approved_by}`)}`
      : closed;
  }
  if (version.status === "pending") {
    const pending = t("Cierre pendiente de aprobación", "Closure awaiting approval");
    return version.requested_by
      ? `${pending} · ${t(`pidió ${version.requested_by}`, `requested by ${version.requested_by}`)}`
      : pending;
  }
  const since = formatDateTime(version.start_date, language);
  return t(`En curso · desde ${since}`, `In progress · since ${since}`);
}

/**
 * La fila que abre el tramo de una versión en la tabla.
 *
 * El historial es una lista por fecha y el corte entre versiones no se veía:
 * había que deducirlo de la fila "Aprobó el cierre". Cada versión empieza con
 * esta fila, que dice cuál es, en qué estado está y cuántos guardados tiene.
 */
function VersionRow({ version, label }: { version: VersionSummary | undefined; label: string }) {
  const { language, t } = useLanguage();
  return (
    <tr className={`pa-version-row pa-version-${version?.status ?? "closed"}`}>
      <td colSpan={8}>
        <span className="pa-version-label">
          <GitBranch aria-hidden="true" />
          {version?.label ?? label}
          {version?.is_current && <span className="pa-version-current">{t("actual", "current")}</span>}
        </span>
        {version && (
          <>
            {version.description && (
              <span className="pa-version-description">{version.description}</span>
            )}
            <span className="pa-version-state">{versionState(version, t, language)}</span>
            <span className="pa-version-meta">
              {version.commits === 1
                ? t("1 guardado", "1 save")
                : t(`${version.commits} guardados`, `${version.commits} saves`)}
            </span>
          </>
        )}
      </td>
    </tr>
  );
}

/** Una fecha ISO como la escribiría alguien acá, con hora.
 *
 * El backend manda ISO 8601 porque es lo que se transporta sin ambigüedad; el
 * formato local se arma recién al mostrarlo.
 *
 * Args:
 *   iso: la fecha tal como vino del backend.
 *
 * Returns:
 *   Fecha y hora en formato uruguayo.
 */
function formatDateTime(iso: string, language: "es" | "en") {
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "es-UY", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(reason: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(reason, fallback);
  return reason instanceof Error ? reason.message : fallback;
}

/** Un número grande con su etiqueta, para el resumen de arriba.
 *
 * Args (props):
 *   label: qué se está contando.
 *   value: cuánto.
 *   icon: el ícono que lo acompaña.
 *
 * Returns:
 *   La ficha.
 */
function StatTile({
  icon: Icon,
  tone,
  label,
  value,
  hint,
  active,
  onSelect,
}: {
  icon: typeof GitCommit;
  tone: string;
  label: string;
  value: number;
  hint?: string;
  active: boolean;
  onSelect: () => void;
}) {
  const { language } = useLanguage();
  return (
    <button
      className={`pa-stat pa-stat-${tone} ${active ? "pa-stat-on" : ""}`}
      type="button"
      onClick={onSelect}
      aria-pressed={active}
    >
      <span className="pa-stat-icon" aria-hidden="true">
        <Icon />
      </span>
      <span className="pa-stat-body">
        <small>{label}</small>
        <strong>{value.toLocaleString(language === "en" ? "en-US" : "es-UY")}</strong>
        {hint && <span className="pa-stat-hint">{hint}</span>}
      </span>
    </button>
  );
}

/**
 * Una fila del historial: un evento con su resumen.
 *
 * Los guardados muestran cuántos axiomas movieron y dejan entrar al detalle;
 * los eventos que no tocan la ontología —alguien entró al equipo, cambió de
 * rol— muestran sus datos ahí mismo, porque no hay más que ver.
 *
 * Args (props):
 *   entry: el evento.
 *   onOpen: abrir su ficha.
 *
 * Returns:
 *   La fila.
 */
function EntryRow({
  entry,
  projectId,
  onOpen,
  isNew = false,
}: {
  entry: HistoryEntry;
  projectId: number;
  onOpen: () => void;
  /** Llegó sola, por algo que hizo otra persona: se resalta un momento. */
  isNew?: boolean;
}) {
  const { language, t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [changes, setChanges] = useState(entry.changes);
  const isCommit = Boolean(entry.commit_hash);
  const missing = entry.changes_count - changes.length;

  const toggle = async (event: React.MouseEvent) => {
    event.stopPropagation();
    const next = !expanded;
    setExpanded(next);
    if (next && missing > 0) {
      const full = await fetchHistoryEntry(projectId, entry.id).catch(() => null);
      if (full) setChanges(full.changes);
    }
  };

  return (
    <>
      <tr
        className={isNew ? "pa-row pa-row-new" : "pa-row"}
        onClick={onOpen}
        title={t("Ver el registro completo", "View full record")}
      >
        <td className="pa-cell-date">{formatDateTime(entry.recorded_at, language)}</td>
        <td>
          <span className="pa-user" title={entry.username ?? undefined}>
            <MemberAvatar
              person={{
                full_name: entry.user_display,
                username: entry.username ?? undefined,
                profile_image_url: entry.user_profile_image_url,
              }}
              className="pa-avatar"
            />
            {entry.user_display}
          </span>
        </td>
        <td>
          <span className={`pa-pill pa-pill-${EVENT_TONE[entry.event_type] ?? "info"}`}>
            {eventLabel(entry.event_type, entry.event_label, language)}
          </span>
        </td>
        <td>
          <span className={isCommit ? "pa-origin pa-origin-ontology" : "pa-origin"}>
            {originLabel(entry, language)}
          </span>
        </td>
        <td className="pa-cell-entity">
          {isCommit ? (
            <>
              {entry.changes_count} {entry.changes_count === 1 ? t("cambio", "change") : t("cambios", "changes")}
              <small>{entry.commit_label}</small>
            </>
          ) : (
            targetLabel(entry.target_type, language)
          )}
        </td>
        <td className="pa-cell-message">
          {enrichmentMetadata(entry.metadata) && (
            <span
              className="pa-origin-api"
              title={t(
                "Incluye cambios sugeridos por la API de enriquecimiento",
                "Includes changes suggested by the enrichment API",
              )}
            >
              API
            </span>
          )}{" "}
          {eventMessage(entry, language)}
        </td>
        <td className="pa-cell-justification">
          {entry.justification ? (
            <span title={entry.justification}>{entry.justification}</span>
          ) : (
            <span className="pa-muted">{t("Sin justificar", "No justification")}</span>
          )}
        </td>
        <td className="pa-cell-toggle">
          {entry.changes_count > 0 && (
            <button
              className="pa-toggle"
              type="button"
              onClick={toggle}
              aria-label={expanded ? t("Ocultar cambios", "Hide changes") : t("Ver cambios", "View changes")}
            >
              {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            </button>
          )}
        </td>
      </tr>

      {expanded && (
        <tr className="pa-detail-row">
          <td colSpan={8}>
            <EntryChanges
              projectId={projectId}
              changes={changes}
              document={documentOf(entry.metadata)}
            />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * Los cambios de un guardado desplegados en el historial.
 *
 * Es la misma tabla que el detalle del evento —ámbito, acción, tipo, sujeto,
 * relación y objeto—: antes acá quedaba la de una entidad por fila, y el mismo
 * cambio se leía distinto según dónde se lo mirara. Va en su propio componente
 * para pedir los nombres solo al desplegar, y no uno por cada fila de la página.
 */
function EntryChanges({
  projectId,
  changes,
  document,
}: {
  projectId: number;
  changes: HistoryChange[];
  /** Los prefijos del documento al guardar, si la entrada los tiene. */
  document: EntryDocument | null;
}) {
  const namer = useEntityNames(
    projectId,
    changes.flatMap((change) => mentionedIris(change)),
    document,
  );
  return (
    <div className="pa-entry-changes">
      <ChangesTable changes={changes} namer={namer} />
    </div>
  );
}

/** Los controles para moverse por el historial.
 *
 * Args (props):
 *   offset: cuántas entradas se saltearon.
 *   limit: cuántas trae cada página.
 *   total: cuántas hay con los filtros puestos.
 *   onChange: a qué posición ir.
 *
 * Returns:
 *   Los botones y el "N–M de T", o nada si entra todo en una página.
 */
function Pagination({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (next: number) => void;
}) {
  const { t } = useLanguage();
  // Ventana corta alrededor de la actual: con muchas paginas, listarlas todas
  // desborda la barra.
  const numbers: (number | "gap")[] = [];
  for (let index = 1; index <= pages; index += 1) {
    if (index <= 2 || index > pages - 2 || Math.abs(index - page) <= 1) {
      numbers.push(index);
    } else if (numbers[numbers.length - 1] !== "gap") {
      numbers.push("gap");
    }
  }

  return (
    <nav className="pa-pagination" aria-label={t("Paginación", "Pagination")}>
      <button type="button" onClick={() => onChange(page - 1)} disabled={page <= 1}>
        ‹
      </button>
      {numbers.map((item, index) =>
        item === "gap" ? (
          <span key={`gap-${index}`}>…</span>
        ) : (
          <button
            key={item}
            type="button"
            className={item === page ? "pa-page-on" : ""}
            onClick={() => onChange(item)}
          >
            {item}
          </button>
        ),
      )}
      <button type="button" onClick={() => onChange(page + 1)} disabled={page >= pages}>
        ›
      </button>
    </nav>
  );
}

/**
 * La pantalla de auditoría: todo lo que pasó en el proyecto.
 *
 * Los filtros y la paginación viven en el estado de este componente, y cada vez
 * que cambian se pide de nuevo al backend. No se filtra en el navegador porque
 * el historial de un proyecto viejo puede ser de miles de entradas: traerlas
 * todas para mostrar veinte no tendría sentido.
 *
 * Los valores que ofrecen los filtros también vienen del backend, así que solo
 * se ofrece lo que de verdad aparece en *este* proyecto.
 *
 * Args (props):
 *   project: el proyecto.
 *   canRevert: si mostrar la opción de restaurar.
 *   initialEntryId: un evento para abrir de entrada, cuando se llega desde
 *     otra pantalla —el historial de una entidad en el editor—. Volver lleva a
 *     la lista, como si se lo hubiera abierto desde acá.
 *
 * Returns:
 *   El resumen, los filtros y la lista de eventos.
 */
export function ProjectAudit({
  project,
  currentUser,
  roles,
  canJustify,
  canRevert,
  initialEntryId = null,
}: {
  project: Project;
  currentUser: AuthUser;
  /** Catálogo de roles, para mostrar nombres donde el evento guardó códigos. */
  roles: ProjectRole[];
  /** Permiso JUSTIFY_CHANGES, resuelto por el dashboard desde los roles. */
  canJustify: boolean;
  /** Permiso REVERT_ONTOLOGY: restaurar pisa el trabajo de todos. */
  canRevert: boolean;
  initialEntryId?: number | null;
}) {
  const { language, t } = useLanguage();
  const [view, setView] = useState<"history" | "version" | "entry">(
    initialEntryId !== null ? "entry" : "history",
  );
  const [openEntryId, setOpenEntryId] = useState<number | null>(initialEntryId);
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<HistoryFilters | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Lo que el usuario esta escribiendo, y lo que efectivamente se consulto.
  // Separarlos es lo que hace que "Aplicar filtros" tenga sentido.
  const [draft, setDraft] = useState({
    from: "",
    to: "",
    userId: "",
    eventType: "",
    q: "",
    version: "",
  });
  const [applied, setApplied] = useState(draft);
  // Familias elegidas desde los tiles; ninguna es todo. Se combinan —ontología
  // y proyecto, por ejemplo— y elegir las cuatro es lo mismo que "Eventos
  // totales". El select de "Acción" las refina, así que si hay un tipo puntual
  // elegido, ese gana.
  const [families, setFamilies] = useState<ReadonlySet<string>>(() => new Set());
  /** Hay entradas nuevas que la lista de ahora no muestra. */
  const [hasNewEvents, setHasNewEvents] = useState(false);
  /** Las filas con un id mayor a este llegaron solas: se resaltan un momento. */
  const [newAbove, setNewAbove] = useState<number | null>(null);

  const query = useMemo<HistoryQuery>(
    () => ({
      eventTypes: applied.eventType
        ? [applied.eventType]
        : [...families].flatMap((name) => FAMILIES[name] ?? []),
      userId: applied.userId ? Number(applied.userId) : null,
      from: applied.from || undefined,
      to: applied.to || undefined,
      q: applied.q.trim() || undefined,
      version: applied.version !== "" ? Number(applied.version) : null,
    }),
    [applied, families],
  );

  const loadPage = useCallback(
    async (targetPage: number) => {
      const result = await fetchProjectHistory(project.id, {
        ...query,
        limit: PAGE_SIZE,
        offset: (targetPage - 1) * PAGE_SIZE,
      });
      setTotal(result.count);
      setEntries(result.results);
      setPage(targetPage);
      // La primera página es donde aparece lo nuevo: ya se está viendo.
      if (targetPage === 1) setHasNewEvents(false);
    },
    [project.id, query],
  );

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadPage(1), fetchHistoryFilters(project.id)])
      .then(([, filterOptions]) => {
        if (cancelled) return;
        setFilters(filterOptions);
        setError("");
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason, t("No se pudo cargar la auditoría", "The audit log could not be loaded")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, loadPage, t]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /**
   * Si la lista está mostrando lo último sin recortes, y lo más nuevo que
   * muestra. El pulso avisa fuera del render y necesita lo de ahora.
   */
  const isFiltered =
    families.size > 0 || Object.values(applied).some((value) => value.trim() !== "");
  // Ref y no estado: lo lee el listener del pulso, una función creada una sola
  // vez que vería los valores viejos si leyera el estado directamente. El
  // efecto de abajo copia acá los valores vigentes. Ver la explicación completa
  // en `projects/hooks/useEditingLock.ts`.
  const listingRef = useRef({ atTop: false, shownMax: 0 });
  useEffect(() => {
    listingRef.current = {
      atTop: view === "history" && page === 1 && !isFiltered,
      shownMax: entries.reduce((max, entry) => Math.max(max, entry.id), 0),
    };
  }, [view, page, isFiltered, entries]);

  // Lo que guardan los demás llega solo, por el pulso del proyecto. Si se está
  // mirando la primera página sin filtros, las filas nuevas se suman arriba y
  // se resaltan; si no, se avisa con una pastilla y no se mueve nada: quien
  // está en la página 3 o filtrando no quiere que la lista le cambie debajo.
  // El efecto de abajo devuelve la función que entrega `subscribePulse`, y
  // React la ejecuta como limpieza para cancelar la suscripción.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== project.id) return;
        if (snapshot.pulse.history.last_id === previous.pulse.history.last_id) return;

        // Los totales de arriba y las opciones de los filtros no mueven la
        // lista: se ponen al día siempre.
        fetchHistoryFilters(project.id)
          .then(setFilters)
          .catch(() => undefined);

        const { atTop, shownMax } = listingRef.current;
        if (!atTop) {
          setHasNewEvents(true);
          return;
        }
        loadPage(1)
          .then(() => setNewAbove(shownMax))
          .catch(() => setHasNewEvents(true));
      }),
    [project.id, subscribePulse, loadPage],
  );

  // El resaltado se va solo.
  useEffect(() => {
    if (newAbove === null) return;
    const timer = window.setTimeout(() => setNewAbove(null), NEW_ROW_MS);
    return () => window.clearTimeout(timer);
  }, [newAbove]);

  const familyTotal = (codes: string[]) =>
    (filters?.event_types ?? [])
      .filter((option) => codes.includes(option.value))
      .reduce((sum, option) => sum + option.count, 0);

  // Un tile se aplica solo: es una acción directa, no un filtro que haya que
  // confirmar. Limpia el tipo puntual para que no se contradigan.
  const clearEventType = () => {
    setDraft((current) => ({ ...current, eventType: "" }));
    setApplied((current) => ({ ...current, eventType: "" }));
  };

  /** Suma o saca una familia del filtro. */
  const toggleFamily = (name: string) => {
    setFamilies((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      // Las cuatro juntas son todo: se vuelve a "Eventos totales", que además
      // trae lo que no es de ninguna familia.
      return next.size === Object.keys(FAMILIES).length ? new Set() : next;
    });
    clearEventType();
  };

  /** "Eventos totales": sin filtro de familia. */
  const showAllFamilies = () => {
    setFamilies(new Set());
    clearEventType();
  };

  if (view === "version") {
    return (
      <VersionClose
        project={project}
        currentUser={currentUser}
        canJustify={canJustify}
        onBack={() => setView("history")}
      />
    );
  }

  if (view === "entry" && openEntryId !== null) {
    return (
      <AuditEntryDetail
        // Otro evento es otra pantalla: sin la key conservaba la operación
        // abierta y la justificación en edición del anterior.
        key={openEntryId}
        projectId={project.id}
        entryId={openEntryId}
        onOpenEntry={setOpenEntryId}
        roles={roles}
        canJustify={canJustify}
        canRevert={canRevert}
        onRestored={() => {
          // El historial cambió: hay un guardado nuevo que mostrar.
          setView("history");
          loadPage(1).catch(() => undefined);
        }}
        onBack={() => {
          setView("history");
          loadPage(page).catch(() => undefined);
        }}
      />
    );
  }

  if (loading) {
    return (
      <section className="oe-page oe-page-loading">
        <OntologySpinner />
        <p>{t("Cargando la auditoría…", "Loading audit log…")}</p>
      </section>
    );
  }

  const summary = filters?.summary;
  const versions = filters?.versions ?? [];
  const versionsById = new Map(versions.map((version) => [version.id, version]));
  const currentVersion = versions.find((version) => version.is_current) ?? null;
  const currentIsEmpty =
    page === 1 &&
    !isFiltered &&
    currentVersion !== null &&
    entries.length > 0 &&
    entries[0].version?.id !== currentVersion.id;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstShown = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;

  return (
    <section className="oe-page pa-page" aria-label={`${t("Auditoría de", "Audit log for")} ${project.name}`}>
      <header className="pa-header">
        <div>
          <h1>{t("Auditoría", "Audit")}</h1>
          <p>{t("Consulta y analiza los cambios registrados en el proyecto.", "Review and analyze the changes recorded in the project.")}</p>
          {currentVersion && (
            <p className={`pa-current-version pa-version-${currentVersion.status}`}>
              <GitBranch aria-hidden="true" />
              {t("Versión actual:", "Current version:")} <strong>{currentVersion.label}</strong>
              {" · "}
              {currentVersion.status === "pending"
                ? t("cierre pendiente de aprobación", "closure awaiting approval")
                : t("en curso", "in progress")}
            </p>
          )}
        </div>
        <div className="pa-header-actions">
          <button className="modal-button-ghost" type="button" onClick={() => setView("version")}>
            <GitBranch aria-hidden="true" /> {t("Cierre de versión", "Version closure")}
          </button>
          <a className="button-primary" href={historyExportUrl(project.id, query)} download>
            <Download aria-hidden="true" /> {t("Exportar", "Export")}
          </a>
        </div>
      </header>

      {summary && (
        <div className="pa-stats">
          <StatTile
            icon={ScrollText}
            tone="neutral"
            label={t("Eventos totales", "Total events")}
            value={summary.total}
            active={families.size === 0}
            onSelect={showAllFamilies}
          />
          <StatTile
            icon={GitCommit}
            tone="info"
            label={t("Ontología", "Ontology")}
            value={familyTotal(ONTOLOGY_EVENTS)}
            hint={`${summary.changes.toLocaleString(language === "en" ? "en-US" : "es-UY")} ${t("cambios en axiomas", "axiom changes")}`}
            active={families.has("ontology")}
            onSelect={() => toggleFamily("ontology")}
          />
          <StatTile
            icon={Users}
            tone="warning"
            label={t("Equipo", "Team")}
            value={familyTotal(TEAM_EVENTS)}
            active={families.has("team")}
            onSelect={() => toggleFamily("team")}
          />
          <StatTile
            icon={GitBranch}
            tone="good"
            label={t("Versiones", "Versions")}
            value={familyTotal(VERSION_EVENTS)}
            active={families.has("version")}
            onSelect={() => toggleFamily("version")}
          />
          <StatTile
            icon={FolderCog}
            tone="project"
            label={t("Proyecto", "Project")}
            value={familyTotal(PROJECT_EVENTS)}
            active={families.has("project")}
            onSelect={() => toggleFamily("project")}
          />
        </div>
      )}

      <section className="card pa-filters">
        <label className="oe-field">
          <span className="oe-field-label">{t("Desde", "From")}</span>
          <input
            type="date"
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </label>
        <label className="oe-field">
          <span className="oe-field-label">{t("Hasta", "To")}</span>
          <input
            type="date"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </label>
        <label className="oe-field pa-filter-user">
          <span className="oe-field-label">{t("Usuario", "User")}</span>
          <Dropdown
            value={draft.userId}
            options={[
              { value: "", label: t("Todos", "All") },
              ...(filters?.users ?? []).map((option) => ({
                value: String(option.id),
                label: option.display,
                hint: String(option.count),
              })),
            ]}
            onChange={(next) => setDraft({ ...draft, userId: next })}
            ariaLabel={t("Usuario", "User")}
          />
        </label>
        <label className="oe-field pa-filter-version">
          <span className="oe-field-label">{t("Versión", "Version")}</span>
          <Dropdown
            value={draft.version}
            options={[
              { value: "", label: t("Todas", "All") },
              ...versions.map((version) => ({
                value: String(version.number),
                label: version.is_current ? `${version.label} (${t("actual", "current")})` : version.label,
                hint:
                  version.commits === 1
                    ? t("1 guardado", "1 save")
                    : t(`${version.commits} guardados`, `${version.commits} saves`),
              })),
            ]}
            onChange={(next) => setDraft({ ...draft, version: next })}
            ariaLabel={t("Versión", "Version")}
          />
        </label>
        <label className="oe-field pa-filter-action">
          <span className="oe-field-label">{t("Acción", "Action")}</span>
          <Dropdown
            value={draft.eventType}
            options={[
              { value: "", label: t("Todas", "All") },
              ...(filters?.event_types ?? []).map((option) => ({
                value: option.value,
                label: eventLabel(option.value, option.label, language),
                hint: String(option.count),
              })),
            ]}
            onChange={(next) => setDraft({ ...draft, eventType: next })}
            ariaLabel={t("Acción", "Action")}
          />
        </label>
        <label className="oe-field pa-search">
          <span className="oe-field-label">{t("Buscar", "Search")}</span>
          <input
            type="search"
            value={draft.q}
            placeholder={t("Texto del evento", "Event text")}
            onChange={(event) => setDraft({ ...draft, q: event.target.value })}
          />
        </label>
        <button className="button-primary pa-apply" type="button" onClick={() => setApplied(draft)}>
          {t("Aplicar filtros", "Apply filters")}
        </button>
      </section>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <section className="card pa-table-card">
        {hasNewEvents && (
          <button
            className="live-pill pa-new-events"
            type="button"
            onClick={() => loadPage(1).catch(() => undefined)}
          >
            {t("Hay eventos nuevos · Ver", "There are new events · View")}
          </button>
        )}

        {entries.length === 0 ? (
          <div className="qm-empty">
            <FileStack aria-hidden="true" />
            <h1>{t("Sin actividad registrada", "No activity recorded")}</h1>
            <p>
              {t("Acá van a aparecer los cambios sobre las ontologías del proyecto y los movimientos del equipo.", "Changes to the project's ontologies and team activity will appear here.")}
            </p>
          </div>
        ) : (
          <>
            <div className="pa-table-scroll">
              <table className="pa-table">
                <thead>
                  <tr>
                    <th>{t("Fecha y hora", "Date and time")}</th>
                    <th>{t("Usuario", "User")}</th>
                    <th>{t("Acción", "Action")}</th>
                    <th>{t("Origen", "Source")}</th>
                    <th>{t("Entidad", "Entity")}</th>
                    <th>{t("Descripción", "Description")}</th>
                    <th>{t("Justificación", "Justification")}</th>
                    <th aria-label={t("Cambios", "Changes")} />
                  </tr>
                </thead>
                <tbody>
                  {/* La versión en curso todavía sin nada: igual se dice que es
                      la actual, o la tabla arrancaría con la anterior. */}
                  {currentIsEmpty && currentVersion && (
                    <>
                      <VersionRow version={currentVersion} label={currentVersion.label} />
                      <tr className="pa-version-empty">
                        <td colSpan={8}>
                          {t("Todavía no hay eventos en esta versión.", "There are no events in this version yet.")}
                        </td>
                      </tr>
                    </>
                  )}
                  {entries.map((entry, index) => {
                    const versionId = entry.version?.id ?? null;
                    const startsVersion =
                      entry.version != null &&
                      (index === 0 || versionId !== (entries[index - 1].version?.id ?? null));
                    return (
                      <Fragment key={entry.id}>
                        {startsVersion && entry.version && (
                          <VersionRow
                            version={versionsById.get(entry.version.id)}
                            label={entry.version.label}
                          />
                        )}
                        <EntryRow
                          entry={entry}
                          projectId={project.id}
                          isNew={newAbove !== null && entry.id > newAbove}
                          onOpen={() => {
                            setOpenEntryId(entry.id);
                            setView("entry");
                          }}
                        />
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <footer className="pa-table-footer">
              <span>
                {t("Mostrando", "Showing")} {firstShown} {t("a", "to")} {Math.min(page * PAGE_SIZE, total)} {t("de", "of")} {total} {t("eventos", "events")}
              </span>
              <Pagination
                page={page}
                pages={pages}
                onChange={(next) => {
                  if (next >= 1 && next <= pages) loadPage(next).catch(() => undefined);
                }}
              />
            </footer>
          </>
        )}
      </section>

    </section>
  );
}
