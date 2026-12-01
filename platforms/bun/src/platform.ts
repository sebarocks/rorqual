/**
 * Plataforma Bun: los mismos puertos, con las APIs nativas donde Bun aporta algo.
 *
 * Bun implementa `node:*`, así que la frontera de filesystem, sesiones y resolución se **reutiliza**
 * de `@rorqual/platform-node` en lugar de copiarse: dos adaptadores de `node:fs` solo darían dos
 * sitios donde divergir. Lo propio de Bun es lo que cambia de verdad:
 *
 * - `Bun.spawn` en vez de `node:child_process`: un proceso por llamada, `exited` como promesa y
 *   `kill()` para la señal. El entorno sigue siendo exactamente el que la capacidad pasó.
 * - `Bun.serve` en vez de `node:http`: bind inmediato (así que `onListen` informa la dirección real
 *   sin esperar) y `stop(true)` para cerrar las conexiones en vuelo.
 * - `Bun.stdin` para las líneas y para la lectura sin eco: un solo dueño de la entrada. Mezclar
 *   `Bun.stdin.stream()` con `process.stdin` en `readSecret` dejaba el asistente bloqueado después
 *   del secreto.
 * - `Bun.env` en vez de `process.env`, con el mismo filtro de entradas que no son cadenas.
 *
 * `Bun` no está tipado en Deno, así que el módulo declara el subconjunto que consume. Esa
 * declaración es el contrato con el runtime: si Bun cambia una firma, el type-check lo dice. El
 * día que `bun-types` entre en el proyecto, esta declaración se sustituye por el paquete.
 *
 * Límite conocido (**P10.5**): `Bun.spawn` no expone grupos de procesos, así que abortar mata al
 * hijo directo y no al árbol que cuelgue de un `sh -c`; el adaptador de Node sí lo hace con
 * `detached` y `kill(-pid)`.
 */
import { translateSystemError } from "@rorqual/platform-node"
import {
  nodeCredentialFileSystem,
  nodeExtensionStore,
  nodeFileSystem,
  nodePathPort,
  nodePathStyle,
  nodeSessionFileSystem,
} from "@rorqual/platform-node"
export type { NodeExtensionStoreOptions as BunExtensionStoreOptions } from "@rorqual/platform-node"

import process from "node:process"

import type { StdinPort } from "@rorqual/harness"
import type { TerminalPort } from "@rorqual/harness"
import type { LocalFileSystemPort } from "@rorqual/harness"
import type { PathPort } from "@rorqual/harness"
import type { CommandRunner } from "@rorqual/harness"
import type { McpStdioPort } from "@rorqual/harness"
import type { ServeFn } from "@rorqual/harness"
import type { SessionFileSystem } from "@rorqual/harness"

/** Sumidero de `stdin` que `Bun.spawn` entrega con `stdin: "pipe"`. */
interface BunFileSink {
  write(chunk: Uint8Array): number | Promise<number>
  flush(): Promise<void>
  end(): void | Promise<void>
}

/** Proceso devuelto por `Bun.spawn` con los flujos canalizados. */
interface SpawnedProcess {
  readonly exited: Promise<number>
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  /** Presente solo con `stdin: "pipe"`. */
  readonly stdin?: BunFileSink
  kill(signal?: number | string): void
}

/** Servidor devuelto por `Bun.serve`. */
interface BunServer {
  readonly port: number
  readonly hostname: string
  stop(closeActiveConnections?: boolean): void | Promise<void>
}

/** El subconjunto de Bun que esta plataforma usa. */
interface BunRuntime {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly stdin: { stream(): ReadableStream<Uint8Array> }
  spawn(options: {
    readonly cmd: readonly string[]
    readonly cwd: string
    readonly env: Readonly<Record<string, string>>
    readonly stdin: "ignore" | "pipe"
    readonly stdout: "pipe"
    readonly stderr: "pipe"
  }): SpawnedProcess
  serve(options: {
    readonly hostname: string
    readonly port: number
    readonly fetch: (request: Request) => Promise<Response>
    readonly error?: (error: unknown) => Response
  }): BunServer
}

/**
 * El runtime, validado al importar.
 *
 * Importar esta plataforma fuera de Bun falla en vez de degradar: es la misma regla que el resto
 * de la capa de plataforma, donde un puerto ausente no se sustituye por uno inventado.
 */
function runtime(): BunRuntime {
  const candidate = (globalThis as { readonly Bun?: BunRuntime }).Bun
  if (candidate === undefined) throw new TypeError("platform/bun requires the Bun runtime")
  return candidate
}

/** Semántica de rutas del proceso: la misma que Node, porque Bun también expone `process`. */
export const bunPathStyle = nodePathStyle

/**
 * Filesystem y sesiones: `Bun.file` solo lee; `realpath`, `readdir` y `append` no tienen
 * equivalente en la API de Bun, así que se usa `node:fs`, que Bun implementa.
 */
export const bunFileSystem: LocalFileSystemPort = nodeFileSystem
export const bunPathPort: PathPort = nodePathPort
export const bunSessionFileSystem: SessionFileSystem = nodeSessionFileSystem

/**
 * Almacén de credenciales: el mismo adaptador de `node:fs` que Node.
 *
 * Bun implementa `node:fs/promises` y `process.stdin`, así que el modo `0600`, la escritura atómica
 * y la lectura sin eco no se duplican: dos copias solo darían dos sitios donde divergir.
 */
export const bunCredentialFileSystem = nodeCredentialFileSystem

/**
 * Líneas y texto incompleto que un consumidor anterior no llegó a entregar.
 *
 * `terminal.ask` pide una línea por vez y cierra el generador después de la primera; sin este
 * estado, cada llamada volvía a adquirir el stream y la anterior dejaba la entrada bloqueada
 * (`The ReadableStream is locked`). También conserva las líneas que llegaron en el mismo trozo y el
 * texto que sigue al salto de línea del secreto.
 */
const pendingLines: string[] = []
let pendingText = ""

/**
 * Lectura de secreto sin eco sobre la misma entrada que las preguntas.
 *
 * No usa `process.stdin` como Node: mezclar ese consumo con `Bun.stdin.stream()` dejaba el
 * asistente bloqueado después del secreto. El lector se crea y se libera por lectura; lo que llegue
 * después del salto de línea se conserva para la siguiente pregunta.
 */
export async function bunReadSecret(prompt: string): Promise<string | undefined> {
  const terminal = process.stdin.isTTY === true
  process.stderr.write(prompt)
  const reader = runtime().stdin.stream().getReader()
  const decoder = new TextDecoder()
  let value = ""
  let finished = false
  if (terminal) process.stdin.setRawMode(true)
  try {
    while (!finished) {
      const { value: chunk, done } = await reader.read()
      if (done) break
      const text = decoder.decode(chunk, { stream: true })
      for (let index = 0; index < text.length; index++) {
        const character = text[index]
        if (character === undefined) continue
        if (character === "\r" && text[index + 1] === "\n") continue
        if (character === "\r" || character === "\n") {
          const rest = text.slice(index + 1)
          if (rest.length > 0) pendingText = rest + pendingText
          finished = true
          break
        }
        if (character === "\u0003" || character === "\u0004") return undefined
        if (character === "\u007f" || character === "\b") {
          value = Array.from(value).slice(0, -1).join("")
          continue
        }
        value += character
      }
    }
    return value.length === 0 ? undefined : value
  } finally {
    if (terminal) process.stdin.setRawMode(false)
    process.stderr.write("\n")
    try {
      reader.releaseLock()
    } catch {
      // Una lectura cancelada por cierre de terminal puede seguir pendiente.
    }
  }
}
/** Store de extensiones: el de Node, porque Bun implementa `node:fs` y `node:url`. */
export const bunExtensionStore = nodeExtensionStore

/**
 * Entorno del proceso, del que `shell` copia las variables de su allowlist.
 *
 * `Bun.env` puede tener entradas ausentes; se entregan solo las que son cadenas.
 */
export const bunEnvironment = (): Readonly<Record<string, string>> => {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(runtime().env)) {
    if (typeof value === "string") environment[name] = value
  }
  return environment
}

/**
 * Puerto de procesos real.
 *
 * `stdin: "ignore"` y `env` explícito son deliberados: el proceso no hereda la entrada estándar ni
 * el entorno del harness. Abortar la señal mata al hijo directo (**P10.5**).
 */
export const bunCommandRunner: CommandRunner = {
  async run(spec) {
    const bun = runtime()
    let spawned: SpawnedProcess
    try {
      spawned = bun.spawn({
        cmd: [spec.command, ...spec.args],
        cwd: spec.cwd,
        env: { ...spec.env },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      })
    } catch (error) {
      // Un binario ausente se informa al arrancar: Bun lanza con `code: "ENOENT"` en vez de
      // entregar un proceso que luego falla, así que la traducción ocurre aquí.
      throw translateSystemError(error)
    }
    const onAbort = (): void => spawned.kill()
    spec.signal.addEventListener("abort", onAbort, { once: true })
    try {
      const [stdout, stderr, code] = await Promise.all([
        readAll(spawned.stdout),
        readAll(spawned.stderr),
        spawned.exited,
      ])
      return { code, stdout, stderr }
    } finally {
      spec.signal.removeEventListener("abort", onAbort)
    }
  },
}

/**
 * Puerto MCP: proceso bidireccional con `stdin` canalizado.
 *
 * `Bun.spawn` entrega un `FileSink` para `stdin`; cada escritura se vacía antes de resolver para que
 * el servidor reciba la línea completa. Abortar mata al hijo directo (P10.5), igual que el runner.
 */
export const bunMcpStdio: McpStdioPort = {
  spawn(spec) {
    const bun = runtime()
    let spawned: SpawnedProcess
    try {
      spawned = bun.spawn({
        cmd: [spec.command, ...spec.args],
        cwd: spec.cwd,
        env: { ...spec.env },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      })
    } catch (error) {
      throw translateSystemError(error)
    }
    const stdin = spawned.stdin
    if (stdin === undefined) {
      spawned.kill()
      throw new Error("Bun.spawn did not expose stdin")
    }
    const output = spawned.stdout[Symbol.asyncIterator]()
    const onAbort = (): void => spawned.kill()
    spec.signal.addEventListener("abort", onAbort, { once: true })
    void spawned.exited.then(
      () => spec.signal.removeEventListener("abort", onAbort),
      () => spec.signal.removeEventListener("abort", onAbort),
    )
    if (spec.signal.aborted) spawned.kill()
    return Promise.resolve({
      async write(bytes) {
        await stdin.write(bytes)
        await stdin.flush()
      },
      async read() {
        const { value, done } = await output.next()
        return done ? null : value as Uint8Array
      },
      stderr: spawned.stderr,
      exited: spawned.exited,
      kill: () => spawned.kill(),
    })
  },
}

/** Lee un flujo de bytes completo. */
async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Bind del servidor HTTP sobre `Bun.serve`.
 *
 * El bind es inmediato, así que `onListen` recibe la dirección real antes de devolver el handle.
 * `stop(true)` cierra las conexiones en vuelo —un SSE abierto no puede dejar el cierre esperando—
 * y un fallo del handler se responde `500` en vez de tumbar el servidor.
 */
export const bunServe: ServeFn = (options, handler) => {
  const bun = runtime()
  const server = bun.serve({
    hostname: options.hostname,
    port: options.port,
    fetch: (request) => handler(request),
    error: (error) => new Response(String(error), { status: 500 }),
  })
  options.onListen?.({ hostname: server.hostname, port: server.port })
  const abort = (): void => void server.stop(true)
  options.signal?.addEventListener("abort", abort, { once: true })
  return {
    async shutdown() {
      options.signal?.removeEventListener("abort", abort)
      await server.stop(true)
    },
  }
}

/** Entrada de líneas de la CLI sobre la entrada estándar del proceso. */
export const bunStdin: StdinPort = (signal) => lines(signal)

/**
 * Líneas de una entrada de texto.
 *
 * Cancelar el lector deja de consumir sin destruir la entrada: un `run()` que se detiene no debe
 * cerrar la terminal de quien lo invocó.
 */
async function* lines(signal: AbortSignal): AsyncGenerator<string> {
  const reader = runtime().stdin.stream().getReader()
  const decoder = new TextDecoder()
  let buffer = pendingText
  pendingText = ""
  let done = false
  const stop = (): void => void reader.cancel()
  signal.addEventListener("abort", stop, { once: true })
  try {
    while (true) {
      while (pendingLines.length > 0) {
        const line = pendingLines.shift()
        if (line !== undefined) yield line
      }
      if (done) break
      const result = await reader.read()
      if (result.done) {
        done = true
        const last = buffer.replace(/\r$/, "")
        buffer = ""
        if (last.length > 0) pendingLines.push(last)
        continue
      }
      buffer += decoder.decode(result.value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) pendingLines.push(line.replace(/\r$/, ""))
    }
  } finally {
    signal.removeEventListener("abort", stop)
    pendingText = buffer
    try {
      reader.releaseLock()
    } catch {
      // Una lectura cancelada por abort puede seguir pendiente; la entrada ya no se reutiliza.
    }
  }
}

/** Hechos que el modo `ask` puede pedir; cualquier otro nombre se ignora. */
const BUN_TERMINAL_FACTS: Readonly<Record<string, () => string | undefined>> = {
  os: () => process.platform,
  arch: () => process.arch,
  shell: () => {
    const environment = runtime().env
    return baseName(environment.SHELL ?? environment.ComSpec ?? environment.COMSPEC)
  },
  term: () => cleanFact(runtime().env.TERM),
  locale: () => cleanFact(runtime().env.LC_ALL ?? runtime().env.LANG),
  "no-color": () => cleanFact(runtime().env.NO_COLOR),
}

/** Terminal interactivo del proceso: prompt, una línea y hechos allowlisted. */
const BUN_INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

export const bunTerminal: TerminalPort = {
  interactive: BUN_INTERACTIVE,
  columns: process.stdout.isTTY === true ? process.stdout.columns : undefined,
  facts(names) {
    const facts: Record<string, string> = {}
    for (const name of names) {
      const value = BUN_TERMINAL_FACTS[name]?.()
      if (value !== undefined) facts[name] = value
    }
    return facts
  },
  async ask(prompt, signal) {
    if (BUN_INTERACTIVE) process.stdout.write(prompt)
    for await (const line of bunStdin(signal)) return line
    return undefined
  },
}

/** Sanitiza un hecho: sin controles, sin saltos de línea y con tope de longitud. */
function cleanFact(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  let cleaned = ""
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    cleaned += code < 0x20 || code === 0x7f ? " " : character
  }
  const trimmed = cleaned.trim()
  return trimmed.length === 0 ? undefined : trimmed.slice(0, 120)
}

/** Basename portable: el shell se informa sin la ruta del usuario. */
function baseName(value: string | undefined): string | undefined {
  const cleaned = cleanFact(value)
  if (cleaned === undefined) return undefined
  const parts = cleaned.split(/[\\/]/)
  const name = parts[parts.length - 1]
  return name === undefined || name.length === 0 ? undefined : name
}
