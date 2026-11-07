/** Contrato de modos y e2e del arnés de Node (M15.2). */
import { test } from "node:test"
import { assert, assertEquals } from "../../../tools/platform-contract/assert.ts"
import { compose, parse } from "@rorqual/launcher"
import { runModesContract } from "../../../tools/platform-contract/modes.ts"
import { createNodeHarness, rootOptions } from "../mod.ts"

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
