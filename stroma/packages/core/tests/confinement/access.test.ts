import { assertEquals, assertStrictEquals, assertThrows } from "@std/assert"
import { Context, ErrorCode, type Fiber, FiberState, StromaError } from "@rorqual/stroma"
import { deferred, effects, mediated, mediatedSet } from "../support/helpers.ts"
import type { Counter } from "../support/services.ts"

function counter(name: string, count = 0): Counter {
  return { name, count: () => count }
}

Deno.test("un componente no puede leer una key que no es visible en su cadena de fibers", async () => {
  const ctx = Context.create()
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("sibling"))),
  })
  await provider.await()

  const consumer = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await consumer.await()
  assertEquals(consumer.state, FiberState.ACTIVE)

  // La key existe y está activa, pero la publica un hermano: no está en la cadena del consumidor.
  const error = assertThrows(() => mediated(consumer.ctx, "counter"), StromaError)
  assertEquals(error.code, ErrorCode.UNDECLARED_ACCESS)
})

Deno.test("un componente ve lo que publica un ancestro aunque no lo declare", async () => {
  const ctx = Context.create()
  const value = counter("root")
  ctx.provide("counter", value)

  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()

  // Consecuencia de seguir el mecanismo de Cordis: el recorrido llega al store del fiber
  // raíz, y ese store también incluye lo que el raíz publica. `inject` decide la activación
  // y el fallo rápido, no la visibilidad.
  assertStrictEquals(mediated(fiber.ctx, "counter"), value)
})

Deno.test("un componente inactivo no accede a una dependencia que declara", () => {
  const ctx = Context.create()
  const fiber = ctx.use({ inject: ["counter"], provide: [], apply: () => effects() })

  assertEquals(fiber.state, FiberState.PENDING)
  const error = assertThrows(() => mediated(fiber.ctx, "counter"), StromaError)
  assertEquals(error.code, ErrorCode.INACTIVE_ACCESS)
})

Deno.test("el acceso mediado devuelve la dependencia resuelta", async () => {
  const ctx = Context.create()
  const value = counter("root", 5)
  ctx.provide("counter", value)

  let typed: Counter | undefined
  let untyped: unknown
  const fiber = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      typed = c.counter
      untyped = mediated(c, "counter")
      return effects()
    },
  })

  await fiber.await()
  assertStrictEquals(typed, value)
  assertStrictEquals(untyped, value)
})

Deno.test("el acceso mediado de escritura solo alcanza keys publicadas por la fiber", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("first"))),
  })
  await fiber.await()

  mediatedSet(fiber.ctx, "counter", counter("second"))
  assertEquals((ctx.get("counter") as Counter).name, "second")

  const error = assertThrows(
    () => mediatedSet(fiber.ctx, "greeting", { greet: () => "hi" }),
    StromaError,
  )
  assertEquals(error.code, ErrorCode.UNDECLARED_PROVIDE)
})

Deno.test("un componente solo puede publicar keys declaradas en provide", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({ inject: [], provide: [], apply: () => effects() })
  await fiber.await()
  const before = fiber.pendingEffects

  const error = assertThrows(
    () => fiber.ctx.provide("greeting", { greet: () => "hi" }),
    StromaError,
  )
  assertEquals(error.code, ErrorCode.UNDECLARED_PROVIDE)
  assertEquals(ctx.get("greeting"), undefined)
  // La publicación rechazada no dejó un efecto a medias.
  assertEquals(fiber.pendingEffects, before)
  assertEquals(fiber.state, FiberState.ACTIVE)
})

Deno.test("ctx.set exige una key que la fiber declare y publique", async () => {
  const ctx = Context.create()
  const fiber = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("first"))),
  })
  await fiber.await()

  fiber.ctx.set("counter", counter("second"))
  assertEquals((ctx.get("counter") as Counter).name, "second")

  const error = assertThrows(() => fiber.ctx.set("greeting", { greet: () => "hi" }), StromaError)
  assertEquals(error.code, ErrorCode.UNDECLARED_PROVIDE)
})

Deno.test("ctx.set rechaza keys provistas por otra fiber", async () => {
  const ctx = Context.create()
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", counter("provided"))),
  })
  await provider.await()

  const consumer = ctx.use({ inject: ["counter"], provide: [], apply: () => effects() })
  await consumer.await()
  const consumerError = assertThrows(
    () => consumer.ctx.set("counter", counter("hijack")),
    StromaError,
  )
  assertEquals(consumerError.code, ErrorCode.UNDECLARED_PROVIDE)

  // Una fiber de infraestructura no está confinada, pero tampoco puede escribir la key de otra.
  const bare = ctx.derive()
  const bareError = assertThrows(() => bare.set("counter", counter("hijack")), StromaError)
  assertEquals(bareError.code, ErrorCode.UNPROVIDED_SET)

  assertEquals((ctx.get("counter") as Counter).name, "provided")
})

Deno.test("una fiber de infraestructura no está confinada", async () => {
  const ctx = Context.create()
  const value = counter("root")
  const stop = ctx.provide("counter", value)

  assertStrictEquals(mediated(ctx, "counter"), value)
  assertStrictEquals(ctx.get("counter"), value)

  await stop()
  assertEquals(ctx.get("counter"), undefined)
  // La key ya no está en el registro, así que el acceso mediado la denuncia en vez de
  // devolver `undefined` en silencio.
  const error = assertThrows(() => mediated(ctx, "counter"), StromaError)
  assertEquals(error.code, ErrorCode.UNDECLARED_ACCESS)
})

Deno.test("una key que el registro no conoce es un acceso no declarado, también en el raíz", () => {
  const ctx = Context.create()

  // El contrato del acceso mediado es el mismo en toda la cadena: si la key no es visible, es
  // no declarada. Lo que distingue al raíz es que no le exige al proveedor estar activo (D9).
  const rootError = assertThrows(() => mediated(ctx, "greeting"), StromaError)
  assertEquals(rootError.code, ErrorCode.UNDECLARED_ACCESS)
  // La lectura reflexiva sigue siendo la forma de comprobar ausencia, y no lanza.
  assertEquals(ctx.get("greeting"), undefined)
  assertEquals(ctx.get("greeting", false), undefined)

  const derived = ctx.derive()
  const derivedError = assertThrows(() => mediated(derived, "greeting"), StromaError)
  assertEquals(derivedError.code, ErrorCode.UNDECLARED_ACCESS)
})

Deno.test("una fiber de infraestructura lee una key cuyo proveedor todavía no está activo", async () => {
  const ctx = Context.create()
  const published = deferred()
  const gate = deferred()
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: async (c) => {
      c.provide("counter", counter("loading"))
      published.resolve()
      await gate.promise
      return effects()
    },
  })

  await published.promise
  // El proveedor publicó durante su `apply`, así que la key está en el registro pero su fiber
  // todavía está LOADING. La lectura reflexiva estricta la considera ausente; la del raíz la ve.
  assertEquals(ctx.get("counter"), undefined)
  assertEquals((mediated(ctx, "counter") as Counter).name, "loading")

  gate.resolve()
  await provider.await()
  assertEquals((ctx.get("counter") as Counter).name, "loading")
})

Deno.test("un componente hijo ve las dependencias que resolvió su fiber padre", async () => {
  const ctx = Context.create()
  const value = counter("sibling")
  const provider = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => effects(c.provide("counter", value)),
  })
  await provider.await()

  let child!: Fiber
  const parent = ctx.use({
    inject: ["counter"],
    provide: [],
    apply: (c) => {
      child = c.use({ inject: [], provide: [], apply: () => effects() })
      return effects()
    },
  })
  await parent.await()
  await child.await()
  assertEquals(child.state, FiberState.ACTIVE)

  // El padre resuelve `counter`; el hijo no lo declara pero lo ve por el store de su padre.
  assertStrictEquals(mediated(parent.ctx, "counter"), value)
  assertStrictEquals(mediated(child.ctx, "counter"), value)
})

Deno.test("el acceso mediado a una key declarada y publicada por la propia fiber funciona", async () => {
  const ctx = Context.create()
  let seen: Counter | undefined
  const fiber = ctx.use({
    inject: [],
    provide: ["counter"],
    apply: (c) => {
      const self = c.provide("counter", counter("self"))
      seen = c.counter
      return effects(self)
    },
  })

  await fiber.await()
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(seen?.name, "self")
  assertStrictEquals(seen, ctx.get("counter"))
})
