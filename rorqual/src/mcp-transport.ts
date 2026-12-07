/**
 * Transportes MCP (M12): stdio por líneas y HTTP con respuestas JSON o SSE.
 *
 * El transporte no conoce MCP: mueve mensajes JSON-RPC. El puerto `McpStdioPort` es la única pieza
 * que un host necesita implementar; el HTTP se apoya en `fetch`, que es API Web. Los dos
 * transportes **fallan cerrado**: un error de lectura termina el flujo de mensajes y el peer cierra
 * la conexión.
 */
import { HarnessError, HarnessErrorCode } from "./errors.ts"
import {
  encodeJsonRpcMessage,
  type JsonRpcMessage,
  type JsonRpcTransport,
  LineFramer,
  readJsonRpcMessage,
} from "./mcp-jsonrpc.ts"

/** Tope de una respuesta HTTP completa antes de parsearla; el resultado de una tool se acota aparte. */
export const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024

/** Configuración de un servidor lanzado como proceso. */
export interface McpStdioConfig {
  readonly kind: "stdio"
  readonly command: string
  readonly args?: readonly string[]
  /** Directorio de trabajo, obligatorio: el harness no lee el del proceso. */
  readonly cwd: string
  /** Variables que se añaden al entorno filtrado del proceso. */
  readonly env?: Readonly<Record<string, string>>
}

/** Configuración de un servidor remoto. */
export interface McpHttpConfig {
  readonly kind: "http"
  /** URL del endpoint; el cliente valida esquema y loopback. */
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
}

export type McpTransportConfig = McpStdioConfig | McpHttpConfig

/** Flujo de un proceso lanzado para un servidor stdio. */
export interface McpProcess {
  /** Escribe bytes en `stdin`; resuelve cuando el flujo los aceptó. */
  write(bytes: Uint8Array): Promise<void>
  /** Lee el siguiente tramo de `stdout`; `null` cuando el flujo se cierra. */
  read(): Promise<Uint8Array | null>
  /** Diagnóstico del servidor; el transporte lo consume y lo acota. */
  readonly stderr: ReadableStream<Uint8Array>
  /** Código de salida; solo resuelve cuando el proceso muere. */
  readonly exited: Promise<number>
  kill(): void
}

/**
 * Puerto de procesos bidireccionales.
 *
 * `env` es el entorno **completo** que el proceso recibe: el transporte ya filtrado el del harness
 * y mezclado el explícito. `signal` mata el proceso al abortarse; un puerto que la ignore deja un
 * proceso vivo que la capacidad no puede recoger.
 */
export interface McpStdioPort {
  spawn(spec: {
    readonly command: string
    readonly args: readonly string[]
    readonly cwd: string
    readonly env: Readonly<Record<string, string>>
    readonly signal: AbortSignal
  }): Promise<McpProcess>
}

export interface StdioTransportOptions {
  readonly config: McpStdioConfig
  readonly port: McpStdioPort
  /** Entorno del proceso que se filtra; sin él, solo el `env` del servidor. */
  readonly environment?: () => Readonly<Record<string, string>>
  readonly maxLineBytes: number
  readonly signal?: AbortSignal
  /** Diagnóstico ya decodificado; el cliente decide si lo registra. */
  readonly onStderr?: (text: string) => void
}

/**
 * Crea el transporte stdio y arranca el proceso.
 *
 * El entorno del hijo se compone del entorno del harness **sin** nombres que parezcan credenciales
 * (`KEY`, `PASSWORD`, `SECRET`, `TOKEN`) ni `RORQUAL_*`, más el `env` explícito. `PATH`, `HOME` y
 * `TMPDIR` se conservan: un servidor como `npx` o `uvx` los necesita, y lo que se lanza es una
 * decisión del operador, no del modelo.
 */
export async function createStdioTransport(
  options: StdioTransportOptions,
): Promise<JsonRpcTransport> {
  const encoder = new TextEncoder()
  // El puerto siempre recibe una señal: sin una externa, la vida del proceso queda atada a
  // `close()`, que mata y espera. Una señal que nunca se aborta es el caso normal de la composición.
  const signal = options.signal ?? new AbortController().signal
  const child = await options.port.spawn({
    command: options.config.command,
    args: [...options.config.args ?? []],
    cwd: options.config.cwd,
    env: childEnvironment(options.environment?.() ?? {}, options.config.env ?? {}),
    signal,
  })
  void drainStderr(child.stderr, options.onStderr)
  return new StdioTransport(child, encoder, options.maxLineBytes, signal)
}

class StdioTransport implements JsonRpcTransport {
  readonly #child: McpProcess
  readonly #encoder: InstanceType<typeof TextEncoder>
  readonly #maxLineBytes: number
  #closed = false
  #messages: AsyncIterable<JsonRpcMessage> | undefined

  constructor(
    child: McpProcess,
    encoder: InstanceType<typeof TextEncoder>,
    maxLineBytes: number,
    signal: AbortSignal | undefined,
  ) {
    this.#child = child
    this.#encoder = encoder
    this.#maxLineBytes = maxLineBytes
    if (signal !== undefined) {
      signal.addEventListener("abort", () => this.#child.kill(), { once: true })
    }
  }

  get messages(): AsyncIterable<JsonRpcMessage> {
    this.#messages ??= this.#read()
    return this.#messages
  }

  async send(message: JsonRpcMessage, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    if (this.#closed) throw closedError()
    await this.#child.write(this.#encoder.encode(`${encodeJsonRpcMessage(message)}\n`))
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#child.kill()
    // Un proceso que ignora la señal no puede bloquear la retirada de la fiber; el plazo se
    // cancela al ganar la carrera para no retener el bucle de eventos.
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2_000)
    })
    try {
      await Promise.race([this.#child.exited.catch(() => 0), timeout])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  async *#read(): AsyncGenerator<JsonRpcMessage> {
    const framer = new LineFramer(this.#maxLineBytes)
    while (!this.#closed) {
      const chunk = await this.#child.read()
      if (chunk === null) break
      for (const line of framer.push(chunk)) yield parseLine(line)
    }
    const tail = framer.end()
    if (tail !== undefined) yield parseLine(tail)
  }
}

/** Construye el entorno completo del hijo a partir del del harness y el explícito. */
export function childEnvironment(
  parent: Readonly<Record<string, string>>,
  explicit: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(parent)) {
    if (name.startsWith("RORQUAL_") || /KEY|PASSWORD|SECRET|TOKEN/i.test(name)) continue
    environment[name] = value
  }
  return { ...environment, ...explicit }
}

function parseLine(line: string): JsonRpcMessage {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "MCP server sent invalid JSON")
  }
  return readJsonRpcMessage(value)
}

async function drainStderr(
  stream: ReadableStream<Uint8Array> | undefined,
  onText: ((text: string) => void) | undefined,
): Promise<void> {
  if (stream === undefined) return
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      if (onText !== undefined && value !== undefined) {
        onText(decoder.decode(value, { stream: true }))
      }
    }
  } catch {
    // El diagnóstico de un proceso que se cierra no es un fallo de la conexión.
  } finally {
    reader.releaseLock()
  }
}

export interface HttpTransportOptions {
  readonly config: McpHttpConfig
  /** `fetch` que se usa; por defecto el global. Se inyecta en las pruebas. */
  readonly fetch?: typeof fetch
  readonly maxResponseBytes?: number
  readonly signal?: AbortSignal
}

/**
 * Crea el transporte HTTP.
 *
 * `send` resuelve cuando la respuesta llegó (o cuando el servidor aceptó una notificación) y
 * consume el cuerpo en segundo plano para no bloquear el peer: una respuesta SSE puede seguir
 * emitiendo después del primer mensaje. El `signal` de la petición aborta el `fetch` y el cuerpo.
 */
export function createHttpTransport(options: HttpTransportOptions): JsonRpcTransport {
  const fetchImpl = options.fetch ?? globalThis.fetch
  if (typeof fetchImpl !== "function") {
    throw new HarnessError(
      HarnessErrorCode.NOT_IMPLEMENTED,
      "MCP over HTTP requires a fetch implementation",
    )
  }
  return new HttpTransport(
    options.config,
    fetchImpl,
    options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    options.signal,
  )
}

class HttpTransport implements JsonRpcTransport {
  readonly #config: McpHttpConfig
  readonly #fetch: typeof fetch
  readonly #maxResponseBytes: number
  readonly #queue = new MessageQueue()
  #sessionId: string | undefined
  #closed = false

  constructor(
    config: McpHttpConfig,
    fetchImpl: typeof fetch,
    maxResponseBytes: number,
    signal: AbortSignal | undefined,
  ) {
    this.#config = config
    this.#fetch = fetchImpl
    this.#maxResponseBytes = maxResponseBytes
    if (signal !== undefined) {
      signal.addEventListener("abort", () => {
        this.#closed = true
        this.#queue.close()
      }, { once: true })
    }
  }

  get messages(): AsyncIterable<JsonRpcMessage> {
    return this.#queue
  }

  async send(message: JsonRpcMessage, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    if (this.#closed) throw closedError()
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(this.#config.headers ?? {})) {
      headers[name.toLowerCase()] = value
    }
    headers["content-type"] = "application/json"
    headers["accept"] = "application/json, text/event-stream"
    if (this.#sessionId !== undefined) headers["mcp-session-id"] = this.#sessionId

    const response = await this.#fetch(this.#config.url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      redirect: "manual",
      ...(signal === undefined ? {} : { signal }),
    })
    this.#readSession(response)
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined)
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `MCP HTTP endpoint redirected with status ${response.status}`,
      )
    }
    if (!response.ok) {
      const detail = await readPreview(response, 2_048)
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `MCP HTTP request failed with status ${response.status}: ${detail}`,
      )
    }

    if (!Object.hasOwn(message, "id")) {
      // Una notificación no espera cuerpo; 202/204 son las respuestas normales.
      await response.body?.cancel().catch(() => undefined)
      return
    }
    if (response.status === 202) {
      // El servidor aceptó la petición pero responderá por el canal de servidor a cliente, que M12
      // no abre: la petición acabará en plazo. Es un límite declarado, no un cuelgue silencioso.
      await response.body?.cancel().catch(() => undefined)
      return
    }
    void this.#consume(response)
  }

  close(): Promise<void> {
    this.#closed = true
    this.#queue.close()
    return Promise.resolve()
  }

  #readSession(response: Response): void {
    const sessionId = response.headers.get("mcp-session-id")
    if (sessionId !== null && sessionId.length > 0) this.#sessionId = sessionId
  }

  async #consume(response: Response): Promise<void> {
    try {
      const contentType = response.headers.get("content-type") ?? ""
      if (contentType.includes("text/event-stream")) {
        await readSse(response, this.#maxResponseBytes, (message) => this.#queue.push(message))
      } else {
        const text = await readText(response, this.#maxResponseBytes)
        const value: unknown = JSON.parse(text)
        if (Array.isArray(value)) {
          for (const item of value) this.#queue.push(readJsonRpcMessage(item))
        } else {
          this.#queue.push(readJsonRpcMessage(value))
        }
      }
    } catch (error) {
      this.#queue.fail(asError(error))
    }
  }
}

/** Cola acotada que el cuerpo HTTP llena sin bloquear al consumidor. */
class MessageQueue implements AsyncIterable<JsonRpcMessage> {
  readonly #items: JsonRpcMessage[] = []
  readonly #waiters: Array<{
    readonly resolve: (result: IteratorResult<JsonRpcMessage>) => void
    readonly reject: (error: Error) => void
  }> = []
  #closed = false
  #error: Error | undefined

  push(message: JsonRpcMessage): void {
    if (this.#closed) return
    const waiter = this.#waiters.shift()
    if (waiter !== undefined) {
      waiter.resolve({ value: message, done: false })
      return
    }
    this.#items.push(message)
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const waiter of this.#waiters.splice(0)) {
      waiter.resolve({ value: undefined, done: true })
    }
  }

  fail(error: Error): void {
    if (this.#closed) return
    this.#error = error
    this.#closed = true
    for (const waiter of this.#waiters.splice(0)) waiter.reject(error)
  }

  [Symbol.asyncIterator](): AsyncIterator<JsonRpcMessage> {
    return {
      next: () => {
        const item = this.#items.shift()
        if (item !== undefined) return Promise.resolve({ value: item, done: false })
        if (this.#error !== undefined) return Promise.reject(this.#error)
        if (this.#closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise<IteratorResult<JsonRpcMessage>>((resolve, reject) =>
          this.#waiters.push({ resolve, reject })
        )
      },
      return: () => {
        this.close()
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
}

async function readSse(
  response: Response,
  maxBytes: number,
  onMessage: (message: JsonRpcMessage) => void,
): Promise<void> {
  if (response.body === null) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "MCP SSE body is empty")
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let bytes = 0
  let data: string[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > maxBytes) {
        throw new HarnessError(HarnessErrorCode.TOO_LARGE, `MCP SSE body exceeds ${maxBytes} bytes`)
      }
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf("\n")
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "")
        buffer = buffer.slice(newline + 1)
        dispatchSseLine(line, data, onMessage, () => data = [])
        newline = buffer.indexOf("\n")
      }
    }
    buffer += decoder.decode()
    // Un cuerpo que terminó a mitad de evento entrega lo acumulado: el servidor pudo cerrar sin
    // la línea en blanco final, y perder el mensaje convertiría una respuesta correcta en un plazo.
    if (buffer.length > 0) {
      dispatchSseLine(buffer.replace(/\r$/, ""), data, onMessage, () => data = [])
    }
    if (data.length > 0) parseData(data, onMessage)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function dispatchSseLine(
  line: string,
  data: string[],
  onMessage: (message: JsonRpcMessage) => void,
  reset: () => void,
): void {
  if (line.length === 0) {
    if (data.length > 0) parseData(data, onMessage)
    reset()
    return
  }
  if (!line.startsWith("data:")) return
  data.push(line.slice("data:".length).trimStart())
}

function parseData(data: readonly string[], onMessage: (message: JsonRpcMessage) => void): void {
  const text = data.join("\n")
  if (text.length === 0) return
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "MCP SSE data is not valid JSON")
  }
  onMessage(readJsonRpcMessage(value))
}

async function readText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) return ""
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > maxBytes) {
        throw new HarnessError(HarnessErrorCode.TOO_LARGE, `MCP body exceeds ${maxBytes} bytes`)
      }
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

async function readPreview(response: Response, limit: number): Promise<string> {
  try {
    const text = await response.text()
    return text.length <= limit ? text : `${text.slice(0, limit)}…`
  } catch {
    return "(body unavailable)"
  }
}

function closedError(): HarnessError {
  return new HarnessError(HarnessErrorCode.CONFLICT, "MCP transport is closed")
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}
