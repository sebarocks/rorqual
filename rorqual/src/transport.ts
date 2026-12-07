/**
 * Transporte HTTP del kernel (M0b; D280).
 *
 * Es el único camino de red de la capa de modelo y su propiedad central es la guarda de origen: una
 * URL que no comparta origen con el `baseUrl` de la ruta —ni con los orígenes auxiliares que la ruta
 * declara— no sale. Encima, inyecta la credencial resuelta por referencia, aplica timeout y abort,
 * entrega frames y **no reintenta**: el reintento es una capacidad aparte (P56).
 *
 * El transporte no conoce proveedores ni protocolos: recibe la ruta, la URL y el framing, y no
 * interpreta el cuerpo. Por eso un dialecto de terceros puede traducir y parsear sin poder
 * exfiltrar el transcript ni leer la clave.
 *
 * `aws-eventstream` queda para Bedrock (M4/P50); M0b cubre `sse`, `ndjson` y `json`.
 */
import type { Component } from "@rorqual/stroma"
import type {
  CredentialRef,
  CredentialResolver,
  LlmTransport,
  RoutePreset,
  TransportFrame,
  TransportFraming,
  TransportRequest,
  TransportResponse,
} from "./contracts.ts"
import { HarnessError } from "./errors.ts"

/** Resultado de una lectura de `ReadableStream`, tipado igual en Deno y Node. */
type StreamReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>

/** Una línea de auditoría por petición: ruta, origen, modelo y estado; nunca el cuerpo (D280). */
export interface TransportAudit {
  readonly route: string
  readonly origin: string
  readonly model?: string
  readonly status: number | "error"
}

export interface TransportOptions {
  /** Implementación de `fetch` que aporta el host; el kernel no la asume. */
  readonly fetch: typeof globalThis.fetch
  /** Resuelve la credencial por referencia; sin resolvedor, una ruta con credencial falla. */
  readonly credential?: CredentialResolver
  /** Sumidero de la línea de auditoría. Sin él, la petición no deja rastro. */
  readonly audit?: (line: TransportAudit) => void
  /** Plazo por defecto en milisegundos; la ruta y la petición pueden acortarlo o alargarlo. */
  readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 60_000

/**
 * Construye el transporte.
 *
 * `origin` se calcula de la URL y se compara con el `baseUrl` de la ruta y con `request.origins`.
 * La comparación es de origen —esquema, host y puerto—, no de prefijo: `https://api.openai.com` y
 * `https://api.openai.com.evil` no comparten origen.
 */
export function llmTransport(options: TransportOptions): LlmTransport {
  if (typeof options.fetch !== "function") {
    throw new TypeError("llmTransport requires a fetch implementation")
  }
  const defaultTimeout = positiveTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, "timeoutMs")
  return {
    async send(request: TransportRequest): Promise<TransportResponse> {
      const url = parseUrl(request.url)
      checkOrigin(url, request)
      const timeoutMs = positiveTimeout(
        request.timeoutMs ?? request.route.defaults?.timeoutMs ?? defaultTimeout,
        "timeoutMs",
      )
      const signal = combineSignals(request.signal, timeoutMs)
      const headers = await requestHeaders(request, options)
      const origin = url.origin
      const audit = (status: number | "error") =>
        options.audit?.({
          route: request.route.id,
          origin,
          ...(request.model === undefined ? {} : { model: request.model.model }),
          status,
        })

      let response: Response
      try {
        response = await options.fetch(url.href, {
          method: request.method ?? "POST",
          headers,
          ...(request.body === undefined
            ? {}
            : { body: request.body as NonNullable<RequestInit["body"]> }),
          signal,
          // El transporte no sigue redirecciones a otro origen: un 302 a otro host se leería como
          // una respuesta del proveedor y rompería la guarda de origen.
          redirect: "manual",
        })
      } catch (error) {
        audit("error")
        throw translateAbort(error, signal, timeoutMs)
      }
      audit(response.status)
      // Un error puede venir con framing SSE y sin frames: se lee su cuerpo aparte para el
      // observador del despliegue. El clon evita consumir el cuerpo que el dialecto todavía lee.
      const errorBody = response.status < 200 || response.status >= 300
        ? await readErrorBody(response.clone()).catch(() => undefined)
        : undefined
      const result: TransportResponse = {
        status: response.status,
        headers: Object.fromEntries(response.headers.entries()),
        frames: () => framesOf(response, request.framing, signal, timeoutMs),
        ...(errorBody === undefined || errorBody.length === 0 ? {} : { errorBody }),
      }
      return result
    },
  }
}

/** Cuerpo de un error, acotado: no se deja que un proveedor vuelque un cuerpo enorme en el log. */
async function readErrorBody(response: Response): Promise<string> {
  const body = response.body
  if (body === null) return ""
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0
  try {
    while (bytes < 8_192) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return text.slice(0, 8_192)
}

/** Componente que publica `llm.transport`; los plugins lo consumen y nunca usan `fetch`. */
export function transportComponent(options: TransportOptions): Component {
  const transport = llmTransport(options)
  return {
    inject: [],
    provide: ["llm.transport"],
    apply: async function* (ctx) {
      yield ctx.provide("llm.transport", transport)
    },
  }
}

/** Proveedor directo del transporte, para hosts y pruebas. */
export function transportProvider(transport: LlmTransport): Component {
  return {
    inject: [],
    provide: ["llm.transport"],
    apply: async function* (ctx) {
      yield ctx.provide("llm.transport", transport)
    },
  }
}

function parseUrl(value: string): URL {
  try {
    return new URL(value)
  } catch {
    throw new HarnessError("invalid_input", `invalid transport URL: "${value}"`)
  }
}

/**
 * Exige que la URL comparta origen con la ruta.
 *
 * Sin `baseUrl` la ruta no tiene origen declarado y la petición se rechaza: no hay forma de acotar
 * a dónde sale. Los orígenes auxiliares existen para proveedores con hosts de datos distintos.
 */
function checkOrigin(url: URL, request: TransportRequest): void {
  const declared = new Set<string>()
  if (request.route.baseUrl !== undefined) declared.add(parseUrl(request.route.baseUrl).origin)
  for (const origin of request.origins ?? []) declared.add(parseUrl(origin).origin)
  if (declared.size === 0) {
    throw new HarnessError(
      "invalid_input",
      `route "${request.route.id}" declares no base URL; refusing "${url.href}"`,
    )
  }
  if (!declared.has(url.origin)) {
    throw new HarnessError(
      "invalid_input",
      `transport refused "${url.origin}": route "${request.route.id}" only allows ${
        [...declared].join(", ")
      }`,
    )
  }
}

async function requestHeaders(
  request: TransportRequest,
  options: TransportOptions,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...request.route.headers, ...request.headers }
  const credential = await resolveCredential(request.route.credential, options.credential)
  if (credential !== undefined) {
    const header = request.route.auth?.header ?? "authorization"
    const scheme = request.route.auth?.scheme ?? "bearer"
    // La credencial se escribe al final: un header del dialecto no puede pisarla.
    headers[header] = scheme === "bearer" ? `Bearer ${credential}` : credential
  }
  return headers
}

/**
 * Resuelve la credencial por referencia.
 *
 * El resolvedor es del host —en M0c combina almacén, archivo y entorno—; el transporte solo sabe
 * que una ruta que declara credencial no puede salir sin ella. El mensaje nombra el almacén y todas
 * las variables probadas para que el operador sepa qué configurar, nunca el valor (D278).
 */
async function resolveCredential(
  ref: CredentialRef | undefined,
  resolver: CredentialResolver | undefined,
): Promise<string | undefined> {
  if (ref === undefined) return undefined
  const value = resolver === undefined ? undefined : await resolver(ref)
  if (value === undefined || value.trim().length === 0) {
    const sources: string[] = []
    if (ref.store !== undefined) sources.push(`store "${ref.store}"`)
    if (ref.file !== undefined) sources.push(`file "${ref.file.path}"`)
    for (const name of ref.env ?? []) sources.push(`$${name}`)
    throw new HarnessError(
      "missing_credential",
      `missing credential for this route: tried ${
        sources.length === 0 ? "nothing" : sources.join(", ")
      }`,
    )
  }
  return value
}

/** Combina la señal del consumidor con el plazo. */
function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

/** Distingue el plazo agotado de un abort del consumidor y no inventa un código para el abort. */
function translateAbort(error: unknown, signal: AbortSignal, timeoutMs: number): unknown {
  if (signal.aborted && signal.reason instanceof Error && signal.reason.name === "TimeoutError") {
    return new HarnessError("timeout", `the model request exceeded ${timeoutMs} ms`)
  }
  if (signal.aborted) return signal.reason ?? error
  return error
}

async function* framesOf(
  response: Response,
  framing: TransportFraming,
  signal: AbortSignal,
  timeoutMs: number,
): AsyncIterable<TransportFrame> {
  if (framing === "json") {
    let text: string
    try {
      text = await response.text()
    } catch (error) {
      throw translateAbort(error, signal, timeoutMs)
    }
    if (text.length > 0) yield { data: text }
    return
  }
  const body = response.body
  if (body === null) return
  const reader = body.getReader()
  try {
    if (framing === "sse") {
      yield* sseFrames(reader, signal, timeoutMs)
    } else {
      yield* ndjsonFrames(reader, signal, timeoutMs)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** Lector de un frame de SSE: campos `event`, `id` y `data`, comentarios ignorados. */
async function* sseFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  timeoutMs: number,
): AsyncIterable<TransportFrame> {
  const decoder = new TextDecoder()
  let buffer = ""
  let event: string | undefined
  let id: string | undefined
  let data: string[] = []
  const dispatch = (): TransportFrame | undefined => {
    if (data.length === 0) {
      event = undefined
      id = undefined
      return undefined
    }
    const frame: TransportFrame = {
      data: data.join("\n"),
      ...(event === undefined ? {} : { event }),
      ...(id === undefined ? {} : { id }),
    }
    event = undefined
    id = undefined
    data = []
    return frame
  }

  while (true) {
    let chunk: StreamReadResult
    try {
      chunk = await reader.read()
    } catch (error) {
      throw translateAbort(error, signal, timeoutMs)
    }
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, "\n")
    let newline = buffer.indexOf("\n")
    while (newline !== -1) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.length === 0) {
        const frame = dispatch()
        if (frame !== undefined) yield frame
      } else if (!line.startsWith(":")) {
        const colon = line.indexOf(":")
        const field = colon === -1 ? line : line.slice(0, colon)
        const raw = colon === -1 ? "" : line.slice(colon + 1)
        const value = raw.startsWith(" ") ? raw.slice(1) : raw
        if (field === "event") event = value
        else if (field === "id") id = value
        else if (field === "data") data.push(value)
      }
      newline = buffer.indexOf("\n")
    }
  }
  const frame = dispatch()
  if (frame !== undefined) yield frame
}

/** Lector de NDJSON: una línea, un frame; las líneas vacías se saltan. */
async function* ndjsonFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  timeoutMs: number,
): AsyncIterable<TransportFrame> {
  const decoder = new TextDecoder()
  let buffer = ""
  while (true) {
    let chunk: StreamReadResult
    try {
      chunk = await reader.read()
    } catch (error) {
      throw translateAbort(error, signal, timeoutMs)
    }
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    let newline = buffer.indexOf("\n")
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line.length > 0) yield { data: line }
      newline = buffer.indexOf("\n")
    }
  }
  const tail = buffer.trim()
  if (tail.length > 0) yield { data: tail }
}

function positiveTimeout(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number`)
  }
  return value
}

/** Helper de prueba: una ruta mínima con `baseUrl` para el origen. */
export function testRoute(id: string, baseUrl: string): RoutePreset {
  return { id, dialect: "test", baseUrl }
}
