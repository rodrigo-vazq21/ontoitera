import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, GitBranch, XCircle } from "lucide-react";

import { englishError } from "../../api/serverErrors";
import type { AuthUser } from "../../auth/api/authApi";
import { OntologySpinner } from "../../components/OntologySpinner";
import type { Project } from "../api/projectsApi";
import {
  approveVersionFinish,
  rejectVersionFinish,
  requestVersionFinish,
} from "../api/auditApi";
import { fetchProjectVersions } from "../api/qualityApi";
import type { ProjectVersion } from "../api/qualityApi";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import { JustificationField } from "../../components/JustificationField";
import { useLanguage } from "../../i18n/LanguageContext";
import type { Language } from "../../i18n/LanguageContext";

/** Una fecha ISO como la escribiría alguien acá, sin hora.
 *
 * Args:
 *   iso: la fecha tal como vino del backend.
 *
 * Returns:
 *   La fecha en formato uruguayo.
 */
function formatDate(iso: string, language: Language) {
  return new Intl.DateTimeFormat(language === "en" ? "en-US" : "es-UY", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
 *
 * Args:
 *   reason: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(reason: unknown, fallback: string) {
  // Los motivos que el backend identifica con un código se muestran en el
  // idioma de la interfaz: sus mensajes están solo en español.
  const code = (reason as { code?: unknown } | null)?.code;
  if (code === "unsaved_changes") {
    return document.documentElement.lang === "en"
      ? "You have unsaved changes. Save or discard them before requesting the version closure."
      : "Tenés cambios sin guardar. Guardalos o descartalos antes de solicitar el cierre de la versión.";
  }
  if (code === "unsaved_changes_unknown") {
    return document.documentElement.lang === "en"
      ? "Could not check for unsaved changes. Please try again."
      : "No se pudo verificar si existen cambios sin guardar. Vuelva a intentar.";
  }
  if (document.documentElement.lang === "en") return englishError(reason, fallback);
  return reason instanceof Error ? reason.message : fallback;
}

/** En qué estado está una versión, en palabras.
 *
 * Args:
 *   version: la versión.
 *
 * Returns:
 *   "Finalizada", "Pendiente de aprobación" o "En curso".
 */
function stateLabel(version: ProjectVersion, language: Language) {
  if (version.is_finished) return language === "en" ? "Closed" : "Finalizada";
  if (version.is_pending_approval) return language === "en" ? "Pending approval" : "Pendiente de aprobación";
  return language === "en" ? "In progress" : "En curso";
}

/**
 * La pantalla de cierre de versión: solicitar, aprobar o rechazar.
 *
 * Cerrar una versión la congela y abre la siguiente, así que no lo decide quien
 * edita: hace falta el privilegio de aprobar versiones, que se otorga aparte de
 * los roles. Quien no lo tiene puede pedirlo; quien lo tiene, resolverlo.
 *
 * Si quien pide además es aprobador, el cierre se resuelve en el acto.
 *
 * Args (props):
 *   project: el proyecto.
 *   currentUser: para saber si puede aprobar.
 *   canJustify: si puede justificar en la auditoría (JUSTIFY_CHANGES). Con
 *     él, los diálogos de solicitar, aprobar y rechazar ofrecen escribir la
 *     justificación en el momento.
 *   onBack: volver a la pantalla anterior.
 *
 * Returns:
 *   La lista de versiones con las acciones que correspondan.
 */
export function VersionClose({
  project,
  currentUser,
  canJustify,
  onBack,
}: {
  project: Project;
  currentUser: AuthUser;
  canJustify: boolean;
  onBack: () => void;
}) {
  const { language, t } = useLanguage();
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState<"request" | "approve" | "reject" | null>(null);
  // Justificación opcional para la auditoría, que se escribe en el mismo
  // diálogo que confirma. Arranca vacía cada vez que se abre uno.
  const [justification, setJustification] = useState("");
  const openConfirm = (kind: "request" | "approve" | "reject") => {
    setJustification("");
    setConfirming(kind);
  };

  const canApprove = project.members.some(
    (member) => member.user_id === currentUser.id && member.versions_approver,
  );
  const open = versions.find((version) => !version.is_finished) ?? null;
  const closed = versions.filter((version) => version.is_finished);

  const load = async () => {
    const projectVersions = await fetchProjectVersions(project.id);
    setVersions(projectVersions);
  };

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let cancelled = false;
    load()
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason, t("No se pudieron cargar las versiones", "Versions could not be loaded")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const run = async (action: () => Promise<ProjectVersion>, done: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(done);
    } catch (reason) {
      setError(errorMessage(reason, t("No se pudo completar la acción", "The action could not be completed")));
    } finally {
      // Se recarga siempre: un 409 significa que otro ya lo resolvió, así que
      // lo que hay en pantalla quedó viejo.
      await load().catch(() => undefined);
      setBusy(false);
      setConfirming(null);
    }
  };

  if (loading) {
    return (
      <section className="oe-page oe-page-loading">
        <OntologySpinner />
        <p>{t("Cargando las versiones…", "Loading versions…")}</p>
      </section>
    );
  }

  return (
    <section className="oe-page pa-page" aria-label={`${t("Cierre de versión de", "Version closure for")} ${project.name}`}>
      <header className="pa-header">
        <div>
          <button className="pa-back" type="button" onClick={onBack}>
            <ArrowLeft aria-hidden="true" /> {t("Volver a la auditoría", "Back to audit")}
          </button>
          <h1>{t("Cierre de versión", "Version closure")}</h1>
          <p>{t("Cerrar una versión congela el estado de la ontología y abre la siguiente.", "Closing a version freezes the ontology state and opens the next version.")}</p>
        </div>
      </header>

      {error && <ErrorBanner>{error}</ErrorBanner>}
      {notice && <p className="pa-notice">{notice}</p>}

      {open ? (
        <section className="card pa-version">
          <div className="pa-version-info">
            <strong>{t("Versión", "Version")} {open.label}</strong>
            <span>
              {stateLabel(open, language)} · {t("abierta el", "opened on")} {formatDate(open.start_date, language)}
            </span>
            {open.version_description && <small>{open.version_description}</small>}
            {open.is_pending_approval && !canApprove && (
              <small>{t("Esperando a que un aprobador de versiones lo resuelva.", "Waiting for a version approver to decide.")}</small>
            )}
          </div>

          <div className="pa-version-actions">
            {open.is_editable && (
              <button
                className="button-primary"
                type="button"
                disabled={busy}
                onClick={() => openConfirm("request")}
              >
                <GitBranch aria-hidden="true" /> {t("Solicitar cierre", "Request closure")}
              </button>
            )}
            {open.is_pending_approval && canApprove && (
              <>
                <button
                  className="button-primary"
                  type="button"
                  disabled={busy}
                  onClick={() => openConfirm("approve")}
                >
                  <CheckCircle2 aria-hidden="true" /> {t("Aprobar", "Approve")}
                </button>
                <button
                  className="modal-button-ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => openConfirm("reject")}
                >
                  <XCircle aria-hidden="true" /> {t("Rechazar", "Reject")}
                </button>
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="card pa-version">
          <p>{t("Este proyecto todavía no tiene una versión abierta.", "This project does not have an open version yet.")}</p>
        </section>
      )}

      {confirming === "request" && open && (
        <ConfirmDialog
          title={`${t("Solicitar el cierre de", "Request closure of")} ${open.label}`}
          confirmLabel={t("Solicitar cierre", "Request closure")}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() =>
            run(() => requestVersionFinish(open.id, justification.trim()), t("Se solicitó el cierre de la versión.", "Version closure was requested."))
          }
        >
          <p>
            {t("La versión queda a la espera de aprobación. Mientras tanto", "The version will wait for approval. In the meantime")} {" "}
            <strong>{t("no se puede editar la ontología del proyecto", "the project's ontology cannot be edited")}</strong>.
          </p>
          <p>
            {canApprove
              ? t("Solicitar no cierra la versión: después vas a tener que aprobarla como un paso aparte.", "Requesting does not close the version: you must approve it in a separate step.")
              : t("El cierre lo tiene que aprobar alguien con permiso para aprobar versiones.", "Someone with version approval permission must approve the closure.")}
          </p>
          {canJustify && (
            <JustificationField value={justification} onChange={setJustification} disabled={busy} />
          )}
        </ConfirmDialog>
      )}

      {confirming === "approve" && open && (
        <ConfirmDialog
          title={`${t("Cerrar la versión", "Close version")} ${open.label}`}
          confirmLabel={t("Cerrar versión", "Close version")}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() => run(() => approveVersionFinish(open.id, justification.trim()), t("Se cerró la versión.", "The version was closed."))}
        >
          <p>
            {t("Se congela el estado actual de la ontología y se abre la versión siguiente.", "The current ontology state is frozen and the next version is opened.")} {" "}
            <strong>{t("No se puede deshacer.", "This cannot be undone.")}</strong>
          </p>
          {canJustify && (
            <JustificationField value={justification} onChange={setJustification} disabled={busy} />
          )}
        </ConfirmDialog>
      )}

      {confirming === "reject" && open && (
        <ConfirmDialog
          title={`${t("Rechazar el cierre de", "Reject closure of")} ${open.label}`}
          confirmLabel={t("Rechazar", "Reject")}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() => run(() => rejectVersionFinish(open.id, justification.trim()), t("Se rechazó la solicitud.", "The request was rejected."))}
        >
          <p>{t("La versión vuelve a quedar editable y se podrá solicitar el cierre de nuevo.", "The version becomes editable again and closure can be requested later.")}</p>
          {canJustify && (
            <JustificationField value={justification} onChange={setJustification} disabled={busy} />
          )}
        </ConfirmDialog>
      )}

      <section className="card pa-table-card">
        <h2 className="pa-section-title">{t("Versiones cerradas", "Closed versions")}</h2>
        {closed.length === 0 ? (
          <p className="pa-empty-line">{t("Todavía no se cerró ninguna versión.", "No versions have been closed yet.")}</p>
        ) : (
          <div className="pa-table-scroll">
            <table className="pa-table">
              <thead>
                <tr>
                  <th>{t("Versión", "Version")}</th>
                  <th>{t("Cerrada", "Closed")}</th>
                  <th>{t("Aprobada por", "Approved by")}</th>
                  <th>{t("Descripción", "Description")}</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((version) => (
                  <tr key={version.id}>
                    <td>{version.label}</td>
                    <td>{version.finish_date ? formatDate(version.finish_date, language) : "—"}</td>
                    <td>{version.finish_approver ?? "—"}</td>
                    <td>{version.version_description || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
