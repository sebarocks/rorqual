/** Gramática del lanzador: modos, flags, secretos y comandos de presentación (M15.1). */
import { assertEquals, assertThrows } from "@std/assert"
import { parse, ROOT_FLAGS } from "../src/args.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Parsed, Selection } from "../src/contracts.ts"

const registry = defaultModes()

function selection(argv: readonly string[]): Selection {
  const parsed = parse(argv, registry)
  if (parsed.kind !== "selection") throw new Error(`expected a selection, got ${parsed.kind}`)
  return parsed.selection
}

function secrets(argv: readonly string[]): Readonly<Record<string, string>> {
  const parsed = parse(argv, registry)
  if (parsed.kind !== "selection" && parsed.kind !== "show") {
    throw new Error(`expected a selection, got ${parsed.kind}`)
  }
  return parsed.secrets
}

function failure(argv: readonly string[]): LauncherError {
  try {
    parse(argv, registry)
  } catch (error) {
    if (error instanceof LauncherError) return error
    throw error
  }
  throw new Error("expected a LauncherError")
}

Deno.test("parse: repl arranca con los defaults del lanzador", () => {
  assertEquals(selection(["repl"]), {
    v: 1,
    mode: "repl",
    root: { sessions: ".rorqual/sessions", executionMode: "full" },
    options: {},
  })
})

Deno.test("parse: serve arranca con sus defaults", () => {
  assertEquals(selection(["serve"]).options, {
    anonymous: false,
    hostname: "127.0.0.1",
    noSse: false,
    origins: [],
    port: 8787,
    ui: false,
    uiPort: 8788,
  })
})

Deno.test("parse: acepta --flag valor y --flag=valor", () => {
  assertEquals(selection(["serve", "--port", "9000"]).options.port, 9000)
  assertEquals(selection(["serve", "--port=9001"]).options.port, 9001)
})

Deno.test("parse: --origins parte por comas, recorta y descarta vacíos", () => {
  assertEquals(
    selection(["serve", "--origins", " http://a.test , ,http://b.test "]).options.origins,
    [
      "http://a.test",
      "http://b.test",
    ],
  )
})

Deno.test("parse: --sessions y --execution-mode aterrizan en root", () => {
  assertEquals(selection(["repl", "--sessions", "/tmp/s", "--execution-mode", "read-only"]).root, {
    sessions: "/tmp/s",
    executionMode: "read-only",
  })
})

Deno.test("parse: --execution-mode inválido es error de uso", () => {
  const error = failure(["repl", "--execution-mode", "sandbox"])
  assertEquals(error.code, "usage")
  assertEquals(error.exitCode, 2)
})

Deno.test("parse: un puerto no numérico o fuera de rango es error de uso", () => {
  assertEquals(failure(["serve", "--port", "abc"]).code, "usage")
  assertEquals(failure(["serve", "--port", "70000"]).code, "usage")
  assertEquals(failure(["serve", "--port", "-1"]).code, "usage")
})

Deno.test("parse: un flag del modo desconocido en otro modo es error de uso", () => {
  const error = failure(["repl", "--ui"])
  assertEquals(error.code, "usage")
  assertEquals(error.message.includes("--ui"), true)
})

Deno.test("parse: un flag desconocido o repetido es error de uso", () => {
  assertEquals(failure(["serve", "--nope"]).code, "usage")
  assertEquals(failure(["serve", "--port", "1", "--port", "2"]).code, "usage")
})

Deno.test("parse: --token viaja en secrets y no en la selección", () => {
  const parsed = parse(["serve", "--token", "s3cr3t"], registry)
  if (parsed.kind !== "selection") throw new Error("expected a selection")
  assertEquals(parsed.secrets, { token: "s3cr3t" })
  assertEquals(JSON.stringify(parsed.selection).includes("s3cr3t"), false)
  assertEquals(Object.hasOwn(parsed.selection.options, "token"), false)
})

Deno.test("parse: secretos vacío cuando no se pasa --token", () => {
  assertEquals(secrets(["serve"]), {})
  assertEquals(secrets(["serve"]), {})
})

Deno.test("parse: --token y --anonymous son excluyentes", () => {
  assertEquals(failure(["serve", "--token", "x", "--anonymous"]).code, "usage")
})

Deno.test("parse: --show devuelve la selección validada", () => {
  const parsed = parse(["--show", "serve", "--port", "9000"], registry)
  if (parsed.kind !== "show") throw new Error(`expected show, got ${parsed.kind}`)
  assertEquals(parsed.selection.mode, "serve")
  assertEquals(parsed.selection.options.port, 9000)
})

Deno.test("parse: --show exige un modo y lo conoce", () => {
  assertEquals(failure(["--show"]).code, "usage")
  assertEquals(failure(["--show", "nope"]).code, "unknown_mode")
})

Deno.test("parse: los comandos de presentación no montan nada", () => {
  assertEquals(parse(["--help"], registry), { kind: "help" })
  assertEquals(parse(["--help", "serve"], registry), { kind: "help", mode: "serve" })
  assertEquals(parse(["serve", "--help"], registry), { kind: "help", mode: "serve" })
  assertEquals(parse(["--version"], registry), { kind: "version" })
  assertEquals(parse(["--list-modes"], registry), { kind: "list-modes" })
})

Deno.test("parse: sin modo o con modo desconocido falla cerrado", () => {
  assertEquals(failure([]).code, "usage")
  const error = failure(["nope"])
  assertEquals(error.code, "unknown_mode")
  assertEquals(error.message.includes("repl"), true)
  assertEquals(error.message.includes("serve"), true)
})

Deno.test("parse: un argumento suelto después del modo es error de uso", () => {
  assertEquals(failure(["serve", "extra"]).code, "usage")
})

Deno.test("parse: rechaza un registro incoherente", () => {
  assertThrows(
    () => parse(["repl"], new Map([["otro", registry.get("repl")!]])),
    TypeError,
  )
  assertThrows(
    () =>
      parse(
        ["repl"],
        new Map([[
          "repl",
          { ...registry.get("repl")!, flags: [ROOT_FLAGS[0]] },
        ]]),
      ),
    TypeError,
  )
})

Deno.test("parse: los flags del lanzador son estables", () => {
  assertEquals(ROOT_FLAGS.map((flag) => flag.name), ["sessions", "execution-mode"])
})

Deno.test("parse: una selección de otra versión no se produce", () => {
  const parsed: Parsed = parse(["repl"], registry)
  assertEquals(parsed.kind, "selection")
})
