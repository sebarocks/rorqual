import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context, FiberState } from "../src/contracts.ts"
import { type McpCatalog, mcpClientComponent } from "../mod.ts"

interface Probe {
  readonly catalog: McpCatalog
  readonly started: () => number
  readonly disposed: () => number
}

/** Catálogo falso: el componente solo necesita el ciclo de vida. */
function probeCatalog(overrides: Partial<McpCatalog> = {}): Probe {
  let started = 0
  let disposed = 0
  const catalog: McpCatalog = {
    start() {
      started += 1
      return Promise.resolve()
    },
    dispose() {
      disposed += 1
      return Promise.resolve()
    },
    get servers() {
      return []
    },
    tools() {
      return []
    },
    call() {
      return Promise.reject(new Error("not used"))
    },
    onToolsChanged() {
      return () => undefined
    },
    status() {
      return "idle"
    },
    ...overrides,
  }
  return { catalog, started: () => started, disposed: () => disposed }
}

Deno.test("mcpClientComponent arranca al montar y cierra al retirar la fiber", async () => {
  const probe = probeCatalog()
  const ctx = Context.create()
  const fiber = ctx.use(mcpClientComponent(probe.catalog))
  await fiber.await()
  assertEquals(probe.started(), 1)

  await fiber.dispose()
  assertEquals(probe.disposed(), 1)
  await ctx.fiber.dispose()
})

Deno.test("un arranque fallido retira el cliente antes de propagar el error", async () => {
  const probe = probeCatalog({
    start() {
      return Promise.reject(new Error("boom"))
    },
  })
  const ctx = Context.create()
  try {
    // Un error de activación no rechaza `await`: queda en `errors` y la fiber sigue PENDING, como
    // en `fsWriteTools` sin `writable`. Lo que importa es que el cliente se haya retirado.
    const fiber = ctx.use(mcpClientComponent(probe.catalog))
    await fiber.await()
    assertEquals(fiber.state, FiberState.PENDING)
    assert(fiber.errors.some((error) => String(error).includes("boom")))
    assertEquals(probe.disposed(), 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("mcpClientComponent exige un catálogo con ciclo de vida", () => {
  assertThrows(
    () => mcpClientComponent({} as McpCatalog),
    TypeError,
    "requires an MCP catalog",
  )
  assert(probeCatalog().catalog !== undefined)
})
