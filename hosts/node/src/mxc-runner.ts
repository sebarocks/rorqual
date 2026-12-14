/**
 * Puente efímero `mxc-runner` para Node y Bun (Windows 11 24H2+, **P37**).
 *
 * Recibe los flags generados por `mxcBackend.confine()` en `@rorqual/sandbox`, crea el directorio
 * scratch privado fuera del workspace, escribe `request.json`, lanza `wxc-exec.exe <request.json>`
 * y limpia el scratch al terminar. No importa `@rorqual/harness` ni `@rorqual/launcher`.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { executeMxcRunner, type MxcRunnerIo } from "@rorqual/sandbox"

const decoder = new TextDecoder("utf-8")

/** Construye el puerto de I/O de `node:*` (Node y Bun) para `executeMxcRunner`. */
export function createNodeMxcRunnerIo(): MxcRunnerIo {
  return {
    env() {
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(process.env)) {
        if (typeof value === "string") result[key] = value
      }
      return result
    },
    randomId: () => randomUUID(),
    async mkdir(path) {
      await mkdir(path, { recursive: true })
    },
    async writeTextFile(path, content) {
      await writeFile(path, content, "utf8")
    },
    async readTextFile(path) {
      try {
        return await readFile(path, "utf8")
      } catch (error) {
        if (isNotFound(error)) return undefined
        throw error
      }
    },
    async listFiles(directory) {
      try {
        const entries = await readdir(directory, { withFileTypes: true })
        return entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
      } catch {
        return []
      }
    },
    async removeTree(path) {
      try {
        await rm(path, { recursive: true, force: true })
      } catch {
        // Mejor esfuerzo: el directorio pudo no llegar a crearse o ya fue retirado.
      }
    },
    exec(command, args, options) {
      return new Promise((resolveRun, rejectRun) => {
        const child = spawn(command, [...args], {
          cwd: options.cwd,
          env: { ...options.env },
          stdio: ["ignore", "inherit", "pipe"],
          windowsHide: true,
        })
        const stderrChunks: Uint8Array[] = []
        let settled = false
        const onSignal = (): void => killChildTree(child)
        const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGBREAK"]
        const installed: NodeJS.Signals[] = []
        for (const signal of signals) {
          try {
            process.on(signal, onSignal)
            installed.push(signal)
          } catch {
            // Señal no soportada en este SO.
          }
        }
        const finish = (action: () => void): void => {
          if (settled) return
          settled = true
          for (const signal of installed) {
            process.off(signal, onSignal)
          }
          action()
        }
        child.stderr?.on("data", (chunk: Uint8Array) => stderrChunks.push(chunk))
        child.once("error", (error) => finish(() => rejectRun(error)))
        child.once("close", (code) =>
          finish(() =>
            resolveRun({
              code: code ?? 1,
              stderr: decoder.decode(concatBytes(stderrChunks)),
            })
          ))
      })
    },
    writeStderr(text) {
      process.stderr.write(text)
    },
  }
}

function killChildTree(child: ChildProcess): void {
  const pid = child.pid
  if (pid === undefined) return
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
      .once("error", () => child.kill())
    return
  }
  try {
    child.kill("SIGTERM")
  } catch {
    // El hijo ya terminó.
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((size, chunk) => size + chunk.byteLength, 0)
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

function isMainEntry(): boolean {
  const entry = process.argv[1]
  if (typeof entry !== "string" || entry.length === 0) return false
  try {
    return pathToFileURL(resolve(entry)).href === import.meta.url
  } catch {
    return false
  }
}

if (isMainEntry()) {
  const io = createNodeMxcRunnerIo()
  try {
    process.exitCode = await executeMxcRunner(process.argv.slice(2), io)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    io.writeStderr(`mxc-runner: ${message}\n`)
    process.exitCode = 1
  }
}
