/**
 * Protocolo y observación: CORS y `x-request-id` (modo-serve.md, §5.2, §5.3; D179).
 */
import { assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  carrierComponent,
  corsComponent,
  healthComponent,
  type HttpObservation,
  jsonWireComponent,
  observeComponent,
  type ServeFn,
} from "../mod.ts"
import "../src/contracts.ts"

interface FakePort {
  readonly serve: ServeFn
  fetch(request: Request): Promise<Response>
}

function fakePort(): FakePort {
  let handler: ((request: Request) => Promise<Response>) | undefined
  const serve: ServeFn = (options, h) => {
    handler = h
    options.onListen?.({ hostname: options.hostname, port: options.port })
    return { shutdown: () => Promise.resolve() }
  }
  return {
    serve,
    fetch(request) {
      if (handler === undefined) throw new Error("no server")
      return handler(request)
    },
  }
}

const ORIGIN = "http://127.0.0.1:8788"

async function installProtocol(
  ctx: Context,
  port: FakePort,
  observations: HttpObservation[],
): Promise<void> {
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(corsComponent({ origins: [ORIGIN] })).await()
  await ctx.use(observeComponent({ sink: { observe: (event) => observations.push(event) } }))
    .await()
  await ctx.use(carrierComponent({
    serve: port.serve,
    port: 8787,
    pipeline: ["cors", "observe"],
  })).await()
  await ctx.use(healthComponent()).await()
}

Deno.test("cors: el preflight del origen autorizado responde 204 con cabeceras", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installProtocol(ctx, port, [])
  const preflight = await port.fetch(
    new Request("http://127.0.0.1:8787/health", {
      method: "OPTIONS",
      headers: {
        origin: ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type, last-event-id",
      },
    }),
  )
  assertEquals(preflight.status, 204)
  assertEquals(preflight.headers.get("access-control-allow-origin"), ORIGIN)
  assertEquals(
    (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes(
      "authorization",
    ),
    true,
  )
  await ctx.fiber.dispose()
})

Deno.test("cors: el preflight de un origen no autorizado deniega y la petición real no lleva cabeceras", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installProtocol(ctx, port, [])
  const preflight = await port.fetch(
    new Request("http://127.0.0.1:8787/health", {
      method: "OPTIONS",
      headers: { origin: "http://evil.test", "access-control-request-method": "GET" },
    }),
  )
  assertEquals(preflight.status, 403)

  const actual = await port.fetch(
    new Request("http://127.0.0.1:8787/health", {
      headers: { origin: "http://evil.test" },
    }),
  )
  assertEquals(actual.status, 200)
  assertEquals(actual.headers.get("access-control-allow-origin"), null)
  await ctx.fiber.dispose()
})

Deno.test("cors: la petición real del origen autorizado lleva allow-origin y vary", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installProtocol(ctx, port, [])
  const response = await port.fetch(
    new Request("http://127.0.0.1:8787/health", {
      headers: { origin: ORIGIN },
    }),
  )
  assertEquals(response.status, 200)
  assertEquals(response.headers.get("access-control-allow-origin"), ORIGIN)
  assertEquals(response.headers.get("vary")?.includes("Origin"), true)
  await ctx.fiber.dispose()
})

Deno.test("observe: añade x-request-id y emite petición y denegación", async () => {
  const ctx = Context.create()
  const port = fakePort()
  const observations: HttpObservation[] = []
  await installProtocol(ctx, port, observations)

  const ok = await port.fetch(new Request("http://127.0.0.1:8787/health"))
  assertEquals(ok.status, 200)
  const requestId = ok.headers.get("x-request-id")
  assertEquals(typeof requestId, "string")
  assertEquals(requestId!.length > 0, true)

  const missing = await port.fetch(new Request("http://127.0.0.1:8787/no-existe"))
  assertEquals(missing.status, 404)

  assertEquals(observations.length, 2)
  assertEquals(observations[0].kind, "request")
  assertEquals(observations[0].method, "GET")
  assertEquals(observations[0].path, "/health")
  assertEquals(observations[0].status, 200)
  assertEquals(observations[0].requestId, requestId)
  assertEquals(observations[1].path, "/no-existe")
  assertEquals(observations[1].status, 404)
  await ctx.fiber.dispose()
})
