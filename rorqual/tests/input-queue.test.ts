/**
 * Cola de entrada del REPL (M17b, S1).
 *
 * El bucle encola la línea que llega con un run vivo y la envía cuando la sesión se asienta; al
 * cerrar por EOF vacía lo que quede. Antes de esto la segunda línea de una tubería se descartaba con
 * un `conflict`, así que estas pruebas fijan la corrección del modo no interactivo.
 */
import { assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { cliComponent, type Llm } from "../mod.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installCliCommands,
  installInteractive,
  MemorySessionFileSystem,
  nextEvent,
} from "./support/harness.ts"

/**
 * LLM que no contesta hasta que la prueba libera cada llamada, en orden.
 *
 * `release()` espera a que la llamada esté en vuelo: `run.started` se publica antes de que el agente
 * pida la primera respuesta, así que liberar en cuanto llega el evento sería adelantarse.
 */
function gatedLlm(): { readonly llm: Llm; release(): Promise<void> } {
  const pending: Array<() => void> = []
  const waiters: Array<() => void> = []
  const wake = (): void => {
    while (waiters.length > 0 && pending.length > 0) waiters.shift()?.()
  }
  const llm: Llm = {
    complete({ messages, signal }) {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content ?? ""
      return new Promise((resolve, reject) => {
        pending.push(() => resolve({ content: `answer:${input}` }))
        // Igual que `blockingLlm`: cancelar el run rechaza la espera en vez de dejarla colgada.
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        wake()
      })
    },
  }
  return {
    llm,
    async release() {
      if (pending.length === 0) await new Promise<void>((resolve) => waiters.push(resolve))
      const next = pending.shift()
      if (next === undefined) throw new Error("no hay ninguna respuesta esperando")
      next()
    },
  }
}

/** Contenido del transcript de la única sesión creada por la CLI. */
async function transcript(ctx: Context): Promise<readonly string[]> {
  const [session] = ctx.sessionStore.list()
  if (session === undefined) return []
  const managed = await ctx.sessionStore.open(session.id)
  return managed?.session.messages().map(({ content }) => content) ?? []
}

Deno.test("la línea que llega con un run vivo se encola y se envía al asentarse", async () => {
  const ctx = Context.create()
  const gate = gatedLlm()
  await installInteractive(ctx, new MemorySessionFileSystem(), gate.llm)
  await installCliCommands(ctx)
  const output: string[] = []
  const stdin = async function* () {
    const firstStarted = nextEvent(ctx, "run.started")
    yield "one"
    await firstStarted
    // El run sigue vivo: la línea se encola en vez de perderse.
    yield "two"
    const secondStarted = nextEvent(ctx, "run.started")
    await gate.release()
    await secondStarted
    const completed = nextEvent(ctx, "run.completed")
    await gate.release()
    await completed
    yield "/quit"
  }
  const cli = ctx.use(
    cliComponent({
      stdin: () => stdin(),
      output: (line) => output.push(line),
      write: () => {},
    }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.includes("queued 1"), true)
  assertEquals(output.filter((line) => line.startsWith("Started run ")).length, 2)
  assertEquals(await transcript(ctx), ["one", "answer:one", "two", "answer:two"])
  await ctx.fiber.dispose()
})

Deno.test("una tubería con N líneas ejecuta N runs en orden, sin prompts ni avisos", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installCliCommands(ctx)
  const output: string[] = []
  const stdin = () =>
    (async function* () {
      yield "a"
      yield "b"
      yield "c"
    })()
  const cli = ctx.use(cliComponent({ stdin, output: (line) => output.push(line) }))
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.filter((line) => line.startsWith("Started run ")).length, 3)
  assertEquals(await transcript(ctx), ["a", "answer:a", "b", "answer:b", "c", "answer:c"])
  // Sin terminal no hay aviso de cola ni marcador, y la salida sigue sin ANSI.
  assertEquals(output.some((line) => line.startsWith("queued ")), false)
  assertEquals(output.some((line) => line.includes("\u001b[")), false)
  await ctx.fiber.dispose()
})

Deno.test("/cancel vacía la cola del run cancelado y avisa cuántas líneas descartó", async () => {
  const ctx = Context.create()
  const gate = gatedLlm()
  await installInteractive(ctx, new MemorySessionFileSystem(), gate.llm)
  await installCliCommands(ctx)
  const output: string[] = []
  const stdin = async function* () {
    const started = nextEvent(ctx, "run.started")
    yield "one"
    await started
    yield "two"
    yield "three"
    yield "/cancel"
    yield "/quit"
  }
  const cli = ctx.use(
    cliComponent({
      stdin: () => stdin(),
      output: (line) => output.push(line),
      write: () => {},
    }),
  )
  await cli.await()
  await ctx.cli.run()

  assertEquals(output.includes("queued 2"), true)
  assertEquals(output.includes("Discarded 2 queued lines."), true)
  // Cancelar no deja pasar las líneas encoladas: solo se ejecutó la del run vivo.
  assertEquals(await transcript(ctx), ["one"])
  await ctx.fiber.dispose()
})
