import { assertEquals, assertRejects, assertStrictEquals, assertThrows } from "@std/assert"
import type { LlmCache, ProviderContribution } from "../src/contracts.ts"
import { managedModelService } from "../src/models.ts"

function memoryCache() {
  const data = new Map<string, Uint8Array>()
  const cache: LlmCache = {
    read: (_ns, key) => Promise.resolve(data.get(key)),
    write: (_ns, key, value) => {
      data.set(key, value)
      return Promise.resolve()
    },
    remove: (_ns, key) => {
      data.delete(key)
      return Promise.resolve()
    },
  }
  return { cache, data }
}

const transport = { send: () => Promise.reject(new Error("unexpected network")) }
const dialect: NonNullable<ProviderContribution["dialects"]>[number] = {
  id: "fake-chat",
  create: ({ route }) => ({ complete: () => Promise.resolve({ content: route.baseUrl ?? "" }) }),
}
function contribution(urlA = "https://a.test", urlB = "https://b.test"): ProviderContribution {
  return {
    id: "fake",
    dialects: [dialect],
    routes: [
      { id: "a", dialect: "fake-chat", baseUrl: urlA },
      { id: "b", dialect: "fake-chat", baseUrl: urlB },
    ],
    catalog: { entries: [], entryFor: (id) => id === "opaque" ? undefined : id },
    connect: ({ route }) => Promise.resolve({ entries: [{ id: `model-${route.id}` }] }),
  }
}
const ref = (provider: string) => ({ provider, model: `model-${provider}` })

Deno.test("managed models: rutas, connect y default dinámicos sobre una instancia estable", async () => {
  const { cache, data } = memoryCache()
  const managed = managedModelService({ providers: [contribution()], cache, transport })
  const models = managed.models
  assertEquals(models.catalog(), [])
  assertThrows(() => models.resolve(ref("a")))
  assertThrows(() => models.resolve({ provider: "a", model: "opaque" }))
  await models.connect!("a")
  await models.connect!("b")
  assertEquals(models.catalog().map((entry) => entry.ref), [ref("a"), ref("b")])
  assertEquals(models.resolve(ref("a")).info.catalogId, "model-a")
  await managed.replace({ providers: [contribution()], default: ref("a") })
  assertStrictEquals(managed.models, models)
  assertEquals(models.default, ref("a"))
  assertEquals(models.catalog().length, 2)
  await managed.replace({ providers: [contribution("https://changed.test")], default: ref("b") })
  assertEquals(models.default, ref("b"))
  assertEquals(models.catalog().map((entry) => entry.ref), [ref("b")])
  assertEquals(data.has("a/models.json"), false)
  await managed.hydrate()
  assertEquals(models.catalog().map((entry) => entry.ref), [ref("b")])
  await managed.replace({ providers: [] })
  assertEquals(models.default, undefined)
  assertEquals(models.providers(), [])
  assertEquals(data.size, 0)
  await managed.replace({ providers: [contribution()] })
  await managed.hydrate()
  assertEquals(models.catalog(), [])
})

Deno.test("managed models: hydrate explícito y conserva snapshots válidos al reiniciar", async () => {
  const { cache } = memoryCache()
  const first = managedModelService({ providers: [contribution()], cache, transport })
  await first.models.connect!("a")
  const next = managedModelService({ providers: [contribution()], cache, transport })
  assertEquals(next.models.catalog(), [])
  await next.hydrate()
  assertEquals(next.models.catalog().map((entry) => entry.ref), [ref("a")])
  assertEquals(next.models.providers()[0].source, "connected")
  const initiallyEmpty = managedModelService({ cache, transport })
  await initiallyEmpty.replace({ providers: [contribution()] })
  assertEquals(initiallyEmpty.models.catalog(), [])
  await initiallyEmpty.hydrate()
  assertEquals(initiallyEmpty.models.catalog().map((entry) => entry.ref), [ref("a")])
})

Deno.test("managed models: reemplazos inválidos no publican cambios", async () => {
  const managed = managedModelService({ providers: [contribution()], default: ref("a") })
  await assertRejects(() => managed.replace({ providers: [contribution(), contribution()] }))
  await assertRejects(() => managed.replace({ providers: [], invalidate: ["INVALID"] }))
  assertEquals(managed.models.default, ref("a"))
  assertEquals(managed.models.providers().map((route) => route.route), ["a", "b"])
})

Deno.test("managed models: un connect antiguo no revive una ruta reemplazada", async () => {
  const { cache, data } = memoryCache()
  let finish!: (value: { entries: { id: string }[] }) => void
  let started!: () => void
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const old = {
    ...contribution(),
    connect: () => {
      started()
      return new Promise<{ entries: { id: string }[] }>((resolve) => {
        finish = resolve
      })
    },
  }
  const managed = managedModelService({ providers: [old], cache, transport })
  const connecting = managed.models.connect!("a")
  await entered
  await managed.replace({ providers: [contribution("https://new.test")] })
  finish({ entries: [{ id: "old" }] })
  await assertRejects(() => connecting)
  await managed.hydrate()
  assertEquals(managed.models.catalog(), [])
  assertEquals(data.has("a/models.json"), false)
  await managed.models.connect!("a")
  assertEquals(managed.models.catalog().map((entry) => entry.ref), [ref("a")])
})

Deno.test("managed models: cambiar durante la escritura retira el snapshot persistido", async () => {
  const { cache, data } = memoryCache()
  let release!: () => void
  let started!: () => void
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const slow: LlmCache = {
    ...cache,
    write: async (ns, key, value) => {
      started()
      await gate
      await cache.write(ns, key, value)
    },
  }
  const managed = managedModelService({ providers: [contribution()], cache: slow, transport })
  const connecting = managed.models.connect!("a")
  await entered
  const changing = managed.replace({ providers: [contribution("https://new.test")] })
  release()
  await assertRejects(() => connecting)
  await changing
  await managed.hydrate()
  assertEquals(data.has("a/models.json"), false)
  assertEquals(managed.models.catalog(), [])
})

Deno.test("managed models: invalidación fallida bloquea hydrate hasta reintentar", async () => {
  const { cache, data } = memoryCache()
  const first = managedModelService({ providers: [contribution()], cache, transport })
  await first.models.connect!("a")
  let fail = true
  const failing: LlmCache = {
    ...cache,
    remove: async (ns, key) => {
      if (fail) throw new Error("remove failed")
      await cache.remove(ns, key)
    },
  }
  const managed = managedModelService({ providers: [contribution()], cache: failing, transport })
  await managed.hydrate()
  await assertRejects(() => managed.replace({ providers: [contribution("https://new.test")] }))
  await managed.hydrate()
  assertEquals(managed.models.catalog(), [])
  await assertRejects(() => managed.models.connect!("a"))
  fail = false
  await managed.replace({ providers: [contribution("https://new.test")], invalidate: ["a"] })
  assertEquals(data.has("a/models.json"), false)
  await managed.models.connect!("a")
  assertEquals(managed.models.catalog().map((entry) => entry.ref), [ref("a")])
})
