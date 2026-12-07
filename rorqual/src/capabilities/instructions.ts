/**
 * Plugin de contexto: instrucciones del proyecto (M8).
 *
 * Carga `AGENTS.md`/`CLAUDE.md` del workspace y de sus ancestros, con un archivo global opcional, y
 * las registra como sección `project_context` del prompt. El contenido queda persistido en el
 * mensaje `system`, así que el replay lo reconstruye y la compactación no lo pierde.
 *
 * El descubrimiento y la lectura van por `LocalFileSystemPort`: el harness no conoce APIs de host. Sin
 * puerto no hay sección (falla suave), y un archivo ilegible se omite en vez de romper la sesión.
 * La recarga en caliente y el descubrimiento de subdirectorios quedan como deuda (P12).
 */
import type { Component } from "../contracts.ts"
import type { PromptService } from "../contracts.ts"
import { PROMPT_ORDERS } from "../prompt.ts"
import type { SessionConfig } from "../sessions.ts"
import type { LocalFileSystemPort } from "./fs-local.ts"
import { ancestorDirectories, type PathStyle } from "./paths.ts"

const DEFAULT_FILES = ["AGENTS.md", "CLAUDE.md"]
const DEFAULT_MAX_BYTES = 32 * 1024
const STRICT = new TextDecoder("utf-8", { fatal: true })
const LENIENT = new TextDecoder("utf-8", { fatal: false })
const ENCODER = new TextEncoder()

export interface InstructionsOptions {
  /**
   * Puerto de filesystem del host. **Opcional**: sin él no se carga nada y el componente no aporta
   * sección, de modo que una composición sin instrucciones sigue siendo válida.
   */
  readonly fileSystem?: LocalFileSystemPort
  /** Nombres candidatos por directorio, en orden de preferencia. Por defecto `AGENTS.md`, `CLAUDE.md`. */
  readonly fileNames?: readonly string[]
  /** Presupuesto total en bytes, con truncado determinista. Por defecto 32 KiB. */
  readonly maxBytes?: number
  /** Archivo global (home del harness) que se lee antes que la cadena del proyecto. */
  readonly globalFile?: string
}

/**
 * Publica la sección `project_context` con las instrucciones descubiertas.
 *
 * La sección se registra una sola vez al montar la sesión: la recarga en caliente no forma parte de
 * esta entrega, y el contenido ya queda durable en el `.jsonl` para el replay.
 */
export function instructionsComponent(options: InstructionsOptions = {}): Component {
  const fileNames = options.fileNames ?? DEFAULT_FILES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  if (!Array.isArray(fileNames) || fileNames.length === 0) {
    throw new TypeError("instructions requires at least one file name")
  }
  for (const name of fileNames) {
    if (typeof name !== "string" || name.length === 0) {
      throw new TypeError("instructions file names must be non-empty strings")
    }
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("instructions maxBytes must be a positive integer")
  }
  if (options.globalFile !== undefined && options.globalFile.length === 0) {
    throw new TypeError("instructions globalFile must be a non-empty string")
  }

  return {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx, config) {
      const session = config as SessionConfig
      const body = await loadInstructions(options, session.workspace)
      if (body === undefined) return
      const prompt = ctx.get("prompt") as PromptService
      yield prompt.section({
        name: "project_context",
        order: PROMPT_ORDERS.INSTRUCTIONS,
        text: body,
      })
    },
  }
}

/** Descubre, lee y renderiza las instrucciones; `undefined` si no hay ninguna. */
async function loadInstructions(
  options: InstructionsOptions,
  workspace: string | undefined,
): Promise<string | undefined> {
  const port = options.fileSystem
  if (port === undefined) return undefined
  const fileNames = options.fileNames ?? DEFAULT_FILES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES

  // El global va primero y la cadena del proyecto de raíz a workspace, de modo que lo más específico
  // queda al final: el orden declara la precedencia sin merge semántico.
  const candidates: string[] = []
  if (options.globalFile !== undefined) candidates.push(options.globalFile)
  if (workspace !== undefined) {
    for (const directory of [...ancestorDirectories(workspace, port.pathStyle)].reverse()) {
      for (const name of fileNames) {
        const path = joinPath(directory, name, port.pathStyle)
        if (await exists(port, path)) {
          candidates.push(path)
          break
        }
      }
    }
  }
  if (candidates.length === 0) return undefined

  const parts: string[] = []
  let remaining = maxBytes
  for (const path of candidates) {
    if (remaining <= 0) break
    const text = await readText(port, path)
    if (text === undefined || text.trim().length === 0) continue
    const entry = `Instructions from: ${path}\n${text.trim()}`
    const bytes = ENCODER.encode(entry).byteLength
    if (bytes <= remaining) {
      parts.push(entry)
      remaining -= bytes
      continue
    }
    // Truncado determinista: se corta por bytes y se tolera un code point partido al decodificar.
    const clipped = LENIENT.decode(ENCODER.encode(entry).slice(0, remaining))
    parts.push(`${clipped}\n[instructions truncated: budget of ${maxBytes} bytes exhausted]`)
    remaining = 0
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined
}

/** `true` si la ruta se puede leer como archivo; un error del puerto cuenta como ausente. */
async function exists(port: LocalFileSystemPort, path: string): Promise<boolean> {
  try {
    const stat = await port.stat(path)
    return stat.isFile
  } catch {
    return false
  }
}

async function readText(port: LocalFileSystemPort, path: string): Promise<string | undefined> {
  try {
    return STRICT.decode(await port.readFile(path))
  } catch {
    // Un archivo binario o ilegible se omite: no puede impedir que la sesión arranque.
    return undefined
  }
}

/** Une un directorio y un nombre con el separador del host. */
function joinPath(directory: string, name: string, style: PathStyle): string {
  const separator = style === "win32" ? "\\" : "/"
  const base = directory.replace(/[\\/]+$/, "")
  if (base.length === 0) return `${separator}${name}`
  return `${base}${separator}${name}`
}
