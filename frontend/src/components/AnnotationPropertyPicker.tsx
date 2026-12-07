import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";

import { FormDialog } from "./FormDialog";
import type { RenderingProperty } from "../ontology/rendering";
import { useLanguage } from "../i18n/LanguageContext";

/** Cuántos idiomas se nombran al costado antes de resumir con "y N más". */
const LANGUAGES_SHOWN = 4;

/**
 * Lo que dice una propiedad al costado: cuántos valores tiene y en qué idiomas.
 *
 * Args:
 *   property: la propiedad, con sus idiomas.
 *
 * Returns:
 *   "95 valores · en, pt", o "sin valores".
 */
function propertyHint(property: RenderingProperty, language: "es" | "en"): string {
  if (property.count === 0) {
    return language === "en" ? "no values" : "sin valores";
  }
  const codes = property.languages.map((language) => language.code || "!");
  const languages =
    codes.length > LANGUAGES_SHOWN
      ? `${codes.slice(0, LANGUAGES_SHOWN).join(", ")} ${language === "en" ? "and" : "y"} ${codes.length - LANGUAGES_SHOWN} ${language === "en" ? "more" : "más"}`
      : codes.join(", ");
  return `${property.count} ${property.count === 1 ? (language === "en" ? "value" : "valor") : (language === "en" ? "values" : "valores")} · ${languages}`;
}

/**
 * Elegir por qué propiedad de anotación nombrar.
 *
 * Es el submenú "Render by annotation property" de Protégé, en un diálogo:
 * son todas las que lista la pestaña de propiedades de anotación, y no entran
 * en el desplegable de la barra. Primero las que la ontología usa, con cuántos
 * valores tienen y en qué idiomas; después las que no tienen ninguno, que se
 * pueden elegir igual pero no nombran nada hasta que alguien las use.
 *
 * Elegir una la pone primera en la lista de "Mostrar como" y cierra. El orden
 * del resto y los idiomas de cada una se ajustan en "Personalizar…".
 *
 * Args (props):
 *   properties: todas las propiedades de anotación, con sus idiomas.
 *   current: la que nombra ahora, para marcarla; vacío si no se nombra por una.
 *   onPick: nombrar por esa.
 *   onCustomize: abrir la configuración entera.
 *   onCancel: cerrar sin elegir.
 *
 * Returns:
 *   El diálogo.
 */
export function AnnotationPropertyPicker({
  properties,
  current,
  onPick,
  onCustomize,
  onCancel,
}: {
  properties: RenderingProperty[];
  current: string;
  onPick: (iri: string) => void;
  onCustomize: () => void;
  onCancel: () => void;
}) {
  const { language, t } = useLanguage();
  const [query, setQuery] = useState("");

  // Se busca en el nombre con prefijo y en la IRI entera: quien viene de otra
  // herramienta puede conocerla por cualquiera de las dos.
  // `useMemo` guarda el resultado y lo recalcula solo si cambian las
  // dependencias del final. La función devuelve un par que se destructura en
  // dos constantes.
  const [used, unused] = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = properties.filter(
      (property) =>
        !needle ||
        property.name.toLowerCase().includes(needle) ||
        property.iri.toLowerCase().includes(needle),
    );
    return [
      matching.filter((property) => property.count > 0),
      matching.filter((property) => property.count === 0),
    ];
  }, [properties, query]);

  const renderRow = (property: RenderingProperty) => (
    <li key={property.iri}>
      <button
        className={`rd-picker-row ${property.iri === current ? "is-current" : ""} ${
          property.count === 0 ? "is-empty" : ""
        }`.trim()}
        type="button"
        onClick={() => onPick(property.iri)}
        title={property.iri}
      >
        <span className="rd-picker-check" aria-hidden="true">
          {property.iri === current && <Check />}
        </span>
        <span className="rd-picker-name">{property.name}</span>
        <span className="rd-picker-hint">{propertyHint(property, language)}</span>
      </button>
    </li>
  );

  return (
    <FormDialog
      title={t("Nombrar por una propiedad de anotación", "Render by annotation property")}
      cancelLabel={t("Cancelar", "Cancel")}
      cardClassName="modal-card-wide"
      onCancel={onCancel}
      // Enter elige la primera que coincide: buscar y confirmar sin el mouse.
      onSubmit={() => {
        const first = used[0] ?? unused[0];
        if (query.trim() && first) onPick(first.iri);
      }}
    >
      <div className="page-search rd-picker-search">
        <Search aria-hidden="true" />
        <input
          aria-label={t("Buscar una propiedad de anotación", "Search for an annotation property")}
          placeholder={t("Buscar propiedad", "Search property")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </div>

      {used.length === 0 && unused.length === 0 ? (
        <p className="oe-form-hint">{t("Ninguna propiedad coincide con", "No properties match")} "{query.trim()}".</p>
      ) : (
        <div className="rd-picker-groups">
          {used.length > 0 && (
            <section>
              <h3 className="rd-picker-group">{t("Con valores en la ontología", "With values in the ontology")}</h3>
              <ul className="rd-picker-list">{used.map(renderRow)}</ul>
            </section>
          )}
          {unused.length > 0 && (
            <section>
              <h3 className="rd-picker-group">{t("Sin valores en la ontología", "Without values in the ontology")}</h3>
              <ul className="rd-picker-list">{unused.map(renderRow)}</ul>
            </section>
          )}
        </div>
      )}

      <p className="oe-form-hint">
        {t("El orden de las propiedades y los idiomas de cada una se ajustan en", "Property order and languages can be adjusted under")} {" "}
        <button className="oe-link" type="button" onClick={onCustomize}>
          {t("Personalizar…", "Customize…")}
        </button>
      </p>
    </FormDialog>
  );
}
