/**
 * Caché en memoria de builds de autoría por sesión (D332).
 *
 * Permite que `build_extension` guarde el manifiesto construido y devuelva un `buildId` corto que
 * `try_extension` e `install_extension` resuelven sin que el modelo reemita cientos de líneas de
 * código en cada llamada. La caché vive únicamente en la sesión y se vacía al disponer el árbol.
 */
import type { Component, ExtensionManifest } from "../contracts.ts"

/** Clave de Stroma bajo la que vive la caché de builds de una sesión. */
export const AUTHORING_BUILD_CACHE_KEY = "authoringBuilds"

/** Tope por defecto de builds retenidos en una misma sesión. */
export const AUTHORING_CACHE_MAX_ENTRIES = 32

/** Entrada almacenada en la caché de autoría de la sesión. */
export interface AuthoringBuildEntry {
  readonly buildId: string
  readonly manifest: ExtensionManifest
  readonly hash: string
  readonly entryHash: string
  /** Ruta de origen en `ctx.fs` cuando el build se construyó desde archivo. */
  readonly sourcePath?: string
  readonly createdAt: string
}

/** Input para registrar un build recién construido. */
export interface AuthoringBuildRecord {
  readonly manifest: ExtensionManifest
  readonly hash: string
  readonly entryHash: string
  readonly sourcePath?: string
}

/** Caché acotada de builds de autoría para una sesión. */
export interface AuthoringBuildCache {
  put(record: AuthoringBuildRecord): AuthoringBuildEntry
  get(buildId: string): AuthoringBuildEntry | undefined
  list(): readonly AuthoringBuildEntry[]
  clear(): void
}

export interface AuthoringBuildCacheOptions {
  /** Máximo de entradas retenidas antes de desalojar la más antigua. Por defecto 32. */
  readonly maxEntries?: number
  /** Reloj inyectable para pruebas. */
  readonly now?: () => Date
}

/** Crea una caché FIFO en memoria de builds de autoría para una sesión. */
export function createAuthoringBuildCache(
  options: AuthoringBuildCacheOptions = {},
): AuthoringBuildCache {
  const maxEntries = options.maxEntries ?? AUTHORING_CACHE_MAX_ENTRIES
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError("maxEntries must be a positive integer")
  }
  const now = options.now ?? (() => new Date())
  const entries = new Map<string, AuthoringBuildEntry>()
  let seq = 0

  return {
    put(record: AuthoringBuildRecord): AuthoringBuildEntry {
      seq++
      const prefix = record.hash.slice(0, 10)
      const buildId = `b_${seq}_${prefix}`
      const entry: AuthoringBuildEntry = Object.freeze({
        buildId,
        manifest: record.manifest,
        hash: record.hash,
        entryHash: record.entryHash,
        ...(record.sourcePath === undefined ? {} : { sourcePath: record.sourcePath }),
        createdAt: now().toISOString(),
      })
      entries.set(buildId, entry)
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return entry
    },
    get(buildId: string): AuthoringBuildEntry | undefined {
      return entries.get(buildId)
    },
    list(): readonly AuthoringBuildEntry[] {
      return Object.freeze([...entries.values()])
    },
    clear(): void {
      entries.clear()
    },
  }
}

/**
 * Componente Stroma por sesión que provee una caché de builds aislada y la limpia en el teardown.
 */
export function authoringBuildCacheComponent(
  options: AuthoringBuildCacheOptions = {},
): Component {
  return {
    inject: [],
    provide: [AUTHORING_BUILD_CACHE_KEY],
    apply: async function* (ctx) {
      const cache = createAuthoringBuildCache(options)
      yield () => cache.clear()
      yield ctx.provide(AUTHORING_BUILD_CACHE_KEY, cache)
    },
  }
}
