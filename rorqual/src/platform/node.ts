/**
 * Plataforma Node: los mismos puertos que `platform/deno.ts`, implementados sobre `node:*`.
 *
 * Es el único módulo de `rorqual/src` que puede nombrar el host de Node. El harness no lo importa:
 * se importa desde el entrypoint que elige plataforma (`@rorqual/harness/platform/node`), así que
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
 * - `resolver` usa `node:dns/promises`: `ENOTFOUND` y `ENODATA` significan «sin direcciones» y se
 *   traducen a lista vacía, que es lo que la política de red privada espera.
 * - `serve` es `node:http`: convierte `IncomingMessage` en `Request` y el `Response` de vuelta, y
 *   `shutdown` cierra las conexiones en vuelo para que un stream SSE no quede colgado.
 * - `stdin` es `node:readline`: cerrar la interfaz deja de leer sin destruir la entrada del proceso.
 */
import { type ChildProcess, spawn } from "node:child_process"
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { Resolver } from "node:dns/promises"

import type { StdinPort } from "../cli.ts"
import type { FileSystemPort } from "../capabilities/fs.ts"
import type { PathPort } from "../capabilities/paths.ts"
import type { CommandRunner } from "../capabilities/shell.ts"
import type { WebResolver } from "../capabilities/web.ts"
import type { ServeFn } from "../http.ts"
import type { SessionFileSystem } from "../sessions.ts"

/** Semántica de rutas del proceso: la que la política de roots aplica. */
export const nodePathStyle = process.platform === "win32" ? "win32" : "posix"

/**
 * Código del sistema → nombre estable que las capacidades traducen.
 *
 * `ENOTDIR` va con `NotFound` y `NotADirectory` porque un prefijo que es un archivo hace que la ruta
 * no exista; `EPERM` va con `PermissionDenied` porque Windows informa así lo que POSIX informa como
 * `EACCES`.
 */
const ERROR_NAMES: Readonly<Record<string, string>> = {
  ENOENT: "NotFound",
  ENOTDIR: "NotADirectory",
  EACCES: "PermissionDenied",
  EPERM: "PermissionDenied",
  ELOOP: "FilesystemLoop",
}

/** ¿El error del sistema tiene este código? */
function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as { readonly code?: unknown }).code === code
}

/**
 * Traduce un error del sistema a uno con el `name` que el harness lee, conservándolo como `cause`.
 *
 * Un código desconocido se propaga tal cual: inventar un nombre fingiría un diagnóstico que el
 * host no dio, y es la misma regla que la política de `paths.ts` aplica a los puertos.
 */
function translate(error: unknown): unknown {
  const code = typeof error === "object" && error !== null && "code" in error
    ? (error as { readonly code?: unknown }).code
    : undefined
  const name = typeof code === "string" ? ERROR_NAMES[code] : undefined
  if (name === undefined) return error
  const translated = new Error(error instanceof Error ? error.message : String(error), {
    cause: error,
  })
  translated.name = name
  return translated
}

/** Ejecuta una operación del puerto y traduce su error en la frontera. */
async function guarded<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    throw translate(error)
  }
}

/** Puerto de filesystem real sobre `node:fs/promises`. */
export const nodeFileSystem: FileSystemPort = {
  pathStyle: nodePathStyle,
  realPath: (path) => guarded(() => realpath(path)),
  stat: (path) =>
    guarded(async () => {
      const info = await stat(path)
      return { size: info.size, isFile: info.isFile(), isDirectory: info.isDirectory() }
    }),
  readFile: (path) => guarded(() => readFile(path)),
  readDir: (path) => guarded(() => readdir(path)),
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
  async readTextFile(path) {
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      // «No existe» es un valor del contrato, no un fallo: el store lo interpreta como sesión
      // ausente. Cualquier otro error se traduce y se propaga.
      if (isCode(error, "ENOENT")) return undefined
      throw translate(error)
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
      if (isCode(error, "ENOENT")) return false
      throw translate(error)
    }
  },
  async remove(path) {
    await guarded(() => unlink(path))
  },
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
      child.once("error", (error) => finish(() => reject(translate(error))))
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
 * Puerto de resolución de nombres.
 *
 * `ENOTFOUND` (el nombre no existe) y `ENODATA` (existe sin registros de ese tipo) significan «sin
 * direcciones», no «fallo»: un host puede publicar solo `A` o solo `AAAA`. Cualquier otro error se
 * propaga y la capacidad lo trata como denegación, que es su fallo cerrado.
 */
export const nodeResolver: WebResolver = {
  async resolve(hostname) {
    const resolver = new Resolver({ timeout: 5_000, tries: 1 })
    const addresses: string[] = []
    for (const type of ["resolve4", "resolve6"] as const) {
      try {
        addresses.push(...(await resolver[type](hostname)))
      } catch (error) {
        if (!isCode(error, "ENOTFOUND") && !isCode(error, "ENODATA")) throw translate(error)
      }
    }
    return addresses
  },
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
    void respond(request, response, handler)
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
