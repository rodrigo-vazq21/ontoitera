import { useCallback, useEffect, useState } from "react";
import { FilePlus2, FileText, Upload } from "lucide-react";

import { englishError } from "../../api/serverErrors";
import { FormDialog } from "../../components/FormDialog";
import { JustificationField } from "../../components/JustificationField";
import { RowMenu } from "../../components/RowMenu";
import { useLanguage } from "../../i18n/LanguageContext";
import type { Language } from "../../i18n/LanguageContext";
import * as editorApi from "../api/editorApi";
import type { ProjectOntologyFile } from "../api/editorApi";
import { usePulse } from "../hooks/useProjectPulse";

/** Lo que el diálogo le avisa al editor después de cambiar algo. */
export type OntologyFilesChange =
  | { kind: "created"; file: string; label: string | null }
  | { kind: "renamed"; file: string; previous: string; wasCurrent: boolean; label: string | null }
  | { kind: "deleted"; file: string; wasCurrent: boolean; label: string | null };

/** Qué muestra el diálogo: la lista, o uno de sus formularios. */
type Mode =
  | { kind: "list" }
  | { kind: "create" }
  | { kind: "rename"; ontology: ProjectOntologyFile }
  | { kind: "delete"; ontology: ProjectOntologyFile };

/** Los motivos que el backend identifica con un código, en inglés. Sus mensajes
 *  están solo en español. */
const REFUSALS_EN: Record<string, string> = {
  name_taken: "The project already has an ontology with that name.",
  invalid_name: "That file name is not valid.",
  same_name: "The ontology already has that name.",
  invalid_iri: "The ontology IRI must be absolute, like http://example.org/pizza.",
  invalid_version_iri: "The version IRI must be absolute.",
  unsaved_changes: "The ontology has unsaved changes. Save or discard them first.",
  unsaved_changes_unknown: "Could not check for unsaved changes. Please try again.",
  enrichment_pending: "An enrichment is loaded in the editor for this ontology. Save or discard it first.",
  not_committable: "The project cannot receive changes right now: a version closure is pending.",
  forbidden: "Your role in the project does not allow deleting ontologies.",
  not_found: "That ontology is no longer in the project.",
};

/**
 * El mensaje de un rechazo, en el idioma de la interfaz.
 *
 * Args:
 *   error: lo que se atrapó.
 *   language: el idioma de la interfaz.
 *   fallback: qué decir en inglés si no es un motivo conocido.
 *
 * Returns:
 *   El mensaje.
 */
function refusalMessage(error: unknown, language: Language, fallback: string) {
  if (language === "es") return error instanceof Error ? error.message : "No se pudo completar la operación.";
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && REFUSALS_EN[code]) return REFUSALS_EN[code];
  return englishError(error, fallback);
}

/**
 * Un texto apto para un tramo de IRI: minúsculas, sin acentos y con guiones.
 *
 * Args:
 *   text: el texto de partida.
 *
 * Returns:
 *   El tramo, o vacío si no quedó nada.
 */
function iriSegment(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * La IRI que se propone para una ontología nueva.
 *
 * Con la forma de las que propone Protégé
 * (`http://www.semanticweb.org/<usuario>/ontologies/<año>/<mes>/<nombre>`),
 * con el proyecto en lugar del usuario: la ontología es del equipo.
 *
 * Args:
 *   projectName: el nombre del proyecto.
 *   filename: el nombre de archivo escrito hasta ahora.
 *
 * Returns:
 *   La IRI sugerida.
 */
function suggestedIri(projectName: string, filename: string) {
  const now = new Date();
  const owner = iriSegment(projectName) || "ontoitera";
  const name = iriSegment(filename.replace(/\.owl$/i, "")) || "untitled-ontology";
  return `http://www.semanticweb.org/${owner}/ontologies/${now.getFullYear()}/${now.getMonth() + 1}/${name}`;
}

/**
 * El espacio de nombres propio de una ontología nueva, como lo arma el gateway:
 * la IRI con `#` al final, salvo que ya termine en `#` o `/`.
 */
function ownNamespace(iri: string) {
  return iri.endsWith("#") || iri.endsWith("/") ? iri : `${iri}#`;
}

/** El nombre que va a tener el archivo: con `.owl`, como lo deja el backend. */
function withExtension(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed.toLowerCase().endsWith(".owl") ? trimmed : `${trimmed}.owl`;
}

/**
 * La ventana que administra las ontologías del proyecto.
 *
 * Lista los `.owl` del proyecto y, en modo edición, permite crear una desde
 * cero, cargar un archivo, abrir otra, renombrarla o eliminarla. Se abre desde
 * el menú de tres puntos del editor.
 *
 * Abrir y cargar los resuelve el editor, que es quien pregunta si hay cambios
 * sin guardar antes de reemplazar lo que tiene en memoria. Crear también
 * reemplaza la abierta, y lo avisa en el formulario.
 *
 * Renombrar y eliminar no tocan lo que está en memoria, pero se niegan sobre la
 * ontología abierta si tiene cambios sin guardar: dejan un guardado, y lo
 * editado no estaría en él.
 *
 * Mientras está abierta se entera por el pulso de lo que hacen los demás.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   projectName: su nombre, para proponer la IRI de una ontología nueva.
 *   canEdit: tiene el permiso y el modo edición.
 *   canDelete: además, el permiso de eliminar ontologías.
 *   canJustify: puede justificar en la auditoría.
 *   dirty: la ontología abierta tiene cambios sin guardar.
 *   initialMode: con qué abre, la lista o el formulario de crear.
 *   onUpload: elegir un archivo para cargar.
 *   onOpen: abrir otra ontología del proyecto.
 *   onChanged: se creó, renombró o eliminó una.
 *   onClose: cerrar.
 *
 * Returns:
 *   El diálogo.
 */
export function OntologyFilesDialog({
  projectId,
  projectName,
  canEdit,
  canDelete,
  canJustify,
  dirty,
  initialMode = "list",
  onUpload,
  onOpen,
  onChanged,
  onClose,
}: {
  projectId: number;
  projectName: string;
  canEdit: boolean;
  canDelete: boolean;
  canJustify: boolean;
  dirty: boolean;
  initialMode?: "list" | "create";
  onUpload: () => void;
  onOpen: (filename: string) => void;
  onChanged: (change: OntologyFilesChange) => void;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const [ontologies, setOntologies] = useState<ProjectOntologyFile[] | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: initialMode });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Lo último que salió bien, para decirlo sin cerrar la ventana. */
  const [notice, setNotice] = useState<string | null>(null);

  // Los campos de los formularios. Se reinician al cambiar de modo.
  const [filename, setFilename] = useState("");
  const [iri, setIri] = useState(() => (initialMode === "create" ? suggestedIri(projectName, "") : ""));
  /** Si la persona escribió la IRI: desde ahí deja de seguir al nombre. */
  const [iriTouched, setIriTouched] = useState(false);
  const [versionIri, setVersionIri] = useState("");
  const [justification, setJustification] = useState("");

  const reload = useCallback(() => {
    editorApi
      .fetchOntologyFiles(projectId)
      .then((files) => setOntologies(files.ontologies ?? []))
      .catch((failure) =>
        setError(refusalMessage(failure, language, "The project's ontologies could not be loaded.")),
      );
  }, [projectId, language]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Lo que hacen los demás mientras la ventana está abierta: crear, cargar,
  // renombrar, eliminar o cambiar la que está en uso.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== projectId) return;
        const now = snapshot.pulse;
        const before = previous.pulse;
        if (now.ontologies?.token !== before.ontologies?.token || now.ontology.file !== before.ontology.file) {
          reload();
        }
      }),
    [subscribePulse, projectId, reload],
  );

  const goTo = (next: Mode) => {
    setMode(next);
    setError(null);
    setJustification("");
    if (next.kind === "create") {
      setFilename("");
      setIri(suggestedIri(projectName, ""));
      setIriTouched(false);
      setVersionIri("");
    } else if (next.kind === "rename") {
      setFilename(next.ontology.filename);
    }
  };

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(refusalMessage(failure, language, fallback));
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      const result = await editorApi.createOntology(projectId, {
        filename: filename.trim(),
        iri: iri.trim(),
        version_iri: versionIri.trim(),
      });
      onChanged({ kind: "created", file: result.file, label: result.commit?.label ?? null });
    }, "The ontology could not be created.");

  const rename = (ontology: ProjectOntologyFile) =>
    run(async () => {
      const result = await editorApi.renameOntology(projectId, ontology.id, filename.trim(), justification);
      setNotice(
        t(`${ontology.filename} pasó a llamarse ${result.file}.`, `${ontology.filename} was renamed to ${result.file}.`),
      );
      onChanged({
        kind: "renamed",
        file: result.file,
        previous: ontology.filename,
        wasCurrent: ontology.is_current,
        label: result.commit?.label ?? null,
      });
      goTo({ kind: "list" });
      reload();
    }, "The ontology could not be renamed.");

  const remove = (ontology: ProjectOntologyFile) =>
    run(async () => {
      const result = await editorApi.deleteOntology(projectId, ontology.id, justification);
      setNotice(t(`Se eliminó ${ontology.filename}.`, `${ontology.filename} was deleted.`));
      onChanged({
        kind: "deleted",
        file: ontology.filename,
        wasCurrent: Boolean(result.was_current),
        label: result.commit?.label ?? null,
      });
      goTo({ kind: "list" });
      reload();
    }, "The ontology could not be deleted.");

  // Sobre la abierta con cambios sin guardar, renombrar y eliminar se niegan:
  // dejan un guardado, y lo editado no estaría en él. Se dice antes de intentar.
  const blockedByUnsaved = (ontology: ProjectOntologyFile) => ontology.is_current && dirty;

  if (mode.kind === "create") {
    const shownName = withExtension(filename);
    return (
      <FormDialog
        title={t("Nueva ontología", "New ontology")}
        subtitle={t(
          "Se crea vacía, queda abierta para editar y entra en un guardado.",
          "It starts empty, opens for editing and is recorded in a save.",
        )}
        submitLabel={dirty ? t("Crear y descartar cambios", "Create and discard changes") : t("Crear", "Create")}
        submitDisabled={!filename.trim() || !iri.trim()}
        danger={dirty}
        busy={busy}
        error={error}
        cardClassName="modal-card-wide"
        cancelLabel={initialMode === "create" ? undefined : t("Volver", "Back")}
        onSubmit={() => void create()}
        onCancel={() => (initialMode === "create" ? onClose() : goTo({ kind: "list" }))}
      >
        <div className="of-form">
          <label className="oe-form-field">
            {t("Nombre del archivo", "File name")}
            <input
              autoFocus
              value={filename}
              placeholder="pizza.owl"
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value;
                setFilename(next);
                if (!iriTouched) setIri(suggestedIri(projectName, next));
              }}
            />
            <span className="of-hint">
              {shownName
                ? t(`Queda como ${shownName}.`, `It will be saved as ${shownName}.`)
                : t("Se le agrega .owl si no lo tiene.", ".owl is added if missing.")}
            </span>
          </label>

          <label className="oe-form-field">
            {t("IRI de la ontología", "Ontology IRI")}
            <input
              value={iri}
              disabled={busy}
              spellCheck={false}
              onChange={(event) => {
                setIri(event.target.value);
                setIriTouched(true);
              }}
            />
            <span className="of-hint">
              {t(
                "Es su nombre global, independiente del archivo. Las entidades nuevas se nombran a partir de ella.",
                "Its global name, independent of the file. New entities are named from it.",
              )}
            </span>
          </label>

          <label className="oe-form-field">
            {t("IRI de versión (opcional)", "Version IRI (optional)")}
            <input
              value={versionIri}
              disabled={busy}
              spellCheck={false}
              placeholder={iri.trim() ? `${iri.trim().replace(/[#/]$/, "")}/1.0.0` : ""}
              onChange={(event) => setVersionIri(event.target.value)}
            />
          </label>

          {iri.trim() && (
            <p className="oe-naming-preview">
              <span className="oe-naming-preview-label">
                {t("Espacio de nombres propio (prefijo por defecto)", "Own namespace (default prefix)")}
              </span>
              <code>{ownNamespace(iri.trim())}</code>
            </p>
          )}

          {dirty && (
            <p className="of-warning">
              {t(
                "La ontología abierta tiene cambios sin guardar. Crear una nueva la reemplaza en el editor y esos cambios se descartan.",
                "The open ontology has unsaved changes. Creating a new one replaces it in the editor and those changes are discarded.",
              )}
            </p>
          )}
        </div>
      </FormDialog>
    );
  }

  if (mode.kind === "rename") {
    const ontology = mode.ontology;
    const blocked = blockedByUnsaved(ontology);
    return (
      <FormDialog
        title={t("Renombrar el archivo", "Rename the file")}
        subtitle={ontology.filename}
        submitLabel={t("Renombrar", "Rename")}
        submitDisabled={blocked || !filename.trim() || withExtension(filename) === ontology.filename}
        busy={busy}
        error={error}
        cardClassName="modal-card-wide"
        cancelLabel={t("Volver", "Back")}
        onSubmit={() => void rename(ontology)}
        onCancel={() => goTo({ kind: "list" })}
      >
        <div className="of-form">
          {blocked && (
            <p className="of-warning">
              {t(
                "Tiene cambios sin guardar. Guardalos o descartalos antes de renombrarla.",
                "It has unsaved changes. Save or discard them before renaming it.",
              )}
            </p>
          )}
          <label className="oe-form-field">
            {t("Nombre nuevo", "New name")}
            <input
              autoFocus
              value={filename}
              disabled={busy || blocked}
              onChange={(event) => setFilename(event.target.value)}
            />
          </label>
          <ul className="of-facts">
            <li>
              {t(
                "Cambia solo el nombre del archivo: la IRI de la ontología y su contenido quedan como están.",
                "Only the file name changes: the ontology IRI and its content stay as they are.",
              )}
            </li>
            <li>
              {t(
                "Queda un guardado. Los guardados anteriores siguen en la auditoría con el nombre que tenían.",
                "A save is recorded. Earlier saves remain in the audit log under the name they had.",
              )}
            </li>
            <li>
              {t(
                "Como cualquier guardado, deja sin efecto los resultados de enriquecimiento sin cargar y las sesiones iterativas de esta ontología.",
                "Like any save, it invalidates unloaded enrichment results and iterative sessions for this ontology.",
              )}
            </li>
          </ul>
          {canJustify && <JustificationField value={justification} onChange={setJustification} disabled={busy} />}
        </div>
      </FormDialog>
    );
  }

  if (mode.kind === "delete") {
    const ontology = mode.ontology;
    const blocked = blockedByUnsaved(ontology);
    return (
      <FormDialog
        title={t("Eliminar la ontología", "Delete the ontology")}
        subtitle={ontology.filename}
        submitLabel={t("Eliminar", "Delete")}
        submitDisabled={blocked}
        danger
        busy={busy}
        error={error}
        cardClassName="modal-card-wide"
        cancelLabel={t("Volver", "Back")}
        onSubmit={() => void remove(ontology)}
        onCancel={() => goTo({ kind: "list" })}
      >
        <div className="of-form">
          {blocked && (
            <p className="of-warning">
              {t(
                "Tiene cambios sin guardar. Guardalos o descartalos antes de eliminarla.",
                "It has unsaved changes. Save or discard them before deleting it.",
              )}
            </p>
          )}
          <p>
            {t("Se saca", "")} <strong>{ontology.filename}</strong>{" "}
            {t("del proyecto para todos.", "will be removed from the project for everyone.")}
          </p>
          <ul className="of-facts">
            <li>
              {t(
                "Su historia no se borra: sus guardados siguen en la auditoría, y restaurar cualquiera de ellos la recupera.",
                "Its history is kept: its saves remain in the audit log, and restoring any of them brings it back.",
              )}
            </li>
            {ontology.is_current && (
              <li>
                {t(
                  "Es la que está en uso: el editor y el grafo quedan sin ontología abierta hasta que se elija otra.",
                  "It is the one in use: the editor and the graph will have no open ontology until another is chosen.",
                )}
              </li>
            )}
            <li>
              {t(
                "Si otra ontología del proyecto la importa, ese import va a quedar como faltante.",
                "If another ontology in the project imports it, that import will become missing.",
              )}
            </li>
          </ul>
          {canJustify && <JustificationField value={justification} onChange={setJustification} disabled={busy} />}
        </div>
      </FormDialog>
    );
  }

  return (
    <FormDialog
      title={t("Ontologías del proyecto", "Project ontologies")}
      subtitle={t(
        "Cada ontología es un archivo .owl del proyecto. Se edita la que está en uso.",
        "Each ontology is an .owl file in the project. The one in use is the one being edited.",
      )}
      cancelLabel={t("Cerrar", "Close")}
      busy={busy}
      error={error}
      cardClassName="modal-card-wide"
      onSubmit={() => undefined}
      onCancel={onClose}
    >
      {canEdit ? (
        <div className="of-toolbar">
          <button className="button-primary" type="button" onClick={() => goTo({ kind: "create" })} disabled={busy}>
            <FilePlus2 aria-hidden="true" />
            {t("Nueva ontología", "New ontology")}
          </button>
          <button className="button-ghost" type="button" onClick={onUpload} disabled={busy}>
            <Upload aria-hidden="true" />
            {t("Cargar archivo…", "Upload file…")}
          </button>
        </div>
      ) : (
        <p className="of-hint">
          {t(
            "Para crear, cargar, renombrar o eliminar ontologías hay que estar en modo edición.",
            "Creating, uploading, renaming or deleting ontologies requires editing mode.",
          )}
        </p>
      )}

      {notice && (
        <p className="of-notice" role="status">
          {notice}
        </p>
      )}

      {ontologies === null ? (
        <p className="ws-placeholder-note">{t("Cargando…", "Loading…")}</p>
      ) : ontologies.length === 0 ? (
        <p className="ws-placeholder-note">
          {t("El proyecto todavía no tiene ontologías.", "The project has no ontologies yet.")}
        </p>
      ) : (
        <ul className="of-list">
          {ontologies.map((ontology) => (
            <li key={ontology.id} className={ontology.is_current ? "of-row of-row-current" : "of-row"}>
              <FileText aria-hidden="true" />
              <div className="of-row-text">
                <span className="of-row-name" title={ontology.filename}>
                  {ontology.filename}
                </span>
                <span className="of-row-meta">
                  {new Date(ontology.created_at).toLocaleDateString(language === "en" ? "en" : "es")}
                  {ontology.created_by ? ` · ${ontology.created_by}` : ""}
                </span>
              </div>
              {ontology.is_current && <span className="ws-tag">{t("En uso", "In use")}</span>}
              {canEdit && (
                <RowMenu
                  label={t(`Acciones de ${ontology.filename}`, `Actions for ${ontology.filename}`)}
                  disabled={busy}
                  items={[
                    ...(ontology.is_current
                      ? []
                      : [{ label: t("Abrir", "Open"), onSelect: () => onOpen(ontology.filename) }]),
                    { label: t("Renombrar…", "Rename…"), onSelect: () => goTo({ kind: "rename", ontology }) },
                    ...(canDelete
                      ? [
                          {
                            label: t("Eliminar…", "Delete…"),
                            danger: true,
                            onSelect: () => goTo({ kind: "delete", ontology }),
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </FormDialog>
  );
}
