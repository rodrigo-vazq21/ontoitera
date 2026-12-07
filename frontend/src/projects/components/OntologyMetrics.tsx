import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Boxes,
  Braces,
  CheckCircle2,
  CircleGauge,
  FileCode2,
  GitBranch,
  Layers3,
  Network,
  RefreshCw,
  Tags,
  UsersRound,
} from "lucide-react";
import { OntologySpinner } from "../../components/OntologySpinner";

import { englishError } from "../../api/serverErrors";
import type { Project } from "../api/projectsApi";
import { Dropdown } from "../../components/Dropdown";
import { ErrorBanner } from "../../components/ErrorBanner";
import { fetchOntologyFiles } from "../api/editorApi";
import { usePulse } from "../hooks/useProjectPulse";
import {
  evaluateOntologyQuality,
  fetchProjectVersions,
  fetchVersionEvaluation,
} from "../api/qualityApi";
import { useLanguage } from "../../i18n/LanguageContext";
import type { Language } from "../../i18n/LanguageContext";
import type {
  ProjectVersion,
  QualityCharacteristic,
  QualityEvaluation,
  QualityMetric,
  StoredEvaluation,
} from "../api/qualityApi";

/** Cuanto se ve el aviso de que las métricas se actualizaron solas. */
const SAVED_NOTICE_MS = 4000;

/** Con qué color se muestra un puntaje. */
type Tone = "good" | "warning" | "bad" | "neutral";

/** Qué color le corresponde a un puntaje.
 *
 * Args:
 *   score: el puntaje, o null si no se pudo medir.
 *
 * Returns:
 *   El tono a usar. `neutral` cuando no hay puntaje.
 */
function scoreTone(score: number | null): Tone {
  if (score === null) return "neutral";
  if (score >= 4) return "good";
  if (score >= 3) return "warning";
  return "bad";
}

/** Qué dice un puntaje, en palabras.
 *
 * Un número solo no le dice nada a quien no conoce la escala.
 *
 * Args:
 *   score: el puntaje, o null si no se pudo medir.
 *
 * Returns:
 *   La calificación en texto.
 */
function scoreLabel(score: number | null, language: Language) {
  if (score === null) return language === "en" ? "Not evaluated" : "No evaluada";
  if (score >= 4) return language === "en" ? "Good" : "Buena";
  if (score >= 3) return language === "en" ? "Acceptable" : "Aceptable";
  return language === "en" ? "Needs improvement" : "Requiere mejoras";
}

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
  }).format(new Date(iso));
}

/** Cómo nombrar una versión en el gráfico de evolución.
 *
 * Args:
 *   version: la versión.
 *   index: su posición, para desempatar si hiciera falta.
 *
 * Returns:
 *   La etiqueta a mostrar.
 */
function versionLabel(version: ProjectVersion, index: number, language: Language) {
  const state = version.is_finished
    ? (language === "en" ? "closed" : "finalizada")
    : version.is_pending_approval
      ? (language === "en" ? "pending" : "pendiente")
      : (language === "en" ? "in progress" : "en curso");
  const description = version.version_description.trim();
  return `${language === "en" ? "Version" : "Versión"} ${index} · ${description || formatDate(version.start_date, language)} · ${state}`;
}

/** El valor de una métrica con su unidad.
 *
 * Args:
 *   metric: la métrica medida.
 *
 * Returns:
 *   El valor listo para mostrar.
 */
function formatMetricValue(metric: QualityMetric, language: Language) {
  if (metric.unit === "niveles") return String(Math.round(metric.raw_value));
  return metric.raw_value.toLocaleString(language === "en" ? "en-US" : "es-UY", { maximumFractionDigits: 3 });
}

/** El medidor circular del puntaje general.
 *
 * Args (props):
 *   score: el puntaje, o null si no se pudo medir.
 *
 * Returns:
 *   El medidor.
 */
function ScoreGauge({ score }: { score: number | null }) {
  const { t } = useLanguage();
  const value = score ?? 0;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.max(0, Math.min(1, value / 5));
  const tone = scoreTone(score);

  return (
    <div className={`qm-gauge qm-tone-${tone}`}>
      <svg viewBox="0 0 132 132" role="img" aria-label={`${t("Calidad general", "Overall quality")} ${score ?? t("no evaluada", "not evaluated")}`}>
        <circle className="qm-gauge-track" cx="66" cy="66" r={radius} />
        <circle
          className="qm-gauge-value"
          cx="66"
          cy="66"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
        />
      </svg>
      <div className="qm-gauge-center">
        <strong>{score === null ? "—" : score.toFixed(2)}</strong>
        <span>{t("de 5", "out of 5")}</span>
      </div>
    </div>
  );
}

/** Una característica de calidad con las métricas que la componen.
 *
 * Cada métrica muestra su fórmula y sus operandos: sin eso, un número bajo no
 * le dice a nadie qué corregir.
 *
 * Args (props):
 *   characteristic: la característica y sus métricas.
 *
 * Returns:
 *   La tarjeta.
 */
function CharacteristicCard({ characteristic }: { characteristic: QualityCharacteristic }) {
  const { language } = useLanguage();
  const names: Record<string, string> = { compatibility: "Compatibility", functional_adequacy: "Functional adequacy", maintainability: "Maintainability", reliability: "Reliability", structural: "Structural", operability: "Operability", transferability: "Transferability", quality_in_use: "Quality in use" };
  const tone = scoreTone(characteristic.score);
  return (
    <article className={`qm-characteristic qm-tone-${tone}`}>
      <span className="qm-characteristic-mark" aria-hidden="true" />
      <div>
        <strong>{language === "en" ? names[characteristic.code] ?? characteristic.name : characteristic.name}</strong>
        <small>{scoreLabel(characteristic.score, language)}</small>
        {characteristic.metrics_used.length > 0 && (
          <span>{characteristic.metrics_used.join(" · ")}</span>
        )}
      </div>
      <b>{characteristic.score === null ? "—" : characteristic.score.toFixed(2)}</b>
    </article>
  );
}

const BASE_CARDS = [
  { key: "classes", label: "Clases", icon: Boxes },
  { key: "object_properties", label: "Propiedades de objeto", icon: Network },
  { key: "data_properties", label: "Propiedades de datos", icon: Braces },
  { key: "individuals", label: "Individuos", icon: UsersRound },
  { key: "subclass_relations", label: "Relaciones de herencia", icon: GitBranch },
  { key: "annotation_assertions", label: "Anotaciones", icon: Tags },
  { key: "leaf_classes", label: "Clases hoja", icon: Layers3 },
  { key: "maximum_depth", label: "Profundidad máxima", icon: Activity },
] as const;

/**
 * La pantalla de calidad: cómo está la ontología y cómo evolucionó.
 *
 * Las mediciones no se calculan acá: cada guardado deja la suya, y esta
 * pantalla las lee. Por eso puede mostrar la evolución a lo largo de las
 * versiones sin recalcular nada.
 *
 * Args (props):
 *   project: el proyecto.
 *
 * Returns:
 *   El puntaje general, las características y la evolución.
 */
export function OntologyMetrics({ project }: { project: Project }) {
  const { language, t } = useLanguage();
  const [files, setFiles] = useState<string[]>([]);
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [ontologyFile, setOntologyFile] = useState("");
  const [versionId, setVersionId] = useState("");
  // `live` es el calculo al vuelo, que no se persiste. `stored` es la metrica
  // guardada de la version, la de su ultimo commit. Se muestra `live` si existe.
  const [live, setLive] = useState<QualityEvaluation | null>(null);
  const [stored, setStored] = useState<StoredEvaluation | null>(null);
  // Version cuya busqueda de metricas guardadas ya termino; comparada con la
  // elegida da el estado de carga sin tener que guardarlo aparte.
  const [storedFor, setStoredFor] = useState<string | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState("");
  // La ontologia actual al entrar. Despues manda el pulso, que la trae al dia.
  const [loadedCurrentFile, setLoadedCurrentFile] = useState<string | null>(null);
  /**
   * Una medicion guardada mas nueva que llego mientras se mostraba un calculo
   * hecho a mano. No lo pisa: se ofrece verla.
   */
  const [newerStored, setNewerStored] = useState<StoredEvaluation | null>(null);
  /** El aviso de que la medicion guardada se actualizo sola, con su commit. */
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  /** El calculo hecho a mano es de antes de un cambio en la ontologia. */
  const [liveStale, setLiveStale] = useState(false);
  /**
   * Contra que estado de la ontologia se hizo el calculo a mano.
   *
   * `undefined`: no hay calculo a mano, o es de otro archivo que el que se
   * edita. `null`: lo hay, pero la ontologia no estaba en memoria al pedirlo
   * —calcular la carga—, asi que vale la primera revision que se vea despues.
   */
  const liveBaselineRef = useRef<string | null | undefined>(undefined);
  /**
   * El id de cada ontologia por su nombre, de la ultima lista. Si la elegida se
   * renombra, es lo que dice como se llama ahora.
   */
  const ontologyIdsRef = useRef(new Map<string, number>());

  // Quien esta editando y cual es la ontologia actual llegan con el pulso del
  // proyecto: antes se preguntaban una sola vez al entrar, y si alguien tomaba
  // el modo despues, el selector seguia ofreciendo archivos que daban 409.
  // Con una edicion en curso el backend solo acepta evaluar la actual, asi que
  // el selector se fija en ella en vez de ofrecer opciones que darian 409.
  const { snapshot: pulseSnapshot, subscribe: subscribePulse } = usePulse();
  const lock = pulseSnapshot?.pulse.lock ?? null;
  const editedBy = lock?.locked ? lock.locked_by_name || lock.locked_by : null;
  const editedByMe = lock?.locked_by_me ?? false;
  const currentFile = pulseSnapshot ? pulseSnapshot.pulse.ontology.file : loadedCurrentFile;
  // Lo que se evalua: con una edicion en curso, la actual aunque se hubiera
  // elegido otra antes de que alguien tomara el modo.
  const selectedFile = editedBy && currentFile ? currentFile : ontologyFile;

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchOntologyFiles(project.id), fetchProjectVersions(project.id)])
      .then(([ontologyFiles, projectVersions]) => {
        if (cancelled) return;
        setFiles(ontologyFiles.files);
        ontologyIdsRef.current = new Map(
          (ontologyFiles.ontologies ?? []).map((ontology) => [ontology.filename, ontology.id]),
        );
        setVersions(projectVersions);
        setLoadedCurrentFile(ontologyFiles.current_file);
        setOntologyFile(ontologyFiles.current_file ?? ontologyFiles.files[0] ?? "");
        const preferredVersion =
          projectVersions.find((version) => version.is_editable) ?? projectVersions.at(-1);
        setVersionId(preferredVersion ? String(preferredVersion.id) : "");
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(language === "en" ? englishError(reason, "The options could not be loaded") : reason instanceof Error ? reason.message : "No se pudieron cargar las opciones");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOptions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, language]);

  const loadingStored = Boolean(versionId) && storedFor !== versionId;

  useEffect(() => {
    if (!versionId) return;
    let cancelled = false;
    fetchVersionEvaluation(Number(versionId))
      .then((next) => {
        if (!cancelled) setStored(next);
      })
      .catch(() => {
        if (!cancelled) setStored(null);
      })
      .finally(() => {
        if (!cancelled) setStoredFor(versionId);
      });
    return () => {
      cancelled = true;
    };
  }, [versionId]);

  // `useMemo` guarda el resultado y lo recalcula solo si cambian las
  // dependencias.
  const selectedVersion = useMemo(
    () => versions.find((version) => String(version.id) === versionId) ?? null,
    [versions, versionId],
  );

  const evaluation = live ?? stored?.evaluation ?? null;

  /** Deja de mostrar el calculo hecho a mano. */
  const dropLive = () => {
    setLive(null);
    setLiveStale(false);
    liveBaselineRef.current = undefined;
  };

  const calculate = async () => {
    if (!selectedFile || !versionId) return;
    setCalculating(true);
    setError("");
    // El estado de la ontologia en memoria contra el que se calcula, para
    // poder decir despues si cambio. Solo la actual vive en memoria y la
    // cambia quien edita.
    const token = pulseSnapshot?.pulse.ontology.token || null;
    try {
      const result = await evaluateOntologyQuality(Number(versionId), selectedFile);
      liveBaselineRef.current = selectedFile === currentFile ? token : undefined;
      setLiveStale(false);
      setNewerStored(null);
      setLive(result);
    } catch (reason) {
      dropLive();
      setError(language === "en" ? englishError(reason, "Quality could not be calculated") : reason instanceof Error ? reason.message : "No se pudo calcular la calidad");
    } finally {
      setCalculating(false);
    }
  };

  const changeOntology = (value: string) => {
    setOntologyFile(value);
    dropLive();
  };

  const changeVersion = (value: string) => {
    setVersionId(value);
    dropLive();
    setStored(null);
    setNewerStored(null);
  };

  /** Lo de ahora, para lo que avisa el pulso: corre fuera del render. */
  // Ref y no estado: lo lee el listener del pulso, una función creada una sola
  // vez que vería los valores viejos si leyera el estado directamente. El
  // efecto de abajo copia acá los valores vigentes. Ver la explicación completa
  // en `projects/hooks/useEditingLock.ts`.
  const viewRef = useRef({ versionId: "", storedId: null as number | null, hasLive: false });
  useEffect(() => {
    viewRef.current = { versionId, storedId: stored?.id ?? null, hasLive: live !== null };
  }, [versionId, stored, live]);

  // Lo que hacen los demas, por el pulso del proyecto:
  //
  // - Un guardado deja una medicion nueva de su version. Si es la que se esta
  //   mirando, se trae sola; si en pantalla hay un calculo hecho a mano, no se
  //   lo pisa y se ofrece ver la guardada.
  // - Cerrar o abrir una version cambia la lista del selector.
  // - Una edicion deja viejo el calculo hecho a mano sobre la ontologia actual.
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== project.id) return;
        const now = snapshot.pulse;
        const before = previous.pulse;

        if (now.quality.last_id !== before.quality.last_id) {
          const { versionId: viewedVersionId } = viewRef.current;
          if (viewedVersionId) {
            fetchVersionEvaluation(Number(viewedVersionId))
              .then((next) => {
                const current = viewRef.current;
                // Cambio de version mientras se pedia, o es la que ya estaba.
                if (!next || current.versionId !== viewedVersionId || next.id === current.storedId) return;
                if (current.hasLive) {
                  setNewerStored(next);
                  return;
                }
                setStored(next);
                setSavedNotice(next.commit_label ?? next.version_label);
              })
              .catch(() => undefined);
          }
        }

        if (JSON.stringify(now.version) !== JSON.stringify(before.version)) {
          fetchProjectVersions(project.id)
            .then(setVersions)
            .catch(() => undefined);
        }

        // Otra ontologia actual, o una que se creo, renombro o elimino: la
        // lista de archivos cambio. Si la elegida se renombro se la sigue; si
        // se elimino, se pasa a la actual.
        if (
          now.ontology.file !== before.ontology.file
          || now.ontologies?.token !== before.ontologies?.token
        ) {
          fetchOntologyFiles(project.id)
            .then((ontologyFiles) => {
              const previousIds = ontologyIdsRef.current;
              const byId = new Map(
                (ontologyFiles.ontologies ?? []).map((ontology) => [ontology.id, ontology.filename]),
              );
              ontologyIdsRef.current = new Map(
                (ontologyFiles.ontologies ?? []).map((ontology) => [ontology.filename, ontology.id]),
              );
              setFiles(ontologyFiles.files);
              setOntologyFile((selected) => {
                if (!selected || ontologyFiles.files.includes(selected)) return selected;
                const id = previousIds.get(selected);
                const renamedTo = id === undefined ? undefined : byId.get(id);
                return renamedTo ?? ontologyFiles.current_file ?? ontologyFiles.files[0] ?? "";
              });
            })
            .catch(() => undefined);
        }

        const token = now.ontology.token;
        const baseline = liveBaselineRef.current;
        if (baseline !== undefined && token) {
          if (baseline === null) {
            liveBaselineRef.current = token;
          } else if (token !== baseline) {
            setLiveStale(true);
          }
        }
      }),
    [project.id, subscribePulse],
  );

  // El aviso se va solo.
  useEffect(() => {
    if (savedNotice === null) return;
    const timer = window.setTimeout(() => setSavedNotice(null), SAVED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  if (loadingOptions) {
    return (
      <section className="oe-page oe-page-loading">
        <OntologySpinner />
        <p>{t("Cargando ontologías y versiones…", "Loading ontologies and versions…")}</p>
      </section>
    );
  }

  return (
    <section className="oe-page qm-page" aria-label={`${t("Métricas de", "Metrics for")} ${project.name}`}>
      <header className="oe-toolbar qm-toolbar">
        <div className="oe-toolbar-group qm-selectors">
          <label className="oe-field">
            <span className="oe-field-label">{t("Ontología", "Ontology")}</span>
            <Dropdown
              value={selectedFile}
              options={(editedBy && currentFile ? [currentFile] : files).map((file) => ({
                value: file,
                label: file,
              }))}
              onChange={changeOntology}
              disabled={calculating || files.length === 0 || editedBy !== null}
              placeholder={t("Sin ontologías", "No ontologies")}
              ariaLabel={t("Ontología", "Ontology")}
              title={
                editedByMe
                  ? t("En modo edición solo se evalúa la ontología actual.", "While editing, only the current ontology can be evaluated.")
                  : editedBy
                    ? t(`${editedBy} está editando este proyecto: solo se puede evaluar la ontología actual.`, `${editedBy} is editing this project: only the current ontology can be evaluated.`)
                    : undefined
              }
            />
          </label>

          <label className="oe-field qm-version-field">
            <span className="oe-field-label">{t("Versión", "Version")}</span>
            <Dropdown
              value={versionId}
              options={versions.map((version, index) => ({
                value: String(version.id),
                label: versionLabel(version, index, language),
              }))}
              onChange={changeVersion}
              disabled={calculating || versions.length === 0}
              placeholder={t("Sin versiones", "No versions")}
              ariaLabel={t("Versión", "Version")}
            />
          </label>
        </div>

        <div className="oe-toolbar-group oe-toolbar-group-end">
          <button
            className="button-primary qm-calculate"
            type="button"
            onClick={calculate}
            disabled={calculating || !selectedFile || !versionId}
          >
            {calculating ? <OntologySpinner size="small" /> : <CircleGauge aria-hidden="true" />}
            {calculating ? t("Calculando…", "Calculating…") : evaluation ? t("Recalcular calidad", "Recalculate quality") : t("Calcular calidad", "Calculate quality")}
          </button>
        </div>
      </header>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      {/* Ámbar y no rojo: no es un error, es por qué el selector está fijo. */}
      {editedBy && !editedByMe && (
        <p className="oe-notice-banner" role="status">
          {t(`${editedBy} está editando este proyecto. Mientras tanto solo se puede evaluar la ontología actual`, `${editedBy} is editing this project. For now, only the current ontology can be evaluated`)}{currentFile ? ` (${currentFile})` : ""}: {t("el resultado incluye los cambios que todavía no se guardaron.", "the result includes changes that have not been saved yet.")}
        </p>
      )}

      {stored?.status === "FAILED" && !live && (
        <ErrorBanner>
          {t("Las métricas de", "Metrics for")} {stored.version_label} {t("no se pudieron calcular", "could not be calculated")}
          {stored.commit_label ? ` ${t("en", "at")} ${stored.commit_label}` : ""}: {language === "en" ? "Evaluation failed." : stored.error}
        </ErrorBanner>
      )}

      {evaluation && (
        <p className="qm-source">
          {live ? (
            <>{t("Estado actual de", "Current state of")} {live.ontology_file}, {t("incluye cambios sin guardar.", "including unsaved changes.")}</>
          ) : (
            <>
              {t("Métricas guardadas de", "Saved metrics for")} {stored?.version_label}
              {stored?.commit_label ? ` · ${stored.commit_label}` : ""}
              {stored ? ` · ${formatDateTime(stored.created_at, language)}` : ""}
            </>
          )}
          {/* Se dice y no se recalcula solo: calcular sobre una ontología grande
              lleva segundos, y quien mira decide si le hace falta. */}
          {live && liveStale && (
            <>
              {" · "}
              <span className="qm-stale">
                {t("La ontología cambió desde este cálculo.", "The ontology changed since this calculation.")}
              </span>{" "}
              <button className="qm-inline-action" type="button" onClick={calculate} disabled={calculating}>
                {t("Recalcular", "Recalculate")}
              </button>
            </>
          )}
          {savedNotice && !live && (
            <span className="live-note" role="status">
              {t("Actualizado con el guardado", "Updated with save")} {savedNotice}
            </span>
          )}
        </p>
      )}

      {newerStored && live && (
        <button
          className="live-pill qm-newer"
          type="button"
          onClick={() => {
            dropLive();
            setStored(newerStored);
            setNewerStored(null);
          }}
        >
          {t("Hay una medición guardada más nueva", "There is a newer saved measurement")}
          {newerStored.commit_label ? ` (${newerStored.commit_label})` : ""} · {t("Ver", "View")}
        </button>
      )}

      {!evaluation && !error && (
        <section className="card qm-empty">
          <CircleGauge aria-hidden="true" />
          <h1>{t("Calidad de la ontología", "Ontology quality")}</h1>
          {loadingStored ? (
            <p>{t("Buscando las métricas guardadas de esta versión…", "Looking for saved metrics for this version…")}</p>
          ) : (
            <p>
              {t("Esta versión todavía no tiene métricas guardadas: se calculan al guardar cambios en la ontología.", "This version does not have saved metrics yet; they are calculated when ontology changes are saved.")} {" "}
              {editedByMe
                ? t(`Podés calcularlas ahora sobre ${currentFile ?? "la ontología actual"}, con los cambios sin guardar incluidos.`, `You can calculate them now for ${currentFile ?? "the current ontology"}, including unsaved changes.`)
                : t("También podés calcularlas ahora sobre el estado actual, sin que queden registradas.", "You can also calculate them now for the current state without saving the result.")}
            </p>
          )}
          {files.length === 0 && <strong>{t("Este proyecto todavía no tiene archivos OWL.", "This project does not have any OWL files yet.")}</strong>}
          {files.length > 0 && versions.length === 0 && <strong>{t("Este proyecto todavía no tiene versiones.", "This project does not have any versions yet.")}</strong>}
        </section>
      )}

      {evaluation && (
        <div className="qm-results">
          <section className="card qm-overview">
            <div className="qm-score-panel">
              <div className="qm-section-title">
                <CircleGauge aria-hidden="true" />
                <div><h2>{t("Evaluación general", "Overall evaluation")}</h2><p>{t("Promedio de características evaluadas", "Average of evaluated characteristics")}</p></div>
              </div>
              <ScoreGauge score={evaluation.overall_score} />
              <span className={`qm-score-status qm-tone-${scoreTone(evaluation.overall_score)}`}>
                {scoreLabel(evaluation.overall_score, language)}
              </span>
              <small>{t("Axiomas explícitos · Sin inferencias del razonador", "Explicit axioms · No reasoner inferences")}</small>
            </div>

            <div className="qm-characteristics-panel">
              <div className="qm-section-title">
                <Activity aria-hidden="true" />
                <div><h2>{t("Características de calidad", "Quality characteristics")}</h2><p>{t("Escala OQuaRE de 1 a 5", "OQuaRE scale from 1 to 5")}</p></div>
              </div>
              <div className="qm-characteristics-grid">
                {evaluation.characteristics.map((item) => (
                  <CharacteristicCard key={item.code} characteristic={item} />
                ))}
              </div>
            </div>
          </section>

          <section className="card qm-section-card">
            <div className="qm-section-title">
              <FileCode2 aria-hidden="true" />
              <div><h2>{t("Estadísticas de la ontología", "Ontology statistics")}</h2><p>{t("Resumen estructural al estilo de Protégé", "Protégé-style structural summary")}</p></div>
            </div>
            <div className="qm-base-grid">
              {BASE_CARDS.map(({ key, label, icon: Icon }) => (
                <article className="qm-base-card" key={key}>
                  <span><Icon aria-hidden="true" /></span>
                  <div><strong>{Math.round(evaluation.base_measurements[key] ?? 0).toLocaleString(language === "en" ? "en-US" : "es-UY")}</strong><small>{language === "en" ? ({ classes: "Classes", object_properties: "Object properties", data_properties: "Data properties", individuals: "Individuals", subclass_relations: "Inheritance relations", annotation_assertions: "Annotations", leaf_classes: "Leaf classes", maximum_depth: "Maximum depth" } as const)[key] : label}</small></div>
                </article>
              ))}
            </div>
          </section>

          <section className="card qm-section-card">
            <div className="qm-section-title">
              <RefreshCw aria-hidden="true" />
              <div><h2>{t("Métricas calculadas", "Calculated metrics")}</h2><p>{t("Valor, puntuación e interpretación de cada indicador", "Value, score, and interpretation for each indicator")}</p></div>
            </div>
            <div className="qm-table-wrap">
              <table className="qm-table">
                <thead><tr><th>{t("Métrica", "Metric")}</th><th>{t("Marco", "Framework")}</th><th>{t("Valor", "Value")}</th><th>{t("Evaluación", "Evaluation")}</th><th>{t("Interpretación", "Interpretation")}</th></tr></thead>
                <tbody>
                  {evaluation.metrics.map((metric) => {
                    const tone = scoreTone(metric.score);
                    return (
                      <tr key={`${metric.framework}-${metric.code}`}>
                        <td><strong>{language === "en" ? ({ DITOnto: "Hierarchy depth", NOCOnto: "Children per non-leaf class", CBOOnto2: "Coupling between classes", PROnto: "Property richness", CROnto: "Individuals per class", ANOnto: "Annotations per class", TMOnto: "Multiple inheritance", RR: "Relationship richness", AR: "Attribute richness", IR: "Inheritance richness", CR: "Class richness" } as Record<string, string>)[metric.code] ?? metric.name : metric.name}</strong><code>{metric.code}</code></td>
                        <td><span className="qm-framework">{metric.framework}</span></td>
                        <td><b>{formatMetricValue(metric, language)}</b><small>{language === "en" ? (metric.unit === "niveles" ? "levels" : metric.unit === "razon" ? "ratio" : metric.unit) : metric.unit}</small></td>
                        <td><span className={`qm-score-pill qm-tone-${tone}`}>{metric.score === null ? t("Informativa", "Informational") : `${metric.score}/5 · ${scoreLabel(metric.score, language)}`}</span></td>
                        <td><p>{language === "en" ? ({ DITOnto: "Shallower hierarchies receive a higher structural score.", NOCOnto: "Estimates the average breadth of the hierarchy.", CBOOnto2: "Kept as a descriptive value because the desirable value depends on the domain.", PROnto: "Relates taxonomic structure to the effective use of properties.", CROnto: "Describes population density; a higher value is not always better.", ANOnto: "Approximates the level of class documentation.", TMOnto: "High values represent a more tangled taxonomy.", RR: "Near 0, inheritance dominates; near 1, other relations dominate.", AR: "Average number of declared attributes per class.", IR: "Describes the distribution of the taxonomy.", CR: "Proportion of classes with at least one declared individual." } as Record<string, string>)[metric.code] ?? metric.interpretation : metric.interpretation}</p><details><summary>{t("Ver fórmula", "View formula")}</summary><code>{metric.formula}</code></details></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card qm-section-card">
            <div className="qm-section-title">
              <AlertTriangle aria-hidden="true" />
              <div><h2>{t("Problemas detectados", "Detected issues")}</h2><p>{t("Aspectos que pueden mejorar la comprensión y estructura", "Areas that can improve understanding and structure")}</p></div>
            </div>
            {evaluation.findings.length === 0 ? (
              <div className="qm-no-findings"><CheckCircle2 aria-hidden="true" /><span>{t("No se detectaron problemas en las reglas evaluadas.", "No issues were found in the evaluated rules.")}</span></div>
            ) : (
              <div className="qm-findings">
                {evaluation.findings.map((finding) => (
                  <article className={`qm-finding qm-finding-${finding.severity}`} key={finding.code}>
                    <span>{finding.count}</span>
                    <div><strong>{language === "en" ? ({ Q001: "Classes without labels", Q002: "Object properties without a domain", Q003: "Object properties without a range", Q004: "Data properties without a domain", Q005: "Data properties without a range" } as Record<string, string>)[finding.code] ?? finding.description : finding.description}</strong><p>{language === "en" ? ({ Q001: "Add rdfs:label to improve understandability and presentation.", Q002: "Declare the domain when semantically appropriate.", Q003: "Declare the range when semantically appropriate.", Q004: "Declare the classes each property applies to.", Q005: "Declare the expected datatype for each property." } as Record<string, string>)[finding.code] ?? finding.recommendation : finding.recommendation}</p></div>
                    <code>{finding.code}</code>
                  </article>
                ))}
              </div>
            )}
          </section>

          <footer className="qm-context">
            <span><strong>{t("Ontología", "Ontology")}:</strong> {evaluation.ontology_file}</span>
            <span><strong>{t("Versión", "Version")}:</strong> {selectedVersion ? versionLabel(selectedVersion, versions.indexOf(selectedVersion), language) : evaluation.project_version_id}</span>
            <span title={evaluation.ontology_iri}><strong>IRI:</strong> {evaluation.ontology_iri || t("Anónima: no declara IRI.", "Anonymous: no IRI is declared.")}</span>
          </footer>
        </div>
      )}
    </section>
  );
}
