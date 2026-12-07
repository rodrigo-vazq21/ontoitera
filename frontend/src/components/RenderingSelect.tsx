import { useCallback, useEffect, useRef, useState } from "react";

import { AnnotationPropertyPicker } from "./AnnotationPropertyPicker";
import { Dropdown } from "./Dropdown";
import type { DropdownOption } from "./Dropdown";
import { RenderingDialog } from "./RenderingDialog";
import { fetchRenderingOptions } from "../ontology/api/ontologyGraphApi";
import { useLanguage } from "../i18n/LanguageContext";
import {
  DEFAULT_LANGUAGES,
  RDFS_LABEL,
  languageName,
  sameLanguages,
  withFirstAnnotation,
} from "../ontology/rendering";
import type { Rendering, RenderingOptions } from "../ontology/rendering";

/** El valor del desplegable cuando la configuración no es ninguno de los atajos. */
const CUSTOM = "custom";
/** La opción que abre la configuración entera. */
const CUSTOMIZE = "customize";
/** La opción que abre la lista de todas las propiedades de anotación. */
const PICK_PROPERTY = "pick-property";

/**
 * Qué atajo del desplegable describe a esta configuración.
 *
 * Los atajos fijan solo la primera propiedad: "Etiqueta" es `rdfs:label` con
 * el orden de idiomas por defecto, un idioma es `rdfs:label` solo en ese, y
 * otra propiedad es esa adelante. Lo que no es ninguno de esos —una lista de idiomas, el modo con
 * prefijo— se muestra como "Personalizado", que es lo que es.
 *
 * Args:
 *   rendering: la configuración actual.
 *   options: lo que ofrece la ontología, para no marcar un atajo que no está.
 *
 * Returns:
 *   El valor de la opción que corresponde.
 */
function quickValue(rendering: Rendering, options: RenderingOptions): string {
  if (rendering.mode === "short" || rendering.mode === "prefixed") {
    return rendering.mode;
  }
  const first = rendering.annotations[0];
  if (rendering.mode !== "annotation" || !first) {
    return CUSTOM;
  }
  if (first.iri === RDFS_LABEL) {
    if (sameLanguages(first.languages, DEFAULT_LANGUAGES)) {
      return "label";
    }
    const labelProperty = options.properties.find((property) => property.iri === RDFS_LABEL);
    const [code] = first.languages;
    const offered = labelProperty?.languages.some((language) => language.code === code);
    return first.languages.length === 1 && offered ? `language:${code}` : CUSTOM;
  }
  return options.properties.some((property) => property.iri === first.iri)
    ? `property:${first.iri}`
    : CUSTOM;
}

/**
 * "Mostrar como": con qué texto se nombran las entidades.
 *
 * Son las opciones del menú View de Protégé —nombre corto, nombre con prefijo,
 * etiqueta y por propiedad de anotación—, más los idiomas en que la ontología
 * trae etiquetas, como atajo. "Personalizar…" abre la configuración entera:
 * el modo, el orden de las propiedades y el de los idiomas de cada una, como
 * la pestaña Renderer de sus preferencias.
 *
 * Las propiedades de anotación son muchas para la lista —todas las de la
 * pestaña, como el submenú de Protégé—, así que se eligen en un diálogo con
 * buscador. En la lista queda solo la que nombra ahora, si es una de ellas.
 * Los idiomas son los que traen las etiquetas, con cuántas hay de cada uno.
 *
 * Dibuja solo el desplegable y su diálogo. Cómo se ve el botón lo decide cada
 * pantalla, que sabe si va en la barra del grafo o en la del editor.
 *
 * Args (props):
 *   projectId: el proyecto, de cuya ontología salen las opciones.
 *   value: la configuración actual.
 *   onChange: guardarla; resuelve a false si no se pudo.
 *   triggerClassName: el aspecto del botón; sin él, el campo con borde.
 *   disabled: si no se puede cambiar ahora.
 *   refreshKey: cuando cambia, las opciones quedan viejas y se vuelven a
 *     pedir la próxima vez que se abra la lista o la configuración. El editor
 *     pasa el archivo abierto y un contador de ediciones: otra ontología trae
 *     otras propiedades, y una anotación nueva puede traer otro idioma.
 *
 * Returns:
 *   El desplegable, y el diálogo cuando está abierto.
 */
export function RenderingSelect({
  projectId,
  value,
  onChange,
  triggerClassName,
  disabled = false,
  refreshKey,
}: {
  projectId: number;
  value: Rendering;
  onChange: (rendering: Rendering) => Promise<boolean> | void;
  triggerClassName?: string;
  disabled?: boolean;
  refreshKey?: string | number | null;
}) {
  const [options, setOptions] = useState<RenderingOptions>({ properties: [], prefixes: {} });
  const [customizing, setCustomizing] = useState(false);
  const [picking, setPicking] = useState(false);

  // Para qué estado de la ontología son las opciones que hay. Al editar no se
  // vuelven a pedir enseguida sino al abrir la lista: contarlas recorre todas
  // las anotaciones —en go-basic, cientos de miles—, y hacerlo después de cada
  // edición frenaría al gateway aunque nadie mire el desplegable.
  const key = `${projectId}|${refreshKey ?? ""}`;
  // Ref y no estado: recuerda qué clave ya se pidió, y ese dato no se dibuja,
  // así que cambiarlo no necesita un render. Ver la explicación completa en
  // `projects/hooks/useEditingLock.ts`.
  const requestedKey = useRef<string | null>(null);

  const refresh = useCallback(() => {
    if (requestedKey.current === key) {
      return;
    }
    requestedKey.current = key;
    fetchRenderingOptions(projectId).then((found) => {
      // Si mientras tanto hubo otra edición, esta respuesta ya es vieja.
      if (requestedKey.current === key) {
        setOptions(found);
      }
    });
  }, [key, projectId]);

  // Al montar sí se piden: sin ellas el botón no sabe qué atajo mostrar.
  useEffect(() => {
    refresh();
    // Solo al montar y al cambiar de proyecto: una edición las deja para
    // cuando se abra la lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const labelProperty = options.properties.find((property) => property.iri === RDFS_LABEL);
  const { language: locale, t } = useLanguage();
  const current = quickValue(value, options);
  const namingProperty = current.startsWith("property:")
    ? options.properties.find((property) => `property:${property.iri}` === current)
    : undefined;

  const items: DropdownOption[] = [
    {
      value: "short",
      label: t("Nombre corto de la IRI", "IRI short name"),
      title: t("El final de la IRI: Margherita", "The end of the IRI: Margherita"),
    },
    {
      value: "prefixed",
      label: t("Nombre con prefijo", "Prefixed name"),
      title: t(
        "La IRI con el prefijo de su espacio de nombres: pizza:Margherita",
        "The IRI with its namespace prefix: pizza:Margherita",
      ),
    },
    {
      value: "label",
      label: t("Etiqueta (rdfs:label)", "Label (rdfs:label)"),
      hint: labelProperty ? `${labelProperty.count}` : undefined,
      title: t(
        "El rdfs:label, con el orden de idiomas por defecto: es, es-ES, sin idioma, en",
        "The rdfs:label, with the default language order: es, es-ES, no language, en",
      ),
    },
    // La que nombra ahora, para que la lista diga dónde se está; el resto se
    // elige en el diálogo.
    ...(namingProperty
      ? [
          {
            value: current,
            label: namingProperty.name,
            hint: `${namingProperty.count}`,
            title: namingProperty.iri,
            group: t("Por propiedad de anotación", "By annotation property"),
          },
        ]
      : []),
    {
      value: PICK_PROPERTY,
      label: namingProperty ? t("Elegir otra…", "Choose another…") : t("Elegir propiedad…", "Choose property…"),
      title: t(
        "Todas las propiedades de anotación, con sus valores e idiomas",
        "All annotation properties, with their values and languages",
      ),
      group: t("Por propiedad de anotación", "By annotation property"),
    },
    ...(labelProperty?.languages ?? []).map((language) => ({
      value: `language:${language.code}`,
      label: languageName(language.code, locale, t("Sin idioma", "No language")),
      hint: `${language.count} ${
        language.count === 1 ? t("etiqueta", "label") : t("etiquetas", "labels")
      }`,
      title: language.code
        ? `rdfs:label ${t("en", "in")} ${language.code}`
        : t("rdfs:label sin idioma", "rdfs:label with no language"),
      group: t("Idioma de la etiqueta", "Label language"),
    })),
    // Seleccionado cuando la configuración no es ningún atajo: así la lista
    // dice dónde se está, en vez de no marcar nada.
    ...(current === CUSTOM
      ? [
          {
            value: CUSTOM,
            label: t("Personalizado", "Custom"),
            group: t("Configuración", "Settings"),
            disabled: true,
          },
        ]
      : []),
    {
      value: CUSTOMIZE,
      label: t("Personalizar…", "Customize…"),
      title: t(
        "El modo, el orden de las propiedades y el de los idiomas de cada una",
        "The mode, the order of the properties, and the languages of each one",
      ),
      group: t("Configuración", "Settings"),
    },
  ];

  const choose = (chosen: string) => {
    if (chosen === CUSTOMIZE) {
      refresh();
      setCustomizing(true);
    } else if (chosen === PICK_PROPERTY) {
      refresh();
      setPicking(true);
    } else if (chosen === "short" || chosen === "prefixed") {
      onChange({ ...value, mode: chosen });
    } else if (chosen === "label") {
      onChange(withFirstAnnotation(value, RDFS_LABEL, [...DEFAULT_LANGUAGES]));
    } else if (chosen.startsWith("language:")) {
      onChange(withFirstAnnotation(value, RDFS_LABEL, [chosen.slice("language:".length)]));
    } else if (chosen.startsWith("property:")) {
      onChange(withFirstAnnotation(value, chosen.slice("property:".length)));
    }
  };

  return (
    <>
      <Dropdown
        value={current}
        options={items}
        onChange={choose}
        onOpen={refresh}
        disabled={disabled}
        ariaLabel={t("Con qué texto se nombran las entidades", "How entities are named")}
        title={t("Con qué texto se nombran las entidades", "How entities are named")}
        triggerClassName={triggerClassName}
      />
      {picking && (
        <AnnotationPropertyPicker
          properties={options.properties}
          current={value.mode === "annotation" ? (value.annotations[0]?.iri ?? "") : ""}
          onPick={(iri) => {
            setPicking(false);
            onChange(withFirstAnnotation(value, iri));
          }}
          onCustomize={() => {
            setPicking(false);
            setCustomizing(true);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      {customizing && (
        <RenderingDialog
          options={options}
          value={value}
          onSave={async (next) => {
            const saved = await onChange(next);
            if (saved !== false) {
              setCustomizing(false);
            }
            return saved !== false;
          }}
          onCancel={() => setCustomizing(false)}
        />
      )}
    </>
  );
}
