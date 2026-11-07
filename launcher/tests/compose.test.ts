/** Montaje del árbol raíz y de los modos, y fallos cerrados (M15.1). */
import { assertEquals, assertRejects } from "@std/assert"
import { parse } from "../src/args.ts"
import { compose, readSelection } from "../src/compose.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Composition, LauncherPorts, Selection } from "../src/contracts.ts"
import { basePorts, fakeServe, rootOptions } from "./support/fakes.ts"

const registry = defaultModes()

function selectionFor(
  argv: readonly string[],
  modes: ReadonlyMap<string, Composition<LauncherPorts>> = registry,
): Selection {
  const parsed = parse(argv, modes)
  if (parsed.kind !== "selection") throw new Error(`expected selection, got ${parsed.kind}`)
  return parsed.selection
}

function launcherFailure(error: unknown): LauncherError {
  if (error instanceof LauncherError) return error
  throw error
}

Deno.test("compose: monta el árbol raíz y el modo repl", async () => {
  const ports = basePorts({ stdin: () => (async function* () {})() })
  const handle = await compose(registry, selectionFor(["repl"]), ports, rootOptions())
  assertEquals(handle.selection.mode, "repl")
  assertEquals(typeof handle.start, "function")
  assertEquals(handle.ctx.get("sessionStore") !== undefined, true)
  assertEquals(handle.ctx.get("runManager") !== undefined, true)
  assertEquals(handle.ctx.get("cli") !== undefined, true)
  await handle.stop()
})

Deno.test("compose: monta serve con serve: null y atiende por httpServer.fetch", async () => {
  const handle = await compose(
    registry,
    selectionFor(["serve"]),
    basePorts({ serve: null }),
    rootOptions(),
  )
  assertEquals(handle.start, undefined)
  const response = await handle.ctx.httpServer.fetch(new Request("http://rorqual.test/health"))
  assertEquals(response.status, 200)
  await handle.stop()
})

Deno.test("compose: stop es idempotente", async () => {
  const handle = await compose(
    registry,
    selectionFor(["serve"]),
    basePorts({ serve: null }),
    rootOptions(),
  )
  await handle.stop()
  await handle.stop()
})

Deno.test("compose: repl sin stdin falla cerrado nombrando el modo", async () => {
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selectionFor(["repl"]), basePorts(), rootOptions())
    ),
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("repl"), true)
  assertEquals(error.message.includes("stdin"), true)
})

Deno.test("compose: serve sin el puerto serve falla cerrado", async () => {
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selectionFor(["serve"]), basePorts(), rootOptions())
    ),
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("serve"), true)
})

Deno.test("compose: sin sessionFileSystem falla cerrado", async () => {
  const ports = basePorts({ serve: null, sessionFileSystem: undefined as never })
  const error = launcherFailure(
    await assertRejects(() => compose(registry, selectionFor(["serve"]), ports, rootOptions())),
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("sessionFileSystem"), true)
})

Deno.test("compose: una selección de versión desconocida se rechaza", async () => {
  const selection = { ...selectionFor(["serve"]), v: 2 } as unknown as Selection
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selection, basePorts({ serve: null }), rootOptions())
    ),
  )
  assertEquals(error.code, "invalid_selection")
})

Deno.test("compose: un modo desconocido en la selección se rechaza", async () => {
  const selection = { ...selectionFor(["serve"]), mode: "nope" }
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selection, basePorts({ serve: null }), rootOptions())
    ),
  )
  assertEquals(error.code, "unknown_mode")
})

Deno.test("compose: un fallo del modo revierte y propaga", async () => {
  const boom: Composition<LauncherPorts> = {
    name: "boom",
    description: "Falla al montar.",
    flags: [],
    components: () => [],
    mount: () => {
      throw new LauncherError("unavailable", "boom")
    },
  }
  const failing = new Map(registry)
  failing.set("boom", boom)
  const error = launcherFailure(
    await assertRejects(() =>
      compose(failing, selectionFor(["boom"], failing), basePorts({ serve: null }), rootOptions())
    ),
  )
  assertEquals(error.code, "unavailable")
})

Deno.test("compose: exige un LLM en los datos de despliegue", async () => {
  const root = { ...rootOptions(), llm: undefined as never }
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selectionFor(["serve"]), basePorts({ serve: null }), root)
    ),
  )
  assertEquals(error.code, "unavailable")
})

Deno.test("readSelection: valida la forma antes de montar", () => {
  const badMode = { v: 1, mode: "", root: {}, options: {} } as Selection
  const badOptions = { v: 1, mode: "repl", root: {}, options: [] } as unknown as Selection
  for (
    const [bad, expected] of [[badMode, "invalid_selection"], [
      badOptions,
      "invalid_selection",
    ]] as const
  ) {
    try {
      readSelection(bad)
      throw new Error("expected a LauncherError")
    } catch (error) {
      assertEquals(launcherFailure(error).code, expected)
    }
  }
})

Deno.test("compose: el serve falso atiende el puerto configurado", async () => {
  const server = fakeServe()
  const handle = await compose(
    registry,
    selectionFor(["serve"]),
    basePorts({ serve: server.serve }),
    rootOptions(),
  )
  const response = await server.fetch(8787, new Request("http://rorqual.test/health"))
  assertEquals(response.status, 200)
  await handle.stop()
})
