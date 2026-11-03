import type { Component } from "@stroma/core"
import type {
  HarnessEvents,
  Llm,
  Message,
  Session,
  ToolApproval,
  ToolCall,
  ToolDefinition,
  ToolExecutionDecision,
  ToolExecutionRequest,
  ToolSet,
  ToolSummary,
} from "./contracts.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"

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
        ...(tools.length ? { tools: tools.map(toOpenAiTool) } : {}),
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

export interface ToolsProviderOptions {
  /**
   * Bus de hooks sobre el que el registro despacha `tools.pre_execute` (D91) y `tools.post_execute`
   * (D95).
   *
   * Sin bus no hay despacho: una tool que declara `approval` no se ejecuta (falla cerrado) porque
   * nadie puede autorizarla, y tampoco hay intercepción del resultado. El árbol raíz monta el
   * registro sin bus —solo publica definiciones, no ejecuta las tools de una sesión—, y el store
   * monta el de cada sesión con el bus de su ámbito y su identificador.
   */
  readonly events?: HarnessEvents
  /** Sesión que viaja en el payload del waterfall; obligatoria junto a `events`. */
  readonly sessionId?: string
}

export function toolsProvider(
  definitions: readonly ToolDefinition[] = [],
  options: ToolsProviderOptions = {},
): Component {
  const registry = new Map<string, ToolDefinition>()
  for (const definition of definitions) register(registry, definition)
  const events = options.events
  const sessionId = options.sessionId
  // Las dos van juntas: un payload sin sesión no se puede autorizar por sesión, y una sesión sin
  // bus no se puede despachar. Se comprueba al construir, donde se declara la composición.
  if (events && sessionId === undefined) {
    throw new Error("toolsProvider requires sessionId when events is given")
  }
  if (!events && sessionId !== undefined) {
    throw new Error("toolsProvider requires events when sessionId is given")
  }

  const tools: ToolSet = {
    list: () =>
      [...registry.values()].map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    // Copias superficiales: el registro guarda la definición del componente, y quien pide la
    // vista completa para un árbol derivado no debe poder mutar la entrada viva.
    definitions: () => [...registry.values()].map((definition) => ({ ...definition })),
    register: (definition) => register(registry, definition),
    async execute(name, input, signal) {
      // La resolución es contra el registro vivo: una tool registrada después de montar el
      // proveedor se ejecuta igual, y una retirada deja de encontrarse.
      const tool = registry.get(name)
      if (!tool) throw new Error(`Unknown tool: ${name}`)
      signal?.throwIfAborted()
      // La clasificación la declara la tool y puede depender del input. Un clasificador que lanza
      // no autoriza nada: se traduce a la misma negativa con código estable que produce el seam, así
      // que el modelo ve el mismo diagnóstico que ante cualquier otra denegación.
      const approval = await classify(tool, name, input)
      // La petición se construye una sola vez y la comparten los dos waterfalls de la 6.5: el de
      // autorización y el de intercepción del resultado.
      let request: ToolExecutionRequest | undefined
      if (events) {
        request = {
          sessionId: sessionId as string,
          name,
          input,
          approval,
          ...(signal === undefined ? {} : { signal }),
        }
        await authorize(events, request)
      } else if (approval) {
        throw new HarnessError(
          HarnessErrorCode.PERMISSION_DENIED,
          `Tool "${name}" requires authorization and no tools.pre_execute bus is configured`,
        )
      }
      // Entre la autorización y la ejecución pudo abortarse el run: un permiso concedido a
      // destiempo no puede lanzar la operación.
      signal?.throwIfAborted()
      const result = await tool.execute(input, signal)
      // Sin bus no hay intercepción: el resultado que devolvió el cuerpo es el que ve el loop.
      if (!events || request === undefined) return result
      return await interceptResult(events, request, result)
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

/**
 * Autoriza una llamada con el waterfall `tools.pre_execute`.
 *
 * El despacho nunca autoriza por sí solo: un veto corta, y una tool que declara `approval` exige un
 * `allowed` explícito. La ausencia de decisión —nadie observó el hook, o el observador se abstuvo—
 * es una denegación, no un permiso tácito.
 */
async function authorize(
  events: HarnessEvents,
  request: ToolExecutionDecision["request"],
): Promise<void> {
  const dispatched = await events.waterfall("tools.pre_execute", { request })
  if (dispatched.status === "vetoed") {
    throw notAuthorized(
      request.name,
      dispatched.crashed === true
        ? `an authorization observer failed: ${dispatched.reason}`
        : dispatched.reason ?? "vetoed",
    )
  }
  // El valor del waterfall lo produce un observador, así que no se da por hecho su forma: un
  // observador que devuelve algo que no es el sobre no ha decidido, y la ausencia de decisión no
  // autoriza. El requisito se lee de la petición original y no del sobre, así que un observador
  // tampoco puede quitarse de encima la autorización que la tool declaró.
  const decision: Readonly<Record<string, unknown>> = isRecord(dispatched.value)
    ? dispatched.value
    : {}
  const outcome = decision.outcome
  const reason = typeof decision.reason === "string" ? decision.reason : undefined
  if (outcome === "denied" || outcome === "cancelled") {
    throw notAuthorized(request.name, reason ? `${outcome}: ${reason}` : outcome)
  }
  if (request.approval && outcome !== "allowed") {
    throw notAuthorized(request.name, "no authorization decision was taken")
  }
}

function notAuthorized(name: string, detail: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.PERMISSION_DENIED,
    `Tool "${name}" was not authorized: ${detail}`,
  )
}

/**
 * Intercepta el resultado de una tool con el waterfall `tools.post_execute` (D95).
 *
 * Devolver `undefined` conserva el resultado; devolver un sobre —el mismo valor que el observador
 * recibió, con otro `result`— lo reemplaza; devolver `veto(...)` lo corta. Un veto se traduce a un
 * error con el código estable de una operación no autorizada, que el agent loop registra como un
 * mensaje `tool` más: el run no se rompe. Un observador que devuelve una forma sin `result` conserva
 * el resultado original, que es el desenlace seguro.
 */
async function interceptResult(
  events: HarnessEvents,
  request: ToolExecutionRequest,
  result: unknown,
): Promise<unknown> {
  const dispatched = await events.waterfall("tools.post_execute", { request, result })
  if (dispatched.status === "vetoed") {
    throw intercepted(
      request.name,
      dispatched.crashed === true
        ? `a result observer failed: ${dispatched.reason}`
        : dispatched.reason ?? "vetoed",
    )
  }
  const value: unknown = dispatched.value
  return isRecord(value) && Object.hasOwn(value, "result") ? value.result : result
}

function intercepted(name: string, detail: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.PERMISSION_DENIED,
    `Tool "${name}" result was intercepted: ${detail}`,
  )
}

/**
 * Evalúa la declaración de autorización de una tool.
 *
 * La declaración es código del componente que registró la tool: puede lanzar por un input que no
 * esperaba. Un clasificador que falla no puede autorizar —la llamada no llega a ejecutarse— y el
 * motivo se conserva, pero con el código estable de una denegación para que el modelo no reciba un
 * error crudo indistinguible de un fallo interno.
 */
async function classify(
  tool: ToolDefinition,
  name: string,
  input: unknown,
): Promise<ToolApproval | undefined> {
  if (!tool.approval) return undefined
  try {
    return await tool.approval(input)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw notAuthorized(name, `the tool's approval classifier failed: ${detail}`)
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

/**
 * Traduce la superficie de una tool al formato de función de la API de chat.
 *
 * El contrato neutral llama `inputSchema` al JSON Schema del input, pero OpenAI —y todo gateway
 * compatible— lo lee en `parameters`. Copiar el resumen tal cual deja la función sin firma: el
 * modelo no ve `expression` ni ningún otro campo y llama con argumentos vacíos, y la tool falla al
 * validar su propio input. La traducción es explícita y no un paso del objeto entero, para que
 * `execute` y `approval` —que el modelo nunca debe ver— no puedan colarse en el cuerpo.
 */
function toOpenAiTool(tool: ToolSummary): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: tool.name,
      ...(tool.description === undefined ? {} : { description: tool.description }),
      ...(tool.inputSchema === undefined ? {} : { parameters: tool.inputSchema }),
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
