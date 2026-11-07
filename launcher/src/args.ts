/**
 * Gramática de la línea de comandos y construcción de la selección.
 *
 * El lanzador interpreta **solo hasta el primer token que no reconoce**: antes del modo acepta
 * `--help`, `--version`, `--list-modes` y `--show`; el primer token que no empieza por `-` es el
 * modo, y a partir de ahí todo es del modo. La selección es dato y los secretos viajan aparte.
 */
import { isJsonSerializable } from "@rorqual/harness"
import { DEFAULT_SESSION_DIRECTORY, type ExecutionMode } from "@rorqual/harness"
import type {
  Composition,
  FlagSpec,
  LauncherPorts,
  ModeRegistry,
  Parsed,
  Secrets,
  Selection,
  SelectionRoot,
} from "./contracts.ts"
import { invalidSelectionError, unknownModeError, usageError } from "./errors.ts"

/** Flags que comparten todos los modos y que aterrizan en `Selection.root`. */
export const ROOT_FLAGS: readonly FlagSpec[] = [
  {
    name: "sessions",
    kind: "string",
    description: "Directorio donde viven las sesiones",
    default: DEFAULT_SESSION_DIRECTORY,
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--sessions requires a non-empty directory")
      }
    },
  },
  {
    name: "execution-mode",
    kind: "string",
    description: "Modo de ejecución de las sesiones nuevas",
    default: "full",
    validate: (value) => {
      const mode = value as ExecutionMode
      if (mode !== "read-only" && mode !== "workspace-write" && mode !== "full") {
        throw usageError("--execution-mode must be read-only, workspace-write or full")
      }
    },
  },
]

/** Convierte el nombre de un flag a la clave de `Selection.options` (`no-sse` → `noSse`). */
export function flagKey(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())
}

/**
 * Comprueba que el registro es coherente antes de interpretar nada.
 *
 * Un error aquí es un defecto de composición, no de la línea de comandos: el nombre del modo debe
 * coincidir con su clave, los flags no se repiten y un modo no puede declarar los flags del árbol
 * raíz.
 */
export function validateRegistry<P extends LauncherPorts>(registry: ModeRegistry<P>): void {
  for (const [key, composition] of registry) {
    if (composition.name !== key) {
      throw new TypeError(
        `mode registry key "${key}" does not match composition name "${composition.name}"`,
      )
    }
    const seen = new Set<string>()
    for (const flag of composition.flags) {
      if (seen.has(flag.name)) {
        throw new TypeError(`mode "${key}" declares flag "--${flag.name}" more than once`)
      }
      seen.add(flag.name)
      if (ROOT_FLAGS.some((root) => root.name === flag.name)) {
        throw new TypeError(`mode "${key}" cannot redeclare the launcher flag "--${flag.name}"`)
      }
    }
  }
}

/**
 * Interpreta la línea de comandos.
 *
 * Devuelve una selección con secretos, un comando de presentación (`--help`, `--version`,
 * `--list-modes`) o la selección de `--show`. No monta nada y no lee el entorno.
 */
export function parse<P extends LauncherPorts>(
  argv: readonly string[],
  registry: ModeRegistry<P>,
): Parsed {
  validateRegistry(registry)
  const known = modeNames(registry)
  if (argv.length === 0) {
    throw usageError(`missing mode; known modes: ${known.join(", ")}`)
  }
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith("-")) {
      const composition = registry.get(token)
      if (!composition) throw unknownModeError(token, known)
      return parseMode(composition, argv.slice(index + 1))
    }
    if (token === "--help") {
      const next = argv[index + 1]
      const mode = next !== undefined && !next.startsWith("-") && registry.has(next)
        ? next
        : undefined
      return mode === undefined ? { kind: "help" } : { kind: "help", mode }
    }
    if (token === "--version") return { kind: "version" }
    if (token === "--list-modes") return { kind: "list-modes" }
    if (token === "--show") {
      const mode = argv[index + 1]
      if (mode === undefined || mode.startsWith("-")) {
        throw usageError("--show requires a mode")
      }
      const composition = registry.get(mode)
      if (!composition) throw unknownModeError(mode, known)
      const rest = argv.slice(index + 2)
      if (rest.includes("--help")) return { kind: "help", mode }
      const { selection, secrets } = parseModeFlags(composition, rest)
      return { kind: "show", selection, secrets }
    }
    throw usageError(`unknown option: ${token}`)
  }
  throw usageError(`missing mode; known modes: ${known.join(", ")}`)
}

function parseMode<P extends LauncherPorts>(
  composition: Composition<P>,
  tokens: readonly string[],
): Parsed {
  if (tokens.includes("--help")) return { kind: "help", mode: composition.name }
  const { selection, secrets } = parseModeFlags(composition, tokens)
  return { kind: "selection", selection, secrets }
}

interface ParsedFlags {
  readonly selection: Selection
  readonly secrets: Secrets
}

function parseModeFlags<P extends LauncherPorts>(
  composition: Composition<P>,
  tokens: readonly string[],
): ParsedFlags {
  const specs = [...ROOT_FLAGS, ...composition.flags]
  const byName = new Map(specs.map((spec) => [spec.name, spec]))
  const provided = new Map<string, unknown>()
  const secrets: Record<string, string> = {}
  const seen = new Set<string>()

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (!token.startsWith("--")) {
      throw usageError(`unexpected argument for mode "${composition.name}": ${token}`)
    }
    const equals = token.indexOf("=")
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals)
    const spec = byName.get(name)
    if (!spec) throw usageError(`unknown option for mode "${composition.name}": --${name}`)
    if (seen.has(name)) throw usageError(`--${name} was given more than once`)
    seen.add(name)
    if (spec.kind === "boolean") {
      const inline = equals === -1 ? undefined : token.slice(equals + 1)
      provided.set(name, readBoolean(spec, inline))
      continue
    }
    const raw = equals === -1 ? readNext(tokens, ++index, spec.name) : token.slice(equals + 1)
    const value = readValue(spec, raw)
    if (spec.secret) {
      secrets[flagKey(name)] = String(value)
      continue
    }
    provided.set(name, value)
  }

  const root = readRoot(provided)
  const options: Record<string, unknown> = {}
  for (const spec of specs) {
    if (ROOT_FLAGS.includes(spec) || spec.secret) continue
    const value = provided.has(spec.name) ? provided.get(spec.name) : spec.default
    if (value !== undefined) options[flagKey(spec.name)] = value
  }
  const selection: Selection = { v: 1, mode: composition.name, root, options }
  composition.validate?.(selection.options, secrets)
  if (!isJsonSerializable(selection)) {
    throw invalidSelectionError(
      `the selection for mode "${composition.name}" is not JSON serializable`,
    )
  }
  return { selection, secrets: Object.freeze(secrets) }
}

function readRoot(provided: ReadonlyMap<string, unknown>): SelectionRoot {
  const sessions = ROOT_FLAGS.find((flag) => flag.name === "sessions")?.default
  const executionMode = ROOT_FLAGS.find((flag) => flag.name === "execution-mode")?.default
  return {
    sessions: String(provided.get("sessions") ?? sessions),
    executionMode: (provided.get("execution-mode") ?? executionMode) as ExecutionMode,
  }
}

function readNext(tokens: readonly string[], index: number, name: string): string {
  const next = tokens[index]
  if (next === undefined || next.startsWith("--")) {
    throw usageError(`--${name} requires a value`)
  }
  return next
}

function readBoolean(spec: FlagSpec, inline: string | undefined): boolean {
  if (inline === undefined) return true
  if (inline === "true") return true
  if (inline === "false") return false
  throw usageError(`--${spec.name} does not take a value`)
}

function readValue(spec: FlagSpec, raw: string): unknown {
  if (spec.kind === "string") {
    if (raw.length === 0) throw usageError(`--${spec.name} requires a value`)
    spec.validate?.(raw)
    return raw
  }
  if (spec.kind === "number") {
    const value = Number(raw)
    if (!Number.isInteger(value)) {
      throw usageError(`--${spec.name} must be an integer, got "${raw}"`)
    }
    spec.validate?.(value)
    return value
  }
  if (spec.kind === "list") {
    const items = raw.split(",").map((item) => item.trim()).filter((item) => item.length > 0)
    spec.validate?.(items)
    return items
  }
  throw usageError(`--${spec.name} requires a value`)
}

/** Modos que el lanzador entiende; el orden de la ayuda es estable. */
export function modeNames(registry: ReadonlyMap<string, unknown>): readonly string[] {
  return [...registry.keys()].sort()
}
