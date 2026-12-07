import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileText,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { englishError } from "../../api/serverErrors";
import type { Project } from "../api/projectsApi";
import type { EditingLock } from "../hooks/useEditingLock";
import { usePulse } from "../hooks/useProjectPulse";
import { Dropdown } from "../../components/Dropdown";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import * as editorApi from "../api/editorApi";
import * as enrichmentApi from "../api/enrichmentApi";
import { useLanguage } from "../../i18n/LanguageContext";

type Translate = (spanish: string, english: string) => string;

/*
 * Pestaña "Enriquecimiento".
 *
 * Manda la ontología elegida y un corpus de documentos a la API de enriquecimiento
 * y, cuando la API termina, permite cargar su resultado como la ontología actual
 * del editor. Cargar no guarda: el resultado queda como cambio sin guardar y se
 * guarda (o se descarta) desde el editor, que es quien commitea y audita.
 *
 * Dos modos:
 *
 * - Rápido (one-shot): una pasada completa con el corpus, ~12 minutos.
 * - Iterativo: se entrena una sesión una vez con la mayoría del corpus y después
 *   se piden sugerencias sobre ella, sumando documentos si hace falta, sin volver
 *   a esperar el procesamiento completo. Una sesión está atada a la ontología con
 *   la que se la entrenó: si esa cambia en el proyecto, hay que entrenar otra.
 *
 * El corpus sale de la biblioteca de documentos del proyecto: lo que se sube
 * queda guardado y en cada corrida se elige qué usar. La biblioteca se muestra
 * por páginas y se busca por nombre en el servidor.
 */

/** Cada cuánto se le pregunta al backend cómo va una corrida en curso. */
const POLL_MS = 5000;

/** Cuántos documentos de la biblioteca se muestran por página. */
const DOCUMENTS_PAGE_SIZE = 10;

/** Cuánto se espera a que la persona deje de escribir para buscar. */
const SEARCH_DELAY_MS = 300;

/** El tope de cada documento, el mismo que revisa el servidor. */
const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;

/** Cuánto se manda, como mucho, en cada pedido de subida. nginx corta los de
 *  más de 512 MB con un 413 y una página HTML; repartida en tandas por debajo
 *  de eso, ninguna selección llega al tope. */
const UPLOAD_BATCH_BYTES = 200 * 1024 * 1024;

/** Reparte los archivos en tandas que no pasen de `UPLOAD_BATCH_BYTES`.
 *
 * Args:
 *   files: los archivos elegidos, cada uno por debajo del tope por documento.
 *
 * Returns:
 *   Las tandas, en el orden elegido.
 */
function uploadBatches(files: File[]) {
  const batches: File[][] = [];
  let current: File[] = [];
  let size = 0;
  for (const file of files) {
    if (current.length > 0 && size + file.size > UPLOAD_BATCH_BYTES) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(file);
    size += file.size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** Lo que el botón de iniciar le pide al backend. */
type StartAction = "one_shot" | "train_new" | "train_add" | "suggest";

type Mode = "one_shot" | "iterative";

function runLabel(mode: enrichmentApi.RunMode, t: Translate) {
  switch (mode) {
    case "one_shot":
      return t("Rápido", "Quick");
    case "train":
      return t("Entrenamiento de sesión", "Session training");
    default:
      return t("Sugerencia", "Suggestion");
  }
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Una duración en segundos, como la diría una persona: "3 min", "1 h 5 min". */
function formatDuration(seconds: number) {
  if (seconds < 60) return `${Math.max(Math.round(seconds), 0)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

/** La estimación de la API para un job en curso: barra, lo que falta y la etapa. */
function RunEstimate({ timing }: { timing: enrichmentApi.RunTiming }) {
  const { t } = useLanguage();
  const job = timing.job;
  const stage = timing.stage;
  const remainingPct = job?.remaining_pct;
  const donePct =
    remainingPct === null || remainingPct === undefined
      ? null
      : Math.min(Math.max(100 - remainingPct, 0), 100);

  if (timing.elapsed_s === undefined && !job && !stage) return null;

  return (
    <div className="en-estimate">
      {donePct !== null && (
        <div
          className="en-estimate-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(donePct)}
        >
          <span style={{ width: `${donePct}%` }} />
        </div>
      )}
      <p className="en-note" title={job?.basis || undefined}>
        {timing.elapsed_s !== undefined &&
          t(`Lleva ${formatDuration(timing.elapsed_s)}`, `Running for ${formatDuration(timing.elapsed_s)}`)}
        {job?.remaining_s !== null && job?.remaining_s !== undefined
          ? t(
              ` · faltan unos ${formatDuration(job.remaining_s)} (estimado)`,
              ` · about ${formatDuration(job.remaining_s)} left (estimate)`,
            )
          : t(" · la API todavía no puede estimar cuánto falta", " · the API cannot estimate the remaining time yet")}
        {donePct !== null && ` · ${Math.round(donePct)}%`}
      </p>
      {stage && (
        <p className="en-note">
          {t("Etapa", "Stage")} {stage.name}: {stage.units_done + stage.units_cached} {t("de", "of")}{" "}
          {stage.units_total}
          {stage.units_failed > 0 && t(` · ${stage.units_failed} fallaron`, ` · ${stage.units_failed} failed`)}
          {stage.remaining_s !== null &&
            stage.remaining_s !== undefined &&
            t(
              ` · faltan ${formatDuration(stage.remaining_s)} en esta etapa`,
              ` · ${formatDuration(stage.remaining_s)} left in this stage`,
            )}
        </p>
      )}
    </div>
  );
}

function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

/** Color de cada tipo de hueco que declara la API. */
function gapTone(kind: string) {
  switch (kind) {
    case "grey zone":
    case "orphans":
      return "red";
    case "parse":
    case "cut":
      return "orange";
    case "evidence":
      return "green";
    case "branch":
      return "purple";
    default:
      return "blue";
  }
}

/** Icono del archivo: insignia roja para PDF y hoja azul para texto. */
function FileBadge({ name }: { name: string }) {
  if (name.toLowerCase().endsWith(".pdf")) {
    return (
      <span className="en-file-icon en-file-icon-pdf" aria-hidden="true">
        PDF
      </span>
    );
  }
  return (
    <span className="en-file-icon en-file-icon-txt" aria-hidden="true">
      <FileText />
    </span>
  );
}

type Props = {
  project: Project;
  /** Permiso RUN_ENRICHMENT: puede lanzar corridas. */
  canRun: boolean;
  /** Permiso MANAGE_ONTOLOGY: puede cargar el resultado en la ontología. */
  canApply: boolean;
  editingLock: EditingLock;
  /** Lleva a la pestaña de edición, donde se revisa y se guarda lo cargado. */
  onOpenEditor: () => void;
  /** Avisa que empezó a cargarse un resultado en el editor: el tablero la
   *  sigue aunque la persona se vaya de esta pestaña. */
  onLoadStarted: (runId: number) => void;
};

export function OntologyEnrichment({
  project,
  canRun,
  canApply,
  editingLock,
  onOpenEditor,
  onLoadStarted,
}: Props) {
  const { t } = useLanguage();
  const failed = t("No se pudo completar la acción", "The action could not be completed");
  // La biblioteca de documentos del proyecto: la página que se ve, lo que se
  // busca y qué está elegido para la próxima corrida. Lo elegido se guarda con
  // su nombre porque puede estar en otra página que la que se ve.
  const [library, setLibrary] = useState<enrichmentApi.DocumentPage | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [libraryPage, setLibraryPage] = useState(1);
  const [libraryTick, setLibraryTick] = useState(0);
  // Qué página de la biblioteca es la que se ve: mientras no coincida con la
  // pedida, se está cargando.
  const [loadedLibraryKey, setLoadedLibraryKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedDocs, setSelectedDocs] = useState<Map<number, string>>(new Map());
  const [ontologies, setOntologies] = useState<string[]>([]);
  const [ontology, setOntology] = useState("");
  const [configured, setConfigured] = useState(true);
  const [run, setRun] = useState<enrichmentApi.EnrichmentRun | null>(null);
  const [mode, setMode] = useState<Mode>("one_shot");
  const [modelName, setModelName] = useState("");
  const [modelParameters, setModelParameters] = useState("");
  const [sessions, setSessions] = useState<enrichmentApi.EnrichmentSession[]>([]);
  // Pedir una sesión nueva aunque haya una lista para la ontología elegida.
  const [forceNewSession, setForceNewSession] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [documentToRemove, setDocumentToRemove] = useState<enrichmentApi.CorpusDocument | null>(null);
  // Ref a un elemento del DOM: permite abrir el selector de archivos desde un
  // botón, llamando a `click()` sobre el nodo. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Carga inicial: qué ontologías tiene el proyecto (la del editor queda
  // elegida), si la API está configurada y cómo quedó la última corrida, que
  // puede seguir en curso si se cerró la pestaña.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [files, runs] = await Promise.all([
          editorApi.fetchOntologyFiles(project.id),
          enrichmentApi.fetchRuns(project.id),
        ]);
        if (cancelled) return;
        setOntologies(files.files);
        setOntology(files.current_file ?? files.files[0] ?? "");
        setConfigured(runs.configured);
        setRun(runs.runs[0] ?? null);
        setSessions(runs.sessions);
      } catch (loadError) {
        if (!cancelled) setError(errorMessage(loadError, failed));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `failed` solo cambia con el idioma: no hace falta volver a cargar por eso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // Las ontologías que se crean, cargan, renombran o eliminan mientras se mira
  // esta pestaña. Si la elegida dejó de estar, se pasa a la del editor.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== project.id) return;
        const now = snapshot.pulse;
        const before = previous.pulse;
        if (now.ontology.file === before.ontology.file && now.ontologies?.token === before.ontologies?.token) {
          return;
        }
        editorApi
          .fetchOntologyFiles(project.id)
          .then((files) => {
            setOntologies(files.files);
            setOntology((selected) =>
              selected && files.files.includes(selected)
                ? selected
                : files.current_file ?? files.files[0] ?? "",
            );
          })
          .catch(() => {
            // Se queda con la lista que tenía; el próximo cambio la vuelve a pedir.
          });
      }),
    [subscribePulse, project.id],
  );

  const refreshSessions = useCallback(async () => {
    try {
      setSessions((await enrichmentApi.fetchRuns(project.id)).sessions);
    } catch {
      /* se vuelve a pedir en la próxima acción */
    }
  }, [project.id]);

  // Mientras la corrida está en curso se la consulta; el backend es quien le
  // pregunta a la API y baja el resultado cuando termina. Lo mismo mientras su
  // resultado se carga en el editor.
  //
  // Una consulta por vez: la siguiente se programa recién cuando volvió la
  // anterior. Con `setInterval` una consulta lenta se superpondría con la
  // siguiente, y una respuesta atrasada podría pisar un estado más nuevo.
  const runId = run?.id;
  const running = run?.status === "running";
  const loadingResult = run?.phase === "loading";
  useEffect(() => {
    if (!(running || loadingResult) || runId === undefined) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const updated = await enrichmentApi.fetchRun(project.id, runId);
        if (cancelled) return;
        setRun(updated);
        setError(null);
        // Terminar un entrenamiento cambia el estado de la sesión.
        if (updated.status !== "running" && updated.phase !== "loading") {
          void refreshSessions();
          return;
        }
      } catch (pollError) {
        if (cancelled) return;
        setError(errorMessage(pollError, failed));
      }
      timer = window.setTimeout(poll, POLL_MS);
    };
    timer = window.setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [running, loadingResult, runId, project.id, refreshSessions, failed]);

  // La sesión más reciente de la ontología elegida. Solo sirve si está lista y
  // la ontología no cambió desde que se la entrenó.
  const latestSession = sessions.find((session) => session.ontology_file === ontology) ?? null;
  const usableSession =
    latestSession && latestSession.status === "ready" && !latestSession.stale && !forceNewSession
      ? latestSession
      : null;

  // Cuando termina un entrenamiento, sus documentos ya están dentro de la
  // sesión: se los deja de seleccionar para que "Sugerir" no los vuelva a subir
  // como si fueran extra. Siguen en la lista (marcados "ya en la sesión") porque
  // hacen falta si se empieza una sesión nueva. Una sola vez por corrida: si la
  // persona vuelve a elegir uno a propósito, se respeta.
  const deselectedForRun = useRef<number | null>(null);
  useEffect(() => {
    if (run?.status !== "done" || run.mode !== "train") return;
    if (deselectedForRun.current === run.id) return;
    deselectedForRun.current = run.id;
    const trained = new Set(run.corpus_files);
    setSelectedDocs((current) => {
      const next = new Map(current);
      current.forEach((name, id) => {
        if (trained.has(name)) next.delete(id);
      });
      return next;
    });
  }, [run]);

  // La búsqueda va al servidor, pero no con cada tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchedQuery(libraryQuery.trim());
      setLibraryPage(1);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [libraryQuery]);

  // La página de la biblioteca que se ve. `libraryTick` la vuelve a pedir
  // después de subir o borrar.
  const libraryKey = `${searchedQuery}|${libraryPage}|${libraryTick}`;
  const libraryLoading = loadedLibraryKey !== libraryKey;
  useEffect(() => {
    let cancelled = false;
    const key = `${searchedQuery}|${libraryPage}|${libraryTick}`;
    enrichmentApi
      .fetchDocuments(project.id, {
        q: searchedQuery,
        page: libraryPage,
        pageSize: DOCUMENTS_PAGE_SIZE,
      })
      .then((page) => {
        if (cancelled) return;
        // Si se borró lo último de una página, se vuelve a la anterior.
        if (page.documents.length === 0 && page.total > 0 && libraryPage > 1) {
          setLibraryPage(Math.ceil(page.total / DOCUMENTS_PAGE_SIZE));
          return;
        }
        setLibrary(page);
      })
      .catch((loadError) => {
        if (!cancelled) setError(errorMessage(loadError, failed));
      })
      .finally(() => {
        if (!cancelled) setLoadedLibraryKey(key);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, searchedQuery, libraryPage, libraryTick, failed]);

  const selectedDocuments = Array.from(selectedDocs, ([id, name]) => ({ id, name }));
  const pageDocuments = library?.documents ?? [];
  const pageAllSelected =
    pageDocuments.length > 0 && pageDocuments.every((doc) => selectedDocs.has(doc.id));
  const totalPages = library ? Math.max(Math.ceil(library.total / library.page_size), 1) : 1;

  const handleFilesChosen = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (chosen.length === 0) return;
    // Los que pasan el tope no se mandan: el servidor los rechazaría igual,
    // después de recibirlos enteros.
    const tooLarge = chosen.filter((file) => file.size > MAX_DOCUMENT_BYTES).map((file) => file.name);
    if (tooLarge.length > 0) {
      setError(
        t(
          `Cada documento puede tener hasta 50 MB. Superan ese tamaño: ${tooLarge.join(", ")}.`,
          `Each document can be up to 50 MB. Over that size: ${tooLarge.join(", ")}.`,
        ),
      );
      return;
    }
    setUploading(true);
    setError(null);
    const stored: enrichmentApi.CorpusDocument[] = [];
    try {
      for (const batch of uploadBatches(chosen)) {
        stored.push(...(await enrichmentApi.uploadDocuments(project.id, batch)));
      }
    } catch (uploadError) {
      const message = errorMessage(uploadError, failed);
      // Cada tanda se guarda entera o nada: las anteriores ya quedaron.
      setError(
        stored.length > 0
          ? t(
              `${message} Se guardaron ${stored.length} de ${chosen.length} documentos.`,
              `${message} ${stored.length} of ${chosen.length} documents were saved.`,
            )
          : message,
      );
    } finally {
      if (stored.length > 0) {
        // Lo recién subido queda elegido para la próxima corrida.
        setSelectedDocs((current) => {
          const next = new Map(current);
          stored.forEach((doc) => next.set(doc.id, doc.name));
          return next;
        });
        setLibraryTick((tick) => tick + 1);
      }
      setUploading(false);
    }
  };

  const togglePage = () =>
    setSelectedDocs((current) => {
      const next = new Map(current);
      pageDocuments.forEach((doc) => {
        if (pageAllSelected) next.delete(doc.id);
        else next.set(doc.id, doc.name);
      });
      return next;
    });

  const toggleDocument = (doc: enrichmentApi.CorpusDocument) =>
    setSelectedDocs((current) => {
      const next = new Map(current);
      if (next.has(doc.id)) next.delete(doc.id);
      else next.set(doc.id, doc.name);
      return next;
    });

  const removeDocument = async (doc: enrichmentApi.CorpusDocument) => {
    setDocumentToRemove(null);
    setError(null);
    try {
      await enrichmentApi.deleteDocument(project.id, doc.id);
      setSelectedDocs((current) => {
        const next = new Map(current);
        next.delete(doc.id);
        return next;
      });
      setLibraryTick((tick) => tick + 1);
    } catch (deleteError) {
      setError(errorMessage(deleteError, failed));
    }
  };

  const handleStart = useCallback(async (action: StartAction) => {
    // Sugerir con una sesión existente puede usar solo su corpus acumulado.
    // Las demás acciones sí necesitan al menos un documento nuevo; el botón
    // queda habilitado para poder explicar el motivo en vez de mostrar solo el
    // cursor de acción prohibida.
    if (action !== "suggest" && selectedDocuments.length === 0) {
      setError(t("No hay documentos seleccionados.", "No documents are selected."));
      return;
    }
    setBusy(true);
    setError(null);
    const files = selectedDocuments.map((d) => d.id);
    const modelInfo = { model_name: modelName, model_parameters: modelParameters };
    try {
      let started: enrichmentApi.EnrichmentRun;
      if (action === "one_shot") {
        started = await enrichmentApi.startRun(project.id, {
          mode: "one_shot",
          ontology,
          documents: files,
          ...modelInfo,
        });
      } else if (action === "train_new") {
        started = await enrichmentApi.startRun(project.id, {
          mode: "train",
          ontology,
          documents: files,
          ...modelInfo,
        });
        setForceNewSession(false);
      } else {
        started = await enrichmentApi.startRun(project.id, {
          mode: action === "train_add" ? "train" : "suggest",
          session: usableSession?.id,
          documents: files,
          ...modelInfo,
        });
      }
      setRun(started);
      setModelName("");
      setModelParameters("");
      void refreshSessions();
    } catch (startError) {
      setError(errorMessage(startError, failed));
      // La corrida fallida queda registrada del lado del servidor: se la trae
      // para mostrar su motivo en el resultado.
      try {
        const runs = await enrichmentApi.fetchRuns(project.id);
        setRun(runs.runs[0] ?? null);
        setSessions(runs.sessions);
      } catch {
        /* el error de arriba ya dice lo importante */
      }
    } finally {
      setBusy(false);
    }
  }, [project.id, ontology, selectedDocuments, usableSession, refreshSessions, failed, t, modelName, modelParameters]);

  const handleRetryConversion = async () => {
    if (!run) return;
    setBusy(true);
    setError(null);
    try {
      setRun(await enrichmentApi.retryConversion(project.id, run.id));
    } catch (retryError) {
      setError(errorMessage(retryError, failed));
    } finally {
      setBusy(false);
    }
  };

  // Cargar exige el modo edición. Si no se lo tiene se lo toma antes de pedir
  // la carga, y no después: si se tomara al terminar, otra persona podría
  // tomarlo en el medio y encontrarse con el resultado cargado. El servidor lo
  // vuelve a exigir justo antes de reemplazar la ontología.
  const handleApply = async () => {
    if (!run) return;
    setBusy(true);
    setError(null);
    try {
      if (!editingLock.holdsLock && !(await editingLock.acquire())) {
        setError(
          editingLock.lockedByOther && editingLock.lockedByName
            ? t(
                `No se puede cargar: ${editingLock.lockedByName} tiene el modo edición.`,
                `It cannot be loaded: ${editingLock.lockedByName} has editing mode.`,
              )
            : t(
                "No se pudo tomar el modo edición para cargar el resultado.",
                "Editing mode could not be taken to load the result.",
              ),
        );
        return;
      }
      const started = await enrichmentApi.applyRun(project.id, run.id);
      setRun(started);
      if (started.phase === "loading") onLoadStarted(started.id);
    } catch (applyError) {
      setError(errorMessage(applyError, failed));
    } finally {
      setBusy(false);
    }
  };

  const canStartBase = canRun && configured && !running && !busy && ontology !== "";
  const canStart = canStartBase;
  // Pedir una sugerencia no necesita documentos nuevos: usa lo que acumuló la sesión.
  const canSuggest = canStartBase && usableSession !== null;
  // Sin el modo edición se puede igual, si está libre: se toma al cargar.
  const canLoad =
    canApply && !loadingResult && (editingLock.holdsLock || editingLock.canAcquire);
  const gaps = run?.summary.gaps ?? [];
  const changes = run?.changes ?? {};
  const changeRows = Object.entries(changes.added_by_type ?? {});
  const removedRows = Object.entries(changes.removed_by_type ?? {});

  return (
    <section className="en-page">
      <header className="en-header">
        <Sparkles aria-hidden="true" />
        <div>
          <h1>{t("Enriquecimiento", "Enrichment")}</h1>
          <p>
            {t(
              "Mejorá tu ontología con información del corpus de documentos del proyecto.",
              "Improve your ontology with information from the project's document corpus.",
            )}
          </p>
        </div>
      </header>

      {!configured && (
        <p className="en-banner en-banner-warning" role="alert">
          <TriangleAlert aria-hidden="true" />
          {t(
            "La API de enriquecimiento no está configurada en el servidor.",
            "The enrichment API is not configured on the server.",
          )}
        </p>
      )}
      {!canRun && (
        <p className="en-banner">
          <CircleAlert aria-hidden="true" />
          {t(
            "Tu rol en este proyecto no permite ejecutar enriquecimientos.",
            "Your role in this project does not allow running enrichments.",
          )}
        </p>
      )}
      {error && <ErrorBanner>{error}</ErrorBanner>}

      <div className="en-grid">
        {/* ---------------------------- Columna izquierda ---------------------------- */}
        <div className="en-column">
          <section className="en-card" aria-labelledby="en-ontology-title">
            <h2 id="en-ontology-title" className="en-card-title">
              {t("Ontología a enriquecer", "Ontology to enrich")}
            </h2>
            <p className="en-card-subtitle">
              {t(
                "Se envía el archivo guardado de la ontología elegida. Por defecto, la que está seleccionada en el editor.",
                "The saved file of the chosen ontology is sent. By default, the one selected in the editor.",
              )}
            </p>
            <Dropdown
              className="en-ontology-select"
              value={ontology}
              options={ontologies.map((file) => ({ value: file, label: file }))}
              onChange={setOntology}
              disabled={loading || running || busy || ontologies.length === 0}
              placeholder={t("El proyecto no tiene ontologías", "The project has no ontologies")}
              ariaLabel={t("Ontología a enriquecer", "Ontology to enrich")}
            />
          </section>

          <section className="en-card" aria-labelledby="en-corpus-title">
            <h2 id="en-corpus-title" className="en-card-title">
              {t("Corpus de documentos", "Document corpus")}
            </h2>
            <p className="en-card-subtitle">
              {t(
                "Los documentos (PDF o TXT) quedan guardados en el proyecto. Elegí cuáles usar en cada enriquecimiento; la auditoría registra cuáles se usaron.",
                "Documents (PDF or TXT) are stored in the project. Choose which ones to use in each enrichment; the audit records which ones were used.",
              )}
            </p>

            <div className="en-corpus">
              <div className="en-corpus-toolbar">
                <label className="en-check">
                  <input
                    type="checkbox"
                    checked={pageAllSelected}
                    onChange={togglePage}
                    disabled={pageDocuments.length === 0}
                  />
                  <span className="en-check-box" aria-hidden="true">
                    <Check />
                  </span>
                  <span className="en-check-label">
                    {t("Seleccionar la página", "Select this page")}
                  </span>
                </label>
                {canRun && (
                  <button
                    className="en-add-button"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                  >
                    {uploading ? (
                      <LoaderCircle className="en-spin" aria-hidden="true" />
                    ) : (
                      <Plus aria-hidden="true" />
                    )}
                    {uploading ? t("Subiendo…", "Uploading…") : t("Subir", "Upload")}
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt"
                  multiple
                  hidden
                  onChange={handleFilesChosen}
                />
              </div>

              <div className="en-corpus-search">
                <label className="en-search">
                  <Search aria-hidden="true" />
                  <input
                    type="search"
                    value={libraryQuery}
                    onChange={(event) => setLibraryQuery(event.target.value)}
                    placeholder={t("Buscar por nombre…", "Search by name…")}
                    aria-label={t("Buscar documentos por nombre", "Search documents by name")}
                  />
                </label>
                {selectedDocuments.length > 0 && (
                  <span className="en-selection">
                    {selectedDocuments.length === 1
                      ? t("1 elegido", "1 selected")
                      : t(
                          `${selectedDocuments.length} elegidos`,
                          `${selectedDocuments.length} selected`,
                        )}
                    <button
                      className="en-link-button"
                      type="button"
                      onClick={() => setSelectedDocs(new Map())}
                    >
                      {t("Quitar selección", "Clear selection")}
                    </button>
                  </span>
                )}
              </div>

              {!library && libraryLoading ? (
                <p className="en-empty">{t("Cargando…", "Loading…")}</p>
              ) : pageDocuments.length === 0 ? (
                <p className="en-empty">
                  {searchedQuery
                    ? t("Ningún documento se llama así.", "No document matches that name.")
                    : t(
                        "El proyecto todavía no tiene documentos. Subí los primeros.",
                        "The project has no documents yet. Upload the first ones.",
                      )}
                </p>
              ) : (
                <ul className={`en-file-list ${libraryLoading ? "en-file-list-loading" : ""}`.trim()}>
                  {pageDocuments.map((doc) => (
                    <li key={doc.id} className="en-file-row">
                      <label className="en-check">
                        <input
                          type="checkbox"
                          checked={selectedDocs.has(doc.id)}
                          onChange={() => toggleDocument(doc)}
                          aria-label={t(`Elegir ${doc.name}`, `Select ${doc.name}`)}
                        />
                        <span className="en-check-box" aria-hidden="true">
                          <Check />
                        </span>
                      </label>
                      <FileBadge name={doc.name} />
                      <span className="en-file-name">
                        <span title={doc.name}>{doc.name}</span>
                        {mode === "iterative" && usableSession?.corpus_files.includes(doc.name) && (
                          <em className="en-in-session">{t("ya en la sesión", "already in the session")}</em>
                        )}
                        <small className="en-file-meta">
                          {new Date(doc.uploaded_at).toLocaleDateString()}
                          {doc.uploaded_by ? ` · ${doc.uploaded_by}` : ""}
                        </small>
                      </span>
                      <span className="en-file-size">{formatSize(doc.size)}</span>
                      {canRun ? (
                        <button
                          className="en-icon-button"
                          type="button"
                          onClick={() => setDocumentToRemove(doc)}
                          disabled={uploading}
                          aria-label={t(`Borrar ${doc.name}`, `Delete ${doc.name}`)}
                          title={t("Borrar del proyecto", "Delete from the project")}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      ) : (
                        <span aria-hidden="true" />
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {library && library.total > library.page_size && (
                <div className="en-pager">
                  <small>
                    {t(
                      `${(library.page - 1) * library.page_size + 1}–${Math.min(library.page * library.page_size, library.total)} de ${library.total}`,
                      `${(library.page - 1) * library.page_size + 1}–${Math.min(library.page * library.page_size, library.total)} of ${library.total}`,
                    )}
                  </small>
                  <button
                    className="en-icon-button"
                    type="button"
                    onClick={() => setLibraryPage((page) => Math.max(page - 1, 1))}
                    disabled={libraryPage <= 1 || libraryLoading}
                    aria-label={t("Página anterior", "Previous page")}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </button>
                  <span>
                    {t(`Página ${libraryPage} de ${totalPages}`, `Page ${libraryPage} of ${totalPages}`)}
                  </span>
                  <button
                    className="en-icon-button"
                    type="button"
                    onClick={() => setLibraryPage((page) => Math.min(page + 1, totalPages))}
                    disabled={libraryPage >= totalPages || libraryLoading}
                    aria-label={t("Página siguiente", "Next page")}
                  >
                    <ChevronRight aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="en-card" aria-labelledby="en-modes-title">
            <h2 id="en-modes-title" className="en-card-title">
              {t("Modos de enriquecimiento", "Enrichment modes")}
            </h2>

            <div className="en-modes" role="radiogroup" aria-labelledby="en-modes-title">
              <label className={`en-mode ${mode === "one_shot" ? "en-mode-active" : ""}`}>
                <input
                  type="radio"
                  name="enrichment-mode"
                  checked={mode === "one_shot"}
                  onChange={() => setMode("one_shot")}
                  disabled={running || busy}
                />
                <span className="en-radio" aria-hidden="true" />
                <span className="en-mode-icon">
                  <Zap aria-hidden="true" />
                </span>
                <span className="en-mode-text">
                  <strong>{t("Rápido (one-shot)", "Quick (one-shot)")}</strong>
                  <small>
                    {t(
                      "Usa el corpus completo y la ontología elegida.",
                      "Uses the whole corpus and the chosen ontology.",
                    )}
                  </small>
                </span>
              </label>

              <label className={`en-mode ${mode === "iterative" ? "en-mode-active" : ""}`}>
                <input
                  type="radio"
                  name="enrichment-mode"
                  checked={mode === "iterative"}
                  onChange={() => setMode("iterative")}
                  disabled={running || busy}
                />
                <span className="en-radio" aria-hidden="true" />
                <span className="en-mode-icon">
                  <RefreshCw aria-hidden="true" />
                </span>
                <span className="en-mode-text">
                  <strong>{t("Iterativo (con sesión)", "Iterative (with a session)")}</strong>
                  <small>
                    {t(
                      "Entrená una sesión con el corpus y luego probá variaciones rápidas agregando documentos.",
                      "Train a session with the corpus, then try quick variations by adding documents.",
                    )}
                  </small>
                </span>
              </label>
            </div>

            <div className="en-model-info">
              <p className="en-note">
                {t(
                  "Opcional: registrá el modelo y sus parámetros para esta ejecución. Son informativos y no cambian la configuración del enriquecimiento.",
                  "Optional: record the model and its parameters for this run. These are informational and do not change enrichment settings.",
                )}
              </p>
              <label>
                {t("Modelo", "Model")}
                <input value={modelName} onChange={(event) => setModelName(event.target.value)} disabled={!canRun || running || busy} />
              </label>
              <label>
                {t("Parámetros", "Parameters")}
                <textarea value={modelParameters} onChange={(event) => setModelParameters(event.target.value)} disabled={!canRun || running || busy} rows={3} />
              </label>
            </div>

            {mode === "one_shot" && (
              <button
                className="en-start-button"
                type="button"
                onClick={() => handleStart("one_shot")}
                disabled={!canStart}
              >
                {busy && !running ? <LoaderCircle className="en-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                {t("Iniciar enriquecimiento", "Start enrichment")}
              </button>
            )}

            {mode === "iterative" && (
              <div className="en-session">
                {latestSession?.status === "training" && (
                  <p className="en-note">
                    {t(
                      "La sesión se está entrenando. Cuando termine vas a poder pedir sugerencias.",
                      "The session is training. When it finishes you will be able to ask for suggestions.",
                    )}
                  </p>
                )}

                {latestSession?.status === "ready" && latestSession.stale && (
                  <p className="en-note en-note-warning">
                    {t("La ontología", "The ontology")} <strong>{ontology}</strong>{" "}
                    {t(
                      "cambió desde que se entrenó la última sesión, así que ya no sirve: lo que la API acumuló parte de un estado que no existe más. Entrená una nueva.",
                      "changed since the last session was trained, so that session is no longer usable: what the API accumulated starts from a state that no longer exists. Train a new one.",
                    )}
                  </p>
                )}

                {usableSession ? (
                  <>
                    <p className="en-note">
                      <strong>{t("Sesión lista", "Session ready")}</strong> {t("para", "for")}{" "}
                      <em>{ontology}</em>: {usableSession.corpus_files.length}{" "}
                      {usableSession.corpus_files.length === 1
                        ? t("documento entrenado", "trained document")
                        : t("documentos entrenados", "trained documents")}
                      .{" "}
                      {t(
                        "Los documentos seleccionados arriba se suman a la sesión al entrenar, o solo a esa propuesta al sugerir.",
                        "The documents selected above are added to the session when training, or only to that proposal when suggesting.",
                      )}
                    </p>
                    <button
                      className="en-start-button"
                      type="button"
                      onClick={() => handleStart("suggest")}
                      disabled={!canSuggest}
                    >
                      {busy && !running ? <LoaderCircle className="en-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                      {selectedDocuments.length > 0
                        ? t(
                            `Sugerir (con ${selectedDocuments.length} ${selectedDocuments.length === 1 ? "documento extra" : "documentos extra"})`,
                            `Suggest (with ${selectedDocuments.length} extra ${selectedDocuments.length === 1 ? "document" : "documents"})`,
                          )
                        : t("Sugerir", "Suggest")}
                    </button>
                    <div className="en-session-secondary">
                      <button
                        className="en-link-button"
                        type="button"
                        onClick={() => handleStart("train_add")}
                        disabled={!canStart}
                      >
                        {t("Agregar los seleccionados a la sesión", "Add the selected ones to the session")}
                      </button>
                      <button
                        className="en-link-button"
                        type="button"
                        onClick={() => setForceNewSession(true)}
                        disabled={running || busy}
                      >
                        {t("Empezar una sesión nueva", "Start a new session")}
                      </button>
                    </div>
                  </>
                ) : (
                  latestSession?.status !== "training" && (
                    <>
                      {!latestSession && (
                        <p className="en-note">
                          {t("Todavía no hay una sesión para", "There is no session yet for")}{" "}
                          <em>{ontology || t("esta ontología", "this ontology")}</em>.{" "}
                          {t(
                            "Entrenala con los documentos seleccionados.",
                            "Train it with the selected documents.",
                          )}
                        </p>
                      )}
                      <button
                        className="en-start-button"
                        type="button"
                        onClick={() => handleStart("train_new")}
                        disabled={!canStart}
                      >
                        {busy && !running ? <LoaderCircle className="en-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                        {t("Entrenar sesión", "Train session")}
                      </button>
                    </>
                  )
                )}
              </div>
            )}
          </section>
        </div>

        {/* ----------------------------- Columna derecha ----------------------------- */}
        <div className="en-column">
          <section className="en-card en-result" aria-labelledby="en-result-title">
            <h2 id="en-result-title" className="en-card-title">
              {t("Resultado", "Result")}
            </h2>

            {loading ? (
              <p className="en-empty">{t("Cargando…", "Loading…")}</p>
            ) : !run ? (
              <p className="en-empty">
                {t(
                  "Todavía no hay enriquecimientos en este proyecto. Elegí una ontología y un corpus, e iniciá uno.",
                  "There are no enrichments in this project yet. Choose an ontology and a corpus, and start one.",
                )}
              </p>
            ) : (
              <>
                <p className="en-run-meta">
                  {runLabel(run.mode, t)} #{run.id} · {run.ontology_file} · {run.corpus_files.length}{" "}
                  {run.corpus_files.length === 1 ? t("documento", "document") : t("documentos", "documents")}
                  {run.started_by ? ` · ${run.started_by}` : ""}
                </p>
                {(run.model_name || run.model_parameters) && (
                  <div className="en-run-model">
                    {run.model_name && <p><strong>{t("Modelo", "Model")}:</strong> {run.model_name}</p>}
                    {run.model_parameters && <p><strong>{t("Parámetros", "Parameters")}:</strong> {run.model_parameters}</p>}
                  </div>
                )}

                {run.status === "running" && (
                  <div className="en-success en-running">
                    <span className="en-success-icon" aria-hidden="true">
                      <LoaderCircle className="en-spin" />
                    </span>
                    <div>
                      <strong>
                        {run.phase === "dispatching"
                          ? t("Preparando el envío…", "Preparing the upload…")
                          : run.phase === "finishing"
                            ? t("Preparando el resultado…", "Preparing the result…")
                            : t("Enriqueciendo…", "Enriching…")}
                      </strong>
                      <p>{run.progress || t("Esperando a la API.", "Waiting for the API.")}</p>
                      {run.phase !== "" && (
                        <p className="en-note">
                          {t(
                            "Con ontologías grandes este paso puede tardar unos minutos. Podés cerrar la pestaña: la corrida sigue en el servidor.",
                            "With large ontologies this step can take a few minutes. You can close the tab: the run keeps going on the server.",
                          )}
                        </p>
                      )}
                      {run.phase === "" &&
                        (run.timing && Object.keys(run.timing).length > 0 ? (
                          <RunEstimate timing={run.timing} />
                        ) : (
                          <p className="en-note">
                            {t(
                              "La API trabaja por su cuenta (una pasada completa tarda unos 12 minutos).",
                              "The API works on its own (a full pass takes about 12 minutes).",
                            )}
                          </p>
                        ))}
                      {run.poll_error && <p className="en-warn-text">{run.poll_error}</p>}
                    </div>
                  </div>
                )}

                {run.status === "failed" && (
                  <div className="en-success en-failed">
                    <span className="en-success-icon" aria-hidden="true">
                      <CircleAlert />
                    </span>
                    <div>
                      <strong>{t("El enriquecimiento falló", "The enrichment failed")}</strong>
                      <p>{run.error || t("La API no dio un motivo.", "The API gave no reason.")}</p>
                      {run.can_retry_conversion && (
                        <div className="en-apply">
                          <button
                            className="en-start-button"
                            type="button"
                            onClick={handleRetryConversion}
                            disabled={!canRun || busy}
                          >
                            {busy ? <LoaderCircle className="en-spin" aria-hidden="true" /> : null}
                            {t("Reintentar la conversión", "Retry the conversion")}
                          </button>
                          <small>
                            {t(
                              "La API ya entregó el resultado y está guardado: si se arregló lo que impedía convertirlo (el gateway Java), se recupera sin volver a llamarla.",
                              "The API already delivered the result and it is stored: once whatever prevented the conversion (the Java gateway) is fixed, it is recovered without calling the API again.",
                            )}
                          </small>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {run.status === "done" && (
                  <div className="en-success">
                    <span className="en-success-icon" aria-hidden="true">
                      <Check />
                    </span>
                    <div>
                      <strong>{t("Sesión entrenada", "Session trained")}</strong>
                      <p>
                        {run.summary.documents != null
                          ? t(
                              `Entraron ${run.summary.documents} documentos. `,
                              `${run.summary.documents} documents went in. `,
                            )
                          : ""}
                        {t(
                          "Ya podés pedir sugerencias sobre la sesión.",
                          "You can now ask for suggestions on the session.",
                        )}
                        {run.summary.stopped_at &&
                          t(
                            ` La corrida se cortó en: ${run.summary.stopped_at}.`,
                            ` The run stopped at: ${run.summary.stopped_at}.`,
                          )}
                      </p>
                    </div>
                  </div>
                )}

                {(run.status === "ready" ||
                  run.status === "applied" ||
                  run.status === "saved" ||
                  run.status === "discarded") && (
                  <>
                    <div className="en-success">
                      <span className="en-success-icon" aria-hidden="true">
                        <Check />
                      </span>
                      <div>
                        <strong>
                          {run.status === "applied"
                            ? t("Resultado cargado en el editor", "Result loaded in the editor")
                            : run.status === "saved"
                              ? t(
                                  `Guardado${run.saved_commit ? ` como ${run.saved_commit}` : ""}`,
                                  `Saved${run.saved_commit ? ` as ${run.saved_commit}` : ""}`,
                                )
                              : run.status === "discarded"
                                ? t("Lo cargado se descartó", "What was loaded was discarded")
                                : t("Enriquecimiento completado", "Enrichment completed")}
                        </strong>
                        <p>
                          {run.summary.minted_classes != null
                            ? t(
                                `La API agregó ${run.summary.minted_classes} clases (de ${run.summary.classes_in_the_initial ?? "?"} a ${run.summary.classes ?? "?"}).`,
                                `The API added ${run.summary.minted_classes} classes (from ${run.summary.classes_in_the_initial ?? "?"} to ${run.summary.classes ?? "?"}).`,
                              )
                            : t("La API terminó.", "The API finished.")}
                          {run.summary.enriched === false &&
                            t(
                              " No cambió el estado lógico de la ontología.",
                              " The logical state of the ontology did not change.",
                            )}
                          {run.summary.stopped_at &&
                            t(
                              ` La corrida se cortó en: ${run.summary.stopped_at}.`,
                              ` The run stopped at: ${run.summary.stopped_at}.`,
                            )}
                        </p>
                      </div>
                    </div>

                    {(run.status === "saved" || run.status === "discarded") &&
                      run.review.suggested !== undefined && (
                        <p className="en-note">
                          {t(
                            `De ${run.review.suggested} sugerencias de la API se aceptaron`,
                            `Of ${run.review.suggested} suggestions from the API,`,
                          )}{" "}
                          <strong>{run.review.accepted ?? 0}</strong>{" "}
                          {t("y se rechazaron", "were accepted and")}{" "}
                          <strong>{run.review.rejected ?? 0}</strong>
                          {t("", " rejected")}
                          {run.review.user_changes
                            ? t(
                                `, más ${run.review.user_changes} cambios hechos a mano`,
                                `, plus ${run.review.user_changes} changes made by hand`,
                              )
                            : ""}
                          .{" "}
                          {t(
                            "La auditoría registra cuáles vinieron de la API.",
                            "The audit records which ones came from the API.",
                          )}
                        </p>
                      )}

                    {(run.status === "ready" || run.status === "discarded") && loadingResult && (
                      <div className="en-success en-running">
                        <span className="en-success-icon" aria-hidden="true">
                          <LoaderCircle className="en-spin" />
                        </span>
                        <div>
                          <strong>{t("Cargando en el editor…", "Loading into the editor…")}</strong>
                          <p>{run.progress || t("Preparando la carga.", "Preparing the load.")}</p>
                          <p className="en-note">
                            {t(
                              "Con ontologías grandes tarda unos minutos. Podés seguir en otra pestaña del proyecto: cuando termine te avisamos, y si seguís acá te llevamos al editor. No edites la ontología mientras tanto: la carga se cancelaría para no pisar esos cambios.",
                              "With large ontologies it takes a few minutes. You can move to another tab of the project: you will be notified when it ends, and if you stay here you will be taken to the editor. Do not edit the ontology meanwhile: the load would be cancelled so as not to overwrite those changes.",
                            )}
                          </p>
                        </div>
                      </div>
                    )}

                    {(run.status === "ready" || run.status === "discarded") && !loadingResult && (
                      <div className="en-apply">
                        {run.load_error && (
                          <p className="en-warn-text" role="alert">
                            {t("No se pudo cargar:", "It could not be loaded:")} {run.load_error}
                          </p>
                        )}
                        <button
                          className="en-start-button"
                          type="button"
                          onClick={handleApply}
                          disabled={!canLoad || busy}
                        >
                          {busy ? <LoaderCircle className="en-spin" aria-hidden="true" /> : null}
                          {run.status === "discarded"
                            ? t("Volver a cargar en el editor", "Load in the editor again")
                            : t("Cargar en el editor", "Load in the editor")}
                        </button>
                        <small>
                          {!canApply
                            ? t(
                                "Tu rol no permite modificar la ontología: pedile a alguien con permiso de edición que cargue el resultado.",
                                "Your role cannot modify the ontology: ask someone with edit permission to load the result.",
                              )
                            : editingLock.lockedByOther
                              ? t(
                                  `${editingLock.lockedByName ?? "Otra persona"} tiene el modo edición: hasta que lo suelte no se puede cargar.`,
                                  `${editingLock.lockedByName ?? "Someone else"} has editing mode: it cannot be loaded until they leave it.`,
                                )
                              : !editingLock.holdsLock && !editingLock.canAcquire
                                ? t(
                                    "Ahora no se puede tomar el modo edición (por ejemplo, hay un cierre de versión esperando aprobación).",
                                    "Editing mode cannot be taken right now (for example, a version close is waiting for approval).",
                                  )
                                : !editingLock.holdsLock
                                  ? t(
                                      "Reemplaza la ontología cargada por el resultado, y para eso toma el modo edición. No se guarda hasta que lo hagas en el editor.",
                                      "Replaces the loaded ontology with the result, taking editing mode to do so. Nothing is saved until you save it in the editor.",
                                    )
                                  : t(
                                      "Reemplaza la ontología cargada por el resultado. No se guarda hasta que lo hagas en el editor.",
                                      "Replaces the loaded ontology with the result. Nothing is saved until you save it in the editor.",
                                    )}
                        </small>
                      </div>
                    )}

                    {run.status === "applied" && (
                      <div className="en-apply">
                        <p className="en-note">
                          {t("Los cambios están", "The changes are")}{" "}
                          <strong>{t("sin guardar", "unsaved")}</strong>.{" "}
                          {t("En el editor, el panel", "In the editor, the")}{" "}
                          <em>{t("Cambios sugeridos por la API", "Changes suggested by the API")}</em>{" "}
                          {t(
                            "muestra cada sugerencia: podés rechazar las que no quieras (o todas) antes de guardar. Lo que guardes queda en la auditoría marcado como sugerido por la API.",
                            "panel shows each suggestion: you can reject the ones you do not want (or all of them) before saving. What you save is recorded in the audit as suggested by the API.",
                          )}
                        </p>
                        <button className="en-start-button" type="button" onClick={onOpenEditor}>
                          {t("Abrir en el editor", "Open in the editor")}
                        </button>
                      </div>
                    )}

                    {(run.summary.warnings ?? []).length > 0 && (
                      <ul className="en-warnings">
                        {(run.summary.warnings ?? []).map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </>
            )}
          </section>

          {run &&
            (run.status === "ready" ||
              run.status === "applied" ||
              run.status === "saved" ||
              run.status === "discarded" ||
              run.status === "done") && (
            <section className="en-card" aria-labelledby="en-gaps-title">
              <h2 id="en-gaps-title" className="en-card-title en-card-title-icon">
                <TriangleAlert aria-hidden="true" />
                {t("Gaps detectados", "Detected gaps")}
              </h2>
              {gaps.length === 0 ? (
                <p className="en-empty">
                  {t("La API no declaró huecos en esta corrida.", "The API reported no gaps in this run.")}
                </p>
              ) : (
                <>
                <ul className="en-gaps">
                  {gaps.map((gap) => (
                    <li
                      key={gap.kind}
                      className={`en-gap en-gap-${gapTone(gap.kind)}`}
                      title={[gap.detail, ...(gap.findings ?? [])].join("\n")}
                    >
                      <span className="en-gap-label">
                        <i aria-hidden="true" />
                        {gap.kind}
                      </span>
                      <strong>{gap.count}</strong>
                    </li>
                  ))}
                </ul>
                {/* Qué disparó cada hueco, cuando la API lo dice (por ejemplo,
                    las candidatas que rechazó la cadena de validación). */}
                {gaps.some((gap) => (gap.findings ?? []).length > 0) && (
                  <ul className="en-findings">
                    {gaps.flatMap((gap) =>
                      (gap.findings ?? []).map((finding, index) => (
                        <li key={`${gap.kind}-${index}`}>
                          <strong>{gap.kind}</strong> {finding}
                        </li>
                      )),
                    )}
                  </ul>
                )}
                </>
              )}
            </section>
          )}

          {(run?.status === "applied" || run?.status === "saved") && (
            <section className="en-card" aria-labelledby="en-changes-title">
              <h2 id="en-changes-title" className="en-card-title en-card-title-icon">
                <FileText aria-hidden="true" />
                {t("Cambios hechos por la API", "Changes made by the API")}
              </h2>
              {changes.added_total === undefined ? (
                <p className="en-empty">
                  {t("No se pudo calcular el detalle de los cambios.", "The change details could not be computed.")}
                </p>
              ) : (
                <>
                  <p className="en-card-subtitle">
                    {t(
                      `Contra la ontología original: la API sugirió agregar ${changes.added_total} axiomas y quitar ${changes.removed_total}.`,
                      `Against the original ontology: the API suggested adding ${changes.added_total} axioms and removing ${changes.removed_total}.`,
                    )}
                    {run?.status === "applied" &&
                      t(" Revisalos uno por uno en el editor.", " Review them one by one in the editor.")}
                  </p>
                  <ul className="en-gaps">
                    {changeRows.map(([type, count]) => (
                      <li key={type} className="en-gap en-gap-green">
                        <span className="en-gap-label">
                          <i aria-hidden="true" />
                          {type}
                        </span>
                        <strong>+{count}</strong>
                      </li>
                    ))}
                    {removedRows.map(([type, count]) => (
                      <li key={`removed-${type}`} className="en-gap en-gap-red">
                        <span className="en-gap-label">
                          <i aria-hidden="true" />
                          {type}
                        </span>
                        <strong>−{count}</strong>
                      </li>
                    ))}
                  </ul>
                  {changes.truncated && (
                    <p className="en-empty">
                      {t(
                        "El detalle por tipo cuenta solo los primeros axiomas.",
                        "The breakdown by type counts only the first axioms.",
                      )}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>

      {documentToRemove && (
        <ConfirmDialog
          danger
          title={t("Borrar documento", "Delete document")}
          confirmLabel={t("Borrar", "Delete")}
          onCancel={() => setDocumentToRemove(null)}
          onConfirm={() => void removeDocument(documentToRemove)}
        >
          <p>
            {t(
              `¿Borrar "${documentToRemove.name}" de los documentos del proyecto? Las corridas que ya lo usaron no cambian.`,
              `Delete "${documentToRemove.name}" from the project's documents? Runs that already used it do not change.`,
            )}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
