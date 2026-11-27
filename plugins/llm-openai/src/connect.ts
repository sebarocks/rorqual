/**
 * `connect` del plugin `llm-openai` (M2, D279).
 *
 * `GET /models` solo entrega ids (y a veces `created`/`owned_by`): es todo lo que el proveedor sabe
 * del listado vivo. El plugin lo cruza con su tabla pineada y con los overrides del operador, y
 * entrega entradas completas al kernel, que valida, hashea, diffea y persiste. Un id que la tabla no
 * conoce viaja con solo su id: models.dev podrá completar lo que sepa y nadie inventa una ventana.
 *
 * El plugin no escribe ni hace red: usa `llm.transport`, que acota el origen e inyecta la credencial.
 */
import {
  HarnessError,
  type ModelCatalogEntry,
  type ProviderConnectContext,
  type ProviderConnectResult,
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
      url: endpointUrl(context.route, "models"),
      headers: { accept: "application/json" },
      framing: "json",
    })
    const body = await readJsonBody(response)
    if (response.status < 200 || response.status >= 300) {
      failStatus(response, body, options.onResponseError)
    }
    const ids = readModelIds(body)
    const known = new Map(
      openAiCatalogEntries(options).map((entry) => [entry.id, entry]),
    )
    const entries: ModelCatalogEntry[] = ids.map((id) => known.get(id) ?? { id })
    const etag = response.headers.etag
    return {
      entries,
      provenance: OPENAI_CONNECT_SOURCE,
      ...(etag === undefined ? {} : { etag }),
    }
  }
}

/** Ids del listado de OpenAI, sin normalizar y en el orden del proveedor. */
function readModelIds(body: string): readonly string[] {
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
    return id
  })
}
