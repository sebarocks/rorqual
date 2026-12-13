/**
 * Puente efímero `mxc-runner` para Deno (Windows 11 24H2+, **P37**).
 *
 * Recibe los flags generados por `mxcBackend.confine()` en `@rorqual/sandbox`, crea el directorio
 * scratch privado fuera del workspace, escribe `request.json`, lanza `wxc-exec.exe <request.json>`
 * y limpia el scratch al terminar. No importa `@rorqual/harness` ni `@rorqual/launcher`.
 */
import { executeMxcRunner, type MxcRunnerIo } from "@rorqual/sandbox"

const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8")

/** Construye el puerto de I/O de Deno para `executeMxcRunner`. */
export function createDenoMxcRunnerIo(): MxcRunnerIo {
  return {
    env: () => Deno.env.toObject(),
    randomId: () => crypto.randomUUID(),
    async mkdir(path) {
      await Deno.mkdir(path, { recursive: true })
    },
    async writeTextFile(path, content) {
      await Deno.writeTextFile(path, content)
    },
    async readTextFile(path) {
      try {
        return await Deno.readTextFile(path)
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return undefined
        throw error
      }
    },
    async listFiles(directory) {
      const names: string[] = []
      try {
        for await (const entry of Deno.readDir(directory)) {
          if (entry.isFile) names.push(entry.name)
        }
      } catch {
        return []
      }
      return names
    },
    async removeTree(path) {
      try {
        await Deno.remove(path, { recursive: true })
      } catch {
        // Mejor esfuerzo: el directorio pudo no llegar a crearse o ya fue retirado.
      }
    },
    async exec(command, args, options) {
      const child = new Deno.Command(command, {
        args: [...args],
        cwd: options.cwd,
        env: { ...options.env },
        clearEnv: true,
        stdin: "null",
        stdout: "inherit",
        stderr: "piped",
      }).spawn()
      const onSignal = (): void => {
        try {
          child.kill()
        } catch {
          // El hijo ya terminó.
        }
      }
      const signals: Deno.Signal[] = ["SIGINT", "SIGTERM", "SIGBREAK"]
      const installed: Deno.Signal[] = []
      for (const signal of signals) {
        try {
          Deno.addSignalListener(signal, onSignal)
          installed.push(signal)
        } catch {
          // Señal no disponible en este SO.
        }
      }
      try {
        const [status, stderrBytes] = await Promise.all([
          child.status,
          readAll(child.stderr),
        ])
        return { code: status.code, stderr: decoder.decode(stderrBytes) }
      } finally {
        for (const signal of installed) {
          try {
            Deno.removeSignalListener(signal, onSignal)
          } catch {
            // Ignora si el listener ya se retiró.
          }
        }
      }
    },
    writeStderr(text) {
      Deno.stderr.writeSync(encoder.encode(text))
    },
  }
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

if (import.meta.main) {
  const io = createDenoMxcRunnerIo()
  try {
    Deno.exitCode = await executeMxcRunner(Deno.args, io)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    io.writeStderr(`mxc-runner: ${message}\n`)
    Deno.exitCode = 1
  }
}
