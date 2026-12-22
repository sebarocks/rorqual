/**
 * Rutas que alimentan el alta de sesión desde un cliente (M19/M3).
 *
 * Cubren lo que el selector del cliente web necesita antes de crear: los modos que el despliegue
 * puede aplicar y el catálogo de modelos. El alta acepta `{ mode, model }` y falla cerrada con
 * `400` para una entrada inválida y `501` para un modo que ningún backend aplica.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  api,
  installBase,
  installHttp,
  installStorage,
  jsonApi,
  MemorySessionFileSystem,
  readApi,
  TEST_MODEL,
  TEST_TOKEN,
} from "./support/harness.ts"

async function harness(): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, {
    complete: () => Promise.resolve({ content: "ok" }),
  })
  await installStorage(ctx, new MemorySessionFileSystem())
  await installHttp(ctx)
  return ctx
}

Deno.test("GET /execution-modes publica el default y los modos aplicables", async () => {
  const ctx = await harness()
  try {
    const response = await readApi(ctx, api("/execution-modes", {}, TEST_TOKEN))
    assertEquals(response.status, 200)
    const body = await response.json() as {
      default: string
      ceiling: string
      modes: Array<{ mode: string; available: boolean; backend?: string }>
    }
    assertEquals(body.default, "full")
    assertEquals(body.ceiling, "full")
    // Sin backend de sandbox, solo `full` se aplica; los otros dos se enumeran como no disponibles
    // para que el selector no los ofrezca.
    assertEquals(body.modes.map((entry) => entry.mode), ["read-only", "workspace-write", "full"])
    assertEquals(body.modes.find((entry) => entry.mode === "full")?.available, true)
    assertEquals(body.modes.find((entry) => entry.mode === "read-only")?.available, false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("GET /models publica rutas y modelos sin descubrir red", async () => {
  const ctx = await harness()
  try {
    const response = await readApi(ctx, api("/models", {}, TEST_TOKEN))
    assertEquals(response.status, 200)
    const body = await response.json() as {
      default?: { provider: string; model: string }
      providers: Array<{ route: string; models: Array<{ provider: string; model: string }> }>
    }
    assertEquals(body.default, TEST_MODEL)
    assertEquals(body.providers.length, 1)
    assertEquals(body.providers[0]?.route, TEST_MODEL.provider)
    assertEquals(body.providers[0]?.models[0]?.model, TEST_MODEL.model)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("POST /sessions acepta un modelo del catálogo y lo registra en la vista", async () => {
  const ctx = await harness()
  try {
    const response = await readApi(
      ctx,
      jsonApi("/sessions", "POST", { mode: "full", model: TEST_MODEL }, TEST_TOKEN),
    )
    assertEquals(response.status, 201)
    const created = await response.json() as { id: string }
    const view = await readApi(ctx, api(`/sessions/${created.id}`, {}, TEST_TOKEN))
    const body = await view.json() as { model?: { provider: string; model: string }; mode: string }
    assertEquals(body.mode, "full")
    assertEquals(body.model, TEST_MODEL)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("POST /sessions rechaza un modo imposible con 501 y uno inválido con 400", async () => {
  const ctx = await harness()
  try {
    const unavailable = await readApi(
      ctx,
      jsonApi("/sessions", "POST", { mode: "read-only" }, TEST_TOKEN),
    )
    assertEquals(unavailable.status, 501)

    const invalid = await readApi(
      ctx,
      jsonApi("/sessions", "POST", { mode: "todo" }, TEST_TOKEN),
    )
    assertEquals(invalid.status, 400)
    const body = await invalid.json() as { error: { code: string } }
    assertEquals(body.error.code, "invalid_input")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("POST /sessions rechaza un modelo fuera del catálogo con 400", async () => {
  const ctx = await harness()
  try {
    for (
      const model of [
        { provider: "nope", model: "x" },
        { provider: TEST_MODEL.provider, model: "nope" },
        { provider: TEST_MODEL.provider },
      ]
    ) {
      const response = await readApi(
        ctx,
        jsonApi("/sessions", "POST", { model }, TEST_TOKEN),
      )
      assertEquals(response.status, 400)
      const body = await response.json() as { error: { code: string; message?: string } }
      assertEquals(body.error.code, "invalid_input")
      assert(typeof body.error.message === "string")
    }
  } finally {
    await ctx.fiber.dispose()
  }
})
