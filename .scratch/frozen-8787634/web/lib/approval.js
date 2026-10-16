/**
 * Formato del detalle de una solicitud de approval.
 *
 * `details` lo declara la tool y llega por el detalle de la sesión o por el stream, así que ya es
 * JSON; aun así puede ser cualquier valor, y el panel es una tarjeta de decisión, no un visor de
 * datos: se serializa y se acota. La lógica vive aquí —y no en `app.js`— para poder probarla sin
 * DOM, como el resto de `lib/`.
 */

/** Caracteres máximos del detalle mostrado. */
export const MAX_DETAILS_CHARS = 400

/** Marca para un detalle que no se puede representar como JSON. */
const UNREPRESENTABLE = "[detalle no representable en JSON]"

/**
 * Devuelve el detalle listo para pintar, o cadena vacía si no hay nada que mostrar.
 *
 * @param {unknown} details
 * @param {number} [maxChars]
 * @returns {string}
 */
export function formatApprovalDetails(details, maxChars = MAX_DETAILS_CHARS) {
  if (details === undefined || details === null) return ""
  let text
  if (typeof details === "string") {
    text = details
  } else {
    try {
      text = JSON.stringify(details)
    } catch {
      return UNREPRESENTABLE
    }
  }
  if (typeof text !== "string") return UNREPRESENTABLE
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}… (${text.length - maxChars} caracteres más)`
}
