/**
 * Traducción del cable de Anthropic Messages para `llm-anthropic` (M4).
 *
 * Este módulo no hace red: recibe el transcript neutral y devuelve el cuerpo de la petición, y al
 * revés. Las diferencias con OpenAI Chat no son cosméticas: el `system` va de primer nivel, las
 * tools se declaran con `input_schema`, el resultado de una tool es un bloque `tool_result` dentro
 * de un turno `user` y el stream usa eventos con nombre. Nada de eso cabe en «otra URL».
 *
 * El razonamiento queda fuera de v1 (P54): el dialecto envía `thinking: { type: "disabled" }` salvo
 * que el despliegue diga otra cosa, y no produce sobre de replay. Reenviar firmas de `thinking` sin
 * un sobre versionado rompería el segundo turno.
 */
import {
  HarnessError,
  type LlmRequest,
  type LlmResponse,
  type LlmWebSearchOptions,
  type Message,
  renderPrompt,
  replayPrompt,
  type TokenUsage,
  type ToolCall,
  type ToolSummary,
} from "@rorqual/harness"

/** Dialecto que este paquete aporta; el sobre de replay lo nombraría. */
export const ANTHROPIC_MESSAGES = "anthropic-messages"

/** `max_tokens` es obligatorio en la API; este es el tope cuando nadie lo declara. */
export const DEFAULT_MAX_TOKENS = 8192

/** Contexto mínimo que el dialecto necesita para armar su cuerpo. */
export interface WireContext {
  readonly model: string
  readonly params: Readonly<Record<string, unknown>>
  /** Salida máxima declarada por el catálogo; es el default de `max_tokens`. */
  readonly maxOutput?: number
}

/** El prompt plegado: un solo `system` de cabeza, igual que en los otros dialectos (M8). */
export function foldPrompt(messages: readonly Message[]): string {
  return renderPrompt(replayPrompt(messages))
}

/** Cuerpo de `POST /v1/messages`. */
export function anthropicBody(input: {
  readonly request: LlmRequest
  readonly context: WireContext
  readonly temperature?: number
  readonly stream: boolean
}): Record<string, unknown> {
  const params = input.context.params
  const system = foldPrompt(input.request.messages)
  const temperature = input.temperature ?? numberParam(params.temperature)
  const topP = numberParam(params.top_p)
  const stop = stringList(params.stop_sequences)
  const tools: Record<string, unknown>[] = input.request.tools.map(toAnthropicTool)
  if (input.request.webSearch !== undefined) {
    tools.push(toAnthropicWebSearchTool(input.request.webSearch))
  }
  return {
    model: input.context.model,
    max_tokens: maxTokens(input.context),
    messages: anthropicMessages(input.request.messages),
    ...(system.length > 0 ? { system } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(temperature === undefined ? {} : { temperature }),
    ...(topP === undefined ? {} : { top_p: topP }),
    ...(stop === undefined ? {} : { stop_sequences: stop }),
    thinking: thinkingParam(params.thinking),
    ...(input.stream ? { stream: true } : {}),
  }
}

/** Traduce la opción portable de búsqueda web a la server tool `web_search_20250305` (P63). */
function toAnthropicWebSearchTool(options: LlmWebSearchOptions): Record<string, unknown> {
  return {
    type: "web_search_20250305",
    name: "web_search",
    ...(options.maxResults === undefined ? {} : { max_uses: options.maxResults }),
    ...(options.allowedDomains?.length ? { allowed_domains: [...options.allowedDomains] } : {}),
  }
}

/** Un turno del cable, con sus bloques. */
interface AnthropicTurn {
  role: "user" | "assistant"
  content: Record<string, unknown>[]
}

/**
 * Traduce el transcript neutral a turnos de Anthropic.
 *
 * Los mensajes `tool` consecutivos se funden en **un solo** turno `user` con todos los
 * `tool_result`: la API exige que el turno siguiente a un `tool_use` traiga el resultado de cada
 * llamada, y que los resultados vayan antes que cualquier texto. Un mensaje `tool` sin
 * `toolCallId` es un defecto del transcript y falla cerrado en vez de mandar un id vacío.
 */
export function anthropicMessages(messages: readonly Message[]): readonly AnthropicTurn[] {
  const turns: AnthropicTurn[] = []
  for (const message of messages) {
    if (message.role === "system") continue
    const blocks = blocksOf(message)
    if (blocks.length === 0) continue
    const role: "user" | "assistant" = message.role === "assistant" ? "assistant" : "user"
    const last = turns[turns.length - 1]
    if (last !== undefined && last.role === role) {
      last.content = mergeBlocks(role, last.content, blocks)
      continue
    }
    turns.push({ role, content: blocks })
  }
  return turns
}

/** Bloques de un mensaje: texto, `tool_use` o `tool_result`. */
function blocksOf(message: Message): Record<string, unknown>[] {
  if (message.role === "assistant") {
    const blocks: Record<string, unknown>[] = []
    if (message.content.length > 0) blocks.push({ type: "text", text: message.content })
    for (const call of message.toolCalls ?? []) {
      blocks.push({
        type: "tool_use",
        id: call.id,
        name: call.name,
        input: isRecord(call.input) ? call.input : { value: call.input ?? null },
      })
    }
    return blocks
  }
  if (message.role === "tool") {
    if (message.toolCallId === undefined || message.toolCallId.length === 0) {
      throw new HarnessError(
        "invalid_input",
        "a tool message without toolCallId cannot be translated to Anthropic Messages",
      )
    }
    // El resultado viaja como string: un bloque de texto vacío no es un resultado válido.
    return [{
      type: "tool_result",
      tool_use_id: message.toolCallId,
      content: message.content,
    }]
  }
  return message.content.length === 0 ? [] : [{ type: "text", text: message.content }]
}

/** Funde bloques de un mismo rol; en `user`, los `tool_result` van siempre primero. */
function mergeBlocks(
  role: "user" | "assistant",
  current: readonly Record<string, unknown>[],
  incoming: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  if (role === "assistant") return [...current, ...incoming]
  const results = [
    ...current.filter((block) => block.type === "tool_result"),
    ...incoming.filter((block) => block.type === "tool_result"),
  ]
  if (results.length === 0) return [...current, ...incoming]
  const rest = [
    ...current.filter((block) => block.type !== "tool_result"),
    ...incoming.filter((block) => block.type !== "tool_result"),
  ]
  return [...results, ...rest]
}

/** Declaración de una tool; Anthropic exige `input_schema` con forma de objeto. */
export function toAnthropicTool(tool: ToolSummary): Record<string, unknown> {
  return {
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    input_schema: isRecord(tool.inputSchema)
      ? tool.inputSchema
      : { type: "object", properties: {} },
  }
}

/** `max_tokens`: override del despliegue, salida máxima del catálogo o el tope por defecto. */
function maxTokens(context: WireContext): number {
  const declared = numberParam(context.params.max_tokens)
  if (declared !== undefined) return positiveInteger(declared)
  if (context.maxOutput !== undefined) return positiveInteger(context.maxOutput)
  return DEFAULT_MAX_TOKENS
}

/** `thinking` por defecto desactivado (P54); el despliegue puede habilitarlo con sus params. */
function thinkingParam(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return { type: "disabled" }
  const type = value.type
  if (type !== "enabled" && type !== "disabled") {
    throw new HarnessError("invalid_input", 'thinking.type must be "enabled" or "disabled"')
  }
  return { type }
}

/**
 * Uso parcial de un payload: `message_start` trae entrada y `message_delta` la salida final.
 *
 * La API no repite la entrada en el cierre del stream, así que leer el uso completo de cada evento
 * perdería uno de los dos. Las partes se funden en el dialecto y se proyectan al contrato al final.
 */
export interface UsageParts {
  readonly input?: number
  readonly output?: number
  readonly cachedInput?: number
}

/** Lee las partes de uso que el payload declare; ausente significa «no reportado», no cero. */
export function readUsageParts(payload: unknown): UsageParts | undefined {
  if (!isRecord(payload)) return undefined
  const container = isRecord(payload.usage) ? payload.usage : payload
  const input = tokenCount(container.input_tokens)
  const output = tokenCount(container.output_tokens)
  const cacheRead = tokenCount(container.cache_read_input_tokens)
  const cacheWrite = tokenCount(container.cache_creation_input_tokens)
  // `input_tokens` excluye la caché: el total de entrada es lo leído más lo escrito en caché.
  const totalInput = input === undefined ? undefined : input + (cacheRead ?? 0) + (cacheWrite ?? 0)
  if (totalInput === undefined && output === undefined && cacheRead === undefined) return undefined
  return {
    ...(totalInput === undefined ? {} : { input: totalInput }),
    ...(output === undefined ? {} : { output }),
    ...(cacheRead === undefined ? {} : { cachedInput: cacheRead }),
  }
}

/** Funde dos lecturas parciales; el último valor definido gana. */
export function mergeUsageParts(
  left: UsageParts | undefined,
  right: UsageParts | undefined,
): UsageParts | undefined {
  if (left === undefined) return right
  if (right === undefined) return left
  const input = right.input ?? left.input
  const output = right.output ?? left.output
  const cachedInput = right.cachedInput ?? left.cachedInput
  return {
    ...(input === undefined ? {} : { input }),
    ...(output === undefined ? {} : { output }),
    ...(cachedInput === undefined ? {} : { cachedInput }),
  }
}

/** Proyecta las partes al uso del contrato; sin entrada y salida no hay uso que reportar. */
export function usageFromParts(parts: UsageParts | undefined): TokenUsage | undefined {
  if (parts === undefined || parts.input === undefined || parts.output === undefined) {
    return undefined
  }
  return {
    input: parts.input,
    output: parts.output,
    ...(parts.cachedInput === undefined ? {} : { cachedInput: parts.cachedInput }),
  }
}

/** Uso completo de una respuesta no incremental. */
export function readAnthropicUsage(payload: unknown): TokenUsage | undefined {
  return usageFromParts(readUsageParts(payload))
}

/** Mensaje de error del proveedor, sin el cuerpo crudo. */
export function providerError(error: unknown): string {
  const message = isRecord(error) && typeof error.message === "string"
    ? error.message
    : "unknown provider error"
  return `LLM request failed: ${message}`
}

/** Convierte una respuesta completa de Messages al contrato neutral. */
export function fromAnthropicPayload(payload: unknown): LlmResponse {
  if (!isRecord(payload)) throw new Error("LLM response was not a JSON object")
  if (payload.type === "error" || isRecord(payload.error)) {
    throw new Error(providerError(payload.error))
  }
  if (payload.stop_reason === "refusal") throw new Error("LLM refused the request")
  if (!Array.isArray(payload.content)) {
    throw new Error("LLM response did not contain a content array")
  }
  let text = ""
  const toolCalls: ToolCall[] = []
  for (const block of payload.content) {
    if (!isRecord(block)) continue
    if (block.type === "text" && typeof block.text === "string") {
      text += block.text
      continue
    }
    if (block.type === "tool_use") {
      if (typeof block.id !== "string" || typeof block.name !== "string") {
        throw new Error("LLM response contained an invalid tool_use block")
      }
      toolCalls.push({
        id: block.id,
        name: block.name,
        input: isRecord(block.input) ? block.input : {},
      })
    }
    // `thinking` y `redacted_thinking` no se interpretan en v1 (P54).
  }
  const usage = readAnthropicUsage(payload)
  const id = typeof payload.id === "string" && payload.id.length > 0 ? payload.id : undefined
  return {
    content: text.length > 0 ? text : null,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(id === undefined ? {} : { served: { generationId: id } }),
  }
}

/** `true` si la metadata declara que el modelo no habla este dialecto. */
export function lacksEndpoint(
  info: { readonly endpoints?: readonly string[] },
  endpoint: string,
): boolean {
  return info.endpoints !== undefined && !info.endpoints.includes(endpoint)
}

/** `true` si la metadata declara que Messages no soporta tools en este modelo. */
export function lacksMessagesTools(
  info: { readonly params?: Readonly<Record<string, unknown>> },
): boolean {
  return info.params?.["messages.tools"] === false
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function numberParam(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function stringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === "string")
  return list.length === value.length && list.length > 0 ? list : undefined
}

function positiveInteger(value: number): number {
  return Math.max(1, Math.trunc(value))
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}
