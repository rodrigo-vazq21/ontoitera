import { useMemo, useState } from "react";
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { PrefixChange, Review, ReviewItem } from "../api/enrichmentApi";
import { useLanguage } from "../../i18n/LanguageContext";
import { OntologySpinner } from "../../components/OntologySpinner";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { shortenAxiomText } from "./auditFormat";

type Translate = (spanish: string, english: string) => string;

/*
 * Revisión de lo que sugirió la API de enriquecimiento, dentro del editor.
 *
 * Al cargar el resultado de un enriquecimiento, el backend anota axioma por
 * axioma qué agregó y qué quitó la API respecto de la ontología original. Este
 * panel lo muestra agrupado por entidad y deja rechazar (o volver a aceptar)
 * cada sugerencia, un grupo entero o todo. Rechazar es deshacer la sugerencia
 * en la ontología cargada: sacar lo que la API agregó, o volver a poner lo que
 * quitó. Nada se guarda hasta que se guarda desde el editor, y ahí la auditoría
 * registra de cada cambio si lo sugirió la API.
 */

/** Cuántos grupos se dibujan de una vez: una revisión sobre go-basic puede tener miles. */
const GROUPS_PAGE = 40;

type Filter = "all" | "accepted" | "rejected";

function runModeLabel(mode: string, t: Translate) {
  switch (mode) {
    case "one_shot":
      return t("Rápido", "Quick");
    case "train":
      return t("Entrenamiento", "Training");
    case "suggest":
      return t("Sugerencia sobre sesión", "Suggestion on a session");
    default:
      return mode;
  }
}

/** Nombre corto de una entidad: el final de su IRI. */
function shortName(name: string) {
  const cut = Math.max(name.lastIndexOf("#"), name.lastIndexOf("/"));
  return cut >= 0 && cut < name.length - 1 ? name.slice(cut + 1) : name;
}

/** Qué es la entidad de un grupo, según su declaración o el axioma que la nombra
 * primero (el sujeto de un SubClassOf es una clase; el de una aserción, un
 * individuo). */
function entityTypeLabel(type: string, t: Translate) {
  switch (type) {
    case "OntologyClass":
    case "Class":
    case "SubClassOf":
    case "EquivalentClasses":
    case "DisjointClasses":
    case "DisjointUnion":
    case "HasKey":
      return t("Clase", "Class");
    case "Individual":
    case "ClassAssertion":
    case "ObjectPropertyAssertion":
    case "DataPropertyAssertion":
    case "NegativeObjectPropertyAssertion":
    case "NegativeDataPropertyAssertion":
    case "SameIndividual":
    case "DifferentIndividuals":
      return t("Individuo", "Individual");
    case "ObjectProperty":
    case "SubObjectPropertyOf":
    case "ObjectPropertyDomain":
    case "ObjectPropertyRange":
      return t("Propiedad de objeto", "Object property");
    case "DataProperty":
    case "SubDataPropertyOf":
    case "DataPropertyDomain":
    case "DataPropertyRange":
      return t("Propiedad de datos", "Data property");
    case "AnnotationAssertion":
      return t("Anotación", "Annotation");
    default:
      return type || t("Axioma", "Axiom");
  }
}

type Group = { name: string; type: string; items: ReviewItem[] };

/** La clave del grupo de los prefijos del documento: no es una IRI ni un tipo
 * de axioma, así que no choca con ningún otro grupo. */
const PREFIX_GROUP = "__prefixes__";

/** Cómo se lee un prefijo sugerido: `ns2: <http://…#>`, o `: <a> → <b>` si la
 * API cambió a dónde apunta. Va con las IRIs enteras: acortarlas con los
 * prefijos sería leer el cambio con sí mismo. */
function prefixText(prefix: PrefixChange) {
  if (prefix.before !== null && prefix.after !== null) {
    return `${prefix.name} <${prefix.before}> → <${prefix.after}>`;
  }
  return `${prefix.name} <${prefix.after ?? prefix.before ?? ""}>`;
}

/** Las sugerencias agrupadas por la entidad de la que tratan. Los prefijos del
 * documento van juntos en un grupo propio. */
function groupItems(items: ReviewItem[]): Group[] {
  const groups = new Map<string, Group>();
  items.forEach((item) => {
    const key = item.prefix ? PREFIX_GROUP : item.entity_name || item.axiom_type;
    const group = groups.get(key) ?? { name: key, type: item.entity_type, items: [] };
    // El tipo de la entidad lo dice mejor su declaración que un axioma suelto.
    if (item.axiom_type === "Declaration") group.type = item.entity_type;
    group.items.push(item);
    groups.set(key, group);
  });
  return Array.from(groups.values());
}

export function EnrichmentReview({
  review,
  canEdit,
  busy,
  refreshing = false,
  onAction,
  onSelectEntity,
  nameOf = shortName,
}: {
  review: Review;
  /** Se está volviendo a calcular el estado de las sugerencias. */
  refreshing?: boolean;
  /** Tiene el modo edición: puede rechazar y aceptar. */
  canEdit: boolean;
  /** Hay otra acción del editor en curso. */
  busy: boolean;
  onAction: (action: "reject" | "accept", ids: number[] | "all") => Promise<void>;
  /** Lleva la entidad a su pestaña del editor y la selecciona. */
  onSelectEntity: (iri: string, entityType: string) => void;
  /** Cómo se nombra cada entidad: el modo "Mostrar como" del editor. Los
   * axiomas llegan con las IRIs enteras y se acortan al mostrarlos. */
  nameOf?: (iri: string) => string;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(GROUPS_PAGE);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [confirmingRejectAll, setConfirmingRejectAll] = useState(false);

  const { run, counts } = review;
  const total = counts.total ?? review.items.length;
  const accepted = counts.accepted ?? 0;
  const rejected = counts.rejected ?? 0;
  const disabled = !canEdit || busy || pending;

  // `useMemo` guarda el resultado y lo recalcula solo si cambian sus
  // dependencias: una revisión puede tener miles de elementos.
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = review.items.filter((item) => {
      if (filter !== "all" && item.state !== filter) return false;
      if (!needle) return true;
      return (
        item.entity_name.toLowerCase().includes(needle) ||
        nameOf(item.entity_name).toLowerCase().includes(needle) ||
        item.manchester.toLowerCase().includes(needle) ||
        shortenAxiomText(item.manchester, nameOf).toLowerCase().includes(needle) ||
        item.axiom_type.toLowerCase().includes(needle)
      );
    });
    return groupItems(filtered);
  }, [review.items, filter, query, nameOf]);

  const act = async (action: "reject" | "accept", ids: number[] | "all") => {
    setPending(true);
    try {
      await onAction(action, ids);
    } finally {
      setPending(false);
    }
  };

  const toggleGroup = (name: string) =>
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <section className="er-panel" aria-label={t("Sugerencias de la API de enriquecimiento", "Suggestions from the enrichment API")}>
      <div className="er-head">
        <span className="er-icon" aria-hidden="true">
          <Sparkles />
        </span>
        <div className="er-head-text">
          <strong>
            {t("Cambios sugeridos por la API de enriquecimiento", "Changes suggested by the enrichment API")}{" "}
            · #{run.id}{" "}
            <small>
              ({runModeLabel(run.mode, t)}, {run.corpus_files.length}{" "}
              {run.corpus_files.length === 1 ? t("documento", "document") : t("documentos", "documents")})
            </small>
          </strong>
          {review.available ? (
            <p>
              {total} {total === 1 ? t("sugerencia", "suggestion") : t("sugerencias", "suggestions")}{" "}
              {t("respecto de la ontología original:", "compared with the original ontology:")}{" "}
              <span className="er-count er-count-accepted">
                {accepted} {t("aceptadas", "accepted")}
              </span>{" "}
              ·{" "}
              <span className="er-count er-count-rejected">
                {rejected} {t("rechazadas", "rejected")}
              </span>
              .{" "}
              {t(
                "Lo que no rechaces se guarda con el resto, y la auditoría registra qué cambios vinieron de la API. Las clases nuevas se marcan con",
                "Whatever you do not reject is saved with the rest, and the audit records which changes came from the API. New classes are marked with",
              )}{" "}
              <span className="er-tag">API</span>.{" "}
              {t(
                "Rechazar la declaración de una entidad nueva rechaza también lo que la usa (sus individuos, subclases y etiquetas).",
                "Rejecting the declaration of a new entity also rejects what uses it (its individuals, subclasses and labels).",
              )}
            </p>
          ) : (
            <p>
              {t(
                "No se pudo calcular el detalle de las sugerencias al cargar el resultado, así que no se pueden revisar una por una. Podés guardarlas o descartarlas soltando el modo edición.",
                "The suggestion details could not be computed when the result was loaded, so they cannot be reviewed one by one. You can save them, or discard them by releasing editing mode.",
              )}
            </p>
          )}
        </div>
        {review.available && (
          <div className="er-head-actions">
            {(pending || refreshing) && (
              <OntologySpinner
                size="small"
                label={t("Actualizando las sugerencias", "Updating the suggestions")}
              />
            )}
            {canEdit && accepted > 0 && (
              <button
                className="button-ghost er-button er-button-reject"
                type="button"
                onClick={() => setConfirmingRejectAll(true)}
                disabled={disabled}
              >
                <X aria-hidden="true" /> {t("Rechazar todas", "Reject all")}
              </button>
            )}
            {canEdit && rejected > 0 && (
              <button
                className="button-ghost er-button"
                type="button"
                onClick={() => void act("accept", "all")}
                disabled={disabled}
              >
                <RotateCcw aria-hidden="true" /> {t("Restaurar todas", "Restore all")}
              </button>
            )}
            <button
              className="button-ghost er-button"
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
            >
              {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
              {open ? t("Ocultar", "Hide") : t("Revisar", "Review")}
            </button>
          </div>
        )}
      </div>

      {open && review.available && (
        <div className="er-body">
          <div className="er-toolbar">
            <div className="oe-segmented" role="tablist" aria-label={t("Filtrar sugerencias", "Filter suggestions")}>
              {(
                [
                  ["all", `${t("Todas", "All")} (${total})`],
                  ["accepted", `${t("Aceptadas", "Accepted")} (${accepted})`],
                  ["rejected", `${t("Rechazadas", "Rejected")} (${rejected})`],
                ] as [Filter, string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`oe-segmented-option ${filter === value ? "oe-segmented-option-active" : ""}`}
                  onClick={() => {
                    setFilter(value);
                    setShown(GROUPS_PAGE);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="oe-search er-search">
              <Search aria-hidden="true" />
              <input
                type="text"
                placeholder={t("Buscar en las sugerencias...", "Search the suggestions...")}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setShown(GROUPS_PAGE);
                }}
                aria-label={t("Buscar en las sugerencias", "Search the suggestions")}
              />
            </label>
          </div>

          {!canEdit && (
            <p className="oe-placeholder-note">
              {t(
                "Para rechazar o restaurar sugerencias hace falta el modo edición.",
                "Rejecting or restoring suggestions requires editing mode.",
              )}
            </p>
          )}

          {groups.length === 0 ? (
            <p className="oe-placeholder-note">{t("No hay sugerencias con ese filtro.", "No suggestions match that filter.")}</p>
          ) : (
            <ul className="er-groups">
              {groups.slice(0, shown).map((group) => {
                const isOpen = expandedGroups.has(group.name) || group.items.length === 1;
                const groupAccepted = group.items.filter((item) => item.state === "accepted");
                const groupRejected = group.items.filter((item) => item.state === "rejected");
                const isPrefixes = group.name === PREFIX_GROUP;
                const isIri = !isPrefixes && group.name.startsWith("http");
                return (
                  <li key={group.name} className="er-group">
                    <div className="er-group-head">
                      {group.items.length > 1 ? (
                        <button
                          className="oe-tree-toggle"
                          type="button"
                          onClick={() => toggleGroup(group.name)}
                          aria-label={isOpen ? t("Contraer", "Collapse") : t("Expandir", "Expand")}
                        >
                          {isOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                        </button>
                      ) : (
                        <span className="oe-tree-toggle" aria-hidden="true" />
                      )}
                      {isIri ? (
                        <button
                          className="er-entity"
                          type="button"
                          onClick={() => onSelectEntity(group.name, group.type)}
                          title={`${group.name}\n${t("Ver en el editor", "Show in the editor")}`}
                        >
                          {nameOf(group.name)}
                        </button>
                      ) : isPrefixes ? (
                        <span className="er-entity er-entity-plain">
                          {t("Prefijos del documento", "Document prefixes")}
                        </span>
                      ) : (
                        <span className="er-entity er-entity-plain" title={group.name}>
                          {isIri ? nameOf(group.name) : shortName(group.name)}
                        </span>
                      )}
                      <span className="er-entity-type">
                        {isPrefixes ? t("Ontología", "Ontology") : entityTypeLabel(group.type, t)}
                      </span>
                      <span className="er-group-count">
                        {group.items.length}{" "}
                        {isPrefixes
                          ? group.items.length === 1
                            ? t("prefijo", "prefix")
                            : t("prefijos", "prefixes")
                          : group.items.length === 1
                            ? t("axioma", "axiom")
                            : t("axiomas", "axioms")}
                        {groupRejected.length > 0 &&
                          ` · ${groupRejected.length} ${t("rechazados", "rejected")}`}
                      </span>
                      {canEdit && group.items.length > 1 && (
                        <span className="er-group-actions">
                          {groupAccepted.length > 0 && (
                            <button
                              className="er-link er-link-reject"
                              type="button"
                              onClick={() => void act("reject", groupAccepted.map((item) => item.id))}
                              disabled={disabled}
                            >
                              {t("Rechazar grupo", "Reject group")}
                            </button>
                          )}
                          {groupRejected.length > 0 && (
                            <button
                              className="er-link"
                              type="button"
                              onClick={() => void act("accept", groupRejected.map((item) => item.id))}
                              disabled={disabled}
                            >
                              {t("Restaurar grupo", "Restore group")}
                            </button>
                          )}
                        </span>
                      )}
                    </div>

                    {isOpen && (
                      <ul className="er-items">
                        {group.items.map((item) => (
                          <li
                            key={item.id}
                            className={`er-item ${item.state === "rejected" ? "er-item-rejected" : ""}`}
                          >
                            <span
                              className={`er-kind er-kind-${item.kind}`}
                              title={
                                item.prefix
                                  ? item.kind === "added"
                                    ? t("La API agregó este prefijo", "The API added this prefix")
                                    : item.kind === "removed"
                                      ? t("La API quitó este prefijo", "The API removed this prefix")
                                      : t(
                                          "La API cambió a dónde apunta este prefijo",
                                          "The API changed where this prefix points",
                                        )
                                  : item.kind === "added"
                                    ? t("La API agregó este axioma", "The API added this axiom")
                                    : t("La API quitó este axioma", "The API removed this axiom")
                              }
                            >
                              {item.kind === "added" ? (
                                <Plus aria-hidden="true" />
                              ) : item.kind === "removed" ? (
                                <Minus aria-hidden="true" />
                              ) : (
                                <ArrowRightLeft aria-hidden="true" />
                              )}
                              {item.kind === "added"
                                ? t("Agrega", "Adds")
                                : item.kind === "removed"
                                  ? t("Quita", "Removes")
                                  : t("Cambia", "Changes")}
                            </span>
                            <span className="er-axiom-type">{item.prefix ? t("Prefijo", "Prefix") : item.axiom_type}</span>
                            {item.prefix ? (
                              <code className="er-manchester" title={prefixText(item.prefix)}>
                                {prefixText(item.prefix)}
                              </code>
                            ) : (
                              <code className="er-manchester" title={item.manchester}>
                                {shortenAxiomText(item.manchester, nameOf)}
                              </code>
                            )}
                            {item.state === "rejected" && <span className="er-state">{t("Rechazada", "Rejected")}</span>}
                            {canEdit &&
                              (item.state === "accepted" ? (
                                <button
                                  className="er-link er-link-reject"
                                  type="button"
                                  onClick={() => void act("reject", [item.id])}
                                  disabled={disabled}
                                >
                                  {t("Rechazar", "Reject")}
                                </button>
                              ) : (
                                <button
                                  className="er-link"
                                  type="button"
                                  onClick={() => void act("accept", [item.id])}
                                  disabled={disabled}
                                >
                                  {t("Restaurar", "Restore")}
                                </button>
                              ))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {groups.length > shown && (
            <button className="er-more" type="button" onClick={() => setShown((value) => value + GROUPS_PAGE)}>
              {t("Mostrar más", "Show more")} ({groups.length - shown} {t("restantes", "left")})
            </button>
          )}
        </div>
      )}

      {confirmingRejectAll && (
        <ConfirmDialog
          danger
          title={t("Rechazar todas", "Reject all")}
          confirmLabel={t("Rechazar todas", "Reject all")}
          onCancel={() => setConfirmingRejectAll(false)}
          onConfirm={() => {
            setConfirmingRejectAll(false);
            void act("reject", "all");
          }}
        >
          <p>{t("¿Rechazar todas las sugerencias de la API?", "Reject all the suggestions from the API?")}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
