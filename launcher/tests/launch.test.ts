/** Ciclo de `launch`: presentación, códigos de salida y entrega al driver (M15.1). */
import { assertEquals } from "@std/assert"
import type { Component } from "../src/app.ts"
import type { SandboxBackend, SandboxVerdict } from "@rorqual/harness"
import { launch } from "../src/launch.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { basePorts, fakeProfiles, rootOptions, scriptedStdin } from "./support/fakes.ts"

const registry = defaultModes()
const common = { host: "test", version: "0.1.0", registry, root: rootOptions() }

const unreachable = () => {
  throw new Error("the driver must not run")
}

/** Un componente con las claves dadas, para probar el orden y la completitud del cierre. */
function keyed(inject: Component["inject"], provide: Component["provide"]): Component {
  return { inject, provide, apply: async function* () {} }
}

Deno.test("launch: --version imprime host y versión", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--version"], ports, driver: unreachable }), 0)
  assertEquals(ports.lines, ["test 0.1.0"])
})

Deno.test("launch: --help lista los modos y los flags del lanzador", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--help"], ports, driver: unreachable }), 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Modos:"), true)
  assertEquals(text.includes("repl"), true)
  assertEquals(text.includes("--sessions"), true)
})

Deno.test("launch: la ayuda de un modo muestra sus flags y componentes", async () => {
  const ports = basePorts()
  assertEquals(
    await launch({ ...common, argv: ["serve", "--help"], ports, driver: unreachable }),
    0,
  )
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Opciones:"), true)
  assertEquals(text.includes("--no-sse"), true)
  assertEquals(
    text.includes(
      "Componentes: wire, trust, cors, identity, access, limits, observe, http, health, sessions, approvals, rules, profile-extensions, sse",
    ),
    true,
  )
})

Deno.test("launch: la ayuda de ask no inventa componentes", async () => {
  const ports = basePorts()
  assertEquals(
    await launch({ ...common, argv: ["ask", "--help"], ports, driver: unreachable }),
    0,
  )
  const text = ports.lines.join("\n")
  assertEquals(text.includes("rorqual ask"), true)
  assertEquals(text.includes("Componentes: ninguno"), true)
})

Deno.test("launch: --show ask no exige una pregunta", async () => {
  const ports = basePorts()
  assertEquals(
    await launch({ ...common, argv: ["--show", "ask"], ports, driver: unreachable }),
    0,
  )
  const text = ports.lines.join("\n")
  assertEquals(text.includes("modo: ask"), true)
  assertEquals(text.includes("componentes: ninguno"), true)
})

Deno.test("launch: --list-modes ordena y describe", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--list-modes"], ports, driver: unreachable }), 0)
  // Una línea por modo, en orden alfabético y con la lista completa del registro.
  const listed = ports.lines.join("\n").split("\n").map((line) => line.split(" ")[0] as string)
  assertEquals(listed, [...registry.keys()].sort())
  assertEquals(listed.includes("acp"), true)
  assertEquals(listed.includes("repl"), true)
  assertEquals(listed.includes("serve"), true)
})

Deno.test("launch: el diagnóstico va por su puerto y deja output para el modo", async () => {
  const lines: string[] = []
  const diagnostics: string[] = []
  const ports = basePorts({
    output: (line: string) => void lines.push(line),
    diagnostics: (line: string) => void diagnostics.push(line),
  })
  // `--show` de un modo inexistente: es un problema, no una presentación pedida.
  const code = await launch({ ...common, argv: ["--show", "nope"], ports, driver: unreachable })
  assertEquals(code, 2)
  assertEquals(lines, [])
  // El aviso y la ayuda: un error de uso explica qué se puede pedir.
  assertEquals(diagnostics.length, 2)
  assertEquals(diagnostics[0]?.startsWith("test: "), true)
})

Deno.test("launch: sin puerto de diagnóstico los avisos siguen por output", async () => {
  const ports = basePorts()
  const code = await launch({ ...common, argv: ["--show", "nope"], ports, driver: unreachable })
  assertEquals(code, 2)
  assertEquals(ports.lines.length, 2)
})

Deno.test("launch: --show redacta secretos y no monta", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--show", "serve", "--token", "s3cr3t"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("selección v2"), true)
  assertEquals(text.includes("modo: serve"), true)
  assertEquals(text.includes("<redactado>"), true)
  assertEquals(text.includes("s3cr3t"), false)
  assertEquals(
    text.includes(
      "componentes: wire, trust, cors, identity, access, limits, observe, http, health, sessions, approvals, rules, profile-extensions, sse",
    ),
    true,
  )
})

Deno.test("launch: --show imprime las raíces resueltas", async () => {
  const ports = basePorts()
  const code = await launch({ ...common, argv: ["--show", "serve"], ports, driver: unreachable })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(
    text.includes("resuelto: home=/home/tester/.rorqual sessions=/home/tester/.rorqual/sessions"),
    true,
  )
})

Deno.test("launch: el root puede construirse a partir del layout resuelto", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/quit"]) })
  let seen: string | undefined
  const code = await launch({
    ...common,
    argv: ["repl"],
    ports,
    root: (layout) => {
      seen = layout.sessions
      return rootOptions()
    },
    driver: async (handle) => {
      await handle.start?.()
    },
  })
  assertEquals(code, 0)
  assertEquals(seen, "/home/tester/.rorqual/sessions")
})

Deno.test("launch: sin home y sin flags devuelve 1 y nombra RORQUAL_HOME", async () => {
  const ports = basePorts({ home: undefined })
  const code = await launch({ ...common, argv: ["serve"], ports, driver: unreachable })
  assertEquals(code, 1)
  assertEquals(ports.lines.join("\n").includes("RORQUAL_HOME"), true)
})

Deno.test("launch: --show con perfil registra el origen y la composición", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--show", "repl", "--profile", "dev"],
    ports,
    profiles: fakeProfiles({ dev: '{"v":2,"plugins":[{"id":"minimal"}]}' }),
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("origen: perfil dev@"), true)
  assertEquals(text.includes("composición: minimal"), true)
  assertEquals(text.includes("capacidades: ninguna"), true)
})

Deno.test("launch: web, repl y acp aplican `dev` sin --profile; serve no", async () => {
  const root = rootOptions({
    sessionCompositions: [
      { name: "minimal", description: "contexto", build: () => [] },
      { name: "capabilities", description: "agente", build: () => [] },
    ],
  })
  const profiles = fakeProfiles({
    dev: '{"v":2,"plugins":[{"id":"capabilities"}]}',
    minimal: '{"v":2,"plugins":[{"id":"minimal"}]}',
  })
  const show = async (argv: readonly string[]): Promise<string> => {
    const ports = basePorts()
    const code = await launch({ ...common, root, argv, ports, profiles, driver: unreachable })
    assertEquals(code, 0)
    return ports.lines.join("\n")
  }

  for (const mode of ["repl", "acp"]) {
    const text = await show(["--show", mode])
    assertEquals(text.includes("origen: perfil dev@"), true, `${mode} should use dev`)
    assertEquals(text.includes("composición: capabilities"), true)
  }

  const serve = await show(["--show", "serve"])
  assertEquals(serve.includes("origen: argv"), true)
  assertEquals(serve.includes("composición: minimal"), true)

  // Un `--profile` explícito gana al implícito.
  const explicit = await show(["--show", "repl", "--profile", "minimal"])
  assertEquals(explicit.includes("origen: perfil minimal@"), true)
  assertEquals(explicit.includes("composición: minimal"), true)
})

Deno.test("launch: sin lector de perfiles el modo sigue con `minimal`", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--show", "repl"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("origen: argv"), true)
  assertEquals(text.includes("composición: minimal"), true)
})

Deno.test("launch: --show imprime el cierre con su huella y sus nodos", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      sessionCompositions: [{
        name: "minimal",
        description: "base",
        build: () => [
          { id: "consumidor", component: keyed(["fs"], []) },
          { id: "proveedor", component: keyed([], ["fs"]) },
        ],
      }],
    }),
    argv: ["--show", "repl"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(/cierre: [0-9a-f]{64} \(2 nodos\)/.test(text), true)
  // El proveedor se monta antes que su consumidor aunque se declaren al revés.
  const lines = text.split("\n")
  const provider = lines.findIndex((line) => line.includes("proveedor"))
  const consumer = lines.findIndex((line) => line.includes("consumidor"))
  assertEquals(provider > 0 && consumer > provider, true)
})

Deno.test("launch: --json imprime el cierre como dato", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--show", "repl", "--json"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const view = JSON.parse(ports.lines.join("\n"))
  assertEquals(view.v, 2)
  assertEquals(view.mode, "repl")
  assertEquals(/^[0-9a-f]{64}$/.test(view.closure.fingerprint), true)
  // Sin registro, el árbol es el azúcar del entrypoint: ids `node-N`, con el agente al final.
  assertEquals(/^node-\d+$/.test(view.closure.nodes.at(-1).id), true)
  assertEquals(view.closure.nodes.at(-1).provides.includes("agent"), true)
})

Deno.test("launch: un cierre que no se resuelve devuelve 1 y no monta", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      sessionCompositions: [{
        name: "minimal",
        description: "base",
        build: () => [{ id: "solo", component: keyed(["compaction"], []) }],
      }],
    }),
    argv: ["--show", "repl"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 1)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("compaction"), true)
  assertEquals(text.includes("does not satisfy"), true)
})

Deno.test("launch: --show valida las capacidades contra el registro sin montar", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      sessionCompositions: [{
        name: "capabilities",
        description: "rica",
        options: (raw) => ({ ...raw, fs: { ...(raw.fs ?? {}), maxEntries: 10 } }),
        build: () => [],
      }],
    }),
    argv: ["--show", "repl", "--profile", "dev"],
    ports,
    profiles: fakeProfiles({
      dev: '{"v":2,"plugins":[{"id":"capabilities"}],"capabilities":{"fs":{"maxBytes":1024}}}',
    }),
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("composición: capabilities"), true)
  assertEquals(text.includes("capacidades: fs"), true)
})

Deno.test("launch: --show con una capacidad que la composición no monta devuelve 2", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      sessionCompositions: [{
        name: "capabilities",
        description: "rica",
        options: () => {
          throw new TypeError('this composition does not mount "shell"')
        },
        build: () => [],
      }],
    }),
    argv: ["--show", "repl", "--profile", "dev"],
    ports,
    profiles: fakeProfiles({
      dev: '{"v":2,"plugins":[{"id":"capabilities"}],"capabilities":{"shell":{"timeoutMs":1}}}',
    }),
    driver: unreachable,
  })
  assertEquals(code, 2)
  assertEquals(ports.lines.join("\n").includes("shell"), true)
})

Deno.test("launch: el perfil aporta el modo cuando la CLI no lo da", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/quit"]) })
  const code = await launch({
    ...common,
    argv: ["--profile", "dev"],
    ports,
    profiles: fakeProfiles({
      dev: JSON.stringify({ v: 2, plugins: [{ id: "minimal" }], mode: "repl" }),
    }),
    driver: async (handle) => {
      await handle.start?.()
    },
  })
  assertEquals(code, 0)
  assertEquals(ports.lines.some((line) => line.includes("Rorqual CLI")), true)
})

Deno.test("launch: --list-profiles lista nombre, composición y plataforma", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--list-profiles"],
    ports,
    profiles: fakeProfiles({
      dev: '{"v":2,"plugins":[{"id":"minimal"}],"platform":"inherit"}',
      roto: "{",
    }),
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("dev"), true)
  assertEquals(text.includes("minimal"), true)
  assertEquals(text.includes("inherit"), true)
  assertEquals(text.includes("<inválido:"), true)
})

Deno.test("launch: sin perfiles en el home la lista lo dice", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--list-profiles"],
    ports,
    profiles: fakeProfiles({}),
    driver: unreachable,
  })
  assertEquals(code, 0)
  assertEquals(ports.lines.join("\n").includes("no profiles in the home"), true)
})

Deno.test("launch: un perfil ausente o de otra plataforma devuelve 2", async () => {
  const ports = basePorts()
  const missing = await launch({
    ...common,
    argv: ["repl", "--profile", "nope"],
    ports,
    profiles: fakeProfiles({ dev: '{"v":2,"plugins":[{"id":"minimal"}]}' }),
    driver: unreachable,
  })
  assertEquals(missing, 2)
  assertEquals(ports.lines.join("\n").includes("available: dev"), true)

  ports.lines.length = 0
  const mismatch = await launch({
    ...common,
    argv: ["repl", "--profile", "dev"],
    ports,
    profiles: fakeProfiles({
      dev: '{"v":2,"plugins":[{"id":"minimal"}],"platform":"node"}',
    }),
    driver: unreachable,
  })
  assertEquals(mismatch, 2)
  assertEquals(
    ports.lines.join("\n").includes("platform_mismatch") ||
      ports.lines.join("\n").includes('"node"'),
    true,
  )
})

Deno.test("launch: sin lector de perfiles, --profile devuelve 1", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["repl", "--profile", "dev"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 1)
  assertEquals(ports.lines.join("\n").includes("profile reader"), true)
})

Deno.test("launch: --help funciona aunque el perfil no exista", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--help", "--profile", "nope"],
    ports,
    profiles: fakeProfiles({}),
    driver: unreachable,
  })
  assertEquals(code, 0)
  assertEquals(ports.lines.join("\n").includes("Modos:"), true)
})

Deno.test("launch: un modo desconocido devuelve 2 y nombra el host", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["nope"], ports, driver: unreachable }), 2)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("test:"), true)
  assertEquals(text.includes("unknown mode"), true)
  assertEquals(text.includes("Modos:"), true)
})

Deno.test("launch: sin argumentos es error de uso", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: [], ports, driver: unreachable }), 2)
})

Deno.test("launch: el driver arranca el modo y el cierre se ejecuta", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/quit"]) })
  let started = false
  const code = await launch({
    ...common,
    argv: ["repl"],
    ports,
    driver: async (handle) => {
      started = true
      await handle.start?.()
    },
  })
  assertEquals(code, 0)
  assertEquals(started, true)
  assertEquals(ports.lines.some((line) => line.includes("Rorqual CLI")), true)
})

Deno.test("launch: la señal del host llega al driver", async () => {
  const controller = new AbortController()
  const ports = basePorts({ serve: null })
  let seen: AbortSignal | undefined
  const code = await launch({
    ...common,
    argv: ["serve"],
    ports,
    signal: controller.signal,
    driver: (_handle, signal) => {
      seen = signal
      return Promise.resolve()
    },
  })
  assertEquals(code, 0)
  assertEquals(seen, controller.signal)
})

Deno.test("launch: un fallo del driver devuelve 1 y cierra", async () => {
  const ports = basePorts({ serve: null })
  const code = await launch({
    ...common,
    argv: ["serve"],
    ports,
    driver: () => Promise.reject(new Error("boom")),
  })
  assertEquals(code, 1)
  assertEquals(ports.lines.join("\n").includes("test: boom"), true)
})

Deno.test("launch: un fallo de composición que no es del lanzador se informa sin traza", async () => {
  const ports = basePorts()
  const registry = new Map(defaultModes())
  registry.set("boom", {
    name: "boom",
    description: "Revienta al montar.",
    flags: [],
    components: () => [],
    mount: () => {
      throw new Error("no sandbox backend applies it")
    },
  })
  const code = await launch({
    ...common,
    argv: ["boom"],
    ports,
    registry,
    driver: unreachable,
  })
  assertEquals(code, 1)
  assertEquals(
    ports.lines.join("\n").includes("test: no sandbox backend applies it"),
    true,
  )
})

Deno.test("launch: un fallo de composición devuelve 1 y nombra el host", async () => {
  const ports = basePorts()
  const code = await launch({ ...common, argv: ["serve"], ports, driver: unreachable })
  assertEquals(code, 1)
  assertEquals(
    ports.lines.join("\n").includes('test: mode "serve" requires the "serve" port'),
    true,
  )
})

/** Lector de perfiles sobre el mismo filesystem en memoria que usa el lanzador. */
function memoryProfiles(
  ports: ReturnType<typeof basePorts>,
): { read: (name: string) => Promise<string | undefined>; list: () => Promise<readonly string[]> } {
  const directory = `${ports.home}/profiles`
  return {
    read: (name) => ports.sessionFileSystem.readTextFile(`${directory}/${name}/profile.json`),
    list: () => ports.sessionFileSystem.listDirectories(directory),
  }
}

Deno.test("launch: siembra los perfiles de fábrica en un home nuevo", async () => {
  const ports = basePorts()
  assertEquals(
    await launch({ ...common, argv: ["--show", "repl"], ports, driver: unreachable }),
    0,
  )
  const dev = await ports.sessionFileSystem.readTextFile(
    `${ports.home}/profiles/dev/profile.json`,
  )
  if (dev === undefined) throw new Error("the dev profile must be seeded")
  const devDeclaration = JSON.parse(dev) as Record<string, unknown>
  assertEquals(devDeclaration.plugins, [{ id: "capabilities" }])
  assertEquals(devDeclaration.mode, "repl")
  assertEquals(devDeclaration.executionMode, undefined)

  const creator = await ports.sessionFileSystem.readTextFile(
    `${ports.home}/profiles/creator/profile.json`,
  )
  if (creator === undefined) throw new Error("the creator profile must be seeded")
  const creatorDeclaration = JSON.parse(creator) as Record<string, unknown>
  assertEquals(creatorDeclaration.plugins, [{ id: "creator" }])
  assertEquals(creatorDeclaration.mode, "repl")

  const minimal = await ports.sessionFileSystem.readTextFile(
    `${ports.home}/profiles/minimal/profile.json`,
  )
  if (minimal === undefined) throw new Error("the minimal profile must be seeded")
  const minimalDeclaration = JSON.parse(minimal) as Record<string, unknown>
  assertEquals(minimalDeclaration.plugins, [{ id: "minimal" }])

  const a2ui = await ports.sessionFileSystem.readTextFile(
    `${ports.home}/profiles/a2ui/profile.json`,
  )
  if (a2ui === undefined) throw new Error("the a2ui profile must be seeded")
  const a2uiDeclaration = JSON.parse(a2ui) as Record<string, unknown>
  assertEquals(a2uiDeclaration.plugins, [{ id: "a2ui" }])
  assertEquals(a2uiDeclaration.mode, "web-a2ui")
})

Deno.test("launch: el perfil creator sembrado se puede usar con --profile", async () => {
  const ports = basePorts()
  const root = rootOptions({
    sessionCompositions: [{ name: "creator", description: "prueba", build: () => [] }],
  })
  const code = await launch({
    host: common.host,
    version: common.version,
    registry: common.registry,
    root,
    argv: ["--show", "repl", "--profile", "creator"],
    ports,
    profiles: memoryProfiles(ports),
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("composición: creator"), true)
  assertEquals(text.includes("origen: perfil creator@"), true)
})

Deno.test("launch: el perfil sembrado se puede usar con --profile", async () => {
  const ports = basePorts()
  const root = rootOptions({
    sessionCompositions: [{ name: "capabilities", description: "prueba", build: () => [] }],
  })
  const code = await launch({
    host: common.host,
    version: common.version,
    registry: common.registry,
    root,
    argv: ["--show", "repl", "--profile", "dev"],
    ports,
    profiles: memoryProfiles(ports),
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("composición: capabilities"), true)
  assertEquals(text.includes("origen: perfil dev@"), true)
})

Deno.test("launch: la siembra no pisa un perfil existente ni se repite", async () => {
  const ports = basePorts()
  const file = `${ports.home}/profiles/dev/profile.json`
  await ports.sessionFileSystem.appendTextFile(file, '{"v":2,"plugins":[{"id":"minimal"}]}\n')
  const seed = () => launch({ ...common, argv: ["--show", "repl"], ports, driver: unreachable })
  assertEquals(await seed(), 0)
  assertEquals(await seed(), 0)
  assertEquals(
    await ports.sessionFileSystem.readTextFile(file),
    '{"v":2,"plugins":[{"id":"minimal"}]}\n',
  )
})

Deno.test("launch: --version no siembra el home", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--version"], ports, driver: unreachable }), 0)
  assertEquals(
    await ports.sessionFileSystem.readTextFile(`${ports.home}/profiles/dev/profile.json`),
    undefined,
  )
})

Deno.test("launch: un home de solo lectura no impide arrancar", async () => {
  const ports = basePorts({
    sessionFileSystem: {
      ...basePorts().sessionFileSystem,
      readTextFile: () => Promise.resolve(undefined),
      ensureDirectory: () => Promise.reject(new Error("read-only")),
    },
  })
  assertEquals(
    await launch({ ...common, argv: ["--show", "repl"], ports, driver: unreachable }),
    0,
  )
  assertEquals(ports.lines.join("\n").includes("composición: minimal"), true)
})

/** Backend de contención falso: aplica los modos y no envuelve. */
function fakeBackend(name = "fake"): SandboxBackend {
  return {
    name,
    probeCommand: () => ({ command: "fake-probe", args: [] }),
    enforcement: (mode) => (mode === "full" ? "none" : "full"),
    denialSignatures: [],
    confine: (spec) => ({ command: spec.command, args: spec.args }),
  }
}

/** Veredicto de un probe que pasó. */
const AVAILABLE_VERDICT: SandboxVerdict = {
  available: true,
  backend: "fake",
  enforcement: { "read-only": "full", "workspace-write": "full", full: "none" },
}

/** Veredicto cerrado con el motivo que publica el host. */
function closedVerdict(reason: string): SandboxVerdict {
  return {
    available: false,
    backend: "none",
    enforcement: { "read-only": "none", "workspace-write": "none", full: "none" },
    reason,
  }
}

Deno.test("launch: --show publica el reporte de contención del modo pedido", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      containment: fakeBackend(),
      containmentVerdict: AVAILABLE_VERDICT,
    }),
    argv: ["--show", "repl", "--execution-mode", "workspace-write"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("contención: workspace-write (full, backend fake)"), true)
  assertEquals(text.includes("no disponible"), false)
})

Deno.test("launch: --show informa por qué el sandbox no está disponible", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({ containmentVerdict: closedVerdict("bwrap is not installed") }),
    argv: ["--show", "repl", "--execution-mode", "workspace-write"],
    ports,
    driver: unreachable,
  })
  // `--show` describe el modo pedido aunque no se pueda montar: el motivo es parte del reporte.
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(
    text.includes("contención: workspace-write no disponible · bwrap is not installed"),
    true,
  )
})

Deno.test("launch: --json incluye el reporte de contención", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({
      containment: fakeBackend(),
      containmentVerdict: AVAILABLE_VERDICT,
    }),
    argv: ["--show", "repl", "--execution-mode", "workspace-write", "--json"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const view = JSON.parse(ports.lines.join("\n"))
  assertEquals(view.containment, {
    mode: "workspace-write",
    available: true,
    enforcement: "full",
    backend: "fake",
  })
})

Deno.test("launch: un modo sin backend falla cerrado con la acción", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["repl", "--execution-mode", "workspace-write"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 1)
  const text = ports.lines.join("\n")
  assertEquals(text.includes('execution mode "workspace-write" is not available'), true)
  assertEquals(text.includes("--execution-mode full"), true)
})

Deno.test("launch: el recorte al techo avisa por diagnostics y --show publica el techo (D324)", async () => {
  const lines: string[] = []
  const diagnostics: string[] = []
  const ports = basePorts({
    output: (line: string) => void lines.push(line),
    diagnostics: (line: string) => void diagnostics.push(line),
  })
  const code = await launch({
    ...common,
    argv: ["--show", "repl", "--max-execution-mode", "workspace-write"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  assertEquals(diagnostics.some((line) => line.includes("techo")), true)
  const text = lines.join("\n")
  assertEquals(text.includes("execution-mode=workspace-write"), true)
  assertEquals(text.includes("max-execution-mode=workspace-write"), true)
})

Deno.test("launch: --execution-mode por encima del techo sale 2 antes de montar (D324)", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: [
      "repl",
      "--execution-mode",
      "full",
      "--max-execution-mode",
      "read-only",
    ],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 2)
})

Deno.test("launch: el motivo del probe viaja al arranque", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    root: rootOptions({ containmentVerdict: closedVerdict("bwrap: no namespaces") }),
    argv: ["repl", "--execution-mode", "workspace-write"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 1)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("bwrap: no namespaces"), true)
  assertEquals(text.includes("--execution-mode full"), true)
})

Deno.test("launch: la fuente de RootOptions puede ser asíncrona", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/quit"]) })
  const code = await launch({
    ...common,
    argv: ["repl"],
    ports,
    root: async () => {
      await Promise.resolve()
      return rootOptions({ containment: fakeBackend(), containmentVerdict: AVAILABLE_VERDICT })
    },
    driver: async (handle) => {
      await handle.start?.()
    },
  })
  assertEquals(code, 0)
  assertEquals(ports.lines.join("\n").includes("Rorqual CLI"), true)
})

Deno.test("launch: --help no resuelve la fuente de RootOptions", async () => {
  let calls = 0
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--help"],
    ports,
    root: () => {
      calls += 1
      return rootOptions()
    },
    driver: unreachable,
  })
  assertEquals(code, 0)
  assertEquals(calls, 0)
})

Deno.test("launch: legacyHomeNotice sale por diagnostics al usar el home y no en --version", async () => {
  const diagnostics: string[] = []
  const ports = basePorts({
    legacyHomeNotice: 'usando el home heredado ~/.rorqual; ejecuta "rorqual migrate-home"',
    diagnostics: (line) => diagnostics.push(line),
  })
  assertEquals(await launch({ ...common, argv: ["--version"], ports, driver: unreachable }), 0)
  assertEquals(diagnostics, [])

  assertEquals(await launch({ ...common, argv: ["--show", "ask"], ports, driver: unreachable }), 0)
  assertEquals(diagnostics.length, 1)
  assertEquals(diagnostics[0].includes("migrate-home"), true)
})

Deno.test("launch: migrate-home ejecuta el puerto sin sembrar el home ni emitir aviso heredado", async () => {
  const diagnostics: string[] = []
  let receivedDryRun: boolean | undefined
  const ports = basePorts({
    legacyHomeNotice: "aviso heredado",
    diagnostics: (line) => diagnostics.push(line),
    migrateHome: ({ dryRun }) => {
      receivedDryRun = dryRun
      return Promise.resolve({
        source: "/home/tester/.rorqual",
        target: {
          config: "/home/tester/.config/rorqual",
          data: "/home/tester/.local/share/rorqual",
          cache: "/home/tester/.cache/rorqual",
          state: "/home/tester/.local/state/rorqual",
          source: "xdg",
        },
        dryRun,
        items: [{
          name: "profiles",
          kind: "directory",
          bucket: "config",
          from: "/home/tester/.rorqual/profiles",
          to: "/home/tester/.config/rorqual/profiles",
        }],
        skipped: ["extra.txt"],
      })
    },
  })

  const code = await launch({
    ...common,
    argv: ["migrate-home", "--dry-run"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  assertEquals(receivedDryRun, true)
  assertEquals(diagnostics, [])
  const out = ports.lines.join("\n")
  assertEquals(out.includes("--dry-run"), true)
  assertEquals(out.includes("/home/tester/.config/rorqual/profiles"), true)
  assertEquals(out.includes("extra.txt"), true)
  assertEquals(
    await ports.sessionFileSystem.readTextFile(`${ports.home}/profiles/dev/profile.json`),
    undefined,
  )
})

Deno.test("launch: migrate-home sin puerto del host falla cerrado", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["migrate-home"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 1)
  assertEquals(ports.lines.join("\n").includes("migrate-home is not available"), true)
})
