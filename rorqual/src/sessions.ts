import { type Component, Context, type Fiber } from "@stroma/core"
import type {
  Agent,
  HarnessEvents,
  ManagedSession,
  Message,
  QuarantinedSession,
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
import { llmProvider, toolsProvider } from "./providers.ts"

export interface SessionStoreOptions {
  readonly directory?: string
  readonly createId?: () => string
  readonly now?: () => Date
  readonly fileSystem?: SessionFileSystem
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

interface SessionRecord {
  readonly type: "session"
  readonly id: string
  readonly createdAt: string
}

interface MessageRecord {
  readonly type: "message"
  readonly message: Message
}

export function sessionStoreComponent(options: SessionStoreOptions = {}): Component {
  const directory = options.directory ?? DEFAULT_DIRECTORY
  const createId = options.createId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => new Date())
  const fileSystem = options.fileSystem ?? denoFileSystem

  return {
    inject: ["llm", "tools", "events"],
    provide: ["sessionStore", "sessionRuns"],
    apply: async function* (ctx) {
      const store = new SessionStoreRuntime(
        directory,
        ctx.llm,
        ctx.tools,
        ctx.events,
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

/** Entrada del store: la sesión montada y su estado de ejecución. */
interface SessionEntry {
  readonly managed: ManagedSession
  status: "idle" | "running" | "removing"
  leases: number
}

class SessionStoreRuntime implements SessionStore, SessionRuns {
  readonly #directory: string
  readonly #llm: Parameters<typeof llmProvider>[0]
  readonly #tools: ToolSet
  readonly #events: HarnessEvents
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
    createId: () => string,
    now: () => Date,
    fileSystem: SessionFileSystem,
  ) {
    const normalized = directory.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
    this.#directory = normalized || (directory.startsWith("/") ? "/" : ".")
    this.#llm = llm
    this.#tools = tools
    this.#events = events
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
    try {
      for (const record of records) {
        this.#sessions.set(record.id, {
          managed: await this.#build(record.id, record.createdAt, record.messages),
          status: "idle",
          leases: 0,
        })
        this.#events.publish({ type: "session.restored", sessionId: record.id })
      }
    } catch (error) {
      await this.dispose()
      throw error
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
      throw new Error(`Invalid or duplicate session id: ${id}`)
    }
    const createdAt = this.#now().toISOString()
    const managed = await this.#build(id, createdAt, [])
    try {
      await appendRecord(this.#fileSystem, this.#path(id), { type: "session", id, createdAt })
    } catch (error) {
      await managed.dispose()
      throw error
    }
    this.#sessions.set(id, { managed, status: "idle", leases: 0 })
    this.#events.publish({ type: "session.created", sessionId: id })
    return managed
  }

  get(id: string): ManagedSession | undefined {
    return this.#sessions.get(id)?.managed
  }

  list(): readonly SessionInfo[] {
    return [...this.#sessions.values()]
      .map(({ managed }) => ({ id: managed.id, createdAt: managed.createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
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
    if (!entry) throw new Error(`Unknown session: ${id}`)
    if (entry.status !== "idle") throw new Error(`Session is ${entry.status}: ${id}`)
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
    if (entry.status !== "idle") throw new Error(`Cannot delete a ${entry.status} session: ${id}`)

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
      await entry.managed.dispose()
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
    await Promise.all(entries.map((entry) => entry.managed.dispose()))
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

  async #build(
    id: string,
    createdAt: string,
    initialMessages: readonly Message[],
  ): Promise<ManagedSession> {
    const ctx = Context.create()
    const messages = [...initialMessages]
    const messageListeners = new Set<(message: Message) => void>()
    const session: Session = {
      messages: () => messages.slice(),
      append: async (message) => {
        await appendRecord(this.#fileSystem, this.#path(id), { type: "message", message })
        messages.push(message)
        for (const listener of [...messageListeners]) listener(message)
      },
    }
    const tools = this.#toolDefinitions()
    const fibers: Fiber[] = [
      ctx.use(llmProvider(this.#llm)),
      ctx.use(toolsProvider(tools)),
      ctx.use({
        inject: [],
        provide: ["session"],
        apply: async function* (scope) {
          yield scope.provide("session", session)
        },
      }),
    ]
    try {
      await Promise.all(fibers.map((fiber) => fiber.await()))
      const agentFiber = ctx.use(agentComponent())
      await agentFiber.await()
      const agent: Agent = ctx.agent
      return {
        id,
        createdAt,
        session,
        agent,
        tools: this.#tools,
        onMessage(listener) {
          messageListeners.add(listener)
          return () => messageListeners.delete(listener)
        },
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

  #toolDefinitions(): ToolDefinition[] {
    return this.#tools.list().map((definition) => ({
      ...definition,
      execute: (input, signal) => this.#tools.execute(definition.name, input, signal),
    }))
  }
}

async function appendRecord(
  fileSystem: SessionFileSystem,
  path: string,
  record: SessionRecord | MessageRecord,
): Promise<void> {
  await fileSystem.appendTextFile(path, `${JSON.stringify(record)}\n`)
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
  const messages: Message[] = []
  for (const line of lines) {
    if (!line) continue
    const record: unknown = JSON.parse(line)
    if (!isRecord(record)) throw new Error(`Invalid session record in ${path}`)
    if (
      record.type === "session" && record.id === expectedId && typeof record.createdAt === "string"
    ) {
      createdAt ??= record.createdAt
    } else if (record.type === "message" && isMessage(record.message)) {
      messages.push(record.message)
    } else {
      throw new Error(`Invalid session record in ${path}`)
    }
  }
  if (!createdAt) throw new Error(`Session metadata is missing in ${path}`)
  return { createdAt, messages }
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

const denoFileSystem: SessionFileSystem = {
  async ensureDirectory(path) {
    await Deno.mkdir(path, { recursive: true })
  },
  async listFiles(path) {
    const files: string[] = []
    for await (const entry of Deno.readDir(path)) {
      if (entry.isFile) files.push(entry.name)
    }
    return files
  },
  readTextFile: async (path) => {
    try {
      return await Deno.readTextFile(path)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return undefined
      throw error
    }
  },
  async appendTextFile(path, content) {
    await Deno.writeFile(path, new TextEncoder().encode(content), { append: true, create: true })
  },
  async rename(from, to) {
    try {
      await Deno.rename(from, to)
      return true
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false
      throw error
    }
  },
  remove: (path) => Deno.remove(path),
}
