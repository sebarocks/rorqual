import { type Component, Context, type Fiber } from "@stroma/core"
import type {
  Agent,
  HarnessEvents,
  ManagedSession,
  Message,
  Session,
  SessionInfo,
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
  readTextFile(path: string): Promise<string>
  appendTextFile(path: string, content: string): Promise<void>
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
    provide: ["sessionStore"],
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
    },
  }
}

class SessionStoreRuntime implements SessionStore {
  readonly #directory: string
  readonly #llm: Parameters<typeof llmProvider>[0]
  readonly #tools: ToolSet
  readonly #events: HarnessEvents
  readonly #createId: () => string
  readonly #now: () => Date
  readonly #fileSystem: SessionFileSystem
  readonly #sessions = new Map<string, ManagedSession>()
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
    this.#directory = directory.replace(/\/+$/, "") || (directory.startsWith("/") ? "/" : ".")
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
      if (!name.endsWith(".jsonl")) continue
      const id = name.slice(0, -".jsonl".length)
      if (!SESSION_ID.test(id)) continue
      records.push({ id, ...await readSessionFile(this.#fileSystem, this.#path(id), id) })
    }
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    try {
      for (const record of records) {
        this.#sessions.set(
          record.id,
          await this.#build(record.id, record.createdAt, record.messages),
        )
      }
    } catch (error) {
      await this.dispose()
      throw error
    }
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
    this.#sessions.set(id, managed)
    this.#events.publish({ type: "session.created", sessionId: id })
    return managed
  }

  get(id: string): ManagedSession | undefined {
    return this.#sessions.get(id)
  }

  list(): readonly SessionInfo[] {
    return [...this.#sessions.values()]
      .map(({ id, createdAt }) => ({ id, createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  async remove(id: string): Promise<boolean> {
    this.#assertLive()
    const managed = this.#sessions.get(id)
    if (!managed) return false
    await this.#fileSystem.remove(this.#path(id))
    this.#sessions.delete(id)
    await managed.dispose()
    this.#events.publish({ type: "session.deleted", sessionId: id })
    return true
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    const sessions = [...this.#sessions.values()]
    this.#sessions.clear()
    await Promise.all(sessions.map((session) => session.dispose()))
  }

  #assertLive(): void {
    if (this.#disposed) throw new Error("Session store is disposed")
  }

  #path(id: string): string {
    return `${this.#directory}${this.#directory.endsWith("/") ? "" : "/"}${id}.jsonl`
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
): Promise<{ createdAt: string; messages: Message[] }> {
  const content = await fileSystem.readTextFile(path)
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

function isMessage(value: unknown): value is Message {
  return isRecord(value) &&
    (value.role === "user" || value.role === "assistant" || value.role === "tool") &&
    typeof value.content === "string"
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
  readTextFile: (path) => Deno.readTextFile(path),
  async appendTextFile(path, content) {
    await Deno.writeFile(path, new TextEncoder().encode(content), { append: true, create: true })
  },
  remove: (path) => Deno.remove(path),
}
