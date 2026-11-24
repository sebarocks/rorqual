/**
 * Derivación del transcript a partir de `run.message`.
 *
 * El contrato de la Fase 5.1 tiene un único canal canónico: cada mensaje llega una vez con su rol.
 * El ciclo de una tool se deriva de ahí —un `assistant` con `toolCalls` abre llamadas y un `tool`
 * con `toolCallId` las cierra—, igual que hace la CLI (`printEvent`). Así el cliente no necesita
 * eventos `tool.*` ni lógica del agente.
 */

/**
 * @typedef {{ id: string, name: string, input: unknown, state: "pending" | "done", result?: string }} ToolCallView
 * @typedef {{ kind: "user", content: string }
 *   | { kind: "assistant", content: string, toolCalls: ToolCallView[] }
 *   | { kind: "tool", name?: string, content: string }} TranscriptItem
 */

/**
 * Convierte la lista de mensajes en items de vista, emparejando cada llamada con su resultado.
 *
 * El orden se conserva porque el servidor publica los mensajes en orden. Un resultado sin llamada
 * previa (no debería ocurrir) se muestra como item suelto en vez de perderse.
 *
 * @param {ReadonlyArray<{ role: string, content?: string, toolResult?: unknown, name?: string, toolCallId?: string, source?: string, sections?: Readonly<Record<string, string | null>>, toolCalls?: ReadonlyArray<{ id: string, name: string, input: unknown }> }>} messages
 * @returns {TranscriptItem[]}
 */
export function deriveTranscript(messages) {
  const items = []
  const callsById = new Map()

  for (const message of messages ?? []) {
    // El prompt (`system`) y los contextos durables (`source`) son estado del modelo, no
    // conversación: se persisten en el historial pero no se pintan como turnos.
    if (message.role === "system") continue
    if (message.role === "user" && message.source !== undefined) continue
    if (message.role === "assistant") {
      const toolCalls = (message.toolCalls ?? []).map((call) => {
        const view = { id: call.id, name: call.name, input: call.input, state: "pending" }
        callsById.set(call.id, view)
        return view
      })
      items.push({ kind: "assistant", content: message.content ?? "", toolCalls })
    } else if (message.role === "tool") {
      const call = message.toolCallId === undefined ? undefined : callsById.get(message.toolCallId)
      if (call) {
        call.state = "done"
        call.result = resultPayload(message)
      } else {
        items.push({ kind: "tool", name: message.name, content: resultPayload(message) })
      }
    } else {
      items.push({ kind: "user", content: message.content ?? "" })
    }
  }

  return items
}

/**
 * Texto del resultado que se pinta.
 *
 * El mensaje al modelo puede llevar la proyección compacta y el resultado completo en `toolResult`
 * (D257): la vista prefiere el completo y cae al contenido en sesiones viejas.
 *
 * @param {{ content?: string, toolResult?: unknown }} message
 * @returns {string}
 */
function resultPayload(message) {
  if (message.toolResult === undefined) return message.content ?? ""
  if (typeof message.toolResult === "string") return message.toolResult
  try {
    return JSON.stringify(message.toolResult) ?? ""
  } catch {
    return String(message.toolResult)
  }
}

/** ¿Hay alguna llamada abierta todavía sin resultado? */
export function hasPendingCalls(items) {
  return items.some((item) =>
    item.kind === "assistant" && item.toolCalls.some((call) => call.state === "pending")
  )
}
