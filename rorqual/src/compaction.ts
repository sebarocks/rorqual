/**
 * Compactación de contexto: piezas puras (M9).
 *
 * El servicio de compactación vive en `capabilities/compaction.ts`; aquí están la selección del
 * corte, la serialización de la conversación y la plantilla de resumen. Son funciones puras para
 * poder probar el algoritmo sin sesión ni LLM: el corte solo se mueve en fronteras de turno
 * (`user`) y nunca parte un par tool-call/result.
 */
import type { Message, SessionEntryInfo } from "./contracts.ts"
import { estimateMessageTokens } from "./tokens.ts"

/** Entradas que cuentan como conversación: mensajes sin prompt ni contexto durable. */
export function conversationEntries(
  path: readonly SessionEntryInfo[],
): readonly SessionEntryInfo[] {
  return path.filter((entry) =>
    entry.message !== undefined && entry.message.role !== "system" &&
    entry.message.source === undefined
  )
}

/** Camino de la hoja a la raíz a partir de las entradas del árbol, en orden de escritura. */
export function leafPath(entries: readonly SessionEntryInfo[]): readonly SessionEntryInfo[] {
  if (entries.length === 0) return []
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const path: SessionEntryInfo[] = []
  let current: SessionEntryInfo | undefined = entries.at(-1)
  while (current !== undefined) {
    path.push(current)
    current = current.parentId === null ? undefined : byId.get(current.parentId)
  }
  return path.reverse()
}

export interface CompactionCut {
  /** Primera entrada que se conserva; el resumen cubre todo lo anterior. */
  readonly firstKeptEntryId: string
  /** Mensajes que se resumen, en orden. */
  readonly messagesToSummarize: readonly Message[]
}

/**
 * Encuentra el corte que conserva aproximadamente `keepRecentTokens`.
 *
 * Camina desde el final acumulando la estimación hasta superar el presupuesto, avanza hasta la
 * siguiente frontera de turno (`user`) y, si no hay ninguna, conserva el último turno completo. Un
 * corte que no dejaría nada que resumir devuelve `undefined` (no hay compactación útil).
 */
export function selectCompactionCut(
  path: readonly SessionEntryInfo[],
  keepRecentTokens: number,
  charsPerToken?: number,
): CompactionCut | undefined {
  const conversation = conversationEntries(path)
  if (conversation.length < 2) return undefined
  let accumulated = 0
  let candidate = 0
  for (let index = conversation.length - 1; index >= 0; index--) {
    const message = conversation[index]?.message
    if (message === undefined) continue
    accumulated += estimateMessageTokens(message, charsPerToken)
    if (accumulated >= keepRecentTokens) {
      candidate = index
      break
    }
  }
  let keepFrom = -1
  for (let index = candidate; index < conversation.length; index++) {
    if (conversation[index]?.message?.role === "user") {
      keepFrom = index
      break
    }
  }
  if (keepFrom === -1) {
    // No hay una frontera de turno después del presupuesto: se conserva el último turno entero.
    for (let index = conversation.length - 1; index >= 0; index--) {
      if (conversation[index]?.message?.role === "user") {
        keepFrom = index
        break
      }
    }
  }
  if (keepFrom <= 0) return undefined
  const kept = conversation[keepFrom]
  if (kept === undefined) return undefined
  return {
    firstKeptEntryId: kept.id,
    messagesToSummarize: conversation
      .slice(0, keepFrom)
      .map((entry) => entry.message)
      .filter((message): message is Message => message !== undefined),
  }
}

/** Máximo de caracteres de un resultado de tool en la conversación serializada. */
export const MAX_TOOL_RESULT_CHARS = 2000

/**
 * Serializa la conversación para el modelo que resume.
 *
 * Los resultados de tools se recortan: el resumen no necesita el cuerpo entero y así la llamada de
 * compactación no se acerca al límite que intenta evitar. El rol va en cada bloque para que el
 * resumen no confunda lo que dijo la persona con lo que dijo el modelo.
 */
export function serializeConversation(
  messages: readonly Message[],
  maxToolResultChars: number = MAX_TOOL_RESULT_CHARS,
): string {
  const blocks: string[] = []
  for (const message of messages) {
    if (message.role === "user") {
      blocks.push(`[user]\n${message.content}`)
    } else if (message.role === "assistant") {
      const calls = (message.toolCalls ?? [])
        .map((call) => `[tool call: ${call.name}] ${JSON.stringify(call.input)}`)
        .join("\n")
      blocks.push(
        `[assistant]\n${[message.content, calls].filter((part) => part.length > 0).join("\n")}`,
      )
    } else if (message.role === "tool") {
      const label = message.name === undefined ? "" : `:${message.name}`
      const content = message.content.length > maxToolResultChars
        ? `${message.content.slice(0, maxToolResultChars)}… (truncated)`
        : message.content
      blocks.push(`[tool${label}]\n${content}`)
    }
  }
  return blocks.join("\n\n")
}

/** Plantilla fija del resumen: la misma forma en todas las compactaciones. */
export const SUMMARY_TEMPLATE = `## Goal
[What the user is trying to accomplish; multiple items if the session covers several tasks.]

## Constraints & Preferences
- [Requirements, preferences or constraints mentioned by the user, or "(none)"]

## Progress
### Done
- [Completed work]
### Active
- [Work in progress]
### Blocked
- [Blockers, or "(none)"]

## Key Decisions
- [Decisions and their reasons]

## Files
- [Files read or modified, with a short note]

## Next Steps
- [What the next model should do]

## Critical Context
- [Data, errors or references that must not be lost]`

/**
 * Construye la petición de resumen.
 *
 * Sin resumen previo usa la plantilla completa; con uno, pide consolidar y da prioridad a la
 * historia nueva. Las instrucciones de la persona (si las hay) mandan sobre la plantilla.
 */
export function renderSummaryRequest(input: {
  readonly messages: readonly Message[]
  readonly instructions?: string
  readonly previousSummary?: string
}): string {
  const parts = [
    "You are compacting a conversation into a checkpoint summary that another model will use to continue the work. Reply with the summary only, using the structure below.",
    SUMMARY_TEMPLATE,
  ]
  if (input.previousSummary !== undefined) {
    parts.push(
      "A previous summary exists. Consolidate it with the new history: the new history takes precedence and you must not copy the previous summary literally.",
      `<previous-summary>\n${input.previousSummary}\n</previous-summary>`,
    )
  }
  if (input.instructions !== undefined && input.instructions.trim().length > 0) {
    parts.push(`Additional instructions from the user:\n${input.instructions}`)
  }
  parts.push(`<conversation>\n${serializeConversation(input.messages)}\n</conversation>`)
  return parts.join("\n\n")
}
