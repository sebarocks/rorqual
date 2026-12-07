import { assertEquals, assertRejects } from "@std/assert"
import {
  type Component,
  Context,
  ErrorCode,
  FiberState,
  LifecycleEvent,
  Loader,
  type ModuleImporter,
  StromaError,
} from "@rorqual/stroma"
import { effects } from "../support/helpers.ts"
import type { Counter, Greeting } from "../support/services.ts"
// Importaciones estáticas solo para que `deno test` type-checkee los fixtures: el loader los
// importa de forma dinámica por URL, que no es analizable estáticamente.
import "./fixtures/counter.ts"
import "./fixtures/evaluated.ts"
import "./fixtures/greeter.ts"
import "./fixtures/parent.ts"

/** URL absoluta de un fixture, para que el loader lo importe por su cuenta. */
function fixture(name: string): string {
  return new URL(`./fixtures/${name}.ts`, import.meta.url).href
}

/** Importador en memoria: permite inyectar componentes y fallos sin tocar el sistema de ficheros. */
function fakeImporter(modules: Record<string, unknown>): ModuleImporter {
  return (url) => {
    if (!(url in modules)) return Promise.reject(new Error(`no module: ${url}`))
    return Promise.resolve(modules[url])
  }
}

/** Componente que publica `counter`, para los casos que necesitan un proveedor. */
function counterProvider(name: string): Component {
  return {
    inject: [],
    provide: ["counter"],
    apply: (ctx) => effects(ctx.provide("counter", { name, count: () => 0 } satisfies Counter)),
  }
}

Deno.test("la configuración final determina la composición quiescente", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  const report = await loader.reconcile([
    { id: "counter", url: fixture("counter") },
    { id: "greeter", url: fixture("greeter") },
  ])

  assertEquals([...report.added].sort(), ["counter", "greeter"])
  assertEquals(report.failed, [])
  assertEquals(loader.fiber("counter")?.state, FiberState.ACTIVE)
  assertEquals(loader.fiber("greeter")?.state, FiberState.ACTIVE)
  assertEquals((ctx.get("greeting") as Greeting).greet(), "hello fixture")

  await loader.dispose()
})

Deno.test("reconciliar un cambio no reinicia componentes no afectados", async () => {
  const ctx = Context.create()
  const applies: Record<string, number> = { a: 0, b: 0 }
  const loader = new Loader(ctx, {
    importer: fakeImporter({
      a: {
        inject: [],
        provide: [],
        apply: () => {
          applies.a++
          return effects()
        },
      },
      b: {
        inject: [],
        provide: [],
        apply: () => {
          applies.b++
          return effects()
        },
      },
    }),
  })

  await loader.reconcile([{ id: "a", url: "a" }, { id: "b", url: "b" }])
  await loader.reconcile([{ id: "a", url: "a", config: { n: 1 } }, { id: "b", url: "b" }])

  // `a` cambió de config y se recargó; `b` no se tocó.
  assertEquals(applies, { a: 2, b: 1 })

  await loader.dispose()
})

Deno.test("un lote converge con una sola transición por fiber afectada", async () => {
  const ctx = Context.create()
  const applies: Record<string, number> = { a: 0, b: 0 }
  const loader = new Loader(ctx, {
    importer: fakeImporter({
      a: {
        inject: [],
        provide: ["counter"],
        apply: (c: Context) => {
          applies.a++
          return effects(c.provide("counter", { name: "a", count: () => 0 } satisfies Counter))
        },
      },
      b: {
        inject: ["counter"],
        provide: [],
        apply: () => {
          applies.b++
          return effects()
        },
      },
    }),
  })

  // Aunque `b` se crea antes de que `a` publique, el lote asienta una sola vez por fiber.
  await loader.reconcile([{ id: "a", url: "a" }, { id: "b", url: "b" }])

  assertEquals(applies, { a: 1, b: 1 })
  assertEquals(loader.fiber("b")?.state, FiberState.ACTIVE)

  await loader.dispose()
})

Deno.test("una entrada deshabilitada no mantiene efectos activos", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)
  const entries = [
    { id: "counter", url: fixture("counter") },
    { id: "greeter", url: fixture("greeter") },
  ]

  await loader.reconcile(entries)
  assertEquals(ctx.get("greeting") !== undefined, true)

  await loader.reconcile([entries[0], { ...entries[1], disabled: true }])

  assertEquals(loader.fiber("greeter"), undefined)
  assertEquals(ctx.get("greeting"), undefined)
  assertEquals(loader.entries.map((entry) => entry.disabled), [undefined, true])

  await loader.dispose()
})

Deno.test("reactivar una entrada deshabilitada la vuelve a cargar", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  await loader.reconcile([{ id: "counter", url: fixture("counter"), disabled: true }])
  assertEquals(loader.fiber("counter"), undefined)

  await loader.reconcile([{ id: "counter", url: fixture("counter") }])
  assertEquals(loader.fiber("counter")?.state, FiberState.ACTIVE)

  await loader.dispose()
})

Deno.test("retirar una entrada descarga su fiber", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  await loader.reconcile([
    { id: "counter", url: fixture("counter") },
    { id: "greeter", url: fixture("greeter") },
  ])
  const report = await loader.reconcile([{ id: "counter", url: fixture("counter") }])

  assertEquals(report.removed, ["greeter"])
  assertEquals(loader.fiber("greeter"), undefined)
  assertEquals(ctx.get("greeting"), undefined)

  await loader.dispose()
})

Deno.test("un fallo de importación conserva la composición anterior", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx, { importer: fakeImporter({ a: counterProvider("a") }) })

  await loader.reconcile([{ id: "a", url: "a" }])
  const fiber = loader.fiber("a")!

  const report = await loader.reconcile([{ id: "a", url: "missing" }])

  assertEquals(report.failed.map((failure) => failure.id), ["a"])
  assertEquals(loader.fiber("a"), fiber)
  assertEquals(fiber.state, FiberState.ACTIVE)
  assertEquals(loader.entries.map((entry) => entry.url), ["a"])

  await loader.dispose()
})

Deno.test("un fallo de activación revierte la entrada a la anterior", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx, {
    importer: fakeImporter({
      good: counterProvider("good"),
      bad: {
        inject: [],
        provide: ["counter"],
        apply: () => {
          throw new Error("boom")
        },
      },
    }),
  })

  await loader.reconcile([{ id: "a", url: "good" }])
  const report = await loader.reconcile([{ id: "a", url: "bad" }])

  assertEquals(report.failed.map((failure) => failure.id), ["a"])
  assertEquals(loader.entries.map((entry) => entry.url), ["good"])
  assertEquals(loader.fiber("a")?.state, FiberState.ACTIVE)
  assertEquals((ctx.get("counter") as Counter).name, "good")

  await loader.dispose()
})

Deno.test("un conflicto de provider revierte la entrada en conflicto", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx, {
    importer: fakeImporter({ a: counterProvider("a"), c: counterProvider("c") }),
  })

  const report = await loader.reconcile([{ id: "a", url: "a" }, { id: "c", url: "c" }])

  assertEquals(report.failed.map((failure) => failure.id), ["c"])
  assertEquals(loader.fiber("a")?.state, FiberState.ACTIVE)
  assertEquals(loader.fiber("c"), undefined)
  assertEquals(loader.entries.map((entry) => entry.id), ["a"])
  assertEquals((ctx.get("counter") as Counter).name, "a")

  await loader.dispose()
})

Deno.test("un cambio de config actualiza la entrada sin reemplazar el módulo", async () => {
  const ctx = Context.create()
  const seen: unknown[] = []
  const loader = new Loader(ctx, {
    importer: fakeImporter({
      a: {
        inject: [],
        provide: [],
        apply: (_ctx: Context, config: unknown) => {
          seen.push(config)
          return effects()
        },
      },
    }),
  })

  await loader.reconcile([{ id: "a", url: "a", config: { n: 1 } }])
  await loader.reconcile([{ id: "a", url: "a", config: { n: 2 } }])

  assertEquals(seen, [{ n: 1 }, { n: 2 }])

  await loader.dispose()
})

Deno.test("un veto de internal/update conserva la configuración anterior", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx, {
    importer: fakeImporter({ a: { inject: [], provide: [], apply: () => effects() } }),
  })

  await loader.reconcile([{ id: "a", url: "a", config: { n: 1 } }])
  ctx.on(LifecycleEvent.UPDATE, () => false)

  const report = await loader.reconcile([{ id: "a", url: "a", config: { n: 2 } }])

  assertEquals(report.failed.map((failure) => failure.id), ["a"])
  assertEquals(loader.entries[0].config, { n: 1 })

  await loader.dispose()
})

Deno.test("un componente cargado puede crear hijos que se retiran en cascada", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  await loader.reconcile([{ id: "parent", url: fixture("parent") }])
  assertEquals((ctx.get("greeting") as Greeting).greet(), "child")

  await loader.reconcile([])
  assertEquals(ctx.get("greeting"), undefined)

  await loader.dispose()
})

Deno.test("un id duplicado lanza antes de tocar el runtime", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  const error = await assertRejects(
    () => loader.reconcile([{ id: "a", url: "a" }, { id: "a", url: "b" }]),
    StromaError,
  )
  assertEquals(error.code, ErrorCode.DUPLICATE_ENTRY)

  await loader.dispose()
})

Deno.test("dispose retira la composición cargada", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  await loader.reconcile([{ id: "counter", url: fixture("counter") }])
  assertEquals(ctx.get("counter") !== undefined, true)

  await loader.dispose()

  assertEquals(ctx.get("counter"), undefined)
  assertEquals(loader.entries, [])
})

Deno.test("reemplazar una entrada no descarga el módulo de Deno", async () => {
  const url = fixture("evaluated")
  const first = await import(url) as { evaluations: number }
  const second = await import(url) as { evaluations: number }

  // El módulo se evalúa una sola vez: Deno lo cachea, así que reemplazar una entrada no lo
  // descarga físicamente del proceso.
  assertEquals(first.evaluations, 1)
  assertEquals(second.evaluations, 1)
})
