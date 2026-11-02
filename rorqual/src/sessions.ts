import { type Component, Context, type Services } from "@stroma/core"
import type {
  Agent,
  HarnessEvents,
  ManagedSession,
  Message,
  OperationMetadata,
  QuarantinedSession,
  Reversibility,
  Session,
  SessionInfo,
  SessionLease,
  SessionRuns,
  SessionStatus,
  SessionStore,
  ToolDefinition,
  ToolSet,
} from "./contracts.ts"
import { agentComponent } from "./agent.ts"
import { HarnessError } from "./errors.ts"
import { llmProvider, toolsProvider } from "./providers.ts"

export interface SessionStoreOptions {
  readonly directory?: string
  readonly createId?: () => string
  readonly now?: () => Date
  /**
   * Puerto de almacenamiento de sesiones. **Obligatorio**: el harness no escribe en el filesystem
   * del proceso por su cuenta. La plataforma lo entrega desde fuera.
   */
  readonly fileSystem: SessionFileSystem
  /**
   * Lo que una sesión **es**: los componentes que se montan en su árbol.
   *
   * Debe publicar `agent`. Por defecto, `[agentComponent()]`. Es el punto de extensión de las
   * capacidades por sesión (`fs`, `approval`, …) sin tocar este módulo.
   */
  readonly composition?: Component | readonly Component[]
}

/** Configuración que recibe cada componente de la composición de sesión. */
export interface SessionConfig {
  readonly id: string
  readonly createdAt: string
}

export interface SessionFileSystem {
  ensureDirectory(path: string): Promise<void>
  listFiles(path: string): Promise<readonly string[]>
  /** Devuelve `undefined` si el archivo no existe, en vez de lanzar. */
  readTextFile(path: string): Promise<string | undefined>
  appendTextFile(path: string, content: string): Promise<void>
  /** Mueve un archivo. Devuelve `false` si el origen no existe. */
  rename(from: string, to: string): Promise<boolean>
  remove(path: string): Promise<void>
}

const DEFAULT_DIRECTORY = ".rorqual/sessions"
const SESSION_ID = /^[a-zA-Z0-9_-]+$/

/**
 * Versión del formato de sesión que escribe este harness.
 *
 * - **v0** es el formato anterior a M2: la cabecera no declara versión.
 * - **v1** añade `v` a la cabecera. La forma de los mensajes y de la auditoría no cambia; la versión
 *   declara quién escribió el archivo y habilita los migradores.
 *
 * Un archivo **conserva la versión con la que nació**: abrirlo no lo reescribe, y los registros que
 * se le añaden son válidos para esa versión. Un bump que cambie la forma de los registros —el árbol
 * de v2, por ejemplo— tendrá que decidir entonces cómo actualiza un archivo viejo; hoy no hace falta
 * porque v0 y v1 comparten los mismos registros.
 */
export const SESSION_FORMAT_VERSION = 1

interface SessionRecord {
  readonly type: "session"
  readonly v: number
  readonly id: string
  readonly createdAt: string
}

interface MessageRecord {
  readonly type: "message"
  readonly message: Message
}

/**
 * Registro de auditoría de una operación mediada (6.5).
 *
 * No es transcript: `readSessionFile` lo acepta y lo salta, así que la sesión se relee con los
 * mismos mensajes. Es un cambio de formato **no compatible hacia atrás**: un binario anterior a la
 * 6.5 encuentra un tipo que no conoce y pone el `.jsonl` en cuarentena, que es no destructiva.
 */
interface OperationRecord {
  readonly type: "operation"
  readonly service: string
  readonly operation: string
  readonly reversibility: Reversibility
}

/** Todo lo que puede aparecer en el `.jsonl` de una sesión. */
type SessionLogRecord = SessionRecord | MessageRecord | OperationRecord

export function sessionStoreComponent(options: SessionStoreOptions): Component {
  const directory = options.directory ?? DEFAULT_DIRECTORY
  const createId = options.createId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => new Date())
  if (options.fileSystem === undefined) {
    throw new TypeError("sessionStoreComponent requires a fileSystem port")
  }
  const fileSystem = options.fileSystem
  const composition = toComposition(options.composition)

  return {
    inject: ["llm", "tools", "events"],
    provide: ["sessionStore", "sessionRuns"],
    apply: async function* (ctx) {
      const store = new SessionStoreRuntime(
        directory,
        ctx.llm,
        ctx.tools,
        ctx.events,
        composition,
        createId,
        now,
        fileSystem,
      )
      await store.restore()
      yield () => store.dispose()
      yield ctx.provide("sessionStore", store)
      yield ctx.provide("sessionRuns", store)
    },
  }
}

/** Normaliza la composición: un componente suelto, una lista, o el agente por defecto. */
function toComposition(
  composition: Component | readonly Component[] | undefined,
): readonly Component[] {
  if (!composition) return [agentComponent()]
  return Array.isArray(composition) ? composition : [composition as Component]
}

/** Entrada del store: metadata siempre disponible, árbol montado solo si se abrió. */
interface SessionEntry {
  readonly id: string
  readonly createdAt: string
  /** Transcript validado pendiente de montar; se libera al abrir la sesión. */
  messages?: readonly Message[]
  managed?: ManagedSession
  /** Montaje en vuelo, para que dos aperturas simultáneas no construyan dos árboles. */
  opening?: Promise<ManagedSession>
  status: "idle" | "running" | "removing"
  leases: number
  /** Lectores largos vivos (streams). No cambian el estado, pero bloquean el borrado. */
  readers: number
}

class SessionStoreRuntime implements SessionStore, SessionRuns {
  readonly #directory: string
  readonly #llm: Parameters<typeof llmProvider>[0]
  readonly #tools: ToolSet
  readonly #events: HarnessEvents
  readonly #composition: readonly Component[]
  readonly #createId: () => string
  readonly #now: () => Date
  readonly #fileSystem: SessionFileSystem
  readonly #sessions = new Map<string, SessionEntry>()
  readonly #quarantined = new Map<string, QuarantinedSession>()
  #disposed = false

  constructor(
    directory: string,
    llm: Parameters<typeof llmProvider>[0],
    tools: ToolSet,
    events: HarnessEvents,
    composition: readonly Component[],
    createId: () => string,
    now: () => Date,
    fileSystem: SessionFileSystem,
  ) {
    const normalized = directory.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
    this.#directory = normalized || (directory.startsWith("/") ? "/" : ".")
    this.#llm = llm
    this.#tools = tools
    this.#events = events
    this.#composition = composition
    this.#createId = createId
    this.#now = now
    this.#fileSystem = fileSystem
  }

  async restore(): Promise<void> {
    await this.#fileSystem.ensureDirectory(this.#directory)
    const records: Array<{ id: string; createdAt: string; messages: Message[] }> = []
    for (const name of await this.#fileSystem.listFiles(this.#directory)) {
      if (name.endsWith(".deleting")) {
        // Tumba de un borrado interrumpido: se completa la intención original. Best-effort, porque
        // el arranque no debe depender de poder limpiar un archivo.
        await this.#fileSystem.remove(this.#file(name)).catch(() => undefined)
        continue
      }
      if (!name.endsWith(".jsonl")) continue
      const id = name.slice(0, -".jsonl".length)
      if (!SESSION_ID.test(id)) continue
      try {
        const parsed = await readSessionFile(this.#fileSystem, this.#path(id), id)
        // `undefined` significa que el archivo desapareció entre listar y leer: no hay transcript
        // que recuperar ni archivo que apartar.
        if (parsed) records.push({ id, ...parsed })
      } catch (error) {
        // Un archivo ilegible se aparta y el arranque continúa: los datos de una sesión nunca
        // deben impedir abrir el harness.
        await this.#quarantine(id, error)
      }
    }
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    for (const record of records) {
      // El arranque solo lee y valida transcripts: el árbol se monta en el primer `open()`. Así,
      // abrir el harness con N sesiones no construye N árboles.
      this.#sessions.set(record.id, {
        id: record.id,
        createdAt: record.createdAt,
        messages: record.messages,
        status: "idle",
        leases: 0,
        readers: 0,
      })
      this.#events.publish({ type: "session.restored", sessionId: record.id })
    }
  }

  /**
   * Aparta un `.jsonl` ilegible para que no impida arrancar.
   *
   * La cuarentena es no destructiva y best-effort: el archivo se mueve a `<id>.jsonl.corrupt` y
   * queda disponible para inspección o borrado manual. Si el movimiento falla, la sesión se omite
   * igualmente y el motivo queda registrado.
   */
  async #quarantine(id: string, error: unknown): Promise<void> {
    const path = this.#path(id)
    const message = error instanceof Error ? error.message : String(error)
    let moved = false
    let failure: string | undefined
    try {
      moved = await this.#fileSystem.rename(path, `${path}.corrupt`)
    } catch (renameError) {
      failure = renameError instanceof Error ? renameError.message : String(renameError)
    }
    // Si el origen ya no existe, no hay nada que apartar. Si el movimiento falló, la sesión se omite
    // igualmente: el arranque no depende de la cuarentena.
    if (!moved && failure === undefined) return
    const detail = failure === undefined ? message : `${message} | cuarentena fallida: ${failure}`
    this.#quarantined.set(id, { id, file: `${id}.jsonl.corrupt`, error: detail })
    this.#events.publish({ type: "session.corrupt", sessionId: id, error: detail })
  }

  async create(): Promise<ManagedSession> {
    this.#assertLive()
    const id = this.#createId()
    if (!SESSION_ID.test(id) || this.#sessions.has(id)) {
      throw new HarnessError("invalid_input", `Invalid or duplicate session id: ${id}`)
    }
    const createdAt = this.#now().toISOString()
    const entry: SessionEntry = {
      id,
      createdAt,
      status: "idle",
      leases: 0,
      readers: 0,
      messages: [],
    }
    const managed = await this.#build(entry)
    try {
      await appendRecord(this.#fileSystem, this.#path(id), {
        type: "session",
        v: SESSION_FORMAT_VERSION,
        id,
        createdAt,
      })
    } catch (error) {
      await managed.dispose()
      throw error
    }
    entry.managed = managed
    entry.messages = undefined
    this.#sessions.set(id, entry)
    this.#events.publish({ type: "session.created", sessionId: id })
    return managed
  }

  /**
   * Abre una sesión: monta su árbol la primera vez y devuelve la misma instancia después.
   *
   * Es la operación que materializa una sesión recuperada del disco; `list()` no la necesita.
   */
  async open(id: string): Promise<ManagedSession | undefined> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    if (entry.managed) return entry.managed
    if (entry.opening) return await entry.opening
    if (entry.status !== "idle") return undefined

    const opening = this.#open(entry)
    entry.opening = opening
    try {
      return await opening
    } finally {
      entry.opening = undefined
    }
  }

  async #open(entry: SessionEntry): Promise<ManagedSession> {
    const managed = await this.#build(entry)
    // El borrado pudo empezar mientras se montaba el árbol: se desmonta y no se publica. Es
    // conflicto de estado, no fallo interno: el transporte responde 409 con código estable.
    if (entry.status !== "idle") {
      await managed.dispose()
      throw new HarnessError("conflict", `Session is ${entry.status}: ${entry.id}`)
    }
    entry.managed = managed
    entry.messages = undefined
    return managed
  }

  list(): readonly SessionInfo[] {
    return [...this.#sessions.values()]
      .map(({ id, createdAt }) => ({ id, createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  mounted(id: string): ManagedSession | undefined {
    return this.#sessions.get(id)?.managed
  }

  /**
   * Transcript de una sesión sin montar su árbol.
   *
   * Si la sesión ya está abierta, el transcript vivo es la fuente de verdad; si no, se devuelve el
   * que se validó al recuperar del disco. Así un transporte puede servir historial sin materializar
   * la sesión, que es la garantía que D61 dio a `list()`.
   */
  history(id: string): readonly Message[] | undefined {
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    if (entry.managed) return entry.managed.session.messages()
    return [...entry.messages ?? []]
  }

  quarantined(): readonly QuarantinedSession[] {
    return [...this.#quarantined.values()].sort((a, b) => a.id.localeCompare(b.id))
  }

  status(id: string): SessionStatus {
    return this.#sessions.get(id)?.status ?? "missing"
  }

  /**
   * Adquiere el derecho exclusivo de ejecución de una sesión.
   *
   * Es sincrónico a propósito: la comprobación y la transición ocurren en el mismo tick, así que no
   * hay ventana entre “está libre” y “queda ocupada”.
   */
  acquire(id: string): SessionLease {
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    entry.leases += 1
    entry.status = "running"
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        entry.leases -= 1
        if (entry.status === "running" && entry.leases === 0) entry.status = "idle"
      },
    }
  }

  /**
   * Adquiere un derecho de lectura para un observador largo.
   *
   * Comparte la comprobación sincrónica de `acquire`, pero no toca el estado de ejecución: leer una
   * sesión que corre es legítimo. A cambio, mientras haya lectores vivos, `remove` falla con
   * conflicto, así que un stream abierto no puede quedarse transmitiendo una sesión borrada (P8.7).
   */
  acquireRead(id: string): SessionLease {
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.status === "removing") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    entry.readers += 1
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        entry.readers -= 1
      },
    }
  }

  /**
   * Borra una sesión y su transcript.
   *
   * El estado pasa a `removing` de forma sincrónica, así que no se puede adquirir ni volver a borrar
   * mientras dura. El transcript se mueve primero a una tumba (`<id>.jsonl.deleting`): si el árbol
   * no se puede desmontar, el archivo vuelve a su nombre y la sesión queda como estaba. Si el
   * proceso muere en medio, el arranque encuentra la tumba y completa el borrado.
   */
  async remove(id: string): Promise<boolean> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) return false
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Cannot delete a ${entry.status} session: ${id}`)
    }
    if (entry.readers > 0) {
      throw new HarnessError("conflict", `Cannot delete a session with active readers: ${id}`)
    }

    entry.status = "removing"
    const path = this.#path(id)
    const tombstone = `${path}.deleting`
    let moved: boolean
    try {
      moved = await this.#fileSystem.rename(path, tombstone)
    } catch (error) {
      entry.status = "idle"
      throw error
    }

    try {
      await entry.managed?.dispose()
    } catch (error) {
      let detail = error instanceof Error ? error.message : String(error)
      if (moved) {
        try {
          await this.#fileSystem.rename(tombstone, path)
        } catch (rollbackError) {
          const reason = rollbackError instanceof Error
            ? rollbackError.message
            : String(rollbackError)
          detail += ` | no se pudo restaurar el transcript: ${reason}`
        }
      }
      entry.status = "idle"
      throw new Error(`Cannot delete session ${id}: ${detail}`, { cause: error })
    }

    this.#sessions.delete(id)
    if (moved) {
      // Best-effort: la sesión ya no está en memoria y un arranque posterior limpia la tumba, así
      // que el borrado se considera completo aunque el archivo no se pueda eliminar ahora.
      await this.#fileSystem.remove(tombstone).catch(() => undefined)
    }
    this.#events.publish({ type: "session.deleted", sessionId: id })
    return true
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    const entries = [...this.#sessions.values()]
    this.#sessions.clear()
    // Una sesión que nunca se abrió no tiene árbol que desmontar.
    await Promise.all(entries.flatMap((entry) => entry.managed ? [entry.managed.dispose()] : []))
  }

  #assertLive(): void {
    if (this.#disposed) throw new Error("Session store is disposed")
  }

  #file(name: string): string {
    return `${this.#directory}${this.#directory.endsWith("/") ? "" : "/"}${name}`
  }

  #path(id: string): string {
    return this.#file(`${id}.jsonl`)
  }

  async #build(entry: SessionEntry): Promise<ManagedSession> {
    const { id, createdAt } = entry
    const ctx = Context.create()
    const messages = [...entry.messages ?? []]
    const messageListeners = new Set<(message: Message) => void>()
    // Ámbito de hooks de la sesión: el waterfall `tools.pre_execute` de una sesión no despierta a
    // los observadores de otra, mientras que publicar sigue publicando en el bus del harness, que
    // es el que alimenta el stream de transporte (D86).
    const events = this.#events.scope()
    // Las escrituras del transcript y de la auditoría se serializan en una cola: dos `append`
    // concurrentes al mismo archivo podrían intercalar registros. Un fallo no rompe la cadena —la
    // escritura siguiente espera al cierre de esta, no a su éxito—, pero sí se propaga a su llamador.
    let writes: Promise<void> = Promise.resolve()
    const write = (record: SessionLogRecord): Promise<void> => {
      const next = writes.then(() => appendRecord(this.#fileSystem, this.#path(id), record))
      writes = next.catch(() => {})
      return next
    }
    const session: Session = {
      messages: () => messages.slice(),
      append: async (message) => {
        await write({ type: "message", message })
        messages.push(message)
        for (const listener of [...messageListeners]) listener(message)
      },
    }
    // El store es dueño del transcript: lo publica en el árbol y la composición lo consume.
    const config: SessionConfig = { id, createdAt }
    const sessionProvider: Component = {
      inject: [],
      provide: ["session"],
      apply: async function* (scope) {
        yield scope.provide("session", session)
      },
    }
    // El ámbito también se publica: una capacidad de la composición (approval) observa y publica
    // por `ctx.events` sin conocer al store.
    const eventsProvider: Component = {
      inject: [],
      provide: ["events"],
      apply: async function* (scope) {
        yield scope.provide("events", events)
      },
    }
    // Auditoría de operaciones (6.5): cada capacidad emite `{ service, operation, reversibility }`
    // por el hook y el store, que es dueño del `.jsonl`, lo persiste. La retirada se cede como
    // etapa del efecto, así que descargar la sesión deja de escribir; un fallo del observador se
    // cuenta en `observerErrors()` y no tumba la operación, como cualquier otro hook.
    const auditProvider: Component = {
      inject: [],
      provide: [],
      apply: async function* () {
        yield events.on("capability.operation", (metadata) => {
          if (!isOperationMetadata(metadata)) {
            // Una emisión malformada es un defecto de una capacidad, no del log: se reporta como
            // fallo de observador y no se escribe un registro que el lector tendría que rechazar.
            throw new TypeError("capability.operation received malformed metadata")
          }
          // El registro se construye campo a campo y no con spread: una emisión con un `type`
          // propio sobrescribiría el tipo y el lector vería un `message` sin mensaje —o cualquier
          // otro registro— y pondría la sesión en cuarentena (A1 de la auditoría de la 6.5).
          return write({
            type: "operation",
            service: metadata.service,
            operation: metadata.operation,
            reversibility: metadata.reversibility,
          })
        })
      },
    }
    try {
      // Fase 1: dependencias compartidas y transcript. Se esperan antes de montar la composición,
      // porque una fiber no se activa hasta que sus `inject` están disponibles y `await()` no
      // espera a una fiber que todavía no puede activarse.
      await Promise.all([
        ctx.use(llmProvider(this.#llm)).await(),
        ctx.use(toolsProvider(this.#toolDefinitions(), { events, sessionId: id })).await(),
        ctx.use(sessionProvider).await(),
        ctx.use(eventsProvider).await(),
        ctx.use(auditProvider).await(),
      ])
      // Fase 2: la composición, en orden de declaración. Cada componente puede depender de los
      // anteriores, que a esta altura ya están activos.
      for (const component of this.#composition) {
        await ctx.use(component, config).await()
      }
      const agent = ctx.get("agent") as Agent | undefined
      if (!agent) throw new Error(`Session composition did not provide 'agent': ${id}`)
      return {
        id,
        createdAt,
        session,
        agent,
        // El mismo ToolSet que resuelve el agente, no el del árbol principal.
        tools: ctx.tools,
        onMessage(listener) {
          messageListeners.add(listener)
          return () => messageListeners.delete(listener)
        },
        service: <K extends keyof Services & string>(key: K): Services[K] | undefined =>
          ctx.get(key) as Services[K] | undefined,
        async dispose() {
          messageListeners.clear()
          await ctx.fiber.dispose()
        },
      }
    } catch (error) {
      await ctx.fiber.dispose()
      throw error
    }
  }

  /**
   * Definiciones que hereda el árbol de cada sesión.
   *
   * Se copian con `definitions()` y no con `list()`: la superficie del modelo no lleva ni la
   * ejecución ni la política, así que una tool con `approval` declarado en el árbol raíz pasaría a
   * ejecutarse sin autorización si el registro de la sesión la perdiera (falla abierto).
   *
   * La copia **es dueña de su ejecución**: la tool corre con el cuerpo de la definición y no vuelve
   * a pasar por el registro raíz. Si pasara, el registro raíz la autorizaría por segunda vez —y,
   * como el árbol raíz no monta el bus de la sesión, la negaría siempre—: el seam de autorización
   * vive en el registro del árbol donde la tool corre, no en la cadena. La contrapartida es que una
   * baja en el registro raíz no retira la tool de un árbol de sesión ya montado; cada registro
   * resuelve altas y bajas contra sí mismo (D87).
   */
  #toolDefinitions(): readonly ToolDefinition[] {
    return this.#tools.definitions()
  }
}

async function appendRecord(
  fileSystem: SessionFileSystem,
  path: string,
  record: SessionLogRecord,
): Promise<void> {
  await fileSystem.appendTextFile(path, `${JSON.stringify(record)}\n`)
}

/**
 * Estado de una sesión recién leída, antes de aplicar los migradores.
 *
 * Es lo que un migrador transforma: la versión de origen, la cabecera y el transcript. La auditoría
 * no viaja aquí porque no es transcript; por eso abrir una sesión nunca reescribe el archivo y no
 * puede perder registros `operation`.
 */
interface SessionFormatState {
  readonly version: number
  readonly createdAt: string
  readonly messages: readonly Message[]
}

type SessionMigrator = (state: SessionFormatState) => SessionFormatState

/**
 * Migradores puros `vN → vN+1`.
 *
 * Cada uno sube exactamente una versión, y la cadena se aplica hasta la actual. Son puros a
 * propósito: operan sobre el estado en memoria, no sobre el archivo, así que una migración fallida
 * no puede dejar una sesión a medio escribir. v0→v1 solo declara la versión; los registros no
 * cambian.
 */
const SESSION_MIGRATORS: Readonly<Record<number, SessionMigrator>> = {
  0: (state) => ({ ...state, version: 1 }),
}

/**
 * Aplica la cadena de migradores hasta la versión actual.
 *
 * Un migrador que no avanza se trata como defecto y no como bucle infinito: el archivo se aparta en
 * cuarentena en vez de colgar el arranque.
 */
function migrateSession(state: SessionFormatState, path: string): SessionFormatState {
  let current = state
  while (current.version < SESSION_FORMAT_VERSION) {
    const migrate = SESSION_MIGRATORS[current.version]
    if (migrate === undefined) {
      throw new Error(`No session migrator from version ${current.version} in ${path}`)
    }
    const next = migrate(current)
    if (next.version <= current.version) {
      throw new Error(`Session migrator from version ${current.version} did not advance in ${path}`)
    }
    current = next
  }
  return current
}

/**
 * Lee la versión de la cabecera.
 *
 * Una cabecera sin `v` es una sesión v0: el formato anterior a M2. Una versión futura no es ilegible
 * en abstracto, pero sí para este binario, así que se aparta en cuarentena —no destructiva— en vez
 * de interpretarla como la actual.
 */
function readSessionVersion(record: Record<string, unknown>, path: string): number {
  if (record.v === undefined) return 0
  if (typeof record.v !== "number" || !Number.isInteger(record.v) || record.v < 0) {
    throw new Error(`Invalid session version in ${path}`)
  }
  if (record.v > SESSION_FORMAT_VERSION) {
    throw new Error(
      `Unsupported session version ${record.v} in ${path}: this harness reads up to ${SESSION_FORMAT_VERSION}`,
    )
  }
  return record.v
}

async function readSessionFile(
  fileSystem: SessionFileSystem,
  path: string,
  expectedId: string,
): Promise<{ createdAt: string; messages: Message[] } | undefined> {
  const content = await fileSystem.readTextFile(path)
  if (content === undefined) return undefined
  const lines = content.split("\n")
  if (!content.endsWith("\n")) lines.pop()
  let createdAt: string | undefined
  let version: number | undefined
  const messages: Message[] = []
  for (const line of lines) {
    if (!line) continue
    const record: unknown = JSON.parse(line)
    if (!isRecord(record)) throw new Error(`Invalid session record in ${path}`)
    if (
      record.type === "session" && record.id === expectedId && typeof record.createdAt === "string"
    ) {
      createdAt ??= record.createdAt
      version ??= readSessionVersion(record, path)
    } else if (record.type === "message" && isMessage(record.message)) {
      messages.push(record.message)
    } else if (record.type === "operation" && isOperationMetadata(record)) {
      // La auditoría no es transcript: se acepta y se salta. Un registro `operation` malformado sí
      // invalida el archivo, como cualquier otro registro que la sesión no sabe leer.
    } else {
      throw new Error(`Invalid session record in ${path}`)
    }
  }
  if (!createdAt || version === undefined) throw new Error(`Session metadata is missing in ${path}`)
  const migrated = migrateSession({ version, createdAt, messages }, path)
  return { createdAt: migrated.createdAt, messages: [...migrated.messages] }
}

/**
 * Valida la forma de un mensaje restaurado.
 *
 * Se comprueban los tipos de todos los campos opcionales, incluidas las tool calls. No se exige la
 * coherencia de protocolo (por ejemplo, que un mensaje `tool` traiga `toolCallId`): apartar una
 * sesión entera por eso sería desproporcionado, y el proveedor lo rechazaría de forma visible.
 */
function isMessage(value: unknown): value is Message {
  if (!isRecord(value)) return false
  if (value.role !== "user" && value.role !== "assistant" && value.role !== "tool") return false
  if (typeof value.content !== "string") return false
  if (value.name !== undefined && typeof value.name !== "string") return false
  if (value.toolCallId !== undefined && typeof value.toolCallId !== "string") return false
  if (value.toolCalls === undefined) return true
  if (!Array.isArray(value.toolCalls)) return false
  return value.toolCalls.every((call) =>
    isRecord(call) && typeof call.id === "string" && typeof call.name === "string"
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * Valida la metadata de una operación antes de escribirla.
 *
 * El hook la tipa, pero lo que llega en ejecución es lo que despachó un componente: una emisión sin
 * `service`, sin `operation` o con una clase que no existe no puede entrar en el log, porque
 * `readSessionFile` la rechazaría y apartaría la sesión entera por un registro de auditoría.
 */
function isOperationMetadata(value: unknown): value is OperationMetadata {
  if (!isRecord(value)) return false
  if (typeof value.service !== "string" || value.service.length === 0) return false
  if (typeof value.operation !== "string" || value.operation.length === 0) return false
  return value.reversibility === "reversible" || value.reversibility === "compensable" ||
    value.reversibility === "irreversible"
}
