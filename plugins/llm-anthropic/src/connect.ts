/**
 * `connect` del plugin `llm-anthropic` (M4, D279).
 *
 * `GET /v1/models` entrega `id`, `display_name` y `created_at`; la ventana y la salida máxima no
 * viajan en el listado, así que el plugin cruza los ids con su tabla pineada y deja `{ id }` para lo
 * que la tabla no conoce. Nadie inventa una ventana: models.dev podrá completar lo que sepa.
 *
 * El plugin no escribe ni hace red: usa `llm.transport`, que acota el origen e inyecta la
 * credencial. La cabecera `anthropic-version` viaja en la ruta, así que vale también para un
 * proveedor compatible que la ignore.
 */
import {
  HarnessError,
  type ModelCatalogEntry,
  type ProviderConnectContext,
  type ProviderConnectResult,
} from "@rorqual/harness"
import { anthropicCatalogEntries } from "./table.ts"
import { endpointUrl, failStatus, readJsonBody, requireTransport } from "./transport.ts"

export interface AnthropicConnectOptions {
  /** Modelo del despliegue (`ANTHROPIC_MODEL`): su override del operador sigue ganando. */
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Procedencia de las entradas del listado vivo. */
export const ANTHROPIC_CONNECT_SOURCE = "anthropic@connect"

/**
 * Baja el listado vivo y lo devuelve como entradas de catálogo.
 *
 * El orden del listado se conserva. Un cuerpo que no es `{ data: [{ id }] }` falla con
 * `invalid_input` y el kernel deja intacto el snapshot anterior. La paginación (`has_more`,
 * `last_id`) queda fuera de v1: se pide el máximo de una página.
 */
export function connectAnthropic(
  options: AnthropicConnectOptions = {},
): (context: ProviderConnectContext) => Promise<ProviderConnectResult> {
  return async (context) => {
    const transport = requireTransport(context.transport, context.route)
    const response = await transport.send({
      route: context.route,
      url: endpointUrl(context.route, "v1/models?limit=1000"),
      headers: { accept: "application/json" },
      framing: "json",
    })
    const body = await readJsonBody(response)
    if (response.status < 200 || response.status >= 300) {
      failStatus(response, body, options.onResponseError)
    }
    const ids = readModelIds(body)
    const known = new Map(anthropicCatalogEntries(options).map((entry) => [entry.id, entry]))
    const entries: ModelCatalogEntry[] = ids.map((id) => known.get(id) ?? { id })
    return {
      entries,
      provenance: ANTHROPIC_CONNECT_SOURCE,
      ...(response.headers.etag === undefined ? {} : { etag: response.headers.etag }),
    }
  }
}

/** Ids del listado de Anthropic, sin normalizar y en el orden del proveedor. */
function readModelIds(body: string): readonly string[] {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    throw new HarnessError("invalid_input", "GET /v1/models did not return valid JSON")
  }
  if (typeof payload !== "object" || payload === null) {
    throw new HarnessError("invalid_input", "GET /v1/models did not return a JSON object")
  }
  const data = (payload as { data?: unknown }).data
  if (!Array.isArray(data)) {
    throw new HarnessError("invalid_input", 'GET /v1/models did not return a "data" list')
  }
  return data.map((item) => {
    if (
      typeof item !== "object" || item === null || typeof (item as { id?: unknown }).id !== "string"
    ) {
      throw new HarnessError("invalid_input", "GET /v1/models returned a model without a string id")
    }
    const id = (item as { id: string }).id
    if (id.length === 0) {
      throw new HarnessError("invalid_input", "GET /v1/models returned an empty model id")
    }
    return id
  })
}
