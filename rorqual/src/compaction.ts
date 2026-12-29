/**
 * Compactación de contexto: piezas puras (M9).
 *
 * El servicio de compactación vive en `capabilities/compaction.ts`; aquí están la selección del
 * corte, la serialización de la conversación y la plantilla de resumen. Son funciones puras para
 * poder probar el algoritmo sin sesión ni LLM: el corte opera solo sobre lo posterior a la última
 * compactación, prefiere fronteras de turno (`user`), puede caer a fronteras `assistant` dentro de
 * un turno largo con herramientas y nunca parte un par tool-call/result.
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

/** Tramo del camino aún no compactado: desde `firstKeptEntryId` de la última compactación. */
function activeEntries(path: readonly SessionEntryInfo[]): readonly SessionEntryInfo[] {
  let lastCompaction = -1
  for (let index = path.length - 1; index >= 0; index--) {
    if (path[index]?.compaction !== undefined) {
      lastCompaction = index
      break
    }
  }
  if (lastCompaction === -1) return path
  const firstKept = path[lastCompaction]?.compaction?.firstKeptEntryId
  if (firstKept === null || firstKept === undefined) return path.slice(lastCompaction + 1)
  const keptIndex = path.findIndex((entry) => entry.id === firstKept)
  return keptIndex >= 0 ? path.slice(keptIndex) : path.slice(lastCompaction + 1)
}

function estimateSliceTokens(
  entries: readonly SessionEntryInfo[],
  from: number,
  charsPerToken?: number,
): number {
  let total = 0
  for (let index = from; index < entries.length; index++) {
    const message = entries[index]?.message
    if (message !== undefined) total += estimateMessageTokens(message, charsPerToken)
  }
  return total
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
 * Opera solo sobre el tramo posterior a la última compactación para no re-resumir historia ya
 * compactada ni producir cortes sin avance. Camina desde el final acumulando la estimación hasta
 * superar el presupuesto, prefiere la siguiente frontera de turno (`user`) y, si el presupuesto
 * cae dentro de un turno largo (o único) con herramientas, corta en una frontera segura
 * `assistant` para no dejar resultados `tool` huérfanos. Un corte que no resumiría nada devuelve
 * `undefined`.
 */
export function selectCompactionCut(
  path: readonly SessionEntryInfo[],
  keepRecentTokens: number,
  charsPerToken?: number,
): CompactionCut | undefined {
  const conversation = conversationEntries(activeEntries(path))
  if (conversation.length < 2) return undefined
  let accumulated = 0
  let candidate = 0
  let reachedBudget = false
  for (let index = conversation.length - 1; index >= 0; index--) {
    const message = conversation[index]?.message
    if (message === undefined) continue
    accumulated += estimateMessageTokens(message, charsPerToken)
    if (accumulated >= keepRecentTokens) {
      candidate = index
      reachedBudget = true
      break
    }
  }
  if (!reachedBudget) return undefined

  let keepFrom = -1
  for (let index = Math.max(1, candidate); index < conversation.length; index++) {
    if (conversation[index]?.message?.role === "user") {
      keepFrom = index
      break
    }
  }
  if (keepFrom === -1) {
    let lastUser = -1
    for (let index = Math.min(candidate, conversation.length - 1); index >= 0; index--) {
      if (conversation[index]?.message?.role === "user") {
        lastUser = index
        break
      }
    }
    const lastTurnOversized = lastUser <= 0 ||
      estimateSliceTokens(conversation, lastUser, charsPerToken) > keepRecentTokens * 2
    if (lastTurnOversized) {
      // Turno único largo o turno final desbordado: cortar en una frontera segura `assistant`
      // exigiendo al menos un paso previo, para nunca partir un par tool-call/result.
      const minAssistant = lastUser < 0 ? 1 : lastUser + 2
      for (let index = Math.max(candidate, minAssistant); index < conversation.length; index++) {
        if (conversation[index]?.message?.role === "assistant") {
          keepFrom = index
          break
        }
      }
      if (keepFrom === -1) {
        for (let index = candidate - 1; index >= minAssistant; index--) {
          if (conversation[index]?.message?.role === "assistant") {
            keepFrom = index
            break
          }
        }
      }
    }
    if (keepFrom === -1 && lastUser > 0) keepFrom = lastUser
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
/** Máximo de caracteres de los argumentos de un tool call en la conversación serializada. */
export const MAX_TOOL_CALL_INPUT_CHARS = 2000
/** Máximo de caracteres de un mensaje `user` o `assistant` en la conversación serializada. */
export const MAX_MESSAGE_CHARS = 16_000
/** Tope por defecto del cuerpo de resumen cuando el modelo no declara ventana de contexto. */
export const DEFAULT_MAX_SUMMARY_CHARS = 200_000

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}… (truncated)`
}

function clipMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const marker = "\n\n[… middle of conversation omitted to fit summary budget …]\n\n"
  if (maxChars <= marker.length + 16) return text.slice(0, Math.max(0, maxChars))
  const available = maxChars - marker.length
  const head = Math.floor(available * 0.25)
  const tail = available - head
  return `${text.slice(0, head)}${marker}${text.slice(text.length - tail)}`
}

/**
 * Serializa la conversación para el modelo que resume.
 *
 * Los resultados y argumentos de tools, así como mensajes muy extensos, se recortan: el resumen no
 * necesita el cuerpo entero y así la llamada de compactación no se acerca al límite que intenta
 * evitar. El rol va en cada bloque para que el resumen no confunda lo que dijo la persona con lo
 * que dijo el modelo.
 */
export function serializeConversation(
  messages: readonly Message[],
  maxToolResultChars: number = MAX_TOOL_RESULT_CHARS,
): string {
  const blocks: string[] = []
  for (const message of messages) {
    if (message.role === "user") {
      blocks.push(`[user]\n${truncateText(message.content, MAX_MESSAGE_CHARS)}`)
    } else if (message.role === "assistant") {
      const content = truncateText(message.content, MAX_MESSAGE_CHARS)
      const calls = (message.toolCalls ?? [])
        .map((call) =>
          `[tool call: ${call.name}] ${
            truncateText(JSON.stringify(call.input) ?? "", MAX_TOOL_CALL_INPUT_CHARS)
          }`
        )
        .join("\n")
      blocks.push(
        `[assistant]\n${[content, calls].filter((part) => part.length > 0).join("\n")}`,
      )
    } else if (message.role === "tool") {
      const label = message.name === undefined ? "" : `:${message.name}`
      blocks.push(`[tool${label}]\n${truncateText(message.content, maxToolResultChars)}`)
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
 * historia nueva. Las instrucciones de la persona (si las hay) mandan sobre la plantilla. Cuando
 * se indica `maxChars`, acota el resultado total para que el propio resumen no desborde la ventana.
 */
export function renderSummaryRequest(input: {
  readonly messages: readonly Message[]
  readonly instructions?: string
  readonly previousSummary?: string
  readonly maxChars?: number
}): string {
  const maxChars = input.maxChars
  if (maxChars !== undefined && (!Number.isInteger(maxChars) || maxChars < 1)) {
    throw new RangeError("renderSummaryRequest maxChars must be a positive integer")
  }
  const parts = [
    "You are compacting a conversation into a checkpoint summary that another model will use to continue the work. Reply with the summary only, using the structure below.",
    SUMMARY_TEMPLATE,
  ]
  if (input.previousSummary !== undefined) {
    const previous = maxChars === undefined
      ? input.previousSummary
      : truncateText(input.previousSummary, Math.max(500, Math.floor(maxChars * 0.25)))
    parts.push(
      "A previous summary exists. Consolidate it with the new history: the new history takes precedence and you must not copy the previous summary literally.",
      `<previous-summary>\n${previous}\n</previous-summary>`,
    )
  }
  if (input.instructions !== undefined && input.instructions.trim().length > 0) {
    parts.push(`Additional instructions from the user:\n${input.instructions}`)
  }
  const prefix = `${parts.join("\n\n")}\n\n<conversation>\n`
  const suffix = "\n</conversation>"
  const serialized = serializeConversation(input.messages)
  if (maxChars === undefined) return `${prefix}${serialized}${suffix}`
  const remaining = maxChars - prefix.length - suffix.length
  if (remaining <= 0) return `${prefix}${suffix}`.slice(0, maxChars)
  return `${prefix}${clipMiddle(serialized, remaining)}${suffix}`
}
