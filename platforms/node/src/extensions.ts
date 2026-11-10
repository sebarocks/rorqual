/**
 * Store de extensiones de Node: el mismo puerto que Deno sobre `node:*` (M14, M16).
 *
 * Bun reutiliza este adaptador, como ya hace con el filesystem y las sesiones: dos copias de
 * `node:fs` solo darían dos sitios donde divergir. Lo propio de Node es `pathToFileURL`, que
 * construye la URL que el loader importa con el estilo de rutas del proceso.
 *
 * Desde M16 la extensión es despliegue de perfil (D156), así que el único ámbito es
 * `profiles/<nombre>/extensions`. La escritura es atómica (temporal + `rename`) y una versión
 * existente no se pisa. El índice es texto JSONL sin interpretar.
 */
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type {
  DeploymentApproval,
  ExtensionArtifact,
  ExtensionStore,
  ExtensionStoreFactory,
  ProfileArtifactDescriptor,
} from "@rorqual/harness"
import { hasSystemCode } from "./errors.ts"

const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
/** Subdirectorio de artefactos dentro del perfil (modelo de extensiones, §4.3). */
const PROFILE_EXTENSIONS = "extensions"
// La forma se valida aquí y no importando valores del harness: el test de plataforma corre
// sin el loader de Deno. El contrato compartido fija la misma forma en los tres runtimes.
const COMPONENT_ID = /^[a-z][a-z0-9_-]{0,63}$/
const VERSION = /^[0-9a-f]{12,64}$/
const MODULE = "mod.js"
const INDEX = "index.jsonl"
const APPROVALS = "approvals.jsonl"
const META = "meta"

export interface NodeExtensionStoreOptions {
  /**
   * Base de los perfiles (`<home>/profiles`). Sin ella, `forProfile` falla cerrado: el store no
   * inventa una raíz de perfil dentro del workspace (D117).
   */
  readonly profiles?: string
}

/** Crea el factory que el host pide una vez por sesión montada. */
export function nodeExtensionStore(
  options: NodeExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const profiles = options.profiles === undefined ? undefined : resolve(options.profiles)
  const profileDirectory = (name: string): string => {
    if (profiles === undefined) {
      throw new TypeError("The extension store has no profiles root")
    }
    if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
      throw new TypeError(`Invalid extension profile name: ${String(name)}`)
    }
    return join(profiles, name, PROFILE_EXTENSIONS)
  }
  return {
    forProfile(name) {
      return createStore(profileDirectory(name))
    },
    async recordProfileApproval(name, approval) {
      const directory = profileDirectory(name)
      if (!isProfileApproval(approval)) {
        throw new TypeError("Invalid profile artifact approval")
      }
      // La línea se escribe en el archivo de ese perfil: si el registro nombra otro, la auditoría
      // diría que se aprobó algo en un perfil donde no está.
      if (approval.profile !== name) {
        throw new TypeError("The approval profile does not match the store profile")
      }
      await mkdir(directory, { recursive: true })
      const line = `${JSON.stringify({ type: "approval", ...approval })}\n`
      await writeFile(join(directory, APPROVALS), line, { encoding: "utf8", flag: "a" })
    },
    async writeProfileDescriptor(name, descriptor) {
      const directory = join(profileDirectory(name), META)
      if (!isProfileDescriptor(descriptor)) {
        throw new TypeError("Invalid profile artifact descriptor")
      }
      await mkdir(directory, { recursive: true })
      const target = join(directory, `${descriptor.id}.json`)
      const temporary = `${target}.${randomUUID()}.tmp`
      await writeFile(temporary, `${JSON.stringify(descriptor, null, 2)}\n`)
      await rename(temporary, target)
    },
  }
}

function createStore(directory: string): ExtensionStore {
  const indexPath = join(directory, INDEX)
  const modulePath = (id: string, version: string): string => join(directory, id, version, MODULE)

  return {
    async writeModule(id, version, source): Promise<ExtensionArtifact> {
      requireId(id)
      requireVersion(version)
      const path = modulePath(id, version)
      const existing = await readText(path)
      if (existing !== undefined) {
        // El hash identifica el contenido: dos contenidos distintos no pueden compartir versión.
        if (existing === source) return { version, url: pathToFileURL(path).href, path }
        throw new Error(`Extension version already exists with different content: ${id}@${version}`)
      }
      await mkdir(dirname(path), { recursive: true })
      const temporary = `${path}.tmp-${randomUUID()}`
      try {
        await writeFile(temporary, source, "utf8")
        await rename(temporary, path)
      } catch (error) {
        // Un fallo a mitad no deja el temporal: el `mod.js` definitivo solo aparece tras el rename.
        await rm(temporary, { force: true }).catch(() => undefined)
        throw error
      }
      return { version, url: pathToFileURL(path).href, path }
    },
    async removeModule(id) {
      requireId(id)
      await rm(join(directory, id), { recursive: true, force: true })
    },
    async readModule(id, version) {
      requireId(id)
      requireVersion(version)
      return await readText(modulePath(id, version))
    },
    readIndex: () => readText(indexPath),
    async appendIndex(line) {
      await mkdir(directory, { recursive: true })
      await writeFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        encoding: "utf8",
        flag: "a",
      })
    },
    async removeAll() {
      await rm(directory, { recursive: true, force: true })
    },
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
  if (typeof value.id !== "string" || !COMPONENT_ID.test(value.id)) return false
  if (typeof value.version !== "string" || value.version.trim() === "") return false
  if (value.format !== "source" && value.format !== "bundle") return false
  if (typeof value.harness !== "string" || value.harness.trim() === "") return false
  if (typeof value.bundleHash !== "string" || !VERSION.test(value.bundleHash)) return false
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
  if (typeof value.id !== "string" || !COMPONENT_ID.test(value.id)) return false
  if (typeof value.hash !== "string" || !VERSION.test(value.hash)) return false
  if (typeof value.profile !== "string" || !PROFILE_NAME.test(value.profile)) return false
  if (value.scope !== "profile") return false
  if (typeof value.capabilities !== "object" || value.capabilities === null) return false
  return typeof value.at === "string" && value.at.length > 0
}

function requireId(id: string): void {
  if (typeof id !== "string" || !COMPONENT_ID.test(id)) {
    throw new TypeError(`Invalid extension id: ${String(id)}`)
  }
}

function requireVersion(version: string): void {
  if (typeof version !== "string" || !VERSION.test(version)) {
    throw new TypeError(`Invalid extension version: ${String(version)}`)
  }
}
