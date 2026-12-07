import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { bearerIdentityComponent } from "../src/http-identity.ts"
import { ownerAccessComponent } from "../src/http-access.ts"
import { carrierComponent, type ServeFn } from "../src/http-carrier.ts"
import { jsonWireComponent } from "../src/http-wire.ts"
import { providerRoutesComponent } from "../src/http-providers.ts"
import { HarnessError } from "../src/errors.ts"
import type { ProviderAdmin } from "../src/provider-admin.ts"
import "../src/contracts.ts"

function fakeAdmin() {
  const calls: unknown[][] = []
  const view = { routes: [], templates: [] }
  const admin = {
    list: () => Promise.resolve(view),
    detect: () => Promise.resolve([{ template: "openai" }]),
    autoDetect: () => Promise.resolve({ detected: [], created: [], existing: [], failed: [] }),
    create: (...args: unknown[]) => {
      calls.push(["create", ...args])
      return Promise.resolve()
    },
    update: (...args: unknown[]) => {
      calls.push(["update", ...args])
      return Promise.resolve()
    },
    remove: (...args: unknown[]) => {
      calls.push(["remove", ...args])
      return Promise.resolve()
    },
    connect: (...args: unknown[]) => {
      calls.push(["connect", ...args])
      return Promise.resolve()
    },
    setDefault: (...args: unknown[]) => {
      calls.push(["setDefault", ...args])
      return Promise.resolve()
    },
    login: (...args: unknown[]) => {
      calls.push(["login", ...args])
      return Promise.resolve()
    },
    logout: (...args: unknown[]) => {
      calls.push(["logout", ...args])
      return Promise.resolve()
    },
    complete: (...args: unknown[]) => {
      calls.push(["complete", ...args])
      return Promise.resolve()
    },
  }
  return { admin: admin as unknown as ProviderAdmin, calls, view }
}

async function setup(admin: ProviderAdmin, maxBodyBytes = 65536) {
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
  const fiber = ctx.use(providerRoutesComponent(admin, { maxBodyBytes, bodyTimeoutMs: 20 }))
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

Deno.test("providers: rutas administrativas y contrato JSON", async () => {
  const fake = fakeAdmin()
  const h = await setup(fake.admin)
  try {
    for (
      const [method, path] of [
        ["GET", "/providers"],
        ["GET", "/providers/detect"],
        ["POST", "/providers"],
        ["PATCH", "/providers/local"],
        ["DELETE", "/providers/local"],
        ["POST", "/providers/local/connect"],
        ["PUT", "/providers/default"],
        ["PUT", "/providers/local/credential"],
        ["DELETE", "/providers/local/credential"],
        ["POST", "/onboarding/start"],
        ["POST", "/onboarding/complete"],
      ]
    ) assertEquals((await h.send(path!, method!, undefined, false)).status, 401)
    assertEquals(fake.calls, [])
    const listing = await h.send("/providers")
    assertEquals(listing.headers.get("cache-control"), "no-store")
    assertEquals(await listing.json(), fake.view)
    assertEquals(await (await h.send("/providers/detect")).json(), {
      detected: [{ template: "openai" }],
    })
    assertEquals(await (await h.send("/onboarding/start", "POST")).json(), {
      detected: [],
      created: [],
      existing: [],
      failed: [],
    })
    const route = { id: "local", template: "openai-compatible", baseUrl: "http://localhost/v1" }
    assertEquals(
      (await h.send("/providers", "POST", { route, importEnv: "API_KEY", connect: false })).status,
      201,
    )
    assertEquals(
      (await h.send("/providers/local", "PATCH", {
        patch: { baseUrl: "http://localhost:8000/v1" },
        connect: true,
      })).status,
      200,
    )
    await h.send("/providers/local/connect", "POST")
    await h.send("/providers/local", "PATCH", { patch: { baseUrl: null } })
    await h.send("/providers/default", "PUT", { default: { provider: "local", model: "model" } })
    await h.send("/providers/default", "PUT", { default: null })
    const credential = await h.send("/providers/local/credential", "PUT", {
      secret: "sensitive-value",
    })
    assertEquals(await credential.text(), '{"ok":true}')
    await h.send("/providers/local/credential", "DELETE")
    await h.send("/providers/local", "DELETE")
    await h.send("/onboarding/complete", "POST")
    assertEquals(fake.calls, [
      ["create", route, { importEnv: "API_KEY", connect: false }],
      ["update", "local", { baseUrl: "http://localhost:8000/v1" }, { connect: true }],
      ["connect", "local"],
      ["update", "local", { baseUrl: null }, { connect: undefined }],
      ["setDefault", { provider: "local", model: "model" }],
      ["setDefault", undefined],
      ["login", "local", "sensitive-value"],
      ["logout", "local"],
      ["remove", "local"],
      ["complete"],
    ])
    await h.fiber.dispose()
    assertEquals((await h.send("/providers")).status, 404)
  } finally {
    await h.ctx.fiber.dispose()
  }
})

Deno.test("providers: validación estricta antes de llamar al administrador", async () => {
  const fake = fakeAdmin()
  const h = await setup(fake.admin, 200)
  try {
    const invalid: [string, string, unknown][] = [
      ["/providers", "POST", { route: { id: "BAD", template: "openai" } }],
      ["/providers", "POST", { route: { id: "x", template: "openai", models: [] } }],
      ["/providers", "POST", {
        route: { id: "x", template: "openai", headers: { authorization: "secret" } },
      }],
      ["/providers", "POST", { route: { id: "x", template: "openai" }, connect: "yes" }],
      ["/providers/x", "PATCH", { patch: { id: "other" } }],
      ["/providers/x", "PATCH", { patch: {} }],
      ["/providers/default", "PUT", { default: {} }],
      ["/providers/default", "PUT", {}],
      ["/providers/x/credential", "PUT", { secret: "" }],
      ["/providers/x/credential", "PUT", { secret: "x", echo: true }],
      ["/providers/Bad", "DELETE", undefined],
    ]
    for (const [path, method, value] of invalid) {
      assertEquals((await h.send(path, method, value)).status, 400, `${method} ${path}`)
    }
    assertEquals(fake.calls, [])
    const malformed = await h.fetch(
      new Request("http://127.0.0.1:8787/providers", {
        method: "POST",
        headers: { authorization: "Bearer owner", "content-type": "application/json" },
        body: "{",
      }),
    )
    assertEquals(malformed.status, 400)
    assertEquals(
      (await h.send("/providers/x/credential", "PUT", { secret: "x".repeat(250) })).status,
      413,
    )
    const noType = await h.fetch(
      new Request("http://127.0.0.1:8787/providers/x/credential", {
        method: "PUT",
        headers: { authorization: "Bearer owner" },
        body: '{"secret":"x"}',
      }),
    )
    assertEquals(noType.status, 400)
  } finally {
    await h.ctx.fiber.dispose()
  }
})

Deno.test("providers: errores de credenciales no exponen mensajes ni secretos", async () => {
  const fake = fakeAdmin()
  const admin = {
    ...fake.admin,
    login: () => Promise.reject(new HarnessError("invalid_input", "SECRET from backend")),
  } as ProviderAdmin
  const h = await setup(admin)
  try {
    const response = await h.send("/providers/x/credential", "PUT", { secret: "SECRET" })
    assertEquals(response.status, 400)
    const text = await response.text()
    assert(!text.includes("SECRET"))
    assertEquals(JSON.parse(text), {
      error: { code: "invalid_input", message: "Provider operation failed" },
    })
  } finally {
    await h.ctx.fiber.dispose()
  }
})

Deno.test("providers: límites de lectura y opciones se validan", async () => {
  const fake = fakeAdmin()
  assertThrows(() => providerRoutesComponent(fake.admin, { maxBodyBytes: 0 }), RangeError)
  assertThrows(() => providerRoutesComponent(fake.admin, { bodyTimeoutMs: 0 }), RangeError)
  const h = await setup(fake.admin)
  try {
    const stream = new ReadableStream<Uint8Array>({ start() {} })
    const request = new Request("http://127.0.0.1:8787/providers/x/credential", {
      method: "PUT",
      headers: { authorization: "Bearer owner", "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit)
    assertEquals((await h.fetch(request)).status, 408)
    assertEquals(fake.calls, [])
  } finally {
    await h.ctx.fiber.dispose()
  }
})
