/**
 * Llamadas de tool del chat `web-a2ui`.
 *
 * El chat pinta **una sola entrada por llamada**: la tarjeta nace con la llamada —el nombre y el
 * resumen de los argumentos en la fila cerrada— y el resultado la rellena en el sitio. Al abrirla,
 * la entrada y la salida se leen juntas. Es el mismo contrato que el chat de `web-basic`
 * (`lib/transcript.js`) y el de los otros arneses del estudio: la llamada y su resultado no se
 * pintan por separado.
 *
 * Este módulo es puro: lo usa el cliente y lo prueba la suite sin navegador.
 */

/** Argumentos que ya son el texto principal de la llamada, en orden de preferencia. */
const SUMMARY_KEYS = Object.freeze([
  "command",
  "query",
  "pattern",
  "path",
  "file_path",
  "url",
  "expression",
  "surfaceId",
  "prompt",
  "question",
  "text",
  "name",
  "id",
])

/** Tope del resumen de la fila cerrada. */
const SUMMARY_LIMIT = 96
/** Tope del volcado de la entrada abierta; un lote enorme no puede desplazar el canvas. */
const INPUT_LIMIT = 6000

/**
 * Resumen de los argumentos para la fila cerrada de una llamada.
 *
 * Cerrada, la fila dice qué se llamó y con qué: se usa el primer argumento que ya es texto —el
 * comando, la ruta, la consulta, el `surfaceId`—, que es lo que la persona reconoce. Si no hay
 * ninguno, un JSON compacto y recortado. `render_ui` no lleva resumen: su argumento es el lote del
 * catálogo y su salida es la superficie, así que el nombre de la tool ya lo dice todo.
 *
 * @param {unknown} name Nombre de la tool tal como lo declaró el agente.
 * @param {unknown} input Argumentos de la llamada, si el mensaje los trae.
 * @returns {string}
 */
export function callSummary(name, input) {
  if (String(name) === "render_ui") return ""
  if (typeof input === "string") return preview(input, SUMMARY_LIMIT)
  if (!isRecord(input)) return ""
  for (const key of SUMMARY_KEYS) {
    const value = input[key]
    if (typeof value === "string" && value.trim() !== "") return preview(value, SUMMARY_LIMIT)
  }
  return previewJson(input, SUMMARY_LIMIT)
}

/**
 * Entrada de la llamada para el cuerpo abierto: los argumentos completos, formateados.
 *
 * Un argumento de texto se muestra tal cual —es el comando, la ruta o lo que la persona escribió— y
 * el resto como JSON con sangría. El tope corta por el final en vez de dejar que un lote enorme
 * desplace lo que vino después.
 *
 * @param {unknown} input Argumentos de la llamada, si el mensaje los trae.
 * @param {number} [limit] Tope en caracteres del texto devuelto.
 * @returns {string}
 */
export function formatInput(input, limit = INPUT_LIMIT) {
  if (input === undefined) return ""
  let text
  if (typeof input === "string") {
    text = input
  } else {
    try {
      text = JSON.stringify(input, null, 2) ?? ""
    } catch {
      text = String(input)
    }
  }
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/**
 * Texto de una línea, recortado por el tope.
 *
 * @param {unknown} value
 * @param {number} limit
 * @returns {string}
 */
function preview(value, limit) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/**
 * JSON compacto y recortado; un argumento que no serializa cae a su forma de texto.
 *
 * @param {unknown} value
 * @param {number} limit
 * @returns {string}
 */
function previewJson(value, limit) {
  try {
    return preview(JSON.stringify(value), limit)
  } catch {
    return preview(value, limit)
  }
}

/** @param {unknown} value */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
