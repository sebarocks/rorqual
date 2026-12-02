/**
 * Trayectoria del shell `web-a2ui`.
 *
 * La trayectoria no es un almacén aparte: se deriva del log de la sesión —los mensajes que el
 * cliente ya tiene— y de lo que el transporte publica mientras la sesión vive (aprobaciones
 * pendientes, eventos del run y rechazos locales). Así el mismo texto se reconstruye al recargar y
 * sirve para responder «¿qué hizo el agente?» sin abrir el JSON crudo.
 *
 * El log de mensajes no guarda marcas de tiempo, así que la duración de una tool no se puede
 * reconstruir del historial. El cliente mide la del run en curso y la pasa en `durations`; tras una
 * recarga la línea queda sin duración, que es lo que el log sabe. No se inventa.
 */

/** Filtros de la barra de la trayectoria, en el orden en que se ofrecen. */
export const TRAJECTORY_FILTERS = Object.freeze([
  Object.freeze({ id: "all", label: "Todo" }),
  Object.freeze({ id: "chat", label: "Conversación" }),
  Object.freeze({ id: "tools", label: "Tools" }),
  Object.freeze({ id: "ui", label: "A2UI" }),
  Object.freeze({ id: "errors", label: "Rechazos" }),
  Object.freeze({ id: "events", label: "Eventos" }),
])

/**
 * Deriva la trayectoria de una sesión.
 *
 * @param {{
 *   messages?: readonly unknown[],
 *   approvals?: readonly unknown[],
 *   events?: readonly unknown[],
 *   durations?: ReadonlyMap<string, number>,
 * }} [options]
 * @returns {{
 *   items: ReadonlyArray<TrajectoryItem>,
 *   counts: Readonly<Record<string, number>>,
 * }}
 */
export function deriveTrajectory(options = {}) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  const approvals = Array.isArray(options.approvals) ? options.approvals : []
  const events = Array.isArray(options.events) ? options.events : []
  const durations = options.durations instanceof Map ? options.durations : new Map()
  /** @type {TrajectoryItem[]} */
  const items = []
  let turn = 0

  for (const message of messages) {
    if (!isRecord(message)) continue
    if (message.role === "system") continue
    if (message.role === "user") {
      // El contexto durable no es conversación: se pinta el turno, no la inyección del prompt.
      if (message.source !== undefined) continue
      turn += 1
      if (isRecord(message.uiSnapshot)) {
        items.push(actionItem(message, turn))
      } else {
        items.push({
          filter: "chat",
          kind: "user",
          turn,
          title: "Tú",
          detail: preview(message.content),
          raw: message,
        })
      }
      continue
    }
    if (message.role === "assistant") {
      if (isRecord(message.usage)) {
        items.push(usageItem(message.usage, turn))
      }
      if (typeof message.content === "string" && message.content.trim() !== "") {
        items.push({
          filter: "chat",
          kind: "assistant",
          turn,
          title: "Rorqual",
          detail: preview(message.content),
          raw: message,
        })
      }
      for (const call of toolCallsOf(message)) {
        if (!isRecord(call)) continue
        items.push({
          filter: "tools",
          kind: "call",
          turn,
          title: `→ ${String(call.name ?? "tool")}`,
          detail: previewJson(call.input),
          raw: call,
        })
      }
      continue
    }
    if (message.role === "tool") {
      items.push(toolResultItem(message, turn, durations))
    }
  }

  // Una aprobación pendiente no está en el log hasta que se resuelve; el detalle de la sesión la
  // trae y el stream la mantiene al día. Se muestra como parte del estado, no del historial.
  for (const request of approvals) {
    if (!isRecord(request)) continue
    items.push({
      filter: "events",
      kind: "approval",
      turn: turn === 0 ? 1 : turn,
      title: `Aprobación pendiente · ${String(request.tool ?? request.kind ?? "aprobación")}`,
      detail: typeof request.summary === "string" ? preview(request.summary) : undefined,
      raw: request,
    })
  }

  // Eventos del cliente: envío de una acción, cola, arranque y desenlace del run. No viven en el
  // `.jsonl`, así que solo se ven mientras la página está abierta; el log derivado queda debajo.
  for (const event of events) {
    if (!isRecord(event)) continue
    const kind = typeof event.kind === "string" ? event.kind : "event"
    items.push({
      filter: "events",
      kind,
      turn: turn === 0 ? 1 : turn,
      failed: kind === "error" || kind === "reject",
      title: typeof event.title === "string" ? event.title : kind,
      detail: typeof event.detail === "string" ? event.detail : undefined,
      raw: event,
    })
  }

  return { counts: countItems(items), items }
}

/**
 * Aplica un filtro de la barra; `errors` no es un tipo de ítem, es la marca de lo que falló.
 *
 * @param {readonly TrajectoryItem[]} items
 * @param {string} filter
 * @returns {readonly TrajectoryItem[]}
 */
export function filterTrajectory(items, filter) {
  if (filter === "all") return items
  return items.filter((item) => matchesFilter(item, filter))
}

/**
 * @param {TrajectoryItem} item
 * @param {string} filter
 */
export function matchesFilter(item, filter) {
  if (filter === "all") return true
  if (filter === "errors") return item.failed === true
  return item.filter === filter
}

/**
 * Agrupa por turno conservando el orden del log. Un ítem sin turno —un evento suelto— cae en el
 * primero, que es donde el lector lo busca.
 *
 * @param {readonly TrajectoryItem[]} items
 * @returns {ReadonlyArray<{ turn: number, items: readonly TrajectoryItem[] }>}
 */
export function groupByTurn(items) {
  /** @type {Map<number, TrajectoryItem[]>} */
  const turns = new Map()
  for (const item of items) {
    const turn = Number.isInteger(item.turn) && item.turn > 0 ? item.turn : 1
    const group = turns.get(turn)
    if (group === undefined) turns.set(turn, [item])
    else group.push(item)
  }
  return [...turns.entries()].map(([turn, group]) => ({ items: group, turn }))
}

/**
 * Texto plano de la trayectoria para el portapapeles.
 *
 * @param {readonly TrajectoryItem[]} items
 * @returns {string}
 */
export function trajectoryText(items) {
  return items
    .map((item) => {
      const head = `[turno ${item.turn}] ${item.title}`
      const detail = item.detail === undefined ? "" : ` · ${oneLine(item.detail)}`
      const duration = item.durationMs === undefined ? "" : ` · ${formatDuration(item.durationMs)}`
      return `${head}${detail}${duration}`
    })
    .join("\n")
}

/**
 * Volcado crudo de lo que alimenta la trayectoria. Es el mismo material que el cliente tiene, sin
 * proyecciones.
 *
 * @param {{
 *   messages?: readonly unknown[],
 *   approvals?: readonly unknown[],
 *   events?: readonly unknown[],
 * }} [payload]
 * @returns {string}
 */
export function trajectoryJson(payload = {}) {
  try {
    return JSON.stringify(
      {
        messages: payload.messages ?? [],
        approvals: payload.approvals ?? [],
        events: payload.events ?? [],
      },
      null,
      2,
    ) ?? ""
  } catch {
    return ""
  }
}

/**
 * Separa el texto compuesto por el host en mensaje y contexto.
 *
 * La primera línea es la cabecera de la acción y la última, si existe, el `Contexto:` resuelto. El
 * resto es el `userMessage`, que puede tener saltos de línea. Es la misma composición que lee el
 * recibo del transcript, así que el historial y la trayectoria no pueden separarse.
 *
 * @param {unknown} content
 * @returns {{ userMessage: string, context: Record<string, unknown> }}
 */
export function parseActionContent(content) {
  const lines = String(content ?? "").split("\n")
  lines.shift()
  const last = lines.at(-1)
  const contextLine = last !== undefined && last.startsWith("Contexto: ") ? lines.pop() : undefined
  let context = {}
  if (contextLine !== undefined) {
    try {
      const parsed = JSON.parse(contextLine.slice("Contexto: ".length))
      if (isRecord(parsed)) context = parsed
    } catch {
      context = {}
    }
  }
  return { context, userMessage: lines.join("\n").trim() }
}

/**
 * Valor de una entrada del contexto de la acción, legible y acotado.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function contextValue(value) {
  if (typeof value === "string") return value
  if (value === null) return "null"
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    const text = JSON.stringify(value)
    return text.length > 80 ? `${text.slice(0, 77)}…` : text
  } catch {
    return String(value)
  }
}

/**
 * Milisegundos en una forma corta; el producto no finge precisión que no midió.
 *
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

/**
 * @typedef {{
 *   filter: "chat" | "tools" | "ui" | "events",
 *   kind: string,
 *   turn: number,
 *   title: string,
 *   detail?: string,
 *   durationMs?: number,
 *   failed?: boolean,
 *   raw?: unknown,
 * }} TrajectoryItem
 */

/**
 * @param {unknown} message
 * @param {number} turn
 * @param {ReadonlyMap<string, number>} durations
 * @returns {TrajectoryItem}
 */
function toolResultItem(message, turn, durations) {
  const name = String(message.name ?? "tool")
  const result = isRecord(message.toolResult) ? message.toolResult : undefined
  const error = result !== undefined && isRecord(result.error) ? result.error : undefined
  const durationMs = typeof message.toolCallId === "string"
    ? durations.get(message.toolCallId)
    : undefined
  const base = { durationMs, turn, raw: message }

  if (name === "render_ui") {
    if (error !== undefined) {
      return {
        ...base,
        filter: "ui",
        kind: "reject",
        failed: true,
        title: `render_ui rechazado · ${String(error.code ?? "error")}`,
        detail: `${String(error.path ?? "")} · ${String(error.message ?? "")}`.trim(),
      }
    }
    const messages = result !== undefined && Array.isArray(result.messages) ? result.messages : []
    const ids = surfaceIdsOf(messages)
    const projection = typeof message.content === "string" ? preview(message.content) : ""
    const detail = ids.length > 0
      ? `superficies ${ids.join(", ")} · ${messages.length} mensaje(s)${
        projection === "" ? "" : ` · ${projection}`
      }`
      : `${messages.length} mensaje(s)`
    return { ...base, filter: "ui", kind: "surface", title: "render_ui", detail }
  }

  if (name === "read_ui") {
    return {
      ...base,
      filter: "ui",
      kind: "read",
      title: "read_ui",
      detail: preview(message.content),
    }
  }

  if (error !== undefined) {
    return {
      ...base,
      filter: "tools",
      kind: "tool",
      failed: true,
      title: `← ${name} · rechazado`,
      detail: `${String(error.code ?? "error")}${error.path ? ` · ${String(error.path)}` : ""}${
        error.message ? ` · ${String(error.message)}` : ""
      }`,
    }
  }

  return {
    ...base,
    filter: "tools",
    kind: "tool",
    title: `← ${name} · resultado`,
    detail: preview(
      typeof message.content === "string" && message.content !== ""
        ? message.content
        : resultText(result),
    ),
  }
}

/**
 * @param {unknown} message
 * @param {number} turn
 * @returns {TrajectoryItem}
 */
function actionItem(message, turn) {
  const snapshot = isRecord(message.uiSnapshot) ? message.uiSnapshot : {}
  const frozenBy = isRecord(snapshot.frozenBy) ? snapshot.frozenBy : {}
  const parsed = parseActionContent(message.content)
  const entries = isRecord(parsed.context) ? Object.entries(parsed.context) : []
  const context = entries.map(([key, value]) => `${key}=${contextValue(value)}`).join(", ")
  const parts = []
  if (parsed.userMessage !== "") parts.push(preview(parsed.userMessage))
  if (context !== "") parts.push(`contexto: ${context}`)
  if (typeof snapshot.surfaceId === "string") parts.push(`superficie ${snapshot.surfaceId}`)
  return {
    filter: "ui",
    kind: "action",
    turn,
    title: `Acción de superficie · ${String(frozenBy.name ?? "acción")}`,
    detail: parts.join(" · "),
    raw: message,
  }
}

/**
 * @param {Record<string, unknown>} usage
 * @param {number} turn
 * @returns {TrajectoryItem}
 */
function usageItem(usage, turn) {
  const parts = []
  if (typeof usage.input === "number") parts.push(`${usage.input} entrada`)
  if (typeof usage.output === "number") parts.push(`${usage.output} salida`)
  if (typeof usage.cachedInput === "number") parts.push(`${usage.cachedInput} en caché`)
  if (typeof usage.reasoning === "number") parts.push(`${usage.reasoning} razonamiento`)
  return {
    filter: "events",
    kind: "usage",
    turn,
    title: "Uso del paso",
    detail: parts.join(" · "),
    raw: usage,
  }
}

/**
 * @param {readonly TrajectoryItem[]} items
 * @returns {Record<string, number>}
 */
function countItems(items) {
  /** @type {Record<string, number>} */
  const counts = { all: items.length }
  for (const filter of TRAJECTORY_FILTERS) {
    if (filter.id === "all") continue
    counts[filter.id] = items.filter((item) => matchesFilter(item, filter.id)).length
  }
  return counts
}

/**
 * @param {unknown} message
 * @returns {readonly unknown[]}
 */
function toolCallsOf(message) {
  return isRecord(message) && Array.isArray(message.toolCalls) ? message.toolCalls : []
}

/**
 * @param {readonly unknown[]} messages
 * @returns {readonly string[]}
 */
function surfaceIdsOf(messages) {
  const ids = []
  for (const message of messages) {
    if (!isRecord(message)) continue
    const type = Object.keys(message).find((key) => key !== "version")
    if (type === undefined) continue
    const payload = message[type]
    if (isRecord(payload) && typeof payload.surfaceId === "string") {
      if (!ids.includes(payload.surfaceId)) ids.push(payload.surfaceId)
    }
  }
  return ids
}

/**
 * @param {unknown} result
 * @returns {string}
 */
function resultText(result) {
  if (result === undefined) return ""
  if (typeof result === "string") return result
  try {
    return JSON.stringify(result)
  } catch {
    return String(result)
  }
}

/**
 * @param {unknown} value
 * @param {number} [limit]
 * @returns {string}
 */
function preview(value, limit = 200) {
  const text = oneLine(value)
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim()
}

/**
 * @param {unknown} value
 * @param {number} [limit]
 * @returns {string}
 */
function previewJson(value, limit = 200) {
  if (value === undefined) return ""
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
