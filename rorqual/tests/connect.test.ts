/**
 * `connect` y snapshots (M0b, D279): validación, diff, hash y persistencia sin escritura parcial.
 *
 * El plugin falso no usa red: `connect` devuelve entradas y el kernel hace el resto. El transporte
 * existe para que la costura quede satisfecha y para probar el fallo cerrado cuando falta.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  cacheComponent,
  llmCache,
  llmRegistriesComponent,
  type LlmTransport,
  type ModelCatalogEntry,
  modelsComponent,
  modelService,
  providerComponent,
  type ProviderContribution,
  type RoutePreset,
  transportProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import type { HarnessError } from "../src/errors.ts"
import { MemorySessionFileSystem } from "./support/harness.ts"

const decoder = new TextDecoder()

const ROUTE: RoutePreset = {
  id: "fake",
  dialect: "fake-chat",
  baseUrl: "https://api.fake.test",
}

const PINNED: readonly ModelCatalogEntry[] = [{ id: "modelo", contextWindow: 1_000 }]

const TRANSPORT: LlmTransport = {
  send: () => Promise.reject(new Error("connect must not use the network in this test")),
}

function provider(fetched: () => readonly ModelCatalogEntry[]): ProviderContribution {
  return {
    id: "fake",
    routes: [ROUTE],
    dialects: [{
      id: "fake-chat",
      create: () => ({ complete: () => Promise.resolve({ content: "ok" }) }),
    }],
    catalog: { entries: PINNED, hash: "pinned-hash", provenance: "fake@0.1.0" },
    connect: () => Promise.resolve({ entries: fetched(), etag: "e1" }),
  }
}

function memoryCache() {
  return llmCache({
    root: "/home/test/providers",
    fileSystem: new MemorySessionFileSystem(),
    createTemp: () => "tmp",
  })
}

Deno.test("connect: valida, diffea, hashea y persiste el snapshot", async () => {
  const entries: readonly ModelCatalogEntry[] = [
    { id: "modelo", contextWindow: 2_000, cost: { input: 1 } },
    { id: "modelo:free", contextWindow: 1_000, provenance: { contextWindow: "connect" } },
  ]
  const cache = memoryCache()
  const models = modelService({
    providers: [provider(() => entries)],
    cache,
    transport: TRANSPORT,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  })

  // Antes de conectar manda el snapshot pineado.
  assertEquals(models.providers()[0]?.source, "pinned")
  assertEquals(models.providers()[0]?.hash, "pinned-hash")
  const unknown = assertThrows(() => models.resolve({ provider: "fake", model: "modelo:free" }))
  assertEquals((unknown as HarnessError).code, "unknown_model")

  const diff = await models.connect!("fake")
  assertEquals(diff.added, ["modelo:free"])
  assertEquals(diff.removed, [])
  assertEquals(diff.changed, [{ id: "modelo", fields: ["contextWindow", "cost"] }])
  assertEquals(diff.hash.length, 64)

  const info = models.providers()[0]
  assertEquals(info?.source, "connected")
  assertEquals(info?.hash, diff.hash)
  assertEquals(info?.fetchedAt, "2026-01-01T00:00:00.000Z")
  assertEquals(info?.models.map((model) => model.ref.model), ["modelo", "modelo:free"])
  assertEquals(models.catalog().length, 2)

  // El snapshot conectado reemplaza al pineado también al resolver.
  const resolved = models.resolve({ provider: "fake", model: "modelo:free" })
  assertEquals(resolved.info.contextWindow, 1_000)
  assertEquals(resolved.info.catalogId, "modelo:free")

  // Persistido con su etag y su hash, en el namespace `providers`.
  const stored = await cache.read("providers", "fake/models.json")
  assertEquals(stored !== undefined, true)
  const snapshot = JSON.parse(decoder.decode(stored))
  assertEquals(snapshot.etag, "e1")
  assertEquals(snapshot.hash, diff.hash)
  assertEquals(snapshot.entries.length, 2)
})

Deno.test("connect: un fallo no escribe y conserva el snapshot anterior", async () => {
  let entries: readonly ModelCatalogEntry[] = [{ id: "modelo", contextWindow: 2_000 }]
  const cache = memoryCache()
  const models = modelService({
    providers: [provider(() => entries)],
    cache,
    transport: TRANSPORT,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  })
  const first = await models.connect!("fake")
  const before = decoder.decode(await cache.read("providers", "fake/models.json"))

  // Esquema inválido: id repetido. No se escribe nada.
  entries = [{ id: "modelo" }, { id: "modelo" }]
  const invalid = await assertRejects(() => models.connect!("fake"))
  assertEquals((invalid as HarnessError).code, "invalid_input")
  assertEquals(decoder.decode(await cache.read("providers", "fake/models.json")), before)
  assertEquals(models.providers()[0]?.hash, first.hash)

  // Red o plugin caído: tampoco.
  const failing = modelService({
    providers: [{
      ...provider(() => entries),
      connect: () => Promise.reject(new Error("red caída")),
    }],
    cache,
    transport: TRANSPORT,
  })
  await assertRejects(() => failing.connect!("fake"))
  assertEquals(decoder.decode(await cache.read("providers", "fake/models.json")), before)
})

Deno.test("connect: sin plugin de connect o sin transporte falla cerrado", async () => {
  const cache = memoryCache()
  const noConnect = modelService({
    providers: [{ id: "fake", routes: [ROUTE], catalog: { entries: PINNED } }],
    cache,
    transport: TRANSPORT,
  })
  const a = await assertRejects(() => noConnect.connect!("fake"))
  assertEquals((a as HarnessError).code, "invalid_input")

  const noTransport = modelService({
    providers: [provider(() => [{ id: "modelo" }])],
    cache,
  })
  const b = await assertRejects(() => noTransport.connect!("fake"))
  assertEquals((b as HarnessError).code, "not_implemented")

  const unknown = assertThrows(() => noConnect.connect!("otra"))
  assertEquals((unknown as HarnessError).code, "unknown_provider")
})

Deno.test("connect: modelsComponent usa los registros, el caché y el transporte del árbol", async () => {
  const cache = memoryCache()
  const contribution = provider(() => [
    { id: "modelo", contextWindow: 2_000 },
    { id: "modelo:free" },
  ])
  const ctx = Context.create()
  await ctx.use(llmRegistriesComponent()).await()
  await ctx.use(cacheComponent(cache)).await()
  await ctx.use(transportProvider(TRANSPORT)).await()
  await ctx.use(providerComponent(contribution)).await()
  await ctx.use(modelsComponent({ now: () => new Date("2026-01-01T00:00:00.000Z") })).await()
  try {
    const diff = await ctx.models.connect!("fake")
    assertEquals(diff.added, ["modelo:free"])
    assertEquals(ctx.models.providers()[0]?.source, "connected")
    assertEquals(await cache.read("providers", "fake/models.json") !== undefined, true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("snapshots: un snapshot previo arranca como conectado y resuelve sus modelos", () => {
  const cache = memoryCache()
  const models = modelService({
    providers: [provider(() => [])],
    cache,
    transport: TRANSPORT,
  })
  const seeded = modelService({
    providers: [provider(() => [])],
    snapshots: [{
      provider: "fake",
      route: "fake",
      fetchedAt: "2025-12-01T00:00:00.000Z",
      hash: "abc",
      entries: [{ id: "modelo:free", contextWindow: 500 }],
    }],
  })
  assertEquals(seeded.providers()[0]?.source, "connected")
  assertEquals(seeded.providers()[0]?.hash, "abc")
  assertEquals(seeded.catalog().map((info) => info.ref.model), ["modelo:free"])
  assertEquals(seeded.resolve({ provider: "fake", model: "modelo:free" }).info.contextWindow, 500)
  // Sin snapshots, el pineado sigue en pie.
  assertEquals(models.providers()[0]?.source, "pinned")
})
