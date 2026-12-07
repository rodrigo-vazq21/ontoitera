/**
 * El enriquecimiento de ontologías con la API de onto-pipeline.
 *
 * El navegador solo le habla a Django: la clave de la API vive en el servidor.
 * Una corrida dura minutos, así que se la consulta hasta que termina (ver
 * `OntologyEnrichment`) y recién después se carga en el editor.
 */
import { requestJson, writeFormData, writeJson } from "./editorApi";


/** `running` en curso · `ready` con resultado, sin cargar · `applied` cargado en
 * el editor (sin guardar hasta que se guarde allá) · `saved` lo cargado se
 * guardó · `discarded` lo cargado se descartó o se rechazó entero · `done`
 * terminó sin ontología que cargar (entrenar una sesión) · `failed`. */
export type RunStatus =
  | "running"
  | "ready"
  | "applied"
  | "saved"
  | "discarded"
  | "done"
  | "failed";

/** Qué se está haciendo del lado del servidor: preparar y subir el envío, o
 * bajar y convertir el resultado, mientras la corrida está en curso; o cargar el
 * resultado en el editor (`loading`), con la corrida ya terminada. Vacío
 * mientras se espera a la API, o sin nada en marcha. */
export type RunPhase = "" | "dispatching" | "finishing" | "loading";

/** Cómo quedó la revisión de las sugerencias al guardar. */
export type RunReview = {
  suggested?: number;
  accepted?: number;
  rejected?: number;
  user_changes?: number;
};

/** `one_shot` una pasada completa · `train` acumula corpus en una sesión ·
 * `suggest` propone una ontología sobre lo que acumuló la sesión. */
export type RunMode = "one_shot" | "train" | "suggest";

/** Una sesión del modo iterativo. `stale`: la ontología del proyecto cambió desde
 * que se la entrenó, así que ya no se puede sugerir sobre ella. */
export type EnrichmentSession = {
  id: number;
  status: "training" | "ready" | "failed";
  ontology_file: string;
  corpus_files: string[];
  created_at: string;
  stale: boolean;
};

/** Algo que la corrida no resolvió. `findings`: qué lo disparó, un renglón por
 * hallazgo, cuando la API lo informa (por ejemplo, en `validation chain`). */
export type Gap = { kind: string; count: number; detail: string; findings?: string[] };

/** Lo que la API dice de cuánto lleva y cuánto le falta a un job que corre
 * (`JobOut.timing`). Las estimaciones son `null` mientras no tiene con qué. */
export type RunTiming = {
  elapsed_s?: number;
  stage?: {
    name: string;
    units_total: number;
    units_done: number;
    units_cached: number;
    units_failed: number;
    units_pending: number;
    remaining_s?: number | null;
    remaining_pct?: number | null;
    rate?: string;
  } | null;
  job?: {
    remaining_s?: number | null;
    remaining_pct?: number | null;
    basis?: string;
  };
};

/** Lo que dijo la API de su resultado. Vacío mientras la corrida no termina. */
export type RunSummary = {
  enriched?: boolean | null;
  stopped_at?: string;
  gaps?: Gap[];
  warnings?: string[];
  classes?: number | null;
  classes_in_the_initial?: number | null;
  minted_classes?: number | null;
  tbox_triples?: number | null;
  abox_quads?: number | null;
  /** Cuántos documentos entraron (entrenamientos). */
  documents?: number | null;
};

/** Lo que cambió en la ontología al cargar el resultado, contra el último
 * guardado. Todo lo que figura acá lo hizo la API. Vacío si no se pudo calcular. */
export type RunChanges = {
  added_total?: number;
  removed_total?: number;
  added_by_type?: Record<string, number>;
  removed_by_type?: Record<string, number>;
  truncated?: boolean;
};

export type EnrichmentRun = {
  id: number;
  status: RunStatus;
  mode: RunMode;
  session_id: number | null;
  ontology_file: string;
  corpus_files: string[];
  model_name: string;
  model_parameters: string;
  progress: string;
  error: string;
  started_by: string | null;
  created_at: string;
  finished_at: string | null;
  applied_at: string | null;
  summary: RunSummary;
  changes: RunChanges;
  phase: RunPhase;
  /** Por qué no salió el último intento de cargarla en el editor. La corrida
   * no falló: su resultado se puede volver a cargar. */
  load_error?: string;
  /** Solo mientras corre en la API: tiempo transcurrido y estimación. */
  timing: RunTiming;
  review: RunReview;
  /** La etiqueta (v0.x) del guardado que incluyó lo cargado. */
  saved_commit: string | null;
  /** Falló al convertir el resultado de la API, que sigue guardado: se puede
   * volver a convertir sin otra corrida. */
  can_retry_conversion: boolean;
  /** La API no contestó en esta consulta; la corrida sigue como estaba. */
  poll_error?: string;
};

function path(projectId: number, suffix = "") {
  return `/api/enrichment/${projectId}/runs/${suffix}`;
}

/** Las últimas corridas del proyecto y si el servidor tiene configurada la API. */
export function fetchRuns(projectId: number) {
  return requestJson<{
    configured: boolean;
    runs: EnrichmentRun[];
    sessions: EnrichmentSession[];
  }>(path(projectId));
}

/** Una corrida. Si sigue en curso, el backend le pregunta a la API cómo va. */
export async function fetchRun(projectId: number, runId: number) {
  const data = await requestJson<{ run: EnrichmentRun }>(path(projectId, `${runId}/`));
  return data.run;
}

export type StartRunParams = {
  mode: RunMode;
  /** La ontología del proyecto: para el modo rápido y para crear una sesión. */
  ontology?: string;
  /** La sesión: para acumular sobre una existente o para sugerir. */
  session?: number;
  /** Los documentos de la biblioteca del proyecto (ids). Opcional al sugerir. */
  documents: number[];
  model_name?: string;
  model_parameters?: string;
};

/** Empieza una corrida del modo pedido. */
export async function startRun(projectId: number, params: StartRunParams) {
  const form = new FormData();
  form.append("mode", params.mode);
  if (params.ontology) form.append("ontology", params.ontology);
  if (params.session !== undefined) form.append("session", String(params.session));
  if (params.model_name) form.append("model_name", params.model_name);
  if (params.model_parameters) form.append("model_parameters", params.model_parameters);
  params.documents.forEach((id) => form.append("documents", String(id)));
  const data = await writeFormData<{ run: EnrichmentRun }>(path(projectId), form);
  return data.run;
}

/** Vuelve a convertir el resultado de una corrida que falló al convertirlo.
 * La corrida vuelve a quedar en curso mientras tanto. */
export async function retryConversion(projectId: number, runId: number) {
  const data = await writeJson<{ ok: true; run: EnrichmentRun }>(
    path(projectId, `${runId}/retry-conversion/`),
    "POST",
  );
  return data.run;
}

/** Empieza a cargar el resultado como la ontología actual del editor. No guarda.
 * Vuelve enseguida con la corrida en la fase `loading`: lo que tarda sigue en el
 * servidor, y se consulta con `fetchRun` hasta que termina. Exige tener el modo
 * edición. */
export async function applyRun(projectId: number, runId: number) {
  const data = await writeJson<{ ok: true; run: EnrichmentRun }>(
    path(projectId, `${runId}/apply/`),
    "POST",
  );
  return data.run;
}
/** Una sugerencia de la API, cargada en el editor. `accepted`: sigue en la
 * ontología como la propuso la API; `rejected`: la persona la deshizo. */
export type ReviewItem = {
  id: number;
  /** `added`: la API agregó el axioma (o el prefijo) · `removed`: lo quitó ·
   * `modified`: solo prefijos, la API cambió a dónde apunta. */
  kind: "added" | "removed" | "modified";
  entity_type: string;
  entity_name: string;
  axiom_type: string;
  manchester: string;
  state: "accepted" | "rejected";
  /** Solo en los prefijos del documento, que no son axiomas. `before` es null
   * si el prefijo no estaba y `after`, si la API lo quitó. */
  prefix?: PrefixChange;
};

/** Un prefijo que cambió la API: su nombre (con los dos puntos) y a dónde
 * apuntaba antes y después. */
export type PrefixChange = { name: string; before: string | null; after: string | null };

export type Review = {
  run: EnrichmentRun;
  /** False si no se pudo calcular el detalle al cargar el resultado. */
  available: boolean;
  items: ReviewItem[];
  /** Entidades nuevas propuestas por la API (IRI -> tipo), para marcarlas. */
  entities: Record<string, string>;
  counts: { total?: number; accepted?: number; rejected?: number };
};

function reviewPath(projectId: number) {
  return `/api/enrichment/${projectId}/review/`;
}

/** Si hay sugerencias de la API cargadas sin guardar (la corrida), sin calcular
 * su estado: contesta en el acto aunque la ontología sea grande. */
export async function fetchPendingReview(projectId: number) {
  const data = await requestJson<{ pending: EnrichmentRun | null }>(
    `${reviewPath(projectId)}?summary=1`,
  );
  return data.pending;
}

/** Lo que sugirió la API y está cargado en el editor sin guardar, o null. */
export async function fetchReview(projectId: number) {
  const data = await requestJson<{ review: Review | null }>(reviewPath(projectId));
  return data.review;
}

/** Rechaza o vuelve a aceptar sugerencias (o todas, con `"all"`). `failed`: las
 * que quedaron como estaban porque el gateway no pudo leer su axioma. */
export async function reviewAction(
  projectId: number,
  action: "reject" | "accept",
  ids: number[] | "all",
) {
  return writeJson<{ changed: number; failed?: number; review: Review | null }>(reviewPath(projectId), "POST", {
    action,
    ids,
  });
}

// ---------------------------------------------------------------------------
// Biblioteca de documentos del proyecto
// ---------------------------------------------------------------------------

/** Un documento del corpus del proyecto: se sube una vez y se elige en cada
 * corrida. */
export type CorpusDocument = {
  id: number;
  name: string;
  size: number;
  uploaded_by: string | null;
  uploaded_at: string;
};

export type DocumentPage = {
  documents: CorpusDocument[];
  total: number;
  page: number;
  page_size: number;
};

function documentsPath(projectId: number, suffix = "") {
  return `/api/enrichment/${projectId}/documents/${suffix}`;
}

/** Una página de la biblioteca, filtrada por nombre. */
export function fetchDocuments(
  projectId: number,
  query: { q?: string; page?: number; pageSize?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("page_size", String(query.pageSize));
  const qs = params.toString();
  return requestJson<DocumentPage>(`${documentsPath(projectId)}${qs ? `?${qs}` : ""}`);
}

/** Suma documentos a la biblioteca. Uno que ya estaba igual no se duplica. */
export async function uploadDocuments(projectId: number, files: File[]) {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));
  const data = await writeFormData<{ documents: CorpusDocument[] }>(documentsPath(projectId), form);
  return data.documents;
}

/** Borra un documento de la biblioteca. Las corridas que lo usaron no cambian. */
export async function deleteDocument(projectId: number, documentId: number) {
  await writeJson<{ ok: true }>(documentsPath(projectId, `${documentId}/`), "DELETE");
}
