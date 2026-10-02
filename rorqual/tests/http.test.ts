import { assertEquals } from "@std/assert"
import { Context } from "@stroma/core"
import { httpComponent, type HttpOptions, type Llm } from "../mod.ts"
import "../src/contracts.ts"
import {
  api,
  blockingLlm,
  createSession,
  echoLlm,
  installHttp,
  installInteractive,
  jsonApi,
  MemorySessionFileSystem,
  nextEvent,
  TEST_TOKEN,
} from "./support/harness.ts"

async function setup(
  options: HttpOptions = {},
  llm: Llm = echoLlm(),
): Promise<Context> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), llm)
  await installHttp(ctx, { authToken: TEST_TOKEN, allowAnonymous: false, ...options })
  return ctx
}

async function readError(response: Response): Promise<{ code: string; message: string }> {
  const body = await response.json() as { error: { code: string; message: string } }
  return body.error
}

async function readJson<T>(response: Response): Promise<T> {
  return await response.json() as T
}

Deno.test("HTTP exige credencial Bearer salvo en /health", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/health"))).status, 200)
  assertEquals((await fetch(api("/sessions"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, "wrong-token"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)

  await ctx.fiber.dispose()
})

Deno.test("POST /sessions crea y GET /sessions/:id sirve metadata, estado e historial", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const listed = await readJson<{ sessions: Array<Record<string, unknown>> }>(
    await fetch(api("/sessions", {}, TEST_TOKEN)),
  )
  assertEquals(listed.sessions, [{
    id: created.id,
    createdAt: created.createdAt,
    status: "idle",
  }])

  const completed = nextEvent(ctx, "run.completed")
  const started = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "hola" }, TEST_TOKEN),
  )
  assertEquals(started.status, 202)
  const { runId } = await readJson<{ runId: string }>(started)
  assertEquals(typeof runId, "string")
  await completed

  const detail = await readJson<
    { status: string; lastSeq: number; messages: Array<{ content: string }> }
  >(
    await fetch(api(`/sessions/${created.id}`, {}, TEST_TOKEN)),
  )
  assertEquals(detail.status, "idle")
  assertEquals(detail.messages.map((message) => message.content), ["hola", "answer:hola"])
  // Marca de unión con el stream: la última secuencia publicada para esa sesión.
  assertEquals(detail.lastSeq, ctx.events.lastSeqFor(created.id))
  assertEquals(detail.lastSeq > 0, true)
  assertEquals((await fetch(api("/sessions/unknown", {}, TEST_TOKEN))).status, 404)

  await ctx.fiber.dispose()
})

Deno.test("los mensajes rechazan sesiones desconocidas y solapamientos, y cancel responde", async () => {
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const ctx = await setup({}, blockingLlm(markStarted))
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const missing = await fetch(
    jsonApi("/sessions/unknown/messages", "POST", { message: "x" }, TEST_TOKEN),
  )
  assertEquals(missing.status, 404)
  assertEquals((await readError(missing)).code, "not_found")

  const running = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "hold" }, TEST_TOKEN),
  )
  assertEquals(running.status, 202)
  await started

  const overlap = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "again" }, TEST_TOKEN),
  )
  assertEquals(overlap.status, 409)
  assertEquals((await readError(overlap)).code, "conflict")

  const cancelled = nextEvent(ctx, "run.cancelled")
  const cancel = await fetch(api(`/sessions/${created.id}/cancel`, { method: "POST" }, TEST_TOKEN))
  assertEquals(cancel.status, 200)
  assertEquals(await readJson<{ cancelled: boolean }>(cancel), { cancelled: true })
  await cancelled

  const unknownCancel = await fetch(api("/sessions/unknown/cancel", { method: "POST" }, TEST_TOKEN))
  assertEquals(unknownCancel.status, 404)

  await ctx.fiber.dispose()
})

Deno.test("DELETE /sessions/:id borra el transcript y respeta el lock de ejecución", async () => {
  const ctx = await setup()
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const deleted = await fetch(api(`/sessions/${created.id}`, { method: "DELETE" }, TEST_TOKEN))
  assertEquals(deleted.status, 204)
  assertEquals(ctx.sessionStore.list(), [])
  assertEquals(
    (await fetch(api(`/sessions/${created.id}`, { method: "DELETE" }, TEST_TOKEN))).status,
    404,
  )

  await ctx.fiber.dispose()

  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const locked = await setup({}, blockingLlm(markStarted))
  const held = await createSession(locked)
  const run = await locked.httpServer.fetch(
    jsonApi(`/sessions/${held.id}/messages`, "POST", { message: "hold" }, TEST_TOKEN),
  )
  assertEquals(run.status, 202)
  await started
  const conflict = await locked.httpServer.fetch(
    api(`/sessions/${held.id}`, { method: "DELETE" }, TEST_TOKEN),
  )
  assertEquals(conflict.status, 409)
  assertEquals((await readError(conflict)).code, "conflict")
  const cancelled = nextEvent(locked, "run.cancelled")
  locked.runManager.cancel(held.id)
  await cancelled

  await locked.fiber.dispose()
})

Deno.test("los límites y errores HTTP son estables", async () => {
  const ctx = await setup({ maxBodyBytes: 32 })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)

  const tooLarge = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "x".repeat(200) }, TEST_TOKEN),
  )
  assertEquals(tooLarge.status, 413)
  assertEquals((await readError(tooLarge)).code, "payload_too_large")

  const badJson = await fetch(api(`/sessions/${created.id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  }, TEST_TOKEN))
  assertEquals(badJson.status, 400)
  assertEquals((await readError(badJson)).code, "invalid_input")

  const badShape = await fetch(
    jsonApi(`/sessions/${created.id}/messages`, "POST", { message: "  " }, TEST_TOKEN),
  )
  assertEquals(badShape.status, 400)

  const noRoute = await fetch(api("/nope", {}, TEST_TOKEN))
  assertEquals(noRoute.status, 404)
  assertEquals((await readError(noRoute)).code, "not_found")

  await ctx.fiber.dispose()
})

Deno.test("el rate limit básico responde 429 con Retry-After y no afecta a /health", async () => {
  const ctx = await setup({ rateLimit: { windowMs: 60_000, max: 2 } })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)
  const limited = await fetch(api("/sessions", {}, TEST_TOKEN))
  assertEquals(limited.status, 429)
  assertEquals((await readError(limited)).code, "rate_limited")
  assertEquals(limited.headers.get("retry-after") !== null, true)

  for (let index = 0; index < 5; index++) {
    assertEquals((await fetch(api("/health"))).status, 200)
  }

  await ctx.fiber.dispose()
})

Deno.test("la ruta de approval queda reservada y responde 501 hasta la Fase 6", async () => {
  const ctx = await setup()
  const response = await ctx.httpServer.fetch(
    jsonApi("/sessions/unknown/approvals/a1", "POST", {}, TEST_TOKEN),
  )
  assertEquals(response.status, 501)
  assertEquals((await readError(response)).code, "not_implemented")
  await ctx.fiber.dispose()
})

Deno.test("el transporte HTTP no inyecta el LLM ni conoce credenciales del proveedor", () => {
  const component = httpComponent({ serve: null, allowAnonymous: true })
  // `events` entra solo para la marca de secuencia; la ausencia de `llm` es la garantía que importa.
  assertEquals(component.inject, ["sessionStore", "sessionRuns", "runManager", "events"])
  assertEquals(component.inject?.includes("llm"), false)
})

Deno.test("el forcejeo de credencial también está limitado", async () => {
  const ctx = await setup({ rateLimit: { windowMs: 60_000, max: 2 } })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)

  assertEquals((await fetch(api("/sessions", {}, "wrong"))).status, 401)
  assertEquals((await fetch(api("/sessions", {}, "wrong"))).status, 401)
  const limited = await fetch(api("/sessions", {}, "wrong"))
  assertEquals(limited.status, 429)
  assertEquals((await readError(limited)).code, "rate_limited")
  // Rotar tokens no esquiva la cubeta compartida de intentos fallidos.
  assertEquals((await fetch(api("/sessions", {}, "another"))).status, 429)
  // La credencial buena sigue pasando mientras el forcejeo está limitado.
  assertEquals((await fetch(api("/sessions", {}, TEST_TOKEN))).status, 200)

  await ctx.fiber.dispose()
})

Deno.test("un parámetro mal codificado responde 400 y no 500", async () => {
  const ctx = await setup()
  const response = await ctx.httpServer.fetch(api("/sessions/%", {}, TEST_TOKEN))
  assertEquals(response.status, 400)
  assertEquals((await readError(response)).code, "invalid_input")
  await ctx.fiber.dispose()
})

Deno.test("un cuerpo que no termina vence con 408", async () => {
  const ctx = await setup({ bodyTimeoutMs: 30 })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const created = await createSession(ctx)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // Un primer trozo válido y nunca el cierre: simula un cliente que se queda a medias.
      controller.enqueue(new TextEncoder().encode("{"))
    },
  })
  const response = await fetch(
    new Request(`http://harness.test/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json" },
      body,
    }),
  )
  assertEquals(response.status, 408)
  assertEquals((await readError(response)).code, "request_timeout")
  await ctx.fiber.dispose()
})

Deno.test("el bind inyectable informa la dirección y el teardown lo cierra", async () => {
  let shutdowns = 0
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), echoLlm())
  await installHttp(ctx, {
    authToken: TEST_TOKEN,
    allowAnonymous: false,
    serve: (options) => {
      options.onListen?.({ hostname: options.hostname, port: options.port })
      return {
        shutdown: () => {
          shutdowns += 1
          return Promise.resolve()
        },
      }
    },
  })

  assertEquals(ctx.httpServer.address(), { hostname: "127.0.0.1", port: 8787 })
  await ctx.fiber.dispose()
  assertEquals(shutdowns, 1)
})

Deno.test("sin allowlist no hay CORS; con allowlist el preflight responde", async () => {
  const sameOrigin = await setup()
  const noCors = await sameOrigin.httpServer.fetch(api("/sessions", {}, TEST_TOKEN))
  assertEquals(noCors.headers.get("access-control-allow-origin"), null)
  assertEquals(
    (await sameOrigin.httpServer.fetch(api("/sessions", { method: "OPTIONS" }, TEST_TOKEN))).status,
    404,
  )
  await sameOrigin.fiber.dispose()

  const ctx = await setup({ allowedOrigins: ["http://app.test"] })
  const fetch = (request: Request) => ctx.httpServer.fetch(request)
  const allowed = await fetch(
    api("/sessions", { headers: { origin: "http://app.test" } }, TEST_TOKEN),
  )
  assertEquals(allowed.headers.get("access-control-allow-origin"), "http://app.test")
  const rejected = await fetch(
    api("/sessions", { headers: { origin: "http://evil.test" } }, TEST_TOKEN),
  )
  assertEquals(rejected.headers.get("access-control-allow-origin"), null)

  // El preflight no lleva credencial y responde por la ruta registrada.
  const preflight = await fetch(api("/sessions", {
    method: "OPTIONS",
    headers: {
      origin: "http://app.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type, last-event-id",
    },
  }))
  assertEquals(preflight.status, 204)
  assertEquals(
    preflight.headers.get("access-control-allow-methods")?.includes("POST"),
    true,
  )
  const allowedHeaders = preflight.headers.get("access-control-allow-headers")?.toLowerCase() ?? ""
  assertEquals(allowedHeaders.includes("authorization"), true)
  // La reanudación del stream manda `last-event-id`; sin permitirla, el navegador rechazaba el
  // preflight de la reconexión (D80).
  assertEquals(allowedHeaders.includes("last-event-id"), true)

  await ctx.fiber.dispose()
})
