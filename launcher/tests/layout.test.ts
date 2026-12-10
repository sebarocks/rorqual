/** Resolución de raíces de un arranque: home, modo local y `--sessions` (M13.1). */
import { assertEquals } from "@std/assert"
import { parse } from "../src/args.ts"
import { LauncherError } from "../src/errors.ts"
import { resolveLayout } from "../src/layout.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { LauncherPorts, Selection } from "../src/contracts.ts"
import { basePorts } from "./support/fakes.ts"

const registry = defaultModes()

function selection(argv: readonly string[]): Selection {
  const parsed = parse(argv, registry)
  if (parsed.kind !== "selection") throw new Error(`expected a selection, got ${parsed.kind}`)
  return parsed.selection
}

function layoutOf(argv: readonly string[], ports: LauncherPorts = basePorts()) {
  return resolveLayout(selection(argv), ports)
}

function failureOf(argv: readonly string[], ports: LauncherPorts): LauncherError {
  try {
    resolveLayout(selection(argv), ports)
  } catch (error) {
    if (error instanceof LauncherError) return error
    throw error
  }
  throw new Error("expected a LauncherError")
}

Deno.test("layout: sin flags, todo cuelga del home", () => {
  assertEquals(layoutOf(["repl"]), {
    home: "/home/tester/.rorqual",
    config: "/home/tester/.rorqual",
    data: "/home/tester/.rorqual",
    cache: "/home/tester/.rorqual",
    state: "/home/tester/.rorqual",
    local: false,
    verbose: false,
    workspace: "/workspace",
    sessions: "/home/tester/.rorqual/sessions",
    extensions: "/home/tester/.rorqual/extensions",
    rules: "/home/tester/.rorqual/rules",
    profiles: "/home/tester/.rorqual/profiles",
  })
})

Deno.test("layout: --verbose viaja del flag al layout", () => {
  assertEquals(layoutOf(["repl", "--verbose"]).verbose, true)
  assertEquals(layoutOf(["repl"]).verbose, false)
})

Deno.test("layout: --sessions gana y no mueve el resto", () => {
  const layout = layoutOf(["repl", "--sessions", "/tmp/sesiones"])
  assertEquals(layout.sessions, "/tmp/sesiones")
  assertEquals(layout.extensions, "/home/tester/.rorqual/extensions")
})

Deno.test("layout: --local cuelga del workspace y el perfil sigue en el home", () => {
  assertEquals(layoutOf(["repl", "--local"]), {
    home: "/home/tester/.rorqual",
    config: "/home/tester/.rorqual",
    data: "/home/tester/.rorqual",
    cache: "/home/tester/.rorqual",
    state: "/home/tester/.rorqual",
    local: true,
    verbose: false,
    workspace: "/workspace",
    sessions: "/workspace/.rorqual/sessions",
    extensions: "/workspace/.rorqual/extensions",
    rules: "/workspace/.rorqual/rules",
    profiles: "/home/tester/.rorqual/profiles",
  })
})

Deno.test("layout: --local y --sessions juntos respetan el flag explícito", () => {
  const layout = layoutOf(["repl", "--local", "--sessions", "/tmp/sesiones"])
  assertEquals(layout.sessions, "/tmp/sesiones")
  assertEquals(layout.extensions, "/workspace/.rorqual/extensions")
})

Deno.test("layout: sin home, sin --local y sin --sessions falla nombrando RORQUAL_HOME", () => {
  const error = failureOf(["repl"], basePorts({ home: undefined }))
  assertEquals(error.code, "unavailable")
  assertEquals(error.exitCode, 1)
  assertEquals(error.message.includes("RORQUAL_HOME"), true)
  assertEquals(error.message.includes("--local"), true)
})

Deno.test("layout: sin home, --local es la salida explícita", () => {
  const layout = layoutOf(["repl", "--local"], basePorts({ home: undefined }))
  assertEquals(layout.home, undefined)
  assertEquals(layout.sessions, "/workspace/.rorqual/sessions")
  assertEquals(layout.profiles, undefined)
})

Deno.test("layout: sin home, --sessions alcanza y no inventa extensiones", () => {
  const layout = layoutOf(["repl", "--sessions", "/tmp/sesiones"], basePorts({ home: undefined }))
  assertEquals(layout.sessions, "/tmp/sesiones")
  assertEquals(layout.extensions, undefined)
  assertEquals(layout.rules, undefined)
  assertEquals(layout.profiles, undefined)
})

Deno.test("layout: respeta el estilo de rutas del host", () => {
  const ports = basePorts({
    workspace: "C:\\workspace",
    home: "C:\\Users\\ana\\.rorqual",
    pathStyle: "win32",
  })
  assertEquals(layoutOf(["repl"], ports).sessions, "C:\\Users\\ana\\.rorqual\\sessions")
  assertEquals(layoutOf(["repl", "--local"], ports).sessions, "C:\\workspace\\.rorqual\\sessions")
})

Deno.test("layout: un pathStyle desconocido y un workspace vacío fallan cerrados", () => {
  const badStyle = failureOf(["repl"], basePorts({ pathStyle: "amiga" as never }))
  assertEquals(badStyle.code, "unavailable")
  const noWorkspace = failureOf(["repl"], basePorts({ workspace: "" }))
  assertEquals(noWorkspace.code, "missing_port")
  assertEquals(noWorkspace.message.includes("workspace"), true)
})

Deno.test("layout: con homeRoots XDG separa profiles en config y sesiones en data", () => {
  const ports = basePorts({
    home: "/home/ana/.local/share/rorqual",
    homeRoots: {
      config: "/home/ana/.config/rorqual",
      data: "/home/ana/.local/share/rorqual",
      cache: "/home/ana/.cache/rorqual",
      state: "/home/ana/.local/state/rorqual",
      legacy: "/home/ana/.rorqual",
      source: "xdg",
    },
  })
  const normal = layoutOf(["repl"], ports)
  assertEquals(normal.config, "/home/ana/.config/rorqual")
  assertEquals(normal.data, "/home/ana/.local/share/rorqual")
  assertEquals(normal.cache, "/home/ana/.cache/rorqual")
  assertEquals(normal.profiles, "/home/ana/.config/rorqual/profiles")
  assertEquals(normal.sessions, "/home/ana/.local/share/rorqual/sessions")
  assertEquals(normal.extensions, "/home/ana/.local/share/rorqual/extensions")
  assertEquals(normal.rules, "/home/ana/.local/share/rorqual/rules")

  const local = layoutOf(["repl", "--local"], ports)
  assertEquals(local.profiles, "/home/ana/.config/rorqual/profiles")
  assertEquals(local.sessions, "/workspace/.rorqual/sessions")
  assertEquals(local.extensions, "/workspace/.rorqual/extensions")
  assertEquals(local.rules, "/workspace/.rorqual/rules")
})
