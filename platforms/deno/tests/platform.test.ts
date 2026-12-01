/**
 * Comportamiento propio de la plataforma Deno que el contrato compartido no puede expresar.
 *
 * El contrato fija la frontera común; aquí quedan las cosas que solo tienen sentido con el host
 * de Deno: su semántica de rutas, su entorno y el bind síncrono de `Deno.serve`.
 */
import { assert, assertEquals } from "../../../tools/platform-contract/assert.ts"
import {
  denoCredentialFileSystem,
  denoEnvironment,
  denoPathStyle,
  denoServe,
  denoTerminal,
} from "../mod.ts"

Deno.test("denoPathStyle sigue al sistema operativo", () => {
  assertEquals(denoPathStyle, Deno.build.os === "windows" ? "win32" : "posix")
})

Deno.test("denoEnvironment entrega el entorno del proceso", () => {
  Deno.env.set("RORQUAL_PLATFORM_TEST", "deno")
  try {
    assertEquals(denoEnvironment().RORQUAL_PLATFORM_TEST, "deno")
  } finally {
    Deno.env.delete("RORQUAL_PLATFORM_TEST")
  }
})

Deno.test("denoTerminal solo entrega hechos allowlisted y saneados", () => {
  const facts = denoTerminal.facts(["os", "arch", "shell", "PATH", "HOME", "TERM"])
  assertEquals(facts.os, Deno.build.os)
  assertEquals(facts.arch, Deno.build.arch)
  assertEquals("PATH" in facts, false)
  assertEquals("HOME" in facts, false)
  assertEquals(typeof denoTerminal.interactive, "boolean")
  for (const value of Object.values(facts)) {
    assertEquals(value.includes("\n"), false)
    assert(value.length <= 120, "a fact must be clipped")
  }
})

Deno.test("denoServe falla de forma síncrona si el puerto está ocupado", async () => {
  const bound = Promise.withResolvers<{ hostname: string; port: number }>()
  const first = denoServe({
    hostname: "127.0.0.1",
    port: 0,
    signal: new AbortController().signal,
    onListen: (address) => bound.resolve(address),
  }, () => Promise.resolve(new Response("ok")))
  try {
    const address = await bound.promise
    let threw = false
    try {
      denoServe({
        hostname: "127.0.0.1",
        port: address.port,
        signal: new AbortController().signal,
        onListen: () => {},
      }, () => Promise.resolve(new Response("occupied")))
    } catch {
      threw = true
    }
    assert(threw, "denoServe should throw synchronously when the port is taken")
  } finally {
    await first.shutdown()
  }
})

Deno.test("denoCredentialFileSystem crea el secreto con 0600 y lo publica atómicamente", async () => {
  if (Deno.build.os === "windows") return
  const directory = await Deno.makeTempDir({ prefix: "rorqual-credentials-" })
  const path = `${directory}/credentials.json`
  try {
    await denoCredentialFileSystem.writePrivateFile(path, '{"fake":"uno"}')
    const first = await Deno.stat(path)
    assertEquals((first.mode ?? 0) & 0o777, 0o600)
    assertEquals(await denoCredentialFileSystem.readTextFile(path), '{"fake":"uno"}')

    // Reemplazar no relaja el modo: el temporal nace 0600 y el `rename` conserva sus permisos.
    await denoCredentialFileSystem.writePrivateFile(path, '{"fake":"dos"}')
    const second = await Deno.stat(path)
    assertEquals((second.mode ?? 0) & 0o777, 0o600)
    assertEquals(await denoCredentialFileSystem.readTextFile(path), '{"fake":"dos"}')
    const leftovers: string[] = []
    for await (const entry of Deno.readDir(directory)) leftovers.push(entry.name)
    assertEquals(leftovers.filter((name) => name.endsWith(".tmp")).length, 0)

    await denoCredentialFileSystem.remove(path)
    assertEquals(await denoCredentialFileSystem.readTextFile(path), undefined)
    await denoCredentialFileSystem.remove(path)
  } finally {
    await Deno.remove(directory, { recursive: true }).catch(() => undefined)
  }
})

Deno.test("denoTerminal.ask lee líneas sucesivas sin bloquear la entrada", async () => {
  const directory = await Deno.makeTempDir({ prefix: "rorqual-deno-stdin-" })
  const script = `${directory}/ask.ts`
  const moduleUrl = new URL("../mod.ts", import.meta.url).href
  await Deno.writeTextFile(
    script,
    `import { denoTerminal } from ${JSON.stringify(moduleUrl)}
const signal = new AbortController().signal
const lines = []
for (let index = 0; index < 3; index++) lines.push(await denoTerminal.ask("", signal))
console.log(JSON.stringify(lines))
`,
  )
  try {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", "--allow-env", script],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn()
    const writer = child.stdin.getWriter()
    // Tres líneas en un solo trozo: la primera pregunta no debe perder las siguientes.
    await writer.write(new TextEncoder().encode("uno\ndos\ntres\n"))
    await writer.close()
    const output = await child.output()
    const stderr = new TextDecoder().decode(output.stderr)
    assertEquals(output.code, 0, stderr)
    assertEquals(new TextDecoder().decode(output.stdout).trim(), '["uno","dos","tres"]')
  } finally {
    await Deno.remove(directory, { recursive: true })
  }
})
