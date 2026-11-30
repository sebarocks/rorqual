/**
 * Comportamiento propio de la plataforma Node que el contrato compartido no puede expresar.
 *
 * La traducción de `code` a `name` es la pieza que hace portable la frontera; el entorno y la
 * semántica de rutas se comprueban aquí, no en el contrato, porque son del host.
 */
import { test } from "node:test"
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assert, assertEquals } from "../../../tools/platform-contract/assert.ts"
import {
  nodeCredentialFileSystem,
  nodeEnvironment,
  nodeFileSystem,
  nodePathStyle,
  nodeServe,
  nodeTerminal,
  translateSystemError,
} from "../mod.ts"

test("translateSystemError traduce los códigos POSIX y conserva la causa", () => {
  const cases: Readonly<Record<string, string>> = {
    ENOENT: "NotFound",
    ENOTDIR: "NotADirectory",
    EACCES: "PermissionDenied",
    EPERM: "PermissionDenied",
    ELOOP: "FilesystemLoop",
  }
  for (const [code, name] of Object.entries(cases)) {
    const original = Object.assign(new Error(code), { code })
    const translated = translateSystemError(original) as Error
    assertEquals(translated.name, name)
    assert(translated.cause === original, `${code} should keep the original as cause`)
  }

  const unknown = Object.assign(new Error("unknown"), { code: "EWHATEVER" })
  assert(translateSystemError(unknown) === unknown, "an unknown code should pass through")
})

test("nodeEnvironment entrega el entorno del proceso", () => {
  process.env.RORQUAL_PLATFORM_TEST = "node"
  try {
    assertEquals(nodeEnvironment().RORQUAL_PLATFORM_TEST, "node")
  } finally {
    delete process.env.RORQUAL_PLATFORM_TEST
  }
})

test("nodeTerminal solo entrega hechos allowlisted y saneados", () => {
  const facts = nodeTerminal.facts(["os", "arch", "shell", "PATH", "HOME", "TERM"])
  assertEquals(facts.os, process.platform)
  assertEquals(facts.arch, process.arch)
  assertEquals("PATH" in facts, false)
  assertEquals("HOME" in facts, false)
  assertEquals(typeof nodeTerminal.interactive, "boolean")
  for (const value of Object.values(facts)) {
    assertEquals(value.includes("\n"), false)
    assert(value.length <= 120, "a fact must be clipped")
  }
})

test("nodePathStyle sigue a process.platform", () => {
  assertEquals(nodePathStyle, process.platform === "win32" ? "win32" : "posix")
})

test("nodeFileSystem traduce un EACCES real a PermissionDenied", async () => {
  if (process.platform === "win32" || process.getuid?.() === 0) return
  const directory = await mkdtemp(join(tmpdir(), "rorqual-node-"))
  const file = join(directory, "secret")
  await writeFile(file, "secret")
  await chmod(file, 0o000)
  try {
    const error = await nodeFileSystem.readFile(file).then(
      () => undefined,
      (failure: unknown) => failure,
    )
    assertEquals((error as Error | undefined)?.name, "PermissionDenied")
  } finally {
    await chmod(file, 0o600)
    await rm(directory, { recursive: true, force: true })
  }
})

test("nodeCredentialFileSystem crea el secreto con 0600 y lo publica atómicamente", async () => {
  if (process.platform === "win32") return
  const directory = await mkdtemp(join(tmpdir(), "rorqual-credentials-"))
  const file = join(directory, "credentials.json")
  try {
    await nodeCredentialFileSystem.writePrivateFile(file, '{"fake":"uno"}')
    const first = await stat(file)
    assertEquals(first.mode & 0o777, 0o600)
    assertEquals(await nodeCredentialFileSystem.readTextFile(file), '{"fake":"uno"}')

    await nodeCredentialFileSystem.writePrivateFile(file, '{"fake":"dos"}')
    const second = await stat(file)
    assertEquals(second.mode & 0o777, 0o600)
    assertEquals(await nodeCredentialFileSystem.readTextFile(file), '{"fake":"dos"}')
    assertEquals(
      (await readdir(directory)).filter((name) => name.includes(".tmp-")).length,
      0,
    )

    await nodeCredentialFileSystem.remove(file)
    assertEquals(await nodeCredentialFileSystem.readTextFile(file), undefined)
    await nodeCredentialFileSystem.remove(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("nodeServe absorbe el cierre de un stream del cliente", async () => {
  const server = new AbortController()
  const addresses: Array<{ hostname: string; port: number }> = []
  const handle = nodeServe({
    hostname: "127.0.0.1",
    port: 0,
    signal: server.signal,
    onListen: (address) => addresses.push(address as { hostname: string; port: number }),
  }, (request) => {
    if (new URL(request.url).pathname !== "/stream") {
      return Promise.resolve(new Response("ok"))
    }
    // Un cuerpo que entrega un trozo y no cierra: el cliente corta a medias y `pipeline` rechaza
    // con `ERR_STREAM_PREMATURE_CLOSE`. El servidor debe seguir vivo.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: hola\n\n"))
      },
    })
    return Promise.resolve(
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    )
  })
  try {
    await waitFor(() => addresses.length === 1)
    const base = `http://127.0.0.1:${addresses[0]!.port}`
    const client = new AbortController()
    const response = await fetch(`${base}/stream`, { signal: client.signal })
    const reader = response.body!.getReader()
    await reader.read()
    client.abort()
    await reader.cancel().catch(() => undefined)
    // Sin el manejo del rechazo, el proceso de Node caería aquí.
    await new Promise((resolve) => setTimeout(resolve, 100))
    const again = await fetch(`${base}/health`)
    assertEquals(again.status, 200)
    assertEquals(await again.text(), "ok")
  } finally {
    server.abort()
    await handle.shutdown()
  }
})

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("timed out waiting for the server to listen")
}
