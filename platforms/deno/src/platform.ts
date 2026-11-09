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
import type { LocalFileSystemPort } from "@rorqual/harness"
import type { PathPort } from "@rorqual/harness"
import type { CommandRunner } from "@rorqual/harness"
import type { McpStdioPort } from "@rorqual/harness"
import type { ServeFn } from "@rorqual/harness"
import type { SessionFileSystem } from "@rorqual/harness"

/** Semántica de rutas del proceso: la que la política de roots aplica. */
export const denoPathStyle = Deno.build.os === "windows" ? "win32" : "posix"

/**
 * Puerto de filesystem real.
 *
 * Los errores de Deno llegan con los `name` que la capacidad traduce (`NotFound`,
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`), así que el contrato de
 * `LocalFileSystemPort` se cumple sin traducción intermedia.
 */
export const denoFileSystem: LocalFileSystemPort = {
  pathStyle: denoPathStyle,
  realPath: (path) => Deno.realPath(path),
  async stat(path) {
    const info = await Deno.stat(path)
    return { size: info.size, isFile: info.isFile, isDirectory: info.isDirectory }
  },
  readFile: (path) => Deno.readFile(path),
  writeFile: (path, bytes) => Deno.writeFile(path, bytes),
  async readDir(path) {
    const names: string[] = []
    for await (const entry of Deno.readDir(path)) names.push(entry.name)
    return names
  },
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
 * Puerto de procesos real.
 *
 * `clearEnv` y `stdin: "null"` son deliberados: el proceso recibe exactamente el entorno que la
 * capacidad filtró y no puede leer la entrada estándar del harness —una CLI interactiva no debe
 * ceder su terminal a un comando—. `signal` ata la vida del proceso al plazo y a la cancelación.
 */
export const denoCommandRunner: CommandRunner = {
  async run(spec) {
    const command = new Deno.Command(spec.command, {
      args: [...spec.args],
      cwd: spec.cwd,
      env: { ...spec.env },
      clearEnv: true,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: spec.signal,
    })
    const output = await command.output()
    return { code: output.code, stdout: output.stdout, stderr: output.stderr }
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

async function* readStdinLines(signal: AbortSignal): AsyncGenerator<string> {
  const reader = Deno.stdin.readable.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  const cancel = () => void reader.cancel()
  signal.addEventListener("abort", cancel, { once: true })
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) yield line.replace(/\r$/, "")
    }
    if (buffer) yield buffer.replace(/\r$/, "")
  } finally {
    signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}
