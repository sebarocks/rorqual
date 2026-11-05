/**
 * Framing y correlación JSON-RPC 2.0 para el cliente MCP (M12).
 *
 * El transporte MCP por stdio no usa `Content-Length`: cada mensaje es una línea UTF-8 terminada
 * en `\n`. Este módulo posee ese framing, la validación de la forma de un mensaje y el peer que
 * correlaciona peticiones con respuestas. No conoce MCP: `initialize`, `tools/*` y las
 * notificaciones viven en `mcp-client.ts`.
 *
 * El peer **falla cerrado** ante una respuesta inesperada, un mensaje malformado o el cierre del
 * transporte: rechaza todas las peticiones pendientes en vez de dejarlas colgadas. Una respuesta
 * que llega después de un plazo o de una cancelación se descarta a propósito, porque el servidor
 * pudo haberla emitido antes de enterarse de la cancelación.
 */
import { HarnessError, HarnessErrorCode } from "./errors.ts"

/** Versión del protocolo JSON-RPC que habla el cliente. */
export const JSON_RPC_VERSION = "2.0"

/** Códigos de error JSON-RPC que el cliente necesita distinguir. */
export const JSON_RPC_PARSE_ERROR = -32700
export const JSON_RPC_INVALID_REQUEST = -32600
export const JSON_RPC_METHOD_NOT_FOUND = -32601
export const JSON_RPC_INVALID_PARAMS = -32602
export const JSON_RPC_INTERNAL_ERROR = -32603

/** Identificador de una petición o respuesta. MCP permite números y cadenas. */
export type JsonRpcId = number | string

export interface JsonRpcRequest {
  readonly jsonrpc: typeof JSON_RPC_VERSION
  readonly id: JsonRpcId
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcNotification {
  readonly jsonrpc: typeof JSON_RPC_VERSION
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcErrorObject {
  readonly code: number
  readonly message: string
  readonly data?: unknown
}

export interface JsonRpcSuccess {
  readonly jsonrpc: typeof JSON_RPC_VERSION
  readonly id: JsonRpcId
  /** `null` es un resultado válido; por eso la presencia se comprueba con `Object.hasOwn`. */
  readonly result: unknown
}

export interface JsonRpcFailure {
  readonly jsonrpc: typeof JSON_RPC_VERSION
  readonly id: JsonRpcId
  readonly error: JsonRpcErrorObject
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure
export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse

/** Error JSON-RPC devuelto por el servidor; el `code` permite mapearlo a un código del harness. */
export class JsonRpcError extends Error {
  readonly code: number
  readonly data: unknown

  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.name = "JsonRpcError"
    this.code = code
    this.data = data
  }
}

/** Valida la forma de un mensaje ya deserializado. */
export function readJsonRpcMessage(value: unknown): JsonRpcMessage {
  if (!isRecord(value) || value.jsonrpc !== JSON_RPC_VERSION) {
    throw new TypeError('Invalid JSON-RPC message: jsonrpc must be "2.0"')
  }
  if (typeof value.method === "string") {
    if (value.method.length === 0) throw new TypeError("Invalid JSON-RPC message: empty method")
    if (Object.hasOwn(value, "id")) {
      const id = readId(value.id)
      return {
        jsonrpc: JSON_RPC_VERSION,
        id,
        method: value.method,
        ...(value.params === undefined ? {} : { params: value.params }),
      }
    }
    return {
      jsonrpc: JSON_RPC_VERSION,
      method: value.method,
      ...(value.params === undefined ? {} : { params: value.params }),
    }
  }
  if (!Object.hasOwn(value, "id")) {
    throw new TypeError("Invalid JSON-RPC message: a response requires an id")
  }
  const id = readId(value.id)
  if (Object.hasOwn(value, "result")) {
    return { jsonrpc: JSON_RPC_VERSION, id, result: value.result }
  }
  if (Object.hasOwn(value, "error")) {
    const error = value.error
    if (!isRecord(error) || typeof error.code !== "number" || typeof error.message !== "string") {
      throw new TypeError("Invalid JSON-RPC message: malformed error object")
    }
    return {
      jsonrpc: JSON_RPC_VERSION,
      id,
      error: {
        code: error.code,
        message: error.message,
        ...(error.data === undefined ? {} : { data: error.data }),
      },
    }
  }
  throw new TypeError("Invalid JSON-RPC message: response without result or error")
}

/** Serializa un mensaje sin salto final: el transporte decide cuándo añadirlo. */
export function encodeJsonRpcMessage(message: JsonRpcMessage): string {
  return JSON.stringify(message)
}

/** `true` si el mensaje es una respuesta correlacionable. */
export function isJsonRpcResponse(message: JsonRpcMessage): message is JsonRpcResponse {
  return !Object.hasOwn(message, "method")
}

/** `true` si el mensaje es una notificación (sin `id`). */
export function isJsonRpcNotification(message: JsonRpcMessage): message is JsonRpcNotification {
  return Object.hasOwn(message, "method") && !Object.hasOwn(message, "id")
}

/**
 * Divide un flujo de bytes en líneas UTF-8 con un tope por línea.
 *
 * El tope se mide en bytes **antes** de decodificar: un mensaje por encima del presupuesto no se
 * entrega a medias, se rechaza y la conexión se cierra aguas arriba. Una línea vacía se descarta;
 * `\r\n` se acepta como terminador.
 */
export class LineFramer {
  readonly #maxLineBytes: number
  #buffer = new Uint8Array(0)
  readonly #decoder = new TextDecoder()

  constructor(maxLineBytes: number) {
    if (!Number.isInteger(maxLineBytes) || maxLineBytes < 1) {
      throw new RangeError("maxLineBytes must be a positive integer")
    }
    this.#maxLineBytes = maxLineBytes
  }

  /** Añade un tramo y devuelve las líneas completas que contiene. */
  push(chunk: Uint8Array): readonly string[] {
    if (chunk.length === 0) return []
    const combined = new Uint8Array(this.#buffer.length + chunk.length)
    combined.set(this.#buffer, 0)
    combined.set(chunk, this.#buffer.length)
    const lines: string[] = []
    let start = 0
    for (let index = 0; index < combined.length; index++) {
      if (combined[index] !== 0x0a) continue
      let end = index
      if (end > start && combined[end - 1] === 0x0d) end--
      const line = combined.subarray(start, end)
      this.#check(line.length)
      const text = this.#decoder.decode(line)
      if (text.length > 0) lines.push(text)
      start = index + 1
    }
    this.#buffer = combined.slice(start)
    this.#check(this.#buffer.length)
    return lines
  }

  /** Devuelve la última línea si el flujo terminó sin salto final. */
  end(): string | undefined {
    if (this.#buffer.length === 0) return undefined
    this.#check(this.#buffer.length)
    const text = this.#decoder.decode(this.#buffer)
    this.#buffer = new Uint8Array(0)
    return text.length > 0 ? text : undefined
  }

  #check(bytes: number): void {
    if (bytes <= this.#maxLineBytes) return
    throw new HarnessError(
      HarnessErrorCode.TOO_LARGE,
      `JSON-RPC line exceeds ${this.#maxLineBytes} bytes`,
    )
  }
}

/**
 * Transporte de mensajes JSON-RPC.
 *
 * `send` entrega un mensaje y resuelve cuando el transporte lo aceptó; `messages` es el flujo de
 * entrada y `close` lo termina. Un transporte HTTP implementa `messages` como una cola que llena
 * cada respuesta; uno stdio, como un generador sobre el proceso.
 */
export interface JsonRpcTransport {
  send(message: JsonRpcMessage, signal?: AbortSignal): Promise<void>
  readonly messages: AsyncIterable<JsonRpcMessage>
  close(): Promise<void>
}

export interface JsonRpcPeerOptions {
  /** Notificación del servidor que el cliente quiera interpretar (`tools/list_changed`, …). */
  readonly onNotification?: (message: JsonRpcNotification) => void
  /** Se invoca una sola vez al cerrar, con el error que lo provocó si no fue una retirada. */
  readonly onClose?: (error?: Error) => void
}

interface Pending {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly cleanup: () => void
}

/**
 * Peer JSON-RPC sobre un transporte.
 *
 * No implementa política de MCP: solo correlaciona `id`, aplica plazos y cancelación, responde a
 * las peticiones del servidor que no declara (`-32601`, salvo `ping`) y cierra de forma ordenada.
 */
export class JsonRpcPeer {
  readonly #transport: JsonRpcTransport
  readonly #onNotification: ((message: JsonRpcNotification) => void) | undefined
  readonly #onClose: ((error?: Error) => void) | undefined
  readonly #pending = new Map<JsonRpcId, Pending>()
  /** Ids cancelados o vencidos: una respuesta tardía se descarta en vez de ser un error. */
  readonly #late = new Set<JsonRpcId>()
  #nextId = 1
  #closed = false
  #closeError: Error | undefined
  #started = false
  #loop: Promise<void> | undefined

  constructor(transport: JsonRpcTransport, options: JsonRpcPeerOptions = {}) {
    this.#transport = transport
    this.#onNotification = options.onNotification
    this.#onClose = options.onClose
  }

  get closed(): boolean {
    return this.#closed
  }

  /** Arranca el bucle de lectura. Idempotente. */
  start(): void {
    if (this.#started) return
    this.#started = true
    this.#loop = this.#readLoop()
  }

  /** Envía una petición y espera su respuesta. */
  async request(
    method: string,
    params: unknown,
    options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<unknown> {
    options.signal?.throwIfAborted()
    if (this.#closed) throw this.#connectionError()
    const timeoutMs = options.timeoutMs
    if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1)) {
      throw new RangeError("timeoutMs must be a positive integer")
    }
    const id = this.#nextId++
    const controller = new AbortController()
    let timedOut = false
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onExternalAbort = (): void => controller.abort()
    options.signal?.addEventListener("abort", onExternalAbort, { once: true })

    const promise = new Promise<unknown>((resolve, reject) => {
      // `onInternalAbort` se referencia desde `cleanup` antes de su asignación; la indirección
      // evita el uso antes de la declaración sin cambiar el orden real de los listeners.
      let onInternalAbort: () => void = () => {}
      const cleanup = (): void => {
        if (timer !== undefined) clearTimeout(timer)
        options.signal?.removeEventListener("abort", onExternalAbort)
        controller.signal.removeEventListener("abort", onInternalAbort)
      }
      const pending: Pending = {
        resolve: (value) => {
          this.#pending.delete(id)
          cleanup()
          resolve(value)
        },
        reject: (error) => {
          this.#pending.delete(id)
          cleanup()
          reject(error)
        },
        cleanup,
      }
      onInternalAbort = (): void => {
        // La señal interna cubre el plazo y la cancelación externa; el motivo se distingue por la
        // bandera y el estado de la señal externa.
        const error = timedOut
          ? new HarnessError(
            HarnessErrorCode.TIMEOUT,
            `MCP request timed out after ${timeoutMs} ms: ${method}`,
          )
          : new HarnessError(HarnessErrorCode.CONFLICT, `MCP request aborted: ${method}`)
        this.#rememberLate(id)
        this.#pending.delete(id)
        cleanup()
        reject(error)
        void this.notify("notifications/cancelled", {
          requestId: id,
          reason: error.message,
        }).catch(() => undefined)
      }
      controller.signal.addEventListener("abort", onInternalAbort, { once: true })
      this.#pending.set(id, pending)
    })

    // No se espera al envío: en HTTP el `POST` puede tardar más que el plazo y la petición debe
    // vencer igualmente. Un fallo del envío rechaza la entrada pendiente; si ya se venció, el
    // rechazo ya ocurrió y este manejador no encuentra nada que hacer.
    void this.#transport.send(
      { jsonrpc: JSON_RPC_VERSION, id, method, ...(params === undefined ? {} : { params }) },
      controller.signal,
    ).catch((error: unknown) => {
      if (!this.#pending.has(id)) return
      this.#pending.get(id)?.reject(asError(error))
      this.#pending.delete(id)
      this.#late.add(id)
    })
    return await promise
  }

  /** Envía una notificación: no espera respuesta y no ocupa un `id`. */
  async notify(method: string, params?: unknown): Promise<void> {
    if (this.#closed) throw this.#connectionError()
    await this.#transport.send({
      jsonrpc: JSON_RPC_VERSION,
      method,
      ...(params === undefined ? {} : { params }),
    })
  }

  /** Cierra el transporte y rechaza las peticiones pendientes. Idempotente. */
  async close(error?: Error): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#closeError = error
    for (const [id, pending] of this.#pending) {
      pending.cleanup()
      this.#pending.delete(id)
      pending.reject(error ?? this.#connectionError())
    }
    try {
      await this.#transport.close()
    } catch {
      // Cerrar un transporte ya roto no cambia el desenlace.
    }
    this.#onClose?.(error)
  }

  async #readLoop(): Promise<void> {
    try {
      for await (const message of this.#transport.messages) {
        if (this.#closed) return
        this.#dispatch(message)
      }
      if (!this.#closed) {
        await this.close(
          new HarnessError(
            HarnessErrorCode.CONFLICT,
            "MCP connection closed by the server",
          ),
        )
      }
    } catch (error) {
      await this.close(asError(error))
    }
  }

  #dispatch(message: JsonRpcMessage): void {
    if (isJsonRpcResponse(message)) {
      const pending = this.#pending.get(message.id)
      if (pending !== undefined) {
        if (Object.hasOwn(message, "error")) {
          const failure = message as JsonRpcFailure
          pending.reject(
            new JsonRpcError(failure.error.code, failure.error.message, failure.error.data),
          )
        } else {
          pending.resolve((message as JsonRpcSuccess).result)
        }
        return
      }
      // La respuesta de una petición cancelada o vencida llega tarde: se descarta. Cualquier otro
      // `id` desconocido es una violación del protocolo y cierra la conexión.
      if (this.#late.delete(message.id)) return
      void this.close(
        new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Unexpected JSON-RPC response id: ${String(message.id)}`,
        ),
      )
      return
    }
    if (Object.hasOwn(message, "id")) {
      // Petición del servidor al cliente. El cliente declara `capabilities: {}`, así que la
      // respuesta correcta es «no existe»; `ping` es la excepción que el protocolo define.
      const request = message as JsonRpcRequest
      const response: JsonRpcMessage = request.method === "ping"
        ? { jsonrpc: JSON_RPC_VERSION, id: request.id, result: {} }
        : {
          jsonrpc: JSON_RPC_VERSION,
          id: request.id,
          error: {
            code: JSON_RPC_METHOD_NOT_FOUND,
            message: `Method not found: ${request.method}`,
          },
        }
      void this.#transport.send(response).catch((error: unknown) => {
        void this.close(asError(error))
      })
      return
    }
    this.#onNotification?.(message as JsonRpcNotification)
  }

  #rememberLate(id: JsonRpcId): void {
    this.#late.add(id)
    // Un servidor que nunca contesta a una petición vencida no puede hacer crecer el conjunto sin
    // límite; el id más antiguo deja de reconocerse como tardío.
    if (this.#late.size <= 1_024) return
    const oldest = this.#late.values().next()
    if (!oldest.done) this.#late.delete(oldest.value)
  }

  #connectionError(): HarnessError {
    return this.#closeError instanceof HarnessError
      ? new HarnessError(this.#closeError.code, this.#closeError.message)
      : new HarnessError(
        HarnessErrorCode.CONFLICT,
        this.#closeError?.message ?? "MCP connection is closed",
      )
  }
}

function readId(value: unknown): JsonRpcId {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.length > 0) return value
  throw new TypeError("Invalid JSON-RPC message: id must be a number or a non-empty string")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}
