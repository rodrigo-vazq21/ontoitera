import { useState } from "react";

/** La ruta del archivo de un ícono, por su nombre. */
const iconPath = (name: string) => `/project-icons/${name}.svg`;

/** El ícono de un proyecto.
 *
 * Cada proyecto siempre recibe el mismo, derivado de su nombre: sirve para
 * reconocerlo de un vistazo en una lista.
 *
 * Args (props):
 *   name: nombre del proyecto.
 *
 * Returns:
 *   La imagen del ícono.
 */
export function ProjectIcon({ name, className = "" }: { name: string; className?: string }) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return <span className={className} />;
  }

  return <img src={iconPath(name)} alt="" onError={() => setHasError(true)} />;
}
