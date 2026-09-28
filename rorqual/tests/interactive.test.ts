import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "@stroma/core"
import {
  cliComponent,
  eventsComponent,
  type Llm,
  llmProvider,
  runManagerComponent,
  type SessionFileSystem,
  sessionStoreComponent,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"

Deno.test("interactive sessions have isolated transcripts and publish run events", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete({ messages }) {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content
      return Promise.resolve({ content: `answer:${input}` })
    },
  })
  const events: string[] = []
  ctx.events.subscribe((event) => events.push(event.type))
  const first = await ctx.sessionStore.create()
  const second = await ctx.sessionStore.create()

  const firstRun = ctx.runManager.start(first.id, "alpha")
  const secondRun = ctx.runManager.start(second.id, "beta")
  assertEquals(await firstRun.done, { status: "completed", answer: "answer:alpha" })
  assertEquals(await secondRun.done, { status: "completed", answer: "answer:beta" })
  assertEquals(first.session.messages().map(({ content }) => content), ["alpha", "answer:alpha"])
  assertEquals(second.session.messages().map(({ content }) => content), ["beta", "answer:beta"])
  assertEquals(events.filter((type) => type === "run.completed").length, 2)

  await ctx.fiber.dispose()
})

Deno.test("run manager rejects a second run on one session and cancels the active run", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  await installInteractive(ctx, fileSystem, {
    complete({ signal }) {
      markStarted()
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    },
  })
  const session = await ctx.sessionStore.create()
  const run = ctx.runManager.start(session.id, "wait")
  await started

  assertThrows(() => ctx.runManager.start(session.id, "overlap"), Error, "already running")
  await assertRejects(
    () => ctx.runManager.removeSession(session.id),
    Error,
    "Cannot delete a running session",
  )
  assertEquals(ctx.runManager.cancel(session.id), true)
  assertEquals(await run.done, { status: "cancelled" })
  assertEquals(ctx.runManager.active(session.id), undefined)
  assertEquals(session.session.messages().map(({ content }) => content), ["wait"])

  await ctx.fiber.dispose()
})

Deno.test("run manager correlates assistant tool calls and results with the run", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let completion = 0
  await installInteractive(ctx, fileSystem, {
    complete() {
      completion++
      return Promise.resolve(
        completion === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "calculate", input: "1 + 2" }] }
          : { content: "3" },
      )
    },
  })
  const events: Array<{ type: string; runId?: string }> = []
  ctx.events.subscribe((event) =>
    events.push({ type: event.type, runId: "runId" in event ? event.runId : undefined })
  )
  const session = await ctx.sessionStore.create()
  const run = ctx.runManager.start(session.id, "calculate")

  assertEquals(await run.done, { status: "completed", answer: "3" })
  assertEquals(
    events.filter((event) => event.runId === run.id).map((event) => event.type),
    [
      "run.started",
      "run.message",
      "run.message",
      "tool.call",
      "run.message",
      "tool.result",
      "run.message",
      "run.completed",
    ],
  )

  await ctx.fiber.dispose()
})

Deno.test("JSONL sessions restore transcripts across harness restarts", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const firstContext = Context.create()
  await installInteractive(firstContext, fileSystem, {
    complete: () => Promise.resolve({ content: "persisted" }),
  })
  const session = await firstContext.sessionStore.create()
  const run = firstContext.runManager.start(session.id, "keep me")
  assertEquals(await run.done, { status: "completed", answer: "persisted" })
  await firstContext.fiber.dispose()

  const restoredContext = Context.create()
  await installInteractive(restoredContext, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  assertEquals(restoredContext.sessionStore.list(), [{
    id: session.id,
    createdAt: session.createdAt,
  }])
  assertEquals(
    restoredContext.sessionStore.get(session.id)?.session.messages().map(({ content }) => content),
    ["keep me", "persisted"],
  )
  assertEquals(await restoredContext.runManager.removeSession(session.id), true)
  assertEquals(restoredContext.sessionStore.list(), [])

  await restoredContext.fiber.dispose()
})

Deno.test("CLI handles local session commands without owning agent-loop logic", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  const output: string[] = []
  const commands = async function* () {
    yield "/new"
    yield "/sessions"
    yield "/tools"
    yield "/history"
    yield "/quit"
  }
  const cli = ctx.use(cliComponent({ input: commands(), output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  assertEquals(ctx.sessionStore.list().length, 1)
  assertEquals(output.some((line) => line.startsWith("Created session ")), true)
  assertEquals(output.some((line) => line.includes("calculate: Safe arithmetic")), true)

  await ctx.fiber.dispose()
})

Deno.test("la CLI envía un mensaje, observa eventos en vuelo y cancela la ejecución", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  let markSettled!: () => void
  const settled = new Promise<void>((resolve) => markSettled = resolve)
  await installInteractive(ctx, fileSystem, blockingLlm(markStarted))
  ctx.events.subscribe((event) => {
    if (event.type === "run.cancelled") markSettled()
  })
  const output: string[] = []
  const commands = async function* () {
    yield "hello"
    await started
    yield "/cancel"
    await settled
    yield "/quit"
  }
  const cli = ctx.use(cliComponent({ input: commands(), output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.some((line) => line.startsWith("Created session ")), true)
  assertEquals(output.some((line) => line.startsWith("Started run ")), true)
  assertEquals(output.some((line) => line.startsWith("Cancellation requested for ")), true)
  assertEquals(output.some((line) => line.includes("cancelled")), true)
  const session = ctx.sessionStore.list()[0]
  assertEquals(
    ctx.sessionStore.get(session.id)?.session.messages().map(({ content }) => content),
    ["hello"],
  )

  await ctx.fiber.dispose()
})

Deno.test("un fallo del LLM publica run.failed y devuelve un RunResult fallido", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete: () => Promise.reject(new Error("provider exploded")),
  })
  const failures: Array<{ runId: string; error: string }> = []
  ctx.events.subscribe((event) => {
    if (event.type === "run.failed") failures.push({ runId: event.runId, error: event.error })
  })
  const session = await ctx.sessionStore.create()
  const run = ctx.runManager.start(session.id, "boom")

  assertEquals(await run.done, { status: "failed", error: "provider exploded" })
  assertEquals(failures, [{ runId: run.id, error: "provider exploded" }])
  assertEquals(ctx.runManager.active(session.id), undefined)
  assertEquals(session.session.messages().map(({ content }) => content), ["boom"])

  await ctx.fiber.dispose()
})

// Etapa 2 del plan de corrección: hoy `restore()` aborta el arranque ante la primera línea inválida.
Deno.test({
  name: "un archivo JSONL corrupto no impide arrancar y sale del conjunto de sesiones",
  ignore: true, // Etapa 2: restore() aborta ante una línea inválida; se activa con la cuarentena.
  fn: async () => {
    const fileSystem = new MemorySessionFileSystem()
    await fileSystem.appendTextFile("sessions/broken.jsonl", "{no es json}\n")
    const ctx = Context.create()
    await installInteractive(ctx, fileSystem, {
      complete: () => Promise.resolve({ content: "unused" }),
    })

    assertEquals(ctx.sessionStore.list(), [])
    const files = await fileSystem.listFiles("sessions")
    assertEquals(files.filter((name) => name.endsWith(".jsonl")), [])

    await ctx.fiber.dispose()
  },
})

// Etapa 3 del plan de corrección: hoy `SessionStore.remove` desmantela el árbol bajo un run en vuelo.
Deno.test({
  name: "SessionStore.remove rechaza borrar una sesión con una ejecución activa",
  ignore: true, // Etapa 3: remove() esquiva el lock del run manager; se activa con los leases de D58.
  fn: async () => {
    const fileSystem = new MemorySessionFileSystem()
    const ctx = Context.create()
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => markStarted = resolve)
    await installInteractive(ctx, fileSystem, blockingLlm(markStarted))
    const session = await ctx.sessionStore.create()
    const run = ctx.runManager.start(session.id, "hold")
    await started

    await assertRejects(() => ctx.sessionStore.remove(session.id), Error, "running")
    assertEquals(ctx.sessionStore.list().map(({ id }) => id), [session.id])
    assertEquals(ctx.runManager.cancel(session.id), true)
    assertEquals(await run.done, { status: "cancelled" })
    assertEquals(await ctx.sessionStore.remove(session.id), true)
    assertEquals(ctx.sessionStore.list(), [])

    await ctx.fiber.dispose()
  },
})

Deno.test("el toolset que expone la sesión es el que el agente envía al LLM", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const advertised: string[][] = []
  await installInteractive(ctx, fileSystem, {
    complete({ tools }) {
      advertised.push(tools.map((tool) => tool.name))
      return Promise.resolve({ content: "ok" })
    },
  })
  const session = await ctx.sessionStore.create()
  const run = ctx.runManager.start(session.id, "hola")

  assertEquals(await run.done, { status: "completed", answer: "ok" })
  assertEquals(advertised, [["calculate"]])
  assertEquals(session.tools.list().map((tool) => tool.name), advertised[0])

  await ctx.fiber.dispose()
})

async function installInteractive(
  ctx: Context,
  fileSystem: SessionFileSystem,
  llm: Llm,
): Promise<void> {
  const providers = [
    ctx.use(eventsComponent()),
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{
      name: "calculate",
      description: "Safe arithmetic",
      execute: () => 1,
    }])),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const sessions = ctx.use(sessionStoreComponent({ directory: "sessions", fileSystem }))
  await sessions.await()
  const runs = ctx.use(runManagerComponent())
  await runs.await()
}

/** LLM que no responde hasta que la ejecución en vuelo se cancela. */
function blockingLlm(onStarted: () => void): Llm {
  return {
    complete({ signal }) {
      onStarted()
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    },
  }
}

class MemorySessionFileSystem implements SessionFileSystem {
  readonly #files = new Map<string, string>()

  ensureDirectory(_path: string): Promise<void> {
    return Promise.resolve()
  }

  listFiles(path: string): Promise<readonly string[]> {
    const prefix = `${path}/`
    return Promise.resolve(
      [...this.#files.keys()].filter((file) => file.startsWith(prefix)).map((file) =>
        file.slice(prefix.length)
      ),
    )
  }

  readTextFile(path: string): Promise<string> {
    const content = this.#files.get(path)
    if (content === undefined) return Promise.reject(new Error(`File not found: ${path}`))
    return Promise.resolve(content)
  }

  appendTextFile(path: string, content: string): Promise<void> {
    this.#files.set(path, (this.#files.get(path) ?? "") + content)
    return Promise.resolve()
  }

  remove(path: string): Promise<void> {
    this.#files.delete(path)
    return Promise.resolve()
  }
}
