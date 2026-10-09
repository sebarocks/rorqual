import type { Component } from "@stroma/core"
import type { Llm, Message, Session, ToolCall, ToolDefinition, ToolSet } from "./contracts.ts"

export interface OpenAiCompatibleOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly temperature?: number
  readonly fetch?: typeof globalThis.fetch
  /**
   * Observa el cuerpo crudo de una respuesta de error del proveedor.
   *
   * El error que se propaga —y que termina publicado en `run.failed` y servido por SSE— lleva solo
   * el status; el cuerpo puede citar credenciales o detalles internos, así que queda aquí, en el
   * proceso del harness, para que el operador lo registre si lo necesita (D70).
   */
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

export function llmProvider(llm: Llm): Component {
  return {
    inject: [],
    provide: ["llm"],
    apply: async function* (ctx) {
      yield ctx.provide("llm", llm)
    },
  }
}

export function openAiCompatibleProvider(options: OpenAiCompatibleOptions): Component {
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "")
  const fetcher = options.fetch ?? globalThis.fetch
  if (!options.apiKey) throw new Error("OpenAI-compatible provider requires apiKey")
  if (!options.model) throw new Error("OpenAI-compatible provider requires model")

  const llm: Llm = {
    async complete({ messages, tools, signal }) {
      const body = {
        model: options.model,
        messages: messages.map(toOpenAiMessage),
        ...(tools.length
          ? { tools: tools.map((tool) => ({ type: "function", function: tool })) }
          : {}),
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      }
      const response = await fetcher(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "authorization": `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      })
      const raw = await response.text()
      if (!response.ok) {
        // El cuerpo del proveedor no viaja al cliente: `run.failed` llega por SSE a cualquier
        // cliente autenticado y ahí no puede salir ni la credencial ni el detalle interno.
        options.onResponseError?.({ status: response.status, body: raw })
        throw new Error(`LLM request failed: HTTP ${response.status}`)
      }

      let payload: unknown
      try {
        payload = JSON.parse(raw)
      } catch {
        throw new Error("LLM response was not valid JSON")
      }
      return fromOpenAiResponse(payload)
    },
  }
  return llmProvider(llm)
}

export function toolsProvider(definitions: readonly ToolDefinition[] = []): Component {
  const registry = new Map<string, ToolDefinition>()
  for (const definition of definitions) register(registry, definition)

  const tools: ToolSet = {
    list: () =>
      [...registry.values()].map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    register: (definition) => register(registry, definition),
    async execute(name, input, signal) {
      // La resolución es contra el registro vivo: una tool registrada después de montar el
      // proveedor se ejecuta igual, y una retirada deja de encontrarse.
      const tool = registry.get(name)
      if (!tool) throw new Error(`Unknown tool: ${name}`)
      signal?.throwIfAborted()
      return await tool.execute(input, signal)
    },
  }
  return {
    inject: [],
    provide: ["tools"],
    apply: async function* (ctx) {
      yield ctx.provide("tools", tools)
    },
  }
}

/** Añade una tool al registro y devuelve su retirada, que es idempotente. */
function register(registry: Map<string, ToolDefinition>, definition: ToolDefinition): () => void {
  if (!definition.name) throw new Error("Tool definition requires a name")
  if (registry.has(definition.name)) throw new Error(`Duplicate tool: ${definition.name}`)
  registry.set(definition.name, definition)
  let removed = false
  return () => {
    if (removed) return
    removed = true
    // El nombre no puede haberse reasignado a otra definición sin pasar por esta retirada: un
    // registro duplicado lanza, así que borrar por nombre es borrar esta entrada.
    registry.delete(definition.name)
  }
}

export interface MemorySessionOptions {
  readonly initialMessages?: readonly Message[]
  readonly maxMessages?: number
}

export function memorySessionProvider(options: MemorySessionOptions = {}): Component {
  if (
    options.maxMessages !== undefined &&
    (!Number.isInteger(options.maxMessages) || options.maxMessages < 1)
  ) {
    throw new RangeError("maxMessages must be a positive integer")
  }
  const history: Message[] = [...options.initialMessages ?? []]
  if (options.maxMessages !== undefined && history.length > options.maxMessages) {
    history.splice(0, history.length - options.maxMessages)
  }
  const session: Session = {
    messages: () => history.slice(),
    append: (message) => {
      history.push(message)
      if (options.maxMessages !== undefined && history.length > options.maxMessages) {
        history.splice(0, history.length - options.maxMessages)
      }
    },
  }
  return {
    inject: [],
    provide: ["session"],
    apply: async function* (ctx) {
      yield ctx.provide("session", session)
    },
  }
}

function toOpenAiMessage(message: Message): Record<string, unknown> {
  if (message.role === "assistant") {
    return {
      role: message.role,
      content: message.content || null,
      ...(message.toolCalls ? { tool_calls: message.toolCalls.map(toOpenAiToolCall) } : {}),
    }
  }
  if (message.role === "tool") {
    return {
      role: message.role,
      content: message.content,
      tool_call_id: message.toolCallId,
    }
  }
  return { role: message.role, content: message.content }
}

function toOpenAiToolCall(
  call: { id: string; name: string; input: unknown },
): Record<string, unknown> {
  return {
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.input) },
  }
}

function fromOpenAiResponse(payload: unknown): { content?: string | null; toolCalls?: ToolCall[] } {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0])) {
    throw new Error("LLM response did not contain choices[0]")
  }
  const message = payload.choices[0].message
  if (!isRecord(message)) throw new Error("LLM response did not contain choices[0].message")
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
    let input: unknown
    try {
      input = JSON.parse(call.function.arguments)
    } catch {
      throw new Error(`LLM tool call ${call.id} had invalid JSON arguments`)
    }
    return { id: call.id, name: call.function.name, input }
  })
  return { content, ...(toolCalls?.length ? { toolCalls } : {}) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
