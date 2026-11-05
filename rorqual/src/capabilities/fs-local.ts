/**
 * Backend local de la capacidad `fs`.
 *
 * Implementa `FsBackend` sobre un `LocalFileSystemPort`: resuelve roots, canoniza rutas, sigue
 * symlinks con la política compartida de `paths.ts`, produce la versión con SHA-256 del contenido y
 * aplica las intenciones `createIfAbsent`/`replaceIfVersion` bajo un lock por `targetKey`.
 *
 * El backend **no decide política**: no guarda límites ni pide autorización. Recibe la instantánea
 * de `FsLimits` de la sesión en cada operación y la aplica; la decisión de cuándo escribir, con qué
 * modo y con qué aprobación vive en `fsProvider`.
 *
 * La versión es SHA-256 del contenido (M10b-2), no la identidad de stat de DSH: Deno expone `mtime`
 * y `ctime` con resolución de milisegundos, mientras que Node/Bun tienen nanosegundos; un token de
 * stat sería más débil en Deno y reintroduciría metadata en la guarda. Como `FsVersion` es opaca,
 * el backend puede cambiar de token en el futuro sin tocar la política ni las tools.
 *
 * El lock serializa mutaciones del mismo `targetKey`, no lecturas. Sin publicación atómica una
 * lectura concurrente puede ver un archivo a medio escribir y un proceso externo no pasa por el
 * lock; eso queda en P13.
 */
import type {
  FsBackend,
  FsEditRequest,
  FsEditResult,
  FsInfo,
  FsLimits,
  FsTarget,
  FsVersion,
  FsWriteIntent,
  FsWriteResult,
} from "../contracts.ts"
import { asFsVersion } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { applyExactEdit, contentHash } from "../fs-edit.ts"
import {
  childPath,
  createRootResolver,
  mapPortError,
  type PathPort,
  type TargetResolution,
} from "./paths.ts"

const UTF8 = new TextDecoder("utf-8", { fatal: true })
const ENCODER = new TextEncoder()

/** Metadata que el puerto local informa para una entrada. */
export interface FileSystemStat {
  readonly size: number
  readonly isFile: boolean
  readonly isDirectory: boolean
}

/**
 * Puerto de filesystem local.
 *
 * `realPath` es obligatorio y no opcional: sin resolución canónica no se puede garantizar que la
 * ruta quede dentro de un root. Los errores que lance se traducen por nombre (`NotFound`,
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`), así que un puerto falso
 * puede producirlos con cualquier error cuyo `name` sea el esperado.
 *
 * `readFile` devuelve **bytes**: la política de texto —decodificar en UTF-8 estricto— vive en el
 * backend local. `writeFile` es opcional: un host que no puede escribir no lo implementa y su
 * composición monta solo lectura.
 */
export interface LocalFileSystemPort extends PathPort {
  stat(path: string): Promise<FileSystemStat>
  readFile(path: string): Promise<Uint8Array>
  /** Nombres de las entradas de un directorio, sin `.` ni `..`. */
  readDir(path: string): Promise<readonly string[]>
  /** Escritura completa del archivo (crea o trunca). Ausente = el host no puede escribir. */
  writeFile?(path: string, bytes: Uint8Array): Promise<void>
}

export interface LocalFileSystemBackendOptions {
  /** Roots dentro de los que se permite operar. Obligatorio y no vacío. */
  readonly roots: readonly string[]
  /**
   * Puerto de filesystem local. **Obligatorio**: el backend no aporta un default, porque un default
   * ataría el harness al host. La plataforma lo entrega desde fuera.
   */
  readonly fileSystem: LocalFileSystemPort
}

/**
 * Construye el backend local.
 *
 * Valida la **forma** de los roots y el puerto al construir; la existencia de cada root se resuelve
 * en la primera operación con `createRootResolver`, que no memoriza un fallo, así que un root
 * creado después se recoge sin remontar el backend. Los límites no se validan aquí: son de la
 * sesión y llegan en cada operación.
 */
export function localFileSystemBackend(
  options: LocalFileSystemBackendOptions,
): FsBackend {
  const roots = options.roots
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new Error("fs requires at least one root")
  }
  const configuredRoots: readonly string[] = Object.freeze(roots.map((root) => {
    if (typeof root !== "string" || root.length === 0) {
      throw new Error("fs roots must be non-empty strings")
    }
    return root
  }))
  if (options.fileSystem === undefined) {
    throw new TypeError("fs requires a fileSystem port")
  }
  const port = options.fileSystem
  const writable = typeof port.writeFile === "function"
  const { locate, locateTarget } = createRootResolver(configuredRoots, port)

  /** Cola FIFO por target: dos mutaciones del mismo archivo no se pisan. */
  const locks = new Map<string, Promise<void>>()
  const withLock = async <T>(key: string, op: () => Promise<T>): Promise<T> => {
    const prior = locks.get(key) ?? Promise.resolve()
    const run = prior.then(op, op)
    // El tail mantiene viva la cadena aunque esta operación falle; el siguiente espera y ve el
    // resultado real.
    const tail = run.then(() => undefined, () => undefined)
    locks.set(key, tail)
    try {
      return await run
    } finally {
      if (locks.get(key) === tail) locks.delete(key)
    }
  }

  const targetOf = (path: string): FsTarget => ({ targetKey: path, displayPath: path })

  /**
   * Resuelve un nombre a un target. `locate` cubre existentes, `.` y directorios; si la ruta no
   * existe se prueba `locateTarget`, que canoniza el padre. Un escape o un permiso denegado no cae
   * al fallback: solo «no existe» habilita el destino nuevo.
   */
  const resolve = async (path: string, signal?: AbortSignal): Promise<FsTarget> => {
    signal?.throwIfAborted()
    try {
      return targetOf(await locate(path))
    } catch (error) {
      if (!(error instanceof HarnessError) || error.code !== HarnessErrorCode.NOT_FOUND) {
        throw error
      }
    }
    const target: TargetResolution = await locateTarget(path)
    signal?.throwIfAborted()
    return targetOf(target.path)
  }

  const stat = async (
    target: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsInfo | undefined> => {
    signal?.throwIfAborted()
    try {
      const info = await port.stat(target.targetKey)
      return {
        kind: info.isFile ? "file" : info.isDirectory ? "directory" : "other",
        size: info.size,
      }
    } catch (error) {
      if (!isMissing(error)) throw mapPortError(error, target.displayPath)
      return undefined
    }
  }

  const readText = async (
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<{ readonly text: string; readonly version: FsVersion }> => {
    signal?.throwIfAborted()
    const info = await stat(target, signal)
    if (info === undefined) throw notFound(target.displayPath)
    if (info.kind !== "file") {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `Not a file: ${target.displayPath}`,
      )
    }
    if (info.size !== undefined && info.size > limits.maxBytes) {
      throw tooLarge(target.displayPath, limits.maxBytes)
    }
    const bytes = await readBytes(target)
    if (bytes.length > limits.maxBytes) throw tooLarge(target.displayPath, limits.maxBytes)
    signal?.throwIfAborted()
    return { text: decode(bytes, target.displayPath), version: await versionOf(bytes) }
  }

  const list = async (
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<readonly FsTarget[]> => {
    signal?.throwIfAborted()
    const info = await stat(target, signal)
    if (info === undefined) throw notFound(target.displayPath)
    if (info.kind !== "directory") {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `Not a directory: ${target.displayPath}`,
      )
    }
    let names: readonly string[]
    try {
      names = await port.readDir(target.targetKey)
    } catch (error) {
      throw mapPortError(error, target.displayPath)
    }
    if (names.length > limits.maxEntries) {
      throw new HarnessError(
        HarnessErrorCode.TOO_LARGE,
        `Directory exceeds ${limits.maxEntries} entries: ${target.displayPath}`,
      )
    }
    // La entrada conserva su nombre, no el destino de un symlink (F3): `resolve` del mismo nombre
    // vuelve a aplicar la contención y puede rechazarlo.
    return [...names].sort().map((name) => ({
      targetKey: childPath(target.targetKey, name, port.pathStyle),
      displayPath: childPath(target.displayPath, name, port.pathStyle),
    }))
  }

  const writeText = async (
    target: FsTarget,
    content: string,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsWriteResult> => {
    if (typeof content !== "string") {
      throw new TypeError("fs.writeText requires the content as a string")
    }
    const bytes = ENCODER.encode(content)
    if (bytes.length > limits.maxBytes) throw tooLarge(target.displayPath, limits.maxBytes)
    return await withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      const info = await stat(target, signal)
      if (info !== undefined && info.kind !== "file") {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Not a file: ${target.displayPath}`,
        )
      }
      let current: { readonly text: string; readonly version: FsVersion } | undefined
      if (info !== undefined) current = await readText(target, limits, signal)
      if (intent.kind === "createIfAbsent") {
        if (info !== undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file already exists: ${target.displayPath}`,
          )
        }
      } else {
        if (info === undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file no longer exists: ${target.displayPath}`,
          )
        }
        if (current === undefined || current.version !== intent.version) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file changed since it was read: ${target.displayPath}`,
          )
        }
      }
      signal?.throwIfAborted()
      try {
        await port.writeFile!(target.targetKey, bytes)
      } catch (error) {
        throw mapPortError(error, target.displayPath)
      }
      return {
        target,
        operation: info === undefined ? "create" : "update",
        bytes: bytes.length,
        version: await versionOf(bytes),
        before: current === undefined ? null : normalizeLineEndings(current.text),
        after: normalizeLineEndings(content),
      }
    })
  }

  const editText = async (
    target: FsTarget,
    edit: FsEditRequest,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsEditResult> => {
    if (intent.kind !== "replaceIfVersion") {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "An edit requires a replaceIfVersion intent",
      )
    }
    return await withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      const info = await stat(target, signal)
      if (info === undefined) {
        throw new HarnessError(
          HarnessErrorCode.CONFLICT,
          `The file changed since it was read: ${target.displayPath}`,
        )
      }
      if (info.kind !== "file") {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Not a file: ${target.displayPath}`,
        )
      }
      const current = await readText(target, limits, signal)
      if (current.version !== intent.version) {
        throw new HarnessError(
          HarnessErrorCode.CONFLICT,
          `The file changed since it was read: ${target.displayPath}`,
        )
      }
      const applied = applyExactEdit(current.text, edit)
      const bytes = ENCODER.encode(applied.content)
      if (bytes.length > limits.maxBytes) {
        throw tooLarge(target.displayPath, limits.maxBytes)
      }
      signal?.throwIfAborted()
      try {
        await port.writeFile!(target.targetKey, bytes)
      } catch (error) {
        throw mapPortError(error, target.displayPath)
      }
      return {
        target,
        operation: "update",
        bytes: bytes.length,
        version: await versionOf(bytes),
        before: normalizeLineEndings(current.text),
        after: normalizeLineEndings(applied.content),
        replacements: applied.replacements,
      }
    })
  }

  const readBytes = async (target: FsTarget): Promise<Uint8Array> => {
    try {
      return await port.readFile(target.targetKey)
    } catch (error) {
      throw mapPortError(error, target.displayPath)
    }
  }

  const backend: FsBackend = { writable, resolve, stat, readText, list }
  return writable ? { ...backend, writeText, editText } : backend
}

/** SHA-256 en hexadecimal: la versión del backend local. */
async function versionOf(bytes: Uint8Array): Promise<FsVersion> {
  return asFsVersion(await contentHash(bytes))
}

function decode(bytes: Uint8Array, path: string): string {
  try {
    return UTF8.decode(bytes)
  } catch (cause) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Text is not valid UTF-8: ${path}`,
      { cause },
    )
  }
}

/** Base del diff: el original se conserva en la escritura, pero antes/después se comparan en LF. */
function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

function notFound(path: string): HarnessError {
  return new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
}

function tooLarge(path: string, maxBytes: number): HarnessError {
  return new HarnessError(
    HarnessErrorCode.TOO_LARGE,
    `File exceeds ${maxBytes} bytes: ${path}`,
  )
}

/** Nombre de un error del puerto, que es la parte estable entre el puerto real y uno falso. */
function errorName(error: unknown): string {
  if (typeof error !== "object" || error === null || !("name" in error)) return ""
  const name = (error as { readonly name?: unknown }).name
  return typeof name === "string" ? name : ""
}

function isMissing(error: unknown): boolean {
  const name = errorName(error)
  return name === "NotFound" || name === "NotADirectory"
}
