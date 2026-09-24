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
