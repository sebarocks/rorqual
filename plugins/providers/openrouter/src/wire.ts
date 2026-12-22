/**
 * Traducción del cable de OpenRouter (M3, D267).
 *
 * OpenRouter habla Chat Completions con un sobre propio. La traducción de mensajes y tools se
 * **compone** de la de `llm-openai` —no se duplica— y este módulo agrega lo que es distinto:
 *
 * - cuerpo con `reasoning` (objeto, no `reasoning_effort`) y `max_completion_tokens`;
 * - respuesta con `usage.cost`, `service_tier`, el id de generación y, si el despliegue lo pidió,
 *   `openrouter_metadata` con el proveedor servido;
 * - stream con deltas idénticos a Chat Completions pero con el bloque de uso y la metadata
 *   repartidos entre chunks.
 *
 * `usage: { include: true }` y `stream_options.include_usage` están deprecados y no tienen efecto:
 * el uso completo viaja siempre. No se envían.
 */
import {
  HarnessError,
  type LlmRequest,
  type LlmResponse,
  type LlmServed,
  type LlmWebSearchOptions,
  type TokenUsage,
} from "@rorqual/harness"
import {
  foldPrompt,
  fromChatPayload,
  isChatRecord,
  readChatUsage,
  toChatMessage,
  toChatTool,
} from "../../openai/mod.ts"

/** Dialecto que este paquete aporta; el sobre de replay no se usa (P54). */
export const OPENROUTER_CHAT = "openrouter-chat"

/** Contexto mínimo para armar el cuerpo. */
export interface OpenRouterWireContext {
  /** String exacto que OpenRouter entiende, con variantes y presets sin normalizar. */
  readonly model: string
  readonly params: Readonly<Record<string, unknown>>
}

/** Cuerpo de `POST /chat/completions` con el sobre de OpenRouter. */
export function openRouterChatBody(input: {
  readonly request: LlmRequest
  readonly context: OpenRouterWireContext
  readonly temperature?: number
  readonly stream: boolean
}): Record<string, unknown> {
  const { request, context } = input
  const conversation = request.messages
    .filter((message) => message.role !== "system")
    .map(toChatMessage)
  const system = foldPrompt(request.messages)
  const tools: Record<string, unknown>[] = request.tools.map(toChatTool)
  if (request.webSearch !== undefined) tools.push(toOpenRouterWebSearchTool(request.webSearch))
  return {
    model: context.model,
    messages: system.length > 0
      ? [{ role: "system", content: system }, ...conversation]
      : conversation,
    ...(tools.length > 0 ? { tools } : {}),
    ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
    ...reasoningFields(context.params),
    ...(input.stream ? { stream: true } : {}),
  }
}

/** Traduce la opción portable de búsqueda web a la server tool `openrouter:web_search` (P63). */
function toOpenRouterWebSearchTool(options: LlmWebSearchOptions): Record<string, unknown> {
  const parameters: Record<string, unknown> = {}
  if (options.maxResults !== undefined) parameters.max_results = options.maxResults
  if (options.allowedDomains?.length) parameters.allowed_domains = [...options.allowedDomains]
  return {
    type: "openrouter:web_search",
    ...(Object.keys(parameters).length === 0 ? {} : { parameters }),
  }
}

/**
 * Traduce los parámetros de razonamiento al objeto `reasoning` de OpenRouter.
 *
 * No se emite `reasoning_effort`: OpenRouter lo acepta como alias, pero su forma propia es el
 * objeto. `max_output_tokens` viaja como `max_completion_tokens`. Un valor de tipo incorrecto se
 * omite: el operador lo declara, el dialecto no inventa una coerción.
 */
function reasoningFields(params: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const reasoning: Record<string, unknown> = {}
  for (
    const [key, field] of [
      ["reasoning.effort", "effort"],
      ["reasoning.mode", "mode"],
      ["reasoning.context", "context"],
      ["reasoning.summary", "summary"],
    ] as const
  ) {
    const value = params[key]
    if (typeof value === "string") reasoning[field] = value
  }
  for (
    const [key, field] of [
      ["reasoning.max_tokens", "max_tokens"],
      ["reasoning.enabled", "enabled"],
      ["reasoning.exclude", "exclude"],
    ] as const
  ) {
    const value = params[key]
    if (typeof value === "boolean" || typeof value === "number") reasoning[field] = value
  }
  const maxOutput = params["max_output_tokens"]
  return {
    ...(Object.keys(reasoning).length === 0 ? {} : { reasoning }),
    ...(typeof maxOutput === "number" ? { max_completion_tokens: maxOutput } : {}),
  }
}

/** Convierte una respuesta completa al contrato neutral, con el sobre servido. */
export function fromOpenRouterPayload(payload: unknown): LlmResponse {
  const base = fromChatPayload(payload)
  const served = readOpenRouterServed(payload)
  return served === undefined ? base : { ...base, served }
}

/**
 * Lee lo que OpenRouter reportó del paso.
 *
 * `provider` puede venir en la raíz (respuestas viejas) o en `openrouter_metadata` cuando la ruta
 * pide la metadata; se aceptan las dos. `cost` es un recibo, no una estimación: solo se copia si
 * es un número finito y no negativo. Un campo ausente no se completa con cero.
 */
export function readOpenRouterServed(payload: unknown): LlmServed | undefined {
  if (!isChatRecord(payload)) return undefined
  const provider = typeof payload.provider === "string"
    ? payload.provider
    : selectedProvider(payload.openrouter_metadata)
  const serviceTier = typeof payload.service_tier === "string" ? payload.service_tier : undefined
  const generationId = typeof payload.id === "string" && payload.id.length > 0
    ? payload.id
    : undefined
  const usage = isChatRecord(payload.usage) ? payload.usage : undefined
  const cost = usage !== undefined && typeof usage.cost === "number" &&
      Number.isFinite(usage.cost) && usage.cost >= 0
    ? usage.cost
    : undefined
  if (
    provider === undefined && serviceTier === undefined && generationId === undefined &&
    cost === undefined
  ) {
    return undefined
  }
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(serviceTier === undefined ? {} : { serviceTier }),
    ...(cost === undefined ? {} : { cost }),
    ...(generationId === undefined ? {} : { generationId }),
  }
}

/** Une dos lecturas del mismo paso: un chunk puede traer solo el uso y otro solo el tier. */
export function mergeServed(
  current: LlmServed | undefined,
  next: LlmServed | undefined,
): LlmServed | undefined {
  if (next === undefined) return current
  if (current === undefined) return next
  return { ...current, ...next }
}

/** Uso de un payload de OpenRouter: los campos universales de chat, con sus detalles. */
export function readOpenRouterUsage(payload: unknown): TokenUsage | undefined {
  return readChatUsage(payload)
}

/** El proveedor marcado como `selected` en la metadata de routing, si el despliegue la pidió. */
function selectedProvider(metadata: unknown): string | undefined {
  if (!isChatRecord(metadata) || !isChatRecord(metadata.endpoints)) return undefined
  const available = metadata.endpoints.available
  if (!Array.isArray(available)) return undefined
  for (const entry of available) {
    if (isChatRecord(entry) && entry.selected === true && typeof entry.provider === "string") {
      return entry.provider
    }
  }
  return undefined
}

/**
 * Valida el string de modelo antes de salir.
 *
 * El catálogo ya lo hizo al resolver, pero el dialecto es la última puerta: un modelo que no
 * ofrece `chat` —una entrada de lote— falla cerrado aquí también.
 */
export function assertOpenRouterChatModel(
  model: string,
  info: { readonly endpoints?: readonly string[] },
): void {
  if (info.endpoints !== undefined && !info.endpoints.includes("chat")) {
    throw new HarnessError(
      "dialect_unsupported",
      `model "${model}" does not offer the "chat" endpoint on dialect "${OPENROUTER_CHAT}"`,
    )
  }
}

/** Mensaje de un error de OpenRouter sin propagar el cuerpo crudo. */
export function providerError(error: Record<string, unknown>): string {
  const message = typeof error.message === "string" ? error.message : "unknown provider error"
  return `LLM request failed: ${message}`
}
