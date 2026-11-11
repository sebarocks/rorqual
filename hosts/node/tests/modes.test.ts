/** Contrato de modos y e2e del arnés de Node (M15.2). */
import { test } from "node:test"
import { assert, assertEquals } from "../../../tools/platform-contract/assert.ts"
import { compose, launch, type LaunchLayout, parse } from "@rorqual/launcher"
import { runModesContract } from "../../../tools/platform-contract/modes.ts"
import { createNodeHarness, rootOptions, VERSION } from "../mod.ts"

runModesContract({ host: "node", harness: createNodeHarness({ output: () => {} }) }, test)

test("node: serve e2e real en loopback", async () => {
  const harness = createNodeHarness({ output: () => {} })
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
  const handle = await compose(harness.modes, parsed.selection, harness.ports, rootOptions())
  const address = await waitForAddress(handle.ctx.httpServer)
  const response = await fetch(`http://${address.hostname}:${address.port}/health`)
  assertEquals(response.status, 200)
  await handle.stop()
})

test("node: repl monta con stdin guionizado y sale", async () => {
  const lines: string[] = []
  const harness = createNodeHarness({ output: (line) => void lines.push(line) })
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
  const handle = await compose(harness.modes, parsed.selection, ports, rootOptions())
  await handle.start?.()
  assert(lines.some((line) => line.includes("Rorqual CLI")), "the CLI must start")
  await handle.stop()
})

test("node: las sesiones caen en el home y --local las deja en el workspace", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { rm } = await import("node:fs/promises")
  try {
    const harness = createNodeHarness({ home, workspace, output: () => {} })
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
    await rm(home, { recursive: true, force: true })
    await rm(workspace, { recursive: true, force: true })
  }
})

test("node: un perfil con la composición rica monta fs, aprobación y extensiones", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { mkdir, rm, writeFile } = await import("node:fs/promises")
  const { join } = await import("node:path")
  try {
    await mkdir(join(home, "profiles", "rich"), { recursive: true })
    await writeFile(
      join(home, "profiles", "rich", "profile.json"),
      JSON.stringify({ v: 1, composition: "capabilities", mode: "repl" }),
    )
    const harness = createNodeHarness({ home, workspace, output: () => {} })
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
      root: (layout) => rootOptions({ layout }),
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

test("node: un perfil creator monta el despliegue y la autoría", async () => {
  const home = await tempDirectory()
  const workspace = await tempDirectory()
  const { mkdir, rm, writeFile } = await import("node:fs/promises")
  const { join } = await import("node:path")
  try {
    await mkdir(join(home, "profiles", "creator"), { recursive: true })
    await writeFile(
      join(home, "profiles", "creator", "profile.json"),
      JSON.stringify({ v: 1, composition: "creator", mode: "repl" }),
    )
    const harness = createNodeHarness({ home, workspace, output: () => {} })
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
      root: (layout) => rootOptions({ layout }),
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

test("node: serve --ui sirve el cliente y la API en puertos distintos", async () => {
  const lines: string[] = []
  const harness = createNodeHarness({ output: (line) => void lines.push(line) })
  const directory = await tempDirectory()
  const parsed = parse([
    "serve",
    "--anonymous",
    "--port",
    "0",
    "--ui",
    "--ui-port",
    "0",
    "--sessions",
    `${directory}/sessions`,
  ], harness.modes)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(harness.modes, parsed.selection, harness.ports, rootOptions())
  const api = await waitForAddress(handle.ctx.httpServer)
  const ui = await waitForLine(lines, "Rorqual UI on ")
  assertEquals((await fetch(`http://${api.hostname}:${api.port}/health`)).status, 200)
  const response = await fetch(`${ui}/`)
  assertEquals(response.status, 200)
  assert((await response.text()).includes("<html"), "the UI must serve the client shell")
  await handle.stop()
})

async function waitForLine(lines: readonly string[], prefix: string): Promise<string> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const line = lines.find((candidate) => candidate.startsWith(prefix))
    if (line !== undefined) return line.slice(prefix.length)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`no line starting with "${prefix}"`)
}

async function waitForAddress(
  server: { address(): { readonly hostname: string; readonly port: number } | undefined },
): Promise<{ readonly hostname: string; readonly port: number }> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const address = server.address()
    if (address !== undefined) return address
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("the server never listened")
}

async function tempDirectory(): Promise<string> {
  const { mkdtemp } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  return await mkdtemp(join(tmpdir(), "rorqual-node-"))
}

test("node: capabilities monta shell con la allowlist del despliegue", () => {
  const options = rootOptions({ layout: testLayout() })
  const capabilities = options.sessionCompositions?.find((entry) => entry.name === "capabilities")
  if (capabilities === undefined) throw new Error("capabilities must be registered with a layout")
  assertEquals(capabilities.kinds?.includes("shell"), true)
  const tree = capabilities.build({})
  const list = Array.isArray(tree) ? tree : [tree]
  assert(
    list.some((component) => component.provide?.includes("shell")),
    "the deployment must mount the shell capability",
  )
  assert(
    list.some((component) => component.provide?.includes("fs")),
    "the deployment must mount the fs capability",
  )
})

test("node: rootOptions monta el almacén de reglas persistentes", () => {
  const options = rootOptions({ layout: testLayout() })
  assert(options.approvalRules !== undefined, "approvalRules must be mounted with a layout")
})

function testLayout(): LaunchLayout {
  const home = "/tmp/rorqual-home-test"
  return {
    home,
    local: false,
    workspace: "/tmp/rorqual-workspace-test",
    sessions: `${home}/sessions`,
    extensions: `${home}/extensions`,
    rules: `${home}/rules`,
    profiles: `${home}/profiles`,
  }
}
