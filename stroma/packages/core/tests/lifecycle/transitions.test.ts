import { assertEquals, assertRejects } from "@std/assert"
import { Context, ErrorCode, FiberState, StromaError } from "@rorqual/stroma"
import { deferred, effects, until } from "../support/helpers.ts"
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

Deno.test("un ciclo con una arista opcional converge en vez de oscilar", async () => {
  const ctx = Context.create()
  let aApplies = 0
  let bApplies = 0

  const a = ctx.use({
    inject: ["greeting"],
    provide: ["counter"],
    apply: (c) => {
      // Convierte una oscilación en un fallo acotado en vez de un cuelgue: el bucle vive en
      // microtasks, así que `await()` nunca volvería y ningún timer llegaría a correr.
      if (++aApplies > 10) throw new Error("el ciclo osciló")
      return effects(c.provide("counter", counter("a")))
    },
  })
  const b = ctx.use({
    inject: [],
    optional: ["counter"],
    provide: ["greeting"],
    apply: (c) => {
      bApplies++
      return effects(c.provide("greeting", { greet: () => "b" }))
    },
  })

  // A se activa cuando B publica `greeting`, así que el asentamiento de A depende del de B: se
  // espera primero al disparador.
  await b.await()
  await a.await()

  // Punto fijo: A se activa porque B publica `greeting`, y B no se recarga porque `counter` es
  // opcional. La arista opcional no compone el epoch, así que la activación de una no desactiva a
  // la otra.
  assertEquals(a.state, FiberState.ACTIVE)
  assertEquals(b.state, FiberState.ACTIVE)
  assertEquals(aApplies, 1)
  assertEquals(bApplies, 1)
})

Deno.test("el proveedor se retira después de sus consumidores", async () => {
  const ctx = Context.create()
  const started = deferred()
  const gate = deferred()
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
    apply: () =>
      effects(async () => {
        log.push("consumer:start")
        started.resolve()
        await gate.promise
        log.push("consumer:end")
      }),
  })
  await consumer.await()

  const disposal = provider.dispose()
  // El proveedor dejó de estar disponible para nuevas activaciones...
  assertEquals(ctx.get("counter"), undefined)
  await started.promise
  // ...pero su retirada espera a que el consumidor termine su teardown.
  assertEquals(log, ["consumer:start"])
  assertEquals(consumer.state, FiberState.UNLOADING)

  gate.resolve()
  await disposal
  assertEquals(log, ["consumer:start", "consumer:end"])
  assertEquals(consumer.state, FiberState.PENDING)
})

Deno.test("un cambio de proveedor durante una activación fallida no se descarta", async () => {
  const ctx = Context.create()
  const started = deferred()
  const gate = deferred()
  let applies = 0

  const first = ctx.derive()
  const stopFirst = first.provide("counter", counter("first"))

  const fiber = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: async () => {
      applies++
      if (applies === 1) {
        started.resolve()
        await gate.promise
        throw new Error("boom")
      }
      return effects()
    },
  })

  await started.promise
  // El proveedor se retira con la activación en vuelo. Su retirada espera al consumidor, así que
  // no se espera aquí.
  const disposal = stopFirst()
  await until(() => ctx.get("counter", false) === undefined)

  // Un proveedor nuevo de la misma key llega antes de que la activación fallida se asiente.
  const second = ctx.derive()
  const stopSecond = second.provide("counter", counter("second"))

  gate.resolve()
  await fiber.await()

  // El cambio no se descartó: la fiber reintenta con el proveedor nuevo en vez de quedarse
  // pendiente hasta la siguiente notificación.
  assertEquals(applies, 2)
  assertEquals(fiber.state, FiberState.ACTIVE)

  await disposal
  await stopSecond()
})
