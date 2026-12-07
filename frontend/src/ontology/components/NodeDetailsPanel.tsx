import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  Eraser,
  Minimize2,
  Network,
  Plus,
  X,
} from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { OntologySpinner } from "../../components/OntologySpinner";
import {
  fetchEntityAxioms,
  fetchNeighborList,
  NEIGHBOR_PAGE_SIZE,
} from "../api/ontologyGraphApi";
import type {
  OntologyEdge,
  OntologyGraph,
  OntologyNode,
  PendingNeighbor,
} from "../api/ontologyGraphApi";
import { EDGE_KIND_STYLES, NODE_KIND_STYLES } from "../graph/graphStyles";
import { useLanguage } from "../../i18n/LanguageContext";

/** Una relación del nodo seleccionado con otro, para listarla en el panel. */
type Relation = {
  edge: OntologyEdge;
  /** El nodo del otro extremo, ya resuelto. */
  other: OntologyNode;
};

/**
 * Detalle del nodo seleccionado: identidad, comentario y las relaciones que
 * salen y entran. Cada relacion es un boton, asi el panel sirve para recorrer
 * el grafo sin tener que buscar el nodo a ojo en el lienzo.
 */
export function NodeDetailsPanel({
  node,
  graph,
  onSelectNode,
  onClose,
  onExpand,
  isExpanding,
  onCollapse,
  onRemove,
  collapsibleCount,
  pendingCount,
  projectId,
  connectedIds,
  onBringNeighbor,
}: {
  node: OntologyNode;
  graph: OntologyGraph;
  /** Selecciona y centra otro nodo (click en una relacion). */
  onSelectNode: (nodeId: string) => void;
  onClose: () => void;
  /** Pide al backend los vecinos que no vinieron en la carga inicial. */
  onExpand: () => void;
  isExpanding: boolean;
  /** Saca del lienzo lo que trajo la expansion de este nodo. */
  onCollapse: () => void;
  /** Cuantos nodos se irian al retraer. Cero oculta el boton. */
  collapsibleCount: number;
  /** Cuantos vecinos del nodo faltan dibujar. Cero oculta el boton. */
  pendingCount: number;
  projectId: number;
  /** Vecinos que ya tienen su arista dibujada: no hay nada que traer de ellos. */
  connectedIds: Set<string>;
  /** Agrega al lienzo un vecino elegido de la lista. */
  onBringNeighbor: (neighbor: PendingNeighbor) => void;
  /** Saca del lienzo este nodo y lo que colgaba de el. */
  onRemove: () => void;
}) {
  const { language, t } = useLanguage();
  const [copied, setCopied] = useState(false);
  /** Menu de vecinos abierto, para elegir cual traer en vez de traerlos todos. */
  const [picking, setPicking] = useState(false);
  const [candidates, setCandidates] = useState<PendingNeighbor[]>([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidatesError, setCandidatesError] = useState("");
  /**
   * Axiomas del nodo, que es de donde sale cada arista del dibujo.
   *
   * Se piden al abrir la seccion y no al seleccionar el nodo: la mayoria de las
   * veces uno esta recorriendo el grafo y no leyendo axiomas.
   */
  const [showAxioms, setShowAxioms] = useState(false);
  const [axioms, setAxioms] = useState<string[]>([]);
  const [axiomsTruncated, setAxiomsTruncated] = useState(false);
  const [axiomsError, setAxiomsError] = useState("");
  const [loadingAxioms, setLoadingAxioms] = useState(false);

  // `useMemo` guarda el resultado y lo recalcula solo si cambian el grafo o el
  // nodo.
  const { outgoing, incoming } = useMemo(() => {
    const byId = new Map(graph.nodes.map((item) => [item.id, item]));
    const out: Relation[] = [];
    const inc: Relation[] = [];

    for (const edge of graph.edges) {
      if (edge.source === node.id) {
        const other = byId.get(edge.target);
        if (other) out.push({ edge, other });
      } else if (edge.target === node.id) {
        const other = byId.get(edge.source);
        if (other) inc.push({ edge, other });
      }
    }

    return { outgoing: out, incoming: inc };
  }, [graph, node.id]);

  const kindStyle = NODE_KIND_STYLES[node.kind];

  const loadCandidates = (from: number) => {
    setLoadingCandidates(true);
    setCandidatesError("");
    fetchNeighborList(projectId, node.id, from)
      .then((page) => {
        setCandidates((current) =>
          from === 0 ? page.neighbors : [...current, ...page.neighbors],
        );
        setNextOffset(page.next_offset);
        setTotal(page.total);
      })
      .catch((reason) => {
        // Sin esto la lista quedaba vacia y parecia que no habia vecinos.
        setCandidatesError(
          language === "en" ? englishError(reason, "The neighbor list could not be loaded") : reason instanceof Error ? reason.message : "No se pudo traer la lista de vecinos",
        );
      })
      .finally(() => setLoadingCandidates(false));
  };

  const toggleAxioms = () => {
    if (showAxioms) {
      setShowAxioms(false);
      return;
    }
    setShowAxioms(true);
    if (axioms.length > 0 || loadingAxioms) {
      return;
    }
    setLoadingAxioms(true);
    setAxiomsError("");
    fetchEntityAxioms(projectId, node.id)
      .then((response) => {
        setAxioms(response.axioms);
        setAxiomsTruncated(response.truncated);
      })
      .catch((reason) => {
        setAxiomsError(
          language === "en" ? englishError(reason, "The axioms could not be loaded") : reason instanceof Error ? reason.message : "No se pudieron traer los axiomas",
        );
      })
      .finally(() => setLoadingAxioms(false));
  };

  const togglePicking = () => {
    if (picking) {
      setPicking(false);
      return;
    }
    setPicking(true);
    if (candidates.length === 0) {
      loadCandidates(0);
    }
  };

  // Lo que ya esta unido a este nodo no se ofrece: traerlo no haria nada.
  const notYetDrawn = candidates.filter((candidate) => !connectedIds.has(candidate.node.id));

  const copyIri = async () => {
    if (!node.iri) return;

    try {
      await navigator.clipboard.writeText(node.iri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Sin permiso de portapapeles no se hace nada: el IRI igual esta a la vista.
    }
  };

  const renderRelations = (relations: Relation[], direction: "out" | "in") => (
    <ul className="og-relations">
      {relations.map(({ edge, other }) => (
        <li key={edge.id}>
          <span
            className="og-relation-predicate"
            style={{ color: EDGE_KIND_STYLES[edge.kind].color }}
          >
            {direction === "out" ? (
              <ArrowRight aria-hidden="true" />
            ) : (
              <ArrowLeft aria-hidden="true" />
            )}
            {edge.label}
          </span>
          <button
            className="og-relation-node"
            type="button"
            onClick={() => onSelectNode(other.id)}
            title={other.iri ?? other.label}
          >
            <span
              className="og-kind-dot"
              style={{
                background: NODE_KIND_STYLES[other.kind].fill,
                borderColor: NODE_KIND_STYLES[other.kind].stroke,
              }}
              aria-hidden="true"
            />
            {other.label}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <aside className="og-details" aria-label={t("Detalle del nodo seleccionado", "Selected node details")}>
      <header className="og-details-head">
        {/* El badge usa el tono oscuro (`stroke`): el relleno de los literales
            es claro y no contrasta con el text blanco. */}
        <span
          className="og-details-kind"
          style={{ background: kindStyle.stroke }}
          title={
            node.defined
              ? t("Tiene condiciones suficientes (EquivalentTo), no solo necesarias", "Has sufficient conditions (EquivalentTo), not only necessary ones")
              : undefined
          }
        >
          {node.defined
            ? `${language === "en" ? ({ class: "Class", individual: "Individual", literal: "Literal", datatype: "Datatype" } as const)[node.kind] : kindStyle.singular} ${t("definida", "defined")}`
            : language === "en" ? ({ class: "Class", individual: "Individual", literal: "Literal", datatype: "Datatype" } as const)[node.kind] : kindStyle.singular}
        </span>
        <button
          className="og-icon-button"
          type="button"
          onClick={onClose}
          aria-label={t("Cerrar detalle", "Close details")}
          title={t("Cerrar detalle", "Close details")}
        >
          <X aria-hidden="true" />
        </button>
      </header>

      <h3 className="og-details-title">{node.label}</h3>

      {node.iri ? (
        <div className="og-details-iri">
          <code>{node.iri}</code>
          <button
            className="og-icon-button"
            type="button"
            onClick={copyIri}
            aria-label={t("Copiar IRI", "Copy IRI")}
            title={copied ? t("IRI copiada", "IRI copied") : t("Copiar IRI", "Copy IRI")}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          </button>
        </div>
      ) : (
        <p className="og-details-note">
          {t("Valor literal. No es un recurso de la ontología, por eso no tiene IRI.", "Literal value. It is not an ontology resource, so it has no IRI.")}
        </p>
      )}

      {node.comment && <p className="og-details-comment">{node.comment}</p>}

      <div className="og-details-counts">
        <span>
          <strong>{outgoing.length}</strong> {t("salientes visibles", "visible outgoing")}
        </span>
        <span>
          <strong>{incoming.length}</strong> {t("entrantes visibles", "visible incoming")}
        </span>
      </div>

      {/*
        Los dos botones muestran su count: sin eso no hay forma de saber si
        expandir agrega tres nodos o cuarenta, ni cuanto se lleva retraer.
      */}
      {pendingCount > 0 && (
        <button
          className="button-ghost og-expand"
          type="button"
          onClick={onExpand}
          disabled={isExpanding}
          title={
            t("Vecinos: clases o individuos conectados a este nodo que todavía no están en el lienzo.", "Neighbors: classes or individuals connected to this node that are not on the canvas yet.") +
            (pendingCount > NEIGHBOR_PAGE_SIZE
              ? t(` Vienen de a ${NEIGHBOR_PAGE_SIZE}, así que hay que repetirlo.`, ` They are loaded ${NEIGHBOR_PAGE_SIZE} at a time, so repeat the action to load more.`)
              : "")
          }
        >
          <Network aria-hidden="true" />
          {isExpanding
            ? t("Expandiendo...", "Expanding...")
            : pendingCount <= NEIGHBOR_PAGE_SIZE
              ? `${t("Expandir", "Expand")} ${pendingCount} ${pendingCount === 1 ? t("vecino", "neighbor") : t("vecinos", "neighbors")}`
              : // El backend corta el abanico de un nodo, asi que prometer el
                // total era mentira: se traian los primeros y el boton seguia
                // diciendo lo mismo. Cada click trae un tramo.
                `${t("Expandir", "Expand")} ${NEIGHBOR_PAGE_SIZE} ${t("de", "of")} ${pendingCount} ${t("vecinos", "neighbors")}`}
        </button>
      )}

      {pendingCount > 0 && (
        <>
          <button
            className="button-ghost og-expand og-pick-toggle"
            type="button"
            onClick={togglePicking}
            aria-expanded={picking}
          >
            {picking ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            {t("Elegir cuáles", "Choose neighbors")}
          </button>

          {picking && (
            <div className="og-pick-list">
              {loadingCandidates && candidates.length === 0 ? (
                <p className="og-tree-hint">
                  <OntologySpinner size="small" /> {t("Cargando…", "Loading…")}
                </p>
              ) : candidatesError ? (
                <p className="oe-error-text">{candidatesError}</p>
              ) : notYetDrawn.length === 0 ? (
                <p className="og-tree-hint">{t("No quedan vecinos por traer.", "No more neighbors to load.")}</p>
              ) : (
                <ul>
                  {notYetDrawn.map((candidate) => (
                    <li key={candidate.node.id}>
                      <button
                        type="button"
                        onClick={() => onBringNeighbor(candidate)}
                        title={candidate.node.iri ?? candidate.node.label}
                      >
                        <span
                          className="og-kind-dot"
                          style={{
                            background: NODE_KIND_STYLES[candidate.node.kind].fill,
                            borderColor: NODE_KIND_STYLES[candidate.node.kind].stroke,
                          }}
                          aria-hidden="true"
                        />
                        <span className="og-pick-label">
                          {candidate.node.label}
                        </span>
                        <span className="og-pick-relation">
                          {candidate.edges.map((edge) => edge.label).join(", ")}
                        </span>
                        <Plus aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {nextOffset < total && (
                <button
                  className="button-ghost og-pick-more"
                  type="button"
                  onClick={() => loadCandidates(nextOffset)}
                  disabled={loadingCandidates}
                >
                  {loadingCandidates ? t("Cargando…", "Loading…") : `${t("Ver más", "View more")} (${total - nextOffset})`}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {collapsibleCount > 0 && (
        <button
          className="button-ghost og-expand"
          type="button"
          onClick={onCollapse}
          disabled={isExpanding}
        >
          <Minimize2 aria-hidden="true" />
          {`${t("Retraer", "Collapse")} ${collapsibleCount} ${collapsibleCount === 1 ? t("nodo", "node") : t("nodos", "nodes")}`}
        </button>
      )}

      {/*
        Retraer pliega lo que un nodo trajo y nunca se lleva al nodo, asi que lo
        que entro por el buscador no colgaba de nadie y no habia forma de
        sacarlo. Es del lienzo, no de la ontologia: nada se borra.
      */}
      <button
        className="button-ghost og-expand og-remove"
        type="button"
        onClick={onRemove}
        disabled={isExpanding}
        title={t("Lo saca del dibujo; no modifica la ontología", "Removes it from the canvas; it does not change the ontology")}
      >
        <Eraser aria-hidden="true" />
        {t("Quitar del lienzo", "Remove from canvas")}
      </button>

      {/*
        Los axiomas van antes que las relaciones: son la fuente, y el resto del
        panel es como el grafo los proyecta. Un literal no participa de ninguno.
      */}
      {node.kind !== "literal" && (
        <div className="og-axioms">
          <button
            className="og-axioms-head"
            type="button"
            onClick={toggleAxioms}
            aria-expanded={showAxioms}
          >
            <ChevronsUpDown aria-hidden="true" />
            <span>{t("Axiomas", "Axioms")}</span>
            {showAxioms ? (
              <ChevronDown aria-hidden="true" />
            ) : (
              <ChevronRight aria-hidden="true" />
            )}
          </button>

          {showAxioms && (
            <div className="og-axioms-body">
              {loadingAxioms ? (
                <p className="og-tree-hint">
                  <OntologySpinner size="small" /> {t("Cargando…", "Loading…")}
                </p>
              ) : axiomsError ? (
                <p className="oe-error-text">{axiomsError}</p>
              ) : axioms.length === 0 ? (
                <p className="og-tree-hint">{t("Sin axiomas.", "No axioms.")}</p>
              ) : (
                <>
                  <ul>
                    {axioms.map((axiom, index) => (
                      <li key={`${axiom}-${index}`}>
                        <code>{axiom}</code>
                      </li>
                    ))}
                  </ul>
                  {axiomsTruncated && (
                    <p className="og-tree-hint">
                      {t("Se muestran los primeros", "Showing the first")} {axioms.length}; {t("hay más.", "there are more.")}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div className="og-details-scroll">
        {outgoing.length > 0 && (
          <section>
            <h4 className="og-details-subtitle">{t("Relaciones salientes", "Outgoing relations")}</h4>
            {renderRelations(outgoing, "out")}
          </section>
        )}

        {incoming.length > 0 && (
          <section>
            <h4 className="og-details-subtitle">{t("Relaciones entrantes", "Incoming relations")}</h4>
            {renderRelations(incoming, "in")}
          </section>
        )}

        {outgoing.length === 0 && incoming.length === 0 && (
          <p className="og-details-note">
            {pendingCount > 0
              ? t("Todavía no hay relaciones dibujadas para este nodo. Expandilo para cargar sus relaciones.", "No relations have been drawn for this node yet. Expand it to load its relations.")
              : t("No hay relaciones dibujadas con los nodos y filtros actuales.", "No relations are drawn with the current nodes and filters.")}
          </p>
        )}
      </div>
    </aside>
  );
}
