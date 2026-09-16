import { assertEquals, assertRejects } from "@std/assert"
import { Context, ErrorCode, FiberState, StromaError } from "@stroma/core"
import { effects } from "../support/helpers.ts"
import type { Counter } from "../support/services.ts"

/** Constructor del servicio de prueba `counter`. */
function counter(name: string, count = 0): Counter {
  return { name, count: () => count }
}

Deno.test("una fiber activa se descarga cuando pierde una dependencia", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("p"))),
  })
  await provider.await()

  const consumer = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      log.push(`active:${c.counter.name}`)
      return effects(() => void log.push("inactive"))
    },
  })
  await consumer.await()
  assertEquals(consumer.state, FiberState.ACTIVE)
  assertEquals(log, ["active:p"])

  await provider.dispose()
  await consumer.await()

  assertEquals(consumer.state, FiberState.PENDING)
  assertEquals(consumer.unresolved, ["counter"])
  assertEquals(consumer.pendingEffects, 0)
  assertEquals(log, ["active:p", "inactive"])
})

Deno.test("un consumidor se recarga con un proveedor nuevo de la misma key", async () => {
  const ctx = Context.create()
  const seen: string[] = []
  const first = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("first"))),
  })
  await first.await()

  const consumer = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      seen.push(c.counter.name)
      return effects()
    },
  })
  await consumer.await()
  assertEquals(seen, ["first"])

  await first.dispose()
  await consumer.await()
  assertEquals(consumer.state, FiberState.PENDING)

  const second = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("second"))),
  })
  await second.await()
  await consumer.await()

  // El epoch del consumidor pasó de un proveedor a otro, así que se descargó y se volvió a
  // cargar: `apply` corre una vez por resolución.
  assertEquals(consumer.state, FiberState.ACTIVE)
  assertEquals(seen, ["first", "second"])
  assertEquals((ctx.get("counter") as Counter).name, "second")
})

Deno.test("restart recarga la fiber revirtiendo los efectos anteriores", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: () => {
      log.push("active")
      return effects(() => void log.push("inactive"))
    },
  })
  await fiber.await()
  assertEquals(log, ["active"])

  await fiber.restart()

  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(log, ["active", "inactive", "active"])
  assertEquals(fiber.pendingEffects, 1)
})

Deno.test("update reemplaza la configuración y recarga", async () => {
  const ctx = Context.create()
  const seen: unknown[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: (_c, config) => {
      seen.push(config)
      return effects()
    },
  }, { n: 1 })
  await fiber.await()
  assertEquals(seen, [{ n: 1 }])

  await fiber.update({ n: 2 })

  assertEquals(seen, [{ n: 1 }, { n: 2 }])
  assertEquals(fiber.state, FiberState.ACTIVE)
})

Deno.test("una descarga cuyos inversos fallan deja la fiber FAILED", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: () =>
      effects(() => {
        log.push("undo")
        throw new Error("boom")
      }),
  })
  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)

  await fiber.restart()

  // El runtime no puede dar por revertidos los efectos, así que no la declara activa ni la deja
  // pendiente: la marca fallida y deja de reaccionar.
  assertEquals(fiber.state, FiberState.FAILED)
  assertEquals(log, ["undo"])
  assertEquals(fiber.errors.length, 1)
})

Deno.test("restart desbloquea una fiber FAILED", async () => {
  const ctx = Context.create()
  let failing = true
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: () =>
      effects(() => {
        if (!failing) return
        failing = false
        throw new Error("boom")
      }),
  })
  await fiber.await()

  await fiber.restart()
  assertEquals(fiber.state, FiberState.FAILED)

  await fiber.restart()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(fiber.errors.length, 1)
})

Deno.test("una fiber FAILED no reacciona a cambios de epoch", async () => {
  const ctx = Context.create()
  let applies = 0
  const fiber = ctx.use({
    inject: [],
    optional: ["counter"],
    provide: [],
    apply: () => {
      applies++
      return effects(() => {
        throw new Error("boom")
      })
    },
  })
  await fiber.await()
  assertEquals(applies, 1)

  await fiber.restart()
  assertEquals(fiber.state, FiberState.FAILED)

  // La key aparece, pero una fiber FAILED tiene el epoch congelado.
  ctx.provide("counter", counter("late"))
  await fiber.await()
  assertEquals(fiber.state, FiberState.FAILED)
  assertEquals(applies, 1)

  // `restart()` es la salida explícita y vuelve a resolver contra el registro.
  await fiber.restart()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(applies, 2)
})

Deno.test("restart y update exigen una fiber viva", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()
  await fiber.dispose()

  const restart = await assertRejects(() => fiber.restart(), StromaError)
  assertEquals(restart.code, ErrorCode.INACTIVE_FIBER)

  const update = await assertRejects(() => fiber.update({}), StromaError)
  assertEquals(update.code, ErrorCode.INACTIVE_FIBER)
})
