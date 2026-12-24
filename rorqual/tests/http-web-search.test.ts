import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { bearerIdentityComponent } from "../src/http-identity.ts"
import { ownerAccessComponent } from "../src/http-access.ts"
import { carrierComponent, type ServeFn } from "../src/http-carrier.ts"
import { jsonWireComponent } from "../src/http-wire.ts"
import { webSearchRoutesComponent } from "../src/http-web-search.ts"
import { HarnessError, HarnessErrorCode } from "../src/errors.ts"
import type { WebSearchAdmin, WebSearchAdminView } from "../src/web-search-admin.ts"

function fakeAdmin(overrides: Partial<WebSearchAdmin> = {}) {
  const calls: unknown[][] = []
  const view: WebSearchAdminView = {
    config: { mode: "auto", providerFallback: true, source: "default", writable: true },
    backends: [
      {
        id: "brave",
        label: "Brave Search",
        kind: "api_key",
        configured: false,
        writable: true,
        store: "web-search:brave",
        env: ["BRAVE_API_KEY"],
      },
      {
        id: "tavily",
        label: "Tavily",
        kind: "api_key",
        configured: false,
        writable: true,
        store: "web-search:tavily",
        env: ["TAVILY_API_KEY"],
      },
      {
        id: "searxng",
        label: "SearXNG",
        kind: "url",
        configured: false,
        writable: true,
        store: "web-search:searxng-url",
        env: ["SEARXNG_URL"],
      },
    ],
    providerFallback: {
      supported: true,
      provider: "openrouter",
      model: "openai/gpt-5.2",
      reason: "supported",
    },
    effective: { level: 2, mode: "provider", provider: "openrouter", reason: "provider_fallback" },
  }
  const admin: WebSearchAdmin = {
    status: () => {
      calls.push(["status"])
      return Promise.resolve(view)
    },
    update: (input) => {
      calls.push(["update", input])
      return Promise.resolve(view)
    },
    reset: () => {
      calls.push(["reset"])
      return Promise.resolve(view)
    },
    saveCredential: (id, value) => {
      calls.push(["saveCredential", id, value])
      return Promise.resolve(view)
    },
    removeCredential: (id) => {
      calls.push(["removeCredential", id])
      return Promise.resolve(view)
    },
    testBackend: (id) => {
      calls.push(["testBackend", id])
      return Promise.resolve({ ok: true, backend: id, resultCount: 1, latencyMs: 15 })
    },
    resolveSession: () => Promise.resolve({ providerFallback: true }),
    ...overrides,
  }
  return { admin, calls, view }
}

async function setup(admin: WebSearchAdmin, maxBodyBytes = 65536) {
  const ctx = Context.create()
  let handler: ((request: Request) => Promise<Response>) | undefined
  const serve: ServeFn = (_options, h) => {
    handler = h
    return { shutdown: () => Promise.resolve() }
  }
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(bearerIdentityComponent({ token: "owner" })).await()
  await ctx.use(ownerAccessComponent()).await()
  await ctx.use(carrierComponent({ serve, pipeline: ["identity", "access"] })).await()
  const fiber = ctx.use(webSearchRoutesComponent(admin, { maxBodyBytes, bodyTimeoutMs: 50 }))
  await fiber.await()
  const send = (path: string, method = "GET", data?: unknown, auth = true) => {
    const headers = new Headers()
    if (auth) headers.set("authorization", "Bearer owner")
    if (data !== undefined) headers.set("content-type", "application/json")
    return handler!(
      new Request(`http://127.0.0.1:8787${path}`, {
        method,
        headers,
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
    )
  }
  return { ctx, fiber, send, fetch: (req: Request) => handler!(req) }
}

Deno.test("http-web-search: exige autenticación y expone todas las rutas con cache-control: no-store", async () => {
  const fake = fakeAdmin()
  const h = await setup(fake.admin)
  try {
    // Sin token -> 401 en todas las rutas.
    for (
      const [method, path, body] of [
        ["GET", "/web-search", undefined],
        ["PUT", "/web-search", { mode: "auto" }],
        ["DELETE", "/web-search", undefined],
        ["PUT", "/web-search/backends/brave/credential", { value: "k" }],
        ["DELETE", "/web-search/backends/brave/credential", undefined],
        ["POST", "/web-search/backends/brave/test", undefined],
      ] as const
    ) {
      const res = await h.send(path, method, body, false)
      assertEquals(res.status, 401, `${method} ${path} must reject unauthenticated`)
    }

    const r1 = await h.send("/web-search")
    assertEquals(r1.status, 200)
    assertEquals(r1.headers.get("cache-control"), "no-store")
    assertEquals((await r1.json()).effective.level, 2)

    const r2 = await h.send("/web-search", "PUT", { mode: "brave", providerFallback: false })
    assertEquals(r2.status, 200)
    assertEquals(r2.headers.get("cache-control"), "no-store")

    const r3 = await h.send("/web-search", "DELETE")
    assertEquals(r3.status, 200)

    const r4 = await h.send("/web-search/backends/brave/credential", "PUT", { value: "secret-123" })
    assertEquals(r4.status, 200)

    const r5 = await h.send("/web-search/backends/brave/credential", "DELETE")
    assertEquals(r5.status, 200)

    const r6 = await h.send("/web-search/backends/searxng/test", "POST")
    assertEquals(r6.status, 200)
    assertEquals(await r6.json(), { ok: true, backend: "searxng", resultCount: 1, latencyMs: 15 })

    assertEquals(fake.calls, [
      ["status"],
      ["update", { mode: "brave", providerFallback: false }],
      ["reset"],
      ["saveCredential", "brave", "secret-123"],
      ["removeCredential", "brave"],
      ["testBackend", "searxng"],
    ])
  } finally {
    await h.ctx.fiber.dispose()
  }
})

Deno.test("http-web-search: rechaza entradas inválidas, tamaños excesivos y nunca refleja secretos en errores", async () => {
  const fake = fakeAdmin({
    testBackend: () =>
      Promise.reject(
        new HarnessError(
          HarnessErrorCode.PERMISSION_DENIED,
          "upstream failed with token=TOP_SECRET_LEAK",
        ),
      ),
    saveCredential: () => Promise.reject(new Error("raw error containing ANOTHER_SECRET")),
  })
  const h = await setup(fake.admin, 64)
  try {
    // Modo inválido / clave extra / backend desconocido / valor vacío.
    assertEquals((await h.send("/web-search", "PUT", { mode: "duckduckgo" })).status, 400)
    assertEquals((await h.send("/web-search", "PUT", { mode: "auto", extra: 1 })).status, 400)
    assertEquals(
      (await h.send("/web-search", "PUT", { mode: "auto", providerFallback: 1 })).status,
      400,
    )
    assertEquals(
      (await h.send("/web-search/backends/unknown/credential", "PUT", { value: "k" })).status,
      400,
    )
    assertEquals(
      (await h.send("/web-search/backends/brave/credential", "PUT", { value: "   " })).status,
      400,
    )
    assertEquals((await h.send("/web-search/backends/other/test", "POST")).status, 400)

    // Payload por encima de maxBodyBytes -> 413.
    const big = await h.send("/web-search/backends/brave/credential", "PUT", {
      value: "x".repeat(100),
    })
    assertEquals(big.status, 413)

    // Content-Type inválido -> 400.
    const badType = await h.fetch(
      new Request("http://127.0.0.1:8787/web-search", {
        method: "PUT",
        headers: { authorization: "Bearer owner", "content-type": "text/plain" },
        body: '{"mode":"auto"}',
      }),
    )
    assertEquals(badType.status, 400)

    // Los errores de dominio o inesperados NUNCA reflejan secretos ni detalles internos.
    const testErr = await h.send("/web-search/backends/brave/test", "POST")
    assertEquals(testErr.status, 403)
    const testBody = await testErr.text()
    assert(!testBody.includes("TOP_SECRET_LEAK"))
    assert(testBody.includes("permission_denied"))

    const saveErr = await h.send("/web-search/backends/brave/credential", "PUT", { value: "k" })
    assertEquals(saveErr.status, 500)
    const saveBody = await saveErr.text()
    assert(!saveBody.includes("ANOTHER_SECRET"))
  } finally {
    await h.ctx.fiber.dispose()
  }
})

Deno.test("http-web-search: valida opciones al construir el componente", () => {
  const fake = fakeAdmin()
  assertThrows(() => webSearchRoutesComponent(fake.admin, { maxBodyBytes: 0 }), RangeError)
  assertThrows(() => webSearchRoutesComponent(fake.admin, { bodyTimeoutMs: 0 }), RangeError)
})
