import { assertEquals, assertExists, assertInstanceOf } from "@std/assert"
import { Context, ErrorCode, FiberState, Loader, StromaError } from "@rorqual/stroma"
// Importación estática solo para que `deno test` type-checkee el fixture: el loader lo importa de
// forma dinámica por URL, y una URL ya presente en el grafo no exige permisos de lectura.
import "./fixtures/counter.ts"

/**
 * El loader resuelve `url` relativas contra una base explícita, sin consultar globals del host.
 *
 * Es la costura que permite cargar componentes desde el directorio de una aplicación en cualquier
 * runtime: el núcleo recibe la base, no la deduce.
 */
Deno.test("el loader resuelve una url relativa contra la base explícita", async () => {
  const ctx = Context.create()
  const base = new URL("./", import.meta.url)
  const loader = new Loader(ctx, { base })

  const report = await loader.reconcile([{ id: "counter", url: "./fixtures/counter.ts" }])

  assertEquals(report.failed, [])
  assertEquals(report.added, ["counter"])
  assertEquals(loader.fiber("counter")?.state, FiberState.ACTIVE)
  assertExists(ctx.get("counter"))

  await loader.dispose()
})

/**
 * Sin `base`, el default es el directorio del módulo del loader, no el directorio de trabajo.
 *
 * El módulo de este test no es un componente, así que la resolución se prueba por el tipo de
 * error: si la base fuera el `cwd` del proceso, la importación fallaría antes (`IMPORT_FAILED`);
 * resolver contra el directorio del loader hace que el módulo se importe y falle la normalización
 * (`INVALID_COMPONENT`). Es determinista con cualquier `cwd`.
 */
Deno.test("sin base, el loader no resuelve contra el directorio de trabajo", async () => {
  const ctx = Context.create()
  const loader = new Loader(ctx)

  const report = await loader.reconcile([{ id: "module", url: "./import-component.ts" }])

  assertEquals(report.added, [])
  assertEquals(report.failed.length, 1)
  assertInstanceOf(report.failed[0].error, StromaError)
  assertEquals((report.failed[0].error as StromaError).code, ErrorCode.INVALID_COMPONENT)

  await loader.dispose()
})
