/**
 * Admisión: fence, identidad, acceso y cuota (modo-serve.md, §4.3, §5.2, §7, §9; D179).
 *
 * El pipeline corre por socket; `read` en proceso no lo corre (quien llama ya admitió
 * al principal). Cada prueba monta una composición mínima con puerto falso y ejercita
 * `fetch` por el handler del puerto. Los interceptores se montan antes que el carrier,
 * que los inyecta por nombre.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  bearerIdentityComponent,
  carrierComponent,
  healthComponent,
  jsonWireComponent,
  limitsComponent,
  noneIdentityComponent,
  ownerAccessComponent,
  type ServeFn,
  trustComponent,
} from "../mod.ts"
import "../src/contracts.ts"

interface FakePort {
  readonly serve: ServeFn
  fetch(request: Request): Promise<Response>
}

function fakePort(hostname = "127.0.0.1"): FakePort {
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

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1:8787${path}`, init)
}

function sessionRoute() {
  return {
    method: "GET",
    path: "/sessions",
    access: "principal" as const,
    handler: () => new Response(JSON.stringify({ ok: true })),
  }
}

async function installAdmission(
  ctx: Context,
  port: FakePort,
  identity: "bearer" | "none" = "bearer",
): Promise<void> {
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(trustComponent()).await()
  await ctx.use(
    identity === "bearer" ? bearerIdentityComponent({ token: "secreto" }) : noneIdentityComponent(),
  ).await()
  await ctx.use(ownerAccessComponent()).await()
  await ctx.use(limitsComponent()).await()
  await ctx.use(carrierComponent({
    serve: port.serve,
    port: 8787,
    pipeline: ["trust", "identity", "access", "limits"],
  })).await()
  await ctx.use(healthComponent()).await()
  ctx.http.register(sessionRoute())
}

Deno.test("trust: Host de loopback pasa y un Host ajeno se deniega", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installAdmission(ctx, port, "none")
  assertEquals((await port.fetch(request("/health"))).status, 200)
  const foreign = await port.fetch(new Request("http://evil.test/health"))
  assertEquals(foreign.status, 403)
  assertEquals((await foreign.json()).error.code, "permission_denied")
  await ctx.fiber.dispose()
})

Deno.test("trust: Origin de otro origen y sec-fetch-site cross-site se deniegan", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installAdmission(ctx, port, "none")
  const crossOrigin = await port.fetch(request("/health", {
    headers: { origin: "http://evil.test" },
  }))
  assertEquals(crossOrigin.status, 403)
  const sameOrigin = await port.fetch(request("/health", {
    headers: { origin: "http://127.0.0.1:8787" },
  }))
  assertEquals(sameOrigin.status, 200)
  const crossSite = await port.fetch(request("/health", {
    headers: { "sec-fetch-site": "cross-site" },
  }))
  assertEquals(crossSite.status, 403)
  await ctx.fiber.dispose()
})

Deno.test("trust: trustedHosts acepta la autoridad declarada y valida al arrancar", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(trustComponent({ trustedHosts: ["app.example"] })).await()
  await ctx.use(carrierComponent({
    serve: port.serve,
    port: 8787,
    pipeline: ["trust"],
  })).await()
  await ctx.use(healthComponent()).await()
  assertEquals((await port.fetch(new Request("http://app.example/health"))).status, 200)
  // Un Origin declarado en trustedHosts pasa el fence aunque no coincida con el Host.
  const crossOrigin = await port.fetch(
    new Request("http://app.example/health", {
      headers: { origin: "http://app.example" },
    }),
  )
  assertEquals(crossOrigin.status, 200)
  await ctx.fiber.dispose()
  const bad = Context.create()
  assertThrows(
    () => trustComponent({ trustedHosts: ["https://app.example/ui"] }),
    Error,
    "trustedHosts entry",
  )
  await bad.fiber.dispose()
})

Deno.test("identity bearer: sin token 401, con token pasa, health es pública", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installAdmission(ctx, port)
  assertEquals((await port.fetch(request("/health"))).status, 200)
  const denied = await port.fetch(request("/sessions"))
  assertEquals(denied.status, 401)
  assertEquals((await denied.json()).error.code, "unauthorized")
  const wrong = await port.fetch(request("/sessions", {
    headers: { authorization: "Bearer otro" },
  }))
  assertEquals(wrong.status, 401)
  const ok = await port.fetch(request("/sessions", {
    headers: { authorization: "Bearer secreto" },
  }))
  assertEquals(ok.status, 200)
  await ctx.fiber.dispose()
})

Deno.test("identity none: en loopback admite y en no loopback deniega", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installAdmission(ctx, port, "none")
  assertEquals((await port.fetch(request("/sessions"))).status, 200)
  await ctx.fiber.dispose()
  const remote = Context.create()
  const remotePort = fakePort("192.168.1.20")
  await remote.use(jsonWireComponent()).await()
  await remote.use(trustComponent()).await()
  await remote.use(noneIdentityComponent()).await()
  await remote.use(ownerAccessComponent()).await()
  await remote.use(carrierComponent({
    serve: remotePort.serve,
    hostname: "192.168.1.20",
    port: 8787,
    pipeline: ["trust", "identity", "access"],
  })).await()
  const response = await remotePort.fetch(new Request("http://192.168.1.20:8787/sessions"))
  assertEquals(response.status, 403)
  await remote.fiber.dispose()
})

Deno.test("access: sin principal admitido deniega y con principal pasa", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(ownerAccessComponent()).await()
  await ctx.use(carrierComponent({
    serve: port.serve,
    port: 8787,
    pipeline: ["access"],
  })).await()
  await ctx.use(healthComponent()).await()
  ctx.http.register(sessionRoute())
  assertEquals((await port.fetch(request("/health"))).status, 200)
  assertEquals((await port.fetch(request("/sessions"))).status, 401)
  await ctx.fiber.dispose()
})

Deno.test("limits: la cuota por credencial deniega con 429 al excederla", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(limitsComponent({ windowMs: 60_000, maxRequests: 2, maxFailed: false })).await()
  await ctx.use(carrierComponent({
    serve: port.serve,
    port: 8787,
    pipeline: ["limits"],
  })).await()
  await ctx.use(healthComponent()).await()
  assertEquals((await port.fetch(request("/health"))).status, 200)
  assertEquals((await port.fetch(request("/health"))).status, 200)
  const denied = await port.fetch(request("/health"))
  assertEquals(denied.status, 429)
  assertEquals((await denied.json()).error.code, "rate_limited")
  await ctx.fiber.dispose()
})

Deno.test("read: en proceso no corre el pipeline y usa el principal admitido", async () => {
  const ctx = Context.create()
  const port = fakePort()
  await installAdmission(ctx, port)
  const response = await ctx.http.read(
    new Request("http://harness.test/sessions"),
    { kind: "bearer", id: "owner" },
  )
  assertEquals(response.status, 200)
  await ctx.fiber.dispose()
})
