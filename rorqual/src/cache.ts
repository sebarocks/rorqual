/**
 * Almacén namespaced de snapshots (`llm.cache`, M0b).
 *
 * El kernel guarda aquí lo que baja `connect`: `<raíz>/<namespace>/<clave>`. Un artefacto no toca el
 * filesystem; recibe este servicio, y cada plugin queda acotado a su namespace por la validación de
 * segmentos. La escritura es atómica: un temporal del mismo directorio y `rename`, así que un
 * snapshot a medio escribir no reemplaza al anterior.
 *
 * La raíz la decide el host —en el despliegue, `<home>`; el namespace `providers` deja los snapshots
 * en `<home>/providers/<id>/models.json`— y el filesystem es el puerto de sesiones, que ya tiene
 * `ensureDirectory`, `rename` y `remove`. El kernel no conoce ninguna ruta.
 */
import type { Component } from "@rorqual/stroma"
import type { LlmCache } from "./contracts.ts"
import { HarnessError } from "./errors.ts"

/** Lo mínimo del puerto de archivos que necesita el almacén. */
export interface CacheFileSystem {
  ensureDirectory(path: string): Promise<void>
  readTextFile(path: string): Promise<string | undefined>
  appendTextFile(path: string, content: string): Promise<void>
  rename(from: string, to: string): Promise<boolean>
  remove(path: string): Promise<void>
}

export interface LlmCacheOptions {
  /** Directorio raíz del almacén; el host lo resuelve (p. ej. el home del despliegue). */
  readonly root: string
  readonly fileSystem: CacheFileSystem
  /** Generador del sufijo del temporal; se inyecta para que las pruebas sean deterministas. */
  readonly createTemp?: () => string
}

/** Un segmento de namespace o clave: sin `/`, sin `..`, sin vacío. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Construye el almacén.
 *
 * `root` se normaliza sin barra final y se exige no vacío: un almacén sin raíz escribiría en el
 * directorio de trabajo, que es justo lo que el home existe para evitar.
 */
export function llmCache(options: LlmCacheOptions): LlmCache {
  const root = options.root.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
  if (root.length === 0) throw new TypeError("llmCache requires a non-empty root")
  if (typeof options.fileSystem.rename !== "function") {
    throw new TypeError("llmCache requires a filesystem with rename")
  }
  const fileSystem = options.fileSystem
  const createTemp = options.createTemp ?? (() => crypto.randomUUID())

  const pathFor = (namespace: string, key: string): string => {
    assertSegment(namespace, "namespace")
    // La clave admite subdirectorios (`<id>/models.json`), pero cada segmento se valida: `..` y
    // segmentos vacíos no pueden escapar de la raíz del namespace.
    for (const segment of key.split("/")) assertSegment(segment, "key")
    return `${root}/${namespace}/${key}`
  }

  return {
    async read(namespace, key) {
      const path = pathFor(namespace, key)
      const text = await fileSystem.readTextFile(path)
      return text === undefined ? undefined : new TextEncoder().encode(text)
    },
    async write(namespace, key, bytes) {
      const path = pathFor(namespace, key)
      const slash = path.lastIndexOf("/")
      await fileSystem.ensureDirectory(path.slice(0, slash))
      const temporary = `${path}.${createTemp()}.tmp`
      try {
        await fileSystem.appendTextFile(temporary, new TextDecoder().decode(bytes))
        const renamed = await fileSystem.rename(temporary, path)
        if (!renamed) throw new Error(`could not publish ${path}`)
      } catch (error) {
        await fileSystem.remove(temporary).catch(() => undefined)
        throw error
      }
    },
    async remove(namespace, key) {
      const path = pathFor(namespace, key)
      // Borrar una clave ausente no es un error: invalidar un snapshot o un marcador de fallo que
      // todavía no existe es una operación normal del alta y del `connect`.
      if (await fileSystem.readTextFile(path) === undefined) return
      await fileSystem.remove(path)
    },
  }
}

/** Componente que publica `llm.cache`; el host lo monta cuando hay home. */
export function cacheComponent(cache: LlmCache): Component {
  return {
    inject: [],
    provide: ["llm.cache"],
    apply: async function* (ctx) {
      yield ctx.provide("llm.cache", cache)
    },
  }
}

function assertSegment(segment: string, what: string): void {
  if (!SEGMENT.test(segment) || segment === "." || segment === "..") {
    throw new HarnessError("invalid_input", `invalid cache ${what}: ${JSON.stringify(segment)}`)
  }
}
