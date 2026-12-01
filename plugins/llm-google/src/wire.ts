/**
 * Traducción del cable de Gemini (M4).
 *
 * Gemini no es «otra URL de chat»: el turno vive en `contents` con `parts`, el prompt de sistema es
 * un campo de primer nivel (`systemInstruction`), las tools se declaran como `functionDeclarations`
 * con esquema OpenAPI y el resultado de una tool vuelve dentro de un turno `user` como
 * `functionResponse`. Este módulo traduce en las dos direcciones y **no hace red**: el dialecto
 * entrega el cuerpo al transporte del kernel.
 *
 * El estado de razonamiento (`thought`, `thoughtSignature`) no se reenvía: el replay de Gemini queda
 * fuera de v1 (P54), así que las partes marcadas como pensamiento se ignoran al leer la respuesta y
 * la firma del pensamiento no se guarda en el transcript.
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

/** Dialecto que este paquete aporta; el sobre de replay no se usa (P54). */
export const GOOGLE_GENERATE_CONTENT = "google-generate-content"

/**
 * Prefijo de los ids de tool call que el dialecto sintetiza.
 *
 * Gemini puede omitir el `id` del `functionCall`; sin id no hay forma de emparejar el resultado
 * salvo por nombre, y dos llamadas al mismo nombre en un turno son ambiguas al reenviarlo. El
 * prefijo distingue un id inventado de uno del modelo: solo los del modelo se devuelven en el
 * `functionResponse` y solo esos se repiten en el `functionCall` del turno `assistant`.
 */
export const GOOGLE_SYNTHETIC_CALL_PREFIX = "gcall_"

/** Razones de cierre que, sin contenido, son un fallo y no una respuesta vacía. */
const BLOCKED_FINISH_REASONS: readonly string[] = [
  "SAFETY",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "RECITATION",
]

/** Contexto mínimo para armar el cuerpo. */
export interface GoogleWireContext {
  readonly params: Readonly<Record<string, unknown>>
  /** Id normalizado del modelo; descarta un sobre de replay de otro modelo. */
  readonly model?: string
  /** Salida máxima declarada por el catálogo; es el default de `maxOutputTokens`. */
  readonly maxOutput?: number
}

/** Un turno de `contents`; los mensajes consecutivos del mismo rol se funden en uno solo. */
export interface GoogleTurn {
  readonly role: "user" | "model"
  readonly parts: readonly Record<string, unknown>[]
}

/** El prompt de sistema plegado: `renderPrompt(replayPrompt(messages))`. */
export function foldPrompt(messages: readonly Message[]): string {
  return renderPrompt(replayPrompt(messages))
}

/**
 * Cuerpo de `POST /v1beta/models/{model}:generateContent`.
 *
 * El modelo no viaja aquí: Gemini lo lleva en la ruta. `generationConfig` solo se emite con lo que
 * el catálogo o el operador declararon —más el `maxOutputTokens` por defecto del catálogo—, porque
 * la API completa con sus propios defaults lo que no se declara.
 */
export function googleGenerateContentBody(input: {
  readonly request: LlmRequest
  readonly context: GoogleWireContext
}): Record<string, unknown> {
  const { request, context } = input
  const system = foldPrompt(request.messages)
  const generationConfig = configOf(context.params, context.maxOutput)
  return {
    ...(system.length > 0 ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: googleContents(request.messages, context.model),
    ...(request.tools.length > 0
      ? { tools: [{ functionDeclarations: request.tools.map(toFunctionDeclaration) }] }
      : {}),
    ...(generationConfig === undefined ? {} : { generationConfig }),
  }
}

/**
 * Turnos de `contents`: se descarta el `system`, el asistente se llama `model` y el resultado de una
 * tool es un turno `user` con `functionResponse`.
 *
 * Los mensajes consecutivos del mismo rol se funden en un solo turno, que es como Gemini espera una
 * secuencia de resultados de tools: varios `functionResponse` en el mismo turno `user`.
 */
export function googleContents(
  messages: readonly Message[],
  model?: string,
): readonly GoogleTurn[] {
  const names = callNames(messages)
  const turns: { role: "user" | "model"; parts: Record<string, unknown>[] }[] = []
  for (const message of messages) {
    if (message.role === "system") continue
    const role = message.role === "assistant" ? "model" : "user"
    const parts = message.role === "assistant"
      ? assistantParts(message, model, names)
      : partsOf(message, names)
    if (parts.length === 0) continue
    const last = turns[turns.length - 1]
    if (last !== undefined && last.role === role) last.parts.push(...parts)
    else turns.push({ role, parts })
  }
  return turns
}

/** El sobre de replay sirve solo si lo escribió este dialecto para este modelo exacto. */
function usableReplay(message: Message, model: string): LlmReplay | undefined {
  const replay = message.replay
  if (replay === undefined) return undefined
  if (replay.dialect !== GOOGLE_GENERATE_CONTENT || replay.model !== model) return undefined
  return replay
}

/**
 * Partes del turno `assistant`: el sobre de replay manda cuando existe.
 *
 * Gemini 4 y 3 exigen devolver la parte con `thoughtSignature` en la llamada siguiente; el sobre
 * conserva las partes crudas —texto, pensamiento y `functionCall` con su firma— y aquí se reenvían
 * tal cual. Sin sobre, el turno se reconstruye desde el transcript.
 */
function assistantParts(
  message: Message,
  model: string | undefined,
  names: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  const replay = model === undefined ? undefined : usableReplay(message, model)
  const replayed = replay?.items?.filter((item) => isRecord(item))
  if (replayed !== undefined && replayed.length > 0) return replayed
  return partsOf(message, names)
}

/**
 * Mapa id → nombre de los `toolCalls` del propio transcript.
 *
 * Es la única vía para nombrar un `functionResponse` cuando el mensaje `tool` no trae `name`: el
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

/** Partes de un mensaje del transcript; vacío si el mensaje no aporta nada al modelo. */
function partsOf(
  message: Message,
  names: ReadonlyMap<string, string>,
): Record<string, unknown>[] {
  if (message.role === "user") return [{ text: message.content }]
  if (message.role === "tool") return [functionResponseOf(message, names)]
  const parts: Record<string, unknown>[] = []
  if (message.content.length > 0) parts.push({ text: message.content })
  for (const call of message.toolCalls ?? []) parts.push({ functionCall: functionCallOf(call) })
  return parts
}

/**
 * `functionCall` del turno `assistant`, con el id del modelo cuando lo hubo.
 *
 * Un id sintetizado no se repite: el `functionResponse` tampoco lo lleva y el emparejamiento es por
 * nombre, así que devolverlo aquí inventaría una correspondencia que el modelo no declaró.
 */
function functionCallOf(call: ToolCall): Record<string, unknown> {
  return {
    name: call.name,
    args: call.input ?? {},
    ...(isModelCallId(call.id) ? { id: call.id } : {}),
  }
}

/** `functionResponse` de un mensaje `tool`, dentro del turno `user` que espera Gemini. */
function functionResponseOf(
  message: Message,
  names: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const id = message.toolCallId
  const name = message.name ?? (id === undefined ? undefined : names.get(id))
  if (name === undefined || name.length === 0) {
    throw new HarnessError(
      "invalid_input",
      `tool result${
        id === undefined ? "" : ` "${id}"`
      } cannot be matched to a function call: it has no name and no assistant turn declared one`,
    )
  }
  return {
    functionResponse: {
      name,
      response: toolResponse(message.content),
      ...(id !== undefined && isModelCallId(id) ? { id } : {}),
    },
  }
}

/**
 * Resultado de la tool como objeto.
 *
 * `functionResponse.response` es un `Struct` (un objeto JSON), no un valor arbitrario: un objeto se
 * reenvía tal cual y cualquier otra cosa —lista, escalar o texto— se envuelve en `{ result }`. Una
 * lista en la raíz sería un payload inválido para Google.
 */
function toolResponse(content: string): unknown {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    // No era JSON: se proyecta como texto, que es lo que el modelo puede leer.
    return { result: content }
  }
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) return parsed
  return { result: parsed }
}

/**
 * Campos que acepta `Schema` de Gemini: un subconjunto de OpenAPI 3.0.
 *
 * La lista sale de la interfaz `Schema` oficial del SDK (`anyOf`, `default`, `description`,
 * `enum`, `example`, `format`, `items`, `maxItems`, `maxLength`, `maxProperties`, `maximum`,
 * `minItems`, `minLength`, `minProperties`, `minimum`, `nullable`, `pattern`, `properties`,
 * `propertyOrdering`, `required`, `title`, `type`). `additionalProperties`, `$ref`, `oneOf`,
 * `allOf`, `const` y demás claves de JSON Schema no forman parte del subconjunto y Gemini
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
 * Convierte un esquema de tool al subconjunto que Gemini acepta, sin mutar el original.
 *
 * La tool sigue validando con su esquema JSON Schema completo; esto solo filtra lo que ve el
 * modelo. Un objeto con `additionalProperties` (un mapa) conserva su `type: object` y pierde la
 * restricción, que Gemini no sabe expresar.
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

/** Una tool del request como `functionDeclaration`; sin esquema se declara un objeto vacío. */
function toFunctionDeclaration(tool: ToolSummary): Record<string, unknown> {
  return {
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    parameters: googleSchema(tool.inputSchema ?? { type: "object", properties: {} }),
  }
}

/**
 * `generationConfig` con lo declarado, y nada más.
 *
 * Las claves son las de la API (`temperature`, `topP`, `topK`, `maxOutputTokens`, `stopSequences`)
 * y se copian solo si tienen el tipo correcto: el operador declara, el dialecto no coacciona.
 * `maxOutputTokens` cae al `maxOutput` del catálogo cuando no hay override.
 */
function configOf(
  params: Readonly<Record<string, unknown>>,
  maxOutput: number | undefined,
): Record<string, unknown> | undefined {
  const config: Record<string, unknown> = {}
  for (const key of ["temperature", "topP", "topK"] as const) {
    const value = params[key]
    if (typeof value === "number" && Number.isFinite(value)) config[key] = value
  }
  const maxOutputTokens = params.maxOutputTokens
  if (typeof maxOutputTokens === "number" && Number.isInteger(maxOutputTokens)) {
    config.maxOutputTokens = maxOutputTokens
  } else if (maxOutput !== undefined) {
    config.maxOutputTokens = maxOutput
  }
  const stopSequences = params.stopSequences
  if (Array.isArray(stopSequences)) {
    const values = stopSequences.filter((value): value is string => typeof value === "string")
    if (values.length > 0) config.stopSequences = values
  }
  return Object.keys(config).length === 0 ? undefined : config
}

/**
 * Lee las partes de un candidato: texto concatenado y `functionCall`.
 *
 * Las partes con `thought: true` son el razonamiento del modelo y no se entregan como contenido; la
 * firma del pensamiento tampoco se conserva (P54). `firstCallIndex` mantiene correlativos los ids
 * sintetizados cuando la respuesta llega repartida en varios frames de un stream.
 */
export function readGoogleParts(
  parts: unknown,
  firstCallIndex = 0,
): { readonly text: string; readonly toolCalls: readonly ToolCall[] } {
  const list = Array.isArray(parts) ? parts : []
  let text = ""
  const toolCalls: ToolCall[] = []
  for (const [index, part] of list.entries()) {
    if (!isRecord(part) || part.thought === true) continue
    if (typeof part.text === "string") text += part.text
    if (isRecord(part.functionCall)) {
      toolCalls.push(toolCallOf(part.functionCall, firstCallIndex + index))
    }
  }
  return { text, toolCalls }
}

/** Un `functionCall` como `ToolCall`; sin id del modelo se sintetiza uno con el prefijo propio. */
function toolCallOf(call: Record<string, unknown>, index: number): ToolCall {
  if (typeof call.name !== "string" || call.name.length === 0) {
    throw new Error("LLM response contained a function call without a name")
  }
  const id = isModelCallId(call.id) ? String(call.id) : `${GOOGLE_SYNTHETIC_CALL_PREFIX}${index}`
  return { id, name: call.name, input: call.args ?? {} }
}

/** `true` si el id lo declaró el modelo y no lo sintetizó este dialecto. */
function isModelCallId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    !value.startsWith(GOOGLE_SYNTHETIC_CALL_PREFIX)
}

/**
 * Sobre de replay con las partes crudas del modelo.
 *
 * Solo se emite si alguna parte trae `thoughtSignature`: Gemini 4 y 3 la exigen en la llamada
 * siguiente y sin ella la petición falla con 4xx. El contenido neutral (texto y `toolCalls`) sigue
 * siendo la fuente para la UI y las tools; esto es estado opaco del proveedor.
 */
export function googleReplay(
  parts: readonly unknown[],
  model: string,
  responseId?: string,
): LlmReplay | undefined {
  const items = parts.filter((part) => isRecord(part))
  if (!items.some((part) => typeof part.thoughtSignature === "string")) return undefined
  return {
    dialect: GOOGLE_GENERATE_CONTENT,
    model,
    ...(responseId === undefined ? {} : { responseId }),
    items,
  }
}

/**
 * Convierte una respuesta completa de Gemini al contrato neutral.
 *
 * Un `error` en el cuerpo o un `promptFeedback.blockReason` son fallos aunque el estado sea 2xx. Un
 * `finishReason` de bloqueo sin contenido también: una respuesta vacía por seguridad no es una
 * respuesta. `served` lleva el `responseId` como id de generación y no se emite replay (P54).
 */
export function fromGooglePayload(payload: unknown, model?: string): LlmResponse {
  if (!isRecord(payload)) throw new Error("LLM response was not an object")
  assertNotBlocked(payload)
  const candidate = firstCandidate(payload)
  const content = isRecord(candidate.content) ? candidate.content : undefined
  const parts = content === undefined ? undefined : content.parts
  const { text, toolCalls } = readGoogleParts(parts)
  if (
    typeof candidate.finishReason === "string" &&
    BLOCKED_FINISH_REASONS.includes(candidate.finishReason) &&
    text.length === 0 &&
    toolCalls.length === 0
  ) {
    throw new Error(`LLM response was blocked: ${candidate.finishReason}`)
  }
  const usage = readGoogleUsage(payload)
  const served = readGoogleServed(payload)
  const replay = model === undefined ? undefined : googleReplay(
    Array.isArray(parts) ? parts : [],
    model,
    served?.generationId,
  )
  return {
    content: text.length > 0 ? text : null,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(served === undefined ? {} : { served }),
    ...(replay === undefined ? {} : { replay }),
  }
}

/** El primer candidato; sin ninguno no hay respuesta que leer. */
function firstCandidate(payload: Record<string, unknown>): Record<string, unknown> {
  const candidates = payload.candidates
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error("LLM response did not contain a candidate")
  }
  const candidate = candidates[0]
  if (!isRecord(candidate)) throw new Error("LLM response contained a non-object candidate")
  return candidate
}

/**
 * Falla si el cuerpo trae un `error` o un `promptFeedback.blockReason`.
 *
 * El mensaje del proveedor se conserva; el cuerpo crudo no, porque puede citar detalles internos.
 */
export function assertNotBlocked(payload: Record<string, unknown>): void {
  if (isRecord(payload.error)) throw new Error(providerError(payload.error))
  const feedback = payload.promptFeedback
  if (
    isRecord(feedback) && typeof feedback.blockReason === "string" &&
    feedback.blockReason.length > 0
  ) {
    throw new Error(`LLM request was blocked: ${feedback.blockReason}`)
  }
}

/**
 * Uso del paso desde `usageMetadata`.
 *
 * `total` no se emite: Gemini no lo reporta y el harness no lo calcula. Sin `promptTokenCount` y
 * `candidatesTokenCount` no hay uso que declarar, y un campo ausente no se completa con cero.
 */
export function readGoogleUsage(payload: unknown): TokenUsage | undefined {
  const usage = isRecord(payload) ? payload.usageMetadata : undefined
  if (!isRecord(usage)) return undefined
  const input = tokenCount(usage.promptTokenCount)
  const output = tokenCount(usage.candidatesTokenCount)
  if (input === undefined || output === undefined) return undefined
  const cached = tokenCount(usage.cachedContentTokenCount)
  const reasoning = tokenCount(usage.thoughtsTokenCount)
  return {
    input,
    output,
    ...(cached === undefined ? {} : { cachedInput: cached }),
    ...(reasoning === undefined ? {} : { reasoning }),
  }
}

/**
 * Lo que Gemini reportó del paso: el `responseId` como id de generación.
 *
 * No se rellena `provider`: la ruta es siempre Google por contrato, a diferencia de un agregador.
 */
export function readGoogleServed(payload: unknown): LlmServed | undefined {
  if (!isRecord(payload)) return undefined
  const generationId = typeof payload.responseId === "string" && payload.responseId.length > 0
    ? payload.responseId
    : undefined
  return generationId === undefined ? undefined : { generationId }
}

/** Une dos lecturas del mismo paso: en el stream el uso y el id pueden venir en frames distintos. */
export function mergeServed(
  current: LlmServed | undefined,
  next: LlmServed | undefined,
): LlmServed | undefined {
  if (next === undefined) return current
  if (current === undefined) return next
  return { ...current, ...next }
}

/** Mensaje de un error del proveedor sin propagar el cuerpo crudo. */
export function providerError(error: Record<string, unknown>): string {
  const message = typeof error.message === "string" ? error.message : "unknown provider error"
  return `LLM request failed: ${message}`
}

/** Un conteo de tokens no negativo. */
function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** `true` para un objeto JSON, que es lo único que Gemini entrega en cada nivel. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
