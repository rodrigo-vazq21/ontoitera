import { useId } from "react";

import { useLanguage } from "../i18n/LanguageContext";

/**
 * Campo opcional para justificar una acción en la auditoría.
 *
 * Va dentro de los diálogos que confirman una acción que queda en el historial
 * (guardar la ontología, solicitar, aprobar o rechazar el cierre de una
 * versión), para
 * poder justificarla en el momento en vez de tener que ir después a la
 * auditoría. Desde ahí se sigue pudiendo agregar o editar igual.
 *
 * Solo lo muestra quien tiene el permiso JUSTIFY_CHANGES: decidirlo es de quien
 * lo usa.
 *
 * Args (props):
 *   value: el texto escrito.
 *   onChange: al escribir.
 *   disabled: mientras la acción está en curso.
 *
 * Returns:
 *   La etiqueta y el área de texto.
 */
export function JustificationField({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  // Campo controlado: el texto no vive en este componente sino en quien lo usa,
  // que lo pasa en `value` y recibe los cambios por `onChange`. `useId` genera
  // un identificador único por instancia, para asociar la etiqueta con el área
  // de texto.
  const id = useId();
  return (
    <div className="justification-field">
      <label htmlFor={id}>
        {t("Justificación", "Justification")}{" "}
        <span className="justification-field-optional">{t("(opcional)", "(optional)")}</span>
      </label>
      <textarea
        id={id}
        value={value}
        rows={3}
        disabled={disabled}
        placeholder={t(
          "Por qué se hizo, ticket asociado, decisión tomada…",
          "Why it was done, related ticket, decision made…",
        )}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
