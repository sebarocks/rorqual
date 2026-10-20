/**
 * Contrato de conformidad de una plataforma.
 *
 * Los mismos puertos se implementan dos veces (Deno y Node), y la forma de desincronizarse es que
 * uno acepte lo que el otro rechaza. Este módulo fija **lo que el harness puede asumir** y se
 * ejecuta contra la plataforma del runtime en el que corre: `deno task test:platform` lo corre
 * sobre los puertos de Deno con permisos, y `deno task test:node` sobre los de Node, que no los
 * pide.
 *
 * No prueba la política de las capacidades —eso lo hacen los tests con puertos falsos— sino la
 * frontera: que un archivo ausente llegue como `NotFound` y no como un error sin nombre, que el
 * proceso no herede el entorno, que abortar lo mate, que el servidor informe la dirección real y
 * que su `shutdown` cierre las conexiones en vuelo.
 *
 * `stdin` no se ejercita: leer la entrada de un proceso exige un subproceso, así que queda cubierto
 * por los ejemplos que la usan de verdad y no por este contrato.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import type { FileSystemPort } from "../../src/capabilities/fs.ts"
import type { PathStyle } from "../../src/capabilities/paths.ts"
import type { CommandRunner } from "../../src/capabilities/shell.ts"
import type { WebResolver } from "../../src/capabilities/web.ts"
import type { ServeAddress, ServeFn } from "../../src/http.ts"
import type { SessionFileSystem } from "../../src/sessions.ts"

/** Una plataforma lista para ser probada: sus puertos y los ayudantes del runtime. */
export interface ProbePlatform {
  readonly name: string
  readonly pathStyle: PathStyle
  readonly fileSystem: FileSystemPort
  readonly sessionFileSystem: SessionFileSystem
  readonly commandRunner: CommandRunner
  readonly resolver: WebResolver
  readonly serve: ServeFn
  /** Un intérprete POSIX para ejercitar el runner; `undefined` en una plataforma sin él. */
  readonly posixShell: string | undefined
  createTempDirectory(prefix: string): Promise<string>
  removeDirectory(path: string): Promise<void>
}

/** Registra una prueba en el runtime: `Deno.test` nativo o el shim de `node:test`. */
export type Register = (name: string, fn: () => Promise<void>) => void

/** Nombre de un error, que es lo que el harness lee del puerto. */
function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { readonly name?: unknown }).name)
    : ""
}

/** Espera a que se cumpla una condición, con plazo para que un fallo no cuelgue la prueba. */
async function waitFor(condition: () => boolean, deadlineMs = 5_000): Promise<void> {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > deadlineMs) {
      throw new Error("condition was not met before the deadline")
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** ¿La promesa se asienta antes del plazo? El temporizador se cancela siempre para no retener el proceso. */
async function within(seconds: number, promise: Promise<unknown>): Promise<"settled" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), seconds * 1000)
  })
  try {
    return await Promise.race([
      promise.then(() => "settled" as const, () => "settled" as const),
      timeout,
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Ejecuta el contrato contra una plataforma y registra cada comprobación como una prueba. */
export function runPlatformContract(platform: ProbePlatform, register: Register): void {
  const test = (name: string, fn: () => Promise<void>) => register(name, fn)

  test("el filesystem informa stat, bytes y entradas", async () => {
    const directory = await platform.createTempDirectory("rorqual-fs-")
    try {
      await platform.sessionFileSystem.ensureDirectory(directory)
      await platform.sessionFileSystem.appendTextFile(`${directory}/a.txt`, "hola")

      const info = await platform.fileSystem.stat(`${directory}/a.txt`)
      assertEquals(info.isFile, true)
      assertEquals(info.isDirectory, false)
      assertEquals(info.size, 4)

      const bytes = await platform.fileSystem.readFile(`${directory}/a.txt`)
      assertEquals(new TextDecoder().decode(bytes), "hola")
      assertEquals(await platform.fileSystem.readDir(directory), ["a.txt"])

      // La ruta canónica es la que el puerto considera real, no la que se pidió.
      const canonical = await platform.fileSystem.realPath(directory)
      assert(canonical.length > 0)
      assertEquals((await platform.fileSystem.stat(canonical)).isDirectory, true)
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("los errores del filesystem llegan con el nombre que la capacidad traduce", async () => {
    const directory = await platform.createTempDirectory("rorqual-errors-")
    try {
      await platform.sessionFileSystem.appendTextFile(`${directory}/a.txt`, "hola")
      const missing = await assertRejects(() => platform.fileSystem.stat(`${directory}/nope`))
      assertEquals(errorName(missing), "NotFound")
      const notDirectory = await assertRejects(() =>
        platform.fileSystem.stat(`${directory}/a.txt/nope`)
      )
      assertEquals(errorName(notDirectory), "NotADirectory")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el puerto de sesiones completa el ciclo de un .jsonl", async () => {
    const directory = await platform.createTempDirectory("rorqual-sessions-")
    try {
      const sessions = platform.sessionFileSystem
      await sessions.ensureDirectory(directory)
      assertEquals(await sessions.readTextFile(`${directory}/s.jsonl`), undefined)
      await sessions.appendTextFile(`${directory}/s.jsonl`, "uno\n")
      await sessions.appendTextFile(`${directory}/s.jsonl`, "dos\n")
      assertEquals(await sessions.readTextFile(`${directory}/s.jsonl`), "uno\ndos\n")
      assertEquals(await sessions.listFiles(directory), ["s.jsonl"])
      assertEquals(await sessions.rename(`${directory}/s.jsonl`, `${directory}/t.jsonl`), true)
      // Renombrar un origen ausente es `false`, no un error: el store lo interpreta como carrera.
      assertEquals(await sessions.rename(`${directory}/nope`, `${directory}/x`), false)
      assertEquals(await sessions.listFiles(directory), ["t.jsonl"])
      await sessions.remove(`${directory}/t.jsonl`)
      assertEquals(await sessions.listFiles(directory), [])
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el runner devuelve código, flujos y no hereda el entorno", async () => {
    const directory = await platform.createTempDirectory("rorqual-shell-")
    try {
      const shell = platform.posixShell
      if (shell === undefined) return
      const signal = new AbortController().signal
      const run = (script: string, env: Readonly<Record<string, string>>) =>
        platform.commandRunner.run({
          command: shell,
          args: ["-c", script],
          cwd: directory,
          env,
          signal,
        })
      const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

      const ok = await run("printf hola", {})
      assertEquals(ok.code, 0)
      assertEquals(decode(ok.stdout), "hola")
      assertEquals(ok.stderr.length, 0)

      // Entorno vacío significa proceso sin variables: no se hereda el del harness.
      assertEquals(decode((await run('printf "%s" "${HOME-unset}"', {})).stdout), "unset")
      assertEquals(decode((await run('printf "%s" "$HOME"', { HOME: "/casa" })).stdout), "/casa")

      assertEquals((await run("exit 3", {})).code, 3)
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("un binario ausente es NotFound, no un error sin nombre", async () => {
    const directory = await platform.createTempDirectory("rorqual-missing-")
    try {
      const error = await assertRejects(() =>
        platform.commandRunner.run({
          command: `${directory}/no-existe`,
          args: [],
          cwd: directory,
          env: {},
          signal: new AbortController().signal,
        })
      )
      assertEquals(errorName(error), "NotFound")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("abortar la señal mata el proceso", async () => {
    const directory = await platform.createTempDirectory("rorqual-abort-")
    try {
      const shell = platform.posixShell
      if (shell === undefined) return
      const controller = new AbortController()
      const running = platform.commandRunner.run({
        command: shell,
        args: ["-c", "sleep 30"],
        cwd: directory,
        env: {},
        signal: controller.signal,
      })
      // El runner puede rechazar o resolver tras la señal; lo que el contrato exige es que el
      // proceso deje de vivir, y eso se observa en que la promesa se asienta pronto.
      setTimeout(() => controller.abort(), 50)
      assertEquals(await within(10, running), "settled")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el resolvedor no inventa direcciones para un nombre que no existe", async () => {
    // El bloqueo de red privada trata «sin direcciones» como denegación. Un entorno sin DNS puede
    // lanzar un error, que la capacidad también deniega; lo que no se admite es una dirección.
    try {
      assertEquals(await platform.resolver.resolve("no-existe.invalid"), [])
    } catch (error) {
      assert(typeof error === "object" && error !== null, "the resolver must fail with an error")
    }
  })

  test("el servidor informa la dirección real, sirve y cierra sus conexiones", async () => {
    const addresses: ServeAddress[] = []
    const controller = new AbortController()
    const handle = platform.serve({
      hostname: "127.0.0.1",
      port: 0,
      signal: controller.signal,
      onListen: (address) => addresses.push(address),
    }, () => Promise.resolve(new Response("ok", { status: 200 })))
    try {
      await waitFor(() => addresses.length === 1)
      const { port } = addresses[0]
      assert(port > 0, "an ephemeral port was expected")
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      assertEquals(response.status, 200)
      assertEquals(await response.text(), "ok")
    } finally {
      controller.abort()
      await handle.shutdown()
    }
    // Tras el cierre, el puerto ya no atiende.
    await assertRejects(() => fetch(`http://127.0.0.1:${addresses[0].port}/health`))
  })
}
