/**
 * Costuras del transporte para `llm-google` (M4).
 *
 * El dialecto no hace `fetch`: pide al kernel que envíe y lee frames. Aquí se arma la URL —mismo
 * origen que el `baseUrl` de la ruta, con el modelo en la ruta y no en el cuerpo— y se traduce un
 * estado no exitoso a un error sin el cuerpo crudo, que puede citar credenciales o detalles
 * internos.
 */
import {
  HarnessError,
  type LlmTransport,
  type RoutePreset,
  type TransportResponse,
} from "@rorqual/harness"

/** URL absoluta de un endpoint, con el `baseUrl` de la ruta y sin doble barra. */
export function endpointUrl(route: RoutePreset, path: string): string {
  if (route.baseUrl === undefined || route.baseUrl.length === 0) {
    throw new HarnessError(
      "invalid_input",
      `route "${route.id}" declares no base URL; set one in the deployment before using it`,
    )
  }
  return `${route.baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`
}

/** Transporte obligatorio: sin red el dialecto falla cerrado en vez de saltarse la guarda. */
export function requireTransport(
  transport: LlmTransport | undefined,
  route: RoutePreset,
): LlmTransport {
  if (transport === undefined) {
    throw new HarnessError(
      "not_implemented",
      `dialect of route "${route.id}" needs llm.transport and this host does not provide one`,
    )
  }
  return transport
}

/**
 * Id del modelo tal como viaja en la ruta: sin el prefijo `models/`.
 *
 * El listado de Google devuelve `models/gemini-2.5-pro`, pero las peticiones y el catálogo usan
 * `gemini-2.5-pro`. Quitar el prefijo es idempotente: `gemini-2.5-pro` se queda igual.
 */
export function normalizeGoogleModel(model: string): string {
  const prefix = "models/"
  return model.startsWith(prefix) ? model.slice(prefix.length) : model
}

/**
 * URL de `generateContent` o de `streamGenerateContent`.
 *
 * El id del modelo se codifica —un id con `/` no debe abrir un segmento nuevo— y el stream pide
 * `alt=sse`, que es el único framing de eventos que este dialecto lee.
 */
export function generateContentUrl(route: RoutePreset, model: string, stream: boolean): string {
  const id = encodeURIComponent(normalizeGoogleModel(model))
  const method = stream ? "streamGenerateContent" : "generateContent"
  const query = stream ? "?alt=sse" : ""
  return endpointUrl(route, `v1beta/models/${id}:${method}${query}`)
}

/** Cuerpo completo de una respuesta ya enmarcada como `json`. */
export async function readJsonBody(response: TransportResponse): Promise<string> {
  let text = ""
  for await (const frame of response.frames()) text += frame.data
  return text
}

/**
 * Falla con el estado HTTP y, si el despliegue lo pidió, entrega el cuerpo al observador.
 *
 * El cuerpo no se propaga en el error: `run.failed` llega por SSE a cualquier cliente autenticado y
 * ahí no puede salir ni la credencial ni el detalle interno.
 */
export function failStatus(
  response: TransportResponse,
  body: string,
  onResponseError?: (info: { readonly status: number; readonly body: string }) => void,
): never {
  onResponseError?.({
    status: response.status,
    // Un error con framing SSE no llega como frames; el transporte conserva el cuerpo aparte.
    body: body.length > 0 ? body : (response.errorBody ?? ""),
  })
  throw new Error(`LLM request failed: HTTP ${response.status}`)
}

/** Cabeceras comunes del dialecto; la credencial y las de la ruta las agrega el transporte. */
export function requestHeaders(stream: boolean): Record<string, string> {
  return {
    "content-type": "application/json",
    "accept": stream ? "text/event-stream" : "application/json",
  }
}
