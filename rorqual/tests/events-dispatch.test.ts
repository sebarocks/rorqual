import { assertEquals } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  eventsComponent,
  type EventsOptions,
  type HarnessEvent,
  isVeto,
  type ObserverSource,
  veto,
} from "../mod.ts"
import "../src/contracts.ts"

// El mapa de hooks es ampliable por declaration merging, igual que `Services`: aquí se declaran
// los hooks que usan las pruebas, que es el mismo mecanismo que emplearán las capacidades.
declare module "../src/contracts.ts" {
  interface HarnessHookMap {
    "test.ordered": { readonly seen: string[] }
    "test.count": { readonly value: number }
    "test.gate": { readonly tag: string }
  }
}

function created(sessionId: string): HarnessEvent {
  return { type: "session.created", sessionId }
}

async function withEvents(
  options: EventsOptions,
  run: (ctx: Context) => Promise<void> | void,
): Promise<void> {
  const ctx = Context.create()
  await ctx.use(eventsComponent(options)).await()
  try {
    await run(ctx)
  } finally {
    await ctx.fiber.dispose()
  }
}

Deno.test("serial despacha en orden de registro y espera a cada observador", async () => {
  await withEvents({}, async (ctx) => {
    const order: string[] = []
    const seen: string[] = []
    ctx.events.on("test.ordered", async (value) => {
      order.push("first:start")
      await Promise.resolve()
      value.seen.push("first")
      order.push("first:end")
    })
    ctx.events.on("test.ordered", (value) => {
      value.seen.push("second")
      order.push("second")
    })

    await ctx.events.serial("test.ordered", { seen })

    // El orden prueba las dos cosas: registro y espera. Sin esperar al primero, el segundo
    // habría anotado antes de `first:end`.
    assertEquals(order, ["first:start", "first:end", "second"])
    assertEquals(seen, ["first", "second"])
  })
})

Deno.test("parallel arranca a todos y espera a que terminen", async () => {
  await withEvents({}, async (ctx) => {
    const started: string[] = []
    const finished: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => release = resolve)
    for (const tag of ["a", "b"]) {
      ctx.events.on("test.gate", async () => {
        started.push(tag)
        await gate
        finished.push(tag)
      })
    }

    const dispatch = ctx.events.parallel("test.gate", { tag: "x" })
    // Los dos arrancaron antes de que el primero pudiera terminar: eso es el paralelismo.
    assertEquals(started, ["a", "b"])
    assertEquals(finished, [])

    release()
    await dispatch
    assertEquals([...finished].sort(), ["a", "b"])
  })
})

Deno.test("parallel espera a todos aunque uno falle, y lo reporta", async () => {
  const sources: ObserverSource[] = []
  await withEvents({ onError: (_error, source) => sources.push(source) }, async (ctx) => {
    let reached = false
    ctx.events.on("test.gate", () => {
      throw new Error("boom")
    })
    ctx.events.on("test.gate", async () => {
      await Promise.resolve()
      reached = true
    })

    await ctx.events.parallel("test.gate", { tag: "x" })

    assertEquals(reached, true)
    assertEquals(ctx.events.observerErrors(), 1)
    assertEquals(sources, [{ kind: "hook", name: "test.gate", mode: "parallel" }])
  })
})

Deno.test("serial sigue con el resto cuando un observador lanza", async () => {
  await withEvents({}, async (ctx) => {
    const seen: string[] = []
    ctx.events.on("test.ordered", () => {
      throw new Error("boom")
    })
    ctx.events.on("test.ordered", (value) => {
      value.seen.push("second")
    })

    await ctx.events.serial("test.ordered", { seen })

    assertEquals(seen, ["second"])
    assertEquals(ctx.events.observerErrors(), 1)
  })
})

Deno.test("waterfall encadena las transformaciones en orden de registro", async () => {
  await withEvents({}, async (ctx) => {
    const order: string[] = []
    ctx.events.on("test.count", (value) => {
      order.push("first")
      return { value: value.value + 1 }
    })
    ctx.events.on("test.count", (value) => {
      order.push("second")
      return { value: value.value * 10 }
    })
    ctx.events.on("test.count", () => {
      order.push("third")
      // Devolver `undefined` conserva el valor del anterior.
    })

    const outcome = await ctx.events.waterfall("test.count", { value: 1 })

    assertEquals(outcome, { status: "ok", value: { value: 20 } })
    assertEquals(order, ["first", "second", "third"])
  })
})

Deno.test("un veto corta la cadena y no despierta a los siguientes", async () => {
  await withEvents({}, async (ctx) => {
    let reached = false
    ctx.events.on("test.count", (value) => {
      if (value.value > 0) return veto("positivo")
      return { value: value.value }
    })
    ctx.events.on("test.count", () => {
      reached = true
      return { value: 99 }
    })

    const outcome = await ctx.events.waterfall("test.count", { value: 1 })

    assertEquals(outcome, { status: "vetoed", reason: "positivo" })
    assertEquals(reached, false)
  })
})

Deno.test("un observador que lanza veta el waterfall y queda reportado", async () => {
  const sources: ObserverSource[] = []
  await withEvents({ onError: (_error, source) => sources.push(source) }, async (ctx) => {
    let reached = false
    ctx.events.on("test.count", () => {
      throw new Error("boom")
    })
    ctx.events.on("test.count", () => {
      reached = true
      return { value: 2 }
    })

    const outcome = await ctx.events.waterfall("test.count", { value: 1 })

    assertEquals(outcome, { status: "vetoed", reason: "boom", crashed: true })
    assertEquals(reached, false)
    assertEquals(ctx.events.observerErrors(), 1)
    assertEquals(sources, [{ kind: "hook", name: "test.count", mode: "waterfall" }])
  })
})

Deno.test("un waterfall sin observadores no veta: ok es ausencia de veto, no permiso", async () => {
  await withEvents({}, async (ctx) => {
    // La 6.2 no puede leer `ok` como autorización: el bus no decide, solo encadena.
    assertEquals(await ctx.events.waterfall("test.count", { value: 1 }), {
      status: "ok",
      value: { value: 1 },
    })
  })
})

Deno.test("dos registros de la misma función son dos observadores independientes", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  let calls = 0
  const shared = () => {
    calls += 1
  }
  const observer: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (componentCtx) {
      yield componentCtx.events.on("test.count", shared)
    },
  }

  const first = ctx.use(observer)
  await first.await()
  const second = ctx.use(observer)
  await second.await()

  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 2)

  // Retirar uno no cancela el registro del otro.
  await first.dispose()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 3)

  await second.dispose()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 3)
  await ctx.fiber.dispose()
})

Deno.test("un restart de la fiber retira y vuelve a registrar los hooks", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  let calls = 0
  const component: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (componentCtx) {
      yield componentCtx.events.on("test.count", () => {
        calls += 1
      })
    },
  }

  const fiber = ctx.use(component)
  await fiber.await()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 1)

  // La descarga retira el hook y la recarga lo vuelve a poner: ni fuga por duplicado ni pérdida.
  await fiber.restart()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 2)

  await fiber.dispose()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, 2)
  await ctx.fiber.dispose()
})

Deno.test("isVeto no confunde con un veto heredado por la cadena de prototipos", () => {
  assertEquals(isVeto(veto("propio")), true)
  assertEquals(isVeto(Object.create(veto("heredado"))), false)
  assertEquals(isVeto({ reason: "parecido" }), false)
})

Deno.test("la retirada de un observador de hook lo saca del despacho", async () => {
  await withEvents({}, async (ctx) => {
    let calls = 0
    const remove = ctx.events.on("test.count", () => {
      calls += 1
      return { value: 0 }
    })

    await ctx.events.waterfall("test.count", { value: 1 })
    assertEquals(calls, 1)

    remove()
    remove() // la retirada es idempotente
    await ctx.events.waterfall("test.count", { value: 1 })
    assertEquals(calls, 1)
  })
})

Deno.test("los hooks no entran en el backlog ni en el stream de transporte", async () => {
  await withEvents({}, async (ctx) => {
    const published: HarnessEvent[] = []
    ctx.events.subscribe((event) => published.push(event))
    const stream = ctx.events.stream({ since: 0 })
    const iterator = stream.events[Symbol.asyncIterator]()

    ctx.events.on("test.count", () => ({ value: 7 }))
    await ctx.events.serial("test.count", { value: 1 })
    await ctx.events.parallel("test.count", { value: 1 })
    await ctx.events.waterfall("test.count", { value: 1 })

    // Ni los observadores de eventos ni la secuencia vieron un hook.
    assertEquals(published, [])
    assertEquals(ctx.events.lastSeq(), 0)

    ctx.events.publish(created("a"))
    assertEquals(published, [created("a")])
    assertEquals((await iterator.next()).value, { seq: 1, event: created("a") })

    stream.close()
    await iterator.return?.()
  })
})

Deno.test("ceder la retirada de un hook lo atribuye a la fiber del componente", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const calls: number[] = []
  const component: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (componentCtx) {
      yield componentCtx.events.on("test.count", (value) => {
        calls.push(value.value)
      })
    },
  }

  const fiber = ctx.use(component)
  await fiber.await()
  await ctx.events.serial("test.count", { value: 1 })
  assertEquals(calls, [1])

  // Descargar la fiber revierte la suscripción: el hook deja de recibir despachos.
  await fiber.dispose()
  await ctx.events.serial("test.count", { value: 2 })
  assertEquals(calls, [1])

  await ctx.fiber.dispose()
})

Deno.test("un fallo de observador de evento llega con su evento como origen", async () => {
  const sources: ObserverSource[] = []
  await withEvents({ onError: (_error, source) => sources.push(source) }, (ctx) => {
    ctx.events.subscribe(() => {
      throw new Error("boom")
    })

    ctx.events.publish(created("a"))

    assertEquals(sources, [{ kind: "event", event: created("a") }])
    assertEquals(ctx.events.observerErrors(), 1)
  })
})

Deno.test("un ámbito aísla los hooks y delega el transporte", async () => {
  const sources: ObserverSource[] = []
  await withEvents({ onError: (_error, source) => sources.push(source) }, async (ctx) => {
    const rootSeen: string[] = []
    const scopedSeen: string[] = []
    const innerSeen: string[] = []
    ctx.events.on("test.ordered", (value) => {
      rootSeen.push(...value.seen)
    })
    const scoped = ctx.events.scope()
    scoped.on("test.ordered", (value) => {
      scopedSeen.push(...value.seen)
    })
    scoped.scope().on("test.ordered", (value) => {
      innerSeen.push(...value.seen)
    })

    // El despacho llega solo al registro del ámbito que lo emite: ni al del bus ni al anidado.
    await scoped.serial("test.ordered", { seen: ["scope"] })
    assertEquals(scopedSeen, ["scope"])
    assertEquals(rootSeen, [])
    assertEquals(innerSeen, [])

    await ctx.events.serial("test.ordered", { seen: ["root"] })
    assertEquals(rootSeen, ["root"])
    assertEquals(scopedSeen, ["scope"])

    // El transporte y el diagnóstico son los del bus: publicar desde el ámbito se ve arriba.
    const events: HarnessEvent[] = []
    ctx.events.subscribe((event) => events.push(event))
    scoped.publish(created("scoped"))
    assertEquals(events, [created("scoped")])
    assertEquals(scoped.lastSeq(), ctx.events.lastSeq())
    assertEquals(scoped.lastSeqFor("scoped"), ctx.events.lastSeqFor("scoped"))

    // Un fallo de observador del ámbito se contabiliza en el mismo contador y llega con su origen.
    scoped.on("test.count", () => {
      throw new Error("scoped boom")
    })
    await scoped.parallel("test.count", { value: 1 })
    assertEquals(scoped.observerErrors(), 1)
    assertEquals(sources, [{ kind: "hook", name: "test.count", mode: "parallel" }])
  })
})
