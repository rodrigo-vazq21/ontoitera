import { useEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";
import { Download, MessageCircleQuestion, Pencil, Plus, Trash2, X } from "lucide-react";

import { englishError } from "../../api/serverErrors";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import { useLanguage } from "../../i18n/LanguageContext";
import {
  createCompetencyQuestions,
  deleteCompetencyQuestion,
  updateCompetencyQuestion,
} from "../api/projectsApi";
import type { ApiError, CompetencyQuestion } from "../api/projectsApi";
import {
  downloadText,
  fileSlug,
  questionLabel,
  questionsToCsv,
  questionsToMarkdown,
} from "../competencyQuestions";

// Las preguntas de competencia de un proyecto: qué tiene que poder responder
// la ontología. Las ve todo el equipo; las cargan, editan y borran quienes
// tienen MANAGE_COMPETENCY_QUESTIONS (administración, ingeniería de ontología y
// ciencia de datos).

/** Lo más largo que acepta el backend para una pregunta. */
const MAX_LENGTH = 1000;

/** Cuántas muestra la tarjeta de la pestaña general antes de "Ver todas". */
const PREVIEW_SIZE = 5;

/** El mensaje de un error, sea lo que sea que se haya lanzado. */
function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

/** Fecha en formato dd/mm/yyyy a partir de una cadena ISO. */
function formatDate(iso: string) {
  const date = new Date(iso);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}

/**
 * La tarjeta de la pestaña general: las primeras preguntas y el camino a las demás.
 *
 * Args (props):
 *   questions: las preguntas, en orden.
 *   loading: si todavía se están pidiendo.
 *   error: lo que falló al pedirlas.
 *   canManage: si quien mira puede agregar.
 *   onShowAll: ir a la pestaña de preguntas.
 *   onAdd: ir a la pestaña con el formulario de alta abierto.
 *
 * Returns:
 *   La tarjeta.
 */
export function CompetencyQuestionsCard({
  questions,
  loading,
  error,
  canManage,
  onShowAll,
  onAdd,
}: {
  questions: CompetencyQuestion[];
  loading: boolean;
  error: string;
  canManage: boolean;
  onShowAll: () => void;
  onAdd: () => void;
}) {
  const { t } = useLanguage();
  const preview = questions.slice(0, PREVIEW_SIZE);

  return (
    <section className="card ws-card">
      <div className="ws-card-head">
        <MessageCircleQuestion aria-hidden="true" />
        <h3>
          {t("Preguntas de competencia", "Competency questions")} ({questions.length})
        </h3>
        {questions.length > 0 ? (
          <button className="ws-link" type="button" onClick={onShowAll}>
            {t("Ver todas", "View all")}
          </button>
        ) : (
          canManage && (
            <button className="ws-link" type="button" onClick={onAdd}>
              <Plus aria-hidden="true" />
              {t("Agregar", "Add")}
            </button>
          )
        )}
      </div>
      {loading ? (
        <p className="ws-placeholder-note">{t("Cargando…", "Loading…")}</p>
      ) : error ? (
        <ErrorBanner>{error}</ErrorBanner>
      ) : questions.length === 0 ? (
        <p className="ws-placeholder-note">
          {t("Todavía no hay preguntas de competencia.", "There are no competency questions yet.")}
        </p>
      ) : (
        <ol className="cq-list cq-list-compact">
          {preview.map((question, index) => (
            <li className="cq-item" key={question.id}>
              <span className="cq-number">{questionLabel(index)}</span>
              <span className="cq-text">{question.text}</span>
            </li>
          ))}
        </ol>
      )}
      {questions.length > preview.length && (
        <p className="ws-placeholder-note">
          {t(
            `Y ${questions.length - preview.length} más en la pestaña Preguntas de competencia.`,
            `And ${questions.length - preview.length} more in the Competency questions tab.`,
          )}
        </p>
      )}
    </section>
  );
}

/**
 * El alta de una o varias preguntas a la vez.
 *
 * Cada pregunta va en su renglón. Enter abre uno nuevo debajo, y pegar un
 * texto de varias líneas las reparte una por renglón: así se pasa una lista
 * escrita en otro lado sin copiarlas de a una. Los renglones vacíos se
 * ignoran al guardar.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   firstNumber: el número que le toca a la primera nueva, para rotularlas.
 *   onCancel: cerrar sin agregar.
 *   onSaved: avisar que se agregaron.
 *
 * Returns:
 *   El formulario.
 */
function AddQuestionsForm({
  projectId,
  firstNumber,
  onCancel,
  onSaved,
}: {
  projectId: number;
  firstNumber: number;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { t } = useLanguage();
  const [rows, setRows] = useState<string[]>([""]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Refs que guardan datos que no se dibujan: la lista de nodos de los campos y
  // cuál debe recibir el foco. Cambiarlos no provoca un render. Ver la
  // explicación completa en `projects/hooks/useEditingLock.ts`.
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  // El renglón que hay que enfocar después de agregarlo: recién existe en el
  // render siguiente.
  const focusNext = useRef<number | null>(0);

  useEffect(() => {
    if (focusNext.current !== null) {
      inputs.current[focusNext.current]?.focus();
      focusNext.current = null;
    }
  });

  const filled = rows.map((row) => row.trim()).filter(Boolean);

  const setRow = (index: number, value: string) =>
    setRows((current) => current.map((row, position) => (position === index ? value : row)));

  const insertRows = (index: number, values: string[], replaceCurrent: boolean) => {
    setRows((current) => [
      ...current.slice(0, replaceCurrent ? index : index + 1),
      ...values,
      ...current.slice(index + 1),
    ]);
    focusNext.current = index + values.length - (replaceCurrent ? 1 : 0);
  };

  const removeRow = (index: number) => {
    setRows((current) => current.filter((_, position) => position !== index));
    focusNext.current = Math.max(0, index - 1);
  };

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      insertRows(index, [""], false);
    } else if (event.key === "Backspace" && rows[index] === "" && rows.length > 1) {
      event.preventDefault();
      removeRow(index);
    }
  };

  const onPaste = (index: number) => (event: ClipboardEvent<HTMLInputElement>) => {
    const lines = event.clipboardData
      .getData("text")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    event.preventDefault();
    // Lo que ya estaba escrito en el renglón queda delante de la primera.
    const before = rows[index].trim();
    insertRows(index, before ? [before, ...lines] : lines, true);
  };

  const submit = async () => {
    if (filled.length === 0) {
      setError(t("Escribí al menos una pregunta.", "Write at least one question."));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createCompetencyQuestions(projectId, filled);
      await onSaved();
    } catch (err) {
      setError(errorMessage(err, t("No se pudieron agregar las preguntas", "The questions could not be added")));
      setSaving(false);
    }
  };

  return (
    <form
      className="cq-add"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <ol className="cq-add-rows">
        {rows.map((row, index) => (
          <li key={index} className="cq-add-row">
            <span className="cq-number">{questionLabel(firstNumber - 1 + index)}</span>
            <input
              ref={(element) => {
                inputs.current[index] = element;
              }}
              value={row}
              maxLength={MAX_LENGTH}
              aria-label={`${t("Pregunta", "Question")} ${questionLabel(firstNumber - 1 + index)}`}
              onChange={(event) => setRow(index, event.target.value)}
              onKeyDown={onKeyDown(index)}
              onPaste={onPaste(index)}
              disabled={saving}
            />
            {rows.length > 1 && (
              <button
                className="cq-icon-button"
                type="button"
                onClick={() => removeRow(index)}
                aria-label={`${t("Quitar el renglón", "Remove line")} ${questionLabel(firstNumber - 1 + index)}`}
                title={`${t("Quitar el renglón", "Remove line")} ${questionLabel(firstNumber - 1 + index)}`}
                disabled={saving}
              >
                <X aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ol>
      <button
        className="ws-link cq-add-more"
        type="button"
        onClick={() => insertRows(rows.length - 1, [""], false)}
        disabled={saving}
      >
        <Plus aria-hidden="true" />
        {t("Otra pregunta", "Another question")}
      </button>
      {error && <p className="form-error">{error}</p>}
      <div className="cq-form-actions">
        <button className="button-ghost" type="button" onClick={onCancel} disabled={saving}>
          {t("Cancelar", "Cancel")}
        </button>
        <button className="button-primary" type="submit" disabled={saving || filled.length === 0}>
          {saving
            ? t("Guardando…", "Saving…")
            : filled.length === 1
              ? t("Agregar 1 pregunta", "Add 1 question")
              : t(`Agregar ${filled.length} preguntas`, `Add ${filled.length} questions`)}
        </button>
      </div>
    </form>
  );
}

/**
 * Una pregunta en edición, en su mismo lugar de la lista.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   question: la pregunta.
 *   onCancel: dejarla como estaba.
 *   onSaved: avisar que se guardó.
 *
 * Returns:
 *   El campo con sus botones.
 */
function EditQuestion({
  projectId,
  question,
  onCancel,
  onSaved,
}: {
  projectId: number;
  question: CompetencyQuestion;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { t } = useLanguage();
  const [text, setText] = useState(question.text);
  // El texto al abrir la edición, no el de `question`: el pulso puede traer el
  // de otra persona mientras tanto, y con ese el backend no notaría el cambio.
  const [original] = useState(question.text);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const changed = text.trim() !== "" && text.trim() !== question.text;

  const save = async () => {
    if (!changed) {
      onCancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await updateCompetencyQuestion(projectId, question.id, text, original);
      await onSaved();
    } catch (err) {
      setError(
        (err as ApiError).status === 409
          ? t(
              "Otra persona cambió esta pregunta mientras la editabas. Cancelá para ver su versión.",
              "Someone else changed this question while you were editing it. Cancel to see their version.",
            )
          : errorMessage(err, t("No se pudo guardar la pregunta", "The question could not be saved")),
      );
      setSaving(false);
    }
  };

  return (
    <form
      className="cq-edit"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <input
        value={text}
        maxLength={MAX_LENGTH}
        autoFocus
        aria-label={t("Texto de la pregunta", "Question text")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        disabled={saving}
      />
      {error && <p className="form-error">{error}</p>}
      <div className="cq-form-actions">
        <button className="button-ghost" type="button" onClick={onCancel} disabled={saving}>
          {t("Cancelar", "Cancel")}
        </button>
        <button className="button-primary" type="submit" disabled={saving || !changed}>
          {saving ? t("Guardando…", "Saving…") : t("Guardar", "Save")}
        </button>
      </div>
    </form>
  );
}

/**
 * La pestaña de preguntas de competencia: la lista entera, exportarla y, con
 * permiso, agregar, editar y borrar.
 *
 * Args (props):
 *   projectId: el proyecto.
 *   projectName: para el título y el nombre de los archivos exportados.
 *   questions: las preguntas, en orden.
 *   loading: si todavía se están pidiendo.
 *   error: lo que falló al pedirlas.
 *   canManage: si quien mira tiene MANAGE_COMPETENCY_QUESTIONS.
 *   startAdding: abrir con el formulario de alta ya abierto.
 *   onChanged: volver a pedir la lista después de un cambio.
 *
 * Returns:
 *   La pestaña.
 */
export function CompetencyQuestionsPanel({
  projectId,
  projectName,
  questions,
  loading,
  error,
  canManage,
  startAdding = false,
  onChanged,
}: {
  projectId: number;
  projectName: string;
  questions: CompetencyQuestion[];
  loading: boolean;
  error: string;
  canManage: boolean;
  startAdding?: boolean;
  onChanged: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [adding, setAdding] = useState(startAdding && canManage);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<{ question: CompetencyQuestion; label: string } | null>(
    null,
  );
  const [deleteError, setDeleteError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const slug = fileSlug(projectName);
  const csvHeader = [
    t("numero", "number"),
    t("pregunta", "question"),
    t("creada_por", "created_by"),
    t("creada", "created"),
    t("modificada", "modified"),
  ];

  const confirmDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    setDeleteError("");
    try {
      await deleteCompetencyQuestion(projectId, deleting.question.id);
      await onChanged();
      setDeleting(null);
    } catch (err) {
      setDeleteError(errorMessage(err, t("No se pudo borrar la pregunta", "The question could not be deleted")));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section className="card ws-card">
      <div className="ws-card-head cq-panel-head">
        <MessageCircleQuestion aria-hidden="true" />
        <h3>
          {t("Preguntas de competencia", "Competency questions")} ({questions.length})
        </h3>
        <div className="cq-head-actions">
          {questions.length > 0 && (
            <span
              className="cq-export"
              role="group"
              aria-label={t("Exportar las preguntas", "Export the questions")}
            >
              <Download aria-hidden="true" />
              {t("Exportar", "Export")}
              <button
                type="button"
                onClick={() =>
                  downloadText(
                    `${t("preguntas-competencia", "competency-questions")}-${slug}.csv`,
                    questionsToCsv(questions, csvHeader),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadText(
                    `${t("preguntas-competencia", "competency-questions")}-${slug}.md`,
                    questionsToMarkdown(
                      `${t("Preguntas de competencia", "Competency questions")}: ${projectName}`,
                      questions,
                    ),
                    "text/markdown;charset=utf-8",
                  )
                }
              >
                Markdown
              </button>
            </span>
          )}
          {canManage && !adding && (
            <button className="button-primary cq-add-button" type="button" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              {t("Agregar preguntas", "Add questions")}
            </button>
          )}
        </div>
      </div>

      <p className="cq-intro">
        {t(
          "Lo que la ontología tiene que poder responder. Fijan su alcance al modelarla y sirven después para comprobar si lo cubre.",
          "What the ontology must be able to answer. They set its scope while modeling it and later help check whether it covers it.",
        )}
      </p>

      {adding && (
        <AddQuestionsForm
          projectId={projectId}
          firstNumber={questions.length + 1}
          onCancel={() => setAdding(false)}
          onSaved={async () => {
            await onChanged();
            setAdding(false);
          }}
        />
      )}

      {loading ? (
        <p className="ws-placeholder-note">{t("Cargando…", "Loading…")}</p>
      ) : error ? (
        <ErrorBanner>{error}</ErrorBanner>
      ) : questions.length === 0 ? (
        !adding && (
          <p className="ws-placeholder-note">
            {t("Todavía no hay preguntas de competencia.", "There are no competency questions yet.")}
            {!canManage &&
              ` ${t(
                "Las cargan quienes administran el proyecto, la ingeniería de ontología y la ciencia de datos.",
                "They are added by project administrators, ontology engineers, and data scientists.",
              )}`}
          </p>
        )
      ) : (
        <ol className="cq-list">
          {questions.map((question, index) => (
            <li className="cq-item" key={question.id}>
              <span className="cq-number">{questionLabel(index)}</span>
              {editingId === question.id ? (
                <EditQuestion
                  projectId={projectId}
                  question={question}
                  onCancel={() => setEditingId(null)}
                  onSaved={async () => {
                    await onChanged();
                    setEditingId(null);
                  }}
                />
              ) : (
                <>
                  <span className="cq-body">
                    <span className="cq-text">{question.text}</span>
                    <span className="cq-meta">
                      {question.created_by ?? t("Alguien que ya no está", "A former user")} ·{" "}
                      {formatDate(question.created_at)}
                      {question.updated_at.slice(0, 16) !== question.created_at.slice(0, 16) &&
                        ` · ${t("editada", "edited")} ${formatDate(question.updated_at)}${
                          question.updated_by ? ` ${t("por", "by")} ${question.updated_by}` : ""
                        }`}
                    </span>
                  </span>
                  {canManage && (
                    <span className="cq-actions">
                      <button
                        className="cq-icon-button"
                        type="button"
                        onClick={() => setEditingId(question.id)}
                        aria-label={`${t("Editar", "Edit")} ${questionLabel(index)}`}
                        title={t("Editar", "Edit")}
                      >
                        <Pencil aria-hidden="true" />
                      </button>
                      <button
                        className="cq-icon-button cq-icon-button-danger"
                        type="button"
                        onClick={() => {
                          setDeleteError("");
                          setDeleting({ question, label: questionLabel(index) });
                        }}
                        aria-label={`${t("Borrar", "Delete")} ${questionLabel(index)}`}
                        title={t("Borrar", "Delete")}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}

      {deleting && (
        <ConfirmDialog
          danger
          title={`${t("Borrar", "Delete")} ${deleting.label}`}
          confirmLabel={t("Borrar", "Delete")}
          busy={isDeleting}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
        >
          <p>
            {t("¿Borrar", "Delete")} <strong>«{deleting.question.text}»</strong>?{" "}
            {t("Las que siguen se renumeran.", "The following ones are renumbered.")}
          </p>
          {deleteError && <p className="form-error">{deleteError}</p>}
        </ConfirmDialog>
      )}
    </section>
  );
}
