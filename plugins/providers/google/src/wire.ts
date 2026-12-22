/**
 * Traducción del cable de Google Interactions (M4, D302).
 *
 * Google considera `generateContent` legacy y recomienda Interactions para proyectos nuevos: el
 * turno ya no es `contents` con `parts`, sino una **lista de pasos** (`user_input`, `model_output`,
 * `function_call`, `function_result`, `thought`). El prompt de sistema es `system_instruction`, las
 * tools son `{ type: "function", parameters }` y la configuración es `generation_config`. Este
 * módulo traduce en las dos direcciones y **no hace red**: el dialecto entrega el cuerpo al
 * transporte del kernel.
 *
 * El modo es **stateless** (`store: false`): la historia completa viaja en `input` y el transcript
 * sigue siendo propiedad del harness. En stateless Google exige devolver los pasos del modelo tal
 * como llegaron —incluido el paso `thought`, que lleva la firma del razonamiento—, así que el sobre
 * de replay conserva solo esos pasos opacos; el texto y las llamadas se reconstruyen desde el
 * transcript, que es la fuente neutral.
 */
import {
  HarnessError,
  type LlmReplay,
  type LlmRequest,
  type LlmResponse,
  type LlmServed,
  type Message,
  renderPrompt,
  replayPrompt,
  type TokenUsage,
  type ToolCall,
  type ToolSummary,
} from "@rorqual/harness"

/** Dialecto que este paquete aporta y que nombra el sobre de replay. */
export const GOOGLE_INTERACTIONS = "google-interactions"

/**
 * Dialecto retirado.
 *
 * Ya no habla ninguna API: el paquete lo registra solo para que una `providers.json` vieja falle
 * con un mensaje accionable en vez de con «dialecto no registrado».
 */
export const GOOGLE_GENERATE_CONTENT = "google-generate-content"

/** Contexto mínimo para armar el cuerpo. */
export interface GoogleWireContext {
  readonly params: Readonly<Record<string, unknown>>
  /** Id normalizado del modelo; viaja en el cuerpo y descarta un sobre de replay de otro modelo. */
  readonly model: string
  /** Salida máxima declarada por el catálogo; es el default de `max_output_tokens`. */
  readonly maxOutput?: number
}

/** El prompt de sistema plegado: `renderPrompt(replayPrompt(messages))`. */
export function foldPrompt(messages: readonly Message[]): string {
  return renderPrompt(replayPrompt(messages))
}

/**
 * Cuerpo de `POST /v1/interactions`.
 *
 * `store: false` es explícito y no se negocia: el transcript es del harness y el modo stateful con
 * `previous_interaction_id` queda fuera de este cambio. `generation_config` solo se emite con lo que
 * el catálogo o el operador declararon —más el `max_output_tokens` por defecto del catálogo—,
 * porque la API completa con sus propios defaults lo que no se declara.
 */
export function googleInteractionsBody(input: {
  readonly request: LlmRequest
  readonly context: GoogleWireContext
  readonly stream: boolean
}): Record<string, unknown> {
  const { request, context } = input
  const system = foldPrompt(request.messages)
  const generationConfig = configOf(context.params, context.maxOutput)
  const tools: Record<string, unknown>[] = request.tools.map(toGoogleTool)
  if (request.webSearch !== undefined) tools.push({ type: "google_search" })
  return {
    model: context.model,
    store: false,
    input: googleInputSteps(request.messages, context.model),
    ...(system.length > 0 ? { system_instruction: system } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(generationConfig === undefined ? {} : { generation_config: generationConfig }),
    ...(input.stream ? { stream: true } : {}),
  }
}

/**
 * Historia del turno como pasos de Interactions.
 *
 * El `system` no viaja aquí (va en `system_instruction`). Un mensaje `user` es un paso
 * `user_input`; un mensaje `tool` es un paso `function_result`; el turno `assistant` reenvía sus
 * pasos `thought` del sobre y reconstruye `model_output` y `function_call` desde el transcript. Un
 * mensaje que no aporta nada al modelo —texto vacío— no genera paso.
 */
export function googleInputSteps(
  messages: readonly Message[],
  model: string,
): readonly Record<string, unknown>[] {
  const names = callNames(messages)
  const steps: Record<string, unknown>[] = []
  for (const message of messages) {
    if (message.role === "system") continue
    if (message.role === "user") {
      if (message.content.length > 0) {
        steps.push({ type: "user_input", content: [{ type: "text", text: message.content }] })
      }
      continue
    }
    if (message.role === "tool") {
      steps.push(functionResultOf(message, names))
      continue
    }
    steps.push(...replayedThoughts(message, model))
    if (message.content.length > 0) {
      steps.push({ type: "model_output", content: [{ type: "text", text: message.content }] })
    }
    for (const call of message.toolCalls ?? []) steps.push(functionCallOf(call))
  }
  return steps
}

/** El sobre de replay sirve solo si lo escribió este dialecto para este modelo exacto. */
function usableReplay(message: Message, model: string): LlmReplay | undefined {
  const replay = message.replay
  if (replay === undefined) return undefined
  if (replay.dialect !== GOOGLE_INTERACTIONS || replay.model !== model) return undefined
  return replay
}

/**
 * Pasos opacos de un turno `assistant`.
 *
 * Solo se reenvían los pasos `thought`: son los que llevan la firma del razonamiento y no se pueden
 * reconstruir desde el transcript. Cualquier otro paso del sobre se descarta para no duplicar el
 * texto del mensaje, que ya se reconstruye aquí. Viajan antes del texto y de las llamadas del turno:
 * en la línea de tiempo de Google el pensamiento precede a la salida que firma.
 */
function replayedThoughts(message: Message, model: string): Record<string, unknown>[] {
  const replay = usableReplay(message, model)
  if (replay?.items === undefined) return []
  return replay.items.filter((item): item is Record<string, unknown> =>
    isRecord(item) && item.type === "thought"
  )
}

/**
 * Mapa id → nombre de los `toolCalls` del propio transcript.
 *
 * Es la única vía para nombrar un `function_result` cuando el mensaje `tool` no trae `name`: el
 * nombre lo declaró el turno `assistant` que pidió la llamada.
 */
function callNames(messages: readonly Message[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== "assistant") continue
    for (const call of message.toolCalls ?? []) names.set(call.id, call.name)
  }
  return names
}

/** `function_call` de un turno `assistant`; el id lo declaró el modelo y se conserva. */
function functionCallOf(call: ToolCall): Record<string, unknown> {
  return {
    type: "function_call",
    id: call.id,
    name: call.name,
    arguments: isRecord(call.input) ? call.input : {},
  }
}

/**
 * `function_result` de un mensaje `tool`.
 *
 * `call_id` es obligatorio en la API y es lo que empareja el resultado con su llamada; un mensaje
 * `tool` sin id es un defecto del transcript y falla cerrado en vez de mandar un id vacío. El
 * resultado viaja como un bloque de texto: la API acepta contenido estructurado, pero el contrato
 * neutral solo transporta el string que produjo la tool.
 */
function functionResultOf(
  message: Message,
  names: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const id = message.toolCallId
  if (id === undefined || id.length === 0) {
    throw new HarnessError(
      "invalid_input",
      "a tool result without toolCallId cannot be sent to Google Interactions",
    )
  }
  const name = message.name ?? names.get(id)
  if (name === undefined || name.length === 0) {
    throw new HarnessError(
      "invalid_input",
      `tool result "${id}" cannot be matched to a function call: it has no name and no assistant turn declared one`,
    )
  }
  return {
    type: "function_result",
    name,
    call_id: id,
    result: [{ type: "text", text: message.content }],
  }
}

/**
 * Campos que acepta `Schema` de Google: un subconjunto de OpenAPI 3.0.
 *
 * La lista sale de la interfaz `Schema` oficial del SDK (`anyOf`, `default`, `description`,
 * `enum`, `example`, `format`, `items`, `maxItems`, `maxLength`, `maxProperties`, `maximum`,
 * `minItems`, `minLength`, `minProperties`, `minimum`, `nullable`, `pattern`, `properties`,
 * `propertyOrdering`, `required`, `title`, `type`). `additionalProperties`, `$ref`, `oneOf`,
 * `allOf`, `const` y demás claves de JSON Schema no forman parte del subconjunto y Google
 * responde 400 INVALID_ARGUMENT si viajan.
 */
const GOOGLE_SCHEMA_FIELDS = new Set([
  "anyOf",
  "default",
  "description",
  "enum",
  "example",
  "format",
  "items",
  "maxItems",
  "maxLength",
  "maxProperties",
  "maximum",
  "minItems",
  "minLength",
  "minProperties",
  "minimum",
  "nullable",
  "pattern",
  "properties",
  "propertyOrdering",
  "required",
  "title",
  "type",
])

/**
 * Convierte un esquema de tool al subconjunto que Google acepta, sin mutar el original.
 *
 * La tool sigue validando con su esquema JSON Schema completo; esto solo filtra lo que ve el
 * modelo. Un objeto con `additionalProperties` (un mapa) conserva su `type: object` y pierde la
 * restricción, que el `Schema` de Google no sabe expresar.
 */
function googleSchema(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return { type: "object", properties: {} }
  const result: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    if (!GOOGLE_SCHEMA_FIELDS.has(key)) continue
    if (key === "properties") {
      if (!isRecord(child)) continue
      result.properties = Object.fromEntries(
        Object.entries(child).map(([name, schema]) => [name, googleSchema(schema)]),
      )
    } else if (key === "items") {
      result.items = googleSchema(child)
    } else if (key === "anyOf") {
      if (Array.isArray(child)) result.anyOf = child.map(googleSchema)
    } else {
      result[key] = child
    }
  }
  return result
}

/** Una tool del request como declaración `function`; sin esquema se declara un objeto vacío. */
function toGoogleTool(tool: ToolSummary): Record<string, unknown> {
  return {
    type: "function",
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    parameters: googleSchema(tool.inputSchema ?? { type: "object", properties: {} }),
  }
}

/**
 * `generation_config` con lo declarado, y nada más.
 *
 * Las claves son las de la API (`seed`, `stop_sequences`, `max_output_tokens`, `thinking_level`,
 * `thinking_summaries`, `tool_choice`) y se copian solo si tienen el tipo correcto: el operador
 * declara, el dialecto no coacciona. `temperature`, `topP` y `topK` **no viajan**: la API no los
 * declara y Gemini 4 los ignora, así que enviarlos solo puede romper la petición. El
 * `max_output_tokens` cae al `maxOutput` del catálogo cuando no hay override.
 */
function configOf(
  params: Readonly<Record<string, unknown>>,
  maxOutput: number | undefined,
): Record<string, unknown> | undefined {
  const config: Record<string, unknown> = {}
  const seed = params.seed
  if (typeof seed === "number" && Number.isInteger(seed)) config.seed = seed
  const stopSequences = stringList(params.stop_sequences)
  if (stopSequences !== undefined) config.stop_sequences = stopSequences
  for (const key of ["thinking_level", "thinking_summaries"] as const) {
    const value = params[key]
    if (typeof value === "string" && value.length > 0) config[key] = value
  }
  const toolChoice = params.tool_choice
  if (typeof toolChoice === "string" || isRecord(toolChoice)) config.tool_choice = toolChoice
  const maxOutputTokens = params.max_output_tokens ?? params.maxOutputTokens
  if (
    typeof maxOutputTokens === "number" && Number.isInteger(maxOutputTokens) &&
    maxOutputTokens > 0
  ) {
    config.max_output_tokens = maxOutputTokens
  } else if (maxOutput !== undefined) {
    config.max_output_tokens = maxOutput
  }
  return Object.keys(config).length === 0 ? undefined : config
}

/**
 * Sobre de replay con los pasos `thought` del modelo.
 *
 * El razonamiento viaja dentro de pasos dedicados y su firma solo se conserva ahí; sin sobre, el
 * turno siguiente se reconstruye sin ella y el modelo pierde continuidad. El texto y las llamadas
 * no se guardan: se reconstruyen desde el transcript.
 */
export function googleReplay(
  thoughts: readonly Record<string, unknown>[],
  model: string,
  responseId?: string,
): LlmReplay | undefined {
  if (thoughts.length === 0) return undefined
  return {
    dialect: GOOGLE_INTERACTIONS,
    model,
    ...(responseId === undefined ? {} : { responseId }),
    items: thoughts,
  }
}

/**
 * Convierte una interacción completa al contrato neutral.
 *
 * `failed` y `cancelled` son fallos aunque el estado HTTP sea 2xx: una interacción cancelada no es
 * una respuesta. `incomplete` sí lo es —el modelo se quedó sin salida, pero lo producido es válido—.
 * Los pasos son la fuente del contenido: `model_output` aporta texto, `function_call` las llamadas
 * y `thought` el sobre de replay.
 */
export function fromGoogleInteraction(payload: unknown, model: string): LlmResponse {
  if (!isRecord(payload)) throw new Error("LLM response was not an object")
  if (isRecord(payload.error)) throw new Error(providerError(payload.error))
  const status = payload.status
  if (status === "failed") throw new Error("LLM interaction failed")
  if (status === "cancelled") throw new Error("LLM interaction was cancelled")
  if (!Array.isArray(payload.steps)) throw new Error("LLM response did not contain steps")
  const read = readSteps(payload.steps)
  const usage = readGoogleUsage(payload)
  const served = readGoogleServed(payload)
  const replay = googleReplay(read.thoughts, model, served?.generationId)
  return {
    content: read.text.length > 0 ? read.text : null,
    ...(read.toolCalls.length > 0 ? { toolCalls: read.toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(served === undefined ? {} : { served }),
    ...(replay === undefined ? {} : { replay }),
  }
}

/** Lectura de los pasos de una interacción. */
interface StepRead {
  readonly text: string
  readonly toolCalls: readonly ToolCall[]
  readonly thoughts: readonly Record<string, unknown>[]
}

/**
 * Texto concatenado, llamadas y pasos de pensamiento.
 *
 * Un tipo de paso que este dialecto no declara —ejecución de código, búsqueda— se ignora: no se
 * pidió esa tool y no hay contrato neutral donde entregarla.
 */
function readSteps(steps: readonly unknown[]): StepRead {
  let text = ""
  const toolCalls: ToolCall[] = []
  const thoughts: Record<string, unknown>[] = []
  for (const step of steps) {
    if (!isRecord(step)) continue
    if (step.type === "model_output") {
      text += textOf(step.content)
      continue
    }
    if (step.type === "function_call") {
      toolCalls.push(toolCallOf(step))
      continue
    }
    if (step.type === "thought") thoughts.push(step)
  }
  return { text, toolCalls, thoughts }
}

/** Texto de una lista de `Content`; cualquier otro bloque no es contenido para el contrato. */
function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ""
  let text = ""
  for (const block of content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      text += block.text
    }
  }
  return text
}

/**
 * Una llamada del paso `function_call`.
 *
 * A diferencia de GenerateContent, la API siempre entrega `id`, `name` y `arguments`: sin ellos la
 * llamada no se puede emparejar con su resultado y el turno siguiente sería inválido, así que un
 * paso incompleto es un defecto del proveedor y falla cerrado.
 */
function toolCallOf(step: Record<string, unknown>): ToolCall {
  if (typeof step.id !== "string" || step.id.length === 0) {
    throw new Error("LLM response contained a function call without an id")
  }
  if (typeof step.name !== "string" || step.name.length === 0) {
    throw new Error("LLM response contained a function call without a name")
  }
  return {
    id: step.id,
    name: step.name,
    input: isRecord(step.arguments) ? step.arguments : {},
  }
}

/**
 * Acumulador del stream de Interactions.
 *
 * El stream no repite la respuesta completa en cada frame: abre pasos con `step.start`, los llena
 * con `step.delta` y cierra con `interaction.completed`, que trae la interacción —pasos, estado y
 * uso—. El acumulador entrega el texto a medida que llega y arma la respuesta final; si el cierre
 * no trae pasos, los reconstruye desde los deltas, que es la única fuente que queda.
 */
export class GoogleInteractionStream {
  private readonly model: string
  private readonly steps = new Map<number, PartialStep>()
  private id: string | undefined
  private status: string | undefined
  private usage: Record<string, unknown> | undefined
  private completed: Record<string, unknown> | undefined

  constructor(model: string) {
    this.model = model
  }

  /**
   * Procesa un evento y devuelve el texto nuevo, si lo hay.
   *
   * `event` es el nombre del frame SSE, que algunos proveedores mandan solo ahí y no en el JSON.
   */
  accept(payload: Record<string, unknown>, event?: string): string | undefined {
    // Un error puede llegar como evento suelto o dentro de un frame que el nombre no delata.
    if (isRecord(payload.error)) throw new Error(providerError(payload.error))
    const type = typeof payload.event_type === "string" ? payload.event_type : event
    switch (type) {
      case "interaction.created": {
        const interaction = isRecord(payload.interaction) ? payload.interaction : undefined
        this.id = idOf(interaction) ?? this.id
        return undefined
      }
      case "interaction.status_update": {
        if (typeof payload.status === "string") this.status = payload.status
        return undefined
      }
      case "step.start": {
        const step = isRecord(payload.step) ? payload.step : undefined
        if (step === undefined || typeof step.type !== "string") return undefined
        const index = indexOf(payload, this.steps.size)
        this.steps.set(index, {
          type: step.type,
          ...(typeof step.id === "string" ? { id: step.id } : {}),
          ...(typeof step.name === "string" ? { name: step.name } : {}),
          text: "",
          arguments: "",
          summary: [],
        })
        return undefined
      }
      case "step.delta": {
        const delta = isRecord(payload.delta) ? payload.delta : undefined
        if (delta === undefined) return undefined
        const step = this.stepAt(indexOf(payload, this.steps.size - 1), delta.type)
        if (delta.type === "text" && typeof delta.text === "string") {
          // Solo el paso de salida es contenido: un texto dentro de un paso de pensamiento no se
          // entrega al contrato.
          if (step === undefined || step.type !== "model_output") return undefined
          step.text += delta.text
          return delta.text.length > 0 ? delta.text : undefined
        }
        if (step === undefined) return undefined
        if (delta.type === "arguments_delta" && typeof delta.arguments === "string") {
          step.arguments += delta.arguments
        } else if (delta.type === "thought_signature" && typeof delta.signature === "string") {
          step.signature = delta.signature
        } else if (delta.type === "thought_summary" && isRecord(delta.content)) {
          step.summary.push(delta.content)
        }
        return undefined
      }
      case "interaction.completed": {
        const interaction = isRecord(payload.interaction) ? payload.interaction : payload
        this.completed = interaction
        this.id = idOf(interaction) ?? this.id
        if (typeof interaction.status === "string") this.status = interaction.status
        this.usage = isRecord(interaction.usage) ? interaction.usage : this.usage
        return undefined
      }
      case "error": {
        throw new Error(providerError(isRecord(payload.error) ? payload.error : {}))
      }
      default:
        // `step.stop` y los eventos de estado no aportan nada que la interacción final no repita.
        return undefined
    }
  }

  /** La respuesta agregada; sin `interaction.completed` el stream es un defecto del proveedor. */
  finish(): LlmResponse {
    const completed = this.completed
    if (completed === undefined) {
      throw new Error("LLM stream ended without interaction.completed")
    }
    const steps = Array.isArray(completed.steps) && completed.steps.length > 0
      ? completed.steps
      : this.partialSteps()
    const interaction: Record<string, unknown> = { ...completed, steps }
    if (idOf(completed) === undefined && this.id !== undefined) interaction.id = this.id
    if (typeof completed.status !== "string" && this.status !== undefined) {
      interaction.status = this.status
    }
    if (!isRecord(completed.usage) && this.usage !== undefined) interaction.usage = this.usage
    return fromGoogleInteraction(interaction, this.model)
  }

  /**
   * Paso que el delta llena; un texto sin `step.start` abre un `model_output` en su índice.
   *
   * Un servidor que no anuncie el paso de salida no debe perder el texto que sí mandó, pero una
   * llamada sin `step.start` no se puede reconstruir (le faltan `id` y `name`): ese caso lo resuelve
   * el cierre de la interacción.
   */
  private stepAt(index: number, type: unknown): PartialStep | undefined {
    const found = this.steps.get(index)
    if (found !== undefined || type !== "text") return found
    const step: PartialStep = { type: "model_output", text: "", arguments: "", summary: [] }
    this.steps.set(index, step)
    return step
  }

  /** Pasos reconstruidos desde los deltas, en el orden en que el stream los abrió. */
  private partialSteps(): readonly Record<string, unknown>[] {
    const steps: Record<string, unknown>[] = []
    for (const [, step] of [...this.steps.entries()].sort(([left], [right]) => left - right)) {
      if (step.type === "model_output") {
        if (step.text.length > 0) {
          steps.push({ type: "model_output", content: [{ type: "text", text: step.text }] })
        }
        continue
      }
      if (step.type === "function_call") {
        steps.push({
          type: "function_call",
          ...(step.id === undefined ? {} : { id: step.id }),
          ...(step.name === undefined ? {} : { name: step.name }),
          arguments: argumentsOf(step.arguments),
        })
        continue
      }
      // Un pensamiento sin firma ni resumen no aporta estado opaco: no se reenvía.
      if (step.type === "thought" && (step.signature !== undefined || step.summary.length > 0)) {
        steps.push({
          type: "thought",
          ...(step.signature === undefined ? {} : { signature: step.signature }),
          ...(step.summary.length === 0 ? {} : { summary: step.summary }),
        })
      }
    }
    return steps
  }
}

/** Paso a medio llenar: el stream reparte su contenido entre `step.start` y los `step.delta`. */
interface PartialStep {
  readonly type: string
  readonly id?: string
  readonly name?: string
  text: string
  arguments: string
  summary: Record<string, unknown>[]
  signature?: string
}

/** Índice del paso que anuncia el evento; `fallback` cuando no viene. */
function indexOf(payload: Record<string, unknown>, fallback: number): number {
  return typeof payload.index === "number" ? payload.index : fallback
}

/** Id de una interacción parcial, cuando lo trae. */
function idOf(interaction: Record<string, unknown> | undefined): string | undefined {
  if (interaction === undefined) return undefined
  return typeof interaction.id === "string" && interaction.id.length > 0
    ? interaction.id
    : undefined
}

/** Argumentos acumulados de una llamada; un fragmento inválido es un defecto del proveedor. */
function argumentsOf(raw: string): Record<string, unknown> {
  const text = raw.trim()
  if (text === "") return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error("LLM stream contained a function call with invalid JSON arguments")
  }
  return isRecord(parsed) ? parsed : {}
}

/**
 * Uso del paso desde `usage`.
 *
 * Se leen los cuatro totales que documenta la API y no se calcula `total`: el contrato lo deja
 * opcional y el harness no lo inventa. Sin `total_input_tokens` y `total_output_tokens` no hay uso
 * que declarar, y un campo ausente no se completa con cero.
 */
export function readGoogleUsage(payload: unknown): TokenUsage | undefined {
  const usage = isRecord(payload) ? payload.usage : undefined
  if (!isRecord(usage)) return undefined
  const input = tokenCount(usage.total_input_tokens)
  const output = tokenCount(usage.total_output_tokens)
  if (input === undefined || output === undefined) return undefined
  const cached = tokenCount(usage.total_cached_tokens)
  const reasoning = tokenCount(usage.total_thought_tokens)
  return {
    input,
    output,
    ...(cached === undefined ? {} : { cachedInput: cached }),
    ...(reasoning === undefined ? {} : { reasoning }),
  }
}

/**
 * Lo que Google reportó del paso: el id de la interacción como id de generación.
 *
 * No se rellena `provider`: la ruta es siempre Google por contrato, a diferencia de un agregador.
 */
export function readGoogleServed(payload: unknown): LlmServed | undefined {
  if (!isRecord(payload)) return undefined
  const generationId = typeof payload.id === "string" && payload.id.length > 0
    ? payload.id
    : undefined
  return generationId === undefined ? undefined : { generationId }
}

/** Mensaje de un error del proveedor sin propagar el cuerpo crudo. */
export function providerError(error: Record<string, unknown>): string {
  const message = typeof error.message === "string" ? error.message : "unknown provider error"
  return `LLM request failed: ${message}`
}

/** Una lista de strings no vacía; cualquier otro valor se descarta. */
function stringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((item): item is string => typeof item === "string")
  return list.length === value.length && list.length > 0 ? list : undefined
}

/** Un conteo de tokens no negativo. */
function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** `true` para un objeto JSON, que es lo único que Google entrega en cada nivel. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
