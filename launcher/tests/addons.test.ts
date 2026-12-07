/**
 * Descubrimiento de addons web y pista de `--list-modes` (D312).
 *
 * El paquete no está instalado, está roto o tiene otra versión son tres casos distintos: solo el
 * primero es silencioso. Estas pruebas fijan esa distinción y la línea de instalación que el usuario
 * ve cuando falta una UI.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import {
  type Composition,
  discoverAddons,
  launch,
  type LauncherPorts,
  mergeModes,
  renderModes,
} from "@rorqual/launcher"
import { basePorts, rootOptions } from "./support/fakes.ts"

const VERSION = "0.1.0"

function mode(name: string): Composition<LauncherPorts> {
  return {
    name,
    description: `${name} de prueba.`,
    flags: [],
    components: () => [],
    mount: () => [],
  }
}

function found(addon: { readonly name: string; readonly version: string; readonly mode: unknown }) {
  return {
    version: addon.version,
    mode: addon.mode,
    assets: [],
  }
}

const SPEC = { name: "web-basic", specifier: "@rorqual/web-basic", hint: "deno add jsr:x" }

function missingModule(): Error {
  return Object.assign(new Error("Cannot find module '@rorqual/web-basic'"), {
    code: "ERR_MODULE_NOT_FOUND",
  })
}

Deno.test("addons: el error de import map de Deno cuenta como ausente", async () => {
  const discovered = await discoverAddons([SPEC], {
    version: VERSION,
    importer: () => Promise.reject(new Error("the importer must not run")),
    resolver: () => {
      throw new TypeError(
        'Import "@rorqual/web-basic" not a dependency and not in import map from ' +
          '"https://jsr.io/@rorqual/launcher/0.1.0/src/addons.ts"',
      )
    },
  })
  assertEquals(discovered.addons, [])
  assertEquals(discovered.missing, { "web-basic": "deno add jsr:x" })
})

Deno.test("addons: un paquete ausente deja una pista y no impide arrancar", async () => {
  const discovered = await discoverAddons([SPEC], {
    version: VERSION,
    importer: () => Promise.reject(new Error("the importer must not run")),
    resolver: () => {
      throw missingModule()
    },
  })
  assertEquals(discovered.addons, [])
  assertEquals(discovered.missing, { "web-basic": "deno add jsr:x" })
})

Deno.test("addons: un paquete instalado se registra con su modo y sus assets", async () => {
  const discovered = await discoverAddons([SPEC], {
    version: VERSION,
    importer: () =>
      Promise.resolve(found({ name: "web-basic", version: VERSION, mode: mode("web-basic") })),
    resolver: () => "file:///web/basic/mod.ts",
  })
  assertEquals(discovered.missing, {})
  assertEquals(discovered.addons.length, 1)
  assertEquals(discovered.addons[0]?.name, "web-basic")
  assertEquals(discovered.addons[0]?.mode.name, "web-basic")
})

Deno.test("addons: una versión distinta falla nombrando las dos", async () => {
  const error = await assertRejects(
    () =>
      discoverAddons([SPEC], {
        version: VERSION,
        importer: () =>
          Promise.resolve(found({ name: "web-basic", version: "0.2.0", mode: mode("web-basic") })),
        resolver: () => "file:///web/basic/mod.ts",
      }),
    Error,
  )
  assert(error.message.includes("0.2.0"))
  assert(error.message.includes(VERSION))
})

Deno.test("addons: un paquete instalado que no importa falla, no se ignora", async () => {
  const error = await assertRejects(
    () =>
      discoverAddons([SPEC], {
        version: VERSION,
        importer: () => Promise.reject(new Error("syntax error")),
        resolver: () => "file:///web/basic/mod.ts",
      }),
    Error,
  )
  assert(error.message.includes("installed but failed to import"))
  assert(error.message.includes("syntax error"))
})

Deno.test("addons: un modo con otro nombre falla", async () => {
  const error = await assertRejects(
    () =>
      discoverAddons([SPEC], {
        version: VERSION,
        importer: () =>
          Promise.resolve(found({ name: "web-basic", version: VERSION, mode: mode("otro") })),
        resolver: () => "file:///web/basic/mod.ts",
      }),
    Error,
  )
  assert(error.message.includes("the name must match the package"))
})

Deno.test("addons: un paquete sin assets falla", async () => {
  const error = await assertRejects(
    () =>
      discoverAddons([SPEC], {
        version: VERSION,
        importer: () =>
          Promise.resolve({
            version: VERSION,
            mode: mode("web-basic"),
            assets: undefined,
          }),
        resolver: () => "file:///web/basic/mod.ts",
      }),
    Error,
  )
  assert(error.message.includes("does not export its assets"))
})

Deno.test("addons: un fallo de resolución distinto de la ausencia no se confunde", async () => {
  const error = await assertRejects(
    () =>
      discoverAddons([SPEC], {
        version: VERSION,
        importer: () =>
          Promise.resolve(found({ name: "web-basic", version: VERSION, mode: mode("web-basic") })),
        resolver: () => {
          throw new Error("permission denied")
        },
      }),
    Error,
  )
  assert(error.message.includes("cannot be resolved"))
  assert(error.message.includes("permission denied"))
})

Deno.test("addons: un nombre repetido en el registro es un error", () => {
  const base = new Map<string, Composition<LauncherPorts>>([["web-basic", mode("web-basic")]])
  const error = assertThrows(
    () =>
      mergeModes(base, [
        { name: "web-basic", version: VERSION, mode: mode("web-basic"), assets: [] },
      ]),
    TypeError,
  )
  assert(error.message.includes("web-basic"))
})

Deno.test("addons: --list-modes añade la pista de lo que falta y no la de lo instalado", async () => {
  const ports = basePorts()
  const registry = new Map<string, Composition<LauncherPorts>>([["repl", mode("repl")]])
  const code = await launch({
    host: "test",
    argv: ["--list-modes"],
    version: VERSION,
    ports,
    root: rootOptions(),
    registry,
    modeHints: { "web-basic": "deno add jsr:@rorqual/web-basic" },
    driver: () => Promise.reject(new Error("the driver must not run")),
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assert(text.includes("web-basic"))
  assert(text.includes("(no instalado: deno add jsr:@rorqual/web-basic)"))
  // La pista es solo para lo ausente: un modo instalado conserva su descripción.
  assert(text.includes("repl"))
  assert(!text.includes("(no instalado: repl"))
})

Deno.test("addons: renderModes no inventa una línea si todo está instalado", () => {
  const text = renderModes(new Map([["repl", { name: "repl", description: "Loop." }]]))
  assertEquals(text, "repl  Loop.")
})
