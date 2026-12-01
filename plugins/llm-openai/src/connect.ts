/**
 * `connect` del plugin `llm-openai` (M2, D279).
 *
 * `GET /models` entrega ids y, cuando el endpoint es un gateway compatible, también puede declarar
 * la ventana de contexto del modelo (`context_length`, `max_model_len`, `context_window`,
 * `max_context_length` o `max_input_tokens`). El plugin cruza el listado con su tabla pineada y con
 * los overrides del operador, y entrega entradas completas al kernel, que valida, hashea, diffea y
 * persiste. La ventana descubierta gana sobre la tabla; un valor ausente o no creíble se descarta
 * para que la tabla y models.dev completen el hueco. Un id que la tabla no conoce viaja con su id y
 * lo que el listado declare: nadie inventa una ventana.
 *
 * El plugin no escribe ni hace red: usa `llm.transport`, que acota el origen e inyecta la credencial.
 */
import {
  HarnessError,
  type ModelCatalogEntry,
  type ProviderConnectContext,
  type ProviderConnectResult,
  readContextWindow,
} from "@rorqual/harness"
import { openAiCatalogEntries } from "./table.ts"
import { endpointUrl, failStatus, readJsonBody, requireTransport } from "./transport.ts"

export interface OpenAiConnectOptions {
  /** Modelo del despliegue (`OPENAI_MODEL`): su override del operador sigue ganando. */
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Procedencia de las entradas del listado vivo. */
export const OPENAI_CONNECT_SOURCE = "openai@connect"

/**
 * Baja el listado vivo y lo devuelve como entradas de catálogo.
 *
 * El orden del listado se conserva. Un cuerpo que no es `{ data: [{ id }] }` falla con
 * `invalid_input` y el kernel deja intacto el snapshot anterior.
 */
export function connectOpenAi(
  options: OpenAiConnectOptions = {},
): (context: ProviderConnectContext) => Promise<ProviderConnectResult> {
  return async (context) => {
    const transport = requireTransport(context.transport, context.route)
    const response = await transport.send({
      route: context.route,
      method: "GET",
      url: endpointUrl(context.route, "models"),
      headers: { accept: "application/json" },
      framing: "json",
    })
    const body = await readJsonBody(response)
    if (response.status < 200 || response.status >= 300) {
      failStatus(response, body, options.onResponseError)
    }
    const live = readModels(body)
    const known = new Map(
      openAiCatalogEntries(options).map((entry) => [entry.id, entry]),
    )
    const entries: ModelCatalogEntry[] = live.map((model) => entryOf(model, known.get(model.id)))
    const etag = response.headers.etag
    return {
      entries,
      provenance: OPENAI_CONNECT_SOURCE,
      ...(etag === undefined ? {} : { etag }),
    }
  }
}

/** Modelo del listado vivo, con el id y la ventana cuando el endpoint la declara. */
interface LiveOpenAiModel {
  readonly id: string
  readonly contextWindow?: number
}

/**
 * Campos que los gateways compatibles usan para declarar la ventana. Se prueban en este orden hasta
 * encontrar un valor creíble; `readContextWindow` descarta números no enteros, cero o absurdos.
 */
const CONTEXT_WINDOW_FIELDS = [
  "context_length",
  "context_window",
  "max_model_len",
  "max_context_length",
  "max_input_tokens",
] as const

/** Modelos del listado de OpenAI, sin normalizar y en el orden del proveedor. */
function readModels(body: string): readonly LiveOpenAiModel[] {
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
    if (
      typeof item !== "object" || item === null || typeof (item as { id?: unknown }).id !== "string"
    ) {
      throw new HarnessError("invalid_input", "GET /models returned a model without a string id")
    }
    const id = (item as { id: string }).id
    if (id.length === 0) {
      throw new HarnessError("invalid_input", "GET /models returned an empty model id")
    }
    const record = item as Record<string, unknown>
    let contextWindow: number | undefined
    for (const field of CONTEXT_WINDOW_FIELDS) {
      contextWindow = readContextWindow(record[field])
      if (contextWindow !== undefined) break
    }
    return contextWindow === undefined ? { id } : { id, contextWindow }
  })
}

/**
 * Proyecta un modelo vivo sobre la fila pineada.
 *
 * La ventana que declara el listado gana sobre la tabla; la tabla (y después models.dev) completa lo
 * que el listado no reporta. La procedencia de la ventana descubierta queda registrada.
 */
function entryOf(
  model: LiveOpenAiModel,
  known: ModelCatalogEntry | undefined,
): ModelCatalogEntry {
  if (known === undefined) {
    return {
      id: model.id,
      ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      ...(model.contextWindow === undefined
        ? {}
        : { provenance: { contextWindow: OPENAI_CONNECT_SOURCE } }),
    }
  }
  if (model.contextWindow === undefined) return known
  return {
    ...known,
    contextWindow: model.contextWindow,
    provenance: { ...known.provenance, contextWindow: OPENAI_CONNECT_SOURCE },
  }
}
