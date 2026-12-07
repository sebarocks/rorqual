/**
 * `connect` de `llm-google` (M4, D279).
 *
 * `GET /v1/models` de Google entrega, por modelo, `inputTokenLimit`, `outputTokenLimit`,
 * `supportedGenerationMethods` y `thinking`. Este módulo lo traduce a `ModelCatalogEntry`; el kernel
 * valida, hashea, diffea y persiste. Una ventana que no sea un entero positivo creíble se descarta:
 * la tabla pineada y models.dev la completan.
 *
 * A diferencia del listado de OpenRouter, el de Google **exige** la credencial de la ruta: se usa la
 * misma que el dialecto, resuelta por el transporte. El id del catálogo es el `baseModelId` cuando
 * viene —es el nombre que se pasa a la petición— y si no, el `name` sin el prefijo `models/`.
 */
import {
  HarnessError,
  type ModelCatalogEntry,
  type ProviderConnectContext,
  type ProviderConnectResult,
  readContextWindow,
} from "@rorqual/harness"
import { googleCatalogEntries } from "./table.ts"
import { endpointUrl, failStatus, readJsonBody, requireTransport } from "./transport.ts"

/** Opciones del despliegue que `connect` conserva en las entradas conocidas. */
export interface GoogleConnectOptions {
  /** Modelo del despliegue (`GOOGLE_MODEL`): no se pierde si el listado vivo lo trae. */
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Procedencia de las entradas del listado vivo. */
export const GOOGLE_CONNECT_SOURCE = "google@connect"

/**
 * Tamaño de página del listado.
 *
 * Se pide una sola página: la paginación de Google (`nextPageToken`) queda fuera de esta etapa y el
 * snapshot cubre el resto. Un `nextPageToken` presente no se sigue ni se reporta como error.
 */
const PAGE_SIZE = 1000

/**
 * Baja el catálogo vivo y lo devuelve como entradas.
 *
 * Una entrada que no tenga la forma esperada falla con `invalid_input` y el kernel no escribe nada:
 * el snapshot anterior queda intacto.
 */
export function connectGoogle(
  options: GoogleConnectOptions = {},
): (context: ProviderConnectContext) => Promise<ProviderConnectResult> {
  return async (context) => {
    const transport = requireTransport(context.transport, context.route)
    const response = await transport.send({
      route: context.route,
      method: "GET",
      url: endpointUrl(context.route, `v1/models?pageSize=${PAGE_SIZE}`),
      headers: { accept: "application/json" },
      framing: "json",
    })
    const body = await readJsonBody(response)
    if (response.status < 200 || response.status >= 300) {
      failStatus(response, body, options.onResponseError)
    }
    const models = readModels(body)
    const known = new Map(
      googleCatalogEntries(options).map((entry) => [entry.id, entry]),
    )
    const entries = models
      .filter((model) => generationCapable(model.supportedGenerationMethods))
      .map((model) => entryOf(model, known.get(model.id)))
    const etag = response.headers.etag
    return {
      entries,
      provenance: GOOGLE_CONNECT_SOURCE,
      ...(etag === undefined ? {} : { etag }),
    }
  }
}

/** Forma de un modelo del listado vivo; solo se lee lo que el catálogo necesita. */
interface GoogleModel {
  readonly id: string
  readonly inputTokenLimit?: number
  readonly outputTokenLimit?: number
  readonly supportedGenerationMethods?: readonly string[]
  readonly thinking?: boolean
}

/** Valida la forma mínima del listado y devuelve sus modelos con el id ya normalizado. */
function readModels(body: string): readonly GoogleModel[] {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    throw new HarnessError("invalid_input", "GET /v1/models did not return valid JSON")
  }
  if (!isRecord(payload)) {
    throw new HarnessError("invalid_input", "GET /v1/models did not return a JSON object")
  }
  const models = payload.models
  if (!Array.isArray(models)) {
    throw new HarnessError("invalid_input", 'GET /v1/models did not return a "models" list')
  }
  return models.map((item) => {
    if (!isRecord(item)) {
      throw new HarnessError("invalid_input", "GET /v1/models returned a non-object entry")
    }
    if (typeof item.name !== "string" || item.name.length === 0) {
      throw new HarnessError(
        "invalid_input",
        "GET /v1/models returned a model without a string name",
      )
    }
    // Un campo opcional ausente o `null` cuenta como no reportado; el resto se valida.
    const baseModelId = item.baseModelId ?? undefined
    if (
      baseModelId !== undefined && (typeof baseModelId !== "string" || baseModelId.length === 0)
    ) {
      throw new HarnessError(
        "invalid_input",
        `GET /v1/models returned an invalid baseModelId for "${item.name}"`,
      )
    }
    // La ventana es la única metadata que se tolera inválida: se descarta para que la tabla
    // pineada y models.dev la completen, en vez de tumbar el descubrimiento entero.
    const inputTokenLimit = readContextWindow(item.inputTokenLimit ?? undefined)
    const outputTokenLimit = positiveInteger(
      item.outputTokenLimit ?? undefined,
      item.name,
      "outputTokenLimit",
    )
    const rawMethods = item.supportedGenerationMethods ?? undefined
    let methods: readonly string[] | undefined
    if (rawMethods !== undefined) {
      if (
        !Array.isArray(rawMethods) || rawMethods.some((entry) => typeof entry !== "string")
      ) {
        throw new HarnessError(
          "invalid_input",
          `GET /v1/models returned invalid supportedGenerationMethods for "${item.name}"`,
        )
      }
      methods = rawMethods.filter((entry): entry is string => typeof entry === "string")
    }
    const thinking = item.thinking ?? undefined
    if (thinking !== undefined && typeof thinking !== "boolean") {
      throw new HarnessError(
        "invalid_input",
        `GET /v1/models returned an invalid thinking flag for "${item.name}"`,
      )
    }
    return {
      id: typeof baseModelId === "string" ? baseModelId : nameWithoutPrefix(item.name),
      ...(inputTokenLimit === undefined ? {} : { inputTokenLimit }),
      ...(outputTokenLimit === undefined ? {} : { outputTokenLimit }),
      ...(methods === undefined ? {} : { supportedGenerationMethods: methods }),
      ...(thinking === undefined ? {} : { thinking }),
    }
  })
}

/** `name` de Google (`models/gemini-2.5-pro`) como id de petición. */
function nameWithoutPrefix(name: string): string {
  const prefix = "models/"
  return name.startsWith(prefix) ? name.slice(prefix.length) : name
}

/** Un límite de tokens válido, o `undefined` si el campo no viene; un valor inválido es error. */
function positiveInteger(value: unknown, name: string, field: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new HarnessError(
      "invalid_input",
      `GET /v1/models returned an invalid ${field} for "${name}"`,
    )
  }
  return value
}

/**
 * `true` si el modelo sirve generación por texto.
 *
 * Sin `supportedGenerationMethods` no se descarta nada: el campo es opcional y su ausencia no es una
 * negativa. Con el campo presente, un modelo que solo hace `embedContent` no pertenece al catálogo
 * de un dialecto de generación. El listado sigue publicando el método viejo (`generateContent`) para
 * los mismos modelos que atiende Interactions, así que se acepta cualquiera de los dos nombres.
 */
function generationCapable(methods: readonly string[] | undefined): boolean {
  if (methods === undefined) return true
  return methods.some((method) =>
    method === "generateContent" || method === "createInteraction" || method === "interactions"
  )
}

/**
 * Proyecta un modelo vivo sobre la fila pineada.
 *
 * El listado gana en la ventana y la salida máxima —es lo que reporta el proveedor y lo que el diff
 * de `connect` muestra—, y `thinking` solo completa `supportsReasoning` cuando la fila no lo
 * declara. Un id que la tabla no conoce queda como entrada mínima `{ id }`: el listado no dice su
 * precio ni sus modalidades y el dialecto no inventa metadata.
 */
function entryOf(model: GoogleModel, known: ModelCatalogEntry | undefined): ModelCatalogEntry {
  // Un id que la tabla no conoce no queda vacío: el listado vivo ya declaró su ventana y su salida
  // máxima, y son dato del proveedor (D270). Lo que no viene, no se inventa.
  if (known === undefined) {
    const provenance: Record<string, string> = {}
    if (model.inputTokenLimit !== undefined) provenance.contextWindow = GOOGLE_CONNECT_SOURCE
    if (model.outputTokenLimit !== undefined) provenance.maxOutput = GOOGLE_CONNECT_SOURCE
    return {
      id: model.id,
      ...(model.inputTokenLimit === undefined ? {} : { contextWindow: model.inputTokenLimit }),
      ...(model.outputTokenLimit === undefined ? {} : { maxOutput: model.outputTokenLimit }),
      ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
    }
  }
  const provenance: Record<string, string> = { ...known.provenance }
  const source = (field: string): void => {
    provenance[field] = GOOGLE_CONNECT_SOURCE
  }
  const contextWindow = model.inputTokenLimit ?? known.contextWindow
  if (model.inputTokenLimit !== undefined) source("contextWindow")
  const maxOutput = model.outputTokenLimit ?? known.maxOutput
  if (model.outputTokenLimit !== undefined) source("maxOutput")
  const supportsReasoning = known.supportsReasoning ?? model.thinking
  if (known.supportsReasoning === undefined && model.thinking !== undefined) {
    source("supportsReasoning")
  }
  return {
    ...known,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutput === undefined ? {} : { maxOutput }),
    ...(supportsReasoning === undefined ? {} : { supportsReasoning }),
    provenance,
  }
}

/** `true` para un objeto JSON, que es lo único que el listado entrega en cada nivel. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
