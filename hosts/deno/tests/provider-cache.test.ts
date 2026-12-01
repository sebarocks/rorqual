import { assertEquals } from "@std/assert"
import type { LlmCache } from "@rorqual/harness"
import { migrateProviderCache } from "../../shared/provider-deployment.ts"

function cacheFrom(entries: Record<string, Uint8Array> = {}) {
  const values = new Map(Object.entries(entries))
  const cache: LlmCache = {
    read: (namespace, key) => Promise.resolve(values.get(`${namespace}/${key}`)),
    write: (namespace, key, bytes) => {
      values.set(`${namespace}/${key}`, bytes)
      return Promise.resolve()
    },
    remove: (namespace, key) => {
      values.delete(`${namespace}/${key}`)
      return Promise.resolve()
    },
  }
  return { cache, values }
}

Deno.test("provider cache migrates legacy nested snapshots atomically on read", async () => {
  const bytes = new TextEncoder().encode('{"snapshot":true}')
  const { cache, values } = cacheFrom({ "providers/providers/local/models.json": bytes })
  const migrated = migrateProviderCache(cache)

  assertEquals(
    new TextDecoder().decode(await migrated.read("providers", "local/models.json")),
    '{"snapshot":true}',
  )
  assertEquals(values.has("providers/local/models.json"), true)
  assertEquals(values.has("providers/providers/local/models.json"), false)
})

Deno.test("provider cache invalidation also removes the legacy snapshot", async () => {
  const { cache, values } = cacheFrom({
    "providers/local/models.json": new Uint8Array([1]),
    "providers/providers/local/models.json": new Uint8Array([2]),
  })
  await migrateProviderCache(cache).remove("providers", "local/models.json")
  assertEquals(values.size, 0)
})
