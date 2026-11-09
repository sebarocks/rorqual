/**
 * Store de extensiones de Node: el mismo puerto que Deno sobre `node:*` (Fase 7).
 *
 * Bun reutiliza este adaptador, como ya hace con el filesystem y las sesiones: dos copias de
 * `node:fs` solo darían dos sitios donde divergir. Lo propio de Node es `pathToFileURL`, que
 * construye la URL que el loader importa con el estilo de rutas del proceso.
 *
 * La escritura es atómica (temporal + `rename`) y una versión existente no se pisa. El índice es
 * texto JSONL sin interpretar.
 */
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { ExtensionArtifact, ExtensionStore, ExtensionStoreFactory } from "@rorqual/harness"
import { hasSystemCode } from "./errors.ts"

const DEFAULT_DIRECTORY = ".rorqual/extensions"
const SESSION_ID = /^[a-zA-Z0-9_-]+$/
const PROFILE_NAME = /^[a-z][a-z0-9_-]{0,63}$/
/** Subdirectorio de artefactos dentro del perfil (modelo de extensiones, §4.3). */
const PROFILE_EXTENSIONS = "extensions"
// La forma se valida aquí y no importando valores del harness: el test de plataforma corre
// sin el loader de Deno. El contrato compartido fija la misma forma en los tres runtimes.
const COMPONENT_ID = /^[a-z][a-z0-9_-]{0,63}$/
const VERSION = /^[0-9a-f]{12,64}$/
const MODULE = "mod.js"
const INDEX = "index.jsonl"

export interface NodeExtensionStoreOptions {
  /** Base del ámbito de sesión. Por defecto `.rorqual/extensions`. */
  readonly directory?: string
  /**
   * Base de los perfiles (`<home>/profiles`). Sin ella, `forProfile` falla cerrado: el store no
   * inventa una raíz de perfil dentro del workspace (D117).
   */
  readonly profiles?: string
}

/** Crea el factory que el host pide una vez por sesión. */
export function nodeExtensionStore(
  options: NodeExtensionStoreOptions = {},
): ExtensionStoreFactory {
  const directory = resolve(options.directory ?? DEFAULT_DIRECTORY)
  const profiles = options.profiles === undefined ? undefined : resolve(options.profiles)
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
    async listSessions() {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (hasSystemCode(error, "ENOENT")) return []
        throw error
      }
      return entries
        .filter((entry) => entry.isDirectory() && SESSION_ID.test(entry.name))
        .map((entry) => entry.name)
        .sort()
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
      await rm(join(sessionDirectory, id), { recursive: true, force: true })
    },
    async readModule(id, version) {
      requireId(id)
      requireVersion(version)
      return await readText(modulePath(id, version))
    },
    readIndex: () => readText(indexPath),
    async appendIndex(line) {
      await mkdir(sessionDirectory, { recursive: true })
      await writeFile(indexPath, line.endsWith("\n") ? line : `${line}\n`, {
        encoding: "utf8",
        flag: "a",
      })
    },
    async removeAll() {
      await rm(sessionDirectory, { recursive: true, force: true })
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
