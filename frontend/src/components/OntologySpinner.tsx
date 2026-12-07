type OntologySpinnerProps = {
  className?: string;
  label?: string;
  size?: "small" | "medium" | "large";
};

/**
 * Indicador de actividad propio de Ontoitera.
 *
 * Los nodos y enlaces remiten a una ontología sin depender de una imagen
 * externa. El texto de estado vive en el componente que lo usa; este dibujo
 * es decorativo para no repetir anuncios en lectores de pantalla.
 */
export function OntologySpinner({
  className = "",
  label,
  size = "medium",
}: OntologySpinnerProps) {
  return (
    <span
      className={`ontology-spinner ontology-spinner-${size} ${className}`.trim()}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
    >
      <svg viewBox="0 0 32 32" focusable="false">
        <g className="ontology-spinner-orbit">
          <path d="M16 16 7 8M16 16l10-5M16 16l5 10" />
          <circle className="ontology-spinner-node ontology-spinner-node-a" cx="7" cy="8" r="2.5" />
          <circle className="ontology-spinner-node ontology-spinner-node-b" cx="26" cy="11" r="2.5" />
          <circle className="ontology-spinner-node ontology-spinner-node-c" cx="21" cy="26" r="2.5" />
        </g>
        <circle className="ontology-spinner-core-ring" cx="16" cy="16" r="5" />
        <circle className="ontology-spinner-core" cx="16" cy="16" r="2.5" />
      </svg>
    </span>
  );
}
