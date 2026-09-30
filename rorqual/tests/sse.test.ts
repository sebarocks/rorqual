import { assertEquals } from "@std/assert"
import { Context } from "@stroma/core"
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

async function setup(): Promise<Context> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false })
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
  // Secuencias: 1 session.created, 2 run.started, 3 run.message (user), 4 run.message, 5 run.completed.
  assertEquals(ctx.events.lastSeq(), 5)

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
