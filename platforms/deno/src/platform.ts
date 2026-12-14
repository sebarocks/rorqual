/**
 * Plataforma Deno: los puertos reales que antes eran el default dentro de cada capacidad.
 *
 * Es un paquete propio (`@rorqual/platform-deno`), fuera del harness: el harness **no lo importa**,
 * lo importa el entrypoint que elige host (`import ... from "@rorqual/platform-deno"`), de modo que
 * el harness se puede bundlear para otro runtime sin arrastrar `Deno.*`. La regla es de una sola
 * dirección: la plataforma depende del harness, nunca al revés.
 *
 * Cada export es un puerto ya construido. La composición los pasa explícitamente, así que no hay
 * detección de globals ni defaults mágicos:
 *
 * ```ts
 * import {
 *   denoCommandRunner,
 *   denoEnvironment,
 *   denoFileSystem,
 *   denoPathPort,
 *   denoServe,
 *   denoSessionFileSystem,
 *   denoStdin,
 * } from "@rorqual/platform-deno"
 * ```
 *
 * Un host sin alguna de estas capacidades no las exporta y la composición falla cerrado al no
 * poder pasar el puerto: eso es un perfil, no un fallo de portabilidad.
 */
import type { StdinPort } from "@rorqual/harness"
import type { TerminalPort } from "@rorqual/harness"
import type { LocalFileSystemPort } from "@rorqual/harness"
import type { PathPort } from "@rorqual/harness"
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
export const denoPathStyle = Deno.build.os === "windows" ? "win32" : "posix"

/** Nombre del temporal de una publicación atómica: mismo directorio y exclusivo (D241). */
function temporaryPath(path: string): string {
  return `${path}.tmp-${crypto.randomUUID()}`
}

/** Borra el temporal sin enmascarar el error de la operación que lo produjo. */
async function discardTemporary(path: string): Promise<void> {
  try {
    await Deno.remove(path)
  } catch {
    // Ya se publicó con `rename` o nunca llegó a crearse: no hay nada que limpiar.
  }
}

/** Un `lstat` que distingue «ausente» de «presente» sin seguir symlinks. */
async function requireAbsent(path: string): Promise<void> {
  try {
    await Deno.lstat(path)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return
    throw error
  }
  throw new Deno.errors.AlreadyExists(`already exists: ${path}`)
}

/** Conserva el modo POSIX del destino al reemplazarlo; en Windows solo existe el bit de lectura. */
async function preserveMode(temporary: string, path: string): Promise<void> {
  if (Deno.build.os === "windows") return
  try {
    const info = await Deno.stat(path)
    if (info.mode !== null) await Deno.chmod(temporary, info.mode & 0o7777)
  } catch (error) {
    // El destino desapareció entre el `stat` del backend y la publicación: `rename` lo crea.
    if (!(error instanceof Deno.errors.NotFound)) throw error
  }
}

/**
 * Puerto de filesystem real.
 *
 * Los errores de Deno llegan con los `name` que la capacidad traduce (`NotFound`,
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`, `AlreadyExists`,
 * `NotSupported`), así que el contrato de `LocalFileSystemPort` se cumple sin traducción
 * intermedia. `TooLarge` no existe en Deno y lo produce la lectura acotada.
 *
 * `writeFileAtomic` publica un temporal del mismo directorio con `syncData` y lo enlaza (`link`,
 * sin pisar) o lo renombra (`rename`, reemplazo): un lector ve el contenido viejo o el nuevo, nunca
 * un prefijo (D241). Si el host no soporta `link`, la creación comprueba ausencia y usa `rename`,
 * con la ventana entre ambas operaciones documentada en D241.
 */
export const denoFileSystem: LocalFileSystemPort = {
  pathStyle: denoPathStyle,
  realPath: (path) => Deno.realPath(path),
  async stat(path) {
    const info = await Deno.stat(path)
    return { size: info.size, isFile: info.isFile, isDirectory: info.isDirectory }
  },
  async readFile(path, maxBytes) {
    const file = await Deno.open(path, { read: true })
    try {
      // El `stat` del descriptor y la lectura acotada son la misma operación (D242): el tamaño que
      // se comprueba es el del archivo que se va a leer, no el de un `stat` previo por nombre.
      const info = await file.stat()
      if (maxBytes !== undefined && info.size > maxBytes) throw tooLargePortError(maxBytes)
      const chunks: Uint8Array[] = []
      let total = 0
      const buffer = new Uint8Array(READ_CHUNK)
      while (true) {
        const read = await file.read(buffer)
        if (read === null) break
        total += read
        // El archivo pudo crecer después del `stat`: el tope se comprueba también aquí.
        if (maxBytes !== undefined && total > maxBytes) throw tooLargePortError(maxBytes)
        chunks.push(buffer.slice(0, read))
      }
      return concatBytes(chunks, total)
    } finally {
      file.close()
    }
  },
  async readDir(path) {
    const names: string[] = []
    for await (const entry of Deno.readDir(path)) names.push(entry.name)
    return names
  },
  async writeFileAtomic(path, bytes, options) {
    const temporary = temporaryPath(path)
    const file = await Deno.open(temporary, { write: true, createNew: true })
    try {
      let offset = 0
      while (offset < bytes.length) offset += await file.write(bytes.subarray(offset))
      // El temporal se sincroniza antes de publicarse: el `rename` no espera a que el contenido
      // llegue al disco por sí solo. No se promete el `fsync` del directorio (D241).
      await file.syncData()
    } finally {
      file.close()
    }
    try {
      if (options.replace) {
        await preserveMode(temporary, path)
      } else {
        try {
          await Deno.link(temporary, path)
          return "created"
        } catch (error) {
          if (!(error instanceof Deno.errors.NotSupported)) throw error
          // Sin `link` atómico: comprobar ausencia y publicar con `rename` (ventana de D241).
          await requireAbsent(path)
        }
      }
      await Deno.rename(temporary, path)
      return options.replace ? "replaced" : "created"
    } finally {
      await discardTemporary(temporary)
    }
  },
  makeDir: (path, options) => Deno.mkdir(path, { recursive: options.recursive }),
  remove: (path) => Deno.remove(path),
  rename: (from, to) => Deno.rename(from, to),
  symlink: (target, path) => Deno.symlink(target, path),
}

/** Puerto de rutas para `shell`: el mismo filesystem, que ya satisface `PathPort`. */
export const denoPathPort: PathPort = denoFileSystem

/** Puerto de sesiones: `.jsonl` por sesión sobre el filesystem del proceso. */
export const denoSessionFileSystem: SessionFileSystem = {
  async ensureDirectory(path) {
    await Deno.mkdir(path, { recursive: true })
  },
  async listFiles(path) {
    const files: string[] = []
    for await (const entry of Deno.readDir(path)) {
      if (entry.isFile) files.push(entry.name)
    }
    return files
  },
  async listDirectories(path) {
    const directories: string[] = []
    try {
      for await (const entry of Deno.readDir(path)) {
        if (entry.isDirectory) directories.push(entry.name)
      }
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return []
      throw error
    }
    return directories.sort()
  },
  readTextFile: async (path) => {
    try {
      return await Deno.readTextFile(path)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return undefined
      throw error
    }
  },
  async appendTextFile(path, content) {
    await Deno.writeFile(path, new TextEncoder().encode(content), { append: true, create: true })
  },
  async rename(from, to) {
    try {
      await Deno.rename(from, to)
      return true
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false
      throw error
    }
  },
  remove: (path) => Deno.remove(path),
}

/**
 * Almacén de credenciales del host: `<home>/credentials.json` con `0600` y escritura atómica.
 *
 * El temporal nace con el modo restringido y el `rename` lo publica sin cambiar sus permisos; si el
 * destino existía, el nuevo archivo reemplaza también su modo. El kernel decide el contenido y el
 * orden de resolución; este puerto solo aporta la operación segura del sistema de archivos.
 */
export const denoCredentialFileSystem: CredentialFileSystem = {
  async ensureDirectory(path) {
    await Deno.mkdir(path, { recursive: true })
  },
  async readTextFile(path) {
    try {
      return await Deno.readTextFile(path)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return undefined
      throw error
    }
  },
  async writePrivateFile(path, content) {
    const temporary = `${path}.${crypto.randomUUID()}.tmp`
    try {
      await Deno.writeTextFile(temporary, content, { mode: 0o600, createNew: true })
      await Deno.rename(temporary, path)
    } finally {
      await Deno.remove(temporary).catch(() => undefined)
    }
  },
  async remove(path) {
    try {
      await Deno.remove(path)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return
      throw error
    }
  },
}

/**
 * Lee un secreto sin eco.
 *
 * Con un terminal, `setRaw` y sin escribir los bytes: el valor no queda en la pantalla ni en el
 * historial. Sin terminal —una tubería o una prueba— lee una línea y la devuelve; el EOF y Ctrl-C
 * se informan como ausente. El prompt va por `stderr` para no ensuciar la salida del comando.
 */
export async function denoReadSecret(prompt: string): Promise<string | undefined> {
  const input = Deno.stdin
  Deno.stderr.writeSync(new TextEncoder().encode(prompt))
  const bytes: number[] = []
  const terminal = input.isTerminal()
  if (terminal) input.setRaw(true)
  try {
    while (true) {
      const buffer = new Uint8Array(1)
      const read = await input.read(buffer)
      if (read === null) break
      const byte = buffer[0]
      if (byte === 0x0a || byte === 0x0d) break
      if (byte === 0x03 || byte === 0x04) return undefined
      if (byte === 0x7f || byte === 0x08) {
        bytes.pop()
        continue
      }
      bytes.push(byte)
    }
  } finally {
    if (terminal) input.setRaw(false)
    Deno.stderr.writeSync(new TextEncoder().encode("\n"))
  }
  if (bytes.length === 0) return undefined
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/**
 * Lee un flujo hasta EOF o hasta que la señal se aborte.
 *
 * Al abortar se cancela el lector en lugar de esperar EOF: si el comando bifurcó un descendiente
 * que heredó los pipes (como hace `dash` en `sh -c`), `Deno.Command.output()` quedaría esperando al
 * nieto aunque el hijo directo ya haya muerto.
 */
async function readStreamUntilAbort(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener("abort", onAbort, { once: true })
  if (signal.aborted) onAbort()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
  } catch {
    // Cancelar el lector al abortar puede rechazar una lectura en vuelo; se devuelve lo leído.
  } finally {
    signal.removeEventListener("abort", onAbort)
    reader.releaseLock()
  }
  return concatBytes(chunks, total)
}

/**
 * Puerto de procesos real.
 *
 * `clearEnv` y `stdin: "null"` son deliberados: el proceso recibe exactamente el entorno que la
 * capacidad filtró y no puede leer la entrada estándar del harness —una CLI interactiva no debe
 * ceder su terminal a un comando—. Al abortar la señal se envía `SIGTERM` al hijo directo y se
 * cancelan los lectores de `stdout`/`stderr` para que la promesa se asiente aunque un nieto
 * conserve los pipes abiertos (P9.9: `Deno.Command` no expone grupos de procesos).
 */
export const denoCommandRunner: CommandRunner = {
  async run(spec) {
    spec.signal.throwIfAborted()
    const child = new Deno.Command(spec.command, {
      args: [...spec.args],
      cwd: spec.cwd,
      env: { ...spec.env },
      clearEnv: true,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn()
    const onAbort = (): void => {
      if (Deno.build.os === "windows") {
        try {
          new Deno.Command("taskkill", {
            args: ["/pid", String(child.pid), "/T", "/F"],
            stdin: "null",
            stdout: "null",
            stderr: "null",
          }).spawn()
          return
        } catch {
          // Sin permiso para `taskkill` o binario ausente: mata al hijo directo.
        }
      }
      try {
        child.kill("SIGTERM")
      } catch {
        // El proceso ya terminó en la carrera con la señal.
      }
    }
    spec.signal.addEventListener("abort", onAbort, { once: true })
    if (spec.signal.aborted) onAbort()
    try {
      const [status, stdout, stderr] = await Promise.all([
        child.status,
        readStreamUntilAbort(child.stdout, spec.signal),
        readStreamUntilAbort(child.stderr, spec.signal),
      ])
      return { code: status.code, stdout, stderr }
    } finally {
      spec.signal.removeEventListener("abort", onAbort)
    }
  },
}

/**
 * Entorno del proceso, del que `shell` copia las variables de su allowlist.
 *
 * Sin permiso de lectura del entorno lanza: la capacidad traduce el error y el proceso no arranca
 * con un entorno que la composición creía poblado.
 */
export const denoEnvironment = (): Readonly<Record<string, string>> => Deno.env.toObject()

/** Bind del servidor HTTP sobre `Deno.serve`. */
export const denoServe: ServeFn = (options, handler) => Deno.serve(options, handler)

/**
 * Puerto MCP: proceso bidireccional con `stdin`, `stdout` y `stderr` canalizados.
 *
 * `clearEnv` y el entorno explícito son deliberados, como en `denoCommandRunner`: el servidor recibe
 * exactamente lo que la capacidad filtró. `signal` mata el proceso al abortarse.
 */
export const denoMcpStdio: McpStdioPort = {
  spawn(spec) {
    const child = new Deno.Command(spec.command, {
      args: [...spec.args],
      cwd: spec.cwd,
      env: { ...spec.env },
      clearEnv: true,
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
      signal: spec.signal,
    }).spawn()
    const stdin = child.stdin.getWriter()
    const stdout = child.stdout.getReader()
    return Promise.resolve({
      async write(bytes) {
        await stdin.write(bytes)
      },
      async read() {
        const { value, done } = await stdout.read()
        return done ? null : value
      },
      stderr: child.stderr,
      exited: child.status.then((status) => status.code),
      kill: () => child.kill(),
    })
  },
}

/** Entrada de líneas de la CLI sobre la entrada estándar del proceso. */
export const denoStdin: StdinPort = (signal) => readStdinLines(signal)

/**
 * Líneas y texto incompleto que un consumidor anterior no llegó a entregar.
 *
 * `terminal.ask` pide una línea por vez y cierra el generador después de la primera; sin este
 * estado, cada llamada volvía a adquirir `Deno.stdin.readable` y la anterior dejaba la tubería
 * bloqueada (`ReadableStream is already locked`). También conserva las líneas que llegaron en el
 * mismo trozo de entrada, para que escribir o pegar varias seguidas no pierda ninguna.
 */
const pendingLines: string[] = []
let pendingText = ""

async function* readStdinLines(signal: AbortSignal): AsyncGenerator<string> {
  const reader = Deno.stdin.readable.getReader()
  const decoder = new TextDecoder()
  let buffer = pendingText
  pendingText = ""
  let done = false
  const cancel = () => void reader.cancel()
  signal.addEventListener("abort", cancel, { once: true })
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
    signal.removeEventListener("abort", cancel)
    pendingText = buffer
    try {
      reader.releaseLock()
    } catch {
      // Una lectura cancelada por abort puede seguir pendiente; la entrada ya no se reutiliza.
    }
  }
}

/** Codificador del prompt: la terminal es texto UTF-8. */
const TERMINAL_ENCODER = new TextEncoder()

/** Hechos que el modo `ask` puede pedir; cualquier otro nombre se ignora. */
const TERMINAL_FACTS: Readonly<Record<string, () => string | undefined>> = {
  os: () => Deno.build.os,
  arch: () => Deno.build.arch,
  shell: () => baseName(readEnvironmentVariable("SHELL") ?? readEnvironmentVariable("COMSPEC")),
  term: () => cleanFact(readEnvironmentVariable("TERM")),
  locale: () => cleanFact(readEnvironmentVariable("LC_ALL") ?? readEnvironmentVariable("LANG")),
  "no-color": () => cleanFact(readEnvironmentVariable("NO_COLOR")),
}

/** Terminal interactivo del proceso: prompt, una línea y hechos allowlisted. */
const DENO_INTERACTIVE = Deno.stdin.isTerminal() && Deno.stdout.isTerminal()

export const denoTerminal: TerminalPort = {
  interactive: DENO_INTERACTIVE,
  columns: denoColumns(),
  facts(names) {
    const facts: Record<string, string> = {}
    for (const name of names) {
      const value = TERMINAL_FACTS[name]?.()
      if (value !== undefined) facts[name] = value
    }
    return facts
  },
  async ask(prompt, signal) {
    if (DENO_INTERACTIVE) {
      try {
        Deno.stdout.writeSync(TERMINAL_ENCODER.encode(prompt))
      } catch {
        // Un stdout cerrado no debe impedir leer la pregunta.
      }
    }
    for await (const line of denoStdin(signal)) return line
    return undefined
  },
}

/** Ancho del terminal, si lo hay. */
function denoColumns(): number | undefined {
  if (!Deno.stdout.isTerminal()) return undefined
  try {
    return Deno.consoleSize().columns
  } catch {
    return undefined
  }
}

/** Lee una variable del entorno sin exigir permiso al cargar el módulo. */
function readEnvironmentVariable(name: string): string | undefined {
  try {
    return Deno.env.get(name)
  } catch {
    return undefined
  }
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
