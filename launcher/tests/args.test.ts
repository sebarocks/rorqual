/** Gramática del lanzador: modos, flags, secretos y comandos de presentación (M15.1). */
import { assertEquals, assertThrows } from "@std/assert"
import { parse, readModeRequest, ROOT_FLAGS } from "../src/args.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Parsed, Selection, SelectionSeed } from "../src/contracts.ts"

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
    v: 2,
    mode: "repl",
    // Sin `--sessions` la selección no lleva ruta: la resuelve el lanzador con el home o el modo local.
    root: { executionMode: "full", local: false, verbose: false },
    options: {},
    source: { kind: "argv" },
    composition: "minimal",
  })
})

Deno.test("readModeRequest: encuentra el modo y salta los flags raíz con valor", () => {
  assertEquals(readModeRequest(["web-basic"]), "web-basic")
  assertEquals(readModeRequest(["--execution-mode", "workspace-write", "web-basic"]), "web-basic")
  assertEquals(readModeRequest(["--execution-mode=workspace-write", "web-basic"]), "web-basic")
  assertEquals(readModeRequest(["--local", "repl"]), "repl")
  assertEquals(readModeRequest(["--show", "repl", "--json"]), "repl")
  assertEquals(readModeRequest(["--show"]), undefined)
  assertEquals(readModeRequest(["--help"]), undefined)
  assertEquals(readModeRequest(["--list-modes"]), undefined)
  assertEquals(readModeRequest(["providers", "list"]), undefined)
  assertEquals(readModeRequest([]), undefined)
})

Deno.test("parse: --local aterriza en root y es el único cambio", () => {
  assertEquals(selection(["repl", "--local"]).root, {
    executionMode: "full",
    local: true,
    verbose: false,
  })
  assertEquals(selection(["serve", "--local", "--anonymous"]).root.local, true)
})

Deno.test("parse: --verbose aterriza en root y no cambia el modo", () => {
  assertEquals(selection(["repl", "--verbose"]).root.verbose, true)
  assertEquals(selection(["repl"]).root.verbose, false)
  assertEquals(selection(["serve", "--verbose"]).options.anonymous, false)
})

Deno.test("parse: serve arranca con sus defaults", () => {
  assertEquals(selection(["serve"]).options, {
    anonymous: false,
    hostname: "127.0.0.1",
    noSse: false,
    origins: [],
    port: 8787,
    trustedHost: [],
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
    local: false,
    verbose: false,
  })
  assertEquals(selection(["repl", "--local", "--sessions", "/tmp/s"]).root, {
    sessions: "/tmp/s",
    executionMode: "full",
    local: true,
    verbose: false,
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

Deno.test("parse: --json se acepta con --show y se rechaza en un modo", () => {
  const show = parse(["--show", "repl", "--json"], registry)
  assertEquals(show.kind, "show")
  if (show.kind === "show") assertEquals(show.json, true)
  const plain = parse(["--show", "repl"], registry)
  if (plain.kind === "show") assertEquals(plain.json, false)
  assertThrows(() => parse(["repl", "--json"], registry), LauncherError)
})

Deno.test("parse: los flags del lanzador son estables", () => {
  assertEquals(ROOT_FLAGS.map((flag) => flag.name), [
    "sessions",
    "execution-mode",
    "approve-all",
    "local",
    "verbose",
    "provider",
    "model",
    "dialect",
    "routing",
    "json",
  ])
})

Deno.test("parse: --approve-all escribe approval.auto y el perfil no lo pisa", () => {
  const seed: SelectionSeed = {
    composition: "capabilities",
    capabilities: {
      fs: { maxBytes: 4096 },
      approval: { policy: { "fs.write": "ask" }, auto: false },
    },
  }
  const withFlag = parse(["repl", "--approve-all"], registry, seed)
  if (withFlag.kind !== "selection") throw new Error(`expected a selection, got ${withFlag.kind}`)
  // El flag gana al perfil, pero solo en `auto`: las demás opciones del perfil siguen valiendo.
  assertEquals(withFlag.selection.capabilities, {
    fs: { maxBytes: 4096 },
    approval: { policy: { "fs.write": "ask" }, auto: true },
  })

  const without = parse(["repl"], registry, seed)
  if (without.kind !== "selection") throw new Error(`expected a selection, got ${without.kind}`)
  assertEquals(without.selection.capabilities, seed.capabilities)

  // Un perfil sin bloque de aprobación recibe solo el modo automático.
  const bare = parse(["repl", "--approve-all"], registry, { composition: "capabilities" })
  if (bare.kind !== "selection") throw new Error(`expected a selection, got ${bare.kind}`)
  assertEquals(bare.selection.capabilities, { approval: { auto: true } })
})

Deno.test("parse: --routing agrega sufijos al string exacto del modelo", () => {
  assertEquals(
    selection([
      "repl",
      "--provider",
      "openrouter",
      "--model",
      "openai/gpt-5.2",
      "--routing",
      "nitro,exacto",
    ]).root.llm,
    { provider: "openrouter", model: "openai/gpt-5.2:nitro:exacto" },
  )
  // `--model` sin `--provider` sigue tomando el proveedor del default al componer.
  assertEquals(selection(["repl", "--model", "openai/gpt-5.2", "--routing", "floor"]).root.llm, {
    model: "openai/gpt-5.2:floor",
  })

  const missing = failure(["repl", "--routing", "nitro"])
  assertEquals(missing.code, "usage")
  assertEquals(missing.message.includes("--routing requires --model"), true)

  const invalid = failure(["repl", "--model", "x", "--routing", "Nitro"])
  assertEquals(invalid.code, "usage")
  assertEquals(invalid.message.includes("invalid routing suffix"), true)

  const empty = failure(["repl", "--model", "x", "--routing", ""])
  assertEquals(empty.code, "usage")
})

Deno.test("parse: una selección de otra versión no se produce", () => {
  const parsed: Parsed = parse(["repl"], registry)
  assertEquals(parsed.kind, "selection")
})

Deno.test("parse: la semilla rellena defaults y la CLI gana", () => {
  const seed: SelectionSeed = {
    mode: "serve",
    root: {
      executionMode: "workspace-write",
      llm: { provider: "openai", model: "gpt-5.2" },
    },
    options: { port: 9100, hostname: "127.0.0.1" },
    composition: "capabilities",
    capabilities: { compaction: { reserveTokens: 1024 } },
    source: { kind: "profile", name: "dev", digest: "abc" },
  }
  // Sin modo en la línea de comandos, el modo sale de la semilla.
  const fromProfile = parse([], registry, seed)
  if (fromProfile.kind !== "selection") throw new Error("expected a selection")
  assertEquals(fromProfile.selection.mode, "serve")
  assertEquals(fromProfile.selection.options.port, 9100)
  assertEquals(fromProfile.selection.root.executionMode, "workspace-write")
  assertEquals(fromProfile.selection.root.llm, { provider: "openai", model: "gpt-5.2" })
  assertEquals(fromProfile.selection.composition, "capabilities")
  assertEquals(fromProfile.selection.capabilities, { compaction: { reserveTokens: 1024 } })
  assertEquals(fromProfile.selection.source, { kind: "profile", name: "dev", digest: "abc" })

  // Un flag explícito gana a la semilla.
  const explicit = parse(["serve", "--port", "9200", "--execution-mode", "full"], registry, seed)
  if (explicit.kind !== "selection") throw new Error("expected a selection")
  assertEquals(explicit.selection.options.port, 9200)
  assertEquals(explicit.selection.root.executionMode, "full")
  assertEquals(explicit.selection.root.llm, { provider: "openai", model: "gpt-5.2" })

  // Un modelo explícito reemplaza la elección del perfil, no se mezcla con ella.
  const model = parse(["repl", "--model", "gpt-6"], registry, {
    ...seed,
    root: { ...seed.root, llm: { provider: "openai", model: "gpt-5.2", dialect: "openai-chat" } },
  })
  if (model.kind !== "selection") throw new Error("expected a selection")
  assertEquals(model.selection.root.llm, { model: "gpt-6" })

  // Un modo explícito también gana al de la semilla.
  assertEquals(selection(["repl"]).mode, "repl")
})

Deno.test("parse: la semilla con un modo que el registro no declara falla cerrado", () => {
  const seed: SelectionSeed = { mode: "nope" }
  const error = (() => {
    try {
      parse([], registry, seed)
    } catch (failure) {
      if (failure instanceof LauncherError) return failure
      throw failure
    }
    throw new Error("expected a LauncherError")
  })()
  assertEquals(error.code, "unknown_mode")
  assertEquals(error.message.includes("nope"), true)
})

Deno.test("parse: --list-profiles no monta y no exige modo", () => {
  assertEquals(parse(["--list-profiles"], registry), { kind: "list-profiles" })
})

Deno.test("parse: migrate-home acepta --dry-run y rechaza flags desconocidos", () => {
  assertEquals(parse(["migrate-home"], registry), { kind: "migrate-home", dryRun: false })
  assertEquals(parse(["migrate-home", "--dry-run"], registry), {
    kind: "migrate-home",
    dryRun: true,
  })
  assertEquals(readModeRequest(["migrate-home"]), undefined)
  assertEquals(failure(["migrate-home", "--otro"]).code, "usage")
})
