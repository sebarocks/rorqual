/**
 * Carrier mínimo, wire y health (modo-serve.md, §4.2, §5.1, §5.3; D179).
 *
 * Corte vertical de la Fase 2: el carrier ata el socket, registra rutas con acceso,
 * responde el fallback, lee en proceso y cierra; `http.wire` pinta el sobre de error.
 * La admisión (identidad, fence, cuota) llega en la fase siguiente: el pipeline aquí
 * está vacío y el principal viaja por `read`.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  carrierComponent,
  HarnessError,
  healthComponent,
  jsonWireComponent,
  type ServeFn,
  statusForCode,
} from "../mod.ts"
import "../src/contracts.ts"

const PRINCIPAL = { kind: "bearer", id: "test-token" }

async function installCarrier(
  ctx: Context,
  serve: ServeFn | null = null,
): Promise<void> {
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(carrierComponent({ serve, port: 0 })).await()
}

Deno.test("carrier: health responde por read sin socket", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  await ctx.use(healthComponent()).await()
  const response = await ctx.http.read(new Request("http://harness.test/health"))
  assertEquals(response.status, 200)
  assertEquals(await response.json(), { status: "ok" })
  await ctx.fiber.dispose()
})

Deno.test("carrier: una ruta sin access no se registra", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  assertThrows(
    () =>
      ctx.http.register({
        method: "GET",
        path: "/sin-acceso",
        access: undefined as unknown as "public",
        handler: () => new Response("ok"),
      }),
    Error,
    "declares no access",
  )
  await ctx.fiber.dispose()
})

Deno.test("carrier: duplicar método y path es un error de composición", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  const route = {
    method: "GET",
    path: "/dup",
    access: "public" as const,
    handler: () => new Response("ok"),
  }
  ctx.http.register(route)
  assertThrows(() => ctx.http.register(route), Error, "Duplicate HTTP route: GET /dup")
  await ctx.fiber.dispose()
})

Deno.test("carrier: desregistrar retira la ruta y responde 404 con el sobre", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  const unregister = ctx.http.register({
    method: "GET",
    path: "/temporal",
    access: "public",
    handler: () => new Response("ok"),
  })
  assertEquals((await ctx.http.read(new Request("http://harness.test/temporal"))).status, 200)
  unregister()
  const missing = await ctx.http.read(new Request("http://harness.test/temporal"))
  assertEquals(missing.status, 404)
  assertEquals(await missing.json(), {
    error: { code: "not_found", message: "No route for GET /temporal" },
  })
  await ctx.fiber.dispose()
})

Deno.test("carrier: los parámetros de path llegan al handler", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  ctx.http.register({
    method: "GET",
    path: "/sessions/:id",
    access: "principal",
    handler: (_request, { params, principal }) =>
      new Response(JSON.stringify({ id: params.id, principal: principal?.id })),
  })
  const response = await ctx.http.read(
    new Request("http://harness.test/sessions/abc%20def"),
    PRINCIPAL,
  )
  assertEquals(await response.json(), { id: "abc def", principal: "test-token" })
  await ctx.fiber.dispose()
})

Deno.test("carrier: un HarnessError conserva código y estado; un fallo es internal", async () => {
  const ctx = Context.create()
  const logs: string[] = []
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(carrierComponent({ serve: null, logger: (line) => logs.push(line) })).await()
  ctx.http.register({
    method: "GET",
    path: "/dominio",
    access: "public",
    handler: () => {
      throw new HarnessError("conflict", "Session is running: x")
    },
  })
  ctx.http.register({
    method: "GET",
    path: "/roto",
    access: "public",
    handler: () => {
      throw new Error("boom")
    },
  })
  const domain = await ctx.http.read(new Request("http://harness.test/dominio"))
  assertEquals(domain.status, 409)
  assertEquals(await domain.json(), {
    error: { code: "conflict", message: "Session is running: x" },
  })
  const broken = await ctx.http.read(new Request("http://harness.test/roto"))
  assertEquals(broken.status, 500)
  assertEquals(await broken.json(), { error: { code: "internal", message: "Internal error" } })
  assertEquals(logs.length, 1)
  assert(logs[0].includes("boom"))
  await ctx.fiber.dispose()
})

Deno.test("carrier: un solo fallback y un upgrade por path", async () => {
  const ctx = Context.create()
  await installCarrier(ctx)
  ctx.http.fallback(() => new Response("spa"))
  assertThrows(
    () => ctx.http.fallback(() => new Response("otra")),
    Error,
    "Duplicate HTTP fallback",
  )
  const missing = await ctx.http.read(new Request("http://harness.test/cualquier/cosa"))
  assertEquals(await missing.text(), "spa")

  ctx.http.upgrade("/ws", () => new Response(null, { status: 101 }))
  assertThrows(
    () => ctx.http.upgrade("/ws", () => new Response(null, { status: 101 })),
    Error,
    "Duplicate HTTP upgrade: /ws",
  )
  await ctx.fiber.dispose()
})

Deno.test("carrier: listen ata el puerto y close deja de aceptar", async () => {
  const ctx = Context.create()
  let handler: ((request: Request) => Promise<Response>) | undefined
  let shutdownCalls = 0
  const serve: ServeFn = (options, h) => {
    handler = h
    options.onListen?.({ hostname: options.hostname, port: 4321 })
    return {
      shutdown: () => {
        shutdownCalls++
        return Promise.resolve()
      },
    }
  }
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(carrierComponent({ serve, port: 0, hostname: "127.0.0.1" })).await()
  await ctx.use(healthComponent()).await()
  assert(handler !== undefined)
  assertEquals(ctx.http.facts, { host: "127.0.0.1", port: 4321 })
  const response = await handler(new Request("http://127.0.0.1:4321/health"))
  assertEquals(response.status, 200)

  await ctx.http.close()
  assertEquals(shutdownCalls, 1)
  // close idempotente
  await ctx.http.close()
  assertEquals(shutdownCalls, 1)
  await ctx.fiber.dispose()
})

Deno.test("carrier: sin http.wire la composición no arranca", () => {
  const ctx = Context.create()
  const fiber = ctx.use(carrierComponent({ serve: null }))
  // El carrier queda PENDING por la dependencia ausente: no publica `http`.
  assertEquals(ctx.get("http", false), undefined)
  assertEquals(fiber.state, "PENDING")
  fiber.dispose().catch(() => undefined)
})

Deno.test("wire: el mapa código→estado conserva el contrato", () => {
  assertEquals(statusForCode("not_found"), 404)
  assertEquals(statusForCode("invalid_input"), 400)
  assertEquals(statusForCode("conflict"), 409)
  assertEquals(statusForCode("payload_too_large"), 413)
  assertEquals(statusForCode("request_timeout"), 408)
  assertEquals(statusForCode("too_many_streams"), 429)
  assertEquals(statusForCode("not_implemented"), 501)
  assertEquals(statusForCode("unauthorized"), 401)
  assertEquals(statusForCode("rate_limited"), 429)
  assertEquals(statusForCode("internal"), 500)
  assertEquals(statusForCode("desconocido"), 500)
})
