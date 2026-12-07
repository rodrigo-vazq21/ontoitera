/**
 * Las métricas de calidad de una ontología, y las versiones sobre las que se
 * miden.
 *
 * Mismo criterio de sesión y CSRF que `auth/api/authApi.ts`, donde está
 * explicado.
 */
import { csrfFailureMessage, failureMessage, serverFailureMessage, fetchServer } from "../../api/serverErrors";

const API_BASE_URL = import.meta.env.VITE_API_URL || "";

/** Lee una cookie del navegador.
 *
 * Args:
 *   name: nombre de la cookie.
 *
 * Returns:
 *   Su valor ya decodificado, o cadena vacía si no está.
 */
function getCookie(name: string) {
  const cookie = document.cookie.split("; ").find((row) => row.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.split("=")[1]) : "";
}

/** El token CSRF de esta sesión. Ver `auth/api/authApi.ts`.
 *
 * Returns:
 *   El token.
 *
 * Throws:
 *   Error si el backend no responde.
 */
async function ensureCsrfToken() {
  const response = await fetchServer(`${API_BASE_URL}/api/auth/csrf/`, {
    credentials: "include",
  });
  if (!response.ok) throw new Error(await csrfFailureMessage(response));
  const data = (await response.json()) as { csrfToken: string };
  return data.csrfToken || getCookie("csrftoken");
}

/** Hace un pedido y devuelve su JSON, convirtiendo los errores en excepciones.
 *
 * Args:
 *   path: ruta relativa al backend.
 *   options: lo que acepta `fetch`.
 *
 * Returns:
 *   El cuerpo ya parseado.
 *
 * Throws:
 *   Error con el mensaje del backend si la respuesta no fue exitosa.
 */
async function requestJson<T>(path: string, options: RequestInit = {}) {
  const response = await fetchServer(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(failureMessage(data, response.status));
  }
  return data as T;
}

/** Una iteración del proyecto, con el estado de su cierre.
 *
 * Vive acá y no en `versioningApi` porque la pantalla de calidad es la que más
 * la usa; el resto la importa de este módulo.
 */
export type ProjectVersion = {
  id: number;
  project_id: number;
  number: number;
  label: string;
  version_description: string;
  start_date: string;
  finish_date: string | null;
  finish_request_user_id: number | null;
  finish_approver_id: number | null;
  finish_approver: string | null;
  is_finished: boolean;
  is_pending_approval: boolean;
  is_editable: boolean;
};

/** Una característica de calidad del marco, con las métricas que la componen. */
export type QualityCharacteristic = {
  code: string;
  name: string;
  score: number | null;
  status: "evaluated" | "not_evaluated";
  metrics_used: string[];
};

/** Una métrica medida, con la fórmula y los operandos que la produjeron.
 *
 * El detalle del cálculo viaja a propósito: una métrica que no se puede auditar
 * no le sirve a nadie para decidir qué corregir.
 */
export type QualityMetric = {
  framework: "OQUARE" | "ONTOQA";
  code: string;
  name: string;
  raw_value: number;
  score: number | null;
  unit: string;
  formula: string;
  operands: Record<string, number>;
  interpretation: string;
};

/** Un problema concreto detectado en la ontología, con su gravedad. */
export type QualityFinding = {
  code: string;
  severity: "critical" | "important" | "minor";
  count: number;
  description: string;
  recommendation: string;
  evidence: Record<string, number>;
};

/** El resultado completo de medir una ontología: métricas y hallazgos. */
export type QualityEvaluation = {
  status: "completed";
  scope: "explicit_axioms";
  project_version_id: number;
  ontology_file: string;
  ontology_iri: string;
  overall_score: number | null;
  base_measurements: Record<string, number>;
  characteristics: QualityCharacteristic[];
  metrics: QualityMetric[];
  findings_summary: Record<"critical" | "important" | "minor", number>;
  findings: QualityFinding[];
};

/** Las versiones de un proyecto.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   La lista de versiones.
 */
export async function fetchProjectVersions(projectId: number) {
  const data = await requestJson<{ versions: ProjectVersion[] }>(
    `/api/versioning/projects/${projectId}/versions/`,
  );
  return data.versions;
}

/** Evaluacion persistida de una version: la de su ultimo commit. */
export type StoredEvaluation = {
  id: number;
  project_version_id: number;
  version_label: string;
  version_number: number;
  status: "COMPLETED" | "FAILED";
  error: string;
  overall_score: number | null;
  calculator_version: string;
  created_at: string;
  ontology_file: string;
  commit_label: string | null;
  commit_hash: string | null;
  /** Null cuando la medicion fallo. */
  evaluation: QualityEvaluation | null;
};

/** La medición guardada de una versión: la de su último commit.
 *
 * No usa `requestJson` porque necesita distinguir el 404, que acá no es un
 * error sino el caso normal de una versión que todavía no tiene commits.
 *
 * Args:
 *   versionId: la versión.
 *
 * Returns:
 *   La evaluación, o null si esa versión todavía no tiene ninguna.
 *
 * Throws:
 *   Error si el backend falla por cualquier otro motivo.
 */
export async function fetchVersionEvaluation(versionId: number) {
  const response = await fetchServer(
    `${API_BASE_URL}/api/quality/versions/${versionId}/evaluation/`,
    { credentials: "include" },
  );
  // 404 es el caso normal de una version sin commits todavia.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(serverFailureMessage(response.status));
  return (await response.json()) as StoredEvaluation;
}

/** Las mediciones de todas las versiones del proyecto.
 *
 * Es lo que permite ver si la calidad mejora o empeora con el tiempo.
 *
 * Args:
 *   projectId: el proyecto.
 *
 * Returns:
 *   Una evaluación por versión que tenga.
 */
export async function fetchProjectEvaluations(projectId: number) {
  const data = await requestJson<{ evaluations: StoredEvaluation[] }>(
    `/api/quality/projects/${projectId}/evaluations/`,
  );
  return data.evaluations;
}

/** Vuelve a medir la calidad, ahora mismo.
 *
 * El guardado ya mide solo; esto es para pedirlo a mano, por ejemplo después de
 * una medición que falló.
 *
 * Args:
 *   versionId: la versión a medir.
 *   ontologyFile: cuál de sus ontologías.
 *
 * Returns:
 *   La evaluación recién calculada.
 *
 * Throws:
 *   Error si el gateway no puede abrir la ontología.
 */
export async function evaluateOntologyQuality(versionId: number, ontologyFile: string) {
  const csrfToken = await ensureCsrfToken();
  return requestJson<QualityEvaluation>(`/api/quality/versions/${versionId}/evaluate/`, {
    method: "POST",
    headers: { "X-CSRFToken": csrfToken },
    body: JSON.stringify({ ontology_file: ontologyFile }),
  });
}

