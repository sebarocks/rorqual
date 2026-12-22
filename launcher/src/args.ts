/**
 * Gramática de la línea de comandos y construcción de la selección.
 *
 * El lanzador interpreta **solo hasta el primer token que no reconoce**: antes del modo acepta
 * `--help`, `--version`, `--list-modes` y `--show`; el primer token que no empieza por `-` es el
 * modo, y a partir de ahí todo es del modo. La selección es dato y los secretos viajan aparte.
 */
import { EXECUTION_MODES, isJsonSerializable, isProfileName } from "@rorqual/harness"
import type { ExecutionMode } from "@rorqual/harness"
import type {
  Composition,
  FlagSpec,
  LauncherPorts,
  ModeRegistry,
  Parsed,
  Secrets,
  Selection,
  SelectionRoot,
  SelectionSeed,
} from "./contracts.ts"
import { invalidSelectionError, unknownModeError, usageError } from "./errors.ts"

/**
 * Flags que comparten todos los modos.
 *
 * Casi todos aterrizan en `Selection.root`; `--approve-all` aterriza en `Selection.capabilities`
 * (`approval.auto: true`) porque es una decisión sobre la autoridad de la sesión, no sobre el árbol
 * del proceso.
 */
export const ROOT_FLAGS: readonly FlagSpec[] = [
  {
    name: "sessions",
    kind: "string",
    description: "Directorio de sesiones; por defecto, el del home o el modo local",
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
  {
    name: "max-execution-mode",
    kind: "string",
    description: "Techo de modo de ejecución; sin él rige el default de ejecución",
    validate: (value) => {
      const mode = value as ExecutionMode
      if (mode !== "read-only" && mode !== "workspace-write" && mode !== "full") {
        throw usageError("--max-execution-mode must be read-only, workspace-write or full")
      }
    },
  },
  {
    name: "approve-all",
    kind: "boolean",
    description: "Autoriza sin preguntar las operaciones de la sesión; cada una queda auditada",
    default: false,
  },
  {
    name: "local",
    kind: "boolean",
    description: "Sesiones, extensiones y reglas bajo <workspace>/.rorqual (D119)",
    default: false,
  },
  {
    name: "verbose",
    kind: "boolean",
    description: "Diagnóstico de proveedores: imprime ruta, origen y estado de cada petición",
    default: false,
  },
  {
    name: "provider",
    kind: "string",
    description: "Ruta (proveedor) del modelo; forma par con --model (D275)",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--provider requires a non-empty route id")
      }
    },
  },
  {
    name: "model",
    kind: "string",
    description: "Modelo exacto que la ruta entiende, sin normalizar (D268)",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--model requires a non-empty model id")
      }
    },
  },
  {
    name: "dialect",
    kind: "string",
    description: "Dialecto explícito; sin él decide el plugin de la ruta (M0b)",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--dialect requires a non-empty dialect id")
      }
    },
  },
  {
    name: "routing",
    kind: "list",
    description: "Sufijos de ruteo que se agregan al modelo; los valida el plugin de la ruta (M3)",
    validate: (value) => {
      const items = Array.isArray(value) ? value : []
      if (items.length === 0) throw usageError("--routing requires at least one suffix")
      for (const item of items) {
        if (typeof item !== "string" || !/^[a-z][a-z0-9-]*$/.test(item)) {
          throw usageError(`invalid routing suffix: "${String(item)}"; use a-z, 0-9 or -`)
        }
      }
    },
  },
  {
    name: "json",
    kind: "boolean",
    description: "Imprime el cierre de --show como JSON (solo con --show)",
    default: false,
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
  if (registry.has("providers")) {
    throw new TypeError(
      'the name "providers" is reserved for the launcher command; a mode cannot use it',
    )
  }
  if (registry.has("migrate-home")) {
    throw new TypeError(
      'the name "migrate-home" is reserved for the launcher command; a mode cannot use it',
    )
  }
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
 * `--list-modes`, `--list-profiles`) o la selección de `--show`. No monta nada, no lee el entorno y
 * no lee archivos: la semilla de un perfil entra como dato y solo rellena defaults, así que un flag
 * explícito siempre gana.
 */
export function parse<P extends LauncherPorts>(
  argv: readonly string[],
  registry: ModeRegistry<P>,
  seed?: SelectionSeed,
): Parsed {
  validateRegistry(registry)
  const known = modeNames(registry)
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith("-")) {
      // `providers` y `migrate-home` son comandos antes del modo (D279, D319).
      if (token === "providers") return parseProviders(argv.slice(index + 1))
      if (token === "migrate-home") return parseMigrateHome(argv.slice(index + 1))
      const composition = registry.get(token)
      if (!composition) throw unknownModeError(token, known)
      return parseMode(composition, argv.slice(index + 1), seed)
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
    if (token === "--list-profiles") return { kind: "list-profiles" }
    if (token === "--show") {
      const mode = argv[index + 1]
      if (mode === undefined || mode.startsWith("-")) {
        throw usageError("--show requires a mode")
      }
      const composition = registry.get(mode)
      if (!composition) throw unknownModeError(mode, known)
      const rest = argv.slice(index + 2)
      if (rest.includes("--help")) return { kind: "help", mode }
      // `--json` es presentación: se aparta antes de las flags del modo para que no entre en la
      // selección, que es dato y no lleva la forma en que se imprime.
      const json = rest.includes("--json")
      const flags = rest.filter((token) => token !== "--json")
      const { selection, secrets, notices } = parseModeFlags(composition, flags, seed)
      return {
        kind: "show",
        selection,
        secrets,
        json,
        ...(notices === undefined ? {} : { notices }),
      }
    }
    throw usageError(`unknown option: ${token}`)
  }
  if (seed?.mode !== undefined) {
    const composition = registry.get(seed.mode)
    if (!composition) throw unknownModeError(seed.mode, known)
    return parseMode(composition, [], seed)
  }
  throw usageError(`missing mode; known modes: ${known.join(", ")}`)
}

/**
 * Comandos de proveedores y su forma.
 *
 * `list` no lleva argumentos; `connect <id>` refresca el catálogo y `login <id>`/`logout <id>`
 * administran la credencial del almacén del home (D279, D281). Los posicionales se acotan al
 * comando: un modo no puede usarlos, y aquí un argumento de más es error de uso.
 */
function parseProviders(tokens: readonly string[]): Parsed {
  const [command, ...rest] = tokens
  if (command === undefined || command === "--help") return { kind: "help" }
  if (command === "list") {
    if (rest.length > 0) throw usageError("providers list takes no arguments")
    return { kind: "providers", command: "list" }
  }
  if (command === "connect" || command === "login" || command === "logout") {
    const id = rest[0]
    if (id === undefined || id.startsWith("-") || id.length === 0) {
      throw usageError(`providers ${command} requires a route id`)
    }
    if (rest.length > 1) throw usageError(`providers ${command} takes exactly one route id`)
    return { kind: "providers", command, id }
  }
  throw usageError(
    `unknown providers command "${command}"; expected list, connect, login or logout`,
  )
}

/** Comando `migrate-home [--dry-run]`: migra `~/.rorqual` a XDG sin sobrescribir nada (D319). */
function parseMigrateHome(tokens: readonly string[]): Parsed {
  let dryRun = false
  for (const token of tokens) {
    if (token === "--help") return { kind: "help" }
    if (token === "--dry-run") {
      dryRun = true
      continue
    }
    throw usageError(`unknown option for migrate-home: ${token}`)
  }
  return { kind: "migrate-home", dryRun }
}

function parseMode<P extends LauncherPorts>(
  composition: Composition<P>,
  tokens: readonly string[],
  seed?: SelectionSeed,
): Parsed {
  if (tokens.includes("--help")) return { kind: "help", mode: composition.name }
  if (tokens.includes("--json")) throw usageError("--json is only valid with --show")
  const { selection, secrets, notices } = parseModeFlags(composition, tokens, seed)
  return {
    kind: "selection",
    selection,
    secrets,
    ...(notices === undefined ? {} : { notices }),
  }
}

interface ParsedFlags {
  readonly selection: Selection
  readonly secrets: Secrets
  readonly notices?: readonly string[]
}

function parseModeFlags<P extends LauncherPorts>(
  composition: Composition<P>,
  tokens: readonly string[],
  seed?: SelectionSeed,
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

  const { root, notices } = readRoot(provided, seed)
  const capabilities = readCapabilities(seed?.capabilities, provided.get("approve-all") === true)
  const options: Record<string, unknown> = {}
  for (const spec of specs) {
    if (ROOT_FLAGS.includes(spec) || spec.secret) continue
    const key = flagKey(spec.name)
    const value = provided.has(spec.name)
      ? provided.get(spec.name)
      : seed?.options?.[key] ?? spec.default
    if (value !== undefined) options[key] = value
  }
  const selection: Selection = {
    v: 2,
    mode: composition.name,
    root,
    options,
    source: seed?.source ?? { kind: "argv" },
    composition: seed?.composition ?? "minimal",
    ...(capabilities === undefined ? {} : { capabilities }),
  }
  composition.validate?.(selection.options, secrets)
  if (!isJsonSerializable(selection)) {
    throw invalidSelectionError(
      `the selection for mode "${composition.name}" is not JSON serializable`,
    )
  }
  return {
    selection,
    secrets: Object.freeze(secrets),
    ...(notices.length === 0 ? {} : { notices }),
  }
}

function readRoot(
  provided: ReadonlyMap<string, unknown>,
  seed?: SelectionSeed,
): { readonly root: SelectionRoot; readonly notices: readonly string[] } {
  const defaultMode = ROOT_FLAGS.find((flag) => flag.name === "execution-mode")?.default as
    | ExecutionMode
    | undefined
  const sessions = provided.get("sessions")
  const provider = provided.get("provider")
  const model = provided.get("model")
  const dialect = provided.get("dialect")
  const routing = provided.get("routing") as readonly string[] | undefined
  if (provider !== undefined && model === undefined) {
    throw usageError("--provider requires --model: the model is not guessed from the route")
  }
  // `--routing` es azúcar (M3): agrega sufijos al string exacto del modelo, que es lo que
  // OpenRouter entiende. El plugin de la ruta valida el conjunto cerrado y el lanzador no lo
  // conoce; sin `--model` no hay string al que agregar los sufijos.
  if (routing !== undefined && model === undefined) {
    throw usageError("--routing requires --model: the suffixes are appended to that string")
  }
  const chosenModel = model === undefined
    ? undefined
    : routing === undefined
    ? String(model)
    : `${String(model)}:${routing.join(":")}`
  // La precedencia es flag → perfil → default del despliegue (D276): la semilla solo rellena
  // cuando la línea de comandos no elige modelo. Un flag parcial no se mezcla con el perfil.
  const flagsChoose = provider !== undefined || model !== undefined || dialect !== undefined
  const seedLlm = flagsChoose ? undefined : seed?.root?.llm
  const llm = seedLlm ??
    (!flagsChoose ? undefined : {
      ...(provider === undefined ? {} : { provider: String(provider) }),
      ...(chosenModel === undefined ? {} : { model: chosenModel }),
      ...(dialect === undefined ? {} : { dialect: String(dialect) }),
    })
  // El techo es una política del despliegue (D324): un flag explícito por encima es error de uso;
  // el perfil o el default alto se recortan al techo con aviso y el perfil no puede elevarlo.
  const flagMode = provided.get("execution-mode") as ExecutionMode | undefined
  const maxMode = provided.get("max-execution-mode") as ExecutionMode | undefined
  const profileMode = seed?.root?.executionMode
  const requested = flagMode ?? profileMode ?? defaultMode ?? "full"
  const notices: string[] = []
  let executionMode = requested
  if (maxMode !== undefined) {
    if (flagMode !== undefined && modeRank(flagMode) > modeRank(maxMode)) {
      throw usageError(
        `--execution-mode ${flagMode} cannot exceed --max-execution-mode ${maxMode}`,
      )
    }
    if (modeRank(requested) > modeRank(maxMode)) {
      const source = flagMode === undefined && profileMode !== undefined
        ? `el modo del perfil "${profileMode}"`
        : `el modo de ejecución implícito "${requested}"`
      notices.push(`${source} supera el techo "${maxMode}"; se usa "${maxMode}"`)
      executionMode = maxMode
    }
  }
  return {
    root: {
      ...(sessions === undefined ? {} : { sessions: String(sessions) }),
      executionMode,
      ...(maxMode === undefined ? {} : { maxExecutionMode: maxMode }),
      local: provided.get("local") === true,
      verbose: provided.get("verbose") === true,
      ...(llm === undefined ? {} : { llm }),
    },
    notices,
  }
}

function modeRank(mode: ExecutionMode): number {
  return EXECUTION_MODES.indexOf(mode)
}

/**
 * Capacidades efectivas del lanzamiento.
 *
 * `--approve-all` es una decisión de la línea de comandos sobre la autoridad de la sesión, así que
 * pisa lo que el perfil haya declarado en `approval.auto` y solo eso: las demás capacidades del
 * perfil siguen valiendo. Si la composición no monta `approval`, la validación de la selección falla
 * cerrada nombrando la capacidad, que es la respuesta honesta: el flag no puede conceder nada donde
 * no hay puerta.
 */
function readCapabilities(
  seed: Selection["capabilities"],
  approveAll: boolean,
): Selection["capabilities"] {
  if (!approveAll) return seed
  return {
    ...(seed ?? {}),
    approval: { ...(seed?.approval ?? {}), auto: true },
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

/** Un `--profile` pedido en la línea de comandos, con los tokens que quedan para el modo. */
export interface ProfileRequest {
  readonly name: string
  readonly argv: readonly string[]
}

/** Comandos de presentación: no necesitan la selección y no cargan el perfil. */
const PRESENTATION = ["--help", "--version", "--list-modes", "--list-profiles"] as const

/**
 * Extrae `--profile` de la línea de comandos.
 *
 * El perfil no es un flag del modo ni un valor de la selección: es la **fuente** de los defaults.
 * El lanzador lo lee antes de interpretar el resto y entrega a `parse` la línea sin él, así que
 * `parse` sigue siendo puro y no necesita un lector. Un nombre se valida aquí; un `--profile` sin
 * valor o repetido es error de uso.
 */
export function readProfileRequest(argv: readonly string[]): ProfileRequest | undefined {
  let name: string | undefined
  const rest: string[] = []
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    let value: string | undefined
    if (token === "--profile") {
      value = argv[++index]
      if (value === undefined || value.startsWith("-")) {
        throw usageError("--profile requires a profile name")
      }
    } else if (token.startsWith("--profile=")) {
      value = token.slice("--profile=".length)
    }
    if (value === undefined) {
      rest.push(token)
      continue
    }
    if (name !== undefined) throw usageError("--profile was given more than once")
    if (!isProfileName(value)) {
      throw usageError(`invalid profile name: "${value}"; use a-z, 0-9, - or _`)
    }
    name = value
  }
  return name === undefined ? undefined : { name, argv: rest }
}

/** ¿La línea de comandos pide solo presentación? */
export function isPresentation(argv: readonly string[]): boolean {
  return PRESENTATION.some((flag) => argv.includes(flag))
}

/**
 * Modo que la línea de comandos selecciona, sin interpretar sus flags.
 *
 * Se usa para resolver un perfil implícito **antes** del parse: un modo declara su `defaultProfile`
 * y el lanzador necesita saber qué modo se pidió para cargarlo. No valida la línea —eso es de
 * `parse`— y devuelve `undefined` en presentaciones, en el comando `providers` y cuando no hay
 * modo. Un flag raíz con valor se salta para no confundir su valor con el modo.
 */
export function readModeRequest(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith("-")) {
      return token === "providers" || token === "migrate-home" ? undefined : token
    }
    if ((PRESENTATION as readonly string[]).includes(token)) return undefined
    if (token === "--show") {
      const mode = argv[index + 1]
      return mode === undefined || mode.startsWith("-") ? undefined : mode
    }
    const equals = token.indexOf("=")
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals)
    const spec = ROOT_FLAGS.find((candidate) => candidate.name === name)
    if (spec === undefined) return undefined
    if (spec.kind === "boolean" || equals !== -1) continue
    // Un flag raíz de valor consume el token siguiente; si falta, el parse lo reportará.
    index += 1
  }
  return undefined
}
