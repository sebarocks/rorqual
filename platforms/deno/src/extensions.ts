/**
 * Store de extensiones de Deno: un puerto real sobre `Deno.*` (Fase 7).
 *
 * Vive en la plataforma, no en el harness: el host solo conoce `ExtensionStoreFactory`. La ruta de
 * un módulo es `<directorio>/<sesión>/<componente>/<versión>/mod.js`; la versión es el hash de
 * contenido, así que una fuente nueva produce una URL nueva y el importador nativo no reutiliza la
 * versión anterior (D113).
 *
 * La escritura es atómica (temporal + `rename`) y una versión existente no se pisa. `readModule`
 * devuelve `undefined` si el archivo no está, que es lo que la restauración interpreta como
 * extensión perdida. El índice es texto JSONL: el store no lo interpreta.
 */
import type {
  ExtensionArtifact,
  ExtensionStore,
  ExtensionStoreFactory,
  GenerationSnapshot,
  ProfileArtifactApproval,
  ProfileArtifactDescriptor,
} from "@rorqual/harness"

const DEFAULT_DIRECTORY = ".rorqual/extensions"
const SESSION_ID = /^[a-zA-Z0-9_-]+$/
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
  /** Base del ámbito de sesión. Por defecto `.rorqual/extensions`. */
  readonly directory?: string
  /**
   * Base de los perfiles (`<home>/profiles`). Sin ella, `forProfile` falla cerrado: el store no
   * inventa una raíz de perfil dentro del workspace (D117).
   */
  readonly profiles?: string
}

/** Crea el factory que el host pide una vez por sesión. */
export function denoExtensionStore(
  options: DenoExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const directory = normalizeDirectory(options.directory ?? DEFAULT_DIRECTORY)
  const profiles = options.profiles === undefined ? undefined : normalizeDirectory(options.profiles)
  return {
    forSession(sessionId) {
      if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) {
        throw new TypeError(`Invalid extension session id: ${String(sessionId)}`)
      }
      return createStore(join(directory, sessionId))
    },
    forProfile(name) {
      if (profiles === undefined) {
        throw new TypeError("The extension store has no profiles root")
      }
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      return createStore(join(profiles, name, PROFILE_EXTENSIONS))
    },
    async archiveDeclaration(name, hash) {
      if (profiles === undefined) {
        throw new TypeError("The extension store has no profiles root")
      }
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      if (typeof hash !== "string" || !VERSION.test(hash)) {
        throw new TypeError(`Invalid extension generation: ${String(hash)}`)
      }
      const source = await readText(join(profiles, name, "profile.json"))
      if (source === undefined) {
        throw new Error(`The profile "${name}" has no declaration to archive`)
      }
      const directory = join(profiles, name, "declarations")
      const path = join(directory, `${hash}.json`)
      // Content-addressed: la misma generación es el mismo contenido; no se pisa.
      if (await readText(path) !== undefined) return
      await Deno.mkdir(directory, { recursive: true })
      const temporary = `${path}.tmp-${crypto.randomUUID()}`
      try {
        await Deno.writeTextFile(temporary, source)
        await Deno.rename(temporary, path)
      } catch (error) {
        await Deno.remove(temporary).catch(() => undefined)
        throw error
      }
    },
    async recordProfileApproval(name, approval) {
      if (profiles === undefined) {
        throw new TypeError("The extension store has no profiles root")
      }
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      if (!isProfileApproval(approval)) {
        throw new TypeError("Invalid profile artifact approval")
      }
      const directory = join(profiles, name, PROFILE_EXTENSIONS)
      await Deno.mkdir(directory, { recursive: true })
      const line = `${JSON.stringify({ type: "approval", ...approval })}\n`
      await Deno.writeTextFile(join(directory, APPROVALS), line, { append: true, create: true })
    },
    async writeProfileDescriptor(name, descriptor) {
      if (profiles === undefined) {
        throw new TypeError("The extension store has no profiles root")
      }
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      if (!isProfileDescriptor(descriptor)) {
        throw new TypeError("Invalid profile artifact descriptor")
      }
      const directory = join(profiles, name, PROFILE_EXTENSIONS, META)
      await Deno.mkdir(directory, { recursive: true })
      const target = join(directory, `${descriptor.id}.json`)
      const temporary = `${target}.${crypto.randomUUID()}.tmp`
      await Deno.writeTextFile(temporary, `${JSON.stringify(descriptor, null, 2)}\n`)
      await Deno.rename(temporary, target)
    },
    async archiveGenerationEntries(name, hash, snapshot) {
      if (profiles === undefined) {
        throw new TypeError("The extension store has no profiles root")
      }
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      if (typeof hash !== "string" || !VERSION.test(hash)) {
        throw new TypeError("Invalid generation hash")
      }
      if (!isGenerationSnapshot(snapshot)) {
        throw new TypeError("Invalid generation snapshot")
      }
      const directory = join(profiles, name, "declarations")
      await Deno.mkdir(directory, { recursive: true })
      const target = join(directory, `${hash}.entries.json`)
      try {
        await Deno.stat(target)
        return
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error
      }
      const temporary = `${target}.${crypto.randomUUID()}.tmp`
      await Deno.writeTextFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`)
      await Deno.rename(temporary, target)
    },
    async readGenerationEntries(name, hash) {
      if (profiles === undefined) return undefined
      if (typeof name !== "string" || !PROFILE_NAME.test(name)) {
        throw new TypeError(`Invalid extension profile name: ${String(name)}`)
      }
      if (typeof hash !== "string" || !VERSION.test(hash)) {
        throw new TypeError("Invalid generation hash")
      }
      let text: string
      try {
        text = await Deno.readTextFile(join(profiles, name, "declarations", `${hash}.entries.json`))
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return undefined
        throw error
      }
      const parsed = JSON.parse(text) as GenerationSnapshot
      if (!isGenerationSnapshot(parsed)) throw new TypeError("Invalid generation snapshot")
      return parsed
    },
    async listSessions() {
      const sessions: string[] = []
      try {
        for await (const entry of Deno.readDir(directory)) {
          if (entry.isDirectory && SESSION_ID.test(entry.name)) sessions.push(entry.name)
        }
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return []
        throw error
      }
      return sessions.sort()
    },
  }
}

function createStore(sessionDirectory: string): ExtensionStore {
  const indexPath = join(sessionDirectory, INDEX)
  const modulePath = (id: string, version: string): string =>
    join(sessionDirectory, id, version, MODULE)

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
        await Deno.remove(join(sessionDirectory, id), { recursive: true })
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
      await Deno.mkdir(sessionDirectory, { recursive: true })
      await Deno.writeTextFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        append: true,
        create: true,
      })
    },
    async removeAll() {
      try {
        await Deno.remove(sessionDirectory, { recursive: true })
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

function isGenerationSnapshot(value: GenerationSnapshot): boolean {
  if (typeof value !== "object" || value === null) return false
  if (typeof value.declaration !== "string" || !VERSION.test(value.declaration)) return false
  if (!Array.isArray(value.entries)) return false
  return value.entries.every((entry) =>
    typeof entry === "object" && entry !== null &&
    typeof entry.id === "string" && COMPONENT_ID.test(entry.id) &&
    typeof entry.version === "string" && VERSION.test(entry.version) &&
    (entry.scope === "session" || entry.scope === "profile") &&
    (entry.purpose === undefined || typeof entry.purpose === "string") &&
    typeof entry.intent === "object" && entry.intent !== null &&
    Array.isArray(entry.intent.inject) && Array.isArray(entry.intent.provide)
  )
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

function isProfileApproval(value: ProfileArtifactApproval): boolean {
  if (typeof value !== "object" || value === null) return false
  if (typeof value.id !== "string" || !COMPONENT_ID.test(value.id)) return false
  if (typeof value.version !== "string" || !VERSION.test(value.version)) return false
  if (value.scope !== "profile") return false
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
