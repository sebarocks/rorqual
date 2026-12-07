import type { Component } from "@rorqual/stroma"
import type {
  HarnessEvents,
  Llm,
  LlmRequest,
  LlmResponse,
  LlmStreamEvent,
  Message,
  Session,
  TokenUsage,
  ToolApproval,
  ToolCall,
  ToolDefinition,
  ToolExecutionDecision,
  ToolExecutionRequest,
  ToolSet,
  ToolSummary,
} from "./contracts.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"
import { renderPrompt, replayPrompt } from "./prompt.ts"

export interface OpenAiCompatibleOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly temperature?: number
  readonly fetch?: typeof globalThis.fetch
  /**
   * Ventana de contexto del modelo (M8). El proveedor no tiene catálogo: si el despliegue la conoce,
   * la declara aquí y el medidor y la compactación la usan; si no, se configura en el medidor.
   */
  readonly contextWindow?: number
  /**
   * Pide `usage` en el stream (`stream_options.include_usage`). Por defecto `true`; un gateway que
   * no lo soporte puede desactivarlo sin perder el streaming.
   */
  readonly streamUsage?: boolean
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

/**
 * LLM sobre una API compatible con la de OpenAI (chat completions).
 *
 * Se exporta como valor además del componente para que un arnés pueda pasarlo en `RootOptions.llm`
 * sin montar el provider por separado; el componente es el mismo camino.
 */
export function openAiCompatibleLlm(options: OpenAiCompatibleOptions): Llm {
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "")
  const fetcher = options.fetch ?? globalThis.fetch
  if (!options.apiKey) throw new Error("OpenAI-compatible provider requires apiKey")
  if (!options.model) throw new Error("OpenAI-compatible provider requires model")

  /** Cuerpo de la petición; `stream` solo cambia el transporte, no el contenido. */
  const requestBody = (request: LlmRequest, stream: boolean): Record<string, unknown> => ({
    model: options.model,
    messages: toOpenAiMessages(request.messages),
    ...(request.tools.length ? { tools: request.tools.map(toOpenAiTool) } : {}),
    ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
    ...(stream ? { stream: true } : {}),
    ...(stream && options.streamUsage !== false ? { stream_options: { include_usage: true } } : {}),
  })
  const send = (request: LlmRequest, stream: boolean): Promise<Response> =>
    fetcher(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${options.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(requestBody(request, stream)),
      signal: request.signal,
    })

  const llm: Llm = {
    model: {
      name: options.model,
      ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    },
    async complete(request) {
      const response = await send(request, false)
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
    /**
     * Streaming de la API de chat (M1).
     *
     * El proveedor es quien ensambla: los tool calls llegan partidos en `tool_calls[].index`, y el
     * contrato solo promete deltas de texto y un cierre con la respuesta completa. Así el loop no
     * conoce el dialecto del proveedor y un `Llm` sin `stream` sigue siendo válido.
     */
    stream(request) {
      return streamOpenAiCompletion({ request, send, onResponseError: options.onResponseError })
    },
  }
  return llm
}

/** Provider del LLM anterior como componente: publica `llm` en el árbol. */
export function openAiCompatibleProvider(options: OpenAiCompatibleOptions): Component {
  return llmProvider(openAiCompatibleLlm(options))
}

/**
 * Traduce el stream de la API de chat al contrato `Llm.stream` (M1).
 *
 * Los deltas de texto se emiten en cuanto llegan. Los tool calls se acumulan por `index` —el
 * proveedor manda el id y el nombre una sola vez y los argumentos en fragmentos— y solo se
 * entregan, ya completos, en el evento `done`. Un stream truncado o con un fragmento inválido falla
 * en vez de producir una llamada a medias.
 */
function streamOpenAiCompletion(input: {
  readonly request: LlmRequest
  readonly send: (request: LlmRequest, stream: boolean) => Promise<Response>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}): AsyncIterable<LlmStreamEvent> {
  return (async function* () {
    const response = await input.send(input.request, true)
    if (!response.ok) {
      const raw = await response.text()
      input.onResponseError?.({ status: response.status, body: raw })
      throw new Error(`LLM request failed: HTTP ${response.status}`)
    }
    if (response.body === null) throw new Error("LLM stream response had no body")

    let content: string | undefined
    let usage: ReturnType<typeof readUsage>
    const partials = new Map<number, PartialToolCall>()
    for await (const data of readSseData(response.body)) {
      if (data === "" || data === "[DONE]") continue
      let payload: unknown
      try {
        payload = JSON.parse(data)
      } catch {
        // El cuerpo crudo puede citar datos internos; el diagnóstico no lo reproduce.
        throw new Error("LLM stream chunk was not valid JSON")
      }
      // El chunk de uso llega con `choices: []`; no es un delta, pero cierra la contabilidad del
      // paso, así que se captura antes de mirar el delta.
      const chunkUsage = readUsage(payload)
      if (chunkUsage !== undefined) usage = chunkUsage
      const delta = readOpenAiDelta(payload)
      if (delta.content !== undefined) {
        content = (content ?? "") + delta.content
        if (delta.content.length > 0) yield { type: "content", text: delta.content }
      }
      for (const part of delta.toolCalls) mergeToolCall(partials, part)
    }

    const toolCalls: ToolCall[] = []
    for (const [index, partial] of [...partials.entries()].sort(([a], [b]) => a - b)) {
      if (partial.id === undefined || partial.name === undefined) {
        throw new Error(`LLM stream tool call ${index} is incomplete`)
      }
      toolCalls.push({
        id: partial.id,
        name: partial.name,
        input: parseToolArguments(partial.arguments, partial.id),
      })
    }
    yield {
      type: "done",
      response: {
        content: content ?? null,
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(usage === undefined ? {} : { usage }),
      },
    }
  })()
}

/** Fragmento de tool call tal como lo manda el proveedor, con `index` y campos opcionales. */
interface ToolCallFragment {
  readonly index: number
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
}

interface PartialToolCall {
  id?: string
  name?: string
  arguments: string
}

/** Acumula un fragmento en su hueco; un id o nombre que cambia en el mismo hueco es un defecto. */
function mergeToolCall(partials: Map<number, PartialToolCall>, part: ToolCallFragment): void {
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

/** Lee el `delta` de un chunk de la API de chat; un chunk sin elecciones (usage) no aporta nada. */
function readOpenAiDelta(payload: unknown): {
  readonly content?: string
  readonly toolCalls: readonly ToolCallFragment[]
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
    if (call.id !== undefined && typeof call.id !== "string") {
      throw new Error("LLM stream contained an invalid tool call id")
    }
    const fn = call.function
    if (fn !== undefined && !isRecord(fn)) {
      throw new Error("LLM stream contained an invalid tool call function")
    }
    if (fn?.name !== undefined && typeof fn.name !== "string") {
      throw new Error("LLM stream contained an invalid tool call name")
    }
    if (fn?.arguments !== undefined && typeof fn.arguments !== "string") {
      throw new Error("LLM stream contained invalid tool call arguments")
    }
    return {
      index: call.index as number,
      ...(call.id === undefined ? {} : { id: call.id as string }),
      ...(fn?.name === undefined ? {} : { name: fn.name as string }),
      ...(fn?.arguments === undefined ? {} : { arguments: fn.arguments as string }),
    }
  })
  return { content, toolCalls }
}

function parseToolArguments(raw: string, id: string): unknown {
  if (raw.length === 0) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`LLM tool call ${id} had invalid JSON arguments`)
  }
}

/**
 * Lee las líneas `data:` de un cuerpo SSE.
 *
 * No interpreta el evento ni el `id`: el contrato de `Llm.stream` solo necesita los datos. Un
 * cuerpo que termina sin salto final entrega igualmente su última línea.
 */
async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf("\n")
      while (newline !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const data = readSseDataLine(line)
        if (data !== undefined) yield data
        newline = buffer.indexOf("\n")
      }
    }
    buffer += decoder.decode()
    const data = readSseDataLine(buffer)
    if (data !== undefined) yield data
  } finally {
    // El consumidor pudo abortar o fallar: libera la conexión en cualquiera de los dos casos.
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function readSseDataLine(line: string): string | undefined {
  const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line
  if (!trimmed.startsWith("data:")) return undefined
  return trimmed.slice("data:".length).trim()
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
  /** Nombres `deferred` que esta sesión ya expuso; la exposición no se persiste. */
  const exposed = new Set<string>()
  for (const definition of definitions) register(registry, exposed, definition)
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
      [...registry.values()]
        // La herramienta diferida no viaja al modelo hasta que una política la expone. La
        // definición completa sigue en `definitions()` para que un árbol derivado no la pierda.
        .filter((definition) => definition.exposure !== "deferred" || exposed.has(definition.name))
        .map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    // Copias superficiales: el registro guarda la definición del componente, y quien pide la
    // vista completa para un árbol derivado no debe poder mutar la entrada viva.
    definitions: () => [...registry.values()].map((definition) => ({ ...definition })),
    definition: (name) => {
      const definition = registry.get(name)
      return definition === undefined ? undefined : { ...definition }
    },
    register: (definition) => register(registry, exposed, definition),
    expose(names) {
      // Solo los nombres registrados cuentan; un desconocido se ignora para que una carrera con
      // una resincronización no convierta una búsqueda en un error.
      const visible: string[] = []
      const seen = new Set<string>()
      for (const name of names) {
        if (seen.has(name)) continue
        const definition = registry.get(name)
        if (!definition) continue
        if (definition.exposure === "deferred") exposed.add(name)
        seen.add(name)
        visible.push(name)
      }
      return visible
    },
    async execute(name, input, signal, callId) {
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
          ...(callId === undefined ? {} : { toolCallId: callId }),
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
function register(
  registry: Map<string, ToolDefinition>,
  exposed: Set<string>,
  definition: ToolDefinition,
): () => void {
  if (!definition.name) throw new Error("Tool definition requires a name")
  if (registry.has(definition.name)) throw new Error(`Duplicate tool: ${definition.name}`)
  registry.set(definition.name, definition)
  // Un alta nueva empieza sin exposición heredada: la visibilidad es del registro, no del nombre.
  exposed.delete(definition.name)
  let removed = false
  return () => {
    if (removed) return
    removed = true
    // El nombre no puede haberse reasignado a otra definición sin pasar por esta retirada: un
    // registro duplicado lanza, así que borrar por nombre es borrar esta entrada.
    registry.delete(definition.name)
    exposed.delete(definition.name)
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
  if (message.role === "system") return { role: "system", content: message.content }
  return { role: message.role, content: message.content }
}

/**
 * Traduce el transcript a la forma de la API de chat **colapsando el prompt** (M8).
 *
 * El estado del prompt vive en el `.jsonl` como mensajes `system` con parches de secciones; el
 * dialecto que entiende el proveedor es un único mensaje de sistema cabeza. El fold y el render son
 * puros y viven en `prompt.ts`, así que este adaptador no conoce el registro de secciones.
 */
function toOpenAiMessages(
  messages: readonly Message[],
): readonly Record<string, unknown>[] {
  const system = renderPrompt(replayPrompt(messages))
  const conversation = messages
    .filter((message) => message.role !== "system")
    .map(toOpenAiMessage)
  return system.length > 0 ? [{ role: "system", content: system }, ...conversation] : conversation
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

function fromOpenAiResponse(payload: unknown): LlmResponse {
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
  const usage = readUsage(payload)
  return {
    content,
    ...(toolCalls?.length ? { toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
  }
}

/**
 * Lee el bloque `usage` de una respuesta o de un chunk de stream (M8).
 *
 * La API de chat usa `prompt_tokens`/`completion_tokens`/`total_tokens` y detalles opcionales para
 * caché y razonamiento. Un bloque ausente o incompleto no es un error: significa que el proveedor no
 * reporta uso y el medidor cae a la estimación.
 */
function readUsage(payload: unknown): TokenUsage | undefined {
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

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
