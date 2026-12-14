/** Contrato de modos y e2e del arnés de Deno (M15.2). */
import { assert, assertEquals } from "@std/assert"
import { compose, launch, type LaunchLayout, parse, resolveLayout } from "@rorqual/launcher"
import { runModesContract } from "../../../tools/platform-contract/modes.ts"
import { bwrapBackend, readBwrapVerdict } from "@rorqual/sandbox"
import {
  createDenoHarness,
  denoMxcRunnerCommand,
  resolveDenoMxcExec,
  rootOptions,
  VERSION,
} from "../mod.ts"

const baseHarness = createDenoHarness({ output: () => {} })
runModesContract({ host: "deno", harness: baseHarness }, (name, fn) => Deno.test(name, fn))

Deno.test("deno: serve e2e real en loopback", async () => {
  const lines: string[] = []
  const harness = createDenoHarness({ output: (line) => lines.push(line) })
  const directory = await Deno.makeTempDir({ prefix: "rorqual-deno-" })
  const parsed = parse([
    "serve",
    "--anonymous",
    "--port",
    "0",
    "--sessions",
    `${directory}/sessions`,
  ], harness.modes)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(
    harness.modes,
    parsed.selection,
    harness.ports,
    rootOptions(),
  )
  const address = await waitForAddress(handle.ctx.http)
  const response = await fetch(`http://${address.hostname}:${address.port}/health`)
  assertEquals(response.status, 200)
  await handle.stop()
})

Deno.test("deno: repl monta con stdin guionizado y sale", async () => {
  const lines: string[] = []
  const harness = createDenoHarness({ output: (line) => lines.push(line) })
  const directory = await Deno.makeTempDir({ prefix: "rorqual-deno-repl-" })
  const parsed = parse(["repl", "--sessions", `${directory}/sessions`], harness.modes)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const ports = {
    ...harness.ports,
    stdin: () =>
      (async function* () {
        yield "/quit"
      })(),
  }
  const handle = await compose(harness.modes, parsed.selection, ports, rootOptions())
  await handle.start?.()
  assertEquals(lines.some((line) => line.includes("Rorqual CLI")), true)
  await handle.stop()
})

Deno.test("deno: las sesiones caen en el home y --local las deja en el workspace", async () => {
  const home = await Deno.makeTempDir({ prefix: "rorqual-home-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-ws-" })
  try {
    const harness = createDenoHarness({ home, workspace, output: () => {} })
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
      const handle = await compose(harness.modes, parsed.selection, ports, rootOptions())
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
    await Deno.remove(home, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
  }
})

Deno.test("deno: un perfil con la composición rica monta fs, aprobación y extensiones", async () => {
  const home = await Deno.makeTempDir({ prefix: "rorqual-home-rich-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-ws-rich-" })
  try {
    await Deno.mkdir(`${home}/profiles/rich`, { recursive: true })
    await Deno.writeTextFile(
      `${home}/profiles/rich/profile.json`,
      JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }], mode: "repl" }),
    )
    const harness = createDenoHarness({ home, workspace, output: () => {} })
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
        const root = rootOptions({ layout })
        return { ...root, providerAdmin: undefined }
      },
      registry: harness.modes,
      driver: harness.driver,
      ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
    })
    assertEquals(code, 0)
    assertEquals((await harness.ports.sessionFileSystem.listFiles(`${home}/sessions`)).length, 1)
  } finally {
    await Deno.remove(home, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
  }
})

Deno.test("deno: un perfil creator monta el despliegue y la autoría", async () => {
  const home = await Deno.makeTempDir({ prefix: "rorqual-home-creator-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-ws-creator-" })
  try {
    await Deno.mkdir(`${home}/profiles/creator`, { recursive: true })
    await Deno.writeTextFile(
      `${home}/profiles/creator/profile.json`,
      JSON.stringify({ v: 2, plugins: [{ id: "creator" }], mode: "repl" }),
    )
    const harness = createDenoHarness({ home, workspace, output: () => {} })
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
        const root = rootOptions({ layout })
        return { ...root, providerAdmin: undefined }
      },
      registry: harness.modes,
      driver: harness.driver,
      ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
    })
    // La composición es del producto, no del perfil: si no estuviera registrada el arranque
    // fallaría con `unknown composition` y el código sería distinto.
    assertEquals(code, 0)
    assertEquals((await harness.ports.sessionFileSystem.listFiles(`${home}/sessions`)).length, 1)
  } finally {
    await Deno.remove(home, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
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

Deno.test("deno: capabilities monta shell con la allowlist del despliegue", () => {
  const options = rootOptions({ layout: testLayout() })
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

Deno.test("deno: rootOptions publica el backend y el veredicto de contención", () => {
  const verdict = readBwrapVerdict({ code: 0 })
  const backend = bwrapBackend({ verdict })
  const options = rootOptions({ layout: testLayout(), containment: { verdict, backend } })
  assertEquals(options.containment, backend)
  assertEquals(options.containmentVerdict, verdict)
  // Sin probe no hay backend: el store falla cerrado para `workspace-write`.
  const plain = rootOptions({ layout: testLayout() })
  assertEquals(plain.containment, undefined)
  assertEquals(plain.containmentVerdict, undefined)
})

Deno.test("deno: las reglas persistentes caen en el home y --local las deja en el workspace", async () => {
  const home = await Deno.makeTempDir({ prefix: "rorqual-rules-home-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-rules-ws-" })
  try {
    const harness = createDenoHarness({ home, workspace, output: () => {} })
    const optionsFor = (argv: readonly string[]) => {
      const parsed = parse(argv, harness.modes)
      if (parsed.kind !== "selection") throw new Error("expected selection")
      const layout = resolveLayout(parsed.selection, harness.ports)
      return { layout, options: rootOptions({ layout }) }
    }

    const homeRun = optionsFor(["repl"])
    assertEquals(homeRun.layout.rules, `${home}/rules`)
    const homeRules = homeRun.options.approvalRules
    if (homeRules === undefined) throw new Error("the home layout must mount approval rules")
    const homeRule = await homeRules.add({
      kind: "shell",
      tool: "run_command",
      inputDigest: "a".repeat(64),
      decision: "allow",
    })
    assertEquals((await homeRules.list()).map((rule) => rule.id), [homeRule.id])
    assert((await Deno.readTextFile(`${home}/rules/rules.jsonl`)).includes(homeRule.id))

    const localRun = optionsFor(["repl", "--local"])
    assertEquals(localRun.layout.rules, `${workspace}/.rorqual/rules`)
    const localRules = localRun.options.approvalRules
    if (localRules === undefined) throw new Error("the local layout must mount approval rules")
    const localRule = await localRules.add({
      kind: "shell",
      tool: "run_command",
      inputDigest: "b".repeat(64),
      decision: "allow",
    })
    assert(
      (await Deno.readTextFile(`${workspace}/.rorqual/rules/rules.jsonl`))
        .includes(localRule.id),
    )
  } finally {
    await Deno.remove(home, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
  }
})

Deno.test("deno: XDG por defecto, adopción de ~/.rorqual heredado y migrate-home e2e", async () => {
  const root = await Deno.makeTempDir({ prefix: "rorqual-xdg-deno-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-xdg-ws-" })
  const environment = { HOME: root }
  try {
    // 1. Instalación nueva sin ~/.rorqual: usa XDG y siembra perfiles en ~/.config/rorqual.
    const freshOut: string[] = []
    const freshDiag: string[] = []
    const fresh = createDenoHarness({
      workspace,
      environment,
      output: (line) => freshOut.push(line),
      diagnostics: (line) => freshDiag.push(line),
    })
    assertEquals(fresh.ports.homeRoots?.source, "xdg")
    assertEquals(fresh.ports.homeRoots?.config, `${root}/.config/rorqual`)
    assertEquals(fresh.ports.homeRoots?.data, `${root}/.local/share/rorqual`)
    assertEquals(fresh.ports.legacyHomeNotice, undefined)

    // 2. Entorno heredado con ~/.rorqual poblado: se adopta con aviso y migra explícitamente.
    const legacy = `${root}/.rorqual`
    await Deno.mkdir(`${legacy}/profiles/custom`, { recursive: true })
    await Deno.mkdir(`${legacy}/sessions`, { recursive: true })
    await Deno.writeTextFile(
      `${legacy}/profiles/custom/profile.json`,
      JSON.stringify({ v: 2, plugins: [{ id: "minimal" }], mode: "repl" }),
    )
    await Deno.writeTextFile(`${legacy}/credentials.json`, '{"v":1,"credentials":{}}\n')
    await Deno.writeTextFile(`${legacy}/sessions/s1.jsonl`, '{"type":"meta"}\n')

    const diag: string[] = []
    const out: string[] = []
    const adopted = createDenoHarness({
      workspace,
      environment,
      output: (line) => out.push(line),
      diagnostics: (line) => diag.push(line),
    })
    assertEquals(adopted.ports.homeRoots?.source, "legacy")
    assert(adopted.ports.legacyHomeNotice?.includes("migrate-home"))

    const showCode = await launch({
      host: adopted.name,
      argv: ["--show", "repl"],
      version: VERSION,
      ports: adopted.ports,
      root: (layout) => rootOptions({ layout }),
      registry: adopted.modes,
      driver: adopted.driver,
      ...(adopted.profiles === undefined ? {} : { profiles: adopted.profiles }),
    })
    assertEquals(showCode, 0)
    assert(diag.some((line) => line.includes("migrate-home")))

    const dryCode = await launch({
      host: adopted.name,
      argv: ["migrate-home", "--dry-run"],
      version: VERSION,
      ports: adopted.ports,
      root: (layout) => rootOptions({ layout }),
      registry: adopted.modes,
      driver: adopted.driver,
    })
    assertEquals(dryCode, 0)
    assert(out.some((line) => line.includes("--dry-run")))

    const migrateCode = await launch({
      host: adopted.name,
      argv: ["migrate-home"],
      version: VERSION,
      ports: adopted.ports,
      root: (layout) => rootOptions({ layout }),
      registry: adopted.modes,
      driver: adopted.driver,
    })
    assertEquals(migrateCode, 0)
    assertEquals(
      await Deno.readTextFile(`${root}/.config/rorqual/credentials.json`),
      '{"v":1,"credentials":{}}\n',
    )
    assertEquals(
      await Deno.readTextFile(`${root}/.local/share/rorqual/sessions/s1.jsonl`),
      '{"type":"meta"}\n',
    )
    // El origen heredado no se borra.
    assertEquals(
      await Deno.readTextFile(`${legacy}/credentials.json`),
      '{"v":1,"credentials":{}}\n',
    )

    // 3. Después de migrar, un nuevo arnés entra directo en XDG sin aviso y repetir falla cerrado.
    const after = createDenoHarness({
      workspace,
      environment,
      output: () => {},
      diagnostics: () => {},
    })
    assertEquals(after.ports.homeRoots?.source, "xdg")
    assertEquals(after.ports.legacyHomeNotice, undefined)
    const repeatCode = await launch({
      host: after.name,
      argv: ["migrate-home"],
      version: VERSION,
      ports: after.ports,
      root: (layout) => rootOptions({ layout }),
      registry: after.modes,
      driver: after.driver,
    })
    assertEquals(repeatCode, 1)
  } finally {
    await Deno.remove(root, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
  }
})

Deno.test("deno: denoMxcRunnerCommand apunta a mxc-runner.ts con permisos mínimos", async () => {
  const cmd = denoMxcRunnerCommand("C:\\tools\\wxc-exec.exe")
  assertEquals(cmd.command, Deno.execPath())
  assertEquals(cmd.args.includes("--allow-run=C:\\tools\\wxc-exec.exe"), true)
  const target = cmd.args[cmd.args.length - 1]
  assertEquals(target.endsWith("/mxc-runner.ts"), true)
  const info = await Deno.stat(new URL(target))
  assertEquals(info.isFile, true)
})

Deno.test("deno: resolveDenoMxcExec prioriza override explícito y resuelve bin/<arch>/wxc-exec.exe en @microsoft/mxc-sdk", async () => {
  assertEquals(
    await resolveDenoMxcExec({ explicit: "C:\\custom\\wxc-exec.exe" }),
    "C:\\custom\\wxc-exec.exe",
  )
  const temp = await Deno.makeTempDir({ prefix: "rorqual-mxc-resolve-" })
  try {
    const older = `${temp}/npm/registry.npmjs.org/@microsoft/mxc-sdk/1.0.0/bin/x64`
    const newer = `${temp}/npm/registry.npmjs.org/@microsoft/mxc-sdk/1.2.0/bin/x64`
    await Deno.mkdir(older, { recursive: true })
    await Deno.mkdir(newer, { recursive: true })
    await Deno.writeTextFile(`${older}/wxc-exec.exe`, "old")
    await Deno.writeTextFile(`${newer}/wxc-exec.exe`, "new")

    const fromRoot = await resolveDenoMxcExec({
      arch: "x86_64",
      sdkRoots: [`${temp}/npm/registry.npmjs.org/@microsoft/mxc-sdk/1.2.0`],
    })
    assertEquals(fromRoot, `${newer}/wxc-exec.exe`)

    const fromCache = await resolveDenoMxcExec({
      arch: "x86_64",
      cwd: temp,
      env: { DENO_DIR: temp },
    })
    assertEquals(fromCache, `${newer}/wxc-exec.exe`)

    const missing = await resolveDenoMxcExec({
      arch: "aarch64",
      sdkRoots: [`${temp}/npm/registry.npmjs.org/@microsoft/mxc-sdk/1.2.0`],
    })
    assertEquals(missing, undefined)
  } finally {
    await Deno.remove(temp, { recursive: true })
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
