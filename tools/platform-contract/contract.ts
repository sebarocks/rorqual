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
  /**
   * Store de extensiones; `home` es la raíz del harness. El store deriva `profiles/` y
   * `extensions/objects/`; sin home `forProfile` falla cerrado.
   */
  createExtensionStore(home?: string): ExtensionStoreFactory
  createTempDirectory(prefix: string): Promise<string>
  removeDirectory(path: string): Promise<void>
  /**
   * Cambia el modo POSIX de un archivo y lo lee de vuelta.
   *
   * Solo las pruebas de la publicación atómica los usan: el modo es una garantía del puerto local
   * en POSIX (D241) y en Windows no existe, así que allí no se ejercita.
   */
  chmod?(path: string, mode: number): Promise<void>
  modeOf?(path: string): Promise<number | undefined>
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

  test("el filesystem publica de forma atómica y no pisa una creación", async () => {
    assert(typeof platform.fileSystem.writeFileAtomic === "function")
    const directory = await platform.createTempDirectory("rorqual-fs-write-")
    const encode = (text: string) => new TextEncoder().encode(text)
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
    try {
      await platform.sessionFileSystem.ensureDirectory(directory)
      const path = `${directory}/a.txt`

      // La creación no pisa: el primer creador gana y el segundo ve el conflicto (D241).
      assertEquals(
        await platform.fileSystem.writeFileAtomic!(path, encode("hola"), { replace: false }),
        "created",
      )
      assertEquals(decode(await platform.fileSystem.readFile(path)), "hola")
      const raced = await assertRejects(() =>
        platform.fileSystem.writeFileAtomic!(path, encode("otra"), { replace: false })
      )
      assertEquals(errorName(raced), "AlreadyExists")
      assertEquals(decode(await platform.fileSystem.readFile(path)), "hola")

      // El reemplazo es completo: un contenido más corto no deja la cola anterior.
      assertEquals(
        await platform.fileSystem.writeFileAtomic!(path, encode("ab"), { replace: true }),
        "replaced",
      )
      assertEquals(decode(await platform.fileSystem.readFile(path)), "ab")
      assertEquals((await platform.fileSystem.stat(path)).size, 2)
      assertEquals(await platform.fileSystem.readDir(directory), ["a.txt"])

      // Un padre inexistente es un fallo del contrato, no algo que el puerto invente.
      const missingParent = await assertRejects(() =>
        platform.fileSystem.writeFileAtomic!(`${directory}/nope/b.txt`, encode("x"), {
          replace: false,
        })
      )
      assertEquals(errorName(missingParent), "NotFound")
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("un temporal no se publica si el reemplazo falla", async () => {
    assert(typeof platform.fileSystem.writeFileAtomic === "function")
    const directory = await platform.createTempDirectory("rorqual-fs-atomic-")
    try {
      // `rename` de un archivo sobre un directorio no vacío (ni siquiera vacío) no reemplaza: el
      // temporal se escribe entero y se descarta, y el destino no cambia.
      await platform.sessionFileSystem.ensureDirectory(`${directory}/target`)
      await assertRejects(() =>
        platform.fileSystem.writeFileAtomic!(`${directory}/target`, new Uint8Array([1]), {
          replace: true,
        })
      )
      assertEquals(await platform.fileSystem.readDir(directory), ["target"])
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("la lectura acotada no supera el tope y corta con TooLarge", async () => {
    const directory = await platform.createTempDirectory("rorqual-fs-read-")
    try {
      await platform.sessionFileSystem.appendTextFile(`${directory}/big.txt`, "1234567890")
      const error = await assertRejects(() =>
        platform.fileSystem.readFile(`${directory}/big.txt`, 4)
      )
      assertEquals(errorName(error), "TooLarge")
      // Sin tope se lee entero: el límite lo pone la capacidad, no el contrato del puerto.
      assertEquals(
        new TextDecoder().decode(await platform.fileSystem.readFile(`${directory}/big.txt`)),
        "1234567890",
      )
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el reemplazo atómico conserva el modo POSIX", async () => {
    if (platform.pathStyle === "win32") return
    if (platform.chmod === undefined || platform.modeOf === undefined) return
    const directory = await platform.createTempDirectory("rorqual-fs-mode-")
    try {
      await platform.sessionFileSystem.appendTextFile(`${directory}/a.txt`, "hola")
      await platform.chmod(`${directory}/a.txt`, 0o600)
      await platform.fileSystem.writeFileAtomic!(
        `${directory}/a.txt`,
        new TextEncoder().encode("ab"),
        { replace: true },
      )
      const mode = (await platform.modeOf(`${directory}/a.txt`)) ?? 0
      assertEquals(mode & 0o777, 0o600)
    } finally {
      await platform.removeDirectory(directory)
    }
  })

  test("el filesystem crea directorios, mueve, enlaza y borra", async () => {
    assert(typeof platform.fileSystem.makeDir === "function")
    assert(typeof platform.fileSystem.rename === "function")
    assert(typeof platform.fileSystem.remove === "function")
    const directory = await platform.createTempDirectory("rorqual-fs-mutate-")
    const encode = (text: string) => new TextEncoder().encode(text)
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
    try {
      await platform.sessionFileSystem.ensureDirectory(directory)
      const nested = `${directory}/a/b`
      await platform.fileSystem.makeDir!(nested, { recursive: true })
      assert((await platform.fileSystem.stat(nested)).isDirectory)

      await platform.fileSystem.writeFileAtomic!(`${nested}/one.txt`, encode("x"), {
        replace: false,
      })
      await platform.fileSystem.rename!(`${nested}/one.txt`, `${nested}/two.txt`)
      assertEquals(await platform.fileSystem.readDir(nested), ["two.txt"])

      // Un enlace simbólico a un directorio exige privilegio en Windows (P44): el contrato lo
      // ejercita solo donde el host lo permite.
      if (platform.pathStyle !== "win32" && platform.fileSystem.symlink !== undefined) {
        await platform.fileSystem.symlink!(`${nested}/two.txt`, `${nested}/link.txt`)
        assertEquals(decode(await platform.fileSystem.readFile(`${nested}/link.txt`)), "x")
        await platform.fileSystem.remove!(`${nested}/link.txt`)
      }

      await platform.fileSystem.remove!(`${nested}/two.txt`)
      await platform.fileSystem.remove!(nested)
      await platform.fileSystem.remove!(`${directory}/a`)
      assertEquals(await platform.fileSystem.readDir(directory), [])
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
        // `; true` impide que bash optimice el último comando con `exec`, forzando un nieto que
        // hereda los pipes igual que dash en Ubuntu.
        args: ["-c", "sleep 30; true"],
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
        // Dejar salida sin leer en stdout antes de matar no puede colgar `exited` esperando EOF
        // de un iterador pausado (regresión observada en Bun/Node sobre `child.once("close")`).
        await child.write(new TextEncoder().encode("pendiente\n"))
        await new Promise((resolve) => setTimeout(resolve, 20))
      } finally {
        child.kill()
        assertEquals(await within(3, child.exited), "settled")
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

  test("el store global materializa un árbol que el runtime puede importar", async () => {
    const home = await platform.createTempDirectory("rorqual-artifacts-")
    try {
      const factory = platform.createExtensionStore(home)
      const tree = artifactTree(moduleSource("first"))
      const object = await factory.objects.putTree(tree, TREE_A)

      assertEquals(object.hash, TREE_A)
      assert(object.path.length > 0, "the artifact needs a readable path")
      assertEquals(await factory.objects.readTree(TREE_A), tree)
      assertEquals(await factory.objects.readTree(TREE_B), undefined)
      // La invalidación es por path (D113): Bun reutiliza el módulo si solo cambia el query string.
      assert(!object.entryUrl.includes("?"), "the URL must not carry a cache-busting query string")
      const module = await import(object.entryUrl) as { readonly value?: unknown }
      assertEquals(module.value, "first")
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("dos perfiles comparten un objeto y un hash", async () => {
    const home = await platform.createTempDirectory("rorqual-dedup-")
    try {
      const factory = platform.createExtensionStore(home)
      const tree = artifactTree(moduleSource("shared"))
      const object = await factory.objects.putTree(tree, TREE_A)
      const ana = factory.forProfile("ana")
      const bruno = factory.forProfile("bruno")
      await ana.appendIndex('{"type":"install","id":"probe"}')
      await bruno.appendIndex('{"type":"install","id":"probe"}')

      assertEquals(await factory.profiles(), ["ana", "bruno"])
      assertEquals(await factory.objects.list(), [TREE_A])
      assertEquals(await factory.objects.readTree(TREE_A), tree)
      // Retirar el estado de un perfil no retira el objeto compartido.
      await ana.removeAll()
      assertEquals(await factory.objects.readTree(TREE_A), tree)
      assertEquals(object.hash, TREE_A)
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("un objeto no se pisa con otro contenido y la raíz se valida", async () => {
    const home = await platform.createTempDirectory("rorqual-objects-")
    try {
      const factory = platform.createExtensionStore(home)
      const tree = artifactTree(moduleSource("first"))
      await factory.objects.putTree(tree, TREE_A)
      await assertRejects(() =>
        factory.objects.putTree(artifactTree(moduleSource("other")), TREE_A)
      )
      assertEquals(await factory.objects.readTree(TREE_A), tree)
      await assertRejects(() => factory.objects.putTree(tree, "no-hash"))
      await assertRejects(() => factory.objects.readTree("no-hash"))
      await assertRejects(() =>
        factory.objects.putTree({
          files: [{ path: "../escape", content: "x" }],
        }, TREE_A)
      )
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("el estado del perfil escribe índice, cierre y declaración", async () => {
    const home = await platform.createTempDirectory("rorqual-profile-state-")
    try {
      const factory = platform.createExtensionStore(home)
      const store = factory.forProfile("ana")
      assertEquals(await store.readIndex(), undefined)
      await store.appendIndex('{"type":"install","id":"one"}')
      await store.appendIndex('{"type":"remove","id":"one"}')
      assertEquals(
        await store.readIndex(),
        '{"type":"install","id":"one"}\n{"type":"remove","id":"one"}\n',
      )

      assertEquals(await store.readClosure(), undefined)
      await store.writeClosure('{"v":1,"nodes":[]}\n')
      assertEquals(await store.readClosure(), '{"v":1,"nodes":[]}\n')

      assertEquals(await store.readDeclaration(), undefined)
      await store.writeDeclaration('{"v":2,"plugins":[]}\n')
      assertEquals(await store.readDeclaration(), '{"v":2,"plugins":[]}\n')
      assertEquals(
        await platform.sessionFileSystem.readTextFile(`${home}/profiles/ana/profile.json`),
        '{"v":2,"plugins":[]}\n',
      )

      // Borrar el estado del perfil no borra la declaración: es del usuario.
      await store.removeAll()
      assertEquals(await store.readIndex(), undefined)
      assertEquals(await store.readClosure(), undefined)
      assertEquals(await store.readDeclaration(), '{"v":2,"plugins":[]}\n')
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("el hash de contenido del builder es el mismo en los tres runtimes", async () => {
    // Regla del builder (D113, D159): los primeros 8 bytes de SHA-256 del bundle normalizado. El
    // valor es el mismo que fija la prueba del harness; aquí se comprueba con la criptografía del
    // runtime del contrato, que es lo único que puede hacer un paquete de plataforma sin depender
    // del harness en runtime.
    const source =
      "export const component = { inject: [], provide: [], apply: async function* () {} }\n"
    const normalized = `${source.replace(/\s+$/, "")}\n`
    assert(normalized === source, "the fixture must already be normalized")
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized)),
    )
    const hash = [...digest.subarray(0, 8)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
    assertEquals(hash, BUILDER_HASH)
  })

  test("el store de perfiles registra aprobaciones durables", async () => {
    const home = await platform.createTempDirectory("rorqual-approvals-")
    try {
      const factory = platform.createExtensionStore(home)
      const approval = {
        id: "probe",
        hash: TREE_A,
        profile: "ana",
        scope: "profile" as const,
        format: "source" as const,
        link: "inline" as const,
        capabilities: {
          network: { value: "none" as const, state: "unverified" as const },
          timers: { value: false, state: "unverified" as const },
          fs: { value: false, state: "unverified" as const },
          shell: { value: false, state: "unverified" as const },
          hooks: { value: [] as readonly string[], state: "unverified" as const },
          globals: { value: [] as readonly string[], state: "unverified" as const },
        },
        at: "2026-01-01T00:00:00.000Z",
      }
      await factory.recordProfileApproval("ana", approval)
      await factory.recordProfileApproval("ana", approval)

      const text = await platform.sessionFileSystem.readTextFile(
        `${home}/profiles/ana/extensions/approvals.jsonl`,
      )
      const lines = (text ?? "").trim().split("\n")
      assertEquals(lines.length, 2)
      assertEquals(JSON.parse(lines[0]!), { type: "approval", ...approval })
      // Un hash que no tiene forma de raíz, un perfil que no coincide y un nombre inválido fallan.
      await assertRejects(() =>
        factory.recordProfileApproval("ana", { ...approval, hash: "no-hash" })
      )
      await assertRejects(() => factory.recordProfileApproval("Ana", approval))
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("el store de perfiles escribe el descriptor del artefacto", async () => {
    const home = await platform.createTempDirectory("rorqual-descriptor-")
    try {
      const factory = platform.createExtensionStore(home)
      const descriptor = {
        id: "probe",
        version: "1.0.0",
        format: "source" as const,
        link: "inline" as const,
        harness: ">=0.1.0 <0.2.0",
        treeHash: TREE_A,
        provenance: { kind: "authored" as const },
      }
      await factory.writeProfileDescriptor("ana", descriptor)
      const text = await platform.sessionFileSystem.readTextFile(
        `${home}/profiles/ana/extensions/meta/probe.json`,
      )
      assertEquals(JSON.parse(text!), descriptor)
      await assertRejects(() =>
        factory.writeProfileDescriptor("ana", { ...descriptor, treeHash: "no-hash" })
      )
      await assertRejects(() => factory.writeProfileDescriptor("Ana", descriptor))
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("forProfile sin home y con un nombre inválido falla cerrado", async () => {
    const factory = platform.createExtensionStore(undefined)
    assertThrows(() => factory.forProfile("ana"), "TypeError")
    const withHome = platform.createExtensionStore(".rorqual")
    assertThrows(() => withHome.forProfile("../escape"), "TypeError")
    assertThrows(() => withHome.forProfile("Ana"), "TypeError")
    const home = await platform.createTempDirectory("rorqual-empty-")
    try {
      assertEquals(await withHome.profiles(), [])
      assertEquals(await factory.profiles(), [])
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("el índice append-only se lee en orden y por perfil", async () => {
    const home = await platform.createTempDirectory("rorqual-index-")
    try {
      const factory = platform.createExtensionStore(home)
      const first = factory.forProfile("ana")
      const second = factory.forProfile("bruno")
      assertEquals(await first.readIndex(), undefined)
      await first.appendIndex('{"type":"install","id":"one"}')
      await first.appendIndex('{"type":"remove","id":"one"}')
      await second.appendIndex('{"type":"install","id":"two"}')

      assertEquals(
        await first.readIndex(),
        '{"type":"install","id":"one"}\n{"type":"remove","id":"one"}\n',
      )
      assertEquals(await second.readIndex(), '{"type":"install","id":"two"}\n')
    } finally {
      await platform.removeDirectory(home)
    }
  })

  test("la escritura es atómica: no deja temporales y el contenido llega completo", async () => {
    const home = await platform.createTempDirectory("rorqual-atomic-")
    try {
      const factory = platform.createExtensionStore(home)
      const tree = artifactTree(moduleSource("first"))
      const object = await factory.objects.putTree(tree, TREE_A)

      assertEquals(await factory.objects.readTree(TREE_A), tree)
      // En el objeto solo quedan los archivos del árbol; ningún temporal del rename.
      assertEquals(await platform.fileSystem.readDir(object.path), ["mod.js"])
    } finally {
      await platform.removeDirectory(home)
    }
  })
}

/** Versiones con forma de hash: el store no calcula el hash, solo valida su forma. */
const TREE_A = "0123456789abcdef"
const TREE_B = "fedcba9876543210"
/**
 * Hash del fixture del builder, fijado también en `rorqual/tests/extension-build.test.ts`.
 *
 * Es la evidencia de determinismo entre runtimes que puede dar una plataforma: la regla es
 * content-addressed, así que el mismo valor en Deno, Node y Bun significa el mismo artefacto.
 */
const BUILDER_HASH = "5588153b5803ee30"

/** Árbol mínimo de un módulo, con la forma que el store materializa. */
function artifactTree(
  source: string,
): { readonly files: readonly { readonly path: string; readonly content: string }[] } {
  return { files: [{ path: "mod.js", content: source }] }
}

/** Módulo ESM mínimo que el runtime puede importar. */
function moduleSource(value: string): string {
  return `export const value = ${JSON.stringify(value)}\n`
}
