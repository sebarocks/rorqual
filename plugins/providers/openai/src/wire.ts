/**
 * Traducción del cable de OpenAI para `llm-openai` (M1a, M1b).
 *
 * Este módulo no hace red: recibe el transcript neutral y devuelve el cuerpo de la petición, y al
 * revés. El transporte del kernel es el único que sale, así que aquí no hay `fetch`, credenciales ni
 * origen. La traducción de chat se comparte con la de Responses solo en lo que de verdad es común
 * —el plegado del prompt y el uso—; los items, las tools y el stream son distintos.
 */
import {
  type LlmReplay,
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

/** Dialectos que este paquete aporta; el sobre de replay los nombra. */
export const OPENAI_CHAT = "openai-chat"
export const OPENAI_RESPONSES = "openai-responses"

/** Contexto mínimo que un dialecto necesita para armar su cuerpo y leer su sobre. */
export interface WireContext {
  readonly model: string
  readonly params: Readonly<Record<string, unknown>>
}

/** El prompt plegado: un solo system de cabeza, igual para los dos dialectos (M8). */
export function foldPrompt(messages: readonly Message[]): string {
  return renderPrompt(replayPrompt(messages))
}

/** El sobre sirve solo si lo escribió este dialecto para este modelo exacto. */
export function usableReplay(
  message: Message,
  dialect: string,
  model: string,
): LlmReplay | undefined {
  const replay = message.replay
  if (replay === undefined) return undefined
  if (replay.dialect !== dialect || replay.model !== model) return undefined
  return replay
}

// ---------------------------------------------------------------------------------------------
// Chat Completions
// ---------------------------------------------------------------------------------------------

/** Cuerpo de `POST /chat/completions`. */
export function chatBody(input: {
  readonly request: LlmRequest
  readonly context: WireContext
  readonly temperature?: number
  readonly stream: boolean
  readonly streamUsage: boolean
}): Record<string, unknown> {
  const { request, context } = input
  const conversation = request.messages
    .filter((message) => message.role !== "system")
    .map(toChatMessage)
  const system = foldPrompt(request.messages)
  return {
    model: context.model,
    messages: system.length > 0
      ? [{ role: "system", content: system }, ...conversation]
      : conversation,
    ...(request.tools.length > 0 ? { tools: request.tools.map(toChatTool) } : {}),
    ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
    ...reasoningFields(context.params, "chat"),
    ...(input.stream ? { stream: true } : {}),
    ...(input.stream && input.streamUsage ? { stream_options: { include_usage: true } } : {}),
  }
}

/** Traduce el transcript neutral a mensajes de Chat Completions; un dialecto compatible lo reusa. */
export function toChatMessage(message: Message): Record<string, unknown> {
  if (message.role === "assistant") {
    return {
      role: message.role,
      content: message.content || null,
      ...(message.toolCalls === undefined
        ? {}
        : { tool_calls: message.toolCalls.map(toChatToolCall) }),
    }
  }
  if (message.role === "tool") {
    return { role: message.role, content: message.content, tool_call_id: message.toolCallId }
  }
  return { role: message.role, content: message.content }
}

/** Traduce una tool del request al sobre `function` de Chat Completions. */
export function toChatTool(tool: ToolSummary): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: tool.name,
      ...(tool.description === undefined ? {} : { description: tool.description }),
      ...(tool.inputSchema === undefined ? {} : { parameters: tool.inputSchema }),
    },
  }
}

function toChatToolCall(call: ToolCall): Record<string, unknown> {
  return {
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.input) },
  }
}

/**
 * Lee `usage` de un payload de chat o de un chunk de stream.
 *
 * Un bloque ausente o incompleto no es un error: el proveedor no reporta uso y el medidor cae a su
 * estimación. Los detalles de caché y razonamiento se conservan cuando vienen.
 */
export function readChatUsage(payload: unknown): TokenUsage | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined
  const usage = payload.usage
  const input = tokenCount(usage.prompt_tokens)
  const output = tokenCount(usage.completion_tokens)
  if (input === undefined || output === undefined) return undefined
  const total = tokenCount(usage.total_tokens)
  const promptDetails = isRecord(usage.prompt_tokens_details)
    ? tokenCount(usage.prompt_tokens_details.cached_tokens)
    : undefined
  const completionDetails = isRecord(usage.completion_tokens_details)
    ? tokenCount(usage.completion_tokens_details.reasoning_tokens)
    : undefined
  return {
    input,
    output,
    ...(total === undefined ? {} : { total }),
    ...(promptDetails === undefined ? {} : { cachedInput: promptDetails }),
    ...(completionDetails === undefined ? {} : { reasoning: completionDetails }),
  }
}

/** Convierte una respuesta completa de chat al contrato neutral. */
export function fromChatPayload(payload: unknown): LlmResponse {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0])) {
    throw new Error("LLM response did not contain choices[0]")
  }
  if (isRecord(payload.error)) throw new Error(providerError(payload.error))
  const message = payload.choices[0].message
  if (!isRecord(message)) throw new Error("LLM response did not contain choices[0].message")
  if (message.refusal !== undefined && message.refusal !== null) {
    throw new Error(`LLM refused the request: ${String(message.refusal)}`)
  }
  const content = message.content === null || typeof message.content === "string"
    ? message.content
    : undefined
  const rawCalls = message.tool_calls
  if (rawCalls !== undefined && !Array.isArray(rawCalls)) {
    throw new Error("LLM tool_calls was not an array")
  }
  const toolCalls = rawCalls?.map((call) => {
    if (
      !isRecord(call) || typeof call.id !== "string" || !isRecord(call.function) ||
      typeof call.function.name !== "string" || typeof call.function.arguments !== "string"
    ) {
      throw new Error("LLM response contained an invalid tool call")
    }
    return {
      id: call.id,
      name: call.function.name,
      input: parseArguments(call.function.arguments, call.id),
    }
  })
  const usage = readChatUsage(payload)
  return {
    content,
    ...(toolCalls?.length ? { toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
  }
}

/** Un fragmento de tool call del stream: el proveedor reparte id, nombre y argumentos. */
export interface ChatToolCallFragment {
  readonly index: number
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
}

/** Acumulador de un hueco de tool call. */
export interface ChatPartialCall {
  id?: string
  name?: string
  arguments: string
}

/** Une un fragmento en su hueco; un id o nombre que cambia en el mismo hueco es un defecto. */
export function mergeChatToolCall(
  partials: Map<number, ChatPartialCall>,
  part: ChatToolCallFragment,
): void {
  const current = partials.get(part.index) ?? { arguments: "" }
  if (part.id !== undefined) {
    if (current.id !== undefined && current.id !== part.id) {
      throw new Error(`LLM stream mixed tool call ids in slot ${part.index}`)
    }
    current.id = part.id
  }
  if (part.name !== undefined) {
    if (current.name !== undefined && current.name !== part.name) {
      throw new Error(`LLM stream mixed tool call names in slot ${part.index}`)
    }
    current.name = part.name
  }
  if (part.arguments !== undefined) current.arguments += part.arguments
  partials.set(part.index, current)
}

/**
 * Cierra los huecos del stream de chat: un hueco sin id o sin nombre es un defecto del proveedor.
 *
 * Vive aquí y no en el dialecto para que un dialecto que compone la traducción de OpenAI
 * (`openrouter-chat`) use exactamente la misma validación.
 */
export function finishChatToolCalls(
  partials: ReadonlyMap<number, ChatPartialCall>,
): ToolCall[] {
  const calls: ToolCall[] = []
  for (const [index, partial] of [...partials.entries()].sort(([a], [b]) => a - b)) {
    if (partial.id === undefined || partial.name === undefined) {
      throw new Error(`LLM stream tool call ${index} is incomplete`)
    }
    calls.push({
      id: partial.id,
      name: partial.name,
      input: parseArguments(partial.arguments, partial.id),
    })
  }
  return calls
}

/** Lee el `delta` de un chunk de chat; un chunk de uso no aporta contenido. */
export function readChatDelta(payload: unknown): {
  readonly content?: string
  readonly toolCalls: readonly ChatToolCallFragment[]
} {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0])) {
    return { toolCalls: [] }
  }
  const delta = payload.choices[0].delta
  if (!isRecord(delta)) return { toolCalls: [] }
  const content = typeof delta.content === "string" ? delta.content : undefined
  if (delta.tool_calls === undefined) return { content, toolCalls: [] }
  if (!Array.isArray(delta.tool_calls)) {
    throw new Error("LLM stream tool_calls was not an array")
  }
  const toolCalls = delta.tool_calls.map((call) => {
    if (!isRecord(call) || !Number.isInteger(call.index) || typeof call.index !== "number") {
      throw new Error("LLM stream contained an invalid tool call delta")
    }
    const fn = call.function
    if (fn !== undefined && !isRecord(fn)) {
      throw new Error("LLM stream contained an invalid tool call function")
    }
    return {
      index: call.index as number,
      ...(typeof call.id === "string" ? { id: call.id } : {}),
      ...(typeof fn?.name === "string" ? { name: fn.name } : {}),
      ...(typeof fn?.arguments === "string" ? { arguments: fn.arguments } : {}),
    }
  })
  return { content, toolCalls }
}

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

/**
 * Cuerpo de `POST /responses`.
 *
 * `store: false` y `include: ["reasoning.encrypted_content"]` son la condición del replay: el estado
 * de razonamiento viaja cifrado en la respuesta y se devuelve como item en el turno siguiente. Sin
 * eso, la continuidad de los modelos de razonamiento se rompe en el segundo turno (M1b).
 */
export function responsesBody(input: {
  readonly request: LlmRequest
  readonly context: WireContext
  readonly temperature?: number
  readonly stream: boolean
}): Record<string, unknown> {
  const { request, context } = input
  const instructions = foldPrompt(request.messages)
  const tools: Record<string, unknown>[] = request.tools.map(toResponsesTool)
  if (request.webSearch !== undefined) tools.push(toResponsesWebSearchTool(request.webSearch))
  return {
    model: context.model,
    input: responsesInput(request.messages, context.model),
    ...(instructions.length > 0 ? { instructions } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    store: false,
    include: ["reasoning.encrypted_content"],
    ...reasoningFields(context.params, "responses"),
    ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
    ...(input.stream ? { stream: true } : {}),
  }
}

function toResponsesTool(tool: ToolSummary): Record<string, unknown> {
  return {
    type: "function",
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    ...(tool.inputSchema === undefined ? {} : { parameters: tool.inputSchema }),
  }
}

/** Traduce la opción portable de búsqueda web a la server tool nativa de OpenAI Responses (P63). */
function toResponsesWebSearchTool(options: LlmWebSearchOptions): Record<string, unknown> {
  return {
    type: "web_search",
    ...(options.allowedDomains?.length
      ? { filters: { allowed_domains: [...options.allowedDomains] } }
      : {}),
  }
}

/**
 * Ítems de entrada de Responses.
 *
 * El estado de razonamiento del turno anterior se reenvía **antes** del mensaje y de las
 * `function_call` del mismo paso, que es el orden en que el proveedor los emitió. Un sobre de otro
 * modelo se descarta: reutilizarlo mezclaría firmas que no valen (D272).
 */
export function responsesInput(
  messages: readonly Message[],
  model: string,
): readonly Record<string, unknown>[] {
  const items: Record<string, unknown>[] = []
  for (const message of messages) {
    if (message.role === "system") continue
    if (message.role === "user") {
      items.push({ role: "user", content: [{ type: "input_text", text: message.content }] })
      continue
    }
    if (message.role === "tool") {
      items.push({
        type: "function_call_output",
        call_id: message.toolCallId,
        output: message.content,
      })
      continue
    }
    const replay = usableReplay(message, OPENAI_RESPONSES, model)
    if (replay?.items !== undefined) {
      for (const item of replay.items) {
        if (isRecord(item)) items.push(item)
      }
    }
    if (message.content.length > 0) {
      items.push({
        role: "assistant",
        content: [{ type: "output_text", text: message.content }],
      })
    }
    for (const call of message.toolCalls ?? []) {
      items.push({
        type: "function_call",
        call_id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.input),
      })
    }
  }
  return items
}

/** Convierte una respuesta completa de Responses al contrato neutral, con su sobre. */
export function fromResponsesPayload(
  payload: unknown,
  context: { readonly model: string; readonly phase?: string },
): LlmResponse {
  if (!isRecord(payload)) throw new Error("LLM response was not an object")
  if (isRecord(payload.error)) throw new Error(providerError(payload.error))
  if (payload.status === "failed") throw new Error("LLM response failed")
  const output = payload.output
  if (!Array.isArray(output)) throw new Error("LLM response did not contain output")
  const texts: string[] = []
  const toolCalls: ToolCall[] = []
  const reasoning: Record<string, unknown>[] = []
  for (const item of output) {
    if (!isRecord(item)) continue
    if (item.type === "message") {
      const content = Array.isArray(item.content) ? item.content : []
      for (const part of content) {
        if (!isRecord(part)) continue
        if (part.type === "output_text" && typeof part.text === "string") texts.push(part.text)
        if (part.type === "refusal" && typeof part.refusal === "string") {
          throw new Error(`LLM refused the request: ${part.refusal}`)
        }
      }
      continue
    }
    if (item.type === "function_call") {
      if (
        typeof item.call_id !== "string" || typeof item.name !== "string" ||
        typeof item.arguments !== "string"
      ) {
        throw new Error("LLM response contained an invalid function_call")
      }
      toolCalls.push({
        id: item.call_id,
        name: item.name,
        input: parseArguments(item.arguments, item.call_id),
      })
      continue
    }
    // Solo el razonamiento cifrado se puede reenviar; el resto del estado no es portable.
    if (item.type === "reasoning" && typeof item.encrypted_content === "string") {
      reasoning.push(item)
    }
  }
  const usage = readResponsesUsage(payload)
  const replay = responsesReplay(payload, context, reasoning)
  return {
    content: texts.length > 0 ? texts.join("") : null,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(replay === undefined ? {} : { replay }),
  }
}

function responsesReplay(
  payload: Record<string, unknown>,
  context: { readonly model: string; readonly phase?: string },
  items: readonly Record<string, unknown>[],
): LlmReplay | undefined {
  const responseId = typeof payload.id === "string" ? payload.id : undefined
  if (items.length === 0 && responseId === undefined) return undefined
  return {
    dialect: OPENAI_RESPONSES,
    model: context.model,
    ...(responseId === undefined ? {} : { responseId }),
    ...(context.phase === undefined ? {} : { phase: context.phase }),
    ...(items.length === 0 ? {} : { items }),
  }
}

/** Uso de Responses: `input_tokens`/`output_tokens`, con detalles de caché y razonamiento. */
export function readResponsesUsage(payload: unknown): TokenUsage | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined
  const usage = payload.usage
  const input = tokenCount(usage.input_tokens)
  const output = tokenCount(usage.output_tokens)
  if (input === undefined || output === undefined) return undefined
  const total = tokenCount(usage.total_tokens)
  const cached = isRecord(usage.input_tokens_details)
    ? tokenCount(usage.input_tokens_details.cached_tokens)
    : undefined
  const reasoning = isRecord(usage.output_tokens_details)
    ? tokenCount(usage.output_tokens_details.reasoning_tokens)
    : undefined
  return {
    input,
    output,
    ...(total === undefined ? {} : { total }),
    ...(cached === undefined ? {} : { cachedInput: cached }),
    ...(reasoning === undefined ? {} : { reasoning }),
  }
}

// ---------------------------------------------------------------------------------------------
// Parámetros y utilidades
// ---------------------------------------------------------------------------------------------

/**
 * Traduce los parámetros de razonamiento del catálogo al vocabulario de cada dialecto.
 *
 * Son parámetros, no un eje de identidad del modelo: `reasoning.effort` y `reasoning.summary` se
 * envían cuando la tabla o el operador los declaran, y `max_output_tokens` solo cuando hay override.
 * `reasoning.mode`/`reasoning.context`/`phase` son de OpenRouter o de la sesión y no viajan a la API
 * de OpenAI en estos dialectos.
 */
function reasoningFields(
  params: Readonly<Record<string, unknown>>,
  dialect: "chat" | "responses",
): Record<string, unknown> {
  const effort = params["reasoning.effort"]
  const summary = params["reasoning.summary"]
  const maxOutput = params["max_output_tokens"]
  if (dialect === "chat") {
    return {
      ...(typeof effort === "string" ? { reasoning_effort: effort } : {}),
      ...(typeof maxOutput === "number" ? { max_completion_tokens: maxOutput } : {}),
    }
  }
  return {
    ...(typeof effort === "string" || typeof summary === "string"
      ? {
        reasoning: {
          ...(typeof effort === "string" ? { effort } : {}),
          ...(typeof summary === "string" ? { summary } : {}),
        },
      }
      : {}),
    ...(typeof maxOutput === "number" ? { max_output_tokens: maxOutput } : {}),
  }
}

/** `true` si la metadata declara que el modelo no habla el dialecto. */
export function lacksEndpoint(
  info: { readonly endpoints?: readonly string[] },
  endpoint: string,
): boolean {
  return info.endpoints !== undefined && !info.endpoints.includes(endpoint)
}

/** `true` si la metadata declara que Chat Completions no soporta tools en este modelo. */
export function lacksChatTools(
  info: { readonly params?: Readonly<Record<string, unknown>> },
): boolean {
  return info.params?.["chat.tools"] === false
}

function parseArguments(raw: string, id: string): unknown {
  if (raw.length === 0) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`LLM tool call ${id} had invalid JSON arguments`)
  }
}

function providerError(error: Record<string, unknown>): string {
  const message = typeof error.message === "string" ? error.message : "unknown provider error"
  return `LLM request failed: ${message}`
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
