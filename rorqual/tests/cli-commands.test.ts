/**
 * Comandos de la CLI como contrato (M17): registro, resolución y despacho.
 *
 * El bucle ya no conoce ningún comando: estas pruebas fijan el registro (`add`, prefijo, alias,
 * duplicados), el filtro de `requires`, la derivación de `/help` y la sustitución del presenter.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  approvalRulesComponent,
  type CliCommand,
  cliComponent,
  commandsComponent,
  coreCommandsComponent,
  type Llm,
  type Presenter,
  promptAnswer,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installBase,
  installCliCommands,
  installInteractive,
  installStorage,
  MemoryRuleStore,
  MemorySessionFileSystem,
  nextEvent,
} from "./support/harness.ts"

function scripted(lines: readonly string[]): () => AsyncIterable<string> {
  return () =>
    (async function* () {
      for (const line of lines) yield line
    })()
}

/** Monta el registro vacío y devuelve el contexto ya activo. */
async function commandsContext(): Promise<Context> {
  const ctx = Context.create()
  await ctx.use(commandsComponent()).await()
  return ctx
}

/** CLI completa sobre un contexto con sesiones en memoria. */
async function cliContext(
  lines: readonly string[],
  options: { readonly approvalRules?: boolean } = {},
): Promise<{ readonly ctx: Context; readonly output: string[] }> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  if (options.approvalRules === true) {
    await ctx.use(approvalRulesComponent({ store: new MemoryRuleStore() })).await()
  }
  await installCliCommands(ctx)
  const output: string[] = []
  const cli = ctx.use(
    cliComponent({ stdin: scripted(lines), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()
  return { ctx, output }
}

function command(override: Partial<CliCommand> & Pick<CliCommand, "name">): CliCommand {
  return { description: "test command", run: () => undefined, ...override }
}

Deno.test("el registro resuelve por nombre, alias y prefijo único", async () => {
  const ctx = await commandsContext()
  const remove = ctx.commands.add(command({ name: "/deploy", aliases: ["/dp"] }))

  assertEquals(ctx.commands.resolve("/deploy").kind, "found")
  assertEquals(ctx.commands.resolve("/dp").kind, "found")
  assertEquals(ctx.commands.resolve("/dep").kind, "found")
  const found = ctx.commands.resolve("/dp")
  if (found.kind !== "found") throw new Error("expected a resolved command")
  assertEquals(found.command.name, "/deploy")
  assertEquals(found.invocation.name, "/deploy")
  assertEquals(ctx.commands.resolve("/nope").kind, "unknown")

  remove()
  remove()
  assertEquals(ctx.commands.resolve("/deploy").kind, "unknown")
  await ctx.fiber.dispose()
})

Deno.test("un prefijo ambiguo no elige por su cuenta", async () => {
  const ctx = await commandsContext()
  ctx.commands.add(command({ name: "/status" }))
  ctx.commands.add(command({ name: "/stay" }))

  const resolution = ctx.commands.resolve("/st")
  if (resolution.kind !== "ambiguous") throw new Error("expected an ambiguous prefix")
  assertEquals(resolution.candidates.map(({ name }) => name), ["/status", "/stay"])
  await ctx.fiber.dispose()
})

Deno.test("un nombre o alias duplicado se rechaza", async () => {
  const ctx = await commandsContext()
  ctx.commands.add(command({ name: "/deploy", aliases: ["/dp"] }))
  assertThrows(() => ctx.commands.add(command({ name: "/deploy" })), TypeError)
  assertThrows(() => ctx.commands.add(command({ name: "/other", aliases: ["/dp"] })), TypeError)
  assertThrows(() => ctx.commands.add(command({ name: "deploy" })), TypeError)
  await ctx.fiber.dispose()
})

Deno.test("la CLI despacha comandos de un plugin y un fallo no cierra el bucle", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  let after = 0
  ctx.commands.add(command({
    name: "/boom",
    run: () => Promise.reject(new Error("boom!")),
  }))
  ctx.commands.add(command({
    name: "/after",
    run: (_ctx, _invocation, surface) => {
      after += 1
      surface.line("after")
    },
  }))
  const output: string[] = []
  const cli = ctx.use(
    cliComponent({
      stdin: scripted(["/boom", "/after", "/quit"]),
      output: (line) => output.push(line),
    }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.includes("boom!"), true)
  assertEquals(output.includes("after"), true)
  assertEquals(after, 1)
  await ctx.fiber.dispose()
})

Deno.test("un comando sin sus servicios se rechaza antes de ejecutarse", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  let ran = 0
  ctx.commands.add(command({
    name: "/needs",
    requires: ["approvalRules"],
    run: () => {
      ran += 1
    },
  }))
  const output: string[] = []
  const cli = ctx.use(
    cliComponent({ stdin: scripted(["/needs", "/quit"]), output: (line) => output.push(line) }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(
    output.includes("Command /needs needs approvalRules, which this composition does not mount."),
    true,
  )
  assertEquals(ran, 0)
  await ctx.fiber.dispose()
})

Deno.test("/help se deriva de la tabla y oculta lo que la composición no monta", async () => {
  const withoutRules = await cliContext(["/help", "/quit"])
  const help = withoutRules.output.join("\n")
  assertEquals(withoutRules.output.includes("Commands:"), true)
  assertEquals(help.includes("/new"), true)
  assertEquals(help.includes("/rules"), false)
  assertEquals(help.includes("/revoke"), false)
  await withoutRules.ctx.fiber.dispose()

  const withRules = await cliContext(["/help", "/quit"], { approvalRules: true })
  const full = withRules.output.join("\n")
  assertEquals(full.includes("/rules"), true)
  assertEquals(full.includes("/revoke"), true)
  await withRules.ctx.fiber.dispose()
})

Deno.test("la CLI pinta el marcador de entrada cuando el host sabe escribir", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  const writes: string[] = []
  const cli = ctx.use(
    cliComponent({
      stdin: scripted(["/help", "/quit"]),
      output: () => {},
      write: (text) => writes.push(text),
    }),
  )
  await cli.await()
  await ctx.cli.run()

  // Uno antes de `/help` y otro antes de `/quit`; sin `write` no habría ninguno.
  assertEquals(writes, ["> ", "> "])
  await ctx.fiber.dispose()
})

Deno.test("un presenter montado sustituye la salida por defecto", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  const events: string[] = []
  const presenter: Presenter = { event: (event) => void events.push(event.type) }
  const custom = {
    inject: [],
    provide: ["presenter"],
    apply: async function* (provider: Context) {
      yield provider.provide("presenter", presenter)
    },
  } satisfies Component
  await ctx.use(custom).await()
  const output: string[] = []
  const completed = nextEvent(ctx, "run.completed")
  const stdin = () =>
    (async function* () {
      yield "hola"
      await completed
      yield "/quit"
    })()
  const cli = ctx.use(cliComponent({ stdin, output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  assertEquals(events.includes("run.completed"), true)
  assertEquals(output.some((line) => line.startsWith("Assistant:")), false)
  await ctx.fiber.dispose()
})

Deno.test("paridad: una sesión nueva y un run imprimen las mismas líneas que M15", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  const output: string[] = []
  const completed = nextEvent(ctx, "run.completed")
  const stdin = () =>
    (async function* () {
      yield "hola"
      await completed
      yield "/quit"
    })()
  const cli = ctx.use(cliComponent({ stdin, output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  // banner, sesión creada, run iniciado, respuesta y desenlace; sin líneas extra del presenter.
  assertEquals(output.length, 5)
  assertEquals(output[0], "Rorqual CLI. Use /help to list commands.")
  assertEquals(output[1]?.startsWith("Created session "), true)
  assertEquals(output[2]?.startsWith("Started run "), true)
  assertEquals(output[3], "Assistant: answer:hola")
  assertEquals(output[4]?.endsWith(" completed"), true)
  await ctx.fiber.dispose()
})

Deno.test("/help lista los built-ins en orden y con su uso", async () => {
  const { ctx, output } = await cliContext(["/help", "/quit"])
  const lines = output.filter((line) => line.startsWith("  /"))
  assertEquals(lines[0]?.includes("/new"), true)
  assertEquals(lines.some((line) => line.includes("/use <id>")), true)
  assertEquals(lines.some((line) => line.includes("/approve [once|workspace]")), true)
  assertEquals(lines.some((line) => line.includes("/deny [once|workspace]")), true)
  assertEquals(lines.at(-1)?.includes("/help"), true)
  await ctx.fiber.dispose()
})

Deno.test("el prompt de aprobación traduce y/n/a y no confunde otras líneas", () => {
  assertEquals(promptAnswer("y"), { verdict: "allow" })
  assertEquals(promptAnswer(" YES "), { verdict: "allow" })
  assertEquals(promptAnswer("n"), { verdict: "deny" })
  assertEquals(promptAnswer("always"), { verdict: "allow", scope: "workspace" })
  // Una palabra que parece una respuesta de comando no es una respuesta del prompt.
  assertEquals(promptAnswer("once"), undefined)
  assertEquals(promptAnswer("hola"), undefined)
})

Deno.test("los built-ins se registran y se retiran con su componente", async () => {
  const ctx = await commandsContext()
  const fiber = ctx.use(coreCommandsComponent())
  await fiber.await()
  assertEquals(ctx.commands.list().length > 10, true)
  await fiber.dispose()
  assertEquals(ctx.commands.list(), [])
  await ctx.fiber.dispose()
})

Deno.test("/status muestra estado, modelo, contención, aprobaciones y cola", async () => {
  const ctx = Context.create()
  const llm: Llm = {
    model: { name: "test-model", contextWindow: 4096 },
    complete: ({ messages }) =>
      Promise.resolve({ content: `answer:${messages.at(-1)?.content ?? ""}` }),
  }
  await installInteractive(ctx, new MemorySessionFileSystem(), llm)
  await installCliCommands(ctx)
  const output: string[] = []
  const stdin = async function* () {
    const settled = nextEvent(ctx, "run.settled")
    yield "hola"
    // `run.settled` ya aplicó el estado `idle` en el store cuando la línea siguiente corre.
    await settled
    yield "/status"
    yield "/quit"
  }
  const cli = ctx.use(cliComponent({ stdin: () => stdin(), output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  const [session] = ctx.sessionStore.list()
  assert(session !== undefined, "la CLI no creó ninguna sesión")
  assertEquals(output.includes(`Session ${session.id}`), true)
  assertEquals(output.includes("  status: idle"), true)
  assertEquals(output.includes("  mode: full"), true)
  assertEquals(output.includes("  model: test-model (4096 ctx)"), true)
  assertEquals(output.includes("  containment: full (none, backend none)"), true)
  assertEquals(output.includes("  approvals: 0 pending"), true)
  assertEquals(output.includes("  queue: 0"), true)
  assertEquals(output.some((line) => line.startsWith("  lastSeq: ")), true)
  await ctx.fiber.dispose()
})

Deno.test("/approvals lista las pendientes sin resolverlas", async () => {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [approvalComponent({ createId: () => "approval-z" }), agentComponent()],
  })
  await installCliCommands(ctx)
  const session = await ctx.sessionStore.create()
  const managed = await ctx.sessionStore.open(session.id)
  const approval = managed?.service("approval")
  assert(approval !== undefined, "la sesión no publica 'approval'")
  void approval.request({
    sessionId: session.id,
    kind: "fs.write",
    summary: "Write the lockfile",
  })

  const output: string[] = []
  const stdin = () =>
    (async function* () {
      yield `/use ${session.id}`
      yield "/approvals"
      yield "/status"
      yield "/quit"
    })()
  const cli = ctx.use(cliComponent({ stdin, output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  // Id corto ("approval"), tipo y resumen; el comando no contesta ni retira la solicitud.
  assertEquals(
    output.some((line) =>
      line.startsWith("approval ") && line.includes("fs.write") &&
      line.includes("Write the lockfile")
    ),
    true,
  )
  assertEquals(output.includes("  approvals: 1 pending"), true)
  assertEquals(approval.pending().map((request) => request.id), ["approval-z"])
  approval.resolve("approval-z", { outcome: "denied" })
  await ctx.fiber.dispose()
})
