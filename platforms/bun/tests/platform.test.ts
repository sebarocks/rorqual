/**
 * Comportamiento propio de la plataforma Bun que el contrato compartido no puede expresar.
 *
 * Bun comparte `fs`, sesiones y DNS con Node; lo que cambia es el proceso, el servidor, la entrada
 * y el entorno. Aquí se fija lo que el contrato no ve: que `Bun.serve` informe la dirección antes
 * de devolver el handle y que el entorno del proceso llegue al puerto.
 */
import { test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertEquals } from "../../../tools/platform-contract/assert.ts"
import { bunEnvironment, bunMcpStdio, bunPathStyle, bunServe, bunTerminal } from "../mod.ts"

test("bunPathStyle sigue a process.platform", () => {
  assertEquals(bunPathStyle, process.platform === "win32" ? "win32" : "posix")
})

test("bunEnvironment entrega el entorno del proceso", () => {
  process.env.RORQUAL_PLATFORM_TEST = "bun"
  try {
    assertEquals(bunEnvironment().RORQUAL_PLATFORM_TEST, "bun")
  } finally {
    delete process.env.RORQUAL_PLATFORM_TEST
  }
})

test("bunTerminal solo entrega hechos allowlisted y saneados", () => {
  const facts = bunTerminal.facts(["os", "arch", "shell", "PATH", "HOME", "TERM"])
  assertEquals(facts.os, process.platform)
  assertEquals(facts.arch, process.arch)
  assertEquals("PATH" in facts, false)
  assertEquals("HOME" in facts, false)
  assertEquals(typeof bunTerminal.interactive, "boolean")
  for (const value of Object.values(facts)) {
    assertEquals(value.includes("\n"), false)
    assertEquals(value.length <= 120, true)
  }
})

test("bunServe avisa la dirección antes de devolver el handle", async () => {
  let address: { hostname: string; port: number } | undefined
  const server = bunServe({
    hostname: "127.0.0.1",
    port: 0,
    onListen: (value) => {
      address = value
    },
  }, () => new Response("ok"))
  try {
    assertEquals(address?.hostname, "127.0.0.1")
    assertEquals(typeof address?.port, "number")
    const response = await fetch(`http://127.0.0.1:${address!.port}/`)
    assertEquals(await response.text(), "ok")
  } finally {
    await server.shutdown()
  }
})

test("bunTerminal.ask lee líneas sucesivas sin bloquear la entrada", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rorqual-bun-stdin-"))
  const script = join(directory, "ask.ts")
  const moduleUrl = new URL("../mod.ts", import.meta.url).href
  const tsconfig = new URL("../../../tools/bun/tsconfig.json", import.meta.url).pathname
  await writeFile(
    script,
    `import { bunTerminal } from ${JSON.stringify(moduleUrl)}
const signal = new AbortController().signal
const lines = []
for (let index = 0; index < 3; index++) lines.push(await bunTerminal.ask("", signal))
console.log(JSON.stringify(lines))
`,
  )
  try {
    const child = Bun.spawn([process.execPath, "run", "--tsconfig-override", tsconfig, script], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    })
    // Tres líneas en un solo trozo: la primera pregunta no debe perder las siguientes.
    child.stdin.write("uno\ndos\ntres\n")
    await child.stdin.end()
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    assertEquals(code, 0, stderr)
    assertEquals(stdout.trim(), '["uno","dos","tres"]')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("bunMcpStdio asienta exited aunque un nieto cierre stdout después del padre", async () => {
  if (process.platform === "win32") return
  const directory = await mkdtemp(join(tmpdir(), "rorqual-bun-mcp-race-"))
  try {
    const controller = new AbortController()
    const child = await bunMcpStdio.spawn({
      command: "/bin/sh",
      // Simula dash en Ubuntu: un nieto retiene stdout unos milisegundos tras morir el padre.
      args: ["-c", "(trap '' TERM; sleep 0.05) & cat"],
      cwd: directory,
      env: {},
      signal: controller.signal,
    })
    try {
      await child.write(new TextEncoder().encode("hola\n"))
      const chunk = await child.read()
      assertEquals(new TextDecoder().decode(chunk ?? new Uint8Array()).includes("hola"), true)
    } finally {
      child.kill()
      const outcome = await Promise.race([
        child.exited.then(() => "settled"),
        new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 2_000)),
      ])
      assertEquals(outcome, "settled")
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
