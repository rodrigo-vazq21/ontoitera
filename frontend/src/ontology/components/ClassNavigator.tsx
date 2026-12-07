import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";

import { ClassDot } from "../../components/ClassDot";
import { OntologySpinner } from "../../components/OntologySpinner";
import { fetchGraphClasses } from "../api/ontologyGraphApi";
import type { GraphClassLevel, GraphClassNode } from "../api/ontologyGraphApi";
import { entityDisplayName } from "../iri";
import { useLanguage } from "../../i18n/LanguageContext";

/**
 * Arbol de clases para ubicarse dentro de la ontologia.
 *
 * El grafo se recorre expandiendo vecinos, y eso alcanza para moverse cerca,
 * pero no para llegar a una clase puntual entre decenas de miles. Este panel es
 * el atajo: se baja por la jerarquia y al elegir una clase el grafo se arma
 * alrededor de ella.
 *
 * Cada rama se pide cuando se abre, no de entrada. El arbol del editor manda
 * las 38.000 clases de golpe; aca solo viaja el nivel que se esta mirando. Lo
 * que se muestra, en cambio, es lo mismo: la misma jerarquia —con la herencia
 * que vive adentro de una equivalencia—, el mismo circulo por clase y la misma
 * marca cuando la rama sale de una definicion.
 */
export function ClassNavigator({
  projectId,
  selectedId,
  renderingVersion,
  onPick,
}: {
  projectId: number;
  /** Nodo seleccionado en el grafo, para resaltarlo si esta en el arbol. */
  selectedId: string | null;
  /**
   * Cambia cada vez que cambia "Mostrar como", o que otra persona cambia la
   * ontologia.
   *
   * Los nombres vienen resueltos del gateway, asi que cambiar de modo obliga a
   * volver a pedir lo que ya estaba abierto; y lo abierto puede tener clases
   * que ya no estan, o no tener las nuevas.
   */
  renderingVersion: number;
  /** Arma el grafo alrededor de la clase elegida. */
  onPick: (iri: string) => void;
}) {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  // Niveles ya traidos, por IRI del padre. La cadena vacia son las raices.
  const [branches, setBranches] = useState<Record<string, GraphClassLevel>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState<Set<string>>(() => new Set());

  const load = (parent: string) => {
    const cached = branches[parent];
    // Un nivel que fallo se vuelve a pedir cuando se lo abre de nuevo: el
    // gateway pudo haberse levantado desde entonces. Uno que llego bien no.
    if (cached && !cached.error) {
      return;
    }
    setLoading((current) => new Set(current).add(parent));
    fetchGraphClasses(projectId, parent || undefined)
      .then((level) => {
        setBranches((current) => ({ ...current, [parent]: level }));
      })
      .finally(() => {
        setLoading((current) => {
          const next = new Set(current);
          next.delete(parent);
          return next;
        });
      });
  };

  // Las raices se piden al abrir el panel, no al montar la pantalla: si nadie
  // lo abre, no se gasta una consulta.
  //
  // Misma excepcion que el resto de los cargadores del proyecto: `load` pide
  // datos async y recien despues actualiza el estado, que la regla no distingue
  // de un setState sincrono.
  /* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
  useEffect(() => {
    if (isOpen) {
      load("");
    }
  }, [isOpen, projectId]);
  // Cambiar "Mostrar como" renombra lo que ya estaba abierto: se vuelve a pedir
  // cada nivel traido, sin cerrar ninguna rama. La primera vez no hay nada
  // traido y no se pide nada.
  useEffect(() => {
    const parents = Object.keys(branches);
    if (parents.length === 0) {
      return;
    }
    let cancelled = false;
    Promise.all(
      parents.map((parent) =>
        fetchGraphClasses(projectId, parent || undefined).then((level) => [parent, level] as const),
      ),
    ).then((levels) => {
      if (!cancelled) {
        setBranches(Object.fromEntries(levels));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [renderingVersion]);
  /* eslint-enable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

  // Todas las filas ya traidas, para poder nombrar al padre en el aviso de una
  // rama derivada: el nivel de abajo no viaja con los datos del de arriba.
  // `useMemo` guarda el resultado y lo recalcula solo si cambia `branches`.
  const rowsByIri = useMemo(() => {
    const index = new Map<string, GraphClassNode>();
    Object.values(branches).forEach((level) => {
      level.classes?.forEach((item) => index.set(item.id, item));
    });
    return index;
  }, [branches]);

  const displayName = (item: GraphClassNode) => item.label;

  const parentName = (iri: string) => {
    const row = rowsByIri.get(iri);
    return row ? displayName(row) : entityDisplayName(iri);
  };

  const toggle = (iri: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(iri)) {
        next.delete(iri);
      } else {
        next.add(iri);
        load(iri);
      }
      return next;
    });
  };

  const renderLevel = (parent: string, depth: number) => {
    const level = branches[parent];
    const indent = { paddingLeft: 12 + depth * 20 };

    if (loading.has(parent)) {
      return (
        <p className="og-tree-hint" style={indent}>
          <OntologySpinner size="small" /> {t("Cargando…", "Loading…")}
        </p>
      );
    }

    if (!level) {
      return null;
    }

    if (level.error) {
      return (
        <p className="og-tree-hint og-tree-error" style={indent}>
          {level.error}
        </p>
      );
    }

    if (level.classes.length === 0) {
      return (
        <p className="og-tree-hint" style={indent}>
          {t("Sin clases.", "No classes.")}
        </p>
      );
    }

    // Se ordena por el nombre que se ve, como el arbol del editor. El gateway
    // ya los manda en ese orden; ordenar aca tambien cuesta poco y no depende
    // de que la respuesta llegue ordenada.
    const rows = [...level.classes].sort((a, b) =>
      displayName(a).localeCompare(displayName(b)),
    );

    return (
      <>
        {rows.map((item) => (
          <div key={item.id}>
            <div
              className={`og-tree-row ${selectedId === item.id ? "og-tree-row-active" : ""}`}
              style={{ paddingLeft: 12 + depth * 20 }}
            >
              <button
                className="og-tree-toggle"
                type="button"
                onClick={() => item.has_children && toggle(item.id)}
                aria-label={
                  item.has_children
                    ? expanded.has(item.id)
                      ? t("Contraer", "Collapse")
                      : t("Expandir", "Expand")
                    : undefined
                }
                tabIndex={item.has_children ? 0 : -1}
              >
                {item.has_children ? (
                  expanded.has(item.id) ? (
                    <ChevronDown aria-hidden="true" />
                  ) : (
                    <ChevronRight aria-hidden="true" />
                  )
                ) : null}
              </button>
              <button
                className="og-tree-label"
                type="button"
                onClick={() => onPick(item.iri)}
                title={item.iri}
              >
                <ClassDot
                  defined={item.derived}
                  title={
                    item.derived
                      ? t(`Hereda de ${parentName(parent)} por su definición, no por un axioma SubClassOf`, `Inherits from ${parentName(parent)} through its definition, not through a SubClassOf axiom`)
                      : undefined
                  }
                />
                {displayName(item)}
              </button>
            </div>
            {expanded.has(item.id) && renderLevel(item.id, depth + 1)}
          </div>
        ))}

        {/*
          Un nivel puede tener miles de hijas y solo llegan las primeras. Sin
          este aviso el arbol mentia: parecia que la rama terminaba ahi.
        */}
        {level.truncated && (
          <p className="og-tree-hint" style={indent}>
            {t("Mostrando", "Showing")} {level.classes.length} {t("de", "of")} {level.total}. {t("Usá el buscador para llegar a una clase puntual.", "Use search to find a specific class.")}
          </p>
        )}
      </>
    );
  };

  return (
    <div className={`og-tree-panel ${isOpen ? "" : "og-tree-panel-collapsed"}`}>
      <button
        className="og-tree-head"
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        aria-expanded={isOpen}
      >
        <ListTree aria-hidden="true" />
        <span>{t("Clases", "Classes")}</span>
        {isOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>

      {isOpen && <div className="og-tree-body">{renderLevel("", 0)}</div>}
    </div>
  );
}
