/**
 * `connect` de `llm-openrouter` (M3, D279).
 *
 * `GET /api/v1/models` es público y entrega mucho más que OpenAI: contexto, salida máxima,
 * modalidades, precio por token, parámetros soportados y las rutas HTTP que sirve cada entrada.
 * Este módulo lo traduce a `ModelCatalogEntry`; el kernel valida, hashea, diffea y persiste.
 *
 * Las variantes de catálogo llegan como entradas propias (su `id` incluye el sufijo) y las de
 * ruteo no aparecen: el string exacto las conserva y la resolución las descarta (D269). Un cuerpo
 * inválido falla y el kernel conserva el snapshot anterior.
 */
import {
  HarnessError,
  type ModelCatalogEntry,
  type ProviderConnectContext,
  type ProviderConnectResult,
  readContextWindow,
} from "@rorqual/harness"
import { openRouterCatalogEntries } from "./table.ts"
import { endpointUrl, failStatus, readJsonBody, requireTransport } from "./transport.ts"

export interface OpenRouterConnectOptions {
  /** Modelo del despliegue (`OPENROUTER_MODEL`): no se pierde si el listado vivo lo trae. */
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Procedencia de las entradas del listado vivo. */
export const OPENROUTER_CONNECT_SOURCE = "openrouter@connect"

/**
 * Baja el catálogo vivo y lo devuelve como entradas.
 *
 * La lista de modelos es pública, así que la petición **no** lleva credencial: el catálogo se
 * navega y se refresca sin clave (D278). Una entrada cuyo id o metadata no tiene la forma esperada
 * falla con `invalid_input` y el kernel no escribe nada.
 */
export function connectOpenRouter(
  options: OpenRouterConnectOptions = {},
): (context: ProviderConnectContext) => Promise<ProviderConnectResult> {
  return async (context) => {
    const transport = requireTransport(context.transport, context.route)
    // Sin credencial: el listado es público. El transporte sigue exigiendo el mismo origen.
    const publicRoute = { ...context.route, credential: undefined }
    const response = await transport.send({
      route: publicRoute,
      method: "GET",
      url: endpointUrl(context.route, "models"),
      headers: { accept: "application/json" },
      framing: "json",
    })
    const body = await readJsonBody(response)
    if (response.status < 200 || response.status >= 300) {
      failStatus(response, body, options.onResponseError)
    }
    const data = readModels(body)
    const known = new Map(
      openRouterCatalogEntries(options).map((entry) => [entry.id, entry]),
    )
    const entries = data.map((item) => entryOf(item, known.get(item.id)))
    const etag = response.headers.etag
    return {
      entries,
      provenance: OPENROUTER_CONNECT_SOURCE,
      ...(etag === undefined ? {} : { etag }),
    }
  }
}

/** Forma de una entrada del listado vivo; solo se lee lo que el catálogo necesita. */
interface OpenRouterModel {
  readonly id: string
  readonly context_length?: unknown
  readonly top_provider?: unknown
  readonly architecture?: unknown
  readonly pricing?: unknown
  readonly supported_parameters?: unknown
  readonly created?: unknown
  readonly expiration_date?: unknown
  readonly endpoints?: unknown
}

/** Valida la forma mínima del listado y devuelve sus entradas. */
function readModels(body: string): readonly OpenRouterModel[] {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    throw new HarnessError("invalid_input", "GET /models did not return valid JSON")
  }
  if (typeof payload !== "object" || payload === null) {
    throw new HarnessError("invalid_input", "GET /models did not return a JSON object")
  }
  const data = (payload as { data?: unknown }).data
  if (!Array.isArray(data)) {
    throw new HarnessError("invalid_input", 'GET /models did not return a "data" list')
  }
  return data.map((item) => {
    if (typeof item !== "object" || item === null) {
      throw new HarnessError("invalid_input", "GET /models returned a non-object entry")
    }
    const id = (item as { id?: unknown }).id
    if (typeof id !== "string" || id.length === 0) {
      throw new HarnessError("invalid_input", "GET /models returned a model without a string id")
    }
    return item as unknown as OpenRouterModel
  })
}

/** Proyecta una entrada viva, con la fila pineada como relleno de lo que no reporta. */
function entryOf(model: OpenRouterModel, known: ModelCatalogEntry | undefined): ModelCatalogEntry {
  const provenance: Record<string, string> = { ...known?.provenance }
  const source = (field: string): void => {
    provenance[field] = OPENROUTER_CONNECT_SOURCE
  }
  // Algunas entradas declaran la ventana en `top_provider.context_length` y no en el nivel raíz.
  const contextWindow = readContextWindow(model.context_length) ??
    readContextWindow(nested(model.top_provider, "context_length"))
  if (contextWindow !== undefined) source("contextWindow")
  const maxOutput = positiveInteger(nested(model.top_provider, "max_completion_tokens"))
  if (maxOutput !== undefined) source("maxOutput")
  const inputModalities = modalities(model.architecture)
  if (inputModalities !== undefined) source("inputModalities")
  const supported = Array.isArray(model.supported_parameters)
    ? model.supported_parameters.filter((value): value is string => typeof value === "string")
    : undefined
  const supportsTools = supported === undefined ? undefined : supported.includes("tools")
  if (supportsTools !== undefined) source("supportsTools")
  const supportsReasoning = supported === undefined
    ? undefined
    : supported.includes("reasoning") || supported.includes("include_reasoning")
  if (supportsReasoning !== undefined) source("supportsReasoning")
  const endpoints = endpointNames(model.endpoints)
  if (endpoints !== undefined) source("endpoints")
  const cost = pricingCost(model.pricing)
  if (cost !== undefined) source("cost")
  const releaseDate = releaseDateOf(model.created)
  if (releaseDate !== undefined) source("releaseDate")
  const status = statusOf(model.expiration_date)
  if (status !== undefined) source("status")
  const tools = supportsTools ?? (known?.params?.["chat.tools"] !== false)
  const resolvedContext = contextWindow ?? known?.contextWindow
  const resolvedMaxOutput = maxOutput ?? known?.maxOutput
  const resolvedEndpoints = endpoints ?? known?.endpoints
  const resolvedModalities = inputModalities ?? known?.inputModalities
  const resolvedTools = supportsTools ?? known?.supportsTools
  const resolvedReasoning = supportsReasoning ?? known?.supportsReasoning
  const resolvedStatus = status ?? known?.status
  const resolvedRelease = releaseDate ?? known?.releaseDate
  const resolvedCost = cost ?? known?.cost
  return {
    id: model.id,
    ...(resolvedContext === undefined ? {} : { contextWindow: resolvedContext }),
    ...(resolvedMaxOutput === undefined ? {} : { maxOutput: resolvedMaxOutput }),
    ...(resolvedEndpoints === undefined ? {} : { endpoints: resolvedEndpoints }),
    params: { ...known?.params, "chat.tools": tools },
    ...(resolvedModalities === undefined ? {} : { inputModalities: resolvedModalities }),
    ...(resolvedTools === undefined ? {} : { supportsTools: resolvedTools }),
    ...(resolvedReasoning === undefined ? {} : { supportsReasoning: resolvedReasoning }),
    ...(resolvedStatus === undefined ? {} : { status: resolvedStatus }),
    ...(resolvedRelease === undefined ? {} : { releaseDate: resolvedRelease }),
    ...(resolvedCost === undefined ? {} : { cost: resolvedCost }),
    ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
  }
}

/** Un entero positivo o `undefined`: una ventana cero no es una ventana. */
function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined
}

/** Campo de un objeto anidado, sin asumir su forma. */
function nested(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined
}

/** Modalidades de entrada declaradas por el listado. */
function modalities(architecture: unknown): readonly string[] | undefined {
  const raw = nested(architecture, "input_modalities")
  if (!Array.isArray(raw)) return undefined
  const values = raw.filter((value): value is string => typeof value === "string")
  return values.length === 0 ? [] : values
}

/** Rutas HTTP que sirve la entrada, traducidas al vocabulario de endpoints del kernel. */
function endpointNames(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names = new Set<string>()
  for (const path of value) {
    if (typeof path !== "string") continue
    if (path.endsWith("/chat/completions")) names.add("chat")
    else if (path.endsWith("/responses")) names.add("responses")
    else if (path.endsWith("/messages")) names.add("messages")
  }
  return [...names]
}

/** Tarifa de referencia por millón de tokens, desde el precio por token de OpenRouter. */
function pricingCost(pricing: unknown): Readonly<Record<string, number>> | undefined {
  if (typeof pricing !== "object" || pricing === null) return undefined
  const record = pricing as Record<string, unknown>
  const input = perMillion(record.prompt)
  const output = perMillion(record.completion)
  if (input === undefined && output === undefined) return undefined
  return {
    ...(input === undefined ? {} : { input }),
    ...(output === undefined ? {} : { output }),
  }
}

/** Convierte el string de precio por token a USD por millón. */
function perMillion(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined
  const price = Number(value)
  if (!Number.isFinite(price) || price < 0) return undefined
  return price * 1_000_000
}

/** Fecha de publicación desde el `created` en segundos de OpenRouter. */
function releaseDateOf(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  return new Date(value * 1000).toISOString().slice(0, 10)
}

/** Estado derivado de `expiration_date`: una entrada vencida está deprecada. */
function statusOf(value: unknown): string | undefined {
  if (value === null) return "stable"
  if (typeof value !== "string" || value.length === 0) return undefined
  const expires = Date.parse(value)
  if (Number.isNaN(expires)) return undefined
  return expires <= Date.now() ? "deprecated" : "stable"
}
