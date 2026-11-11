/**
 * Texto en vuelo en la CLI (M17, entrega b).
 *
 * `run.delta` es transporte (M1): la CLI lo pinta solo si el host aporta `output.write`, y el
 * mensaje final sigue siendo la fuente canónica. Estas pruebas fijan las dos caras: sin trozos la
 * salida es la de siempre, y con trozos no se duplica el contenido al cerrar el turno.
 */
import { assertEquals } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import { cliComponent, type HarnessEvent, linePresenter, type Llm } from "../mod.ts"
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

function presenterHarness(): {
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
    }),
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
