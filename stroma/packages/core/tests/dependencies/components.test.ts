import { assertEquals, assertStrictEquals, assertThrows } from "@std/assert"
import {
  type Component,
  Context,
  ErrorCode,
  type Fiber,
  FiberState,
  StromaError,
} from "@rorqual/stroma"
import { deferred, effects, until } from "../support/helpers.ts"
import type { Counter } from "../support/services.ts"

/** Constructor del servicio de prueba `counter`. */
function counter(name: string, count = 0): Counter {
  return { name, count: () => count }
}

Deno.test("un componente sin dependencias se activa y revierte sus efectos al descargarlo", async () => {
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

  assertEquals(fiber.state, FiberState.LOADING)
  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(log, ["active"])

  await fiber.dispose()
  assertEquals(log, ["active", "inactive"])
  assertEquals(fiber.pendingEffects, 0)
  assertEquals(fiber.state, FiberState.DISPOSED)
})

Deno.test("un componente no se activa con dependencias ausentes", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const fiber = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: () => {
      log.push("active")
      return effects()
    },
  })

  await fiber.await()
  assertEquals(fiber.state, FiberState.PENDING)
  assertEquals(fiber.unresolved, ["counter"])
  assertEquals(log, [])
})

Deno.test("un componente se activa cuando aparece su dependencia", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const fiber = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: () => {
      log.push("active")
      return effects()
    },
  })

  await fiber.await()
  assertEquals(fiber.state, FiberState.PENDING)

  const stop = ctx.provide("counter", counter("late"))
  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(log, ["active"])

  await stop()
})

Deno.test("una dependencia declarada y resuelta se lee por el acceso mediado", async () => {
  const ctx = Context.create()
  const value = counter("root", 7)
  ctx.provide("counter", value)

  let seen: Counter | undefined
  const fiber = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      seen = c.counter
      return effects()
    },
  })

  await fiber.await()
  assertStrictEquals(seen, value)
  assertEquals(seen?.count(), 7)
})

Deno.test("una dependencia opcional ausente no impide la activación", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({
    inject: [],
    optional: ["greeting"],
    provide: [],
    apply: (c) => {
      // La ausencia se resuelve de forma explícita, no con un valor silencioso.
      assertEquals(c.get("greeting", false), undefined)
      return effects()
    },
  })

  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(fiber.unresolved, [])
})

Deno.test("una dependencia opcional presente se resuelve al activarse", async () => {
  const ctx = Context.create()
  ctx.provide("greeting", { greet: () => "hi" })

  let seen: string | undefined
  const fiber = ctx.use({
    inject: [],
    optional: ["greeting"],
    provide: [],
    apply: (c) => {
      seen = c.greeting.greet()
      return effects()
    },
  })

  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(seen, "hi")
})

Deno.test("un conflicto de providers no activa la fiber ni aplica efectos parciales", async () => {
  const ctx = Context.create()
  const first = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("first"))),
  })
  await first.await()
  assertEquals(first.state, FiberState.ACTIVE)

  const log: string[] = []
  const second = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: async function* (c) {
      yield () => void log.push("undone")
      c.provide("counter", counter("second"))
    },
  })
  await second.await()

  assertEquals(second.state, FiberState.PENDING)
  assertEquals(log, ["undone"])
  assertEquals(second.pendingEffects, 0)
  assertEquals(second.errors.length, 1)
  assertEquals((second.errors[0] as StromaError).code, ErrorCode.PROVIDER_CONFLICT)

  // El proveedor anterior sigue intacto.
  assertEquals((ctx.get("counter") as Counter).name, "first")
})

Deno.test("descargar a un componente retira su publicación", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("provided"))),
  })
  await fiber.await()
  assertEquals((ctx.get("counter") as Counter).name, "provided")

  await fiber.dispose()
  assertEquals(ctx.get("counter"), undefined)
})

Deno.test("un ciclo de dependencias requeridas permanece inactivo y es diagnosticable", async () => {
  const ctx = Context.create()
  const a = ctx.use({
    inject: ["greeting"],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("a"))),
  })
  const b = ctx.use({
    inject: ["counter"],
    provide: ["greeting"],
    apply: (c) => effects(c.provide("greeting", { greet: () => "b" })),
  })

  await a.await()
  await b.await()
  assertEquals(a.state, FiberState.PENDING)
  assertEquals(b.state, FiberState.PENDING)
  assertEquals(a.unresolved, ["greeting"])
  assertEquals(b.unresolved, ["counter"])
  assertEquals(ctx.get("counter"), undefined)
  assertEquals(ctx.get("greeting"), undefined)
})

Deno.test("la activación se propaga en cadena", async () => {
  const ctx = Context.create()
  const first = ctx.use({
    inject: ["greeting"],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("chained"))),
  })
  let seen: Counter | undefined
  const second = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      seen = c.counter
      return effects()
    },
  })

  await first.await()
  await second.await()
  assertEquals(first.state, FiberState.PENDING)
  assertEquals(second.state, FiberState.PENDING)

  const stop = ctx.provide("greeting", { greet: () => "hi" })
  await first.await()
  await second.await()
  assertEquals(first.state, FiberState.ACTIVE)
  assertEquals(second.state, FiberState.ACTIVE)
  assertEquals(seen?.name, "chained")

  await stop()
})

Deno.test("apply recibe la configuración del componente", async () => {
  const ctx = Context.create()
  let seen: unknown
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: (_ctx, config) => {
      seen = config
      return effects()
    },
  }, { limit: 3 })

  await fiber.await()
  assertEquals(seen, { limit: 3 })
})

Deno.test("una dependencia cuyo check falla se resuelve como ausente", async () => {
  const ctx = Context.create()
  ctx.provide("counter", counter("gated"), () => false)

  const fiber = ctx.use({ inject: ["counter"], provide: [], apply: () => effects() })
  await fiber.await()
  assertEquals(fiber.state, FiberState.PENDING)
  assertEquals(fiber.unresolved, ["counter"])
})

Deno.test("un componente hijo resuelve sus propias dependencias", async () => {
  const ctx = Context.create()
  const value = counter("root")
  ctx.provide("counter", value)

  let child!: Fiber
  const seen: Counter[] = []
  const parent = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      child = c.use({
        inject: ["counter"],
        provide: [],
        apply: (cc) => {
          seen.push(cc.counter)
          return effects()
        },
      })
      return effects()
    },
  })

  await parent.await()
  await child.await()
  assertEquals(parent.state, FiberState.ACTIVE)
  assertEquals(child.state, FiberState.ACTIVE)
  assertEquals(seen, [value])
  assertStrictEquals(child.parent, parent)
})

Deno.test("un componente inválido se rechaza antes de crear la fiber", () => {
  const ctx = Context.create()
  const keys = assertThrows(
    () => ctx.use({ inject: [1] as never, provide: [], apply: () => effects() }),
    StromaError,
  )
  assertEquals(keys.code, ErrorCode.INVALID_COMPONENT)

  const apply = assertThrows(
    () => ctx.use({ inject: [], provide: [], apply: 1 as never }),
    StromaError,
  )
  assertEquals(apply.code, ErrorCode.INVALID_COMPONENT)
})

Deno.test("la descarga de una fiber no afecta a los efectos de otra", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const component: Component = {
    inject: [],
    provide: [],
    apply: () => effects(() => void log.push("inactive")),
  }

  const a = ctx.use(component)
  const b = ctx.use(component)
  await a.await()
  await b.await()

  await a.dispose()
  assertEquals(log, ["inactive"])
  assertEquals(b.state, FiberState.ACTIVE)
})

Deno.test("un consumidor espera a que su proveedor esté activo", async () => {
  const ctx = Context.create()
  const gate = deferred()
  const log: string[] = []
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: async (c) => {
      c.provide("counter", counter("slow"))
      await gate.promise
      return effects()
    },
  })
  const consumer = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      log.push(c.counter.name)
      return effects()
    },
  })

  await consumer.await()
  assertEquals(consumer.state, FiberState.PENDING)
  assertEquals(log, [])
  // La lectura reflexiva estricta y el acceso mediado coinciden: el proveedor no está activo.
  assertEquals(ctx.get("counter"), undefined)

  gate.resolve()
  await provider.await()
  await consumer.await()
  assertEquals(consumer.state, FiberState.ACTIVE)
  assertEquals(log, ["slow"])
  assertEquals((ctx.get("counter") as Counter).name, "slow")
})

Deno.test("publicar una key que la fiber declara opcional no la recarga a sí misma", async () => {
  const ctx = Context.create()
  let applies = 0
  const fiber = ctx.use({
    inject: [],
    optional: ["counter"],
    provide: ["counter"],
    apply: (c) => {
      applies++
      // Publicar una key que esta misma fiber declara opcional no la recarga: no es una resolución
      // propia (la fiber la ve por su store, D25) ni compone el epoch (D27), y solo las keys
      // requeridas hacen consumidora a la fiber. Antes esta autoreferencia la hacía oscilar.
      return effects(c.provide("counter", counter("self")))
    },
  })

  await fiber.await()
  assertEquals(applies, 1)
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(fiber.errors, [])
  assertEquals((ctx.get("counter") as Counter).name, "self")
})

Deno.test("una notificación reentrante durante la activación no arranca una segunda transición", async () => {
  const ctx = Context.create()
  const gate = deferred()
  let applies = 0
  let concurrent = 0
  let maxConcurrent = 0

  const greeting = ctx.derive()
  const stopGreeting = greeting.provide("greeting", { greet: () => "hi" })
  const stopCounter = ctx.provide("counter", counter("p"))

  const fiber = ctx.use({
    inject: ["counter", "greeting"],
    provide: [],
    apply: async () => {
      applies++
      concurrent++
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      await gate.promise
      concurrent--
      return effects()
    },
  })
  await until(() => applies === 1)

  // Retirar `greeting` con la activación en vuelo notifica a la fiber y mueve su epoch. La
  // reentrada no arranca una segunda transición: el epoch se graba y la transición en curso lo
  // detecta al terminar. La retirada espera a la fiber, así que no se espera aquí.
  const disposal = stopGreeting()
  await until(() => ctx.get("greeting", false) === undefined)
  gate.resolve()
  await fiber.await()

  assertEquals(maxConcurrent, 1)
  assertEquals(applies, 1)
  // La resolución perdida converge sin declarar activa a una fiber que no instaló sus efectos.
  assertEquals(fiber.state, FiberState.PENDING)
  assertEquals(fiber.pendingEffects, 0)

  await disposal
  await stopCounter()
})

Deno.test("descargar una fiber durante su activación no deja efectos instalados", async () => {
  const ctx = Context.create()
  const gate = deferred()
  const log: string[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: async () => {
      await gate.promise
      return effects(() => void log.push("undone"))
    },
  })

  const disposal = fiber.dispose()
  gate.resolve()
  await disposal

  assertEquals(fiber.state, FiberState.DISPOSED)
  assertEquals(fiber.pendingEffects, 0)
  assertEquals(log, ["undone"])
})
