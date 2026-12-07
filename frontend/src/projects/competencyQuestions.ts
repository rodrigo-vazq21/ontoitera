// Exportar las preguntas de competencia de un proyecto a un archivo.
//
// Vive aparte de la pantalla para que el archivo de componentes exporte solo
// componentes (lo pide el refresco en caliente de Vite), y porque no depende
// de React: arma texto y lo baja.

import type { CompetencyQuestion } from "./api/projectsApi";

/** Cómo se nombra una pregunta: por su lugar en la lista, como se citan en un informe. */
export function questionLabel(index: number) {
  return `CQ${index + 1}`;
}

/**
 * La marca de UTF-8 (BOM) al principio de un CSV.
 *
 * Sin ella Excel abre el archivo como Latin-1 y los acentos y los signos de
 * apertura salen rotos. Se arma con el código y no escrita: es un carácter
 * invisible, y en el fuente pasaría por un espacio raro.
 */
const UTF8_BOM = String.fromCharCode(0xfeff);

/** Un valor de CSV, entre comillas si lo necesita. */
function csvCell(value: string) {
  return /[",;\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Los nombres de las columnas del CSV, en el idioma de quien exporta. */
const CSV_HEADER = ["numero", "pregunta", "creada_por", "creada", "modificada"];

/**
 * Las preguntas en CSV, una por fila.
 *
 * Args:
 *   questions: las preguntas, en orden.
 *   header: los nombres de las cinco columnas; por defecto, en castellano.
 *
 * Returns:
 *   El contenido del archivo.
 */
export function questionsToCsv(questions: CompetencyQuestion[], header: string[] = CSV_HEADER) {
  const rows = [
    header,
    ...questions.map((question, index) => [
      questionLabel(index),
      question.text,
      question.created_by ?? "",
      question.created_at.slice(0, 10),
      question.updated_at.slice(0, 10),
    ]),
  ];
  return `${UTF8_BOM}${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * Las preguntas en Markdown: un título y la lista numerada.
 *
 * Args:
 *   title: el título del documento, ya en el idioma de quien exporta.
 *   questions: las preguntas, en orden.
 *
 * Returns:
 *   El contenido del archivo.
 */
export function questionsToMarkdown(title: string, questions: CompetencyQuestion[]) {
  const lines = questions.map((question, index) => `${index + 1}. ${question.text}`);
  return `# ${title}\n\n${lines.join("\n")}\n`;
}

/**
 * El nombre del proyecto apto para un nombre de archivo: sin acentos ni espacios.
 *
 * Args:
 *   name: el nombre del proyecto.
 *
 * Returns:
 *   El nombre en minúsculas, con guiones; "proyecto" si no queda nada.
 */
export function fileSlug(name: string) {
  const slug = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "proyecto";
}

/**
 * Baja un texto como archivo, sin pasar por el servidor.
 *
 * Args:
 *   filename: el nombre con que se guarda.
 *   content: el contenido.
 *   type: el tipo MIME, con su charset.
 */
export function downloadText(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Después del click: revocarla antes cancela la descarga en algunos navegadores.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
