import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Brain,
  GitBranch,
  HelpCircle,
  RefreshCw,
} from "lucide-react";
import { OntologySpinner } from "../../components/OntologySpinner";

import { englishError } from "../../api/serverErrors";
import { Dropdown } from "../../components/Dropdown";
import { ErrorBanner } from "../../components/ErrorBanner";
import { FormDialog } from "../../components/FormDialog";
import { useLanguage } from "../../i18n/LanguageContext";
import * as editorApi from "../api/editorApi";
import type { Reasoner } from "./useReasoner";

/**
 * En qué está el razonador, para el color del punto y el texto de la píldora.
 *
 * El orden importa: ocupado gana sobre todo, y desactualizado sobre
 * consistente, porque lo que se ve ya no es de la ontología de ahora.
 */
function reasonerState(
  reasoner: Reasoner,
  t: (spanish: string, english: string) => string,
): { tone: string; text: string } {
  if (reasoner.busy) {
    return {
      tone: "busy",
      text:
        reasoner.pendingAction === "deactivate"
          ? t("Desactivando…", "Deactivating…")
          : reasoner.pendingAction === "sync"
            ? t("Sincronizando…", "Synchronizing…")
            : t("Activando…", "Activating…"),
    };
  }
  if (!reasoner.active) return { tone: "off", text: t("Apagado", "Off") };
  if (reasoner.stale) return { tone: "stale", text: t("Desactualizado", "Out of date") };
  if (!reasoner.consistent) return { tone: "bad", text: t("Ontología inconsistente", "Inconsistent ontology") };
  const unsatisfiable = reasoner.unsatisfiable.size;
  return {
    tone: "ok",
    text:
      unsatisfiable === 0
        ? t("Consistente", "Consistent")
        : t(
            `Consistente · ${unsatisfiable} insatisfacible${unsatisfiable === 1 ? "" : "s"}`,
            `Consistent · ${unsatisfiable} unsatisfiable class${unsatisfiable === 1 ? "" : "es"}`,
          ),
  };
}

/**
 * Por qué está desactualizado y quién lo puede sincronizar, para el texto al
 * pasar el mouse. No va en un aviso aparte: el punto ámbar y Sincronizar ya lo
 * dicen, y un aviso fijo molestaba mientras otra persona editaba.
 */
function staleExplanation(
  reasoner: Reasoner,
  t: (spanish: string, english: string) => string,
): string {
  const what =
    reasoner.usable || !reasoner.consistent
      ? t(
          "La ontología cambió: lo que se ve del razonador es de antes del último cambio.",
          "The ontology changed: the displayed reasoner results predate the latest change.",
        )
      : t("El razonador no tiene nada calculado para esta ontología.", "The reasoner has no results for this ontology.");
  const who = reasoner.otherEditor
    ? t(
        `Lo sincroniza ${reasoner.otherEditor}, que está editando.`,
        `Only ${reasoner.otherEditor}, who is editing, can synchronize it.`,
      )
    : t("Sincronizar lo recalcula sobre la ontología de ahora.", "Synchronizing recalculates it using the current ontology.");
  return `${what} ${who}`;
}

/**
 * Qué razonador usar: el desplegable de la aplicación, con la versión de cada
 * librería al costado y lo que cubre cada uno al pasar el mouse.
 *
 * Es el que marcó el formato de los demás desplegables; ahora es uno más de
 * ellos, con el botón sin borde porque va adentro de la píldora.
 */
function ReasonerPicker({ reasoner }: { reasoner: Reasoner }) {
  const { t } = useLanguage();
  return (
    <Dropdown
      value={reasoner.selectedId}
      options={reasoner.options.map((option) => ({
        value: option.id,
        label: option.name,
        hint: option.version ?? undefined,
        title: option.description || undefined,
      }))}
      onChange={reasoner.select}
      disabled={reasoner.busy}
      ariaLabel={t("Razonador", "Reasoner")}
      triggerClassName="oe-reasoner-pick"
      menuWidth={220}
      menuOffset={-8}
    />
  );
}

/**
 * El razonador en una píldora, para la barra del editor: cuál, en qué está y
 * qué se puede hacer.
 *
 * Va con los demás controles de la ontología y no adentro de una pestaña: el
 * razonador es de la ontología entera, no de la vista donde se lo prendió.
 * El punto de color se lee de un vistazo —gris apagado, verde al día, ámbar
 * desactualizado, rojo inconsistente— y el texto lo dice para quien no
 * distingue colores.
 */
export function ReasonerControls({ reasoner }: { reasoner: Reasoner }) {
  const { t } = useLanguage();
  const state = reasonerState(reasoner, t);
  const staleTitle =
    reasoner.active && reasoner.stale && !reasoner.busy ? staleExplanation(reasoner, t) : undefined;
  return (
    <div className={`oe-reasoner-pill is-${state.tone}`} role="group" aria-label={t("Razonador", "Reasoner")}>
      <Brain className="oe-reasoner-pill-icon" aria-hidden="true" />
      <ReasonerPicker reasoner={reasoner} />
      <span className="oe-reasoner-pill-status" role="status" title={staleTitle}>
        {reasoner.busy ? (
          <OntologySpinner size="small" />
        ) : (
          <span className="oe-reasoner-dot" aria-hidden="true" />
        )}
        {state.text}
        {reasoner.active && reasoner.sharedWith > 0 && (
          <span
            className="oe-reasoner-shared"
            title={t("Usan el mismo razonador sobre este proyecto. Apagarlo no se lo apaga a ellos.", "They use the same reasoner for this project. Turning yours off does not turn theirs off.")}
          >
            {t(`· con ${reasoner.sharedWith} más`, `· with ${reasoner.sharedWith} more`)}
          </span>
        )}
      </span>
      {reasoner.active && reasoner.stale && !reasoner.busy && (
        <button
          className="oe-reasoner-pill-action oe-reasoner-pill-sync"
          type="button"
          onClick={() => void reasoner.sync()}
          disabled={reasoner.otherEditor !== null}
          title={staleTitle}
        >
          <RefreshCw aria-hidden="true" />
          {t("Sincronizar", "Synchronize")}
        </button>
      )}
      <button
        className={`oe-reasoner-pill-action ${reasoner.active ? "is-on" : ""}`.trim()}
        type="button"
        onClick={reasoner.active ? () => void reasoner.deactivate() : () => void reasoner.activate()}
        disabled={reasoner.busy}
        title={
          !reasoner.active && reasoner.otherEditor
            ? t(
                `Mientras ${reasoner.otherEditor} edita, solo podés sumarte a un razonador que ya esté prendido`,
                `While ${reasoner.otherEditor} is editing, you can only join a reasoner that is already on`,
              )
            : undefined
        }
      >
        {reasoner.active ? t("Desactivar", "Deactivate") : t("Activar", "Activate")}
      </button>
    </div>
  );
}

/**
 * Los avisos del razonador que van arriba del explorador: la ontología
 * inconsistente (con el enlace para explicarlo) y un error al prenderlo.
 *
 * Lo calculado viejo no tiene aviso: lo dicen la píldora y su Sincronizar.
 */
export function ReasonerNotices({
  reasoner,
  onExplain,
}: {
  reasoner: Reasoner;
  onExplain: () => void;
}) {
  const { t } = useLanguage();
  return (
    <>
      {reasoner.active && !reasoner.consistent && !reasoner.busy && (
        <p className="oe-error-text oe-error-banner oe-reasoner-inconsistent-banner">
          <span>
            <AlertTriangle aria-hidden="true" className="oe-reasoner-inconsistent-icon" />
            {t(
              "La ontología es inconsistente: el razonador no puede derivar inferencias confiables hasta que se resuelva.",
              "The ontology is inconsistent: the reasoner cannot derive reliable inferences until it is resolved.",
            )}
          </span>
          {/* La explicación se busca sobre la ontología de ahora: con lo
              calculado viejo, primero hay que sincronizar. */}
          <button
            className="oe-link oe-reasoner-explain-button"
            type="button"
            onClick={onExplain}
            disabled={reasoner.stale}
            title={
              !reasoner.stale
                ? undefined
                : reasoner.otherEditor
                  ? t(
                      `Se va a poder explicar cuando ${reasoner.otherEditor} sincronice el razonador`,
                      `It can be explained once ${reasoner.otherEditor} synchronizes the reasoner`,
                    )
                  : t("Sincronizá el razonador para explicarla", "Synchronize the reasoner to explain it")
            }
          >
            <HelpCircle aria-hidden="true" />
            {t("Explicar inconsistencia", "Explain inconsistency")}
          </button>
        </p>
      )}
      {reasoner.error && <ErrorBanner onClose={reasoner.clearError}>{reasoner.error}</ErrorBanner>}
    </>
  );
}

/**
 * El par "asertada / inferida" de una vista: la jerarquía de clases o la lista
 * de axiomas. La inferida se apaga mientras el razonador no sea usable.
 */
export function ViewToggle({
  label,
  value,
  onChange,
  assertedLabel,
  inferredLabel,
  inferredEnabled,
  loading = false,
}: {
  label: string;
  value: "asserted" | "inferred";
  onChange: (value: "asserted" | "inferred") => void;
  assertedLabel: string;
  inferredLabel: string;
  inferredEnabled: boolean;
  loading?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className="oe-reasoner-bar">
      <div className="oe-reasoner-view-toggle" role="tablist" aria-label={label}>
        <button
          className={`oe-reasoner-view-button ${value === "asserted" ? "oe-reasoner-view-button-active" : ""}`}
          type="button"
          role="tab"
          aria-selected={value === "asserted"}
          onClick={() => onChange("asserted")}
        >
          {assertedLabel}
        </button>
        <button
          className={`oe-reasoner-view-button ${value === "inferred" ? "oe-reasoner-view-button-active" : ""}`}
          type="button"
          role="tab"
          aria-selected={value === "inferred"}
          disabled={!inferredEnabled}
          title={inferredEnabled ? undefined : t("Activá el razonador (con la ontología consistente) para verla", "Activate the reasoner with a consistent ontology to view it")}
          onClick={() => onChange("inferred")}
        >
          {loading ? (
            <OntologySpinner size="small" />
          ) : (
            <GitBranch aria-hidden="true" />
          )}
          {inferredLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * Lo que dedujo el razonador, dentro de la sección asertada que le corresponde
 * (padres, hijas, tipos), como hace Protégé: la relación aparece donde se la
 * busca, marcada como deducida.
 *
 * Sin la X de quitar: no hay ningún axioma asertado que borrar.
 */
export function InferredChips({
  values,
  nameOf,
  onSelect,
}: {
  values: string[];
  nameOf: (iri: string) => string;
  onSelect?: (iri: string) => void;
}) {
  const { t } = useLanguage();
  if (values.length === 0) return null;
  const title = t("Deducido por el razonador, no está asertado en la ontología", "Inferred by the reasoner; not asserted in the ontology");
  return (
    <div className="oe-chip-list oe-chip-list-inferred">
      {/* Por el nombre que se ve, como las asertadas de al lado. */}
      {[...values].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((iri) =>
        onSelect ? (
          <button
            className="oe-chip oe-chip-inferred oe-chip-link"
            key={iri}
            type="button"
            title={`${iri} — ${title}`}
            onClick={() => onSelect(iri)}
          >
            {nameOf(iri)}
            <span className="oe-tree-tag oe-tree-tag-inferred">{t("inferido", "inferred")}</span>
          </button>
        ) : (
          <span className="oe-chip oe-chip-inferred" key={iri} title={`${iri} — ${title}`}>
            {nameOf(iri)}
            <span className="oe-tree-tag oe-tree-tag-inferred">{t("inferido", "inferred")}</span>
          </span>
        ),
      )}
    </div>
  );
}

/** Una fila del bloque "Inferencias del razonador": un rótulo y lo deducido. */
export function InferredField({
  label,
  values,
  nameOf,
}: {
  label: string;
  values: string[];
  nameOf: (iri: string) => string;
}) {
  if (values.length === 0) return null;
  return (
    <div className="oe-inferred-field">
      <span className="oe-inferred-field-label">{label}</span>
      <div className="oe-chip-list">
        {[...values].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((iri) => (
          <span className="oe-chip oe-chip-inferred" key={iri} title={iri}>
            {nameOf(iri)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** El bloque con lo que no tiene sección propia en el detalle. */
export function InferredPanel({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <div className="oe-section oe-inferred-panel">
      <h4 className="oe-section-title oe-inferred-panel-title">
        <Brain aria-hidden="true" />
        {t("Inferencias del razonador", "Reasoner inferences")}
      </h4>
      {children}
    </div>
  );
}

/**
 * Por qué la ontología es inconsistente: un conjunto mínimo de axiomas que,
 * juntos, la vuelven inconsistente.
 */
export function ExplanationDialog({
  projectId,
  nameOf,
  onClose,
}: {
  projectId: number;
  nameOf: (text: string) => string;
  onClose: () => void;
}) {
  const { language, t } = useLanguage();
  const [result, setResult] = useState<editorApi.InconsistencyExplanation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    editorApi
      .fetchInconsistencyExplanation(projectId)
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(language === "en" ? englishError(failure, "The explanation could not be retrieved") : failure instanceof Error ? failure.message : "No se pudo obtener la explicación");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, language]);

  const axioms = useMemo(() => result?.justification ?? [], [result]);

  return (
    <FormDialog
      title={t("Explicación de la inconsistencia", "Inconsistency explanation")}
      cardClassName="modal-card-wide"
      cancelLabel={t("Cerrar", "Close")}
      onSubmit={onClose}
      onCancel={onClose}
    >
      {error ? (
        <p className="oe-error-text">{error}</p>
      ) : result?.busy ? (
        <p className="oe-placeholder-note">
          {t("Ya se está buscando una explicación en este proyecto. Probá de nuevo en un momento.", "An explanation is already being generated for this project. Try again shortly.")}
        </p>
      ) : result?.failed ? (
        <p className="oe-error-text">
          {result.complete === false
            ? t("La ontología es inconsistente, pero el razonador no llegó a armar la explicación en el tiempo disponible.", "The ontology is inconsistent, but the reasoner could not produce an explanation within the available time.")
            : t("La ontología es inconsistente, pero no se pudo armar la explicación: el razonador falló al probar los axiomas por partes.", "The ontology is inconsistent, but the explanation could not be produced because the reasoner failed while testing subsets of axioms.")}
        </p>
      ) : result?.stale ? (
        <p className="oe-placeholder-note">
          {t("La ontología cambió desde que se calculó el razonador: sincronizalo para explicar la inconsistencia de ahora.", "The ontology changed after the reasoner ran. Synchronize it to explain the current inconsistency.")}
        </p>
      ) : !result ? (
        <p className="oe-placeholder-note">
          <OntologySpinner size="small" /> {t("Buscando un conjunto mínimo de axiomas responsable…", "Searching for a minimal responsible set of axioms…")}
        </p>
      ) : axioms.length > 0 ? (
        <>
          <p className="oe-placeholder-note">
            {t("Estos axiomas, juntos, hacen que la ontología sea inconsistente. Quitar o corregir cualquiera de ellos resuelve esta causa puntual.", "Together, these axioms make the ontology inconsistent. Removing or correcting any one of them resolves this specific cause.")}
          </p>
          {/* Sin terminar, el conjunto sigue causando la inconsistencia, pero
              no se llegó a sacar todo lo que sobra. */}
          {result.complete === false && (
            <p className="oe-placeholder-note">
              {t("La búsqueda no llegó a terminar —se le acabó el tiempo o el razonador no pudo decidir alguna prueba—: puede sobrar alguno de estos axiomas.", "The search did not finish—it timed out or the reasoner could not decide a test—so some of these axioms may be unnecessary.")}
            </p>
          )}
          <ul className="oe-explanation-list">
            {axioms.map((item, index) => (
              <li key={index} className="oe-explanation-axiom">
                {nameOf(item.axiom)}
                {item.imported && (
                  <span
                    className="oe-tree-tag oe-explanation-imported"
                    title={t("Viene de una ontología importada: se corrige en ese archivo", "Comes from an imported ontology and must be corrected in that file")}
                  >
                    {t("importado", "imported")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="oe-placeholder-note">
          {t("No hay nada que explicar: la ontología ya no está en un estado inconsistente.", "There is nothing to explain: the ontology is no longer inconsistent.")}
        </p>
      )}
    </FormDialog>
  );
}
