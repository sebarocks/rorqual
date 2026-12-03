/**
 * Registro de sesiones de ACP y proyección del bus (M21).
 *
 * Una conexión puede llevar varias sesiones a la vez y cada una tiene su propio turno: un prompt en
 * vuelo, sus llamadas de tool pendientes, su solicitud de permiso y su cierre. Este módulo guarda ese
 * estado y traduce los eventos del harness —`run.*`, `approval.*`— a actualizaciones de ACP.
 *
 * No guarda transcript, ni historial, ni decisiones: todo eso vive en el store y en los servicios del
 * árbol de la sesión, y el puente solo los lee (invariante 3 del plan).
 */
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalScope,
  HarnessEvent,
  HarnessEvents,
  ManagedSession,
  Message,
  RunHandle,
  RunManager,
  SessionMcpServer,
  SessionStore,
  TokenUsage,
  ToolCall as HarnessToolCall,
} from "../contracts.ts"
import type { PathPort, PathStyle } from "../capabilities/paths.ts"
import { type AcpConnection, AcpError } from "./connection.ts"
import {
  historyUpdates,
  promptText,
  toolCallFor,
  toolCallUpdateFor,
  usageUpdateFor,
} from "./content.ts"
import {
  ACP_RESOURCE_NOT_FOUND,
  type AcpRequestId,
  type ContentBlock,
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_INVALID_REQUEST,
  type PermissionOption,
  type RequestPermissionOutcome,
  type SessionUpdate,
  type StopReason,
  type ToolCallUpdate,
} from "./protocol.ts"

/** Plazo de una aprobación en `acp`: el máximo que admite la capacidad (2³¹−1 ms). */
export const ACP_APPROVAL_TIMEOUT_MS = 2 ** 31 - 1

/** Tope del texto de una solicitud de permiso; el `details` es del cliente, no del protocolo. */
const MAX_PERMISSION_TEXT = 2048

/** Ventana de agrupación por defecto: un frame por fotograma de pantalla. */
const DEFAULT_FLUSH_MS = 16

/** Tope del buffer en vuelo: por encima se envía sin esperar la ventana. */
const MAX_PENDING_CHARS = 4096

/** Servicios y puertos que el puente necesita del árbol raíz. */
export interface AcpSessionsOptions {
  readonly store: SessionStore
  readonly runs: RunManager
  readonly events: HarnessEvents
  readonly connection: AcpConnection
  /** Workspace del proceso: raíz de `fs` y `cwd` de `shell`. */
  readonly workspace: string
  readonly pathStyle: PathStyle
  /** Resolución canónica de rutas; sin él se compara léxicamente. */
  readonly pathPort?: PathPort
  /**
   * Montar los servidores MCP que el cliente asocie a cada sesión (M23).
   *
   * Es la decisión del operador: sin ella, un `mcpServers` no vacío se ignora con aviso (D187).
   */
  readonly clientMcp?: boolean
  /**
   * Ventana de agrupación del texto en vuelo, en milisegundos (M21.5).
   *
   * `run.delta` llega por token; emitir un frame por token inunda al cliente sin mejorar lo que ve.
   * El texto se acumula y se envía en un frame cuando pasa la ventana, cuando el buffer crece, o
   * cuando llega cualquier otro evento del turno. Por defecto, 16 ms — un frame por fotograma.
   */
  readonly flushMs?: number
  readonly diagnostics: (line: string) => void
}

/** Turno en vuelo de una sesión. */
interface Turn {
  /** Id de la petición `session/prompt` que lo sostiene: `$ /cancel_request` cancela por él. */
  readonly requestId: AcpRequestId
  /** Llamadas de tool en vuelo, en orden de ejecución. */
  readonly toolCalls: string[]
  /** La llamada tal como la pidió el modelo, para reconstruir su presentación. */
  readonly calls: Map<string, HarnessToolCall>
  readonly controller: AbortController
  /** `true` cuando el paso actual ya emitió deltas de texto. */
  streamed: boolean
  /** Texto en vuelo acumulado, pendiente de un `agent_message_chunk`. */
  pending: string
  /** Temporizador de la ventana de agrupación, si hay texto esperando. */
  timer: ReturnType<typeof setTimeout> | undefined
  /** Desenlace del turno: `end_turn`, `cancelled` o el fallo del run. */
  readonly done: Promise<StopReason>
  resolve(stop: StopReason): void
  reject(error: unknown): void
}

/** Una sesión conocida por esta conexión. */
interface SessionRecord {
  readonly id: string
  managed?: ManagedSession
  turn?: Turn
}

export class AcpSessions {
  readonly #store: SessionStore
  readonly #runs: RunManager
  readonly #events: HarnessEvents
  readonly #connection: AcpConnection
  readonly #workspace: string
  readonly #pathStyle: PathStyle
  readonly #pathPort: PathPort | undefined
  readonly #clientMcp: boolean
  readonly #flushMs: number
  readonly #diagnostics: (line: string) => void
  readonly #records = new Map<string, SessionRecord>()
  #unsubscribe: (() => void) | undefined

  constructor(options: AcpSessionsOptions) {
    this.#store = options.store
    this.#runs = options.runs
    this.#events = options.events
    this.#connection = options.connection
    this.#workspace = options.workspace
    this.#pathStyle = options.pathStyle
    this.#pathPort = options.pathPort
    this.#clientMcp = options.clientMcp === true
    this.#flushMs = options.flushMs ?? DEFAULT_FLUSH_MS
    this.#diagnostics = options.diagnostics
  }

  /** Empieza a escuchar el bus. Sin esto no llega ninguna actualización al cliente. */
  start(): void {
    if (this.#unsubscribe !== undefined) return
    // `subscribe` es sincrónico y no descarta: un prompt no puede perder su evento de cierre, que es
    // lo que separa un turno de un cuelgue.
    this.#unsubscribe = this.#events.subscribe((event) => this.handle(event))
  }

  /** Deja de escuchar. No cierra sesiones: eso lo hace `shutdown`. */
  stop(): void {
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
  }

  /** `session/new`: crea la sesión y la registra. */
  async create(params: SessionParams): Promise<string> {
    validateSessionParams(params)
    const servers = this.#serversFor(params)
    await this.#assertWorkspace(params.cwd)
    const managed = await this.#store.create({
      workspace: this.#workspace,
      ...(servers.length === 0 ? {} : { mcpServers: servers }),
    })
    const record: SessionRecord = { id: managed.id, managed }
    this.#records.set(managed.id, record)
    this.#adopt(record)
    return managed.id
  }

  /** `session/resume`: registra una sesión que ya estaba en disco. */
  async resume(params: ResumeSessionParams): Promise<void> {
    validateSessionParams(params)
    const servers = this.#serversFor(params)
    const view = this.#store.view(params.sessionId)
    if (view === undefined) {
      throw new AcpError(ACP_RESOURCE_NOT_FOUND, `Unknown session: ${params.sessionId}`)
    }
    // Dos comprobaciones con motivos distintos: el proceso no puede honrar otro `cwd` (la raíz de
    // `fs` es fija) y la cabecera no puede contradecir el `cwd` pedido.
    await this.#assertWorkspace(params.cwd)
    if (view.workspace !== undefined) await this.#assertSameDirectory(view.workspace, params.cwd)
    const managed = await this.#store.open(
      params.sessionId,
      servers.length === 0 ? {} : { mcpServers: servers },
    )
    if (managed === undefined) {
      throw new AcpError(
        JSON_RPC_INVALID_REQUEST,
        `Session ${params.sessionId} cannot be resumed: it is running or closing`,
      )
    }
    const existing = this.#records.get(managed.id)
    if (existing !== undefined) {
      existing.managed = managed
      this.#adopt(existing)
      return
    }
    const record: SessionRecord = { id: managed.id, managed }
    this.#records.set(managed.id, record)
    this.#adopt(record)
  }

  /**
   * `session/load`: monta la sesión y **reenvía** su conversación.
   *
   * Es `resume` más el historial. Las actualizaciones se escriben antes de que el método responda
   * —el despacho espera a este `await`—, que es lo que el protocolo exige para que el cliente
   * reconstruya el hilo en orden.
   */
  async load(params: ResumeSessionParams): Promise<void> {
    await this.resume(params)
    const messages = this.#store.history(params.sessionId) ?? []
    const record = this.#records.get(params.sessionId)
    if (record === undefined) return
    for (const update of historyUpdates(messages)) this.#update(record, update)
  }

  /** `session/list`: las sesiones del store, opcionalmente filtradas por `cwd`. */
  async list(cwd: string | null | undefined): Promise<readonly SessionSummaryLine[]> {
    const lines: SessionSummaryLine[] = []
    for (const group of this.#store.groups()) {
      for (const session of group.sessions) {
        const workspace = session.workspace ?? this.#workspace
        if (cwd !== null && cwd !== undefined && !(await this.#isSameDirectory(workspace, cwd))) {
          continue
        }
        lines.push({ sessionId: session.id, cwd: workspace, updatedAt: session.createdAt })
      }
    }
    return lines
  }

  /** `session/close`: cancela, drena y desmonta el árbol. Idempotente. */
  async close(sessionId: string): Promise<void> {
    const record = this.#records.get(sessionId)
    if (record === undefined) return
    this.#records.delete(sessionId)
    await this.#teardown(record)
  }

  /** `session/delete`: cierra si hace falta y borra el `.jsonl`. */
  async delete(sessionId: string): Promise<void> {
    await this.close(sessionId)
    const removed = await this.#store.remove(sessionId)
    if (!removed) throw new AcpError(ACP_RESOURCE_NOT_FOUND, `Unknown session: ${sessionId}`)
  }

  /** `session/prompt`: arranca el turno y espera su desenlace. */
  async prompt(
    sessionId: string,
    blocks: readonly ContentBlock[],
    requestId: AcpRequestId,
  ): Promise<StopReason> {
    const text = promptText(blocks)
    if (text.length === 0) throw new AcpError(JSON_RPC_INVALID_PARAMS, "The prompt is empty")
    const record = this.#records.get(sessionId)
    if (record === undefined) {
      throw new AcpError(ACP_RESOURCE_NOT_FOUND, `Unknown session: ${sessionId}`)
    }
    if (record.turn !== undefined) {
      throw new AcpError(JSON_RPC_INVALID_REQUEST, `Session ${sessionId} is already running a turn`)
    }
    const turn = createTurn(requestId)
    // El turno se registra **antes** de arrancar: el run publica su primer mensaje en una microtarea
    // que puede adelantar a la resolución de `runs.start`.
    record.turn = turn
    let run: RunHandle
    try {
      run = await this.#runs.start(sessionId, text)
    } catch (error) {
      this.#finish(record)
      throw error
    }
    // `run.done` es la red de seguridad: si el evento terminal se perdiera, el turno no queda
    // colgado. `turn.done` gana y el segundo asentamiento es inofensivo.
    void run.done.then((result) => {
      if (result.status === "failed") this.#fail(record, result.error ?? "the run failed")
    }).catch(() => undefined)
    return await turn.done
  }

  /** `session/cancel`: cancela el run y abandona la solicitud de permiso saliente. */
  cancel(sessionId: string): void {
    const record = this.#records.get(sessionId)
    if (record !== undefined) this.#cancelRecord(record)
  }

  /** `$ /cancel_request` sobre un `session/prompt`: cancela el turno de esa petición. */
  cancelRequest(requestId: AcpRequestId): void {
    for (const record of this.#records.values()) {
      if (record.turn?.requestId === requestId) {
        this.#cancelRecord(record)
        return
      }
    }
    // Cancelar algo que ya terminó no es un error de protocolo: el cliente pudo adelantarse al
    // desenlace, y `$ /cancel_request` es una notificación sin respuesta.
    this.#diagnostics(`acp: cancellation for request ${String(requestId)} with no turn in flight`)
  }

  /** Cierra todas las sesiones y deja de escuchar. Lo llama el desmontaje del componente. */
  async shutdown(): Promise<void> {
    this.stop()
    const records = [...this.#records.values()]
    this.#records.clear()
    await Promise.all(records.map((record) => this.#teardown(record)))
  }

  /** Evento del bus: solo interesa lo de una sesión con turno en vuelo. */
  handle(event: HarnessEvent): void {
    const record = this.#records.get(event.sessionId)
    if (record === undefined) return
    if (event.type === "approval.requested") {
      void this.#permission(record, event.request)
      return
    }
    const turn = record.turn
    if (turn === undefined) return
    switch (event.type) {
      case "run.delta":
        if (event.text.length === 0) return
        turn.streamed = true
        this.#buffer(record, turn, event.text)
        return
      case "run.message":
        this.#message(record, turn, event.message)
        return
      case "run.completed":
        this.#finish(record)
        turn.resolve("end_turn")
        return
      case "run.cancelled":
        this.#finish(record)
        turn.resolve("cancelled")
        return
      case "run.failed":
        this.#fail(record, event.error)
        return
      default:
        return
    }
  }

  /**
   * Acumula texto en vuelo y lo envía cuando toca.
   *
   * Un buffer que crece se envía en el acto: esperar la ventana con un texto enorme no ahorra nada y
   * retrasa lo que el usuario ve.
   */
  #buffer(record: SessionRecord, turn: Turn, text: string): void {
    turn.pending += text
    if (turn.pending.length >= MAX_PENDING_CHARS) {
      this.#flush(record, turn)
      return
    }
    if (turn.timer !== undefined) return
    turn.timer = setTimeout(() => {
      turn.timer = undefined
      this.#flush(record, turn)
    }, this.#flushMs)
  }

  /**
   * Envía el texto acumulado.
   *
   * Se llama antes de cualquier otro evento del turno —un mensaje, el cierre, la cancelación— para
   * que el cliente nunca vea el texto del modelo después del cierre del turno al que pertenece.
   */
  #flush(record: SessionRecord, turn: Turn): void {
    if (turn.timer !== undefined) {
      clearTimeout(turn.timer)
      turn.timer = undefined
    }
    const text = turn.pending
    if (text.length === 0) return
    turn.pending = ""
    this.#update(record, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    })
  }

  /** Un mensaje del transcript. */
  #message(record: SessionRecord, turn: Turn, message: Message): void {
    // El texto en vuelo pertenece al paso que acaba de cerrarse: sale antes que su mensaje.
    this.#flush(record, turn)
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) {
        turn.toolCalls.push(call.id)
        turn.calls.set(call.id, call)
        this.#update(record, toolCallFor(call))
      }
      // Sin deltas —un proveedor sin streaming— el texto solo existe aquí: se emite una vez.
      if (!turn.streamed && message.content.length > 0) {
        this.#update(record, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: message.content },
        })
      }
      turn.streamed = false
      this.#usage(record, message.usage)
      return
    }
    if (message.role === "tool") {
      const id = message.toolCallId
      const call = id === undefined ? undefined : turn.calls.get(id)
      this.#update(record, toolCallUpdateFor(message, call))
      if (id !== undefined) {
        const index = turn.toolCalls.indexOf(id)
        if (index >= 0) turn.toolCalls.splice(index, 1)
        turn.calls.delete(id)
      }
    }
    // `user` ya lo tiene el cliente y `system` es el prompt: ninguno se proyecta (invariante 7).
  }

  /** Uso del contexto, solo si el despliegue declara la ventana del modelo. */
  #usage(record: SessionRecord, usage: TokenUsage | undefined): void {
    const meter = record.managed?.service("tokenMeter")
    if (meter === undefined) return
    const update = usageUpdateFor(meter.measure(), usage)
    if (update !== undefined) this.#update(record, update)
  }

  /**
   * Puente de aprobación: `approval.requested` → `session/request_permission`.
   *
   * La llamada concreta llega en `request.toolCallId`, que el seam transporta desde el turno del
   * modelo (M21.6, D184). Sin él —una operación que no nace de una tool, como `shell`— se usa la
   * primera de la cola: las tools van en secuencia y su resultado llega en orden.
   */
  async #permission(record: SessionRecord, request: ApprovalRequest): Promise<void> {
    const service = record.managed?.service("approval")
    const turn = record.turn
    if (service === undefined || turn === undefined) {
      this.#diagnostics(`acp: approval ${request.id} has no session turn to ask about`)
      // Fallar cerrado: una solicitud que nadie puede contestar no puede quedarse esperando el plazo
      // máximo del modo con el run bloqueado.
      service?.resolve(request.id, {
        outcome: "denied",
        reason: "the editor cannot answer this request",
      })
      return
    }
    // El id del seam gana; la cola es la red para una operación sin llamada detrás.
    const toolCallId = request.toolCallId ?? turn.toolCalls[0]
    if (toolCallId === undefined) {
      this.#diagnostics(`acp: approval ${request.id} arrived with no tool call in flight`)
      service.resolve(request.id, { outcome: "denied", reason: "no tool call in flight" })
      return
    }
    const options = permissionOptions(service.scopes(), request)
    const toolCall = permissionToolCall(toolCallId, turn.calls.get(toolCallId), request)
    let outcome: RequestPermissionOutcome | undefined
    try {
      const response = await this.#connection.request(
        "session/request_permission",
        { sessionId: record.id, toolCall, options },
        turn.controller.signal,
      )
      outcome = readOutcome(response)
    } catch {
      // La petición se abandonó —cancelación del turno o conexión cerrada—: el run ya se canceló por
      // su propia señal y la respuesta tardía del cliente se descarta en la conexión.
      return
    }
    if (outcome === undefined) {
      this.#diagnostics(`acp: malformed permission response for ${request.id}`)
      service.resolve(request.id, { outcome: "denied", reason: "invalid permission response" })
      return
    }
    service.resolve(request.id, decisionOf(outcome, options))
  }

  /**
   * Cancela el run y abandona la petición de permiso saliente.
   *
   * Abandonar la petición no cancela la aprobación: eso lo hace la señal del run dentro de la
   * capacidad, que resuelve la solicitud como `cancelled` y deja el registro en el `.jsonl`.
   */
  #cancelRecord(record: SessionRecord): void {
    const turn = record.turn
    if (turn === undefined) return
    turn.controller.abort()
    this.#runs.cancel(record.id)
  }

  /** Cierra el turno: sin esto, el registro seguiría aceptando eventos de un run terminado. */
  #finish(record: SessionRecord): void {
    const turn = record.turn
    if (turn !== undefined) this.#flush(record, turn)
    record.turn = undefined
    if (turn === undefined) return
    turn.controller.abort()
    turn.toolCalls.length = 0
    turn.calls.clear()
  }

  /** Asienta el turno como fallo del run. */
  #fail(record: SessionRecord, message: string): void {
    const turn = record.turn
    this.#finish(record)
    turn?.reject(new AcpError(JSON_RPC_INTERNAL_ERROR, message))
  }

  /** Escribe una actualización de sesión. */
  #update(record: SessionRecord, update: SessionUpdate): void {
    this.#connection.notify("session/update", { sessionId: record.id, update })
  }

  /**
   * Adopta una sesión recién montada.
   *
   * El plazo de la aprobación pasa al máximo de la plataforma: en un editor el diálogo lo cierra la
   * persona, y el proceso no puede distinguir «no lo ha mirado» de «no está». Es autoridad por sesión
   * y no toca a las demás.
   */
  #adopt(record: SessionRecord): void {
    const service = record.managed?.service("approval")
    if (service === undefined) {
      this.#diagnostics(
        "acp: this session composition does not mount approval; tool calls will not be reviewed",
      )
      return
    }
    try {
      service.update({ timeoutMs: ACP_APPROVAL_TIMEOUT_MS })
    } catch (error) {
      this.#diagnostics(`acp: could not extend the approval deadline: ${describe(error)}`)
    }
  }

  /** Cancela, drena y desmonta. Nunca lanza: se usa en rutas de cierre. */
  async #teardown(record: SessionRecord): Promise<void> {
    this.#cancelRecord(record)
    try {
      await record.managed?.dispose()
    } catch (error) {
      this.#diagnostics(`acp: disposing session ${record.id} failed: ${describe(error)}`)
    }
  }

  /**
   * Servidores MCP que esta sesión va a montar.
   *
   * Sin `clientMcp` se ignoran con aviso, que es el comportamiento de D187; con él se mapean a la
   * forma del contrato y los monta la composición de la sesión (M23).
   */
  #serversFor(params: SessionParams): readonly SessionMcpServer[] {
    const offered = Array.isArray(params.mcpServers) ? params.mcpServers : []
    if (offered.length === 0) return []
    if (!this.#clientMcp) {
      reportIgnoredServers(params, this.#diagnostics)
      return []
    }
    return mcpServersFromAcp(offered, this.#diagnostics)
  }

  /** Valida el `cwd` contra el workspace del proceso. */
  async #assertWorkspace(cwd: unknown): Promise<void> {
    if (typeof cwd !== "string" || cwd.length === 0) {
      throw new AcpError(JSON_RPC_INVALID_PARAMS, "cwd is required and must be an absolute path")
    }
    if (await this.#isSameDirectory(this.#workspace, cwd)) return
    throw new AcpError(
      JSON_RPC_INVALID_PARAMS,
      `cwd ${cwd} is outside this agent's workspace (${this.#workspace}). ` +
        `Run one agent process per workspace.`,
    )
  }

  /** El `cwd` de la cabecera y el pedido tienen que ser el mismo directorio. */
  async #assertSameDirectory(recorded: string, requested: string | unknown): Promise<void> {
    if (typeof requested !== "string") return
    if (await this.#isSameDirectory(recorded, requested)) return
    throw new AcpError(
      JSON_RPC_INVALID_PARAMS,
      `the session belongs to ${recorded}, not to ${requested}`,
    )
  }

  /**
   * Compara dos rutas de directorio.
   *
   * Con puerto de rutas se resuelven los enlaces simbólicos; sin él la comparación es léxica, que ya
   * unifica separadores, `.` y `..`. Un enlace distinto se rechaza: es el lado seguro.
   */
  async #isSameDirectory(a: string, b: string): Promise<boolean> {
    const left = await this.#canonical(a)
    const right = await this.#canonical(b)
    return this.#pathStyle === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right
  }

  async #canonical(path: string): Promise<string> {
    if (this.#pathPort !== undefined) {
      try {
        return await this.#pathPort.realPath(path)
      } catch {
        // Una ruta que no existe se compara como se escribió: el rechazo lo dará la comparación.
      }
    }
    return lexically(path, this.#pathStyle)
  }
}

/** Sesión tal como la lista `session/list`. */
export interface SessionSummaryLine {
  readonly sessionId: string
  readonly cwd: string
  readonly updatedAt: string
}

/** Parámetros comunes de `session/new`, `session/resume` y `session/load`. */
export interface SessionParams {
  readonly cwd?: unknown
  readonly mcpServers?: unknown
  readonly additionalDirectories?: unknown
  readonly systemPrompt?: unknown
}

export interface ResumeSessionParams extends SessionParams {
  readonly sessionId: string
}

/**
 * Rechaza lo que este servidor no anuncia y no puede cumplir en silencio.
 *
 * Un `systemPrompt` o unos `additionalDirectories` ignorados dejarían al usuario creyendo que su
 * configuración se aplicó, así que se rechazan con `-32602` y el motivo.
 *
 * Los `mcpServers` son el caso contrario: el editor los manda **siempre** —Zed reenvía los suyos sin
 * mirar `mcpCapabilities`— y rechazarlos deja el alta de sesión rota en cualquier instalación con un
 * servidor MCP configurado. No se montan, pero la sesión nace y el aviso va por `diagnostics`
 * (D187). Montarlos de verdad exige MCP por sesión, que es una capacidad y no un detalle de
 * transporte.
 */
export function validateSessionParams(params: SessionParams): void {
  if (Array.isArray(params.additionalDirectories) && params.additionalDirectories.length > 0) {
    throw new AcpError(
      JSON_RPC_INVALID_PARAMS,
      "additionalDirectories is not supported: one agent process serves one workspace",
    )
  }
  if (params.systemPrompt !== undefined && params.systemPrompt !== null) {
    throw new AcpError(
      JSON_RPC_INVALID_PARAMS,
      "systemPrompt is not supported: the instructions come from the deployment",
    )
  }
}

/**
 * Avisa de los servidores MCP que el cliente ofreció y no se montan.
 *
 * El aviso es explícito y por sesión —no un silencio—: quien mire `stderr` sabe que su configuración
 * de MCP del editor no está en juego, en vez de descubrirlo porque una tool no aparece.
 */
export function reportIgnoredServers(
  params: SessionParams,
  diagnostics: (line: string) => void,
): void {
  const servers = Array.isArray(params.mcpServers) ? params.mcpServers.length : 0
  if (servers === 0) return
  diagnostics(
    `acp: the client offered ${servers} MCP server(s); this deployment mounts MCP itself, so ` +
      `they are ignored (see dev-docs/modo-acp.md §4.2)`,
  )
}

/** Opciones de permiso: las cuatro de ACP, con los `always` solo si hay almacén de reglas. */
export function permissionOptions(
  scopes: readonly ApprovalScope[],
  request: ApprovalRequest,
): readonly PermissionOption[] {
  const what = describeRequest(request)
  const options: PermissionOption[] = [
    { optionId: "allow-once", name: `Allow ${what}`, kind: "allow_once" },
    { optionId: "reject-once", name: `Reject ${what}`, kind: "reject_once" },
  ]
  if (scopes.includes("workspace")) {
    options.push(
      { optionId: "allow-always", name: `Always allow ${what}`, kind: "allow_always" },
      { optionId: "reject-always", name: `Always reject ${what}`, kind: "reject_always" },
    )
  }
  return options
}

/**
 * Traduce los servidores MCP del cliente a la forma de la sesión (M23).
 *
 * Solo `stdio`: es el transporte que el protocolo exige a todo agente y el que usa un editor. Un
 * servidor HTTP se descarta con aviso, porque `mcpCapabilities.http` no se anuncia. El nombre se
 * sanea a `[A-Za-z0-9_-]{1,32}` —lo que exige el catálogo— y un duplicado se numera en vez de
 * perderse: dos servidores distintos no pueden compartir identidad.
 */
export function mcpServersFromAcp(
  offered: readonly unknown[],
  diagnostics: (line: string) => void,
): readonly SessionMcpServer[] {
  const servers: SessionMcpServer[] = []
  const used = new Set<string>()
  for (const entry of offered) {
    if (typeof entry !== "object" || entry === null) continue
    const record = entry as Record<string, unknown>
    const rawName = typeof record.name === "string" ? record.name : ""
    if (record.type === "http" || typeof record.url === "string") {
      diagnostics(
        `acp: MCP server ${
          rawName || "(unnamed)"
        } uses HTTP, which this agent does not offer; ignored`,
      )
      continue
    }
    if (typeof record.command !== "string" || record.command.length === 0) {
      diagnostics(`acp: MCP server ${rawName || "(unnamed)"} has no command; ignored`)
      continue
    }
    const name = uniqueName(sanitizeName(rawName), used)
    const args = Array.isArray(record.args) ? record.args.filter((v) => typeof v === "string") : []
    const env: Record<string, string> = {}
    if (Array.isArray(record.env)) {
      for (const variable of record.env) {
        if (typeof variable !== "object" || variable === null) continue
        const pair = variable as Record<string, unknown>
        if (typeof pair.name === "string" && typeof pair.value === "string") {
          env[pair.name] = pair.value
        }
      }
    }
    servers.push({
      name,
      command: record.command,
      ...(args.length === 0 ? {} : { args }),
      ...(Object.keys(env).length === 0 ? {} : { env }),
    })
  }
  return servers
}

/** Deja el nombre en la forma que acepta el catálogo MCP. */
function sanitizeName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 32)
  return cleaned.length === 0 ? "mcp" : cleaned
}

/** Un nombre repetido se numera: dos servidores distintos no pueden compartir identidad. */
function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name)
    return name
  }
  for (let index = 2; index < 100; index++) {
    const candidate = `${name}-${index}`.slice(0, 32)
    if (!used.has(candidate)) {
      used.add(candidate)
      return candidate
    }
  }
  used.add(name)
  return name
}

/** Frase corta de la operación, para el nombre de la opción. */
function describeRequest(request: ApprovalRequest): string {
  return request.tool === undefined ? request.kind : `${request.tool} (${request.kind})`
}

/** Traduce la opción elegida a la decisión y el ámbito que entiende la capacidad. */
export function decisionOf(
  outcome: RequestPermissionOutcome,
  options: readonly PermissionOption[],
): ApprovalDecision {
  if (outcome.outcome === "cancelled") return { outcome: "cancelled" }
  const chosen = options.find((option) => option.optionId === outcome.optionId)
  if (chosen === undefined) {
    // El protocolo dice que un desenlace desconocido no es una aprobación.
    return { outcome: "denied", reason: "the client selected an unknown option" }
  }
  switch (chosen.kind) {
    case "allow_once":
      return { outcome: "allowed", scope: "once" }
    case "allow_always":
      return { outcome: "allowed", scope: "workspace" }
    case "reject_once":
      return { outcome: "denied", scope: "once" }
    case "reject_always":
      return { outcome: "denied", scope: "workspace" }
  }
}

/** Cuerpo de la llamada en la solicitud de permiso: id, presentación y resumen de la operación. */
function permissionToolCall(
  toolCallId: string,
  call: HarnessToolCall | undefined,
  request: ApprovalRequest,
): ToolCallUpdate {
  const text = permissionText(request)
  const view = call === undefined ? undefined : toolCallFor(call)
  return {
    toolCallId,
    ...(view === undefined ? {} : { title: view.title, name: view.name, kind: view.kind }),
    ...(text === undefined
      ? {}
      : { content: [{ type: "content" as const, content: { type: "text" as const, text } }] }),
  }
}

/**
 * Texto que ve quien decide.
 *
 * Es el `summary` de la tool más el `details` si es corto. El input completo no viaja: la huella
 * basta para la auditoría y volcarlo en la tarjeta es la forma más rápida de que nadie la lea.
 */
function permissionText(request: ApprovalRequest): string | undefined {
  const details = request.details
  let detail: string | undefined
  if (typeof details === "string") detail = details
  else if (typeof details === "number" || typeof details === "boolean") detail = String(details)
  else if (details !== undefined && details !== null) {
    try {
      detail = JSON.stringify(details)
    } catch {
      detail = undefined
    }
  }
  const text = detail === undefined ? request.summary : `${request.summary}\n${detail}`
  if (text.length === 0) return undefined
  return text.length <= MAX_PERMISSION_TEXT ? text : `${text.slice(0, MAX_PERMISSION_TEXT)}…`
}

/** Lee el desenlace de la respuesta del cliente sin confiar en su forma. */
function readOutcome(response: unknown): RequestPermissionOutcome | undefined {
  if (typeof response !== "object" || response === null) return undefined
  const outcome = (response as Record<string, unknown>).outcome
  if (typeof outcome !== "object" || outcome === null) return undefined
  const record = outcome as Record<string, unknown>
  if (record.outcome === "cancelled") return { outcome: "cancelled" }
  if (record.outcome === "selected" && typeof record.optionId === "string") {
    return { outcome: "selected", optionId: record.optionId }
  }
  return undefined
}

/** Turno nuevo con su promesa de desenlace. */
function createTurn(requestId: AcpRequestId): Turn {
  let resolve!: (stop: StopReason) => void
  let reject!: (error: unknown) => void
  const done = new Promise<StopReason>((res, rej) => {
    resolve = res
    reject = rej
  })
  // Un rechazo sin observador sería un unhandled rejection si nadie espera el turno.
  done.catch(() => undefined)
  return {
    requestId,
    toolCalls: [],
    calls: new Map(),
    controller: new AbortController(),
    streamed: false,
    pending: "",
    timer: undefined,
    done,
    resolve,
    reject,
  }
}

/**
 * Normaliza una ruta sin tocar el disco.
 *
 * Quita separadores repetidos y finales, y resuelve `.` y `..` de forma léxica. `..` sobre la raíz se
 * queda en la raíz, como hace un sistema de archivos.
 */
export function lexically(path: string, style: PathStyle): string {
  const separator = style === "win32" ? "\\" : "/"
  const unified = style === "win32" ? path.replace(/\//g, "\\") : path
  const absolute = unified.startsWith(separator)
  const parts: string[] = []
  for (const part of unified.split(separator)) {
    if (part.length === 0 || part === ".") continue
    if (part === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop()
      else if (!absolute) parts.push("..")
      continue
    }
    parts.push(part)
  }
  const joined = parts.join(separator)
  return absolute ? `${separator}${joined}` : joined.length === 0 ? "." : joined
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
