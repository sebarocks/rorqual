/**
 * Plataforma Node: los mismos puertos que `@rorqual/platform-deno`, sobre `node:*`.
 *
 * Es un paquete propio (`@rorqual/platform-node`), fuera del harness. El harness no lo importa: se
 * importa desde el entrypoint que elige plataforma (`@rorqual/platform-node`), así que
 * bundlear el harness para otro runtime no arrastra `node:*`.
 *
 * Lo que cambia respecto de Deno no es el contrato sino la traducción. Las capacidades no leen
 * códigos del sistema: leen el **nombre** del error (`NotFound`, `NotADirectory`,
 * `PermissionDenied`, `FilesystemLoop`, `NotCapable`), y Node informa un `code`
 * (`ENOENT`, `ENOTDIR`, `EACCES`, `EPERM`, `ELOOP`). Por eso cada puerto traduce en la frontera:
 * sin esa traducción, un archivo ausente llegaría como un error sin `code` del harness.
 *
 * Diferencias que el contrato absorbe:
 *
 * - `fs.realPath` es `fs.realpath`, que devuelve la ruta canónica con la misma forma que Deno.
 * - `CommandRunner` usa `spawn` con un **grupo de procesos propio** en POSIX (`detached`) para que
 *   abortar mate a los descendientes y no solo al hijo directo; en Windows se usa `taskkill /T`.
 *   El entorno es exactamente el que la capacidad pasó: `spawn` no hereda si se da `env`.
 * - `serve` es `node:http`: convierte `IncomingMessage` en `Request` y el `Response` de vuelta, y
 *   `shutdown` cierra las conexiones en vuelo para que un stream SSE no quede colgado.
 * - `stdin` es `node:readline`: cerrar la interfaz deja de leer sin destruir la entrada del proceso.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

import { hasSystemCode, translateSystemError } from "./errors.ts"
import type { StdinPort } from "@rorqual/harness"
import type { TerminalPort } from "@rorqual/harness"
import type { LocalFileSystemPort } from "@rorqual/harness"
import type { PathPort } from "@rorqual/harness"
import type { PathStyle } from "@rorqual/harness"
import type { CommandRunner } from "@rorqual/harness"
import type { McpStdioPort } from "@rorqual/harness"
import type { ServeFn } from "@rorqual/harness"
import type { SessionFileSystem } from "@rorqual/harness"
import type { CredentialFileSystem } from "@rorqual/harness"

/** Tamaño de cada lectura del puerto; el tope real lo decide `maxBytes`. */
const READ_CHUNK = 64 * 1024

/**
 * Error de una lectura acotada que supera el tope.
 *
 * Vive aquí y no en el harness porque la plataforma no importa valores del harness en runtime: el
 * contrato solo lee el `name` (`TooLarge`) y el `maxBytes` del error.
 */
function tooLargePortError(maxBytes: number): Error {
  const error = new Error(`File exceeds ${maxBytes} bytes`) as Error & { maxBytes?: number }
  error.name = "TooLarge"
  error.maxBytes = maxBytes
  return error
}

/** Junta los trozos de una lectura acotada en un solo `Uint8Array` del tamaño exacto leído. */
function concatBytes(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

/** Semántica de rutas del proceso: la que la política de roots aplica. */
export const nodePathStyle: PathStyle = process.platform === "win32" ? "win32" : "posix"

/** Ejecuta una operación del puerto y traduce su error en la frontera. */
async function guarded<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    throw translateSystemError(error)
  }
}

/** Nombre del temporal de una publicación atómica: mismo directorio y exclusivo (D241). */
function temporaryPath(path: string): string {
  return `${path}.tmp-${randomUUID()}`
}

/** Un `lstat` que distingue «ausente» de «presente» sin seguir symlinks. */
async function requireAbsent(path: string): Promise<void> {
  try {
    await lstat(path)
  } catch (error) {
    if (hasSystemCode(error, "ENOENT")) return
    throw error
  }
  const error = new Error(`already exists: ${path}`)
  error.name = "AlreadyExists"
  throw error
}

/** Conserva el modo POSIX del destino al reemplazarlo; en Windows solo existe el bit de lectura. */
async function preserveMode(temporary: string, path: string): Promise<void> {
  if (process.platform === "win32") return
  try {
    const info = await stat(path)
    await chmod(temporary, info.mode & 0o7777)
  } catch (error) {
    // El destino desapareció entre el `stat` del backend y la publicación: `rename` lo crea.
    if (!hasSystemCode(error, "ENOENT")) throw error
  }
}

/** ¿El sistema no soporta la operación? `link` puede no existir en un volumen montado. */
function isNotSupported(error: unknown): boolean {
  return hasSystemCode(error, "ENOTSUP") || hasSystemCode(error, "EOPNOTSUPP")
}

/**
 * Puerto de filesystem real sobre `node:fs/promises`.
 *
 * `readFile` lee de forma acotada sobre el descriptor abierto: `stat` del descriptor, tope antes de
 * materializar y comprobación del tope también durante la lectura (D242).
 *
 * `writeFileAtomic` publica un temporal del mismo directorio con `datasync` y lo enlaza (`link`, sin
 * pisar) o lo renombra (`rename`, reemplazo): un lector ve el contenido viejo o el nuevo, nunca un
 * prefijo (D241). Si el volumen no soporta `link`, la creación comprueba ausencia y usa `rename`,
 * con la ventana entre ambas operaciones documentada en D241.
 */
export const nodeFileSystem: LocalFileSystemPort = {
  pathStyle: nodePathStyle,
  realPath: (path) => guarded(() => realpath(path)),
  stat: (path) =>
    guarded(async () => {
      const info = await stat(path)
      return { size: info.size, isFile: info.isFile(), isDirectory: info.isDirectory() }
    }),
  async readFile(path, maxBytes) {
    return await guarded(async () => {
      const handle = await open(path, "r")
      try {
        const info = await handle.stat()
        if (maxBytes !== undefined && info.size > maxBytes) throw tooLargePortError(maxBytes)
        const chunks: Uint8Array[] = []
        let total = 0
        const buffer = new Uint8Array(READ_CHUNK)
        while (true) {
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, total)
          if (bytesRead === 0) break
          total += bytesRead
          // El archivo pudo crecer después del `stat`: el tope se comprueba también aquí.
          if (maxBytes !== undefined && total > maxBytes) throw tooLargePortError(maxBytes)
          chunks.push(buffer.slice(0, bytesRead))
        }
        return concatBytes(chunks, total)
      } finally {
        await handle.close()
      }
    })
  },
  readDir: (path) => guarded(() => readdir(path)),
  async writeFileAtomic(path, bytes, options) {
    return await guarded(async () => {
      const temporary = temporaryPath(path)
      const handle = await open(temporary, "wx")
      try {
        await handle.writeFile(bytes)
        // El temporal se sincroniza antes de publicarse: el `rename` no espera al disco por sí
        // solo. No se promete el `fsync` del directorio (D241).
        await handle.datasync()
      } finally {
        await handle.close()
      }
      try {
        if (options.replace) {
          await preserveMode(temporary, path)
        } else {
          try {
            await link(temporary, path)
            return "created"
          } catch (error) {
            if (!isNotSupported(error)) throw error
            // Sin `link` atómico: comprobar ausencia y publicar con `rename` (ventana de D241).
            await requireAbsent(path)
          }
        }
        await rename(temporary, path)
        return options.replace ? "replaced" : "created"
      } finally {
        await rm(temporary, { force: true })
      }
    })
  },
  makeDir: (path, options) =>
    guarded(async () => {
      await mkdir(path, { recursive: options.recursive })
    }),
  async remove(path) {
    return await guarded(async () => {
      const info = await stat(path)
      if (info.isDirectory()) await rmdir(path)
      else await unlink(path)
    })
  },
  rename: (from, to) => guarded(() => rename(from, to)),
  symlink: (target, path) => guarded(() => symlink(target, path)),
}

/** Puerto de rutas para `shell`: el mismo filesystem, que ya satisface `PathPort`. */
export const nodePathPort: PathPort = nodeFileSystem

/** Puerto de sesiones: `.jsonl` por sesión sobre el filesystem del proceso. */
export const nodeSessionFileSystem: SessionFileSystem = {
  async ensureDirectory(path) {
    await guarded(() => mkdir(path, { recursive: true }))
  },
  async listFiles(path) {
    const entries = await guarded(() => readdir(path, { withFileTypes: true }))
    return entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  },
  async listDirectories(path) {
    try {
      const entries = await readdir(path, { withFileTypes: true })
      return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    } catch (error) {
      // Un directorio ausente no es un fallo del contrato: es una lista vacía (M13.2).
      if (hasSystemCode(error, "ENOENT")) return []
      throw translateSystemError(error)
    }
  },
  async readTextFile(path) {
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      // «No existe» es un valor del contrato, no un fallo: el store lo interpreta como sesión
      // ausente. Cualquier otro error se traduce y se propaga.
      if (hasSystemCode(error, "ENOENT")) return undefined
      throw translateSystemError(error)
    }
  },
  async appendTextFile(path, content) {
    await guarded(() => writeFile(path, content, { encoding: "utf8", flag: "a" }))
  },
  async rename(from, to) {
    try {
      await rename(from, to)
      return true
    } catch (error) {
      if (hasSystemCode(error, "ENOENT")) return false
      throw translateSystemError(error)
    }
  },
  async remove(path) {
    await guarded(() => unlink(path))
  },
}

/**
 * Almacén de credenciales del host: `<home>/credentials.json` con `0600` y escritura atómica.
 *
 * El temporal se abre con `wx` y modo `0600`, se sincroniza y se publica con `rename`; el archivo
 * final hereda el modo del temporal. Es el mismo patrón que `writeFileAtomic`, pero el modo es parte
 * del contrato: un secreto en disco no puede quedar legible por el resto del sistema.
 */
export const nodeCredentialFileSystem: CredentialFileSystem = {
  ensureDirectory: async (path) => {
    await guarded(() => mkdir(path, { recursive: true }))
  },
  async readTextFile(path) {
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      if (hasSystemCode(error, "ENOENT")) return undefined
      throw translateSystemError(error)
    }
  },
  async writePrivateFile(path, content) {
    await guarded(async () => {
      const temporary = temporaryPath(path)
      const handle = await open(temporary, "wx", 0o600)
      try {
        await handle.writeFile(content, "utf8")
        await handle.datasync()
      } finally {
        await handle.close()
      }
      try {
        await rename(temporary, path)
      } finally {
        await rm(temporary, { force: true })
      }
    })
  },
  async remove(path) {
    await guarded(async () => {
      try {
        await unlink(path)
      } catch (error) {
        if (!hasSystemCode(error, "ENOENT")) throw error
      }
    })
  },
}

/**
 * Lee un secreto sin eco.
 *
 * Con un terminal activa el modo crudo antes de leer; si falla, rechaza sin consumir entrada. Sin
 * terminal lee una línea de la tubería. Ctrl-C y Ctrl-D se informan como ausente; EOF devuelve lo
 * leído, si hay algo. El prompt va por `stderr` y se restaura el modo crudo anterior.
 */
export function nodeReadSecret(prompt: string): Promise<string | undefined> {
  const stdin = process.stdin
  process.stderr.write(prompt)
  return new Promise((resolve, reject) => {
    let value = ""
    let settled = false
    let rawAttempted = false
    let reading = false
    const terminal = stdin.isTTY === true
    const wasRaw = terminal && stdin.isRaw === true
    const cleanup = (): void => {
      stdin.off("data", onData)
      stdin.off("end", onEnd)
      stdin.off("error", onError)
      if (reading) stdin.pause()
      try {
        if (rawAttempted) stdin.setRawMode(wasRaw)
      } finally {
        process.stderr.write("\n")
      }
    }
    const finish = (secret: string | undefined, failed = false, error?: unknown): void => {
      if (settled) return
      settled = true
      try {
        cleanup()
      } catch (cleanupError) {
        reject(failed ? error : cleanupError)
        return
      }
      if (failed) reject(error)
      else resolve(secret)
    }
    const onData = (chunk: Buffer | string): void => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8")
      for (const char of text) {
        if (char === "\n" || char === "\r") {
          finish(value.length === 0 ? undefined : value)
          return
        }
        if (char === "\u0003" || char === "\u0004") {
          finish(undefined)
          return
        }
        if (char === "\u007f" || char === "\b") {
          value = Array.from(value).slice(0, -1).join("")
          continue
        }
        value += char
      }
    }
    const onEnd = (): void => finish(value.length === 0 ? undefined : value)
    const onError = (error: unknown): void => finish(undefined, true, error)
    try {
      if (terminal) {
        rawAttempted = true
        stdin.setRawMode(true)
      }
      stdin.setEncoding("utf8")
      stdin.on("data", onData)
      stdin.on("end", onEnd)
      stdin.on("error", onError)
      reading = true
      if (stdin.readableEnded) onEnd()
      else stdin.resume()
    } catch (error) {
      finish(undefined, true, error)
    }
  })
}

/**
 * Puerto de procesos real.
 *
 * `stdio: ["ignore", ...]` y `env` explícito son deliberados: el proceso no hereda la entrada
 * estándar ni el entorno del harness. `detached` da al proceso su propio grupo para poder matar a
 * sus descendientes; sin él, abortar dejaría vivos a los nietos de un `sh -c`.
 */
export const nodeCommandRunner: CommandRunner = {
  run(spec) {
    return new Promise((resolve, reject) => {
      const child = spawn(spec.command, [...spec.args], {
        cwd: spec.cwd,
        env: { ...spec.env },
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      })
      const stdout: Uint8Array[] = []
      const stderr: Uint8Array[] = []
      let settled = false

      const finish = (action: () => void): void => {
        if (settled) return
        settled = true
        spec.signal.removeEventListener("abort", onAbort)
        action()
      }
      const onAbort = (): void => killTree(child)

      spec.signal.addEventListener("abort", onAbort, { once: true })
      child.stdout?.on("data", (chunk: Uint8Array) => stdout.push(chunk))
      child.stderr?.on("data", (chunk: Uint8Array) => stderr.push(chunk))
      child.once("error", (error) => finish(() => reject(translateSystemError(error))))
      child.once("close", (code) =>
        finish(() =>
          resolve({
            // Un proceso muerto por señal no tiene código de salida: se informa 1 y el motivo lo da
            // la señal que la capacidad ya conoce (plazo o cancelación).
            code: code ?? 1,
            stdout: join(stdout),
            stderr: join(stderr),
          })
        ))
    })
  },
}

/**
 * Puerto MCP: proceso bidireccional sobre `spawn`.
 *
 * El grupo de procesos (`detached`) permite matar a los descendientes del servidor al abortar, y
 * `stdio: ["pipe", "pipe", "pipe"]` es lo que diferencia este puerto del `CommandRunner`: aquí la
 * entrada está abierta mientras el cliente habla JSON-RPC. El entorno es exacto, sin herencia.
 */
export const nodeMcpStdio: McpStdioPort = {
  spawn(spec) {
    return new Promise((resolve, reject) => {
      const child = spawn(spec.command, [...spec.args], {
        cwd: spec.cwd,
        env: { ...spec.env },
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      })
      const onError = (error: Error): void => {
        child.removeListener("spawn", onSpawn)
        reject(translateSystemError(error))
      }
      const onSpawn = (): void => {
        child.removeListener("error", onError)
        // Un fallo posterior al arranque lo informan los flujos o el cierre; sin este manejador un
        // `error` del hijo sería un evento no manejado.
        child.on("error", () => undefined)
        const stdin = child.stdin
        const stdout = child.stdout
        const stderr = child.stderr
        if (stdin === null || stdout === null || stderr === null) {
          killTree(child)
          reject(new Error("MCP stdio child did not expose its pipes"))
          return
        }
        const output = stdout[Symbol.asyncIterator]()
        // `exited` observa la muerte del proceso (`exit`), no `close`: en modo `"readable"`
        // (`Symbol.asyncIterator`), `close` espera a drenar `stdout` y se cuelga si quedan bytes
        // sin leer o si en Bun un nieto (como `dash` + `cat`) cierra el pipe después del padre.
        const exited = child.exitCode !== null || child.signalCode !== null
          ? Promise.resolve(child.exitCode ?? 1)
          : new Promise<number>((resolveExit) =>
            child.once("exit", (code) => resolveExit(code ?? 1))
          )
        const onAbort = (): void => killTree(child)
        spec.signal.addEventListener("abort", onAbort, { once: true })
        void exited.then(() => spec.signal.removeEventListener("abort", onAbort))
        if (spec.signal.aborted) killTree(child)
        resolve({
          write: (bytes) =>
            new Promise<void>((done, fail) => {
              stdin.write(bytes, (error) =>
                error === null || error === undefined ? done() : fail(error))
            }),
          async read() {
            const { value, done } = await output.next()
            return done ? null : value as Uint8Array
          },
          stderr: Readable.toWeb(stderr) as ReadableStream<Uint8Array>,
          exited,
          kill: () => killTree(child),
        })
      }
      child.once("error", onError)
      child.once("spawn", onSpawn)
    })
  },
}

/** Concatena los trozos que el proceso escribió en un flujo. */
function join(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((size, chunk) => size + chunk.length, 0)
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

/**
 * Mata al proceso **y a su grupo**.
 *
 * En POSIX el grupo se identifica con el pid del líder y `detached` lo hizo propio, así que
 * `process.kill(-pid)` alcanza a los descendientes. En Windows no hay grupos POSIX: `taskkill /T`
 * recorre el árbol.
 */
function killTree(child: ChildProcess): void {
  const pid = child.pid
  if (pid === undefined) return
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
      .once("error", () => child.kill())
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    // El grupo ya no existe (el proceso terminó en la carrera): matar al hijo es lo único posible.
    child.kill("SIGTERM")
  }
}

/**
 * Entorno del proceso, del que `shell` copia las variables de su allowlist.
 *
 * `process.env` puede tener entradas ausentes; se entregan solo las que son cadenas para cumplir
 * `Record<string, string>`.
 */
export const nodeEnvironment = (): Readonly<Record<string, string>> => {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (typeof value === "string") environment[name] = value
  }
  return environment
}

/**
 * Bind del servidor HTTP sobre `node:http`.
 *
 * Convierte el mensaje de Node en un `Request` estándar y el `Response` de vuelta. `shutdown` cierra
 * las conexiones en vuelo —un stream SSE abierto no puede quedar colgado esperando— y resuelve
 * cuando el servidor terminó.
 */
export const nodeServe: ServeFn = (options, handler) => {
  const server: Server = createServer((request, response) => {
    // Un rechazo sin manejar de `respond` tumba el proceso: el caso normal es que el navegador
    // cierre un stream SSE a medias y `pipeline` rechace con `ERR_STREAM_PREMATURE_CLOSE`. Eso no
    // es un fallo del servidor, así que se absorbe; un error real sí se informa y corta la
    // respuesta.
    void respond(request, response, handler).catch((error: unknown) => {
      if (isClientAbort(error)) return
      console.error("http: response failed:", error)
      if (!response.headersSent) response.statusCode = 500
      response.destroy(error instanceof Error ? error : undefined)
    })
  })

  const closed = new Promise<void>((resolve) => server.once("close", () => resolve()))
  const abort = (): void => void shutdown()
  options.signal?.addEventListener("abort", abort, { once: true })

  const shutdown = async (): Promise<void> => {
    options.signal?.removeEventListener("abort", abort)
    if (!server.listening) return
    // `closeAllConnections` corta los streams abiertos; sin él, `close()` espera para siempre a una
    // conexión SSE viva.
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await closed
  }

  // Un fallo de bind (puerto ocupado) no tiene un canal en `ServeFn`: se propaga como excepción en
  // vez de dejar un servidor que nunca escucha y una composición que cree que sí.
  server.once("error", (error) => {
    if (!server.listening) throw error
  })
  server.listen(options.port, options.hostname, () => {
    // Un puerto `0` lo asigna el sistema: la dirección que se informa es la real, no la pedida.
    const address = server.address()
    const port = typeof address === "object" && address !== null ? address.port : options.port
    options.onListen?.({ hostname: options.hostname, port })
  })

  return { shutdown }
}

/**
 * ¿El fallo es el cliente que se fue?
 *
 * `pipeline` informa `ERR_STREAM_PREMATURE_CLOSE` cuando la respuesta se corta a medias —un stream
 * SSE cuyo navegador cerró la pestaña— y `ECONNRESET`/`EPIPE` cuando el socket ya no está. Ninguno
 * es un error del servidor: se absorben en vez de tumbar el proceso.
 */
function isClientAbort(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = (error as { readonly code?: unknown }).code
  return code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET" || code === "EPIPE"
}

/** Traduce una petición de Node a `Request` y el `Response` de la capacidad a la respuesta. */
async function respond(
  request: IncomingMessage,
  response: ServerResponse,
  handler: (request: Request) => Promise<Response>,
): Promise<void> {
  const host = request.headers.host ?? "127.0.0.1"
  const method = request.method ?? "GET"
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  const hasBody = method !== "GET" && method !== "HEAD"
  const web = new Request(`http://${host}${request.url ?? "/"}`, {
    method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(request) as ReadableStream } : {}),
    // Node exige `duplex` para un cuerpo que es un stream; el estándar lo admite.
    duplex: "half",
  } as RequestInit)

  let result: Response
  try {
    result = await handler(web)
  } catch (error) {
    response.statusCode = 500
    response.end(String(error))
    return
  }
  response.statusCode = result.status
  if (result.statusText) response.statusMessage = result.statusText
  for (const [name, value] of result.headers) response.setHeader(name, value)
  if (result.body === null) {
    response.end()
    return
  }
  await pipeline(Readable.fromWeb(result.body as ReadableStream), response)
}

/** Entrada de líneas de la CLI sobre la entrada estándar del proceso. */
export const nodeStdin: StdinPort = (signal) => lines(signal)

/**
 * Líneas de una entrada de texto.
 *
 * Cerrar la interfaz deja de consumir sin destruir la entrada del proceso: un `run()` que se detiene
 * no debe cerrar la terminal de quien lo invocó.
 */
async function* lines(signal: AbortSignal): AsyncGenerator<string> {
  const reader = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const stop = (): void => reader.close()
  signal.addEventListener("abort", stop, { once: true })
  try {
    for await (const line of reader) yield line
  } finally {
    signal.removeEventListener("abort", stop)
    reader.close()
  }
}

/** Hechos que el modo `ask` puede pedir; cualquier otro nombre se ignora. */
const NODE_TERMINAL_FACTS: Readonly<Record<string, () => string | undefined>> = {
  os: () => process.platform,
  arch: () => process.arch,
  shell: () => baseName(process.env.SHELL ?? process.env.ComSpec ?? process.env.COMSPEC),
  term: () => cleanFact(process.env.TERM),
  locale: () => cleanFact(process.env.LC_ALL ?? process.env.LANG),
  "no-color": () => cleanFact(process.env.NO_COLOR),
}

/** Terminal interactivo del proceso: prompt, una línea y hechos allowlisted. */
const NODE_INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

export const nodeTerminal: TerminalPort = {
  interactive: NODE_INTERACTIVE,
  columns: process.stdout.isTTY === true ? process.stdout.columns : undefined,
  facts(names) {
    const facts: Record<string, string> = {}
    for (const name of names) {
      const value = NODE_TERMINAL_FACTS[name]?.()
      if (value !== undefined) facts[name] = value
    }
    return facts
  },
  async ask(prompt, signal) {
    if (NODE_INTERACTIVE) process.stdout.write(prompt)
    for await (const line of nodeStdin(signal)) return line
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
