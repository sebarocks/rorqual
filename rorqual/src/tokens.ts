/**
 * Contabilidad de tokens (M8).
 *
 * El dato autoritativo es el uso que reporta el proveedor y viaja en el mensaje `assistant`. La
 * estimación de respaldo es la heurística de 4 caracteres por token que usan DSH, pi, OpenCode y
 * Codex: sirve para medir la cola que aún no se ha enviado y para decidir cuándo compactar, no para
 * facturar. No hay tokenizer real ni catálogo de modelos.
 *
 * Todo lo de este módulo es puro: lo comparten el medidor de la sesión, la compactación, la vista y
 * las pruebas.
 */
import type {
  Message,
  SessionUsage,
  TokenMeasurement,
  TokenUsage,
  ToolSummary,
} from "./contracts.ts"

/** Densidad fija de la estimación, igual que en los cuatro harnesses comparados. */
export const CHARS_PER_TOKEN = 4

/** Estima los tokens de un texto con la densidad configurada. */
export function estimateTextTokens(text: string, charsPerToken: number = CHARS_PER_TOKEN): number {
  if (text.length === 0) return 0
  return Math.ceil(text.length / charsPerToken)
}

/** Estima los tokens de un mensaje, incluidos tool calls, nombre y parches de secciones. */
export function estimateMessageTokens(
  message: Message,
  charsPerToken: number = CHARS_PER_TOKEN,
): number {
  let chars = message.content.length
  if (message.name !== undefined) chars += message.name.length
  for (const call of message.toolCalls ?? []) {
    chars += call.name.length + JSON.stringify(call.input).length
  }
  for (const [name, value] of Object.entries(message.sections ?? {})) {
    chars += name.length + (value ?? "").length
  }
  return chars === 0 ? 0 : Math.ceil(chars / charsPerToken)
}

/** Estima los tokens de una lista de mensajes. */
export function estimateMessagesTokens(
  messages: readonly Message[],
  charsPerToken: number = CHARS_PER_TOKEN,
): number {
  let tokens = 0
  for (const message of messages) tokens += estimateMessageTokens(message, charsPerToken)
  return tokens
}

/** Estima los tokens que ocupan los esquemas de tools de la petición. */
export function estimateToolsTokens(
  tools: readonly ToolSummary[],
  charsPerToken: number = CHARS_PER_TOKEN,
): number {
  if (tools.length === 0) return 0
  return Math.ceil(JSON.stringify(tools).length / charsPerToken)
}

/**
 * Tokens de contexto que representa un uso del proveedor.
 *
 * Se prefiere `total` cuando el proveedor lo declara; si no, `input + output`. `cachedInput` es un
 * detalle de `input` en la API de chat y no se suma para no contar dos veces.
 */
export function usageTokens(usage: TokenUsage): number {
  return usage.total ?? usage.input + usage.output
}

/** Último uso medido del transcript, con la posición del mensaje que lo trae. */
export function lastUsage(
  messages: readonly Message[],
): { readonly usage: TokenUsage; readonly index: number } | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role !== "assistant" || message.usage === undefined) continue
    return { usage: message.usage, index }
  }
  return undefined
}

export interface MeasureContextOptions {
  readonly tools?: readonly ToolSummary[]
  readonly charsPerToken?: number
  /** Ventana declarada, si se conoce; se copia al resultado. */
  readonly limit?: number
}

/**
 * Mide el contexto que vería el modelo.
 *
 * Si hay uso medido, se parte de él y se estima solo la cola posterior —la regla de pi—; si no, se
 * estima todo. Los tokens de tools se suman únicamente en la estimación completa, porque el uso del
 * proveedor ya incluye el prompt y los esquemas que envió.
 */
export function measureContext(
  messages: readonly Message[],
  options: MeasureContextOptions = {},
): TokenMeasurement {
  const charsPerToken = options.charsPerToken ?? CHARS_PER_TOKEN
  const tools = options.tools ?? []
  const messagesTokens = estimateMessagesTokens(messages, charsPerToken)
  const promptTokens = estimateMessagesTokens(
    messages.filter((message) => message.role === "system"),
    charsPerToken,
  )
  const toolTokens = estimateToolsTokens(tools, charsPerToken)
  const measured = lastUsage(messages)
  let contextTokens: number
  if (measured === undefined) {
    contextTokens = messagesTokens + toolTokens
  } else {
    let trailing = 0
    for (let index = measured.index + 1; index < messages.length; index++) {
      const message = messages[index]
      if (message !== undefined) trailing += estimateMessageTokens(message, charsPerToken)
    }
    contextTokens = usageTokens(measured.usage) + trailing
  }
  return {
    contextTokens,
    promptTokens,
    messagesTokens,
    toolTokens,
    ...(measured === undefined ? {} : { lastUsage: measured.usage }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  }
}

/** Uso acumulado del historial completo: incluye pasos que una compactación dejó fuera del modelo. */
export function usageTotals(
  messages: readonly Message[],
): { readonly input: number; readonly output: number } {
  let input = 0
  let output = 0
  for (const message of messages) {
    if (message.role !== "assistant" || message.usage === undefined) continue
    input += message.usage.input
    output += message.usage.output
  }
  return { input, output }
}

/** Proyección de uso para `SessionView`: contexto actual + totales del historial completo. */
export function sessionUsage(
  context: readonly Message[],
  history: readonly Message[],
  options: MeasureContextOptions = {},
): SessionUsage {
  const measurement = measureContext(context, options)
  const totals = usageTotals(history)
  return {
    contextTokens: measurement.contextTokens,
    inputTokens: totals.input,
    outputTokens: totals.output,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  }
}
