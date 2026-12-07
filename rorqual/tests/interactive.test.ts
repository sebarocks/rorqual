import { assertEquals, assertRejects } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  APPROVAL_PROMPT,
  approvalComponent,
  approvalRulesComponent,
  cliComponent,
  containmentReport,
  eventsComponent,
  HarnessError,
  type HarnessEvent,
  type SessionConfig,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  blockingLlm,
  echoLlm,
  fakeAgentComponent,
  GhostFileSystem,
  installBase,
  installCliCommands,
  installInteractive,
  installStorage,
  MemoryRuleStore,
  MemorySessionFileSystem,
  nextEvent,
  TEST_MODEL,
} from "./support/harness.ts"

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

  const firstRun = await ctx.runManager.start(first.id, "alpha")
  const secondRun = await ctx.runManager.start(second.id, "beta")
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
  const run = await ctx.runManager.start(session.id, "wait")
  await started

  await assertRejects(() => ctx.runManager.start(session.id, "overlap"), Error, "running")
  await assertRejects(
    () => ctx.sessionStore.remove(session.id),
    Error,
    "Cannot delete a running session",
  )
  assertEquals(ctx.runManager.cancel(session.id), true)
  assertEquals(await run.done, { status: "cancelled" })
  assertEquals(ctx.runManager.active(session.id), undefined)
  assertEquals(session.session.messages().map(({ content }) => content), ["wait"])

  await ctx.fiber.dispose()
})

Deno.test("cada mensaje del run se publica una sola vez y el ciclo de tools se deriva", async () => {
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
  const events: HarnessEvent[] = []
  ctx.events.subscribe((event) => events.push(event))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "calculate")
  assertEquals(await run.done, { status: "completed", answer: "3" })

  const ofRun = events.filter((event) => "runId" in event && event.runId === run.id)
  assertEquals(
    ofRun.map((event) => event.type),
    [
      "run.started",
      "run.message",
      "run.message",
      "run.message",
      "run.message",
      "run.completed",
      "run.settled",
    ],
  )
  const messages = ofRun.flatMap((event) => event.type === "run.message" ? [event.message] : [])
  assertEquals(messages.map((message) => message.role), ["user", "assistant", "tool", "assistant"])
  // La llamada y su resultado viven en el transcript, sin eventos que los dupliquen.
  assertEquals(messages[1].toolCalls?.map((call) => call.id), ["call-1"])
  assertEquals(messages[2].toolCallId, "call-1")
  assertEquals(messages[2].content, "1")
  assertEquals(events.some((event) => event.type.startsWith("tool.")), false)

  await ctx.fiber.dispose()
})

Deno.test("JSONL sessions restore transcripts across harness restarts", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const firstContext = Context.create()
  await installInteractive(firstContext, fileSystem, {
    complete: () => Promise.resolve({ content: "persisted" }),
  })
  const session = await firstContext.sessionStore.create()
  const run = await firstContext.runManager.start(session.id, "keep me")
  assertEquals(await run.done, { status: "completed", answer: "persisted" })
  await firstContext.fiber.dispose()

  const restoredContext = Context.create()
  await installInteractive(restoredContext, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  assertEquals(restoredContext.sessionStore.list(), [{
    id: session.id,
    createdAt: session.createdAt,
    model: TEST_MODEL,
  }])
  const restored = await restoredContext.sessionStore.open(session.id)
  assertEquals(restored?.session.messages().map(({ content }) => content), [
    "keep me",
    "persisted",
  ])
  assertEquals(await restoredContext.sessionStore.remove(session.id), true)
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
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(ctx.sessionStore.list().length, 1)
  assertEquals(output.some((line) => line.startsWith("Created session ")), true)
  assertEquals(output.some((line) => line.includes("calculate: Safe arithmetic")), true)

  await ctx.fiber.dispose()
})

Deno.test("la CLI muestra el árbol de la sesión y la bifurca", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  let entry = 0
  await installStorage(ctx, fileSystem, { createEntryId: () => `e${++entry}` })
  const output: string[] = []
  const commands = async function* () {
    const completed = nextEvent(ctx, "run.completed")
    yield "hola"
    await completed
    yield "/entries"
    yield "/clone"
    yield "/entries"
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.includes("e1 <- - user hola"), true)
  assertEquals(output.includes("e2 <- e1 assistant answer:hola"), true)
  assertEquals(output.some((line) => line.startsWith("Forked session ")), true)
  assertEquals(ctx.sessionStore.list().length, 2)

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
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.some((line) => line.startsWith("Created session ")), true)
  assertEquals(output.some((line) => line.startsWith("Started run ")), true)
  assertEquals(output.some((line) => line.startsWith("Cancellation requested for ")), true)
  assertEquals(output.some((line) => line.includes("cancelled")), true)
  const session = ctx.sessionStore.list()[0]
  assertEquals(
    (await ctx.sessionStore.open(session.id))?.session.messages().map(({ content }) => content),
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
  const run = await ctx.runManager.start(session.id, "boom")

  assertEquals(await run.done, { status: "failed", error: "provider exploded" })
  assertEquals(failures, [{ runId: run.id, error: "provider exploded" }])
  assertEquals(ctx.runManager.active(session.id), undefined)
  assertEquals(session.session.messages().map(({ content }) => content), ["boom"])

  await ctx.fiber.dispose()
})

Deno.test("un .jsonl corrupto queda en cuarentena y no impide arrancar la CLI", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/broken.jsonl", "{no es json}\n")
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  const corrupt: string[] = []
  ctx.events.subscribe((event) => {
    if (event.type === "session.corrupt") corrupt.push(event.sessionId)
  })
  await installStorage(ctx, fileSystem)

  assertEquals(corrupt, ["broken"])
  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(
    ctx.sessionStore.quarantined().map(({ id, file }) => ({ id, file })),
    [{ id: "broken", file: "broken.jsonl.corrupt" }],
  )
  assertEquals(await fileSystem.listFiles("sessions"), ["broken.jsonl.corrupt"])

  const output: string[] = []
  const commands = async function* () {
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()
  assertEquals(output.some((line) => line.includes("quarantined")), true)
  assertEquals(output.some((line) => line.includes("broken")), true)

  await ctx.fiber.dispose()
})

Deno.test("un archivo que desaparece entre listar y leer no rompe el arranque", async () => {
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, new GhostFileSystem())

  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(ctx.sessionStore.quarantined(), [])

  await ctx.fiber.dispose()
})

Deno.test("un transcript con tool calls válidas se restaura y uno malformado se aparta", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/good.jsonl",
    `${
      [
        { type: "session", v: 1, id: "good", createdAt: "2026-09-28T00:00:00.000Z", mode: "full" },
        {
          type: "message",
          id: "e1",
          parentId: null,
          message: { role: "user", content: "calcula" },
        },
        {
          type: "message",
          id: "e2",
          parentId: "e1",
          message: {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "call-1", name: "calculate", input: "1 + 2" }],
          },
        },
        {
          type: "message",
          id: "e3",
          parentId: "e2",
          message: { role: "tool", name: "calculate", toolCallId: "call-1", content: "3" },
        },
      ].map((record) => JSON.stringify(record)).join("\n")
    }\n`,
  )
  await fileSystem.appendTextFile(
    "sessions/bad.jsonl",
    `${
      [
        { type: "session", v: 1, id: "bad", createdAt: "2026-09-28T00:00:00.000Z", mode: "full" },
        {
          type: "message",
          id: "e1",
          parentId: null,
          message: { role: "assistant", content: "x", toolCalls: "no soy un array" },
        },
      ].map((record) => JSON.stringify(record)).join("\n")
    }\n`,
  )

  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, fileSystem)

  assertEquals(ctx.sessionStore.list().map(({ id }) => id), ["good"])
  assertEquals(
    (await ctx.sessionStore.open("good"))?.session.messages().map(({ role }) => role),
    ["user", "assistant", "tool"],
  )
  assertEquals(ctx.sessionStore.quarantined().map(({ id }) => id), ["bad"])

  await ctx.fiber.dispose()
})

Deno.test("SessionStore.remove rechaza borrar una sesión con una ejecución activa", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  await installInteractive(ctx, fileSystem, blockingLlm(markStarted))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "hold")
  await started

  assertEquals(ctx.sessionRuns.status(session.id), "running")
  await assertRejects(() => ctx.sessionStore.remove(session.id), Error, "Cannot delete a running")
  assertEquals(ctx.sessionStore.list().map(({ id }) => id), [session.id])
  assertEquals(ctx.runManager.cancel(session.id), true)
  assertEquals(await run.done, { status: "cancelled" })
  assertEquals(ctx.sessionRuns.status(session.id), "idle")
  assertEquals(await ctx.sessionStore.remove(session.id), true)
  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(ctx.sessionRuns.status(session.id), "missing")

  await ctx.fiber.dispose()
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
  const run = await ctx.runManager.start(session.id, "hola")

  assertEquals(await run.done, { status: "completed", answer: "ok" })
  assertEquals(advertised, [["calculate"]])
  assertEquals(session.tools.list().map((tool) => tool.name), advertised[0])

  await ctx.fiber.dispose()
})

Deno.test("la CLI borra una sesión con /delete", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  const output: string[] = []
  const commands = async function* () {
    yield "/new"
    yield "/delete"
    yield "/sessions"
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.some((line) => line.startsWith("Deleted session ")), true)
  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(await fileSystem.listFiles("sessions"), [])

  await ctx.fiber.dispose()
})

Deno.test("una tumba .deleting de un borrado interrumpido se limpia al arrancar", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/gone.jsonl.deleting",
    `${JSON.stringify({ type: "session", id: "gone", createdAt: "2026-09-28T00:00:00.000Z" })}\n`,
  )
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })

  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(await fileSystem.listFiles("sessions"), [])

  await ctx.fiber.dispose()
})

Deno.test("un fallo se reporta aunque el evento se pierda al cambiar de sesión", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let markInFlight!: () => void
  const inFlight = new Promise<void>((resolve) => markInFlight = resolve)
  let fail!: (error: Error) => void
  await installInteractive(ctx, fileSystem, {
    complete() {
      markInFlight()
      return new Promise((_resolve, reject) => fail = reject)
    },
  })
  const away = await ctx.sessionStore.create()
  let markFailed!: () => void
  const failed = new Promise<void>((resolve) => markFailed = resolve)
  ctx.events.subscribe((event) => {
    if (event.type === "run.failed") markFailed()
  })

  const output: string[] = []
  const commands = async function* () {
    yield "/new"
    yield "boom"
    await inFlight
    yield `/use ${away.id}`
    fail(new Error("boom while away"))
    await failed
    // Deja correr el handler de `run.done`, que es quien reporta el fallo en este camino.
    await new Promise((resolve) => setTimeout(resolve, 0))
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(
    output.filter((line) => line.includes("failed: boom while away")).length,
    1,
  )

  await ctx.fiber.dispose()
})

Deno.test("un observador que falla no interrumpe la ejecución y queda contabilizado", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const reported: unknown[] = []
  await installBase(
    ctx,
    { complete: () => Promise.resolve({ content: "ok" }) },
    eventsComponent({ onError: (error) => reported.push(error) }),
  )
  await installStorage(ctx, fileSystem)
  ctx.events.subscribe(() => {
    throw new Error("observador roto")
  })
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "hola")

  assertEquals(await run.done, { status: "completed", answer: "ok" })
  assertEquals(ctx.events.observerErrors() > 0, true)
  assertEquals(reported.length, ctx.events.observerErrors())

  await ctx.fiber.dispose()
})

Deno.test("la CLI imprime la llamada y el resultado de la tool desde el transcript", async () => {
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
  let markSettled!: () => void
  const settled = new Promise<void>((resolve) => markSettled = resolve)
  ctx.events.subscribe((event) => {
    if (event.type === "run.completed") markSettled()
  })
  const output: string[] = []
  const commands = async function* () {
    yield "calcula"
    await settled
    // Deja correr el handler de `run.done` antes de cerrar.
    await new Promise((resolve) => setTimeout(resolve, 0))
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.includes('Tool call: calculate("1 + 2")'), true)
  assertEquals(output.includes("Tool result: 1"), true)
  assertEquals(output.includes("Assistant: 3"), true)

  await ctx.fiber.dispose()
})

Deno.test("la composición es configurable y el arranque no monta árboles", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const seed = Context.create()
  await installInteractive(seed, fileSystem, {
    complete: () => Promise.resolve({ content: "unused" }),
  })
  const created = await seed.sessionStore.create()
  await created.session.append({ role: "user", content: "hola" })
  await seed.fiber.dispose()

  const built: SessionConfig[] = []
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, fileSystem, {
    composition: fakeAgentComponent((config) => built.push(config)),
  })

  assertEquals(ctx.sessionStore.list().map(({ id }) => id), [created.id])
  assertEquals(built, []) // recuperar del disco no monta el árbol
  assertEquals(await ctx.sessionStore.open("desconocida"), undefined)

  const [first, second] = await Promise.all([
    ctx.sessionStore.open(created.id),
    ctx.sessionStore.open(created.id),
  ])
  assertEquals(built.length, 1)
  // El árbol recibe el config de la sesión; el `containment` es el servicio del árbol —con
  // `confine`— y no el reporte serializable, así que se compara por su proyección.
  const { containment, ...config } = built[0]
  assertEquals(config, { id: created.id, createdAt: created.createdAt, model: TEST_MODEL })
  assertEquals(containmentReport(containment), {
    mode: "full",
    enforcement: "none",
    backend: "none",
  })
  assertEquals(first === second, true)
  assertEquals(await ctx.sessionStore.open(created.id) === first, true)
  assertEquals(first?.session.messages().map(({ content }) => content), ["hola"])
  assertEquals(await first?.agent.run("x"), "fake:x")

  await ctx.fiber.dispose()
})

Deno.test("la CLI muestra la solicitud de approval y la resuelve con el prompt", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let executed = 0
  let calls = 0
  await installBase(ctx, {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: {} }] }
          : { content: "done" },
      )
    },
  })
  ctx.tools.register({
    name: "run_command",
    description: "Fake guarded tool",
    approval: () => ({
      kind: "shell",
      summary: "Run a fake command",
      details: { command: "ls -la", cwd: "/tmp" },
    }),
    execute: () => {
      executed += 1
      return "ran"
    },
  })
  await installStorage(ctx, fileSystem, {
    composition: [approvalComponent({ createId: () => "approval-1" }), agentComponent()],
  })

  const output: string[] = []
  let markRequested!: () => void
  const requested = new Promise<void>((resolve) => markRequested = resolve)
  let markFinished!: () => void
  const finished = new Promise<void>((resolve) => markFinished = resolve)
  ctx.events.subscribe((event) => {
    if (event.type === "approval.requested") markRequested()
    if (event.type === "run.completed") markFinished()
  })
  const commands = async function* () {
    yield "run it"
    await requested
    yield "y"
    await finished
    yield "/approve"
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(executed, 1)
  assertEquals(
    output.some((line) =>
      line === "Approval approval-1 (shell) for session " + ctx.sessionStore.list()[0].id +
          ": Run a fake command"
    ),
    true,
  )
  assertEquals(
    output.some((line) => line === APPROVAL_PROMPT),
    true,
  )
  // El detalle que declaró la tool se muestra: es lo que la persona que decide necesita ver.
  assertEquals(
    output.some((line) => line === '  details: {"command":"ls -la","cwd":"/tmp"}'),
    true,
  )
  assertEquals(output.some((line) => line === "Approval approval-1: allowed"), true)
  assertEquals(output.some((line) => line === "Tool result: ran"), true)
  // La solicitud ya resuelta no se puede volver a contestar.
  assertEquals(output.some((line) => line === "No pending approval."), true)

  await ctx.fiber.dispose()
})

Deno.test("el prompt de aprobación es modal y responde n", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  let executed = 0
  let calls = 0
  await installBase(ctx, {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: {} }] }
          : { content: "done" },
      )
    },
  })
  ctx.tools.register({
    name: "run_command",
    description: "Fake guarded tool",
    approval: () => ({ kind: "shell", summary: "Run a fake command" }),
    execute: () => {
      executed += 1
      return "ran"
    },
  })
  await installStorage(ctx, fileSystem, {
    composition: [approvalComponent({ createId: () => "approval-1" }), agentComponent()],
  })

  const output: string[] = []
  const writes: string[] = []
  let markRequested!: () => void
  const requested = new Promise<void>((resolve) => markRequested = resolve)
  let markFinished!: () => void
  const finished = new Promise<void>((resolve) => markFinished = resolve)
  ctx.events.subscribe((event) => {
    if (event.type === "approval.requested") markRequested()
    if (event.type === "run.completed") markFinished()
  })
  const commands = async function* () {
    yield "run it"
    await requested
    // Una línea que no es respuesta no arranca un run: el prompt sigue activo.
    yield "hola"
    yield "n"
    await finished
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({
      stdin: () => commands(),
      output: (line) => output.push(line),
      write: (text) => writes.push(text),
    }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(executed, 0)
  assertEquals(output.includes("Approval approval-1: denied"), true)
  assertEquals(output.some((line) => line.startsWith("Tool result:")), true)
  // El prompt se imprimió al anunciar y otra vez tras la línea que no era respuesta.
  assertEquals(output.filter((line) => line === APPROVAL_PROMPT).length, 2)
  assertEquals(output.filter((line) => line.startsWith("Started run ")).length, 1)
  // El marcador normal espera a que el run termine; con la aprobación pendiente es el de y/n/a.
  assertEquals(writes[0], "> ")
  assertEquals(writes.filter((text) => text === "y/n/a> ").length >= 2, true)
  assertEquals(writes.includes("> "), true)

  await ctx.fiber.dispose()
})

Deno.test("/approve contesta la última solicitud pendiente", async () => {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  let approvals = 0
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ createId: () => `approval-${++approvals}` }),
      agentComponent(),
    ],
  })
  const first = await ctx.sessionStore.create()
  const second = await ctx.sessionStore.create()
  const firstApproval = (await ctx.sessionStore.open(first.id))?.service("approval")
  const secondApproval = (await ctx.sessionStore.open(second.id))?.service("approval")
  if (firstApproval === undefined || secondApproval === undefined) {
    throw new Error("the sessions must mount the approval service")
  }

  const output: string[] = []
  const resolved: string[] = []
  let markResolved!: () => void
  const allResolved = new Promise<void>((resolve) => markResolved = resolve)
  ctx.events.subscribe((event) => {
    if (event.type !== "approval.resolved") return
    resolved.push(event.approvalId)
    if (resolved.length === 2) markResolved()
  })
  const commands = async function* () {
    // Las dos solicitudes se publican antes de leer la primera respuesta: el orden de llegada es
    // el de A y luego el de B.
    void firstApproval.request({ sessionId: first.id, kind: "shell", summary: "First" })
    void secondApproval.request({ sessionId: second.id, kind: "shell", summary: "Second" })
    yield "/approve"
    yield "/approve"
    await allResolved
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  // La primera solicitud era la de A y quedó pendiente cuando se aprobó la de B: `/approve`
  // siempre contesta la última anunciada, no la primera.
  assertEquals(resolved, ["approval-2", "approval-1"])
  assertEquals(output.includes("Approval approval-2: allowed"), true)
  assertEquals(output.includes("Approval approval-1: allowed"), true)
  await ctx.fiber.dispose()
})

Deno.test("la CLI crea, lista y revoca una regla de workspace", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const rules = new MemoryRuleStore()
  const ctx = Context.create()
  let executed = 0
  let calls = 0
  await installBase(ctx, {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: {} }] }
          : { content: "done" },
      )
    },
  })
  ctx.tools.register({
    name: "run_command",
    description: "Fake guarded tool",
    approval: () => ({ kind: "shell", summary: "Run a fake command" }),
    execute: () => {
      executed += 1
      return "ran"
    },
  })
  await installStorage(ctx, fileSystem, {
    composition: [approvalComponent({ createId: () => "approval-1" }), agentComponent()],
    approvalRules: rules,
  })
  await ctx.use(approvalRulesComponent({ store: rules })).await()

  const output: string[] = []
  let markRequested!: () => void
  const requested = new Promise<void>((resolve) => markRequested = resolve)
  let markFinished!: () => void
  const finished = new Promise<void>((resolve) => markFinished = resolve)
  ctx.events.subscribe((event) => {
    if (event.type === "approval.requested") markRequested()
    if (event.type === "run.completed") markFinished()
  })
  const commands = async function* () {
    yield "run it"
    await requested
    yield "/approve workspace"
    await finished
    yield "/rules"
    yield `/revoke ${[...rules.rules.keys()][0]}`
    yield "/rules"
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(executed, 1)
  assertEquals(rules.rules.size, 0)
  assertEquals(
    output.some((line) => line === "Approval approval-1: allowed (workspace rule)"),
    true,
  )
  assertEquals(
    output.some((line) => line.startsWith("rule-1 allow shell run_command ")),
    true,
  )
  assertEquals(output.some((line) => line === "Revoked approval rule rule-1"), true)
  assertEquals(output.some((line) => line === "No approval rules."), true)
  await ctx.fiber.dispose()
})

Deno.test("la CLI reporta el modo y el grado de contención", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, { composition: [agentComponent()] })

  const output: string[] = []
  const commands = async function* () {
    yield "/new"
    yield "/containment"
    yield "/quit"
  }
  await installCliCommands(ctx)
  const cli = ctx.use(
    cliComponent({ stdin: () => commands(), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  const line = "Containment: full (none, backend none)"
  // `/new` lo imprime al crear y `/containment` lo vuelve a consultar al abrir la sesión.
  assertEquals(output.filter((entry) => entry === line).length, 2)
  await ctx.fiber.dispose()
})

Deno.test("una composición sin 'agent' falla con un mensaje claro", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, fileSystem, {
    composition: { inject: [], provide: [], apply: async function* () {} },
  })

  await assertRejects(
    () => ctx.sessionStore.create(),
    Error,
    "Session composition did not provide 'agent'",
  )

  await ctx.fiber.dispose()
})

Deno.test("abrir una sesión mientras se borra es conflicto, no fallo interno", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/abc.jsonl",
    `${
      JSON.stringify({
        type: "session",
        v: 1,
        id: "abc",
        createdAt: "2026-01-01T00:00:00.000Z",
      })
    }\n`,
  )
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, fileSystem)

  // El montaje arranca con la sesión libre y el borrado gana la carrera mientras se construye el
  // árbol: el error debe llegar con código estable para que el transporte responda 409.
  const opening = ctx.sessionStore.open("abc")
  const removing = ctx.sessionStore.remove("abc")
  const error = await opening.then(() => undefined, (failure: unknown) => failure)
  assertEquals(error instanceof HarnessError, true)
  assertEquals((error as HarnessError).code, "conflict")
  assertEquals(await removing, true)

  await ctx.fiber.dispose()
})

Deno.test("el run manager publica run.delta en orden y no lo persiste", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installInteractive(ctx, fileSystem, {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* () {
      yield { type: "content", text: "a" } as const
      yield { type: "content", text: "b" } as const
      yield { type: "done", response: { content: "ab" } } as const
    },
  })
  const events: HarnessEvent[] = []
  ctx.events.subscribe((event) => events.push(event))
  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "hola")
  assertEquals(await run.done, { status: "completed", answer: "ab" })

  const ofRun = events.filter((event) => "runId" in event && event.runId === run.id)
  assertEquals(ofRun.map((event) => event.type), [
    "run.started",
    "run.message",
    "run.delta",
    "run.delta",
    "run.message",
    "run.completed",
    "run.settled",
  ])
  assertEquals(
    ofRun.flatMap((event) => event.type === "run.delta" ? [event.text] : []),
    ["a", "b"],
  )
  // Los deltas no son transcript: el archivo solo tiene los dos mensajes y el mensaje final.
  assertEquals(session.session.messages().map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "hola" },
    { role: "assistant", content: "ab" },
  ])
  const log = fileSystem.text(`sessions/${session.id}.jsonl`) ?? ""
  assertEquals(log.includes("run.delta"), false)

  await ctx.fiber.dispose()
})
