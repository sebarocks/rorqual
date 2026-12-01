/**
 * Conexión JSON-RPC de ACP sobre un flujo de líneas (M21).
 *
 * Es el **lado servidor** del protocolo: atiende peticiones del editor, emite notificaciones y abre
 * peticiones propias —`session/request_permission` es la única—, correlaciona ids y cierra de forma
 * ordenada. El framing es el mismo que usa MCP por líneas
 * ([`mcp-jsonrpc.ts`](../mcp-jsonrpc.ts#L146)), pero `JsonRpcPeer` no sirve: está escrito del lado
 * cliente y responde `-32601` a toda petición entrante.
 *
 * La conexión no conoce ACP más allá de los códigos de error: qué significa un método lo decide
 * quien despacha ([`server.ts`](./server.ts)).
 */
import { HarnessError } from "../errors.ts"
import { JSON_RPC_VERSION } from "../mcp-jsonrpc.ts"
import {
  ACP_AUTH_REQUIRED,
  ACP_RESOURCE_NOT_FOUND,
  type AcpRequestId,
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_INVALID_REQUEST,
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
} from "./protocol.ts"

/** Petición que la conexión entrega a quien despacha. */
export interface AcpIncomingRequest {
  /** Id de la petición del cliente; `$ /cancel_request` la nombra por él. */
  readonly requestId: AcpRequestId
  readonly method: string
  readonly params: unknown
  /** Se aborta con `$ /cancel_request`, con `session/cancel` o al cerrar la conexión. */
  readonly signal: AbortSignal
}

/** Despacho de los métodos del protocolo; los errores que lance viajan como error JSON-RPC. */
export interface AcpDispatcher {
  /** Atiende una petición y devuelve su `result`. */
  request(request: AcpIncomingRequest): Promise<unknown> | unknown
  /** Atiende una notificación (no lleva respuesta). */
  notification(method: string, params: unknown): void
}

/**
 * Error que la conexión serializa con un código JSON-RPC concreto.
 *
 * Un `HarnessError` del store también se serializa, pero con el código que le toque por su clase;
 * `AcpError` es para lo que solo tiene sentido en el protocolo —sesión desconocida, parámetro
 * inválido, método no soportado—.
 */
export class AcpError extends Error {
  readonly code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = "AcpError"
    this.code = code
  }
}

/** Error que cierra la conexión solo después de escribir su respuesta JSON-RPC. */
export class AcpFatalError extends AcpError {}

export interface AcpConnectionOptions {
  /** Escritura de una línea completa: el canal de frames del modo. */
  readonly output: (line: string) => void
  readonly dispatcher: AcpDispatcher
  /** Avisos que no son protocolo (una respuesta tardía descartada, un error de observador). */
  readonly diagnostics?: (line: string) => void
  /** Interrumpe la lectura después de responder a un error fatal. */
  readonly onFatal?: (error: AcpFatalError) => void
  /**
   * Tope de una línea entrante, en bytes UTF-8.
   *
   * `StdinPort` entrega líneas ya partidas y sin tope, así que la cota se aplica aquí **antes** de
   * interpretar el mensaje: una línea mayor no se acumula, cierra la conexión con `-32700`.
   */
  readonly maxLineBytes?: number
}

/** Una petición saliente esperando respuesta. */
interface PendingOutgoing {
  resolve(value: unknown): void
  reject(error: Error): void
  cleanup(): void
}

const DEFAULT_MAX_LINE_BYTES = 1024 * 1024

/** Notificación con la que un lado cancela una petición concreta del otro. */
const CANCEL_REQUEST = "$/cancel_request"

/** Bytes que ocupa una cadena en UTF-8, sin asignar un búfer para el caso común. */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

export class AcpConnection {
  readonly #output: (line: string) => void
  readonly #dispatcher: AcpDispatcher
  readonly #diagnostics: (line: string) => void
  readonly #maxLineBytes: number
  readonly #onFatal: (error: AcpFatalError) => void
  #fatal: AcpFatalError | undefined
  /** Peticiones entrantes en vuelo, por id: `$ /cancel_request` las aborta. */
  readonly #incoming = new Map<AcpRequestId, AbortController>()
  /** Peticiones salientes en vuelo, por id. */
  readonly #outgoing = new Map<AcpRequestId, PendingOutgoing>()
  /** Respuestas en vuelo: el cierre espera a que se escriban. */
  readonly #answers = new Set<Promise<void>>()
  /** Ids salientes ya abandonados: una respuesta tardía se descarta en vez de ser un error. */
  readonly #late = new Set<AcpRequestId>()
  #nextId = 1
  #closed = false

  constructor(options: AcpConnectionOptions) {
    this.#output = options.output
    this.#dispatcher = options.dispatcher
    this.#diagnostics = options.diagnostics ?? (() => {})
    this.#onFatal = options.onFatal ?? (() => {})
    this.#maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES
  }

  get closed(): boolean {
    return this.#closed
  }

  /**
   * Lee líneas hasta el final del flujo y despacha cada mensaje.
   *
   * Una línea ilegible no tumba la conexión: se responde `-32700` si se puede correlacionar el id y
   * se sigue leyendo. Una línea por encima del tope sí la cierra: aceptarla obligaría a reservar
   * memoria sin límite por un mensaje que nunca se va a interpretar.
   */
  async run(lines: AsyncIterable<string>): Promise<void> {
    try {
      for await (const line of lines) {
        if (this.#closed) break
        if (line.length === 0) continue
        this.#accept(line)
      }
    } catch (error) {
      // Un puerto puede rechazar la lectura al abortarla; prevalece el error fatal ya respondido.
      if (this.#fatal === undefined) throw error
    } finally {
      // Un cliente puede cerrar la entrada con una petición todavía en vuelo —un editor que sale a
      // mitad de turno, o una prueba que escribe dos líneas y cierra—: la respuesta se escribe antes
      // de cerrar, porque cerrar primero la descartaría sin dejar rastro.
      await this.#drain()
      this.close()
    }
    if (this.#fatal !== undefined) throw this.#fatal
  }

  /** Espera a que las respuestas en vuelo se hayan escrito. */
  async #drain(): Promise<void> {
    while (this.#answers.size > 0) {
      await Promise.allSettled([...this.#answers])
    }
  }

  /** Emite una notificación. Devuelve `false` si la conexión ya está cerrada. */
  notify(method: string, params: unknown): boolean {
    if (this.#closed) return false
    this.#send({ jsonrpc: JSON_RPC_VERSION, method, params })
    return true
  }

  /**
   * Abre una petición al cliente y espera su respuesta.
   *
   * La señal del llamador abandona la petición: el id queda marcado como tardío y la respuesta que
   * llegue después se descarta. El cliente que responde a una petición abandonada no es un error de
   * protocolo, es un desenlace que llegó tarde.
   */
  async request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.#closed) throw new AcpError(JSON_RPC_INTERNAL_ERROR, "the connection is closed")
    signal?.throwIfAborted()
    const id = this.#nextId++
    return await new Promise<unknown>((resolve, reject) => {
      const onAbort = (): void => {
        this.#abandon(id)
        reject(new AcpError(JSON_RPC_INTERNAL_ERROR, `${method} was abandoned`))
      }
      const cleanup = (): void => signal?.removeEventListener("abort", onAbort)
      signal?.addEventListener("abort", onAbort, { once: true })
      this.#outgoing.set(id, { resolve, reject, cleanup })
      this.#send({ jsonrpc: JSON_RPC_VERSION, id, method, params })
    })
  }

  /** Cierra la conexión: rechaza lo saliente y aborta lo entrante. Idempotente. */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const [, pending] of this.#outgoing) {
      pending.cleanup()
      pending.reject(new AcpError(JSON_RPC_INTERNAL_ERROR, "the connection was closed"))
    }
    this.#outgoing.clear()
    for (const [, controller] of this.#incoming) controller.abort()
    this.#incoming.clear()
  }

  /** Interpreta y despacha una línea. */
  #accept(line: string): void {
    if (byteLength(line) > this.#maxLineBytes) {
      this.#diagnostics(`acp: message over ${this.#maxLineBytes} bytes, closing`)
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: null,
        error: {
          code: JSON_RPC_PARSE_ERROR,
          message: `Message exceeds ${this.#maxLineBytes} bytes`,
        },
      })
      this.close()
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: null,
        error: { code: JSON_RPC_PARSE_ERROR, message: "Invalid JSON" },
      })
      return
    }
    if (!isRecord(parsed)) {
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: null,
        error: { code: JSON_RPC_INVALID_REQUEST, message: "Invalid JSON-RPC message" },
      })
      return
    }
    if (Object.hasOwn(parsed, "method")) {
      this.#acceptRequest(parsed)
      return
    }
    this.#acceptResponse(parsed)
  }

  #acceptRequest(message: Record<string, unknown>): void {
    const method = message.method
    if (typeof method !== "string" || method.length === 0) {
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: readIdOrNull(message),
        error: { code: JSON_RPC_INVALID_REQUEST, message: "Missing method" },
      })
      return
    }
    const params = message.params
    if (!Object.hasOwn(message, "id")) {
      // `$ /cancel_request` es del protocolo, no de la aplicación: la conexión aborta la petición
      // nombrada y además lo notifica, para que quien la atiende cancele el trabajo que la sostiene.
      if (method === CANCEL_REQUEST) this.#abortRequest(params)
      try {
        this.#dispatcher.notification(method, params)
      } catch (error) {
        // Una notificación no lleva respuesta: el fallo se informa y la conexión sigue.
        this.#diagnostics(`acp: ${method} failed: ${describe(error)}`)
      }
      return
    }
    const id = readIdOrNull(message)
    if (id === null) {
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: null,
        error: { code: JSON_RPC_INVALID_REQUEST, message: "Invalid request id" },
      })
      return
    }
    const controller = new AbortController()
    this.#incoming.set(id, controller)
    const answer = this.#answer(id, method, params, controller.signal)
    this.#answers.add(answer)
    void answer.finally(() => this.#answers.delete(answer))
  }

  async #answer(
    id: AcpRequestId,
    method: string,
    params: unknown,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const result = await this.#dispatcher.request({ requestId: id, method, params, signal })
      if (this.#closed) return
      this.#send({ jsonrpc: JSON_RPC_VERSION, id, result: result ?? {} })
    } catch (error) {
      if (this.#closed) return
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id,
        error: { code: errorCode(error), message: describe(error) },
      })
      if (error instanceof AcpFatalError) {
        this.#fatal = error
        this.close()
        this.#onFatal(error)
      }
    } finally {
      this.#incoming.delete(id)
    }
  }

  #acceptResponse(message: Record<string, unknown>): void {
    const id = readIdOrNull(message)
    if (id === null) {
      this.#send({
        jsonrpc: JSON_RPC_VERSION,
        id: null,
        error: { code: JSON_RPC_INVALID_REQUEST, message: "Response without an id" },
      })
      return
    }
    const pending = this.#outgoing.get(id)
    if (pending === undefined) {
      if (this.#late.delete(id)) return
      this.#diagnostics(`acp: response to unknown request id ${String(id)}, discarded`)
      return
    }
    this.#outgoing.delete(id)
    pending.cleanup()
    if (Object.hasOwn(message, "error")) {
      const failure = message.error
      pending.reject(
        isRecord(failure) && typeof failure.message === "string"
          ? new AcpError(
            typeof failure.code === "number" ? failure.code : JSON_RPC_INTERNAL_ERROR,
            failure.message,
          )
          : new AcpError(JSON_RPC_INTERNAL_ERROR, "malformed error response"),
      )
      return
    }
    pending.resolve(message.result)
  }

  /** Aborta la petición entrante nombrada por `$ /cancel_request`. */
  #abortRequest(params: unknown): void {
    if (!isRecord(params)) return
    const id = readIdOrNull({ id: params.requestId })
    if (id === null) return
    this.#incoming.get(id)?.abort()
  }

  /** Abandona una petición saliente: su respuesta, si llega, se descarta. */
  #abandon(id: AcpRequestId): void {
    const pending = this.#outgoing.get(id)
    if (pending === undefined) return
    this.#outgoing.delete(id)
    pending.cleanup()
    this.#late.add(id)
    // El conjunto de tardíos no crece sin límite: el más antiguo deja de reconocerse.
    if (this.#late.size > 1024) {
      const oldest = this.#late.values().next()
      if (!oldest.done) this.#late.delete(oldest.value)
    }
  }

  #send(message: unknown): void {
    this.#output(JSON.stringify(message))
  }
}

/** Código JSON-RPC de un error: el de `AcpError`, el que toque por clase o interno. */
function errorCode(error: unknown): number {
  if (error instanceof AcpError) return error.code
  if (error instanceof HarnessError) {
    switch (error.code) {
      case "not_found":
        return ACP_RESOURCE_NOT_FOUND
      case "invalid_input":
      case "outside_roots":
      case "too_large":
      case "payload_too_large":
        return JSON_RPC_INVALID_PARAMS
      case "conflict":
      case "permission_denied":
      case "not_implemented":
      case "unsupported_format":
      case "unsupported_scope":
        return JSON_RPC_INVALID_REQUEST
      case "timeout":
      case "request_timeout":
        return JSON_RPC_INTERNAL_ERROR
      case "unauthorized":
        return ACP_AUTH_REQUIRED
      case "too_many_streams":
      case "rate_limited":
        return JSON_RPC_INTERNAL_ERROR
    }
  }
  return JSON_RPC_INTERNAL_ERROR
}

/** Método no soportado: el cliente lo ve como capacidad ausente. */
export function methodNotFound(method: string): AcpError {
  return new AcpError(JSON_RPC_METHOD_NOT_FOUND, `Method not found: ${method}`)
}

function readIdOrNull(message: Record<string, unknown>): AcpRequestId | null {
  const id = message.id
  if (typeof id === "number" && Number.isFinite(id)) return id
  if (typeof id === "string" && id.length > 0) return id
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
