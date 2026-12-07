import { useState } from "react";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";

import { Dropdown } from "./Dropdown";
import { FormDialog } from "./FormDialog";
import { localName } from "../ontology/iri";
import {
  DEFAULT_LANGUAGES,
  invalidLanguages,
  languagesToText,
  textToLanguages,
} from "../ontology/rendering";
import type { RenderMode, Rendering, RenderingOptions } from "../ontology/rendering";
import { useLanguage } from "../i18n/LanguageContext";

/** Los cuatro modos, con un ejemplo de cómo queda Margherita en cada uno. */
const MODES: { mode: RenderMode; label: string; example: string }[] = [
  { mode: "short", label: "Nombre corto de la IRI", example: "Margherita" },
  { mode: "prefixed", label: "Nombre con prefijo", example: "pizza:Margherita" },
  {
    mode: "annotation",
    label: "Por propiedad de anotación",
    example: "El valor de la primera propiedad de la lista que tenga uno: Pizza Margherita",
  },
  {
    mode: "prefixed_annotation",
    label: "Por propiedad de anotación con prefijo",
    example: "Lo mismo, con el prefijo de la entidad adelante: pizza:Pizza Margherita",
  },
];

/** Una fila de la lista mientras se edita: los idiomas van como texto hasta guardar. */
type Row = { iri: string; languages: string };

/** Una opción de radio, con el aspecto de las del diálogo de preferencias. */
function ModeOption({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="oe-checkbox-row oe-naming-option">
      <input type="radio" name="rendering-mode" checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

/**
 * La configuración entera de "Mostrar como".
 *
 * Es la pestaña Renderer de las preferencias de Protégé: el modo, y para los
 * dos que nombran por anotación, la lista ordenada de propiedades. Cada una
 * lleva su propia lista ordenada de idiomas —Protégé guarda una sola para
 * todas—, que se edita al elegirla en la lista, como el "Set Language" de su
 * diálogo de anotaciones.
 *
 * Los idiomas se escriben como en Protégé, `es, es-ES, !, en`, donde `!` son
 * los valores sin idioma; vacío acepta cualquiera. Toda propiedad arranca con
 * el orden por defecto de Protégé, y desde ahí se edita.
 *
 * La lista se guarda aunque el modo no la use, así que pasar un rato al nombre
 * corto no la pierde.
 *
 * Args (props):
 *   options: las propiedades que usa la ontología, con sus idiomas.
 *   value: la configuración actual.
 *   onSave: guardarla; resuelve a false si no se pudo, y entonces el diálogo
 *     queda abierto.
 *   onCancel: cerrar sin guardar.
 *
 * Returns:
 *   El diálogo.
 */
export function RenderingDialog({
  options,
  value,
  onSave,
  onCancel,
}: {
  options: RenderingOptions;
  value: Rendering;
  onSave: (rendering: Rendering) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { language, t } = useLanguage();
  const [mode, setMode] = useState<RenderMode>(value.mode);
  const [rows, setRows] = useState<Row[]>(() =>
    value.annotations.map((annotation) => ({
      iri: annotation.iri,
      languages: languagesToText(annotation.languages),
    })),
  );
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const byAnnotation = mode === "annotation" || mode === "prefixed_annotation";
  const propertyOf = (iri: string) => options.properties.find((property) => property.iri === iri);
  const propertyName = (iri: string) => propertyOf(iri)?.name ?? localName(iri);
  const row = rows[Math.min(selected, rows.length - 1)];
  const selectedIndex = Math.min(selected, rows.length - 1);

  const moveRow = (from: number, to: number) => {
    if (to < 0 || to >= rows.length) return;
    setRows((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setSelected(to);
  };

  const remove = (index: number) => {
    setRows((current) => current.filter((_, i) => i !== index));
    setSelected((current) => Math.max(0, current > index ? current - 1 : current));
  };

  const add = (iri: string) => {
    // Arranca con el orden por defecto, como en Protégé; desde ahí se edita.
    setRows((current) => [...current, { iri, languages: languagesToText([...DEFAULT_LANGUAGES]) }]);
    setSelected(rows.length);
  };

  const changeLanguages = (text: string) => {
    setRows((current) =>
      current.map((row, i) => (i === selectedIndex ? { ...row, languages: text } : row)),
    );
  };

  const save = async () => {
    if (byAnnotation && rows.length === 0) {
      setError(t("Agregá al menos una propiedad de anotación para nombrar por ella.", "Add at least one annotation property to render entities by annotation."));
      return;
    }
    for (const row of rows) {
      const invalid = invalidLanguages(row.languages);
      if (invalid.length > 0) {
        setError(t(`En ${propertyName(row.iri)}, "${invalid[0]}" no es un código de idioma.`, `In ${propertyName(row.iri)}, "${invalid[0]}" is not a valid language code.`));
        return;
      }
    }
    setError(null);
    setSaving(true);
    try {
      const saved = await onSave({
        mode,
        annotations: rows.map((row) => ({ iri: row.iri, languages: textToLanguages(row.languages) })),
      });
      // El aviso de la pantalla queda detrás del fondo del diálogo: sin esto,
      // un guardado que falla parecía un botón que no hace nada.
      if (!saved) {
        setError(t("No se pudo guardar. Revisá la conexión y probá de nuevo.", "Could not save. Check your connection and try again."));
      }
    } finally {
      setSaving(false);
    }
  };

  const available = options.properties.filter(
    (property) => !rows.some((row) => row.iri === property.iri),
  );

  return (
    <FormDialog
      title={t("Mostrar como", "Display as")}
      subtitle={t("Cómo se nombran las entidades en el editor, el grafo y la auditoría. Es solo para vos.", "Choose how entities are named in the editor, graph, and audit. This preference is only for you.")}
      submitLabel={t("Guardar", "Save")}
      busy={saving}
      error={error}
      cardClassName="modal-card-wide"
      onCancel={onCancel}
      onSubmit={save}
    >
      <fieldset className="oe-naming-group">
        <legend>{t("Nombrar por", "Render by")}</legend>
        <div className="oe-naming-options oe-naming-options-stacked">
          {MODES.map((item) => (
            <ModeOption key={item.mode} checked={mode === item.mode} onChange={() => setMode(item.mode)}>
              <span className="oe-naming-option-text">
                {language === "en" ? ({ short: "IRI short name", prefixed: "Prefixed name", annotation: "Annotation property", prefixed_annotation: "Prefixed annotation property" } as const)[item.mode] : item.label}
                <span className="oe-naming-option-detail">{language === "en" ? ({ short: "Margherita", prefixed: "pizza:Margherita", annotation: "The first available value from the property list: Pizza Margherita", prefixed_annotation: "The same value with the entity prefix: pizza:Pizza Margherita" } as const)[item.mode] : item.example}</span>
              </span>
            </ModeOption>
          ))}
        </div>
      </fieldset>

      <fieldset className="oe-naming-group" disabled={!byAnnotation}>
        <legend>{t("Propiedades de anotación", "Annotation properties")}</legend>
        <p className="oe-form-hint">
          {t("En orden de preferencia: gana la primera que tenga un valor en uno de sus idiomas. Sin ninguno, se usa el nombre", "In preference order: the first property with a value in one of its languages wins. If none has a value, the")} {mode === "prefixed_annotation" ? t("con prefijo", "prefixed name") : t("corto", "short name")} {language === "en" ? "is used." : "."}
        </p>

        <ol className="rd-annotations">
          {rows.map((row, index) => (
            <li
              key={row.iri}
              className={`rd-annotation ${index === selectedIndex ? "is-selected" : ""}`.trim()}
            >
              <button
                className="rd-annotation-name"
                type="button"
                onClick={() => setSelected(index)}
                title={row.iri}
                aria-pressed={index === selectedIndex}
              >
                <span>{propertyName(row.iri)}</span>
                <span className="rd-annotation-languages">
                  {textToLanguages(row.languages).length === 0
                    ? t("cualquier idioma", "any language")
                    : row.languages}
                </span>
              </button>
              <span className="rd-annotation-actions">
                <button
                  className="oe-icon-button"
                  type="button"
                  onClick={() => moveRow(index, index - 1)}
                  disabled={index === 0}
                  aria-label={`${t("Subir", "Move up")} ${propertyName(row.iri)}`}
                  title={t("Subir", "Move up")}
                >
                  <ArrowUp aria-hidden="true" />
                </button>
                <button
                  className="oe-icon-button"
                  type="button"
                  onClick={() => moveRow(index, index + 1)}
                  disabled={index === rows.length - 1}
                  aria-label={`${t("Bajar", "Move down")} ${propertyName(row.iri)}`}
                  title={t("Bajar", "Move down")}
                >
                  <ArrowDown aria-hidden="true" />
                </button>
                <button
                  className="oe-icon-button"
                  type="button"
                  onClick={() => remove(index)}
                  aria-label={`${t("Quitar", "Remove")} ${propertyName(row.iri)}`}
                  title={t("Quitar", "Remove")}
                >
                  <X aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ol>

        {available.length > 0 && (
          <Dropdown
            className="rd-add"
            value=""
            placeholder={t("Agregar una propiedad…", "Add a property…")}
            options={available.map((property) => ({
              value: property.iri,
              label: property.name,
              hint: property.count > 0 ? `${property.count}` : t("sin valores", "no values"),
              title: property.iri,
            }))}
            onChange={add}
            ariaLabel={t("Agregar una propiedad de anotación", "Add an annotation property")}
          />
        )}

        {row && (
          <div className="rd-languages">
            <label className="oe-form-field">
              <span>{t("Idiomas de", "Languages for")} {propertyName(row.iri)}, {t("en orden", "in order")}</span>
              <input
                type="text"
                value={row.languages}
                onChange={(event) => changeLanguages(event.target.value)}
                // Vacío no es el orden por defecto: acepta cualquier idioma, y
                // el campo tiene que decirlo.
                placeholder={t("Cualquier idioma", "Any language")}
                spellCheck={false}
              />
            </label>
          </div>
        )}
      </fieldset>
    </FormDialog>
  );
}
