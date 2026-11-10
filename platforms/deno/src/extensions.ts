/**
 * Store de extensiones de Deno: un puerto real sobre `Deno.*` (M14, M16).
 *
 * Vive en la plataforma, no en el harness: el host solo conoce `ExtensionStoreFactory`. Desde M16
 * la extensión es despliegue de perfil (D156), así que el único ámbito es
 * `profiles/<nombre>/extensions`; la ruta de un módulo es `<perfil>/extensions/<componente>/<versión>/mod.js`
 * y la versión es el hash de contenido, así que una fuente nueva produce una URL nueva y el
 * importador nativo no reutiliza la versión anterior (D113).
 *
 * La escritura es atómica (temporal + `rename`) y una versión existente no se pisa. `readModule`
 * devuelve `undefined` si el archivo no está, que es lo que el montaje interpreta como artefacto
 * perdido. El índice es texto JSONL: el store no lo interpreta.
 */
import type {
  DeploymentApproval,
  ExtensionArtifact,
  ExtensionStore,
  ExtensionStoreFactory,
  ProfileArtifactDescriptor,
} from "@rorqual/harness"

const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
/** Subdirectorio de artefactos dentro del perfil (modelo de extensiones, §4.3). */
const PROFILE_EXTENSIONS = "extensions"
// La forma se valida aquí y no importando valores del harness: el test de plataforma corre
// sin el loader de Deno. El contrato compartido fija la misma forma en los tres runtimes.
const COMPONENT_ID = /^[a-z][a-z0-9_-]{0,63}$/
const VERSION = /^[0-9a-f]{12,64}$/
const SEPARATOR = Deno.build.os === "windows" ? "\\" : "/"
const MODULE = "mod.js"
const INDEX = "index.jsonl"
const APPROVALS = "approvals.jsonl"
const META = "meta"

export interface DenoExtensionStoreOptions {
  /**
   * Base de los perfiles (`<home>/profiles`). Sin ella, `forProfile` falla cerrado: el store no
   * inventa una raíz de perfil dentro del workspace (D117).
   */
  readonly profiles?: string
}

/** Crea el factory que el host pide una vez por sesión montada. */
export function denoExtensionStore(
  options: DenoExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const profiles = options.profiles === undefined ? undefined : normalizeDirectory(options.profiles)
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
      await Deno.mkdir(directory, { recursive: true })
      const line = `${JSON.stringify({ type: "approval", ...approval })}\n`
      await Deno.writeTextFile(join(directory, APPROVALS), line, { append: true, create: true })
    },
    async writeProfileDescriptor(name, descriptor) {
      const directory = join(profileDirectory(name), META)
      if (!isProfileDescriptor(descriptor)) {
        throw new TypeError("Invalid profile artifact descriptor")
      }
      await Deno.mkdir(directory, { recursive: true })
      const target = join(directory, `${descriptor.id}.json`)
      const temporary = `${target}.${crypto.randomUUID()}.tmp`
      await Deno.writeTextFile(temporary, `${JSON.stringify(descriptor, null, 2)}\n`)
      await Deno.rename(temporary, target)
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
        if (existing === source) return { version, url: toFileUrl(path), path }
        throw new Error(`Extension version already exists with different content: ${id}@${version}`)
      }
      const directory = parentOf(path)
      await Deno.mkdir(directory, { recursive: true })
      const temporary = `${path}.tmp-${crypto.randomUUID()}`
      try {
        await Deno.writeTextFile(temporary, source)
        await Deno.rename(temporary, path)
      } catch (error) {
        // Un fallo a mitad no deja el temporal: el `mod.js` definitivo solo aparece tras el rename.
        await Deno.remove(temporary).catch(() => undefined)
        throw error
      }
      return { version, url: toFileUrl(path), path }
    },
    async removeModule(id) {
      requireId(id)
      try {
        await Deno.remove(join(directory, id), { recursive: true })
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error
      }
    },
    async readModule(id, version) {
      requireId(id)
      requireVersion(version)
      return await readText(modulePath(id, version))
    },
    readIndex: () => readText(indexPath),
    async appendIndex(line) {
      await Deno.mkdir(directory, { recursive: true })
      await Deno.writeTextFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        append: true,
        create: true,
      })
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

/** Normaliza la base una sola vez; conserva la raíz de un volumen de Windows. */
function normalizeDirectory(directory: string): string {
  if (directory.length === 0) {
    throw new TypeError("The extension store directory cannot be empty")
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
