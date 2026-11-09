/**
 * Contrato de conformidad de una plataforma.
 *
 * Los mismos puertos se implementan tres veces (Deno, Node y Bun), y la forma de desincronizarse
 * es que uno acepte lo que el otro rechaza. Este módulo fija **lo que el harness puede asumir** y se
 * ejecuta contra la plataforma del runtime en el que corre: cada paquete de plataforma lo registra
 * con el runner de su runtime (`deno task test:platform:deno`, `test:platform:node` y
 * `test:platform:bun`).
 *
 * No prueba la política de las capacidades —eso lo hacen los tests con puertos falsos— sino la
 * frontera: que un archivo ausente llegue como `NotFound` y no como un error sin nombre, que el
 * proceso no herede el entorno, que abortar lo mate, que el servidor informe la dirección real y
 * que su `shutdown` cierre las conexiones en vuelo.
 *
 * `stdin` no se ejercita: leer la entrada de un proceso exige un subproceso, así que queda cubierto
 * por los ejemplos que la usan de verdad y no por este contrato.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "./assert.ts"
import type { ExtensionStoreFactory } from "@rorqual/harness"
import type { LocalFileSystemPort } from "@rorqual/harness"
import type { PathStyle } from "@rorqual/harness"
import type { CommandRunner } from "@rorqual/harness"
import type { McpStdioPort } from "@rorqual/harness"
import type { PlatformCapabilities } from "@rorqual/harness"
import type { ServeAddress, ServeFn } from "@rorqual/harness"
import type { SessionFileSystem } from "@rorqual/harness"

/**
 * Capacidades que este contrato conoce, en el orden de la matriz (M5).
 *
 * Se repiten aquí —en vez de importar `PLATFORM_CAPABILITIES` del harness— porque este módulo corre
 * también bajo `node --test` y `bun:test` sin el loader que resuelve los paquetes del workspace. Un
 * paquete de plataforma no puede depender de código del harness en runtime, y el contrato tampoco.
 * El test `platform-capabilities.test.ts` del harness comprueba que esta lista y la canónica no
 * diverjan.
 */
export const PLATFORM_CONTRACT_CAPABILITIES = [
  "fs",
  "sessions",
  "shell",
  "http",
  "extensions",
  "mcp",
  "sandbox",
] as const

/** Una plataforma lista para ser probada: sus puertos y los ayudantes del runtime. */
export interface ProbePlatform {
  readonly name: string
  readonly pathStyle: PathStyle
  /**
   * Qué capacidades declara la plataforma.
   *
   * El contrato comprueba que coincide con los puertos que entrega: una capacidad declarada
   * disponible exige su puerto, y una no disponible no puede tenerlo. `sandbox` es la primera
   * capacidad opcional y ninguna plataforma la declara todavía.
   */
  readonly capabilities: PlatformCapabilities
  readonly fileSystem: LocalFileSystemPort
  readonly sessionFileSystem: SessionFileSystem
  readonly commandRunner: CommandRunner
  /** Transporte stdio de MCP; `undefined` en una plataforma sin procesos bidireccionales. */
  readonly mcpStdio: McpStdioPort
  readonly serve: ServeFn
  /** Un intérprete POSIX para ejercitar el runner; `undefined` en una plataforma sin él. */
  readonly posixShell: string | undefined
  /** Store de extensiones sobre un directorio temporal; `profiles` es la raíz del ámbito de perfil. */
  createExtensionStore(directory: string, profiles?: string): ExtensionStoreFactory
  createTempDirectory(prefix: string): Promise<string>
  removeDirectory(path: string): Promise<void>
}

/** Registra una prueba en el runtime: `Deno.test`, `node:test` o `bun:test`. */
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
  const test = (name: string, fn: () => void | Promise<void>) =>
    register(name, async () => {
      await fn()
    })

  test("la plataforma declara sus capacidades y las implementa", () => {
    const declared = platform.capabilities
    assertEquals(
      [...Object.keys(declared)].sort(),
      [...PLATFORM_CONTRACT_CAPABILITIES].sort(),
    )
    for (const key of PLATFORM_CONTRACT_CAPABILITIES) {
      assertEquals(typeof declared[key], "boolean")
    }
    // El contrato exige estos puertos, así que la plataforma que lo registra los entrega. `sandbox`
    // no tiene puerto todavía: declararla disponible sería fingir una contención que no existe.
    const implemented: PlatformCapabilities = {
      fs: platform.fileSystem !== undefined,
      sessions: platform.sessionFileSystem !== undefined,
      shell: platform.commandRunner !== undefined,
      http: platform.serve !== undefined,
      extensions: platform.createExtensionStore !== undefined,
      mcp: platform.mcpStdio !== undefined,
      sandbox: false,
    }
    assertEquals(declared, implemented)
  })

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

  test("el filesystem escribe, trunca y crea archivos nuevos", async () => {
    assert(typeof platform.fileSystem.writeFile === "function")
    const directory = await platform.createTempDirectory("rorqual-fs-write-")
    const encode = (text: string) => new TextEncoder().encode(text)
    try {
      await platform.sessionFileSystem.ensureDirectory(directory)
      const path = `${directory}/a.txt`

      await platform.fileSystem.writeFile!(path, encode("hola"))
      assertEquals(new TextDecoder().decode(await platform.fileSystem.readFile(path)), "hola")
      // La escritura es completa: un contenido más corto no deja la cola anterior.
      await platform.fileSystem.writeFile!(path, encode("ab"))
      assertEquals(new TextDecoder().decode(await platform.fileSystem.readFile(path)), "ab")
      assertEquals((await platform.fileSystem.stat(path)).size, 2)
      // La ruta no existía: la escritura la crea (el padre lo creó el contrato de sesiones).
      await platform.fileSystem.writeFile!(`${directory}/b.txt`, encode("nuevo"))
      assertEquals(
        new TextDecoder().decode(await platform.fileSystem.readFile(`${directory}/b.txt`)),
        "nuevo",
      )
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

  test("el puerto MCP escribe y lee por los flujos del proceso", async () => {
    const shell = platform.posixShell
    if (shell === undefined) return
    const directory = await platform.createTempDirectory("rorqual-mcp-")
    try {
      const controller = new AbortController()
      const child = await platform.mcpStdio.spawn({
        command: shell,
        args: ["-c", "cat"],
        cwd: directory,
        env: {},
        signal: controller.signal,
      })
      try {
        await child.write(new TextEncoder().encode("hola\n"))
        let received = ""
        for (let attempt = 0; attempt < 100 && !received.includes("hola"); attempt++) {
          const chunk = await child.read()
          if (chunk === null) break
          received += new TextDecoder().decode(chunk)
        }
        assert(received.includes("hola"))
      } finally {
        child.kill()
        await child.exited
      }
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el puerto MCP mata el proceso al abortar", async () => {
    const shell = platform.posixShell
    if (shell === undefined) return
    const directory = await platform.createTempDirectory("rorqual-mcp-abort-")
    try {
      const controller = new AbortController()
      const child = await platform.mcpStdio.spawn({
        command: shell,
        args: ["-c", "sleep 30"],
        cwd: directory,
        env: {},
        signal: controller.signal,
      })
      controller.abort()
      // El contrato exige que el proceso deje de vivir, no un código concreto: matar por señal no
      // tiene código de salida propio.
      assertEquals(await within(10, child.exited), "settled")
    } finally {
      await platform.removeDirectory(directory)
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

  test("el puerto de sesiones distingue archivos de directorios al listar", async () => {
    const directory = await platform.createTempDirectory("rorqual-list-")
    try {
      const sessions = platform.sessionFileSystem
      await sessions.ensureDirectory(`${directory}/profiles/ana`)
      await sessions.ensureDirectory(`${directory}/profiles/bruno`)
      await sessions.appendTextFile(`${directory}/profiles/ana/profile.json`, "{}")
      assertEquals(await sessions.listFiles(`${directory}/profiles`), [])
      assertEquals(await sessions.listDirectories(`${directory}/profiles`), ["ana", "bruno"])
      // Un directorio ausente es una lista vacía, no un error: el lector de perfiles lo necesita.
      assertEquals(await sessions.listDirectories(`${directory}/ausente`), [])
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el store de extensiones escribe un módulo que el runtime puede importar", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    try {
      const store = platform.createExtensionStore(directory).forSession("session-a")
      const source = moduleSource("first")
      const artifact = await store.writeModule("probe", VERSION_A, source)

      assertEquals(artifact.version, VERSION_A)
      assert(artifact.path.length > 0, "the artifact needs a readable path")
      // La invalidación es por path (D113): Bun reutiliza el módulo si solo cambia el query string.
      assert(!artifact.url.includes("?"), "the URL must not carry a cache-busting query string")
      assertEquals(await store.readModule("probe", VERSION_A), source)
      assertEquals(await store.readModule("probe", VERSION_B), undefined)

      // La URL que devuelve el store es la que el loader importa: un módulo ESM real.
      const module = await import(artifact.url) as { readonly value?: unknown }
      assertEquals(module.value, "first")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("dos versiones del mismo componente producen URLs distintas e importables", async () => {
    const directory = await platform.createTempDirectory("rorqual-versions-")
    try {
      const store = platform.createExtensionStore(directory).forSession("session-a")
      const first = await store.writeModule("probe", VERSION_A, moduleSource("first"))
      const second = await store.writeModule("probe", VERSION_B, moduleSource("second"))

      assert(first.url !== second.url, "a new version must change the URL")
      assertEquals((await import(first.url) as { readonly value?: unknown }).value, "first")
      assertEquals((await import(second.url) as { readonly value?: unknown }).value, "second")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("la misma versión no se duplica ni se pisa", async () => {
    const directory = await platform.createTempDirectory("rorqual-idempotent-")
    try {
      const store = platform.createExtensionStore(directory).forSession("session-a")
      const source = moduleSource("first")
      const first = await store.writeModule("probe", VERSION_A, source)
      const again = await store.writeModule("probe", VERSION_A, source)

      assertEquals(again.url, first.url)
      assertEquals(again.path, first.path)
      // El hash identifica el contenido: reescribir la versión con otro cuerpo es un error.
      await assertRejects(() => store.writeModule("probe", VERSION_A, moduleSource("other")))
      assertEquals(await store.readModule("probe", VERSION_A), source)
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el store rechaza ids y versiones que podrían escapar del directorio", async () => {
    const directory = await platform.createTempDirectory("rorqual-traversal-")
    try {
      const store = platform.createExtensionStore(directory).forSession("session-a")
      for (const id of ["", "../x", "A", "with/slash", "probe\n"]) {
        await assertRejects(() => store.writeModule(id, VERSION_A, moduleSource("x")))
      }
      for (const version of ["", "xyz", "0123", "../0123456789ab"]) {
        await assertRejects(() => store.writeModule("probe", version, moduleSource("x")))
      }
      await assertRejects(() => {
        platform.createExtensionStore(directory).forSession("../session")
        return Promise.resolve()
      })
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("removeModule y removeAll retiran los artefactos", async () => {
    const directory = await platform.createTempDirectory("rorqual-remove-")
    try {
      const factory = platform.createExtensionStore(directory)
      const store = factory.forSession("session-a")
      await store.writeModule("probe", VERSION_A, moduleSource("first"))
      await store.appendIndex('{"type":"install","id":"probe"}')

      await store.removeModule("probe")
      assertEquals(await store.readModule("probe", VERSION_A), undefined)
      // Borrar un componente ausente es idempotente, no un error.
      await store.removeModule("probe")

      await store.removeAll()
      assertEquals(await store.readIndex(), undefined)
      assertEquals(await factory.listSessions(), [])
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el store de perfiles escribe bajo su raíz y no en la de sesiones", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    const profiles = await platform.createTempDirectory("rorqual-profiles-")
    try {
      const factory = platform.createExtensionStore(directory, profiles)
      const store = factory.forProfile("ana")
      const artifact = await store.writeModule("probe", VERSION_A, moduleSource("profile"))
      assert(
        artifact.path.includes("ana"),
        "the profile artifact must live under the profile name",
      )
      assertEquals(await store.readModule("probe", VERSION_A), moduleSource("profile"))
      assertEquals(
        await factory.forSession("session-a").readModule("probe", VERSION_A),
        undefined,
        "the session scope must not see the profile artifact",
      )
      await factory.forProfile("ana").removeAll()
      assertEquals(await store.readIndex(), undefined)
    } finally {
      await platform.removeDirectory(profiles)
      await platform.removeDirectory(directory)
    }
  })

  test("el store de perfiles archiva la declaración por generación", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    const profiles = await platform.createTempDirectory("rorqual-profiles-")
    try {
      const factory = platform.createExtensionStore(directory, profiles)
      const sessions = platform.sessionFileSystem
      const declaration = '{"v":1,"composition":"capabilities"}'
      await sessions.ensureDirectory(`${profiles}/ana`)
      await sessions.appendTextFile(`${profiles}/ana/profile.json`, declaration)

      await factory.archiveDeclaration("ana", VERSION_A)
      assertEquals(
        await sessions.readTextFile(`${profiles}/ana/declarations/${VERSION_A}.json`),
        declaration,
      )
      // Content-addressed: repetir la misma generación no pisa ni duplica.
      await factory.archiveDeclaration("ana", VERSION_A)
      assertEquals(
        await sessions.readTextFile(`${profiles}/ana/declarations/${VERSION_A}.json`),
        declaration,
      )

      // Un perfil sin declaración y un hash inválido fallan cerrado.
      await assertRejects(() => factory.archiveDeclaration("missing", VERSION_A))
      await assertRejects(() => factory.archiveDeclaration("ana", "not-a-hash"))
    } finally {
      await platform.removeDirectory(profiles)
      await platform.removeDirectory(directory)
    }
  })

  test("el store de perfiles registra aprobaciones durables", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    const profiles = await platform.createTempDirectory("rorqual-profiles-")
    try {
      const factory = platform.createExtensionStore(directory, profiles)
      const approval = {
        id: "probe",
        version: VERSION_A,
        scope: "profile" as const,
        at: "2026-01-01T00:00:00.000Z",
      }
      await factory.recordProfileApproval("ana", approval)
      await factory.recordProfileApproval("ana", approval)

      const text = await platform.sessionFileSystem.readTextFile(
        `${profiles}/ana/extensions/approvals.jsonl`,
      )
      const lines = (text ?? "").trim().split("\n")
      assertEquals(lines.length, 2)
      assertEquals(JSON.parse(lines[0]!), { type: "approval", ...approval })
      // Un hash que no tiene forma de versión y un nombre inválido fallan cerrado.
      await assertRejects(() =>
        factory.recordProfileApproval("ana", { ...approval, version: "no-hash" })
      )
      await assertRejects(() => factory.recordProfileApproval("Ana", approval))
    } finally {
      await platform.removeDirectory(profiles)
      await platform.removeDirectory(directory)
    }
  })

  test("el store de perfiles escribe el descriptor del artefacto", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    const profiles = await platform.createTempDirectory("rorqual-profiles-")
    try {
      const factory = platform.createExtensionStore(directory, profiles)
      const descriptor = {
        id: "probe",
        version: "1.0.0",
        format: "source" as const,
        harness: ">=0.1.0 <0.2.0",
        bundleHash: VERSION_A,
        provenance: { kind: "authored" as const },
      }
      await factory.writeProfileDescriptor("ana", descriptor)
      const text = await platform.sessionFileSystem.readTextFile(
        `${profiles}/ana/extensions/meta/probe.json`,
      )
      assertEquals(JSON.parse(text!), descriptor)
      await assertRejects(() =>
        factory.writeProfileDescriptor("ana", { ...descriptor, bundleHash: "no-hash" })
      )
      await assertRejects(() => factory.writeProfileDescriptor("Ana", descriptor))
    } finally {
      await platform.removeDirectory(profiles)
      await platform.removeDirectory(directory)
    }
  })

  test("el store archiva y lee el conjunto de una generación", async () => {
    const directory = await platform.createTempDirectory("rorqual-extensions-")
    const profiles = await platform.createTempDirectory("rorqual-profiles-")
    try {
      const factory = platform.createExtensionStore(directory, profiles)
      const hash = "a".repeat(16)
      const snapshot = {
        declaration: "d".repeat(64),
        entries: [{
          id: "probe",
          version: VERSION_A,
          scope: "profile" as const,
          intent: { inject: ["tools"], provide: [] },
        }],
      }
      await factory.archiveGenerationEntries("ana", hash, snapshot)
      assertEquals(await factory.readGenerationEntries("ana", hash), snapshot)
      assertEquals(await factory.readGenerationEntries("ana", "b".repeat(16)), undefined)
      await assertRejects(() => factory.archiveGenerationEntries("ana", "no-hash", snapshot))
      await assertRejects(() => factory.archiveGenerationEntries("Ana", hash, snapshot))
      await assertRejects(() => factory.readGenerationEntries("Ana", hash))
    } finally {
      await platform.removeDirectory(profiles)
      await platform.removeDirectory(directory)
    }
  })

  test("forProfile sin raíz de perfiles y con un nombre inválido falla cerrado", () => {
    const factory = platform.createExtensionStore(".rorqual/extensions")
    assertThrows(() => factory.forProfile("ana"), "TypeError")
    const withProfiles = platform.createExtensionStore(".rorqual/extensions", ".rorqual/profiles")
    assertThrows(() => withProfiles.forProfile("../escape"), "TypeError")
    assertThrows(() => withProfiles.forProfile("Ana"), "TypeError")
  })

  test("el índice append-only se lee en orden y por sesión", async () => {
    const directory = await platform.createTempDirectory("rorqual-index-")
    try {
      const factory = platform.createExtensionStore(directory)
      const first = factory.forSession("session-a")
      const second = factory.forSession("session-b")
      assertEquals(await first.readIndex(), undefined)
      await first.appendIndex('{"type":"install","id":"one"}')
      await first.appendIndex('{"type":"remove","id":"one"}')
      await second.appendIndex('{"type":"install","id":"two"}')

      assertEquals(
        await first.readIndex(),
        '{"type":"install","id":"one"}\n{"type":"remove","id":"one"}\n',
      )
      assertEquals(await second.readIndex(), '{"type":"install","id":"two"}\n')
      assertEquals(await factory.listSessions(), ["session-a", "session-b"])
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("la escritura es atómica: no deja temporales y el contenido llega completo", async () => {
    const directory = await platform.createTempDirectory("rorqual-atomic-")
    try {
      const store = platform.createExtensionStore(directory).forSession("session-a")
      const source = moduleSource("first")
      const artifact = await store.writeModule("probe", VERSION_A, source)

      assertEquals(await store.readModule("probe", VERSION_A), source)
      // El temporal se renombra; en el directorio de la versión solo queda `mod.js`.
      assertEquals(await platform.fileSystem.readDir(parentDirectory(artifact.path)), ["mod.js"])
    } finally {
      await platform.removeDirectory(directory)
    }
  })
}

/** Versiones con forma de hash: el store no calcula el hash, solo valida su forma. */
const VERSION_A = "0123456789abcdef"
const VERSION_B = "fedcba9876543210"

/** Módulo ESM mínimo que el runtime puede importar. */
function moduleSource(value: string): string {
  return `export const value = ${JSON.stringify(value)}\n`
}

/** Directorio de un archivo, con el separador que use la plataforma. */
function parentDirectory(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")))
}
