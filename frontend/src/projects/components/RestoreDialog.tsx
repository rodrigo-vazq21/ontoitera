import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, GitCompare, Search } from "lucide-react";

import { englishError } from "../../api/serverErrors";
import { previewRevert, revertToCommit } from "../api/auditApi";
import { OntologySpinner } from "../../components/OntologySpinner";
import type { DiffRow, HistoryChange, RevertDiff, RevertHeaderRow } from "../api/auditApi";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ChangeLine } from "./auditAxiom";
import { mentionedIris, useEntityNames } from "./auditAxiomModel";
import type { EntryDocument } from "./auditAxiomModel";
import { useLanguage } from "../../i18n/LanguageContext";

/**
 * Una fila del diff con la forma de un cambio de la auditoría.
 *
 * Es lo que permite dibujarla con las mismas palabras que el detalle del
 * evento. El diff sale de dos lugares —la auditoría o la comparación de dos
 * archivos— y los dos traen sujeto, relación y objeto.
 */
function diffRowChange(row: DiffRow, tone: "in" | "out"): HistoryChange {
  return {
    change_type: tone === "in" ? "ADDED" : "DELETED",
    entity_type: row.subjectKind ?? "",
    entity_name: row.subject ?? "",
    canonical_axiom: row.canonical ?? "",
    value: {
      type: row.typeId,
      manchester: row.manchesterIris || row.manchester || row.logic,
      ...(row.sro ? { sro: row.sro } : {}),
    },
  };
}

/** Un cambio de la cabecera con la forma de uno de la auditoría. */
function headerChange(row: RevertHeaderRow): HistoryChange {
  return {
    change_type: row.before && row.after ? "MODIFIED" : row.after ? "ADDED" : "DELETED",
    entity_type: "OntologyHeader",
    entity_name: "",
    canonical_axiom: "",
    value: { type: "OntologyHeader", kind: row.kind, before: row.before, after: row.after },
  };
}

/** Un renombre con la forma de uno de la auditoría. */
function renameChange(rename: { old_iri: string; new_iri: string }): HistoryChange {
  return {
    change_type: "RENAMED",
    entity_type: "",
    entity_name: rename.new_iri,
    canonical_axiom: "",
    value: { type: "Rename", old_iri: rename.old_iri, new_iri: rename.new_iri },
  };
}

/** Cuantos axiomas trae cada pagina. Nada queda fuera de alcance: lo que no
 *  entra en la pagina se llega paginando o buscando. Cien se recorren con la
 *  rueda del mouse en la lista, sin tener que paginar a cada rato. */
const PAGE_SIZE = 100;

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(reason: unknown, fallback: string) {
  // Los motivos que el backend identifica con un código se muestran en el
  // idioma de la interfaz: sus mensajes están solo en español.
  const code = (reason as { code?: unknown } | null)?.code;
  if (code === "unsaved_changes_unknown") {
    return document.documentElement.lang === "en"
      ? "Could not check for unsaved changes. Please try again."
      : "No se pudo verificar si existen cambios sin guardar. Vuelva a intentar.";
  }
  if (document.documentElement.lang === "en" && code === "name_taken") {
    return "Another ontology in the project already uses that name. Choose another one.";
  }
  if (document.documentElement.lang === "en" && code === "invalid_name") {
    return "That file name is not valid.";
  }
  if (document.documentElement.lang === "en") return englishError(reason, fallback);
  return reason instanceof Error ? reason.message : fallback;
}

/**
 * Una de las dos columnas del diálogo: lo que entra o lo que se va.
 *
 * Recibe solo la página actual, no todas las filas del lado: el diff completo
 * puede tener decenas de miles de axiomas y se recorre paginando o buscando.
 *
 * Devuelve `null` cuando ese lado no mueve nada. Un componente que devuelve
 * `null` no dibuja nada, que es la forma de decir "acá no va nada" sin que
 * quien lo usa tenga que preguntarlo antes.
 */
function Side({
  title,
  rows,
  total,
  matched,
  filtering,
  tone,
  nameOf,
}: {
  title: string;
  /** Las filas de la pagina actual, no todas las del lado. */
  rows: DiffRow[];
  /** Cuantos axiomas mueve este lado en total. No cambia al buscar. */
  total: number;
  /** Cuantos pasan el filtro actual. Igual a `total` cuando no se busca. */
  matched: number;
  filtering: boolean;
  /** Verde para lo que entra, rojo para lo que se va. */
  tone: "in" | "out";
  /** Cómo nombrar cada entidad, con el modo "Mostrar como". */
  nameOf: (iri: string) => string;
}) {
  const { t } = useLanguage();
  if (total === 0) {
    return null;
  }

  return (
    <div className={`pr-side pr-side-${tone}`}>
      <h4>
        {title} <span>{total}</span> {total === 1 ? t("axioma", "axiom") : t("axiomas", "axioms")}
        {/* Al buscar se aclara cuantos de esos coinciden, para que el numero
            grande no se lea como si la busqueda hubiera cambiado el alcance. */}
        {filtering && (
          <em className="pr-matched">
            {matched === 0 ? t("ninguno coincide", "none match") : `${matched} ${t("coinciden", "match")}`}
          </em>
        )}
      </h4>
      <ul>
        {rows.map((row, index) => (
          <li key={`${row.canonical ?? row.manchester}-${index}`}>
            {/* Con las mismas palabras que la auditoría: lo que se apruebe acá
                es lo que después se lee en el evento de la restauración. */}
            <ChangeLine change={diffRowChange(row, tone)} nameOf={nameOf} />
          </li>
        ))}
      </ul>
      {rows.length === 0 && filtering && (
        <p className="pr-rest">{t("Sin coincidencias de este lado.", "No matches on this side.")}</p>
      )}
    </div>
  );
}

/**
 * Confirmacion de restaurar un estado anterior de la ontologia.
 *
 * El diff no se calcula solo: carga la otra ontologia entera y sobre una grande
 * son casi diez segundos. Se ofrece como un boton, para quien quiera verlo.
 * Restaurar no lo necesita —el backend lo calcula igual— asi que quien ya sabe a
 * donde va no espera de gusto.
 *
 * Nada de lo que hace este dialogo toca el proyecto: lo que lee va por
 * `git show`, asi que abrirlo y cancelar no cambia nada.
 */
export function RestoreDialog({
  projectId,
  commitId,
  commitLabel,
  laterCount,
  document = null,
  onCancel,
  onDone,
}: {
  /** El proyecto, para nombrar las entidades como en el resto de la pantalla. */
  projectId: number;
  /** Cuántos guardados posteriores del mismo archivo se deshacen. Sin el
   *  dato —desde otra pantalla— no se dice la cuenta. */
  laterCount?: number;
  commitId: number;
  /** Etiqueta del guardado (v0.2), que es como lo nombra el usuario. */
  commitLabel: string;
  /**
   * Los prefijos del documento de ese guardado, si su entrada los tiene: lo que
   * se restaura es ese documento, aunque hoy esté cargado otro.
   */
  document?: EntryDocument | null;
  onCancel: () => void;
  /** Se llama al restaurar bien, para refrescar la pantalla. */
  onDone: () => void;
}) {
  const { t } = useLanguage();
  const [paths, setPaths] = useState<string[]>([]);
  /**
   * Si la ontología de ese guardado se eliminó. Restaurarlo la recupera
   * entera: no hay un estado de hoy con el que comparar.
   */
  const [recovery, setRecovery] = useState<{ filename: string; name_taken: boolean } | null>(null);
  /** El nombre con que vuelve, si el suyo lo usa otra ontología. */
  const [recoveryName, setRecoveryName] = useState("");
  /** Si ese guardado es una eliminación: se vuelve al estado de antes. */
  const [beforeDeletion, setBeforeDeletion] = useState(false);
  const [diff, setDiff] = useState<RevertDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  /** Que no hubo nada que restaurar. Cerrar en silencio se lee como un fallo. */
  const [noop, setNoop] = useState(false);
  /** Lo que hay escrito en el buscador. Se aplica al confirmar, no al tipear:
   *  cada busqueda recalcula el diff del lado del servidor. */
  const [draftQuery, setDraftQuery] = useState("");
  /** La busqueda que produjo el diff que se esta mostrando. */
  const [query, setQuery] = useState("");
  /** Cuantas filas se saltearon. Avanza y retrocede de a PAGE_SIZE. */
  const [offset, setOffset] = useState(0);
  /** La lista que se desplaza. Al cambiar de pagina vuelve arriba: si no, la
   *  pagina nueva se veria desde el final, donde quedo la anterior. */
  // Ref a un elemento del DOM: React guarda el nodo en `current` a través de
  // `ref={...}`. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const listRef = useRef<HTMLDivElement>(null);

  // Solo el nombre del archivo, que se resuelve sin tocar el gateway. El diff
  // es otra cosa y va aparte, a pedido.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let cancelled = false;
    setDiff(null);
    setNoop(false);

    previewRevert(commitId, "file", false)
      .then((preview) => {
        if (cancelled) return;
        setPaths(preview.paths);
        setRecovery(preview.recovery ?? null);
        setBeforeDeletion(Boolean(preview.before_deletion));
        if (preview.recovery?.name_taken) {
          setRecoveryName(preview.recovery.filename.replace(/\.owl$/i, "") + "-recuperada.owl");
        }
      })
      .catch((reason) => {
        if (!cancelled) setError(errorMessage(reason, t("No fue posible leer el archivo, contacte a un administrador", "The file could not be read. Contact an administrator.")));
      });

    return () => {
      cancelled = true;
    };
  }, [commitId, t]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /** Pide una pagina del diff.
   *
   * El diff se calcula entero del lado del servidor y lo que viaja es el tramo
   * pedido, asi que cambiar de pagina o buscar es otra llamada. Se hace asi y
   * no filtrando en el navegador porque el diff completo puede tener decenas de
   * miles de axiomas.
   */
  const load = (nextQuery: string, nextOffset: number) => {
    setLoadingDiff(true);
    setError("");
    previewRevert(commitId, "file", true, {
      q: nextQuery,
      offset: nextOffset,
      limit: PAGE_SIZE,
    })
      .then((preview) => {
        setDiff(preview.diff);
        setPaths(preview.paths);
        setQuery(nextQuery);
        setOffset(nextOffset);
        listRef.current?.scrollTo({ top: 0 });
      })
      .catch((reason) => {
        setError(errorMessage(reason, t("No fue posible calcular el cambio, contacte a un administrador", "The change could not be calculated. Contact an administrator.")));
      })
      .finally(() => setLoadingDiff(false));
  };

  const calculate = () => load("", 0);

  /** Buscar vuelve a la primera pagina: quedarse en la 5 de un resultado que
   *  tiene 2 filas mostraria una lista vacia sin explicar por que. */
  const search = () => load(draftQuery, 0);

  const goTo = (nextOffset: number) => load(query, Math.max(nextOffset, 0));

  const restore = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await revertToCommit(
        commitId,
        "file",
        "",
        recovery?.name_taken ? recoveryName.trim() : undefined,
      );
      if (result.commit === null) {
        setNoop(true);
        setSaving(false);
        return;
      }
      onDone();
    } catch (reason) {
      setError(errorMessage(reason, t("No fue posible restaurar, contacte a un administrador", "The ontology could not be restored. Contact an administrator.")));
      setSaving(false);
    }
  };

  // Los renombres cuentan: restaurar un estado donde una entidad se llamaba
  // distinto no agrega ni saca ningun axioma, pero cambia la ontologia. Sin
  // mirarlos, el dialogo listaba los renombres abajo y arriba decia que no
  // cambiaba nada, con el boton de restaurar apagado. La cabecera, igual: un
  // estado que solo difería en un prefijo no se podía restaurar.
  const empty =
    diff !== null
    && diff.added_total === 0
    && diff.removed_total === 0
    && diff.renames_total === 0
    && (diff.header ?? []).length === 0;

  // Las mudanzas de espacio de nombres vienen resumidas del servidor, contadas
  // sobre todos los renombres; los sueltos, de a una página como los axiomas.
  const renameGroups = diff?.rename_groups ?? [];
  const looseRenames = diff?.renames ?? [];

  // Las entidades se nombran como en la auditoría y el editor: con el modo
  // "Mostrar como". Se piden solo las de la página que se está viendo.
  const namer = useEntityNames(
    projectId,
    diff === null
      ? []
      : [
          ...diff.added.map((row) => diffRowChange(row, "in")),
          ...diff.removed.map((row) => diffRowChange(row, "out")),
          ...looseRenames.map(renameChange),
        ].flatMap((change) => mentionedIris(change)),
    document,
  );

  // Las tres listas se paginan juntas, asi que la cantidad de paginas la manda
  // la mas larga; las otras simplemente se quedan sin filas antes.
  const longest = diff === null
    ? 0
    : Math.max(diff.added_matched, diff.removed_matched, diff.renames_matched);
  const pages = Math.ceil(longest / PAGE_SIZE);

  // Una ontología eliminada vuelve entera, con su identidad: no hay diff que
  // mostrar, sino qué vuelve y con qué nombre.
  if (recovery !== null) {
    const nameNeeded = recovery.name_taken;
    return (
      <ConfirmDialog
        title={`${t("Recuperar", "Recover")} ${recovery.filename}`}
        confirmLabel={t("Recuperar", "Recover")}
        busy={saving}
        confirmDisabled={noop || (nameNeeded && !recoveryName.trim())}
        onConfirm={restore}
        onCancel={onCancel}
      >
        {error && <p className="oe-error-text">{error}</p>}
        <p>
          <strong>{recovery.filename}</strong>{" "}
          {t("se eliminó del proyecto. Vuelve con el contenido", "was deleted from the project. It comes back with its content")}{" "}
          {beforeDeletion
            ? t("que tenía antes de eliminarse", "from before it was deleted")
            : `${t("del guardado", "from save")} ${commitLabel}`}
          , {t("en un guardado nuevo.", "in a new save.")}
        </p>
        <p className="pr-note">
          {t(
            "Es la misma ontología: sus guardados anteriores, su historia y sus vistas de grafo siguen siendo suyos. No se abre sola en el editor, salvo que no haya ninguna abierta.",
            "It is the same ontology: its earlier saves, history and graph views remain its own. It does not open in the editor by itself unless none is open.",
          )}
        </p>
        {nameNeeded && (
          <label className="oe-form-field">
            {t(
              `Otra ontología del proyecto ya se llama ${recovery.filename}. Nombre con el que vuelve:`,
              `Another ontology in the project is already named ${recovery.filename}. Name to bring it back with:`,
            )}
            <input
              value={recoveryName}
              disabled={saving}
              onChange={(event) => setRecoveryName(event.target.value)}
            />
          </label>
        )}
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      title={
        beforeDeletion
          ? `${t("Volver a antes de", "Restore state before")} ${commitLabel}`
          : `${t("Volver al estado de", "Restore state from")} ${commitLabel}`
      }
      confirmLabel={`${t("Restaurar", "Restore")} ${commitLabel}`}
      busy={saving}
      confirmDisabled={loadingDiff || empty || noop}
      cardClassName="modal-card-restore"
      onConfirm={restore}
      onCancel={onCancel}
    >
      {error && <p className="oe-error-text">{error}</p>}

      {/*
        No hay selector de alcance: cada guardado toca exactamente un archivo
        —importar y guardar commitean uno solo, y el estado del editor esta
        ignorado— asi que ofrecer "todos los que toco" era otra opcion para lo
        mismo. El backend sigue aceptando el alcance por si algun dia un
        guardado mueve varios.
      */}
      {paths.length > 0 && (
        <p className="pr-paths">
          {t("Archivo", "File")}: <code>{paths.join(", ")}</code>
        </p>
      )}

      {noop ? (
        <p>{t("La ontología ya estaba en ese estado: no hubo nada que restaurar.", "The ontology was already in that state: there was nothing to restore.")}</p>
      ) : diff === null ? (
        <button
          className="button-ghost pr-calculate"
          type="button"
          onClick={calculate}
          disabled={loadingDiff || saving}
        >
          {loadingDiff ? (
            <>
              <OntologySpinner size="small" /> {t("Calculando…", "Calculating…")}
            </>
          ) : (
            <>
              <GitCompare aria-hidden="true" /> {t("Ver qué cambia", "Preview changes")}
            </>
          )}
        </button>
      ) : empty ? (
        <p>{t("La ontología ya está en ese estado: no hay nada que restaurar.", "The ontology is already in that state: there is nothing to restore.")}</p>
      ) : (
        <>
          {/*
            Buscar es la forma practica de inspeccionar un cambio grande: nadie
            recorre tres mil axiomas de a cien, pero si quiere confirmar que
            "esa clase" esta —o no esta— entre los que se mueven.
          */}
          <div className="pr-search">
            <div className="pr-search-box">
              <Search aria-hidden="true" />
              <input
                type="search"
                value={draftQuery}
                placeholder={t("Buscar por nombre o IRI…", "Search by name or IRI…")}
                onChange={(event) => setDraftQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    search();
                  }
                }}
                disabled={loadingDiff || saving}
              />
            </div>
            <button
              className="button-ghost"
              type="button"
              onClick={search}
              disabled={loadingDiff || saving}
            >
              {t("Buscar", "Search")}
            </button>
          </div>

          {/*
            "Vuelven" y "se van" no se entendian solos: hay que decir respecto
            de que, y que la cuenta es de axiomas y no de clases.

            Es lo único del diálogo que se desplaza: el buscador, el paginador
            y los botones quedan siempre a la vista.
          */}
          <div className="pr-diff" ref={listRef}>
            <Side
              title={t("Se agregan", "Added")}
              rows={diff.added}
              total={diff.added_total}
              matched={diff.added_matched}
              filtering={query !== ""}
              tone="in"
              nameOf={namer.nameOf}
            />
            <Side
              title={t("Se quitan", "Removed")}
              rows={diff.removed}
              total={diff.removed_total}
              matched={diff.removed_matched}
              filtering={query !== ""}
              tone="out"
              nameOf={namer.nameOf}
            />

            {/*
              Los renombres van aparte y despues, porque no son axiomas sino
              substituciones: se aplican una vez movidos los axiomas. Al reves,
              una entidad renombrada podria chocar con otra que todavia no se
              quito. Los sueltos se paginan y se filtran como los axiomas:
              deshacer un cambio de espacio de nombres son miles.
            */}
            {diff.renames_total > 0 && (
              // Mismo formato que los dos lados de arriba: encabezado con la
              // cuenta y la lista de filas. Lo que cambia es el color, que acá es
              // neutro —un renombre no es un alta ni una baja, la entidad sigue
              // estando—, igual que la marca de renombre en el historial.
              <div className="pr-side pr-side-rename">
                <h4>
                  {t("Vuelven a llamarse", "Renamed back")} <span>{diff.renames_total}</span>{" "}
                  {diff.renames_total === 1 ? t("entidad", "entity") : t("entidades", "entities")}
                </h4>
                <ul>
                  {/* Los que mudan de un espacio de nombres a otro, en una línea
                      cada mudanza, como después los muestra la auditoría. */}
                  {renameGroups.map((group) => (
                    <li key={`${group.old_namespace} ${group.new_namespace}`}>
                      <span className="pr-namespace">
                        <span>{t("Espacio de nombres", "Namespace")}</span>
                        <code title={group.old_namespace}>{group.old_namespace}</code>
                        <span aria-label={t("pasa a", "changes to")}>→</span>
                        <code title={group.new_namespace}>{group.new_namespace}</code>
                        <small>
                          {group.count} {group.count === 1 ? t("entidad", "entity") : t("entidades", "entities")}
                        </small>
                      </span>
                    </li>
                  ))}
                  {looseRenames.map((rename) => (
                    <li key={`${rename.old_iri}-${rename.new_iri}`}>
                      <ChangeLine change={renameChange(rename)} nameOf={namer.nameOf} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {pages > 1 && (
            <div className="pr-pager">
              <button
                className="button-ghost"
                type="button"
                onClick={() => goTo(offset - PAGE_SIZE)}
                disabled={offset === 0 || loadingDiff || saving}
              >
                <ChevronLeft aria-hidden="true" /> {t("Anterior", "Previous")}
              </button>
              <span>
                {offset + 1}–{Math.min(offset + PAGE_SIZE, longest)} {t("de", "of")} {longest}
              </span>
              <button
                className="button-ghost"
                type="button"
                onClick={() => goTo(offset + PAGE_SIZE)}
                disabled={offset + PAGE_SIZE >= longest || loadingDiff || saving}
              >
                {t("Siguiente", "Next")} <ChevronRight aria-hidden="true" />
              </button>
            </div>
          )}

          {/* La cabecera del documento: su IRI, la de versión, prefijos,
              imports y anotaciones. No son axiomas, pero restaurar también
              los vuelve a como estaban. Va después del paginador y fuera de la
              lista: no se pagina ni se busca, y entre la lista y el paginador
              parecía que "Siguiente" también la recorría. */}
          {(diff.header ?? []).length > 0 && (
            <div className="pr-side pr-side-rename pr-header">
              <h4>
                {t("Cambia en la ontología", "Ontology data changed")} <span>{(diff.header ?? []).length}</span>{" "}
                {(diff.header ?? []).length === 1 ? t("dato", "item") : t("datos", "items")}
              </h4>
              <ul>
                {(diff.header ?? []).map((row, index) => (
                  <li key={`${row.kind}-${index}`}>
                    <ChangeLine change={headerChange(row)} nameOf={namer.nameOf} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {/*
        Es lo que más sorprende de la operación, así que se dice antes y no
        después: la historia no se toca, se le agrega un guardado.
      */}
      <p className="pr-note">
        {beforeDeletion ? (
          <>
            {t("La ontología queda como estaba", "The ontology will match its state")} <strong>{t("antes", "before")}</strong> {t("de eliminarse en", "it was deleted in")} {commitLabel}.
          </>
        ) : (
          <>
            {t("La ontología queda como quedó", "The ontology will match its state")} <strong>{t("después", "after")}</strong> {t("del guardado", "save")} {commitLabel}.
          </>
        )}
        {laterCount !== undefined && laterCount > 0 && (
          <>
            {" "}{t("Se deshace lo que hicieron", "This undoes the work from")} {laterCount === 1
              ? t("el guardado posterior", "the later save")
              : `${t("los", "the")} ${laterCount} ${t("guardados posteriores", "later saves")}`} {t("en este archivo", "in this file")}.
          </>
        )}{" "}
        {t("No se borra nada: se crea un guardado nuevo con ese contenido y los anteriores siguen en el historial, así que se puede volver a cualquiera de ellos.", "Nothing is deleted: a new save is created with that content, and earlier saves remain in the history so any of them can be restored.")}
      </p>
    </ConfirmDialog>
  );
}
