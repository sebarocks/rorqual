/**
 * Store de extensiones de Node: el mismo puerto que Deno sobre `node:*` (M14, M16; D210, D224).
 *
 * Bun reutiliza este adaptador, como ya hace con el filesystem y las sesiones: dos copias de
 * `node:fs` solo darían dos sitios donde divergir. El contenido vive en un store global
 * content-addressed bajo `<home>/extensions/objects/<raíz>`; el estado del perfil —índice, cierre,
 * aprobaciones, descriptores y declaración— sigue en `<home>/profiles/<nombre>/`. El harness calcula
 * la raíz y la comprueba al leer; el store la usa como nombre y no pisa un objeto con otro contenido.
 */
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type {
  ArtifactObject,
  ArtifactStore,
  ArtifactTree,
  DeploymentApproval,
  ExtensionStore,
  ExtensionStoreFactory,
  ProfileArtifactDescriptor,
} from "@rorqual/harness"
import { hasSystemCode } from "./errors.ts"

const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
/** Raíz del árbol: la misma forma de 16 hex que el índice y la aprobación. */
const HASH = /^[0-9a-f]{16}$/
const VERSION = /^[0-9a-f]{12,64}$/
const SEGMENT = /^[A-Za-z0-9._-]+$/
const PROFILES = "profiles"
const EXTENSIONS = "extensions"
const OBJECTS = "objects"
const DECLARATION = "profile.json"
const INDEX = "index.jsonl"
const CLOSURE = "closure.json"
const APPROVALS = "approvals.jsonl"
const META = "meta"
const ENTRY = "mod.js"

export interface NodeExtensionStoreOptions {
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
export function nodeExtensionStore(
  options: NodeExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const rawConfig = options.configHome ?? options.home
  const rawData = options.dataHome ?? options.home
  const configHome = rawConfig === undefined ? undefined : resolve(rawConfig)
  const dataHome = rawData === undefined ? undefined : resolve(rawData)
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
      try {
        const entries = await readdir(join(configHome, PROFILES), { withFileTypes: true })
        return entries
          .filter((entry) => entry.isDirectory() && PROFILE_NAME.test(entry.name))
          .map((entry) => entry.name)
          .sort()
      } catch (error) {
        if (hasSystemCode(error, "ENOENT")) return []
        throw error
      }
    },
    async recordProfileApproval(name, approval) {
      const directory = extensionsDirectory(name)
      if (!isProfileApproval(approval)) {
        throw new TypeError("Invalid profile artifact approval")
      }
      if (approval.profile !== name) {
        throw new TypeError("The approval profile does not match the store profile")
      }
      await mkdir(directory, { recursive: true })
      const line = `${JSON.stringify({ type: "approval", ...approval })}\n`
      await writeFile(join(directory, APPROVALS), line, { encoding: "utf8", flag: "a" })
    },
    async writeProfileDescriptor(name, descriptor) {
      const directory = join(extensionsDirectory(name), META)
      if (!isProfileDescriptor(descriptor)) {
        throw new TypeError("Invalid profile artifact descriptor")
      }
      await mkdir(directory, { recursive: true })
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
      await mkdir(directory, { recursive: true })
      await writeFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        encoding: "utf8",
        flag: "a",
      })
    },
    readClosure: () => readText(closurePath),
    async writeClosure(text) {
      await mkdir(directory, { recursive: true })
      await writeAtomic(closurePath, text)
    },
    readDeclaration: () => readText(declaration),
    async writeDeclaration(text) {
      await mkdir(dirname(declaration), { recursive: true })
      await writeAtomic(declaration, text)
    },
    async removeAll() {
      await rm(directory, { recursive: true, force: true })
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
      const temporary = join(root(), `.tmp-${randomUUID()}`)
      try {
        for (const file of files) {
          const target = join(temporary, ...file.path.split("/"))
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, file.content, "utf8")
        }
        await rename(temporary, directory)
      } catch (error) {
        await rm(temporary, { recursive: true, force: true }).catch(() => undefined)
        // Otra escritura pudo crear el mismo objeto entre la lectura y el rename.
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
      return pathToFileURL(join(root(), hash, ENTRY)).href
    },
    async list() {
      try {
        const entries = await readdir(root(), { withFileTypes: true })
        return entries
          .filter((entry) => entry.isDirectory() && HASH.test(entry.name))
          .map((entry) => entry.name)
          .sort()
      } catch (error) {
        if (hasSystemCode(error, "ENOENT")) return []
        throw error
      }
    },
    async removeTree(hash) {
      requireHash(hash)
      await rm(join(root(), hash), { recursive: true, force: true })
    },
  }
}

function objectOf(hash: string, directory: string): ArtifactObject {
  return {
    hash,
    path: directory,
    entryUrl: pathToFileURL(join(directory, ENTRY)).href,
  }
}

/** Lee un objeto completo; `undefined` si no existe. Un symlink se rechaza, no se sigue. */
async function readTreeAt(directory: string): Promise<ArtifactTree | undefined> {
  const files: Array<{ path: string; content: string }> = []
  try {
    const info = await stat(directory)
    if (!info.isDirectory()) return undefined
  } catch (error) {
    if (hasSystemCode(error, "ENOENT")) return undefined
    throw error
  }
  await walk(directory, "", files)
  files.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  return { files }
}

async function walk(
  directory: string,
  prefix: string,
  files: Array<{ path: string; content: string }>,
): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
    if (entry.isSymbolicLink()) {
      throw new TypeError(`The artifact tree cannot contain symlinks: ${path}`)
    }
    if (entry.isDirectory()) {
      await walk(join(directory, entry.name), path, files)
      continue
    }
    if (!entry.isFile()) throw new TypeError(`The artifact tree cannot contain ${path}`)
    files.push({ path, content: await readFile(join(directory, entry.name), "utf8") })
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
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, text, "utf8")
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if (hasSystemCode(error, "ENOENT")) return undefined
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
