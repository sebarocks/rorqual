/**
 * Capacidad de contexto: skills conforme a Agent Skills (M24).
 *
 * Descubre directorios `<nombre>/SKILL.md` bajo las raíces del proyecto y del usuario, anuncia en la
 * sección `skills` sólo `name` y `description`, publica el servicio `skills` y registra la tool
 * `load_skill`, que devuelve el cuerpo completo, el directorio base y la lista de recursos.
 *
 * Tres reglas gobiernan el diseño:
 *
 * 1. **Es dato, no código.** Un cuerpo entra en el prompt y en un tool result; nada de lo que la
 *    skill declare cambia la política de la sesión. `allowed-tools` se conserva y no se aplica.
 * 2. **Falla suave.** Una skill ilegible, sin descripción o con frontmatter inválido se omite con un
 *    diagnóstico y no impide que las demás se carguen ni que la sesión arranque. Sin puerto de
 *    filesystem el componente es inerte: ni sección, ni servicio, ni tool.
 * 3. **Divulgación progresiva.** El catálogo son dos campos por skill; el cuerpo sólo viaja cuando
 *    la tool se llama, y los recursos se listan sin leerse.
 *
 * El descubrimiento va por `LocalFileSystemPort`, así que el harness no conoce APIs de host. La
 * recarga en caliente queda como deuda (P31): `reload()` vuelve a mirar el disco cuando alguien lo
 * pide, y el cuerpo se relee en cada activación.
 */
import type { Component } from "@rorqual/stroma"
import type {
  SkillDefinition,
  SkillDiagnostic,
  SkillsService,
  SkillSummary,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { PROMPT_ORDERS } from "../prompt.ts"
import type { SessionConfig } from "../sessions.ts"
import type { LocalFileSystemPort } from "./fs-local.ts"
import { ancestorDirectories, childPath, type PathStyle } from "./paths.ts"
import { parseSkillFile, SKILL_NAME_PATTERN } from "./skills-frontmatter.ts"

/** Nombre del archivo que define una skill. */
export const SKILL_FILE = "SKILL.md"
const SECTION = "skills"
const TOOL = "load_skill"

const DEFAULT_PROJECT_DIRS: readonly string[] = Object.freeze([".rorqual/skills", ".agents/skills"])
const DEFAULT_MAX_SKILLS = 64
const DEFAULT_MAX_BYTES = 16 * 1024
const DEFAULT_DESCRIPTION_CHARS = 500
const MIN_DESCRIPTION_CHARS = 3
const DEFAULT_MAX_FILE_BYTES = 256 * 1024
/** Niveles por debajo de cada raíz que se recorren; tolera el layout por categorías. */
const MAX_SCAN_DEPTH = 2
/** Tope del listado de recursos de una skill. */
const MAX_RESOURCES = 32
/** Nombres de directorio que nunca se recorren. */
const IGNORED_DIRECTORIES: readonly string[] = Object.freeze(["node_modules"])
const STRICT = new TextDecoder("utf-8", { fatal: true })
const ENCODER = new TextEncoder()

export interface SkillsOptions {
  /**
   * Puerto de filesystem del host. **Opcional**: sin él no hay descubrimiento, ni sección, ni
   * servicio, ni tool, de modo que una composición sin skills sigue siendo válida.
   */
  readonly fileSystem?: LocalFileSystemPort
  /** Directorios de proyecto, relativos a cada ancestro del workspace. Por defecto los dos de §3.4. */
  readonly projectDirs?: readonly string[]
  /** Raíces absolutas de usuario, en orden. El despliegue las resuelve; el harness no inventa rutas. */
  readonly userRoots?: readonly string[]
  /** Frontera del recorrido de ancestros. Por defecto `true`: para en la raíz del proyecto. */
  readonly stopAtProjectRoot?: boolean
  /** Skills que se anuncian como máximo. Por defecto 64. */
  readonly maxSkills?: number
  /** Tope del catálogo en bytes, con truncado determinista. Por defecto 16 KiB. */
  readonly maxBytes?: number
  /** Caracteres de `description` en el catálogo, con recorte. Por defecto 500 (mínimo 3). */
  readonly descriptionChars?: number
  /** Tope del cuerpo de un `SKILL.md`, en bytes. Por defecto 256 KiB. */
  readonly maxFileBytes?: number
}

/** Opciones ya validadas; el componente no vuelve a leer las del despliegue. */
interface Settings {
  readonly fileSystem: LocalFileSystemPort
  readonly projectDirs: readonly string[]
  readonly userRoots: readonly string[]
  readonly stopAtProjectRoot: boolean
  readonly maxSkills: number
  readonly maxBytes: number
  readonly descriptionChars: number
  readonly maxFileBytes: number
}

/** Foto del descubrimiento: lo que anuncian la sección, la tool y `/skills`. */
interface Snapshot {
  readonly catalog: readonly SkillSummary[]
  readonly diagnostics: readonly SkillDiagnostic[]
}

/**
 * Publica la sección `skills`, el servicio `skills` y la tool `load_skill`.
 *
 * El componente publica las tres cosas juntas a propósito: un catálogo que anuncia una tool
 * inexistente es peor que no tener catálogo, y una tool sin servicio no tendría qué cargar. Sin
 * puerto de filesystem devuelve un componente inerte.
 */
export function skillsComponent(options: SkillsOptions = {}): Component {
  if (options.fileSystem === undefined) return inertComponent()
  const settings = readSettings(options)
  return {
    inject: ["prompt", "tools"],
    provide: ["skills"],
    apply: async function* (ctx, config) {
      const workspace = (config as SessionConfig).workspace
      let snapshot = await observe(settings, workspace)
      let announced = false
      // La sección se registra al montar sólo si hay algo que anunciar, y otra vez desde `reload()`
      // si el catálogo pasó de vacío a no vacío: `apply` ya no puede ceder el efecto, así que la
      // retirada no se atribuye a la fiber y la sección vive lo que vive el servicio de prompt.
      const announce = (): (() => void) | undefined => {
        if (announced) return undefined
        announced = true
        return ctx.prompt.section({
          name: SECTION,
          order: PROMPT_ORDERS.SKILLS,
          text: () => renderCatalog(snapshot.catalog, settings),
        })
      }
      const list = (): readonly SkillSummary[] => snapshot.catalog.slice(0, settings.maxSkills)
      const service: SkillsService = {
        list,
        diagnostics: () => snapshot.diagnostics,
        async reload() {
          snapshot = await observe(settings, workspace)
          announce()
          return list()
        },
        async get(name) {
          const summary = snapshot.catalog.find((skill) => skill.name === name)
          if (summary === undefined) return undefined
          return await loadDefinition(settings, summary)
        },
      }
      yield ctx.provide("skills", service)
      // La tool se registra aunque el catálogo esté vacío: `reload()` puede encontrar skills
      // después, y una tool que aparece y desaparece sería peor que una que responde `not_found`.
      yield ctx.tools.register(skillTool(service))
      if (snapshot.catalog.length === 0) return
      const undo = announce()
      if (undo !== undefined) yield undo
    },
  }
}

/** Componente sin puerto: no publica nada y no aporta sección. */
function inertComponent(): Component {
  return {
    inject: [],
    provide: [],
    apply: async function* () {
      // Sin puerto de filesystem no hay nada que descubrir: la composición sigue siendo válida.
    },
  }
}

/** Valida las opciones al construir el componente (D88). */
function readSettings(options: SkillsOptions): Settings {
  const fileSystem = options.fileSystem
  if (fileSystem === undefined) throw new TypeError("skills requires a fileSystem port")
  const projectDirs = options.projectDirs ?? DEFAULT_PROJECT_DIRS
  if (!Array.isArray(projectDirs) || projectDirs.length === 0) {
    throw new TypeError("skills projectDirs must be a non-empty array")
  }
  readPaths("projectDirs", projectDirs)
  const userRoots = options.userRoots ?? []
  readPaths("userRoots", userRoots)
  const stopAtProjectRoot = options.stopAtProjectRoot ?? true
  if (typeof stopAtProjectRoot !== "boolean") {
    throw new TypeError("skills stopAtProjectRoot must be a boolean")
  }
  const descriptionChars = options.descriptionChars ?? DEFAULT_DESCRIPTION_CHARS
  if (!Number.isInteger(descriptionChars) || descriptionChars < MIN_DESCRIPTION_CHARS) {
    throw new RangeError(
      `skills descriptionChars must be an integer of at least ${MIN_DESCRIPTION_CHARS}`,
    )
  }
  return {
    fileSystem,
    projectDirs,
    userRoots,
    stopAtProjectRoot,
    maxSkills: readPositive("maxSkills", options.maxSkills ?? DEFAULT_MAX_SKILLS),
    maxBytes: readPositive("maxBytes", options.maxBytes ?? DEFAULT_MAX_BYTES),
    descriptionChars,
    maxFileBytes: readPositive("maxFileBytes", options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES),
  }
}

function readPaths(name: string, value: readonly string[]): void {
  if (!Array.isArray(value)) throw new TypeError(`skills ${name} must be an array`)
  for (const entry of value) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new TypeError(`skills ${name} entries must be non-empty strings`)
    }
  }
}

function readPositive(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`skills ${name} must be a positive integer`)
  }
  return value
}

/**
 * Descubre las skills: raíces de proyecto (del workspace hacia arriba, con frontera en `.git`) y
 * raíces de usuario, en ese orden.
 *
 * El orden es la precedencia: gana el primero que registre un id, y la colisión deja un diagnóstico.
 */
async function observe(settings: Settings, workspace: string | undefined): Promise<Snapshot> {
  const diagnostics: SkillDiagnostic[] = []
  const found = new Map<string, SkillSummary>()
  for (const root of await resolveRoots(settings, workspace)) {
    await scanRoot(settings, root, 0, found, diagnostics)
  }
  return { catalog: [...found.values()], diagnostics }
}

/** Raíces en orden de precedencia, sin duplicados. */
async function resolveRoots(
  settings: Settings,
  workspace: string | undefined,
): Promise<readonly string[]> {
  const port = settings.fileSystem
  const style = port.pathStyle
  const roots: string[] = []
  if (workspace !== undefined && workspace.trim().length > 0) {
    const chain = ancestorDirectories(workspace, style)
    const project = settings.stopAtProjectRoot ? await projectBoundary(settings, chain) : chain
    for (const directory of project) {
      for (const relative of settings.projectDirs) {
        roots.push(joinRelative(directory, relative, style))
      }
    }
  }
  roots.push(...settings.userRoots)
  return [...new Set(roots)]
}

/**
 * Corta la cadena de ancestros en la raíz del proyecto.
 *
 * `.git` puede ser directorio o archivo —los worktrees usan archivo—, así que decide la existencia
 * y no el tipo. Sin marcador se escanea **sólo el workspace**: subir a `/` descubre skills ajenas al
 * proyecto y es una superficie que nadie declaró.
 */
async function projectBoundary(
  settings: Settings,
  chain: readonly string[],
): Promise<readonly string[]> {
  const port = settings.fileSystem
  for (let index = 0; index < chain.length; index++) {
    const directory = chain[index]
    if (directory === undefined) continue
    if (await exists(port, childPath(directory, ".git", port.pathStyle))) {
      return chain.slice(0, index + 1)
    }
  }
  const [only] = chain
  return only === undefined ? [] : [only]
}

/** Recorre una raíz con tope de profundidad, parando en el primer `SKILL.md` de cada rama. */
async function scanRoot(
  settings: Settings,
  directory: string,
  level: number,
  found: Map<string, SkillSummary>,
  diagnostics: SkillDiagnostic[],
): Promise<void> {
  const port = settings.fileSystem
  const entries = await readDirectory(port, directory, diagnostics)
  if (entries === undefined) return
  for (const name of [...entries].sort()) {
    if (name.startsWith(".") || IGNORED_DIRECTORIES.includes(name)) continue
    const path = childPath(directory, name, port.pathStyle)
    const info = await statOrUndefined(port, path)
    if (info === undefined || !info.isDirectory) continue
    if (await isFile(port, childPath(path, SKILL_FILE, port.pathStyle))) {
      await register(settings, path, name, found, diagnostics)
      continue
    }
    if (level + 1 < MAX_SCAN_DEPTH) {
      await scanRoot(settings, path, level + 1, found, diagnostics)
    }
  }
}

/** Lee el `SKILL.md` de un candidato y lo añade al catálogo, o deja el motivo de la omisión. */
async function register(
  settings: Settings,
  directory: string,
  name: string,
  found: Map<string, SkillSummary>,
  diagnostics: SkillDiagnostic[],
): Promise<void> {
  const port = settings.fileSystem
  const manifest = childPath(directory, SKILL_FILE, port.pathStyle)
  if (!SKILL_NAME_PATTERN.test(name)) {
    diagnostics.push({
      level: "warn",
      path: directory,
      message:
        `skill "${name}" skipped: the directory name must be lowercase words separated by single hyphens`,
    })
    return
  }
  const existing = found.get(name)
  if (existing !== undefined) {
    diagnostics.push({
      level: "info",
      path: directory,
      message: `skill "${name}" is shadowed by ${existing.directory}`,
    })
    return
  }
  const bytes = await readBytes(port, manifest)
  if (bytes === undefined) {
    diagnostics.push({ level: "warn", path: manifest, message: "SKILL.md could not be read" })
    return
  }
  if (bytes.byteLength > settings.maxFileBytes) {
    diagnostics.push({
      level: "warn",
      path: manifest,
      message: `SKILL.md is ${bytes.byteLength} bytes; the limit is ${settings.maxFileBytes}`,
    })
    return
  }
  let text: string
  try {
    text = STRICT.decode(bytes)
  } catch {
    diagnostics.push({ level: "warn", path: manifest, message: "SKILL.md is not valid UTF-8" })
    return
  }
  const parsed = parseSkillFile(text)
  if (!parsed.ok) {
    diagnostics.push({ level: "warn", path: manifest, message: parsed.message })
    return
  }
  for (const diagnostic of parsed.diagnostics) {
    diagnostics.push({ level: diagnostic.level, path: manifest, message: diagnostic.message })
  }
  const description = parsed.frontmatter.description?.trim() ?? ""
  if (description.length === 0) {
    diagnostics.push({
      level: "warn",
      path: manifest,
      message: `skill "${name}" skipped: it has no description, so it cannot be routed to`,
    })
    return
  }
  const declared = parsed.frontmatter.name
  if (declared === undefined) {
    diagnostics.push({
      level: "warn",
      path: manifest,
      message: `skill "${name}" has no name field: the directory name is used`,
    })
  } else if (declared !== name) {
    diagnostics.push({
      level: "warn",
      path: manifest,
      message: `skill name "${declared}" does not match the directory "${name}": ` +
        `the directory is used`,
    })
  }
  const allowedTools = parsed.frontmatter.allowedTools
  found.set(name, {
    name,
    description,
    directory,
    ...(allowedTools === undefined ? {} : { allowedTools }),
  })
}

/** Cuerpo y recursos de una skill, releídos del disco en cada activación. */
async function loadDefinition(
  settings: Settings,
  summary: SkillSummary,
): Promise<SkillDefinition | undefined> {
  const port = settings.fileSystem
  const manifest = childPath(summary.directory, SKILL_FILE, port.pathStyle)
  const bytes = await readBytes(port, manifest)
  if (bytes === undefined) return undefined
  if (bytes.byteLength > settings.maxFileBytes) {
    throw new HarnessError(
      HarnessErrorCode.TOO_LARGE,
      `SKILL.md of "${summary.name}" is ${bytes.byteLength} bytes; the limit is ` +
        `${settings.maxFileBytes}`,
    )
  }
  let text: string
  try {
    text = STRICT.decode(bytes)
  } catch {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `SKILL.md of "${summary.name}" is not valid UTF-8`,
    )
  }
  const parsed = parseSkillFile(text)
  if (!parsed.ok) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `SKILL.md of "${summary.name}" cannot be read: ${parsed.message}`,
    )
  }
  const listing = await listResources(settings, summary.directory)
  return {
    ...summary,
    body: parsed.body,
    resources: listing.resources,
    ...(listing.omitted === 0 ? {} : { omittedResources: listing.omitted }),
  }
}

/** Archivos de la skill, relativos a su raíz: primer nivel y un nivel dentro de cada directorio. */
async function listResources(
  settings: Settings,
  directory: string,
): Promise<{ readonly resources: readonly string[]; readonly omitted: number }> {
  const port = settings.fileSystem
  const names = (await readDirectory(port, directory, [])) ?? []
  const files: string[] = []
  for (const name of names) {
    if (name.startsWith(".") || IGNORED_DIRECTORIES.includes(name)) continue
    const path = childPath(directory, name, port.pathStyle)
    const info = await statOrUndefined(port, path)
    if (info === undefined) continue
    if (info.isFile) {
      if (name !== SKILL_FILE) files.push(name)
      continue
    }
    const inner = (await readDirectory(port, path, [])) ?? []
    for (const entry of inner) {
      if (entry.startsWith(".") || entry === SKILL_FILE) continue
      const innerPath = childPath(path, entry, port.pathStyle)
      const innerInfo = await statOrUndefined(port, innerPath)
      if (innerInfo?.isFile === true) files.push(`${name}/${entry}`)
    }
  }
  files.sort()
  const kept = files.slice(0, MAX_RESOURCES)
  return { resources: kept, omitted: files.length - kept.length }
}

/** Tool de activación: sin aprobación, `seam` y cuerpo releído en cada llamada. */
function skillTool(service: SkillsService): ToolDefinition {
  return {
    name: TOOL,
    description:
      "Load the full instructions of an available skill by name. Use it when a task matches the description of a skill listed in the skills section. Loading is idempotent: load the skill again if its instructions are no longer in the conversation.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Name of the skill, exactly as listed in the skills section.",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
    // Leer no es una operación: el cuerpo es puro sobre su entrada y no muta el registro ni el
    // árbol de la sesión, así que un subagente puede heredar la tool sin saltarse política (D230).
    authority: "seam",
    exposure: "direct",
    async execute(input) {
      const name = readSkillName(input)
      const definition = await service.get(name)
      if (definition === undefined) {
        const available = service.list().map((skill) => skill.name)
        throw new HarnessError(
          HarnessErrorCode.NOT_FOUND,
          `Unknown skill: "${name}"${describeAvailable(available)}`,
        )
      }
      return renderSkillActivation(definition)
    },
  }
}

function readSkillName(input: unknown): string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `${TOOL} requires an object argument`)
  }
  const value = (input as { readonly name?: unknown }).name
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `${TOOL} requires a non-empty "name" string`,
    )
  }
  return value.trim()
}

/** Lista acotada de nombres disponibles: evita que un error gaste el contexto que ahorra el catálogo. */
function describeAvailable(available: readonly string[]): string {
  if (available.length === 0) return "; no skills are available"
  const shown = available.slice(0, 20)
  const tail = available.length > shown.length ? ", …" : ""
  return `; available: ${shown.join(", ")}${tail}`
}

/**
 * Envoltura de activación de una skill: el contrato de §3.6, no estilo.
 *
 * La comparten la tool `load_skill` y `/skill`, para que una activación pedida por la persona llegue
 * al modelo con la misma forma —cuerpo, directorio base y recursos— que una pedida por el modelo.
 */
export function renderSkillActivation(definition: SkillDefinition): string {
  const lines = [
    `<skill_content name="${escapeAttribute(definition.name)}">`,
    "<skill_resources>",
    `Base directory for this skill: ${definition.directory}`,
    "Resolve relative paths mentioned by this skill against the base directory.",
    ...definition.resources.map((resource) => `<file>${escapeXml(resource)}</file>`),
    ...(definition.omittedResources === undefined
      ? []
      : [`<note>${definition.omittedResources} more files are not listed</note>`]),
    "</skill_resources>",
    "<skill_instructions>",
    definition.body,
    "</skill_instructions>",
    "</skill_content>",
  ]
  return lines.join("\n")
}

const PREAMBLE =
  "Skills provide specialized instructions for specific tasks. When a task matches a skill's " +
  "description, load it with the `load_skill` tool before acting. If a skill's instructions are no " +
  "longer in the conversation, load it again."

/** Catálogo de dos campos por skill, acotado por número y por bytes. */
function renderCatalog(catalog: readonly SkillSummary[], settings: Settings): string {
  const lines = [PREAMBLE, "", "<available_skills>"]
  let included = 0
  let omitted = 0
  let used = 0
  for (const skill of catalog) {
    if (included >= settings.maxSkills) {
      omitted++
      continue
    }
    const block = renderEntry(skill, settings.descriptionChars)
    const size = ENCODER.encode(`${block}\n`).byteLength
    if (used + size > settings.maxBytes) {
      omitted++
      continue
    }
    used += size
    included++
    lines.push(block)
  }
  if (omitted > 0) {
    lines.push(
      `  <omitted>${omitted} more skills omitted to stay within the catalog budget</omitted>`,
    )
  }
  lines.push("</available_skills>")
  return lines.join("\n")
}

function renderEntry(skill: SkillSummary, descriptionChars: number): string {
  return [
    "  <skill>",
    `    <name>${escapeXml(skill.name)}</name>`,
    `    <description>${
      escapeXml(clipDescription(skill.description, descriptionChars))
    }</description>`,
    "  </skill>",
  ].join("\n")
}

/** Aplana y recorta la descripción; el recorte es visible para que nadie confunda el texto. */
function clipDescription(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= limit) return flat
  return `${flat.slice(0, limit - 1)}…`
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function escapeAttribute(text: string): string {
  return escapeXml(text).replace(/"/g, "&quot;")
}

/** Une una ruta relativa al estilo del host, segmento a segmento. */
function joinRelative(directory: string, relative: string, style: PathStyle): string {
  let path = directory
  for (const segment of relative.split(/[\\/]+/)) {
    if (segment.length === 0 || segment === ".") continue
    path = childPath(path, segment, style)
  }
  return path
}

async function readDirectory(
  port: LocalFileSystemPort,
  directory: string,
  diagnostics: SkillDiagnostic[],
): Promise<readonly string[] | undefined> {
  try {
    return await port.readDir(directory)
  } catch (error) {
    // Una raíz que no existe es lo normal —se prueban cuatro por sesión— y no merece un aviso; una
    // que falla por otro motivo se omite con uno y no impide que las demás raíces se lean.
    const name = typeof error === "object" && error !== null && "name" in error
      ? String((error as { readonly name?: unknown }).name)
      : ""
    if (name === "NotFound" || name === "NotADirectory") return undefined
    diagnostics.push({ level: "warn", path: directory, message: "directory could not be listed" })
    return undefined
  }
}

async function readBytes(
  port: LocalFileSystemPort,
  path: string,
): Promise<Uint8Array | undefined> {
  try {
    return await port.readFile(path)
  } catch {
    return undefined
  }
}

async function statOrUndefined(
  port: LocalFileSystemPort,
  path: string,
): Promise<{ readonly isFile: boolean; readonly isDirectory: boolean } | undefined> {
  try {
    return await port.stat(path)
  } catch {
    return undefined
  }
}

async function exists(port: LocalFileSystemPort, path: string): Promise<boolean> {
  return await statOrUndefined(port, path) !== undefined
}

async function isFile(port: LocalFileSystemPort, path: string): Promise<boolean> {
  return (await statOrUndefined(port, path))?.isFile === true
}
