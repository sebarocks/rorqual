import { assertEquals, assertStrictEquals } from "@std/assert"
import { Context, type Fiber, FiberState, LifecycleEvent } from "@rorqual/stroma"
import { effects } from "../support/helpers.ts"
import type { Counter } from "../support/services.ts"

/** Constructor del servicio de prueba `counter`. */
function counter(name: string, count = 0): Counter {
  return { name, count: () => count }
}

Deno.test("una suscripción es un efecto de la fiber y se retira en su teardown", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const seen: unknown[] = []
  observer.on(LifecycleEvent.SERVICE, (name) => void seen.push(name))

  assertEquals(observer.fiber.pendingEffects, 1)

  const first = ctx.provide("counter", counter("a"))
  assertEquals(seen, ["counter"])

  await observer.fiber.dispose()
  assertEquals(observer.fiber.pendingEffects, 0)

  // Retirada la suscripción, el observador ya no ve nada.
  await first()
  const second = ctx.provide("counter", counter("b"))
  assertEquals(seen, ["counter"])

  await second()
})

Deno.test("internal/status publica la activación y las transiciones", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const states: string[] = []
  observer.on(LifecycleEvent.STATUS, (_fiber, previous, current) => {
    states.push(`${previous}->${current}`)
  })

  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()
  assertEquals(states, ["PENDING->LOADING", "LOADING->ACTIVE"])

  await fiber.restart()
  assertEquals(states, [
    "PENDING->LOADING",
    "LOADING->ACTIVE",
    "ACTIVE->UNLOADING",
    "UNLOADING->LOADING",
    "LOADING->ACTIVE",
  ])
})

Deno.test("internal/service publica la publicación y la retirada de una key", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const events: [string, unknown][] = []
  observer.on(LifecycleEvent.SERVICE, (name, value) => void events.push([name as string, value]))

  const value = counter("a")
  const stop = ctx.provide("counter", value)
  assertEquals(events, [["counter", value]])

  await stop()
  assertEquals(events, [["counter", value], ["counter", undefined]])
})

Deno.test("internal/fiber publica la inserción de una fiber de componente", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const fibers: Fiber[] = []
  observer.on(LifecycleEvent.FIBER, (fiber) => void fibers.push(fiber as Fiber))

  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()
  assertEquals(fibers, [fiber])

  // Un contexto de infraestructura no es una inserción de componente.
  ctx.derive()
  assertEquals(fibers, [fiber])
})

Deno.test("internal/error publica los errores recolectados", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const errors: unknown[] = []
  observer.on(LifecycleEvent.ERROR, (error) => void errors.push(error))

  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: () =>
      effects(() => {
        throw new Error("boom")
      }),
  })
  await fiber.await()
  await fiber.restart()

  assertEquals(errors.length, 1)
  assertEquals((errors[0] as Error).message, "boom")
})

Deno.test("un observador puede vetar internal/update", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const seen: unknown[] = []
  observer.on(LifecycleEvent.UPDATE, (_fiber, config) => {
    seen.push(config)
    return false
  })

  const applied: unknown[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: (_c, config) => {
      applied.push(config)
      return effects()
    },
  }, { n: 1 })
  await fiber.await()
  assertEquals(applied, [{ n: 1 }])

  await fiber.update({ n: 2 })

  // El veto cancela el reemplazo: la config y la resolución quedan intactas.
  assertEquals(seen, [{ n: 2 }])
  assertEquals(applied, [{ n: 1 }])
  assertEquals(fiber.config, { n: 1 })
  assertEquals(fiber.state, FiberState.ACTIVE)
})

Deno.test("internal/update sin veto aplica la configuración", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  observer.on(LifecycleEvent.UPDATE, () => true)

  const applied: unknown[] = []
  const fiber = ctx.use({
    inject: [],
    provide: [],
    apply: (_c, config) => {
      applied.push(config)
      return effects()
    },
  }, { n: 1 })
  await fiber.await()

  await fiber.update({ n: 2 })
  assertEquals(applied, [{ n: 1 }, { n: 2 }])
  assertEquals(fiber.config, { n: 2 })
})

Deno.test("un observador que lanza no interrumpe el lifecycle ni a los demás", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const seen: string[] = []
  observer.on(LifecycleEvent.SERVICE, () => {
    throw new Error("bad observer")
  })
  observer.on(LifecycleEvent.SERVICE, (name) => void seen.push(name as string))

  const stop = ctx.provide("counter", counter("a"))

  // El segundo observador vio el evento y el error del primero quedó en el log de quien emitió.
  assertEquals(seen, ["counter"])
  assertEquals(ctx.fiber.errors.length, 1)
  await stop()
})

Deno.test("los eventos terminales identifican la fiber con su uid", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const statuses: [string | null, string, string][] = []
  const disposed: (string | null)[] = []
  observer.on(LifecycleEvent.STATUS, (fiber, previous, current) => {
    if (current === FiberState.DISPOSED) {
      statuses.push([(fiber as Fiber).uid, previous as string, current as string])
    }
  })
  observer.on(LifecycleEvent.DISPOSE, (fiber) => void disposed.push((fiber as Fiber).uid))

  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()
  const uid = fiber.uid
  await fiber.dispose()

  // La notificación de la retirada lleva el uid, así que un observador puede identificar la fiber.
  assertEquals(statuses, [[uid, "UNLOADING", "DISPOSED"]])
  assertEquals(disposed, [uid])
  // En reposo el uid ya está vacío: `DISPOSED` ⟺ `uid === null`.
  assertEquals(fiber.uid, null)
})

Deno.test("retirar un padre retira a sus hijos", async () => {
  const ctx = Context.create()
  const log: string[] = []
  let child!: Fiber
  const parent = ctx.use({
    inject: [],
    provide: [],
    apply: (c) => {
      child = c.use({
        inject: [],
        provide: [],
        apply: () => effects(() => void log.push("child")),
      })
      return effects(() => void log.push("parent"))
    },
  })
  await parent.await()
  await child.await()
  assertEquals(child.state, FiberState.ACTIVE)

  await parent.dispose()

  // El hijo revierte antes que los efectos propios del padre (LIFO del acumulador).
  assertEquals(child.state, FiberState.DISPOSED)
  assertEquals(log, ["child", "parent"])
})

Deno.test("un reload del padre recrea a sus hijos", async () => {
  const ctx = Context.create()
  let children = 0
  const parent = ctx.use({
    inject: [],
    provide: [],
    apply: (c) => {
      children++
      c.use({ inject: [], provide: [], apply: () => effects() })
      return effects()
    },
  })
  await parent.await()
  assertEquals(children, 1)

  await parent.restart()
  assertEquals(children, 2)
  assertEquals(parent.state, FiberState.ACTIVE)
})

Deno.test("el bus es único por árbol y compartido por los contextos derivados", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const seen: unknown[] = []
  observer.on(LifecycleEvent.SERVICE, (name) => void seen.push(name))

  // Un contexto derivado del observador publica y el observador lo ve: el bus no es por-contexto.
  const sibling = ctx.derive()
  const stop = sibling.provide("counter", counter("a"))
  assertEquals(seen, ["counter"])

  await stop()
  assertStrictEquals(observer.root, ctx)
})
