import { assertEquals, assertThrows } from "@std/assert"
import { Context, LifecycleEvent, StromaError, type TeardownResult } from "@rorqual/stroma"
import { deferred } from "../support/helpers.ts"

Deno.test("cada efecto instalado devuelve un inverso", async () => {
  const ctx = Context.create()
  const log: string[] = []

  const undo = ctx.effect(() => () => void log.push("undone"))

  assertEquals(typeof undo, "function")
  assertEquals(log, [])
  await undo()
  assertEquals(log, ["undone"])
})

Deno.test("los inversos se ejecutan en orden LIFO", async () => {
  const ctx = Context.create()
  const log: string[] = []

  ctx.effect(() => () => void log.push("first"))
  ctx.effect(() => () => void log.push("second"))
  ctx.effect(() => () => void log.push("third"))

  await ctx.fiber.dispose()
  assertEquals(log, ["third", "second", "first"])
})

Deno.test("un efecto anidado revierte antes que el efecto que lo contiene", async () => {
  const ctx = Context.create()
  const log: string[] = []

  ctx.effect(() => {
    ctx.effect(() => () => void log.push("inner"))
    return () => void log.push("outer")
  })

  await ctx.fiber.dispose()
  assertEquals(log, ["inner", "outer"])
})

Deno.test("un disposer es idempotente", async () => {
  const ctx = Context.create()
  let calls = 0
  const undo = ctx.effect(() => () => void calls++)

  await undo()
  await undo()
  assertEquals(calls, 1)
})

Deno.test("el teardown de una fiber es idempotente", async () => {
  const ctx = Context.create()
  let calls = 0
  ctx.effect(() => () => void calls++)

  await ctx.fiber.dispose()
  await ctx.fiber.dispose()
  assertEquals(calls, 1)
})

Deno.test("revertir un efecto por adelantado lo retira del acumulador", async () => {
  const ctx = Context.create()
  const undo = ctx.effect(() => () => {})

  assertEquals(ctx.fiber.pendingEffects, 1)
  await undo()
  assertEquals(ctx.fiber.pendingEffects, 0)
})

Deno.test("un efecto parcialmente ejecutado revierte únicamente las etapas completadas", async () => {
  const ctx = Context.create()
  const log: string[] = []

  ctx.effect(async function* () {
    yield () => void log.push("undo1")
    log.push("stage2")
    yield () => void log.push("undo2")
    throw new Error("boom")
  })

  await ctx.fiber.await()
  assertEquals(log, ["stage2", "undo2", "undo1"])
  assertEquals(ctx.fiber.errors.length, 1)
})

Deno.test("un cambio de epoch detiene el drenaje y no revierte etapas que no ocurrieron", async () => {
  const ctx = Context.create()
  const log: string[] = []
  const started = deferred()
  const gate = deferred()

  ctx.effect(async function* () {
    yield () => void log.push("undo1")
    started.resolve()
    await gate.promise
    yield () => void log.push("undo2")
    log.push("stage3")
    yield () => void log.push("undo3")
  })

  await started.promise
  ctx.fiber._setEpoch({ provider: "changed" })
  gate.resolve()

  await ctx.fiber.dispose()
  assertEquals(log, ["undo2", "undo1"])
})

Deno.test("los errores de teardown se recolectan sin omitir inversos posteriores", async () => {
  const ctx = Context.create()
  // El observador vive en un contexto estable: `internal/dispose` se publica después de drenar el
  // acumulador, así que un observador registrado en la propia fiber ya se habría retirado.
  const observer = ctx.derive()
  const log: string[] = []
  let result: TeardownResult | undefined
  observer.on(LifecycleEvent.DISPOSE, (_fiber, value) => void (result = value as TeardownResult))

  const target = ctx.derive()
  target.effect(() => () => void log.push("first"))
  target.effect(() => () => {
    log.push("second")
    throw new Error("boom")
  })

  await target.fiber.dispose()
  assertEquals(log, ["second", "first"])
  assertEquals(result?.errors.length, 1)
  assertEquals(result?.settled, true)
})

Deno.test("un disposer que falla no impide los inversos siguientes", async () => {
  const ctx = Context.create()
  const observer = ctx.derive()
  const log: string[] = []
  let result: TeardownResult | undefined
  observer.on(LifecycleEvent.DISPOSE, (_fiber, value) => void (result = value as TeardownResult))

  const target = ctx.derive()
  target.effect(() => () => void log.push("first"))
  target.effect(() => () => {
    log.push("sync")
    throw new Error("sync failure")
  })
  target.effect(() => () => {
    log.push("async")
    return Promise.reject(new Error("async failure"))
  })

  await target.fiber.dispose()
  assertEquals(log, ["async", "sync", "first"])
  assertEquals(result?.errors.length, 2)
  assertEquals(target.fiber.errors.length, 2)
})

Deno.test("un disposer puede registrar nuevos efectos sin corromper el orden", async () => {
  const ctx = Context.create()
  const log: string[] = []

  ctx.effect(() => () => void log.push("a"))
  ctx.effect(() => () => {
    log.push("b")
    ctx.effect(() => () => void log.push("reentrant"))
  })

  await ctx.fiber.dispose()
  assertEquals(log, ["b", "reentrant", "a"])
  assertEquals(ctx.fiber.pendingEffects, 0)
})

Deno.test("tras el teardown el acumulador de inversos queda vacío", async () => {
  const ctx = Context.create()
  ctx.effect(() => () => {})
  ctx.effect(() => () => {})
  ctx.effect(async function* () {
    yield () => {}
  })

  await ctx.fiber.await()
  assertEquals(ctx.fiber.pendingEffects, 3)

  await ctx.fiber.dispose()
  assertEquals(ctx.fiber.pendingEffects, 0)
})

Deno.test("descargar un componente no ejecuta inversos de otro componente", async () => {
  const root = Context.create()
  const a = root.derive()
  const b = root.derive()
  const log: string[] = []

  a.effect(() => () => void log.push("a"))
  b.effect(() => () => void log.push("b"))

  await a.fiber.dispose()
  assertEquals(log, ["a"])
  assertEquals(b.fiber.pendingEffects, 1)

  await b.fiber.dispose()
  assertEquals(log, ["a", "b"])
})

Deno.test("un valor de efecto inválido lanza y revierte las etapas del mismo efecto", async () => {
  const ctx = Context.create()
  const log: string[] = []

  assertThrows(
    () => ctx.effect(() => [() => void log.push("undo1"), 42] as never),
    StromaError,
  )

  await ctx.fiber.dispose()
  assertEquals(log, ["undo1"])
})
