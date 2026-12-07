import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CalendarClock,
  FileText,
  GitCommit,
  Pencil,
  History,
  Save,
  Sparkles,
  Search,
  Tag,
  User,
} from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { OntologySpinner } from "../../components/OntologySpinner";

import { fetchChangeChildren, fetchHistoryEntry, updateJustification } from "../api/auditApi";
import type { HistoryChange, HistoryEntry } from "../api/auditApi";
import type { ProjectRole } from "../api/projectsApi";
import { ErrorBanner } from "../../components/ErrorBanner";
import {
  CHANGE_TONE,
  EVENT_TONE,
  enrichmentMetadata,
  isFromEnrichment,
  eventLabel,
  eventMessage,
  metadataFields,
  originLabel,
  shortenAxiomText,
  targetLabel,
} from "./auditFormat";
import { RestoreDialog } from "./RestoreDialog";
import { useLanguage } from "../../i18n/LanguageContext";
import type { Language } from "../../i18n/LanguageContext";
import { ChangesTable } from "./auditAxiom";
import { documentOf, mentionedIris, useEntityNames } from "./auditAxiomModel";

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
function formatDateTime(iso: string, language: Language) {
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "es-UY", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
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
/** Un tamaño de archivo legible. */
function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function errorMessage(reason: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(reason, fallback);
  return reason instanceof Error ? reason.message : fallback;
}

/** Una etiqueta con su valor, para la ficha del evento.
 *
 * Args (props):
 *   label: qué dato es.
 *   children: el valor.
 *
 * Returns:
 *   El par etiqueta-valor.
 */
function Field({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof User;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pa-detail-field">
      <Icon className="pa-detail-icon" aria-hidden="true" />
      <div>
        <small>{label}</small>
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Cómo se cuenta cada acción en el resumen: singular y plural. */
const ACTION_COUNTS: Record<string, [string, string]> = {
  ADDED: ["agregado", "agregados"],
  DELETED: ["eliminado", "eliminados"],
  MODIFIED: ["modificado", "modificados"],
  RENAMED: ["renombrado", "renombrados"],
  MERGED: ["fusión", "fusiones"],
  MOVED: ["movido", "movidos"],
  IMPORTED: ["importado", "importados"],
};
const ACTION_COUNTS_EN: Record<string, [string, string]> = {
  ADDED: ["added", "added"], DELETED: ["deleted", "deleted"],
  MODIFIED: ["modified", "modified"], RENAMED: ["renamed", "renamed"],
  MERGED: ["merge", "merges"], MOVED: ["moved", "moved"], IMPORTED: ["imported", "imported"],
};

/**
 * Los cambios de un guardado contados por acción: "2 agregados · 1 eliminado".
 *
 * Son los de primer nivel, los mismos que lista la tabla: una operación cuenta
 * una vez, con sus cambios adentro.
 */
function changesSummary(changes: HistoryChange[], language: Language) {
  if (changes.length === 0) return language === "en" ? "None" : "Ninguno";
  const counts = new Map<string, number>();
  for (const change of changes) {
    counts.set(change.change_type, (counts.get(change.change_type) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([type, count]) => {
      const labels = language === "en" ? ACTION_COUNTS_EN : ACTION_COUNTS;
      const [one, many] = labels[type] ?? (language === "en" ? ["change", "changes"] : ["cambio", "cambios"]);
      return `${count} ${count === 1 ? one : many}`;
    })
    .join(" · ");
}

/** Cuántos cambios de una operación se piden por vez. */
const OPERATION_PAGE = 50;

/** Cómo se llama cada operación, y cómo se cuentan sus cambios. */
const OPERATION_TITLES: Record<string, { title: string; unit: [string, string] }> = {
  NamespaceChange: { title: "Cambio de espacio de nombres", unit: ["cambio", "cambios"] },
  Merge: { title: "Fusión de entidades", unit: ["axioma movido", "axiomas movidos"] },
  AnnotationEdit: { title: "Modificación de una anotación", unit: ["cambio", "cambios"] },
  AxiomAnnotationEdit: { title: "Anotaciones de un axioma", unit: ["cambio", "cambios"] },
};

/**
 * Los cambios que forman una operación: la tercera pantalla de la auditoría.
 *
 * En el evento, un cambio de espacio de nombres o una fusión es una sola fila
 * que dice qué se hizo. Acá está cómo se hizo: cada entidad renombrada, cada
 * axioma que se movió. Son las filas de siempre, que es lo que se usa para
 * restaurar, así que lo que se ve acá es exactamente lo que quedó registrado.
 *
 * Se piden de a páginas y se pueden buscar, porque mudar un espacio de nombres
 * en una ontología grande son miles de renombres.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   entry: el evento al que pertenece.
 *   operation: la fila de la operación.
 *   onBack: volver al evento.
 *
 * Returns:
 *   La pantalla.
 */
function OperationDetail({
  projectId,
  entry,
  operation,
  onBack,
}: {
  projectId: number;
  entry: HistoryEntry;
  operation: HistoryChange;
  onBack: () => void;
}) {
  const { language, t } = useLanguage();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<{ search: string; rows: HistoryChange[]; count: number } | null>(
    null,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const operationId = operation.id ?? 0;

  // Se busca cuando se deja de tipear, no con cada letra.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    fetchChangeChildren(projectId, entry.id, operationId, { q: search, limit: OPERATION_PAGE })
      .then((data) => {
        if (!cancelled) setPage({ search, rows: data.results, count: data.count });
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason, t("No se pudieron cargar los cambios", "The changes could not be loaded")));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, entry.id, operationId, search, t]);

  const loading = page === null || page.search !== search;

  const loadMore = async () => {
    if (!page) return;
    setLoadingMore(true);
    try {
      const data = await fetchChangeChildren(projectId, entry.id, operationId, {
        q: page.search,
        limit: OPERATION_PAGE,
        offset: page.rows.length,
      });
      setPage({ ...page, rows: [...page.rows, ...data.results], count: data.count });
    } catch (reason) {
      setError(errorMessage(reason, t("No se pudieron cargar más cambios", "More changes could not be loaded")));
    } finally {
      setLoadingMore(false);
    }
  };

  const kind = String(operation.value?.type ?? "");
  const baseMeta = OPERATION_TITLES[kind] ?? { title: "Operación", unit: ["cambio", "cambios"] };
  const operationEnglish: Record<string, { title: string; unit: [string, string] }> = {
    NamespaceChange: { title: "Namespace change", unit: ["change", "changes"] },
    Merge: { title: "Entity merge", unit: ["axiom moved", "axioms moved"] },
    AnnotationEdit: { title: "Annotation change", unit: ["change", "changes"] },
    AxiomAnnotationEdit: { title: "Axiom annotations", unit: ["change", "changes"] },
  };
  const meta = language === "en" ? operationEnglish[kind] ?? { title: "Operation", unit: ["change", "changes"] } : baseMeta;
  const total = operation.children_count ?? 0;

  // La operación se muestra como una fila más, con la misma tabla: sin el
  // enlace, que ya se siguió para llegar acá.
  // `useMemo` mantiene el mismo arreglo entre renders mientras no cambie
  // `operation`.
  const operationRow = useMemo(() => [{ ...operation, children_count: 0 }], [operation]);
  const namer = useEntityNames(
    projectId,
    [operation, ...(page?.rows ?? [])].flatMap((change) => mentionedIris(change)),
    documentOf(entry.metadata),
  );

  return (
    <section className="oe-page pa-page" aria-label={meta.title}>
      <header className="pa-header">
        <div>
          <button className="pa-back" type="button" onClick={onBack}>
            <ArrowLeft aria-hidden="true" /> {t("Volver al evento", "Back to event")}
          </button>
          <h1>{meta.title}</h1>
          <div className="pa-detail-heading">
            <span className={`pa-pill pa-pill-${EVENT_TONE[entry.event_type] ?? "info"}`}>
              {eventLabel(entry.event_type, entry.event_label, language)}
            </span>
            <p className="pa-detail-message">
              {entry.commit_label ? `${entry.commit_label} · ` : ""}
              {formatDateTime(entry.recorded_at, language)} · {entry.user_display}
            </p>
          </div>
        </div>
      </header>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <section className="card pa-table-card">
        <ChangesTable changes={operationRow} namer={namer} />
        <p className="pa-operation-total pa-operation-status">
          {total} {total === 1 ? meta.unit[0] : meta.unit[1]}
        </p>
      </section>

      <section className="card pa-table-card">
        <div className="pa-operation-head">
          <h2 className="pa-section-title">{t("Cambios de la operación", "Operation changes")}</h2>
          <label className="oe-search pa-operation-search">
            <Search aria-hidden="true" />
            <input
              type="text"
              placeholder={t("Buscar por nombre o IRI", "Search by name or IRI")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("Buscar en los cambios de la operación", "Search operation changes")}
            />
          </label>
        </div>

        {loading ? (
          <p className="oe-section-loading pa-operation-status" role="status">
            <OntologySpinner size="small" />
            {t("Cargando…", "Loading…")}
          </p>
        ) : page.rows.length === 0 ? (
          <p className="pa-empty-line pa-operation-status">
            {page.search ? t("Ningún cambio coincide con la búsqueda.", "No changes match your search.") : t("La operación no tiene cambios.", "This operation has no changes.")}
          </p>
        ) : (
          <>
            <ChangesTable changes={page.rows} namer={namer} />
            <div className="pa-operation-footer">
              <span>
                {t("Se muestran", "Showing")} {page.rows.length} {t("de", "of")} {page.count}
                {page.search ? t(" que coinciden", " matching") : ""}.
              </span>
              {page.rows.length < page.count && (
                <button
                  className="modal-button-ghost"
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                >
                  {loadingMore ? t("Cargando…", "Loading…") : t("Cargar más", "Load more")}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </section>
  );
}

/**
 * La ficha de un evento del historial, con todos sus cambios.
 *
 * El listado del historial recorta los cambios de cada entrada para no traer
 * cientos; esta pantalla los pide de nuevo, completos, porque acá es donde se
 * los mira. Una operación —un cambio de espacio de nombres, una fusión— es una
 * fila, y sus cambios se ven en su propia pantalla (`OperationDetail`).
 *
 * Desde acá se restaura: el botón de arriba a la derecha abre el diálogo, que
 * es quien se encarga de mostrar qué cambiaría y de confirmar.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   entryId: la entrada a mostrar.
 *   roles: los roles del proyecto, para nombrar los de un evento de equipo.
 *   canJustify, canRevert: los permisos de quien mira.
 *   onBack: volver al listado.
 *   onRestored: avisar cuando se restauró, para refrescar.
 *   onOpenEntry: ir a otro evento, como el guardado anterior o el siguiente.
 *
 * Returns:
 *   La ficha del evento.
 */
export function AuditEntryDetail({
  projectId,
  entryId,
  roles,
  canJustify,
  canRevert,
  onBack,
  onRestored,
  onOpenEntry,
}: {
  projectId: number;
  entryId: number;
  /** Ir a otro evento del historial, como el guardado anterior. */
  onOpenEntry?: (entryId: number) => void;
  /** Catálogo de roles del proyecto, para traducir códigos a nombres. */
  roles: ProjectRole[];
  /** Permiso JUSTIFY_CHANGES en este proyecto. */
  canJustify: boolean;
  /** Permiso REVERT_ONTOLOGY: restaurar pisa el trabajo de todos. */
  canRevert: boolean;
  onBack: () => void;
  /** Se llama tras restaurar, para volver al historial ya actualizado. */
  onRestored: () => void;
}) {
  const { language, t } = useLanguage();
  const [entry, setEntry] = useState<HistoryEntry | null>(null);
  const [justification, setJustification] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // El campo arranca bloqueado: editar es una acción explícita, para que una
  // justificación ya escrita no se pise sin querer.
  const [editing, setEditing] = useState(false);
  /** Si está abierta la confirmación de restaurar. */
  const [restoring, setRestoring] = useState(false);
  /** Qué cambios mostrar según su origen, cuando el commit mezcla API y persona. */
  const [originFilter, setOriginFilter] = useState<"all" | "api" | "user">("all");
  /** La operación cuyos cambios se están mirando, en su propia pantalla. */
  const [openOperation, setOpenOperation] = useState<HistoryChange | null>(null);
  // Las entidades se nombran como en el editor: con el modo "Mostrar como".
  const namer = useEntityNames(
    projectId,
    (entry?.changes ?? []).flatMap((change) => mentionedIris(change)),
    documentOf(entry?.metadata),
  );

  // Un evento de roles guarda códigos; el usuario reconoce los nombres.
  const roleName = useMemo(() => {
    const byCode = new Map(roles.map((role) => [role.code, role.name]));
    return (code: string) => byCode.get(code) ?? code;
  }, [roles]);

  useEffect(() => {
    let cancelled = false;
    fetchHistoryEntry(projectId, entryId)
      .then((full) => {
        if (cancelled) return;
        setEntry(full);
        setJustification(full.justification);
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason, t("No se pudo cargar el registro", "The record could not be loaded")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, entryId, t]);

  const startEditing = () => {
    setJustification(entry?.justification ?? "");
    setError("");
    setEditing(true);
  };

  const cancelEditing = () => {
    setJustification(entry?.justification ?? "");
    setError("");
    setEditing(false);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const updated = await updateJustification(projectId, entryId, justification);
      setEntry(updated);
      setEditing(false);
    } catch (reason) {
      setError(errorMessage(reason, t("No se pudo guardar la justificación", "The justification could not be saved")));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="oe-page oe-page-loading">
        <OntologySpinner />
        <p>{t("Cargando el registro…", "Loading record…")}</p>
      </section>
    );
  }

  if (!entry) {
    return (
      <section className="oe-page pa-page">
        <button className="pa-back" type="button" onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> {t("Volver a la auditoría", "Back to audit")}
        </button>
        <ErrorBanner>{error || t("Registro no encontrado", "Record not found")}</ErrorBanner>
      </section>
    );
  }

  if (openOperation) {
    return (
      <OperationDetail
        projectId={projectId}
        entry={entry}
        operation={openOperation}
        onBack={() => setOpenOperation(null)}
      />
    );
  }

  const isCommit = Boolean(entry.commit_hash);
  const meta = metadataFields(entry.metadata, roleName, language);
  const enrichment = enrichmentMetadata(entry.metadata);
  const hasApiChanges = entry.changes.some(isFromEnrichment);
  const shownChanges = entry.changes.filter((change) =>
    originFilter === "all" ? true : (originFilter === "api") === isFromEnrichment(change),
  );

  return (
    <section className="oe-page pa-page" aria-label={t("Detalle del registro de auditoría", "Audit record details")}>
      <header className="pa-header">
        <div>
          <button className="pa-back" type="button" onClick={onBack}>
            <ArrowLeft aria-hidden="true" /> {t("Volver a la auditoría", "Back to audit")}
          </button>
          <h1>{t("Detalle del evento", "Event details")}</h1>
          <div className="pa-detail-heading">
            <span className={`pa-pill pa-pill-${EVENT_TONE[entry.event_type] ?? "info"}`}>
              {eventLabel(entry.event_type, entry.event_label, language)}
            </span>
            <p className="pa-detail-message">{eventMessage(entry, language)}</p>
          </div>
        </div>

        {/*
          Restaurar vive acá y no en la lista del historial: es una acción sobre
          este guardado en particular, y conviene decidirla mirando qué hizo.
        */}
        {/*
          Si la ontología de este guardado se eliminó, restaurarlo la recupera,
          y el botón lo dice así. El guardado de una eliminación vuelve al estado
          de antes de eliminarla.
        */}
        {canRevert && entry.commit_id !== null && (
          entry.ontology?.deleted ? (
            <button
              className="button-ghost pa-detail-restore"
              type="button"
              onClick={() => setRestoring(true)}
              title={t(
                `Vuelve a poner ${entry.ontology.filename} en el proyecto, con el contenido de ${entry.event_type === "ONTOLOGY_DELETED" ? "antes de eliminarla" : entry.commit_label}. Pide confirmación.`,
                `Brings ${entry.ontology.filename} back into the project with its content from ${entry.event_type === "ONTOLOGY_DELETED" ? "before it was deleted" : entry.commit_label}. Confirmation is required.`,
              )}
            >
              <History aria-hidden="true" /> {t("Recuperar", "Recover")} {entry.ontology.filename}…
            </button>
          ) : entry.event_type === "ONTOLOGY_DELETED" ? (
            <button
              className="button-ghost pa-detail-restore"
              type="button"
              onClick={() => setRestoring(true)}
              title={t("Deja la ontología como estaba antes de eliminarla, con un guardado nuevo. Pide confirmación.", "Restores the ontology to its state before it was deleted and creates a new save. Confirmation is required.")}
            >
              <History aria-hidden="true" /> {t("Volver a antes de", "Restore before")} {entry.commit_label}…
            </button>
          ) : (
            <button
              className="button-ghost pa-detail-restore"
              type="button"
              onClick={() => setRestoring(true)}
              title={t(`Deja la ontología como quedó después de ${entry.commit_label}, con un guardado nuevo. Pide confirmación.`, `Restores the ontology to its state after ${entry.commit_label} and creates a new save. Confirmation is required.`)}
            >
              <History aria-hidden="true" /> {t("Volver a", "Restore")} {entry.commit_label}…
            </button>
          )
        )}
      </header>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <section className="card pa-detail-card">
        <div className="pa-detail-grid">
          <Field icon={CalendarClock} label={t("Fecha y hora", "Date and time")}>
            {formatDateTime(entry.recorded_at, language)}
          </Field>
          <Field icon={User} label={t("Usuario", "User")}>
            {entry.user_display}
          </Field>
          <Field icon={FileText} label={t("Origen", "Source")}>
            {originLabel(entry, language)}
          </Field>
          {isCommit ? (
            <Field icon={Tag} label={t("Cambios", "Changes")}>
              {changesSummary(entry.changes, language)}
            </Field>
          ) : (
            <Field icon={Tag} label={t("Entidad", "Entity")}>
              {targetLabel(entry.target_type, language)}
            </Field>
          )}
          {isCommit && (
            <Field icon={GitCommit} label={t("Guardado", "Save")}>
              <span title={entry.commit_hash ?? undefined}>{entry.commit_label}</span>
              {/* El anterior y el siguiente del mismo archivo, para recorrer
                  su historia sin volver al listado. */}
              {onOpenEntry && (entry.previous_commit || entry.next_commit) && (
                <span className="pa-commit-nav">
                  {entry.previous_commit && (
                    <button
                      className="pa-link-inline"
                      type="button"
                      onClick={() => onOpenEntry(entry.previous_commit!.entry_id)}
                      title={t("Ver el guardado anterior de este archivo", "View the previous save for this file")}
                    >
                      ← {t("anterior", "previous")}: {entry.previous_commit.label}
                    </button>
                  )}
                  {entry.next_commit && (
                    <button
                      className="pa-link-inline"
                      type="button"
                      onClick={() => onOpenEntry(entry.next_commit!.entry_id)}
                      title={t("Ver el guardado siguiente de este archivo", "View the next save for this file")}
                    >
                      {t("siguiente", "next")}: {entry.next_commit.label} →
                    </button>
                  )}
                </span>
              )}
            </Field>
          )}
        </div>
        {/* Sin "Descripción": repetía el mensaje, que ya es el subtítulo. Lo que
            escribe una persona va en la justificación. */}
      </section>

      {!editing && !entry.justification ? (
        // Vacía no ocupa una tarjeta entera para decir que no hay nada.
        <section className="card pa-justify-compact">
          <span className="pa-justify-compact-label">{t("Justificación", "Justification")}</span>
          <span className="pa-empty-line">{t("Sin justificación.", "No justification.")}</span>
          {canJustify && (
            <button className="modal-button-ghost" type="button" onClick={startEditing}>
              <Pencil aria-hidden="true" /> {t("Agregar", "Add")}
            </button>
          )}
        </section>
      ) : (
      <section className="card pa-detail-card">
        <div className="pa-justify-head">
          <h2 className="pa-section-title">{t("Justificación", "Justification")}</h2>
          {canJustify && !editing && (
            <button className="modal-button-ghost" type="button" onClick={startEditing}>
              <Pencil aria-hidden="true" /> {t("Editar", "Edit")}
            </button>
          )}
        </div>

        {editing ? (
          <div className="pa-justify">
            <textarea
              value={justification}
              rows={5}
              placeholder={t("Por qué se hizo este cambio, ticket asociado, decisión de modelado…", "Why this change was made, related ticket, modeling decision…")}
              onChange={(event) => setJustification(event.target.value)}
            />
            <div className="pa-justify-actions">
              <button
                className="modal-button-ghost"
                type="button"
                onClick={cancelEditing}
                disabled={saving}
              >
                {t("Cancelar", "Cancel")}
              </button>
              <button className="button-primary" type="button" onClick={save} disabled={saving}>
                <Save aria-hidden="true" /> {saving ? t("Guardando…", "Saving…") : t("Confirmar", "Confirm")}
              </button>
            </div>
          </div>
        ) : (
          <p className="pa-justify-text">{entry.justification}</p>
        )}
      </section>
      )}

      {enrichment && (
        <section className="card pa-detail-card">
          <h2 className="pa-section-title pa-section-title-icon">
            <Sparkles aria-hidden="true" /> {t("API de enriquecimiento", "Enrichment API")}
          </h2>
          <p className="pa-enrichment-summary">
            <span>
              {t("Corrida", "Run")} <strong>#{enrichment.run_id}</strong>
              {enrichment.mode === "one_shot"
                ? ` (${t("Rápido", "Quick")})`
                : enrichment.mode === "train"
                  ? ` (${t("Entrenamiento", "Training")})`
                  : enrichment.mode === "suggest"
                    ? ` (${t("Sugerencia sobre sesión", "Suggestion on a session")})`
                    : ""}
            </span>
            {enrichment.ontology_file && (
              <span>
                {t("Ontología", "Ontology")}: {enrichment.ontology_file}
              </span>
            )}
            {enrichment.started_by && (
              <span>
                {t("Iniciada por", "Started by")}: {enrichment.started_by}
              </span>
            )}
          </p>
          {(enrichment.model_name || enrichment.model_parameters) && (
            <div className="pa-enrichment-model">
              {enrichment.model_name && (
                <p>
                  <strong>{t("Modelo", "Model")}:</strong> {enrichment.model_name}
                </p>
              )}
              {enrichment.model_parameters && (
                <p>
                  <strong>{t("Parámetros", "Parameters")}:</strong> {enrichment.model_parameters}
                </p>
              )}
            </div>
          )}
          {((enrichment.corpus_files ?? []).length > 0 ||
            (enrichment.session_corpus_files ?? []).length > 0) && (
            <>
              <small className="pa-muted">
                {t("Documentos usados", "Documents used")} (
                {new Set([
                  ...(enrichment.session_corpus_files ?? []),
                  ...(enrichment.corpus_files ?? []),
                ]).size}
                ):
              </small>
              <ul className="pa-enrichment-documents">
                {(enrichment.session_corpus_files ?? [])
                  .filter((name) => !(enrichment.corpus_files ?? []).includes(name))
                  .map((name) => (
                    <li
                      key={`session-${name}`}
                      className="is-session"
                      title={t(
                        "Ya estaba en la sesión sobre la que se sugirió",
                        "It was already in the session the suggestion was made on",
                      )}
                    >
                      <span>{name}</span>
                      <small>{t("sesión", "session")}</small>
                    </li>
                  ))}
                {(enrichment.corpus_files ?? []).map((name) => {
                  const detail = (enrichment.corpus ?? []).find((doc) => doc.name === name);
                  return (
                    <li key={name} title={detail ? `SHA-256 ${detail.sha256}` : undefined}>
                      <span>{name}</span>
                      {detail && <small>{formatBytes(detail.size)}</small>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {enrichment.suggested !== undefined && (
            <p className="pa-enrichment-summary">
              <span>
                {t("Sugerencias", "Suggestions")}: {enrichment.suggested}
              </span>
              {enrichment.accepted !== undefined && (
                <span className="pa-change-good">
                  {t("Aceptadas", "Accepted")}: {enrichment.accepted}
                </span>
              )}
              {enrichment.rejected !== undefined && (
                <span className="pa-change-bad">
                  {t("Rechazadas", "Rejected")}: {enrichment.rejected}
                </span>
              )}
              {enrichment.user_changes !== undefined && (
                <span>
                  {t("Cambios hechos a mano", "Changes made by hand")}: {enrichment.user_changes}
                </span>
              )}
            </p>
          )}
          {(enrichment.rejected_items ?? []).length > 0 && (
            <>
              <small className="pa-muted">
                {t(
                  "Sugerencias rechazadas (no quedaron en la ontología):",
                  "Rejected suggestions (they did not stay in the ontology):",
                )}
              </small>
              <ul className="pa-enrichment-rejected">
                {(enrichment.rejected_items ?? []).map((item, index) => (
                  <li key={`${item.entity_name}-${index}`}>
                    <span className={`pa-action pa-action-${CHANGE_TONE[item.change_type] ?? "warning"}`}>
                      {item.change_type === "ADDED"
                        ? t("Agregaba", "Would add")
                        : item.change_type === "DELETED"
                          ? t("Quitaba", "Would remove")
                          : t("Cambiaba", "Would change")}
                    </span>
                    {item.prefix ? (
                      <>
                        <span>{t("Prefijo", "Prefix")}</span>
                        {/* Con las IRIs enteras: es el prefijo lo que cambia. */}
                        <code title={item.manchester}>{item.manchester}</code>
                      </>
                    ) : (
                      <>
                        <span>{namer.nameOf(item.entity_name)}</span>
                        <code title={item.manchester}>{shortenAxiomText(item.manchester, namer.nameOf)}</code>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {enrichment.rejected_truncated && (
                <small className="pa-muted">
                  {t("Se muestran las primeras", "Showing the first")}{" "}
                  {(enrichment.rejected_items ?? []).length}.
                </small>
              )}
            </>
          )}
        </section>
      )}

      {entry.changes.length > 0 && (
        <section className="card pa-table-card">
          <h2 className="pa-section-title">{t("Cambios realizados", "Changes made")}</h2>
          {hasApiChanges && (
            <div
              className="oe-segmented pa-origin-filter"
              role="tablist"
              aria-label={t("Filtrar por origen", "Filter by origin")}
            >
              {(
                [
                  ["all", t("Todos", "All")],
                  ["api", t("Sugeridos por la API", "Suggested by the API")],
                  ["user", t("Hechos a mano", "Made by hand")],
                ] as ["all" | "api" | "user", string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`oe-segmented-option ${originFilter === value ? "oe-segmented-option-active" : ""}`}
                  onClick={() => setOriginFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <ChangesTable
            changes={shownChanges}
            namer={namer}
            searchable
            onOpen={setOpenOperation}
          />
        </section>
      )}

      {meta.length > 0 && (
        <section className="card pa-detail-card">
          <h2 className="pa-section-title">{t("Datos del evento", "Event data")}</h2>
          <div className="pa-meta-grid">
            {meta.map((field) => (
              <article className="pa-meta-card" key={field.key}>
                <small>{field.label}</small>
                {field.isList ? (
                  <div className="pa-meta-values">
                    {field.items.map((item, index) => (
                      <span className="pa-meta-chip" key={`${field.key}-${index}`}>
                        {item}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p>{field.items[0]}</p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {restoring && entry.commit_id !== null && (
        <RestoreDialog
          projectId={projectId}
          commitId={entry.commit_id}
          commitLabel={entry.commit_label ?? t("ese guardado", "that save")}
          laterCount={entry.later_commits_count}
          document={documentOf(entry.metadata)}
          onCancel={() => setRestoring(false)}
          onDone={() => {
            setRestoring(false);
            onRestored();
          }}
        />
      )}
    </section>
  );
}
