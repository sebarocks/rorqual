/**
 * Llamadas de tool y recibos de acción del chat `web-a2ui`.
 *
 * El chat pinta **una sola entrada por llamada**: la tarjeta nace con la llamada —el nombre y el
 * resumen de los argumentos en la fila cerrada— y el resultado la rellena en el sitio. Al abrirla,
 * la entrada y la salida se leen juntas. Es el mismo contrato que el chat de `web-basic`
 * (`lib/transcript.js`) y el de los otros arneses del estudio: la llamada y su resultado no se
 * pintan por separado.
 *
 * Desde D323 todos los bloques no conversacionales —tools, `render_ui` y recibos de acción— usan
 * la misma fila compacta de una línea con resumen truncado y botón `Expandir`/`Contraer`.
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

/** Verbo corto de cada mensaje A2UI para la fila cerrada de `render_ui`. */
const RENDER_UI_VERBS = Object.freeze({
  createSurface: "crear",
  updateComponents: "actualizar",
  updateDataModel: "actualizar datos",
  deleteSurface: "eliminar",
})

/** Tope del resumen de la fila cerrada. */
const SUMMARY_LIMIT = 96
/** Tope del volcado de la entrada abierta; un lote enorme no puede desplazar el canvas. */
const INPUT_LIMIT = 6000

/**
 * Resumen de los argumentos para la fila cerrada de una llamada.
 *
 * Cerrada, la fila dice qué se llamó y con qué: se usa el primer argumento que ya es texto —el
 * comando, la ruta, la consulta, el `surfaceId`—, que es lo que la persona reconoce. Si no hay
 * ninguno, un JSON compacto y recortado. Para `render_ui` resume la operación y el `surfaceId`
 * del lote A2UI (D323).
 *
 * @param {unknown} name Nombre de la tool tal como lo declaró el agente.
 * @param {unknown} input Argumentos de la llamada, si el mensaje los trae.
 * @returns {string}
 */
export function callSummary(name, input) {
  if (String(name) === "render_ui") return renderUiSummary(input)
  if (typeof input === "string") return preview(input, SUMMARY_LIMIT)
  if (!isRecord(input)) return ""
  for (const key of SUMMARY_KEYS) {
    const value = input[key]
    if (typeof value === "string" && value.trim() !== "") return preview(value, SUMMARY_LIMIT)
  }
  return previewJson(input, SUMMARY_LIMIT)
}

/**
 * Resumen de una línea para una llamada `render_ui`, derivado de `input.messages`.
 *
 * @param {unknown} input
 * @returns {string}
 */
export function renderUiSummary(input) {
  if (!isRecord(input) || !Array.isArray(input.messages)) return ""
  const parts = []
  for (const message of input.messages) {
    if (!isRecord(message)) continue
    const type = Object.keys(message).find((key) => key !== "version")
    if (type === undefined) continue
    const payload = message[type]
    const surfaceId = isRecord(payload) && typeof payload.surfaceId === "string"
      ? payload.surfaceId.trim()
      : ""
    const verb = RENDER_UI_VERBS[type] ?? type
    const item = surfaceId !== "" ? `${verb} ${surfaceId}` : verb
    if (!parts.includes(item)) parts.push(item)
  }
  return parts.length === 0 ? "" : preview(parts.join(" · "), SUMMARY_LIMIT)
}

/**
 * Resumen de una línea para un recibo de acción de superficie (`message--action`).
 *
 * Combina nombre de acción, `userMessage` y pares clave=valor del contexto en una sola línea
 * recortada con puntos suspensivos (D323).
 *
 * @param {{
 *   name?: unknown,
 *   userMessage?: unknown,
 *   entries?: readonly (readonly [string, string])[],
 *   error?: unknown,
 * }} action
 * @returns {string}
 */
export function actionSummary(action) {
  if (!isRecord(action)) return ""
  const parts = []
  if (typeof action.name === "string" && action.name.trim() !== "") parts.push(action.name.trim())
  if (typeof action.userMessage === "string" && action.userMessage.trim() !== "") {
    parts.push(action.userMessage.trim())
  }
  if (Array.isArray(action.entries) && action.entries.length > 0) {
    parts.push(action.entries.map(([key, value]) => `${key}=${value}`).join(", "))
  }
  if (typeof action.error === "string" && action.error.trim() !== "") {
    parts.push(action.error.trim())
  }
  return parts.length === 0 ? "" : preview(parts.join(" · "), SUMMARY_LIMIT)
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
