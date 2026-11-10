import { assert, assertEquals } from "@std/assert"
import { Context } from "@stroma/core"
import type { HarnessEvent, SseOptions } from "../mod.ts"
import "../src/contracts.ts"
import {
  api,
  createSession,
  echoLlm,
  installHttp,
  installInteractive,
  jsonApi,
  MemorySessionFileSystem,
  nextEvent,
  TEST_TOKEN,
  withTimeout,
} from "./support/harness.ts"

interface Frame {
  readonly event: string
  readonly data: unknown
  readonly id?: number
}

/** Lector de frames SSE sobre el cuerpo de la respuesta. */
class SseReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>
  readonly #decoder = new TextDecoder()
  #buffer = ""

  constructor(body: ReadableStream<Uint8Array>) {
    this.#reader = body.getReader()
  }

  async next(timeoutMs = 5000): Promise<Frame> {
    while (true) {
      const boundary = this.#buffer.indexOf("\n\n")
      if (boundary >= 0) {
        const raw = this.#buffer.slice(0, boundary)
        this.#buffer = this.#buffer.slice(boundary + 2)
        const frame = parseFrame(raw)
        if (frame) return frame
        continue // keep-alive u otro comentario
      }
      const { value, done } = await withTimeout(this.#reader.read(), timeoutMs)
      if (done) throw new Error("SSE stream finished before the expected frame")
      this.#buffer += this.#decoder.decode(value, { stream: true })
    }
  }

  async collect(count: number, timeoutMs = 5000): Promise<Frame[]> {
    const frames: Frame[] = []
    for (let index = 0; index < count; index++) frames.push(await this.next(timeoutMs))
    return frames
  }

  async close(): Promise<void> {
    await this.#reader.cancel().catch(() => undefined)
  }

  /** Drena hasta que el cuerpo termina; convierte un cierre esperado en un booleano. */
  async closed(timeoutMs = 5000): Promise<boolean> {
    while (true) {
      const boundary = this.#buffer.indexOf("\n\n")
      if (boundary >= 0) {
        this.#buffer = this.#buffer.slice(boundary + 2)
        continue
      }
      const { value, done } = await withTimeout(this.#reader.read(), timeoutMs)
      if (done) return true
      this.#buffer += this.#decoder.decode(value, { stream: true })
    }
  }
}

function parseFrame(raw: string): Frame | undefined {
  let event: string | undefined
  let id: number | undefined
  const data: string[] = []
  for (const line of raw.split("\n")) {
    if (line.startsWith(":")) return undefined
    if (line.startsWith("event:")) event = line.slice("event:".length).trim()
    else if (line.startsWith("id:")) id = Number(line.slice("id:".length).trim())
    else if (line.startsWith("data:")) data.push(line.slice("data:".length).trimStart())
  }
  if (event === undefined) return undefined
  const payload = data.join("\n")
  return { event, id, data: payload ? JSON.parse(payload) : undefined }
}

async function setup(sseOptions: SseOptions = { heartbeatMs: false }): Promise<Context> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false }, sseOptions)
  return ctx
}

async function startRun(ctx: Context, sessionId: string, message: string): Promise<void> {
  const completed = nextEvent(ctx, "run.completed")
  const response = await ctx.httpServer.fetch(
    jsonApi(`/sessions/${sessionId}/messages`, "POST", { message }, TEST_TOKEN),
  )
  assertEquals(response.status, 202)
  await completed
}

Deno.test("SSE entrega el ciclo del run con secuencia y tipos", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events`, {}, TEST_TOKEN),
  )
  assertEquals(response.headers.get("content-type")?.startsWith("text/event-stream"), true)
  const reader = new SseReader(response.body!)

  assertEquals((await reader.next()).event, "ready")
  const completed = nextEvent(ctx, "run.completed")
  await ctx.httpServer.fetch(
    jsonApi(`/sessions/${session.id}/messages`, "POST", { message: "hola" }, TEST_TOKEN),
  )
  const frames: Frame[] = []
  while (frames.at(-1)?.event !== "run.completed") frames.push(await reader.next())
  await completed

  assertEquals(frames.map((frame) => frame.event), [
    "run.started",
    "run.message",
    "run.message",
    "run.completed",
  ])
  assertEquals(frames.map((frame) => frame.id), [2, 3, 4, 5])

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("SSE filtra por sesión y reproduce el backlog con since=0", async () => {
  const ctx = await setup()
  const first = await createSession(ctx)
  const second = await createSession(ctx)
  await startRun(ctx, first.id, "alpha")
  await startRun(ctx, second.id, "beta")

  const response = await ctx.httpServer.fetch(
    api(`/sessions/${first.id}/events?since=0`, {}, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  const frames = await reader.collect(6)

  assertEquals(frames[0].event, "ready")
  assertEquals(frames.slice(1).map((frame) => frame.event), [
    "session.created",
    "run.started",
    "run.message",
    "run.message",
    "run.completed",
  ])
  assertEquals(
    frames.slice(1).every((frame) => (frame.data as { sessionId: string }).sessionId === first.id),
    true,
  )

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("SSE reanuda desde Last-Event-ID sin repetir lo ya leído", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  await startRun(ctx, session.id, "hola")
  // Secuencias: 1 session.created, 2 run.started, 3 run.message (user), 4 run.message, 5
  // run.completed, 6 run.settled.
  assertEquals(ctx.events.lastSeq(), 6)

  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events`, { headers: { "last-event-id": "3" } }, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  const frames = await reader.collect(3)

  assertEquals(frames[0].event, "ready")
  assertEquals(frames.slice(1).map((frame) => frame.id), [4, 5])

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("el lease de lectura impide borrar la sesión mientras se transmite", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events`, {}, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  const conflict = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(conflict.status, 409)
  const body = await conflict.json() as { error: { code: string } }
  assertEquals(body.error.code, "conflict")

  await reader.close()
  // El cierre del consumidor libera el lease en el mismo tick.
  await Promise.resolve()
  const deleted = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(deleted.status, 204)

  await ctx.fiber.dispose()
})

Deno.test("un consumidor SSE lento no bloquea al agent loop", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events`, {}, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  // Nadie lee el cuerpo mientras el run corre: la cola acotada del bus es la que absorbe.
  const completed = nextEvent(ctx, "run.completed")
  const started = await ctx.httpServer.fetch(
    jsonApi(`/sessions/${session.id}/messages`, "POST", { message: "sin leer" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  await completed
  assertEquals(ctx.events.dropped(), 0)

  const frames = await reader.collect(4)
  assertEquals(frames.map((frame) => frame.event), [
    "run.started",
    "run.message",
    "run.message",
    "run.completed",
  ])

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("SSE responde 404 para una sesión desconocida", async () => {
  const ctx = await setup()
  const response = await ctx.httpServer.fetch(api("/sessions/unknown/events", {}, TEST_TOKEN))
  assertEquals(response.status, 404)
  await ctx.fiber.dispose()
})

Deno.test("la marca de la sesión une el historial con el stream sin perder eventos", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  await startRun(ctx, session.id, "uno")

  const detail = await (await ctx.httpServer.fetch(api(`/sessions/${session.id}`, {}, TEST_TOKEN)))
    .json() as { lastSeq: number; messages: unknown[] }
  assertEquals(detail.messages.length, 2)
  assertEquals(detail.lastSeq, ctx.events.lastSeqFor(session.id))

  // Eventos publicados en la ventana entre leer el historial y suscribirse.
  await startRun(ctx, session.id, "dos")

  // El cliente abre con la marca que leyó y recibe justo lo que pasó después.
  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events?since=${detail.lastSeq}`, {}, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  const ready = await reader.next()
  assertEquals(ready.event, "ready")
  assertEquals((ready.data as { since: number }).since, detail.lastSeq)

  const frames = await reader.collect(4)
  assertEquals(frames.map((frame) => frame.event), [
    "run.started",
    "run.message",
    "run.message",
    "run.completed",
  ])
  assertEquals(frames[0].id! > detail.lastSeq, true)

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("el heartbeat no rompe los frames", async () => {
  const ctx = await setup({ heartbeatMs: 20 })
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  const completed = nextEvent(ctx, "run.completed")
  await ctx.httpServer.fetch(
    jsonApi(`/sessions/${session.id}/messages`, "POST", { message: "ping" }, TEST_TOKEN),
  )
  const frames: Frame[] = []
  while (frames.at(-1)?.event !== "run.completed") frames.push(await reader.next())
  await completed

  assertEquals(frames.map((frame) => frame.event), [
    "run.started",
    "run.message",
    "run.message",
    "run.completed",
  ])

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("un cliente que no drena se cierra por desbordamiento y libera el lease", async () => {
  const ctx = await setup({ heartbeatMs: false, maxBufferedBytes: 256 })
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))

  // Nadie lee todavía: cada frame cabe por sí solo, pero el presupuesto no se repone y el primero
  // que no encuentra sitio cierra el stream en vez de acumular memoria.
  for (let index = 0; index < 5; index++) {
    ctx.events.publish({
      type: "run.message",
      sessionId: session.id,
      runId: "r",
      message: { role: "assistant", content: "x".repeat(20) },
    })
  }

  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")
  // Los frames que cupieron antes de llenar la cola se entregan; el que no encuentra sitio cierra.
  let overflow = await reader.next()
  for (let index = 0; index < 6 && overflow.event !== "error"; index++) {
    overflow = await reader.next()
  }
  assert(overflow.event === "error", "el stream no terminó por desbordamiento")
  assertEquals((overflow.data as { code: string }).code, "stream_overflow")

  // El cierre libera el lease: la sesión vuelve a poder borrarse.
  const deleted = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(deleted.status, 204)
  await ctx.fiber.dispose()
})

Deno.test("un frame que por sí solo no cabe se descarta y el stream sigue", async () => {
  const ctx = await setup({ heartbeatMs: false, maxBufferedBytes: 256 })
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  // 2000 caracteres con un presupuesto de 256: este frame no se entregaría ni con el cliente
  // drenando, así que se descarta en vez de cerrar el stream y dejar sin ver lo que viene detrás.
  ctx.events.publish({
    type: "run.message",
    sessionId: session.id,
    runId: "r",
    message: { role: "assistant", content: "x".repeat(2000) },
  })
  ctx.events.publish({ type: "run.completed", sessionId: session.id, runId: "r", answer: "ok" })

  const next = await reader.next()
  assertEquals(next.event, "run.completed")
  assertEquals((next.data as { answer: string }).answer, "ok")

  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("el tope de streams por credencial responde 429 y se libera al cerrar", async () => {
  const ctx = await setup({ heartbeatMs: false, maxStreamsPerCredential: 1 })
  const session = await createSession(ctx)
  const first = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  assertEquals(first.status, 200)

  const blocked = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  assertEquals(blocked.status, 429)
  const body = await blocked.json() as { error: { code: string } }
  assertEquals(body.error.code, "too_many_streams")

  await first.body!.cancel()
  const again = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  assertEquals(again.status, 200)
  await again.body!.cancel()

  await ctx.fiber.dispose()
})

Deno.test("el teardown del servidor cierra los streams en vuelo", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  await ctx.fiber.dispose()

  // El abort del cierre termina el cuerpo; el lector no se queda esperando para siempre.
  assertEquals(await reader.closed(), true)
})

Deno.test("un evento que no serializa se descarta sin cerrar el stream", async () => {
  const ctx = await setup()
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(api(`/sessions/${session.id}/events`, {}, TEST_TOKEN))
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  // Una capacidad puede publicar un `unknown` que no serializa: ese frame se descarta —el detalle
  // que lo llevaba se pierde, no la conexión— y el evento siguiente llega. Cerrar aquí, además,
  // dejaría el evento en el backlog y cada reconexión volvería a fallar en el mismo punto.
  const circular: Record<string, unknown> = {
    type: "run.completed",
    sessionId: session.id,
    runId: "r1",
    answer: "ok",
  }
  circular.self = circular
  ctx.events.publish(circular as unknown as HarnessEvent)
  ctx.events.publish({
    type: "run.failed",
    sessionId: session.id,
    runId: "r1",
    error: "después del frame ilegible",
  })

  const frame = await reader.next()
  assertEquals(frame.event, "run.failed")
  assertEquals((frame.data as { error?: string }).error, "después del frame ilegible")
  await reader.close()
  await ctx.fiber.dispose()
})

Deno.test("SSE entrega run.delta entre el mensaje de usuario y el assistant cerrado", async () => {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* () {
      yield { type: "content", text: "Ho" } as const
      yield { type: "content", text: "la" } as const
      yield { type: "done", response: { content: "Hola" } } as const
    },
  })
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false }, { heartbeatMs: false })
  const session = await createSession(ctx)
  const response = await ctx.httpServer.fetch(
    api(`/sessions/${session.id}/events`, {}, TEST_TOKEN),
  )
  const reader = new SseReader(response.body!)
  assertEquals((await reader.next()).event, "ready")

  const completed = nextEvent(ctx, "run.completed")
  await ctx.httpServer.fetch(
    jsonApi(`/sessions/${session.id}/messages`, "POST", { message: "saluda" }, TEST_TOKEN),
  )
  const frames: Frame[] = []
  while (frames.at(-1)?.event !== "run.completed") frames.push(await reader.next())
  await completed

  assertEquals(frames.map((frame) => frame.event), [
    "run.started",
    "run.message",
    "run.delta",
    "run.delta",
    "run.message",
    "run.completed",
  ])
  assertEquals(
    frames.filter((frame) => frame.event === "run.delta").map((frame) => frame.data),
    [
      {
        type: "run.delta",
        sessionId: session.id,
        runId: (frames[0].data as { runId: string }).runId,
        text: "Ho",
      },
      {
        type: "run.delta",
        sessionId: session.id,
        runId: (frames[0].data as { runId: string }).runId,
        text: "la",
      },
    ],
  )
  await reader.close()
  await ctx.fiber.dispose()
})
