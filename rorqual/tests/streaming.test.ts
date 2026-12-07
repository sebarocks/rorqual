/**
 * Texto en vuelo en la CLI (M17, entrega b).
 *
 * `run.delta` es transporte (M1): la CLI lo pinta solo si el host aporta `output.write`, y el
 * mensaje final sigue siendo la fuente canónica. Estas pruebas fijan las dos caras: sin trozos la
 * salida es la de siempre, y con trozos no se duplica el contenido al cerrar el turno.
 */
import { assertEquals } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  APPROVAL_PROMPT,
  cliComponent,
  createStyler,
  type HarnessEvent,
  linePresenter,
  type Llm,
  type Styler,
  type TerminalPort,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  installCliCommands,
  installInteractive,
  MemorySessionFileSystem,
  nextEvent,
} from "./support/harness.ts"

/** LLM que solo sabe transmitir: falla si alguien pide `complete`. */
function streamingLlm(deltas: readonly string[], content: string): Llm {
  return {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* () {
      for (const text of deltas) yield { type: "content", text } as const
      yield { type: "done", response: { content } } as const
    },
  }
}

function delta(text: string): HarnessEvent {
  return { type: "run.delta", sessionId: "s1", runId: "r1", text }
}

function assistant(content: string): HarnessEvent {
  return {
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: { role: "assistant", content },
  }
}

function presenterHarness(styler?: Styler): {
  readonly lines: string[]
  readonly chunks: string[]
  readonly presenter: ReturnType<typeof linePresenter>
} {
  const lines: string[] = []
  const chunks: string[] = []
  return {
    lines,
    chunks,
    presenter: linePresenter({
      output: (line) => void lines.push(line),
      write: (text) => void chunks.push(text),
      ...(styler === undefined ? {} : { styler }),
    }),
  }
}

/** Terminal falso: solo los hechos que la presentación consulta. */
function fakeTerminal(facts: Readonly<Record<string, string>> = {}): TerminalPort {
  return {
    interactive: true,
    facts(names) {
      const found: Record<string, string> = {}
      for (const name of names) {
        const value = facts[name]
        if (value !== undefined) found[name] = value
      }
      return found
    },
    ask: () => Promise.resolve(undefined),
  }
}

Deno.test("el presenter pinta run.delta y el mensaje final no duplica el texto", () => {
  const { lines, chunks, presenter } = presenterHarness()

  presenter.event(delta("Hola"))
  presenter.event(delta(", mundo"))
  assertEquals(chunks.join(""), "Assistant: Hola, mundo")
  assertEquals(lines, [])

  // El mensaje cerrado trae el mismo texto que los deltas: se cierra el renglón, no se repite.
  presenter.event(assistant("Hola, mundo"))
  assertEquals(chunks.join(""), "Assistant: Hola, mundo\n")
  assertEquals(lines, [])

  presenter.event({ type: "run.completed", sessionId: "s1", runId: "r1", answer: "Hola, mundo" })
  assertEquals(lines, ["Run r1 completed"])
})

Deno.test("sin escritura de trozos el presenter ignora run.delta y mantiene la paridad", () => {
  const lines: string[] = []
  const presenter = linePresenter({ output: (line) => void lines.push(line) })

  presenter.event(delta("Hola"))
  presenter.event(assistant("Hola"))
  presenter.event({ type: "run.completed", sessionId: "s1", runId: "r1", answer: "Hola" })

  assertEquals(lines, ["Assistant: Hola", "Run r1 completed"])
})

Deno.test("un delta vacío no abre renglón", () => {
  const { lines, chunks, presenter } = presenterHarness()
  presenter.event(delta(""))
  assertEquals(chunks, [])
  presenter.event(assistant(""))
  assertEquals(chunks, [])
  assertEquals(lines, [])
})

Deno.test("flush cierra el texto en vuelo y es idempotente", () => {
  const { chunks, presenter } = presenterHarness()
  presenter.event(delta("a"))
  presenter.flush?.()
  presenter.flush?.()
  assertEquals(chunks.join(""), "Assistant: a\n")
})

Deno.test("con styler el texto en vuelo y el desenlace llevan ANSI", () => {
  const { lines, chunks, presenter } = presenterHarness(createStyler(true))

  presenter.event(delta("un turno"))
  presenter.event(assistant("un turno"))
  presenter.event({ type: "run.completed", sessionId: "s1", runId: "r1", answer: "un turno" })

  assertEquals(chunks.join(""), "\u001b[36mAssistant:\u001b[0m un turno\n")
  assertEquals(lines, ["Run r1 \u001b[32mcompleted\u001b[0m"])
})

Deno.test("sin styler no aparece ningún escape", () => {
  const { lines, chunks, presenter } = presenterHarness()

  presenter.event(delta("texto"))
  presenter.event(assistant("texto"))
  presenter.event({ type: "run.completed", sessionId: "s1", runId: "r1", answer: "texto" })

  assertEquals([...lines, ...chunks].some((text) => text.includes("\u001b")), false)
})

Deno.test("la paleta colorea la tool, el fallo y la tarjeta de aprobación", () => {
  const { lines, presenter } = presenterHarness(createStyler(true))

  presenter.event({
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call-1", name: "calculate", input: "1 + 2" }],
    },
  })
  presenter.event({ type: "run.failed", sessionId: "s1", runId: "r1", error: "boom" })
  presenter.event({
    type: "approval.requested",
    sessionId: "s1",
    request: {
      id: "approval-1",
      sessionId: "s1",
      kind: "shell",
      summary: "Run a command",
      details: { command: "ls" },
    },
  })

  assertEquals(lines[0], 'Tool call: \u001b[33mcalculate\u001b[0m("1 + 2")')
  assertEquals(lines[1], "Run r1 \u001b[31mfailed\u001b[0m: boom")
  assertEquals(
    lines[2],
    "\u001b[33mApproval\u001b[0m approval-1 (shell) for session s1: Run a command",
  )
  assertEquals(lines[3], '  \u001b[2mdetails: {"command":"ls"}\u001b[0m')
  assertEquals(lines[4], `\u001b[33m${APPROVAL_PROMPT}\u001b[0m`)
})

Deno.test("la tarjeta pinta el error del plan y el informe de capacidades (A-lite)", () => {
  const { lines, presenter } = presenterHarness()
  presenter.event({
    type: "approval.requested",
    sessionId: "s1",
    request: {
      id: "approval-1",
      sessionId: "s1",
      kind: "extension.install",
      summary: "Install extension",
      details: {
        planError: "plugin needs http but no node provides it",
        capabilitySummary: "network: none (unverified) · fs: false (unverified)",
        surface: "consumes is declared intent, not a limit",
      },
    },
  })

  // El error del plan se pinta aunque no haya plan, y el informe no queda sepultado.
  assertEquals(lines[1]?.includes("plan no resoluble: plugin needs http"), true)
  assertEquals(lines[2]?.includes("capacidades: network: none (unverified)"), true)
  assertEquals(lines[3]?.includes("superficie: consumes is declared intent"), true)
})

Deno.test("un evento que no es delta cierra el renglón antes de pintar su línea", () => {
  const { lines, chunks, presenter } = presenterHarness()
  presenter.event(delta("texto"))
  presenter.event({
    type: "approval.requested",
    sessionId: "s1",
    request: { id: "approval-1", sessionId: "s1", kind: "shell", summary: "Run a command" },
  })

  assertEquals(chunks.join(""), "Assistant: texto\n")
  assertEquals(lines[0], "Approval approval-1 (shell) for session s1: Run a command")
})

Deno.test("cada mensaje del assistant abre su propio renglón", () => {
  const { lines, chunks, presenter } = presenterHarness()
  presenter.event(delta("uno"))
  presenter.event(assistant("uno"))
  presenter.event({
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: { role: "tool", name: "calculate", toolCallId: "call-1", content: "1" },
  })
  presenter.event(delta("dos"))
  presenter.event(assistant("dos"))

  assertEquals(chunks.join(""), "Assistant: uno\nAssistant: dos\n")
  assertEquals(lines, ["Tool result: 1"])
})

/** CLI completa sobre una sesión en memoria, con el LLM indicado. */
async function runCli(
  llm: Llm,
  output: ((line: string) => void) & { write?: (text: string) => void },
  terminal?: TerminalPort,
): Promise<{ readonly ctx: Context; readonly log: string[] }> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), llm)
  await installCliCommands(ctx)
  const log: string[] = []
  const completed = nextEvent(ctx, "run.completed")
  const stdin = () =>
    (async function* () {
      yield "hola"
      await completed
      yield "/quit"
    })()
  const cli = ctx.use(
    cliComponent({
      stdin,
      output: Object.assign(
        (line: string) => {
          log.push(`line:${line}`)
          output(line)
        },
        output.write === undefined ? {} : {
          write: (text: string) => {
            log.push(`chunk:${text}`)
            output.write?.(text)
          },
        },
      ),
      ...(terminal === undefined ? {} : { terminal }),
    }),
  )
  await cli.await()
  await ctx.cli.run()
  return { ctx, log }
}

Deno.test("la CLI imprime el texto en vuelo cuando output.write existe", async () => {
  const chunks: string[] = []
  const { ctx, log } = await runCli(
    streamingLlm(["un ", "turno"], "un turno"),
    Object.assign((_line: string) => {}, { write: (text: string) => void chunks.push(text) }),
  )

  assertEquals(chunks.join(""), "Assistant: un turno\n")
  // El anuncio del run sale antes que el primer trozo: el texto no parte la línea de arranque.
  const started = log.findIndex((entry) => entry.startsWith("line:Started run "))
  const firstChunk = log.findIndex((entry) => entry.startsWith("chunk:"))
  assertEquals(started >= 0 && firstChunk > started, true)
  // El mensaje final no se repite y el desenlace sigue al cierre del renglón.
  assertEquals(log.some((entry) => entry === "line:Assistant: un turno"), false)
  assertEquals(log.at(-1)?.endsWith(" completed"), true)

  await ctx.fiber.dispose()
})

Deno.test("la CLI colorea cuando el terminal es interactivo", async () => {
  const chunks: string[] = []
  const { ctx, log } = await runCli(
    streamingLlm(["un ", "turno"], "un turno"),
    Object.assign((_line: string) => {}, { write: (text: string) => void chunks.push(text) }),
    fakeTerminal(),
  )

  assertEquals(chunks.join("").includes("\u001b[36mAssistant:\u001b[0m"), true)
  assertEquals(log.some((entry) => entry.includes("\u001b[32mcompleted\u001b[0m")), true)

  await ctx.fiber.dispose()
})

Deno.test("NO_COLOR desactiva el color aunque haya terminal", async () => {
  const chunks: string[] = []
  const { ctx, log } = await runCli(
    streamingLlm(["un ", "turno"], "un turno"),
    Object.assign((_line: string) => {}, { write: (text: string) => void chunks.push(text) }),
    fakeTerminal({ "no-color": "1" }),
  )

  assertEquals(chunks.join(""), "Assistant: un turno\n")
  assertEquals(log.some((entry) => entry.includes("\u001b")), false)

  await ctx.fiber.dispose()
})

Deno.test("sin output.write la CLI no pinta deltas y la respuesta sale entera", async () => {
  const { ctx, log } = await runCli(
    streamingLlm(["un ", "turno"], "un turno"),
    (_line: string) => {},
  )

  assertEquals(log.some((entry) => entry.startsWith("chunk:")), false)
  assertEquals(log.includes("line:Assistant: un turno"), true)

  await ctx.fiber.dispose()
})

Deno.test("un presenter montado sigue recibiendo run.delta", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), streamingLlm(["x"], "x"))
  await installCliCommands(ctx)
  const events: string[] = []
  const custom: Component = {
    inject: [],
    provide: ["presenter"],
    apply: async function* (provider) {
      yield provider.provide("presenter", {
        event: (event: HarnessEvent) => void events.push(event.type),
      })
    },
  }
  await ctx.use(custom).await()
  const completed = nextEvent(ctx, "run.completed")
  const stdin = () =>
    (async function* () {
      yield "hola"
      await completed
      yield "/quit"
    })()
  const cli = ctx.use(cliComponent({ stdin, output: () => {} }))
  await cli.await()
  await ctx.cli.run()

  assertEquals(events.includes("run.delta"), true)

  await ctx.fiber.dispose()
})
