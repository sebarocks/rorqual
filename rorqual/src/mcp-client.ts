/**
 * Cliente MCP (M12): configuración, identidad de tools, ciclo de vida y llamadas.
 *
 * El cliente **no decide política**: abre conexiones, hace `initialize`, descubre tools con
 * `publicToolName`, mantiene el catálogo y ejecuta `tools/call`. La exposición, la contención y la
 * aprobación viven en la capa de tools de la sesión. Tampoco se publica como servicio: la
 * composición recibe el handle en código para que una extensión no pueda llamar a `call` saltándose
 * la puerta de las tools.
 *
 * Un servidor que no conecta falla la composición si es obligatorio; `optional: true` lo deja en
 * `failed` y la sesión sigue sin sus tools. No hay reconexión automática en M12: una conexión
 * perdida pasa a `closed` y el catálogo se vacía.
 */
import type {
  McpCallResult,
  McpServerInfo,
  McpServerStatus,
  McpToolDescriptor,
  ToolExposure,
} from "./contracts.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"
import {
  JSON_RPC_METHOD_NOT_FOUND,
  JsonRpcError,
  type JsonRpcNotification,
  JsonRpcPeer,
  type JsonRpcTransport,
} from "./mcp-jsonrpc.ts"
import {
  createHttpTransport,
  createStdioTransport,
  DEFAULT_MAX_RESPONSE_BYTES,
  type McpHttpConfig,
  type McpStdioConfig,
  type McpStdioPort,
} from "./mcp-transport.ts"

/** Versión de MCP que declara el cliente; solo se usan `tools/*`, que es común a todas. */
export const MCP_PROTOCOL_VERSION = "2025-06-18"
export const MCP_CLIENT_NAME = "rorqual"
export const MCP_CLIENT_VERSION = "0.1.0"
export const MCP_MAX_SERVERS = 16
export const MCP_MAX_TOOLS_PER_SERVER = 128
export const MCP_MAX_PAGES = 32
export const MCP_INITIALIZE_TIMEOUT_MS = 15_000
export const MCP_CALL_TIMEOUT_MS = 60_000
export const MCP_MAX_LINE_BYTES = 1024 * 1024

const MAX_TIMEOUT_MS = 2 ** 31 - 1
const MAX_HEADERS = 64
const MAX_HEADER_BYTES = 8 * 1024
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const PROTOCOL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/** Identidad de un servidor MCP en la composición. */
export interface McpServerConfig {
  /** Identidad local, no el `serverInfo` remoto: única y con la forma `[A-Za-z0-9_-]{1,32}`. */
  readonly serverName: string
  /** Un servidor que no conecta falla la composición salvo `optional: true`. */
  readonly optional?: boolean
  /** Exposición de sus tools; por defecto `direct`. */
  readonly exposure?: ToolExposure
  /** Nombres MCP crudos que el operador declara de solo lectura; no piden autorización. */
  readonly readOnlyTools?: readonly string[]
  /** Plazo de `tools/call` para este servidor; por defecto 60 s. */
  readonly callTimeoutMs?: number
  readonly transport: McpStdioConfig | McpHttpConfig
}

export interface McpClientOptions {
  readonly servers: readonly McpServerConfig[]
  /** Puerto del transporte stdio; obligatorio si algún servidor lo usa. */
  readonly stdio?: McpStdioPort
  /** Entorno del proceso que se filtra para el hijo; sin él, solo `env` explícito. */
  readonly environment?: () => Readonly<Record<string, string>>
  /** `fetch` del transporte HTTP; por defecto el estándar. Se inyecta en las pruebas. */
  readonly fetch?: typeof fetch
  /** Diagnóstico de conexión y de resincronización. */
  readonly onError?: (error: unknown, serverName: string) => void
}

/**
 * Handle del cliente: catálogo y ejecución.
 *
 * `start` abre las conexiones y descubre tools; `dispose` las cierra y vacía el catálogo. Las
 * llamadas a `tools()` y `call()` mientras el cliente no está listo fallan cerrado.
 */
export interface McpCatalog {
  start(signal?: AbortSignal): Promise<void>
  dispose(): Promise<void>
  readonly servers: readonly McpServerInfo[]
  tools(serverName?: string): readonly McpToolDescriptor[]
  call(
    serverName: string,
    rawName: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<McpCallResult>
  onToolsChanged(listener: (serverName: string) => void): () => void
  status(serverName: string): McpServerStatus
}

interface ServerState {
  readonly config: McpServerConfig
  readonly exposure: ToolExposure
  readonly readOnly: ReadonlySet<string>
  status: McpServerStatus
  peer: JsonRpcPeer | undefined
  transport: JsonRpcTransport | undefined
  /** Aborta las peticiones de arranque y descubrimiento cuando el cliente se retira. */
  readonly controller: AbortController
  tools: readonly McpToolDescriptor[]
  diagnostics: string
  resyncing: boolean
  resyncPending: boolean
}

/**
 * Crea el cliente y valida la configuración; **no conecta**. Las conexiones se abren en `start`.
 *
 * Un servidor `stdio` sin `stdio` en las opciones, un `serverName` repetido o una URL HTTP insegura
 * lanzan aquí, donde se declara la composición, y no al ejecutar una tool.
 */
export function createMcpClient(options: McpClientOptions): McpCatalog {
  const servers = readServers(options)
  const listeners = new Set<(serverName: string) => void>()
  const states: ServerState[] = servers.map((config) => ({
    config,
    exposure: config.exposure ?? "direct",
    readOnly: new Set(config.readOnlyTools ?? []),
    status: "idle",
    peer: undefined,
    transport: undefined,
    controller: new AbortController(),
    tools: [],
    diagnostics: "",
    resyncing: false,
    resyncPending: false,
  }))
  const stateOf = new Map(states.map((state) => [state.config.serverName, state]))
  let started = false
  let disposed = false
  let startPromise: Promise<void> | undefined

  const reportError = (error: unknown, serverName: string): void => {
    try {
      options.onError?.(error, serverName)
    } catch {
      // Un diagnóstico que falla no puede tumbar la conexión.
    }
  }

  const notifyChanged = (serverName: string): void => {
    for (const listener of [...listeners]) {
      try {
        listener(serverName)
      } catch (error) {
        reportError(error, serverName)
      }
    }
  }

  const onNotification = (state: ServerState, message: JsonRpcNotification): void => {
    if (message.method !== "notifications/tools/list_changed") return
    void resync(state)
  }

  const onPeerClose = (state: ServerState, error?: Error): void => {
    // Durante el arranque el fallo lo maneja `connectAll`; una retirada tampoco es una caída.
    if (disposed || state.status !== "ready") return
    state.status = "closed"
    state.tools = []
    notifyChanged(state.config.serverName)
    if (error !== undefined) reportError(error, state.config.serverName)
  }

  async function connectAll(signal: AbortSignal | undefined): Promise<void> {
    try {
      for (const state of states) {
        signal?.throwIfAborted()
        if (disposed) throw disposedError()
        state.status = "connecting"
        try {
          await connect(state, signal)
          if (disposed) throw disposedError()
          state.status = "ready"
        } catch (error) {
          state.status = "failed"
          state.tools = []
          await state.peer?.close(asError(error))
          state.peer = undefined
          state.transport = undefined
          if (state.config.optional === true) {
            reportError(error, state.config.serverName)
            continue
          }
          const diagnostics = state.diagnostics.length === 0 ? "" : ` — ${state.diagnostics}`
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `MCP server "${state.config.serverName}" failed: ${errorMessage(error)}${diagnostics}`,
          )
        }
      }
    } catch (error) {
      // Un fallo obligatorio deja el cliente sin servidores a medias: se cierra todo y se propaga.
      for (const state of states) {
        if (state.status === "connecting") state.status = "closed"
        state.controller.abort()
        state.tools = []
        await state.peer?.close()
      }
      throw error
    }
  }

  async function connect(state: ServerState, signal: AbortSignal | undefined): Promise<void> {
    const transport = state.config.transport.kind === "stdio"
      ? await createStdioTransport({
        config: state.config.transport,
        port: options.stdio as McpStdioPort,
        ...(options.environment === undefined ? {} : { environment: options.environment }),
        maxLineBytes: MCP_MAX_LINE_BYTES,
        signal: state.controller.signal,
        onStderr: (text) => {
          state.diagnostics = `${state.diagnostics}${text}`.slice(-4_096)
        },
      })
      : createHttpTransport({
        config: state.config.transport,
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        maxResponseBytes: DEFAULT_MAX_RESPONSE_BYTES,
        signal: state.controller.signal,
      })
    state.transport = transport
    const peer = new JsonRpcPeer(transport, {
      onNotification: (message) => onNotification(state, message),
      onClose: (error) => onPeerClose(state, error),
    })
    state.peer = peer
    peer.start()

    const initialize = await peer.request(
      "initialize",
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: MCP_CLIENT_NAME, version: MCP_CLIENT_VERSION },
      },
      {
        timeoutMs: MCP_INITIALIZE_TIMEOUT_MS,
        ...(signal === undefined ? {} : { signal }),
      },
    )
    readInitialize(initialize, state.config.serverName)
    await peer.notify("notifications/initialized")
    state.tools = await discover(state, signal)
    if (disposed) throw disposedError()
    notifyChanged(state.config.serverName)
  }

  async function discover(
    state: ServerState,
    signal: AbortSignal | undefined,
  ): Promise<readonly McpToolDescriptor[]> {
    const peer = state.peer
    if (peer === undefined) {
      throw new HarnessError(HarnessErrorCode.CONFLICT, "MCP server is not connected")
    }
    const tools: McpToolDescriptor[] = []
    const seenRaw = new Set<string>()
    const seenPublic = new Set<string>()
    let cursor: string | undefined
    let pages = 0
    while (true) {
      pages += 1
      if (pages > MCP_MAX_PAGES) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `MCP server "${state.config.serverName}" exceeded ${MCP_MAX_PAGES} tool pages`,
        )
      }
      const result = await peer.request(
        "tools/list",
        cursor === undefined ? {} : { cursor },
        {
          timeoutMs: MCP_INITIALIZE_TIMEOUT_MS,
          ...(signal === undefined ? {} : { signal }),
        },
      )
      const page = readToolsPage(result, state.config.serverName)
      for (const raw of page.tools) {
        const tool = readTool(raw, state.config.serverName)
        if (seenRaw.has(tool.name)) {
          throw new HarnessError(
            HarnessErrorCode.INVALID_INPUT,
            `MCP server "${state.config.serverName}" listed the same tool twice: ${tool.name}`,
          )
        }
        seenRaw.add(tool.name)
        const publicName = await publicToolName(state.config.serverName, tool.name)
        if (seenPublic.has(publicName)) {
          throw new HarnessError(
            HarnessErrorCode.INVALID_INPUT,
            `MCP tool name collision on server "${state.config.serverName}": ${publicName}`,
          )
        }
        seenPublic.add(publicName)
        tools.push({
          serverName: state.config.serverName,
          rawName: tool.name,
          publicName,
          ...(tool.description === undefined ? {} : { description: tool.description }),
          inputSchema: tool.inputSchema,
          exposure: state.exposure,
          readOnly: state.readOnly.has(tool.name),
        })
        if (tools.length >= MCP_MAX_TOOLS_PER_SERVER) {
          // El catálogo se trunca en vez de crecer sin límite; el operador lo ve por `onError`.
          reportError(
            new Error(
              `MCP server "${state.config.serverName}" exceeded ${MCP_MAX_TOOLS_PER_SERVER} tools`,
            ),
            state.config.serverName,
          )
          return tools
        }
      }
      cursor = page.nextCursor
      if (cursor === undefined || cursor.length === 0) return tools
    }
  }

  async function resync(state: ServerState): Promise<void> {
    if (state.status !== "ready" || state.peer === undefined) return
    if (state.resyncing) {
      state.resyncPending = true
      return
    }
    state.resyncing = true
    try {
      do {
        state.resyncPending = false
        try {
          const tools = await discover(state, state.controller.signal)
          state.tools = tools
          notifyChanged(state.config.serverName)
        } catch (error) {
          // Conservar la generación anterior evita retirar tools que el modelo ya vio por un fallo
          // transitorio de la resincronización; el operador recibe el diagnóstico.
          reportError(error, state.config.serverName)
        }
      } while (state.resyncPending && state.status === "ready")
    } finally {
      state.resyncing = false
      // Una notificación que llegó entre la condición del bucle y el `finally` no puede perderse.
      if (state.resyncPending && state.status === "ready") void resync(state)
    }
  }

  const client: McpCatalog = {
    start(signal) {
      if (disposed) return Promise.reject(disposedError())
      signal?.throwIfAborted()
      if (started) return startPromise ?? Promise.resolve()
      started = true
      if (signal !== undefined) {
        signal.addEventListener("abort", () => void client.dispose(), { once: true })
      }
      startPromise = connectAll(signal)
      return startPromise
    },
    async dispose() {
      if (disposed) return
      disposed = true
      for (const state of states) {
        if (state.status !== "failed") state.status = "closed"
        state.controller.abort()
        state.tools = []
        await state.peer?.close()
      }
      for (const state of states) {
        state.peer = undefined
        state.transport = undefined
      }
    },
    get servers() {
      return states.map((state) => ({
        serverName: state.config.serverName,
        status: state.status,
        toolCount: state.tools.length,
      }))
    },
    tools(serverName) {
      if (disposed) return []
      if (serverName !== undefined) {
        const state = stateOf.get(serverName)
        return state?.status === "ready" ? state.tools : []
      }
      return states.flatMap((state) => state.status === "ready" ? state.tools : [])
    },
    async call(serverName, rawName, input, signal) {
      signal?.throwIfAborted()
      if (disposed) throw disposedError()
      const state = stateOf.get(serverName)
      if (state === undefined) {
        throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Unknown MCP server: ${serverName}`)
      }
      if (state.status !== "ready" || state.peer === undefined) {
        throw new HarnessError(
          HarnessErrorCode.CONFLICT,
          `MCP server "${serverName}" is not ready (${state.status})`,
        )
      }
      const tool = state.tools.find((candidate) => candidate.rawName === rawName)
      if (tool === undefined) {
        throw new HarnessError(
          HarnessErrorCode.NOT_FOUND,
          `Unknown MCP tool "${rawName}" on server "${serverName}"`,
        )
      }
      const timeoutMs = state.config.callTimeoutMs ?? MCP_CALL_TIMEOUT_MS
      try {
        const result = await state.peer.request(
          "tools/call",
          { name: rawName, arguments: input ?? {} },
          { timeoutMs, ...(signal === undefined ? {} : { signal }) },
        )
        return readCallResult(result, serverName, rawName)
      } catch (error) {
        throw mapCallError(error, serverName, rawName)
      }
    },
    onToolsChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    status(serverName) {
      return stateOf.get(serverName)?.status ?? "idle"
    },
  }

  return client
}

function readInitialize(value: unknown, serverName: string): void {
  if (!isRecord(value) || typeof value.protocolVersion !== "string") {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP server "${serverName}" returned an invalid initialize result`,
    )
  }
  if (!PROTOCOL_DATE_PATTERN.test(value.protocolVersion)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP server "${serverName}" negotiated an invalid protocol version: ${value.protocolVersion}`,
    )
  }
}

function readServers(options: McpClientOptions): readonly McpServerConfig[] {
  if (!Array.isArray(options.servers)) throw new TypeError("MCP servers must be an array")
  if (options.servers.length === 0) throw new Error("MCP requires at least one server")
  if (options.servers.length > MCP_MAX_SERVERS) {
    throw new RangeError(`MCP supports at most ${MCP_MAX_SERVERS} servers`)
  }
  const names = new Set<string>()
  let needsStdio = false
  const servers = options.servers.map((server) => {
    if (!isRecord(server)) throw new TypeError("Each MCP server must be an object")
    if (typeof server.serverName !== "string" || !SERVER_NAME_PATTERN.test(server.serverName)) {
      throw new TypeError(`Invalid MCP serverName: ${String(server.serverName)}`)
    }
    if (names.has(server.serverName)) {
      throw new Error(`Duplicate MCP serverName: ${server.serverName}`)
    }
    names.add(server.serverName)
    if (server.optional !== undefined && typeof server.optional !== "boolean") {
      throw new TypeError(`MCP server "${server.serverName}" optional must be a boolean`)
    }
    const exposure = readExposure(server.exposure, server.serverName)
    const readOnlyTools = readStringList(
      server.readOnlyTools,
      `MCP server "${server.serverName}" readOnlyTools`,
    )
    const callTimeoutMs = server.callTimeoutMs === undefined
      ? undefined
      : readTimeout(server.callTimeoutMs, server.serverName)
    const transport = readTransport(server.transport, server.serverName)
    if (transport.kind === "stdio") needsStdio = true
    return {
      serverName: server.serverName,
      ...(server.optional === undefined ? {} : { optional: server.optional }),
      ...(exposure === undefined ? {} : { exposure }),
      ...(readOnlyTools === undefined ? {} : { readOnlyTools }),
      ...(callTimeoutMs === undefined ? {} : { callTimeoutMs }),
      transport,
    }
  })
  if (needsStdio && options.stdio === undefined) {
    throw new Error("MCP stdio servers require an stdio port")
  }
  return servers
}

function readTransport(value: unknown, serverName: string): McpStdioConfig | McpHttpConfig {
  if (!isRecord(value)) throw new TypeError(`MCP server "${serverName}" requires a transport`)
  if (value.kind === "stdio") {
    if (typeof value.command !== "string" || value.command.length === 0) {
      throw new TypeError(`MCP server "${serverName}" requires a command`)
    }
    if (typeof value.cwd !== "string" || value.cwd.length === 0) {
      throw new TypeError(`MCP server "${serverName}" requires a cwd`)
    }
    return {
      kind: "stdio",
      command: value.command,
      args: readStringList(value.args, `MCP server "${serverName}" args`) ?? [],
      cwd: value.cwd,
      ...(value.env === undefined
        ? {}
        : { env: readStringRecord(value.env, `MCP server "${serverName}" env`) }),
    }
  }
  if (value.kind === "http") {
    if (typeof value.url !== "string") {
      throw new TypeError(`MCP server "${serverName}" requires a URL`)
    }
    return {
      kind: "http",
      url: readHttpUrl(value.url, serverName),
      ...(value.headers === undefined ? {} : { headers: readHeaders(value.headers, serverName) }),
    }
  }
  throw new TypeError(`MCP server "${serverName}" has an unknown transport kind`)
}

function readExposure(value: unknown, serverName: string): ToolExposure | undefined {
  if (value === undefined) return undefined
  if (value === "direct" || value === "deferred") return value
  throw new TypeError(`MCP server "${serverName}" exposure must be direct or deferred`)
}

function readHttpUrl(value: string, serverName: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError(`MCP server "${serverName}" has an invalid URL`)
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" || url.hostname === "::1"
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new TypeError(
      `MCP server "${serverName}" requires https, except for a loopback address`,
    )
  }
  return url.toString()
}

function readHeaders(value: unknown, serverName: string): Readonly<Record<string, string>> {
  const headers = readStringRecord(value, `MCP server "${serverName}" headers`)
  const names = Object.keys(headers)
  if (names.length > MAX_HEADERS) {
    throw new RangeError(`MCP server "${serverName}" has too many headers`)
  }
  for (const name of names) {
    const header = headers[name] ?? ""
    if (!HEADER_NAME_PATTERN.test(name)) {
      throw new TypeError(`MCP server "${serverName}" has an invalid header name: ${name}`)
    }
    if (header.length > MAX_HEADER_BYTES || /[\r\n\0]/.test(header)) {
      throw new TypeError(`MCP server "${serverName}" has an invalid header value: ${name}`)
    }
  }
  return headers
}

function readToolsPage(
  value: unknown,
  serverName: string,
): { readonly tools: readonly unknown[]; readonly nextCursor?: string } {
  if (!isRecord(value) || !Array.isArray(value.tools)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP server "${serverName}" returned an invalid tools/list result`,
    )
  }
  if (value.nextCursor !== undefined && typeof value.nextCursor !== "string") {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP server "${serverName}" returned an invalid nextCursor`,
    )
  }
  return {
    tools: value.tools,
    ...(value.nextCursor === undefined ? {} : { nextCursor: value.nextCursor }),
  }
}

function readTool(
  value: unknown,
  serverName: string,
): { readonly name: string; readonly description?: string; readonly inputSchema: unknown } {
  if (!isRecord(value) || typeof value.name !== "string" || value.name.length === 0) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP server "${serverName}" returned a tool without a name`,
    )
  }
  if (value.description !== undefined && typeof value.description !== "string") {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP tool "${value.name}" on "${serverName}" has an invalid description`,
    )
  }
  if (!isRecord(value.inputSchema)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP tool "${value.name}" on "${serverName}" has an invalid inputSchema`,
    )
  }
  return {
    name: value.name,
    ...(value.description === undefined ? {} : { description: value.description }),
    inputSchema: value.inputSchema,
  }
}

function readCallResult(value: unknown, serverName: string, rawName: string): McpCallResult {
  if (!isRecord(value) || !Array.isArray(value.content)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP tool "${rawName}" on "${serverName}" returned an invalid result`,
    )
  }
  for (const block of value.content) {
    if (!isRecord(block) || typeof block.type !== "string") {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `MCP tool "${rawName}" on "${serverName}" returned an invalid content block`,
      )
    }
  }
  if (value.isError !== undefined && typeof value.isError !== "boolean") {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `MCP tool "${rawName}" on "${serverName}" returned an invalid isError`,
    )
  }
  return {
    content: value.content,
    ...(value.structuredContent === undefined
      ? {}
      : { structuredContent: value.structuredContent }),
    ...(value.isError === undefined ? {} : { isError: value.isError }),
  }
}

function mapCallError(error: unknown, serverName: string, rawName: string): Error {
  if (error instanceof JsonRpcError) {
    const code = error.code === JSON_RPC_METHOD_NOT_FOUND
      ? HarnessErrorCode.NOT_FOUND
      : HarnessErrorCode.INVALID_INPUT
    return new HarnessError(
      code,
      `MCP tool "${rawName}" on "${serverName}" failed: ${error.message}`,
    )
  }
  return asError(error)
}

/**
 * Nombre público de una tool MCP.
 *
 * `mcp__<serverName>__<rawName>` cuando cabe y solo usa `[A-Za-z0-9_-]`; si no, se normaliza y se
 * añade un sufijo de 12 hex de SHA-256 de `(serverName, rawName)` para que dos identidades distintas
 * no colapsen en el mismo nombre. La función es determinista: reconectar no renombra las tools.
 */
export async function publicToolName(serverName: string, rawName: string): Promise<string> {
  const joined = `mcp__${serverName}__${rawName}`
  const normalized = joined.replace(/[^A-Za-z0-9_-]/g, "_")
  if (normalized === joined && normalized.length <= 64) return normalized
  const suffix = `_${(await sha256Hex(`${serverName}\0${rawName}`)).slice(0, 12)}`
  return `${normalized.slice(0, 64 - suffix.length)}${suffix}`
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function readStringList(value: unknown, label: string): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (
    !Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0)
  ) {
    throw new TypeError(`${label} must be an array of non-empty strings`)
  }
  return value
}

function readStringRecord(value: unknown, label: string): Readonly<Record<string, string>> {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`)
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry !== "string") throw new TypeError(`${label}.${name} must be a string`)
  }
  return value as Record<string, string>
}

function readTimeout(value: unknown, serverName: string): number {
  if (
    typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_MS
  ) {
    throw new RangeError(
      `MCP server "${serverName}" callTimeoutMs must be a positive integer no greater than 2^31-1`,
    )
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}

function disposedError(): HarnessError {
  return new HarnessError(HarnessErrorCode.CONFLICT, "MCP client is disposed")
}
