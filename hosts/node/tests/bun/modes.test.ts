/** Contrato de modos y e2e del arnés de Bun (M15.2). */
import { test } from "bun:test"
import { assert, assertEquals } from "../../../../tools/platform-contract/assert.ts"
import { compose, launch, type LaunchLayout, parse } from "@rorqual/launcher"
import { runModesContract } from "../../../../tools/platform-contract/modes.ts"
import { bwrapBackend, readBwrapVerdict } from "@rorqual/sandbox"
import {
  bunRootOptions,
  createBunHarness,
  nodeMxcRunnerCommand,
  resolveNodeMxcExec,
  VERSION,
} from "../../mod-bun.ts"

const baseHarness = createBunHarness({ output: () => {} })
runModesContract({ host: "bun", harness: baseHarness }, test)

test("bun: serve e2e real en loopback", async () => {
  const harness = createBunHarness({ output: () => {} })
  const directory = await tempDirectory()
  const parsed = parse([
    "serve",
    "--anonymous",
    "--port",
    "0",
    "--sessions",
    `${directory}/sessions`,
  ], harness.modes)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(harness.modes, parsed.selection, harness.ports, bunRootOptions())
  const address = await waitForAddress(handle.ctx.http)
  const response = await fetch(`http://${address.hostname}:${address.port}/health`)
  assertEquals(response.status, 200)
  await handle.stop()
})

test("bun: repl monta con stdin guionizado y sale", async () => {
  const lines: string[] = []
  const harness = createBunHarness({ output: (line) => void lines.push(line) })
  const directory = await tempDirectory()
  const parsed = parse(["repl", "--sessions", `${directory}/sessions`], harness.modes)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const ports = {
    ...harness.ports,
    stdin: () =>
      (async function* () {
        yield "/quit"
      })(),
  }
  const handle = await compose(harness.modes, parsed.selection, ports, bunRootOptions())
  await handle.start?.()
  assert(lines.some((line) => line.includes("Rorqual CLI")), "the CLI must start")
  await handle.stop()
})

test("bun: las sesiones caen en el home y --local las deja en el workspace", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { rm } = await import("node:fs/promises")
  try {
    const harness = createBunHarness({ home, workspace, output: () => {} })
    const countSessions = async (argv: readonly string[]): Promise<number> => {
      const parsed = parse(argv, harness.modes)
      if (parsed.kind !== "selection") throw new Error("expected selection")
      const ports = {
        ...harness.ports,
        stdin: () =>
          (async function* () {
            yield "/new"
            yield "/quit"
          })(),
      }
      const handle = await compose(harness.modes, parsed.selection, ports, bunRootOptions())
      await handle.start?.()
      await handle.stop()
      const directory = argv.includes("--local")
        ? `${workspace}/.rorqual/sessions`
        : `${home}/sessions`
      return (await harness.ports.sessionFileSystem.listFiles(directory)).length
    }
    assertEquals(await countSessions(["repl"]), 1)
    assertEquals(await countSessions(["repl", "--local"]), 1)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bun: un perfil con la composición rica monta fs, aprobación y extensiones", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { mkdir, rm, writeFile } = await import("node:fs/promises")
  const { join } = await import("node:path")
  try {
    await mkdir(join(home, "profiles", "rich"), { recursive: true })
    await writeFile(
      join(home, "profiles", "rich", "profile.json"),
      JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }], mode: "repl" }),
    )
    const harness = createBunHarness({ home, workspace, output: () => {} })
    const code = await launch({
      host: harness.name,
      argv: ["repl", "--profile", "rich"],
      version: VERSION,
      ports: {
        ...harness.ports,
        stdin: () =>
          (async function* () {
            yield "/new"
            yield "/quit"
          })(),
      },
      root: (layout) => {
        const root = bunRootOptions({ layout })
        return { ...root, providerAdmin: undefined }
      },
      registry: harness.modes,
      driver: harness.driver,
      ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
    })
    assertEquals(code, 0)
    const sessions = await harness.ports.sessionFileSystem.listFiles(join(home, "sessions"))
    assertEquals(sessions.length, 1)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bun: un perfil creator monta el despliegue y la autoría", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { mkdir, rm, writeFile } = await import("node:fs/promises")
  const { join } = await import("node:path")
  try {
    await mkdir(join(home, "profiles", "creator"), { recursive: true })
    await writeFile(
      join(home, "profiles", "creator", "profile.json"),
      JSON.stringify({ v: 2, plugins: [{ id: "creator" }], mode: "repl" }),
    )
    const harness = createBunHarness({ home, workspace, output: () => {} })
    const code = await launch({
      host: harness.name,
      argv: ["repl", "--profile", "creator"],
      version: VERSION,
      ports: {
        ...harness.ports,
        stdin: () =>
          (async function* () {
            yield "/new"
            yield "/quit"
          })(),
      },
      root: (layout) => {
        const root = bunRootOptions({ layout })
        return { ...root, providerAdmin: undefined }
      },
      registry: harness.modes,
      driver: harness.driver,
      ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
    })
    // La composición es del producto, no del perfil: si no estuviera registrada el arranque
    // fallaría con `unknown composition` y el código sería distinto.
    assertEquals(code, 0)
    const sessions = await harness.ports.sessionFileSystem.listFiles(join(home, "sessions"))
    assertEquals(sessions.length, 1)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

async function waitForAddress(
  carrier: { readonly facts: { readonly host: string; readonly port: number } },
): Promise<{ readonly hostname: string; readonly port: number }> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const address = { hostname: carrier.facts.host, port: carrier.facts.port }
    if (address.port !== 0) return address
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("the server never listened")
}

async function tempDirectory(): Promise<string> {
  const { mkdtemp } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  return await mkdtemp(join(tmpdir(), "rorqual-bun-"))
}

test("bun: bunRootOptions publica el backend y el veredicto de contención", () => {
  const verdict = readBwrapVerdict({ code: 0 })
  const backend = bwrapBackend({ verdict })
  const options = bunRootOptions({ layout: testLayout(), containment: { verdict, backend } })
  assertEquals(options.containment, backend)
  assertEquals(options.containmentVerdict, verdict)
  // Sin probe no hay backend: el store falla cerrado para `workspace-write`.
  const plain = bunRootOptions({ layout: testLayout() })
  assertEquals(plain.containment, undefined)
  assertEquals(plain.containmentVerdict, undefined)
})

test("bun: capabilities monta shell con la allowlist del despliegue", () => {
  const options = bunRootOptions({ layout: testLayout() })
  const capabilities = options.sessionCompositions?.find((entry) => entry.name === "capabilities")
  if (capabilities === undefined) throw new Error("capabilities must be registered with a layout")
  assertEquals(capabilities.kinds?.includes("shell"), true)
  const list = capabilities.build({}).map((node) => node.component)
  assert(
    list.some((component) => component.provide?.includes("shell")),
    "the deployment must mount the shell capability",
  )
  assert(
    list.some((component) => component.provide?.includes("fs")),
    "the deployment must mount the fs capability",
  )

  // A2UI: la composición que usa el modo `web-a2ui` por defecto (D293). Si el arnés no la
  // registra, el perfil `a2ui` cae al árbol mínimo y el cliente se queda sin `render_ui`.
  const a2ui = options.sessionCompositions?.find((entry) => entry.name === "a2ui")
  if (a2ui === undefined) throw new Error("a2ui must be registered with a layout")
  const a2uiIds = a2ui.build({}).map((node) => node.id)
  assert(a2uiIds.includes("render-ui"))
  assert(a2uiIds.indexOf("render-ui") < a2uiIds.indexOf("agent"))
})

test("bun: bunRootOptions monta el almacén de reglas persistentes", () => {
  const options = bunRootOptions({ layout: testLayout() })
  assert(options.approvalRules !== undefined, "approvalRules must be mounted with a layout")
})

test("bun: XDG por defecto, adopción de ~/.rorqual heredado y migrate-home e2e", async () => {
  const { mkdir, readFile, rm, writeFile } = await import("node:fs/promises")
  const { join } = await import("node:path")
  const root = await tempDirectory()
  const workspace = await tempDirectory()
  const environment = { HOME: root }
  try {
    const fresh = createBunHarness({
      workspace,
      environment,
      output: () => {},
      diagnostics: () => {},
    })
    assertEquals(fresh.ports.homeRoots?.source, "xdg")
    assertEquals(fresh.ports.homeRoots?.config, join(root, ".config", "rorqual"))
    assertEquals(fresh.ports.homeRoots?.data, join(root, ".local", "share", "rorqual"))
    assertEquals(fresh.ports.legacyHomeNotice, undefined)

    const legacy = join(root, ".rorqual")
    await mkdir(join(legacy, "profiles", "custom"), { recursive: true })
    await mkdir(join(legacy, "sessions"), { recursive: true })
    await writeFile(
      join(legacy, "profiles", "custom", "profile.json"),
      JSON.stringify({ v: 2, plugins: [{ id: "minimal" }], mode: "repl" }),
    )
    await writeFile(join(legacy, "credentials.json"), '{"v":1,"credentials":{}}\n')
    await writeFile(join(legacy, "sessions", "s1.jsonl"), '{"type":"meta"}\n')

    const diag: string[] = []
    const adopted = createBunHarness({
      workspace,
      environment,
      output: () => {},
      diagnostics: (line) => void diag.push(line),
    })
    assertEquals(adopted.ports.homeRoots?.source, "legacy")
    assert(adopted.ports.legacyHomeNotice?.includes("migrate-home") === true)

    assertEquals(
      await launch({
        host: adopted.name,
        argv: ["--show", "repl"],
        version: VERSION,
        ports: adopted.ports,
        root: (layout) => bunRootOptions({ layout }),
        registry: adopted.modes,
        driver: adopted.driver,
        ...(adopted.profiles === undefined ? {} : { profiles: adopted.profiles }),
      }),
      0,
    )
    assert(diag.some((line) => line.includes("migrate-home")))

    assertEquals(
      await launch({
        host: adopted.name,
        argv: ["migrate-home"],
        version: VERSION,
        ports: adopted.ports,
        root: (layout) => bunRootOptions({ layout }),
        registry: adopted.modes,
        driver: adopted.driver,
      }),
      0,
    )
    assertEquals(
      await readFile(join(root, ".config", "rorqual", "credentials.json"), "utf8"),
      '{"v":1,"credentials":{}}\n',
    )
    assertEquals(
      await readFile(join(root, ".local", "share", "rorqual", "sessions", "s1.jsonl"), "utf8"),
      '{"type":"meta"}\n',
    )

    const after = createBunHarness({
      workspace,
      environment,
      output: () => {},
      diagnostics: () => {},
    })
    assertEquals(after.ports.homeRoots?.source, "xdg")
    assertEquals(after.ports.legacyHomeNotice, undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bun: nodeMxcRunnerCommand('bun') apunta a mxc-runner existente", async () => {
  const { stat } = await import("node:fs/promises")
  const cmd = nodeMxcRunnerCommand("bun")
  assert(cmd.command.length > 0)
  assertEquals(cmd.args[0], "run")
  const target = cmd.args[cmd.args.length - 1]
  assert(target.endsWith("mxc-runner.ts") || target.endsWith("mxc-runner.js"))
  const info = await stat(target)
  assertEquals(info.isFile(), true)
})

test("bun: resolveNodeMxcExec prioriza override explícito y resuelve bin/<arch>/wxc-exec.exe", async () => {
  const { mkdir, rm, writeFile } = await import("node:fs/promises")
  assertEquals(
    resolveNodeMxcExec({ explicit: "C:\\custom\\wxc-exec.exe" }),
    "C:\\custom\\wxc-exec.exe",
  )
  const temp = await tempDirectory()
  try {
    const binDir = `${temp}/bin/arm64`
    await mkdir(binDir, { recursive: true })
    await writeFile(`${binDir}/wxc-exec.exe`, "stub")
    assertEquals(
      resolveNodeMxcExec({ arch: "arm64", sdkRoot: temp }),
      `${binDir}/wxc-exec.exe`,
    )
    assertEquals(
      resolveNodeMxcExec({ arch: "x64", sdkRoot: temp }),
      undefined,
    )
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

function testLayout(): LaunchLayout {
  const home = "/tmp/rorqual-home-test"
  return {
    home,
    local: false,
    verbose: false,
    workspace: "/tmp/rorqual-workspace-test",
    sessions: `${home}/sessions`,
    extensions: `${home}/extensions`,
    rules: `${home}/rules`,
    profiles: `${home}/profiles`,
  }
}
