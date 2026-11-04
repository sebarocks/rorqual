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
 * @param {ReadonlyArray<{ role: string, content?: string, name?: string, toolCallId?: string, source?: string, sections?: Readonly<Record<string, string | null>>, toolCalls?: ReadonlyArray<{ id: string, name: string, input: unknown }> }>} messages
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
        call.result = message.content ?? ""
      } else {
        items.push({ kind: "tool", name: message.name, content: message.content ?? "" })
      }
    } else {
      items.push({ kind: "user", content: message.content ?? "" })
    }
  }

  return items
}

/** ¿Hay alguna llamada abierta todavía sin resultado? */
export function hasPendingCalls(items) {
  return items.some((item) =>
    item.kind === "assistant" && item.toolCalls.some((call) => call.state === "pending")
  )
}
