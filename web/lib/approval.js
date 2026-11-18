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

/** Caracteres máximos del resumen de un plan. */
export const MAX_PLAN_CHARS = 600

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
  const plan = formatPlanDetails(details, maxChars)
  if (plan !== "") return plan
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

/**
 * Tarjeta legible de un plan de despliegue (B.3).
 *
 * Mismo criterio que el presentador del REPL: huella, diff y **todos** los nodos con poder; los de
 * sesión se resumen en un recuento. Devuelve cadena vacía si `details` no trae un plan, para que el
 * llamador siga con el detalle genérico.
 *
 * @param {unknown} details
 * @param {number} [maxChars]
 * @returns {string}
 */
export function formatPlanDetails(details, maxChars = MAX_PLAN_CHARS) {
  if (!isRecord(details) || !isRecord(details.plan)) return ""
  const plan = details.plan
  const fingerprint = typeof plan.fingerprint === "string" ? plan.fingerprint : "(sin huella)"
  const nodes = Array.isArray(plan.nodes) ? plan.nodes.filter(isRecord) : []
  const lines = [`plan ${fingerprint} (${nodes.length} nodos)`]
  if (typeof details.before === "string") lines.push(`antes: ${details.before}`)
  if (isRecord(details.diff)) {
    const added = stringList(details.diff.added)
    const removed = stringList(details.diff.removed)
    const changed = stringList(details.diff.changed)
    const parts = []
    if (added.length > 0) parts.push(`+${added.join(",")}`)
    if (removed.length > 0) parts.push(`-${removed.join(",")}`)
    if (changed.length > 0) parts.push(`~${changed.join(",")}`)
    if (parts.length > 0) lines.push(`diff: ${parts.join(" ")}`)
  }
  const power = nodes.filter((node) => node.mount !== "session")
  for (const node of power) {
    const id = typeof node.id === "string" ? node.id : "?"
    const mount = typeof node.mount === "string" ? node.mount : "?"
    const hash = typeof node.hash === "string" ? `@${node.hash}` : ""
    lines.push(`poder: ${id}${hash} (${mount})`)
  }
  const session = nodes.length - power.length
  if (session > 0) lines.push(`${session} nodo(s) de sesión`)
  if (typeof details.privilege === "string") lines.push(`privilegio: ${details.privilege}`)
  if (typeof details.planError === "string") lines.push(`plan no resoluble: ${details.planError}`)
  if (typeof details.effect === "string") lines.push(`efecto: ${details.effect}`)
  const text = lines.join("\n")
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}… (${text.length - maxChars} caracteres más)`
}

function stringList(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
