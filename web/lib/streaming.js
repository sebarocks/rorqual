/**
 * Texto en vuelo del run (M1).
 *
 * `run.delta` es transporte: se acumula para pintarlo mientras llega, pero **no** entra en
 * `state.messages`. El mensaje `assistant` cerrado limpia el buffer, porque el historial canónico
 * —el que también llega al recargar la página— siempre gana y no puede duplicarse. Un run nuevo o
 * su desenlace limpian cualquier resto.
 */

/**
 * Aplica un evento al texto en vuelo.
 *
 * @param {string} text
 * @param {{ type?: string, text?: string, message?: { role?: string } }} [event]
 * @returns {string}
 */
export function reduceStreaming(text, event) {
  if (event?.type === "run.delta") {
    const delta = typeof event.text === "string" ? event.text : ""
    return delta === "" ? text : text + delta
  }
  if (event?.type === "run.message" && event.message?.role === "assistant") return ""
  if (
    event?.type === "run.started" ||
    event?.type === "run.completed" ||
    event?.type === "run.failed" ||
    event?.type === "run.cancelled"
  ) {
    return ""
  }
  return text
}
