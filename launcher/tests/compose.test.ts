/** Montaje del árbol raíz y de los modos, y fallos cerrados (M15.1). */
import { assertEquals, assertRejects } from "@std/assert"
import type { Component } from "@rorqual/stroma"
import { parse } from "../src/args.ts"
import { compose, readSelection, resolveComposition } from "../src/compose.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Composition, LauncherPorts, RootOptions, Selection } from "../src/contracts.ts"
import { resolveLayout } from "../src/layout.ts"
import { sessionNodes } from "@rorqual/harness"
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

/** Resuelve con los puertos y el layout del arnés, que es lo que el cierre necesita. */
function resolve(
  root: RootOptions,
  selection: Selection,
): ReturnType<typeof resolveComposition> {
  const ports = basePorts()
  return resolveComposition(root, selection, ports, resolveLayout(selection, ports))
}

function marker(): Component {
  return { inject: [], provide: [], apply: async function* () {} }
}

/** Ejecuta una resolución que debe fallar y devuelve el `LauncherError`. */
async function launcherFailureOf(run: () => Promise<unknown>): Promise<LauncherError> {
  return launcherFailure(await assertRejects(run))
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
  assertEquals(handle.ctx.get("commands") !== undefined, true)
  await handle.stop()
})

/** Modo mínimo con `stop` y un componente cuyo inverso deja rastro. */
function stopMode(events: string[], stopFails = false): Composition<LauncherPorts> {
  return {
    name: "stopper",
    description: "Modo de prueba con stop",
    flags: [],
    components: () => ["marker"],
    mount: () => [
      {
        inject: [],
        provide: [],
        apply: async function* () {
          yield () => {
            events.push("dispose")
          }
        },
      },
    ],
    stop: () => {
      events.push("stop")
      if (stopFails) throw new Error("boom")
    },
  }
}

function stopperSelection(): Selection {
  return {
    v: 2,
    mode: "stopper",
    root: {},
    options: {},
    source: { kind: "argv" },
    composition: "minimal",
  }
}

Deno.test("compose: stop del modo corre antes de dispose y una sola vez (D201)", async () => {
  const events: string[] = []
  const modes = new Map([["stopper", stopMode(events)]])
  const handle = await compose(modes, stopperSelection(), basePorts(), rootOptions())
  await handle.stop()
  assertEquals(events, ["stop", "dispose"])
  await handle.stop()
  assertEquals(events, ["stop", "dispose"])
})

Deno.test("compose: un stop que falla no impide dispose y propaga el error (D201)", async () => {
  const events: string[] = []
  const modes = new Map([["stopper", stopMode(events, true)]])
  const handle = await compose(modes, stopperSelection(), basePorts(), rootOptions())
  await assertRejects(() => handle.stop(), Error, "boom")
  assertEquals(events, ["stop", "dispose"])
})

Deno.test("compose: un puerto que el modo declara se valida antes de montar (D201)", async () => {
  let mounted = false
  const mode: Composition<LauncherPorts> = {
    ...stopMode([]),
    ports: ["stdin"],
    mount: () => {
      mounted = true
      return []
    },
  }
  const modes = new Map([["stopper", mode]])
  const error = await launcherFailureOf(() =>
    compose(modes, stopperSelection(), basePorts(), rootOptions())
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("stdin"), true)
  assertEquals(mounted, false)
})

Deno.test("compose: un plugin raíz añade un comando a la CLI (M17)", async () => {
  const plugin: Component = {
    inject: ["commands"],
    provide: [],
    apply: async function* (ctx) {
      const remove = ctx.commands.add({
        name: "/ping",
        description: "prueba de plugin",
        run: (_ctx, _invocation, surface) => surface.line("pong"),
      })
      yield () => remove()
    },
  }
  const ports = basePorts({
    stdin: () =>
      (async function* () {
        yield "/ping"
        yield "/quit"
      })(),
  })
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    ports,
    rootOptions({ plugins: [plugin] }),
  )
  await handle.start?.()
  assertEquals(ports.lines.includes("pong"), true)
  await handle.stop()
})

Deno.test("compose: un plugin raíz puede sustituir el presenter (M17)", async () => {
  const rendered: string[] = []
  const plugin: Component = {
    inject: [],
    provide: ["presenter"],
    apply: async function* (ctx) {
      yield ctx.provide("presenter", {
        event: (event: { readonly type: string }) => void rendered.push(event.type),
      })
    },
  }
  let completed: Promise<void> = Promise.resolve()
  const ports = basePorts({
    stdin: () =>
      (async function* () {
        yield "hola"
        await completed
        yield "/quit"
      })(),
  })
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    ports,
    rootOptions({ plugins: [plugin] }),
  )
  completed = new Promise<void>((resolve) => {
    const unsubscribe = handle.ctx.events.subscribe((event) => {
      if (event.type !== "run.completed") return
      unsubscribe()
      resolve()
    })
  })
  await handle.start?.()
  assertEquals(rendered.includes("run.completed"), true)
  assertEquals(ports.lines.some((line) => line.startsWith("Assistant:")), false)
  await handle.stop()
})

Deno.test("compose: monta serve con serve: null y atiende por http.read", async () => {
  const handle = await compose(
    registry,
    selectionFor(["serve"]),
    basePorts({ serve: null }),
    rootOptions(),
  )
  assertEquals(handle.start, undefined)
  const response = await handle.ctx.http.read(new Request("http://rorqual.test/health"))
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
  const selection = { ...selectionFor(["serve"]), v: 3 } as unknown as Selection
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

Deno.test("compose: exige modelos en los datos de despliegue", async () => {
  const root = { ...rootOptions(), models: undefined as never }
  const error = launcherFailure(
    await assertRejects(() =>
      compose(registry, selectionFor(["serve"]), basePorts({ serve: null }), root)
    ),
  )
  assertEquals(error.code, "unavailable")
})

Deno.test("readSelection: valida la forma antes de montar", () => {
  const base = {
    v: 2,
    mode: "repl",
    root: {},
    options: {},
    source: { kind: "argv" },
    composition: "minimal",
  }
  const badMode = { ...base, mode: "" } as Selection
  const badOptions = { ...base, options: [] } as unknown as Selection
  const badComposition = { ...base, composition: "" } as Selection
  for (
    const [bad, expected] of [
      [badMode, "invalid_selection"],
      [badOptions, "invalid_selection"],
      [badComposition, "invalid_selection"],
    ] as const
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
  const response = await server.fetch(8787, new Request("http://127.0.0.1:8787/health"))
  assertEquals(response.status, 200)
  await handle.stop()
})

Deno.test("compose: sin registro, la composición del entrypoint es `minimal`", async () => {
  const tree = [marker()]
  const resolved = await resolve(
    rootOptions({ sessionComposition: tree }),
    selectionFor(["repl"]),
  )
  assertEquals(resolved.name, "minimal")
  assertEquals(resolved.tree, tree)
  assertEquals(resolved.options, {})
})

Deno.test("compose: el registro resuelve por nombre y pasa las opciones al build", async () => {
  const built: unknown[] = []
  const root: RootOptions = rootOptions({
    sessionCompositions: [
      { name: "minimal", description: "base", build: () => [] },
      {
        name: "capabilities",
        description: "rica",
        kinds: ["fs.write"],
        options: (raw) => ({ fs: { maxBytes: (raw.fs?.maxBytes as number) ?? 1024 } }),
        build: (options) => {
          built.push(options)
          return []
        },
      },
    ],
  })
  const selection: Selection = { ...selectionFor(["repl"]), composition: "capabilities" }
  const resolved = await resolve(root, selection)
  assertEquals(resolved.name, "capabilities")
  assertEquals(resolved.options, { fs: { maxBytes: 1024 } })
  assertEquals(built, [{ fs: { maxBytes: 1024 } }])
})

Deno.test("compose: una composición desconocida nombra las registradas", async () => {
  const root: RootOptions = rootOptions({
    sessionCompositions: [{ name: "minimal", description: "base", build: () => [] }],
  })
  const selection: Selection = { ...selectionFor(["repl"]), composition: "nope" }
  const error = await launcherFailureOf(() => resolve(root, selection))
  assertEquals(error.code, "unknown_composition")
  assertEquals(error.message.includes("minimal"), true)
})

Deno.test("compose: el nombre renombrado dice la reescritura", async () => {
  const root: RootOptions = rootOptions({
    sessionCompositions: [{ name: "minimal", description: "base", build: () => [] }],
  })
  const selection: Selection = { ...selectionFor(["repl"]), composition: "default" }
  const error = await launcherFailureOf(() => resolve(root, selection))
  assertEquals(error.code, "unknown_composition")
  assertEquals(error.message.includes('"default" is now "minimal"'), true)
})

Deno.test("compose: capacidades en una entrada sin validador son un error", async () => {
  const selection: Selection = {
    ...selectionFor(["repl"]),
    capabilities: { fs: { maxBytes: 10 } },
  }
  const error = await launcherFailureOf(() => resolve(rootOptions(), selection))
  assertEquals(error.code, "invalid_selection")
  assertEquals(error.message.includes("no capability options"), true)
})

Deno.test("compose: un validador que rechaza las opciones sale como invalid_selection", async () => {
  const root: RootOptions = rootOptions({
    sessionCompositions: [{
      name: "minimal",
      description: "base",
      options: () => {
        throw new TypeError('this composition does not mount "shell"')
      },
      build: () => [],
    }],
  })
  const selection: Selection = {
    ...selectionFor(["repl"]),
    capabilities: { shell: { timeoutMs: 1 } },
  }
  const error = await launcherFailureOf(() => resolve(root, selection))
  assertEquals(error.code, "invalid_selection")
  assertEquals(error.message.includes("shell"), true)
})

Deno.test("compose: una entrada `minimal` explícita gana al azúcar", async () => {
  const sugar = [marker()]
  const explicit = [marker()]
  const resolved = await resolve(
    rootOptions({
      sessionComposition: sugar,
      sessionCompositions: [{
        name: "minimal",
        description: "base",
        build: () => sessionNodes(explicit),
      }],
    }),
    selectionFor(["repl"]),
  )
  assertEquals(resolved.tree, explicit)
})
