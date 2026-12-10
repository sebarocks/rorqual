/**
 * Store de extensiones de Deno: el puerto real sobre `Deno.*` (M14, M16; D210, D224).
 *
 * El contenido vive en un store **global content-addressed** bajo `<home>/extensions/objects/<raíz>`:
 * dos perfiles que declaran el mismo artefacto comparten un archivo y un hash. El estado de cada
 * perfil —índice, cierre, aprobaciones, descriptores y la declaración— sigue en
 * `<home>/profiles/<nombre>/`. El harness calcula la raíz del árbol y la vuelve a comprobar al leer;
 * el store solo la usa como nombre y no pisa un objeto con otro contenido.
 *
 * La escritura es atómica (temporal + `rename`) y una ruta del árbol que escapa del objeto se
 * rechaza antes de escribir. El índice, el cierre y la declaración son texto: el store no los
 * interpreta.
 */
import type {
  ArtifactObject,
  ArtifactStore,
  ArtifactTree,
  DeploymentApproval,
  ExtensionStore,
  ExtensionStoreFactory,
  ProfileArtifactDescriptor,
} from "@rorqual/harness"

const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
/** Raíz del árbol: la misma forma de 16 hex que el índice y la aprobación. */
const HASH = /^[0-9a-f]{16}$/
const VERSION = /^[0-9a-f]{12,64}$/
const SEGMENT = /^[A-Za-z0-9._-]+$/
const SEPARATOR = Deno.build.os === "windows" ? "\\" : "/"
const PROFILES = "profiles"
const EXTENSIONS = "extensions"
const OBJECTS = "objects"
const DECLARATION = "profile.json"
const INDEX = "index.jsonl"
const CLOSURE = "closure.json"
const APPROVALS = "approvals.jsonl"
const META = "meta"
const ENTRY = "mod.js"

export interface DenoExtensionStoreOptions {
  /**
   * Home único del harness. Cuando `configHome` o `dataHome` faltan, ambos heredan `home`.
   * Sin ninguna raíz, `forProfile` falla cerrado en vez de inventar una ruta en el workspace (D117).
   */
  readonly home?: string
  /** Raíz de configuración (`profiles/`); por defecto `home` (D319). */
  readonly configHome?: string
  /** Raíz de datos (`extensions/objects/`); por defecto `home` (D319). */
  readonly dataHome?: string
}

/** Crea el factory que el host pide una vez por sesión montada. */
export function denoExtensionStore(
  options: DenoExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const rawConfig = options.configHome ?? options.home
  const rawData = options.dataHome ?? options.home
  const configHome = rawConfig === undefined ? undefined : normalizeDirectory(rawConfig)
  const dataHome = rawData === undefined ? undefined : normalizeDirectory(rawData)
  const requireConfigHome = (): string => {
    if (configHome === undefined) throw new TypeError("The extension store has no home")
    return configHome
  }
  const requireDataHome = (): string => {
    if (dataHome === undefined) throw new TypeError("The extension store has no home")
    return dataHome
  }
  const profileDirectory = (name: string): string => {
    requireProfileName(name)
    return join(requireConfigHome(), PROFILES, name)
  }
  const extensionsDirectory = (name: string): string => join(profileDirectory(name), EXTENSIONS)
  const objectsRoot = (): string => join(requireDataHome(), EXTENSIONS, OBJECTS)

  return {
    forProfile(name) {
      return createProfileStore(
        extensionsDirectory(name),
        join(profileDirectory(name), DECLARATION),
      )
    },
    objects: createObjectStore(objectsRoot),
    async profiles() {
      if (configHome === undefined) return []
      const root = join(configHome, PROFILES)
      const names: string[] = []
      try {
        for await (const entry of Deno.readDir(root)) {
          if (entry.isDirectory && PROFILE_NAME.test(entry.name)) names.push(entry.name)
        }
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return []
        throw error
      }
      return names.sort()
    },
    async recordProfileApproval(name, approval) {
      const directory = extensionsDirectory(name)
      if (!isProfileApproval(approval)) {
        throw new TypeError("Invalid profile artifact approval")
      }
      // La línea se escribe en el archivo de ese perfil: si el registro nombra otro, la auditoría
      // diría que se aprobó algo en un perfil donde no está.
      if (approval.profile !== name) {
        throw new TypeError("The approval profile does not match the store profile")
      }
      await Deno.mkdir(directory, { recursive: true })
      const line = `${JSON.stringify({ type: "approval", ...approval })}\n`
      await Deno.writeTextFile(join(directory, APPROVALS), line, { append: true, create: true })
    },
    async writeProfileDescriptor(name, descriptor) {
      const directory = join(extensionsDirectory(name), META)
      if (!isProfileDescriptor(descriptor)) {
        throw new TypeError("Invalid profile artifact descriptor")
      }
      await Deno.mkdir(directory, { recursive: true })
      await writeAtomic(
        join(directory, `${descriptor.id}.json`),
        `${JSON.stringify(descriptor, null, 2)}\n`,
      )
    },
  }
}

/** Store del perfil: índice, cierre y declaración. */
function createProfileStore(directory: string, declaration: string): ExtensionStore {
  const indexPath = join(directory, INDEX)
  const closurePath = join(directory, CLOSURE)
  return {
    readIndex: () => readText(indexPath),
    async appendIndex(line) {
      await Deno.mkdir(directory, { recursive: true })
      await Deno.writeTextFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        append: true,
        create: true,
      })
    },
    readClosure: () => readText(closurePath),
    async writeClosure(text) {
      await Deno.mkdir(directory, { recursive: true })
      await writeAtomic(closurePath, text)
    },
    readDeclaration: () => readText(declaration),
    async writeDeclaration(text) {
      await Deno.mkdir(parentOf(declaration), { recursive: true })
      await writeAtomic(declaration, text)
    },
    async removeAll() {
      try {
        await Deno.remove(directory, { recursive: true })
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error
      }
    },
  }
}

/** Store global de árboles: la raíz es el nombre y el contenido no se pisa. */
function createObjectStore(root: () => string): ArtifactStore {
  return {
    async putTree(tree, hash): Promise<ArtifactObject> {
      requireHash(hash)
      const files = validateTree(tree)
      const directory = join(root(), hash)
      const existing = await readTreeAt(directory)
      if (existing !== undefined) {
        if (!sameTree(existing, files)) {
          throw new Error(`The artifact tree "${hash}" already exists with different content`)
        }
        return objectOf(hash, directory)
      }
      const temporary = join(root(), `.tmp-${crypto.randomUUID()}`)
      try {
        for (const file of files) {
          const target = join(temporary, ...file.path.split("/"))
          await Deno.mkdir(parentOf(target), { recursive: true })
          await Deno.writeTextFile(target, file.content)
        }
        await Deno.rename(temporary, directory)
      } catch (error) {
        await Deno.remove(temporary, { recursive: true }).catch(() => undefined)
        // Otra escritura pudo crear el mismo objeto entre la lectura y el rename: si el contenido
        // coincide, el resultado es el mismo objeto y no un error.
        const raced = await readTreeAt(directory)
        if (raced !== undefined && sameTree(raced, files)) return objectOf(hash, directory)
        throw error
      }
      return objectOf(hash, directory)
    },
    async readTree(hash) {
      requireHash(hash)
      return await readTreeAt(join(root(), hash))
    },
    entryUrl(hash) {
      requireHash(hash)
      return toFileUrl(join(root(), hash, ENTRY))
    },
    async list() {
      const directory = root()
      const hashes: string[] = []
      try {
        for await (const entry of Deno.readDir(directory)) {
          if (entry.isDirectory && HASH.test(entry.name)) hashes.push(entry.name)
        }
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return []
        throw error
      }
      return hashes.sort()
    },
    async removeTree(hash) {
      requireHash(hash)
      try {
        await Deno.remove(join(root(), hash), { recursive: true })
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error
      }
    },
  }
}

function objectOf(hash: string, directory: string): ArtifactObject {
  return { hash, path: directory, entryUrl: toFileUrl(join(directory, ENTRY)) }
}

/** Lee un objeto completo; `undefined` si no existe. Un symlink se rechaza, no se sigue. */
async function readTreeAt(
  directory: string,
): Promise<ArtifactTree | undefined> {
  const files: Array<{ path: string; content: string }> = []
  try {
    await walk(directory, "", files)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined
    throw error
  }
  files.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  return { files }
}

async function walk(
  directory: string,
  prefix: string,
  files: Array<{ path: string; content: string }>,
): Promise<void> {
  for await (const entry of Deno.readDir(directory)) {
    const path = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    if (entry.isSymlink) {
      throw new TypeError(`The artifact tree cannot contain symlinks: ${path}`)
    }
    if (entry.isDirectory) {
      await walk(join(directory, entry.name), path, files)
      continue
    }
    if (!entry.isFile) throw new TypeError(`The artifact tree cannot contain ${path}`)
    const content = await Deno.readTextFile(join(directory, entry.name))
    files.push({ path, content })
  }
}

/** Forma defensiva del árbol: el harness ya lo validó, pero el store no confía en el llamador. */
function validateTree(
  tree: ArtifactTree,
): readonly { readonly path: string; readonly content: string }[] {
  if (typeof tree !== "object" || tree === null || !Array.isArray(tree.files)) {
    throw new TypeError("The artifact tree must have a files array")
  }
  if (tree.files.length === 0) throw new TypeError("The artifact tree cannot be empty")
  const seen = new Set<string>()
  const folded = new Set<string>()
  const files = tree.files.map((file) => {
    if (typeof file?.path !== "string" || typeof file.content !== "string") {
      throw new TypeError("Every artifact file must have path and content")
    }
    requireTreePath(file.path)
    if (seen.has(file.path)) throw new TypeError(`Duplicated artifact path: ${file.path}`)
    const key = file.path.toLowerCase()
    if (folded.has(key)) {
      throw new TypeError(`Artifact paths collide on a case-insensitive host: ${file.path}`)
    }
    seen.add(file.path)
    folded.add(key)
    return { path: file.path, content: file.content }
  })
  return files.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
}

function requireTreePath(path: string): void {
  if (path.length === 0 || path.length > 200 || path.startsWith("/") || path.includes("\\")) {
    throw new TypeError(`Invalid artifact path: ${path}`)
  }
  for (const segment of path.split("/")) {
    if (segment.length === 0 || segment === "." || segment === ".." || !SEGMENT.test(segment)) {
      throw new TypeError(`Invalid artifact path: ${path}`)
    }
  }
}

function sameTree(
  left: ArtifactTree,
  right: readonly { readonly path: string; readonly content: string }[],
): boolean {
  if (left.files.length !== right.length) return false
  const sorted = [...left.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  return sorted.every((file, index) =>
    file.path === right[index]?.path && file.content === right[index]?.content
  )
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await Deno.writeTextFile(temporary, text)
    await Deno.rename(temporary, path)
  } catch (error) {
    await Deno.remove(temporary).catch(() => undefined)
    throw error
  }
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined
    throw error
  }
}

function isProfileDescriptor(value: ProfileArtifactDescriptor): boolean {
  if (typeof value !== "object" || value === null) return false
  if (typeof value.id !== "string" || !PROFILE_NAME.test(value.id)) return false
  if (typeof value.version !== "string" || value.version.trim() === "") return false
  if (value.format !== "source" && value.format !== "bundle") return false
  if (value.link !== "inline") return false
  if (typeof value.harness !== "string" || value.harness.trim() === "") return false
  if (typeof value.treeHash !== "string" || !HASH.test(value.treeHash)) return false
  if (value.entryHash !== undefined) {
    if (typeof value.entryHash !== "string" || !VERSION.test(value.entryHash)) return false
  }
  if (
    value.sourceHash !== undefined &&
    (typeof value.sourceHash !== "string" || !VERSION.test(value.sourceHash))
  ) {
    return false
  }
  if (value.builtWith !== undefined && typeof value.builtWith !== "string") return false
  const provenance = value.provenance
  if (typeof provenance !== "object" || provenance === null) return false
  if (provenance.kind === "authored") return true
  return provenance.kind === "built" && Array.isArray(provenance.inputs) &&
    provenance.inputs.every((input) => typeof input === "string")
}

function isProfileApproval(value: DeploymentApproval): boolean {
  if (typeof value !== "object" || value === null) return false
  if (typeof value.id !== "string" || !PROFILE_NAME.test(value.id)) return false
  if (typeof value.hash !== "string" || !HASH.test(value.hash)) return false
  if (typeof value.profile !== "string" || !PROFILE_NAME.test(value.profile)) return false
  if (value.scope !== "profile") return false
  if (
    value.format !== undefined &&
    value.format !== "source" && value.format !== "bundle" && value.format !== "tree" &&
    value.format !== "wasm"
  ) {
    return false
  }
  if (value.link !== undefined && value.link !== "inline" && value.link !== "resolved") {
    return false
  }
  if (typeof value.capabilities !== "object" || value.capabilities === null) return false
  if (
    value.privilege !== undefined && value.privilege !== "process" && value.privilege !== "session"
  ) {
    return false
  }
  return typeof value.at === "string" && value.at.length > 0
}

function requireProfileName(name: string): void {
  if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
    throw new TypeError(`Invalid extension profile name: ${String(name)}`)
  }
}

function requireHash(hash: string): void {
  if (typeof hash !== "string" || !HASH.test(hash)) {
    throw new TypeError(`Invalid artifact tree hash: ${String(hash)}`)
  }
}

/** Normaliza la base una sola vez; conserva la raíz de un volumen de Windows. */
function normalizeDirectory(directory: string): string {
  if (directory.length === 0) {
    throw new TypeError("The extension store home cannot be empty")
  }
  const trimmed = directory.replace(/[\\/]+$/, "")
  if (trimmed.length === 0) return directory.startsWith("/") ? "/" : directory
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}${SEPARATOR}`
  return trimmed
}

/** Une rutas con el separador del host, sin duplicarlo. */
function join(base: string, ...parts: readonly string[]): string {
  let result = base
  for (const part of parts) {
    if (part.length === 0) continue
    const separator = result.endsWith("/") || result.endsWith("\\") ? "" : SEPARATOR
    result = `${result}${separator}${part.replace(/^[\\/]+/, "")}`
  }
  return result
}

function parentOf(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
  return index <= 0 ? "." : path.slice(0, index)
}

/** Construye la URL `file://` que el loader puede importar, con el estilo del host. */
function toFileUrl(path: string): string {
  const absolute = isAbsolute(path) ? path : join(Deno.cwd(), path)
  const slash = absolute.replace(/\\/g, "/")
  const prefixed = slash.startsWith("/") ? slash : `/${slash}`
  const encoded = prefixed.split("/").map((segment, index) => {
    // `C:` es el volumen de Windows, no un segmento que se pueda percent-encodear.
    if (index === 1 && /^[A-Za-z]:$/.test(segment)) return segment
    return encodeURIComponent(segment)
  }).join("/")
  return new URL(`file://${encoded}`).href
}

function isAbsolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\")
}
