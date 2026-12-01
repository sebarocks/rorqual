/**
 * Costuras del transporte para `llm-openai` (M1a).
 *
 * El dialecto no hace `fetch`: pide al kernel que envíe y lee frames. Aquí solo se arma la URL
 * —mismo origen que el `baseUrl` de la ruta— y se traduce un estado no exitoso a un error sin el
 * cuerpo crudo, que puede citar credenciales o detalles internos (D70).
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
