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
 * El lock serializa mutaciones del mismo `targetKey`, no lecturas. La publicación es atómica por
 * contrato del puerto: un lector concurrente ve el contenido viejo o el nuevo, nunca un prefijo
 * (D241); un proceso externo que no pasa por el lock sigue pudiendo cambiar el archivo entre la
 * revalidación y la publicación, y la guarda por versión acota esa ventana.
 */
import type {
  FsBackend,
  FsEditRequest,
  FsEditResult,
  FsFeatures,
  FsInfo,
  FsLimits,
  FsMutationResult,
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
  type PathStyle,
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
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`, `TooLarge`, `AlreadyExists`,
 * `CrossDevice`), así que un puerto falso puede producirlos con cualquier error cuyo `name` sea el
 * esperado.
 *
 * `readFile` devuelve **bytes**: la política de texto —decodificar en UTF-8 estricto— vive en el
 * backend local. Con `maxBytes` lee de forma acotada sobre el descriptor abierto y lanza un error
 * con nombre `TooLarge` si el archivo lo excede, sin materializarlo entero (D242).
 *
 * Los métodos de mutación son **opcionales**: un puerto que solo lee no los implementa y el backend
 * deriva sus `FsFeatures` de los que existan (D252). Las plataformas reales —Deno, Node y Bun—
 * implementan todos. `writeFileAtomic` es la única vía de escritura: no existe una escritura directa
 * que pueda truncar el destino (D241).
 */
export interface LocalFileSystemPort extends PathPort {
  stat(path: string): Promise<FileSystemStat>
  /** Lectura acotada sobre el descriptor abierto; `TooLarge` si excede `maxBytes` (D242). */
  readFile(path: string, maxBytes?: number): Promise<Uint8Array>
  /** Nombres de las entradas de un directorio, sin `.` ni `..`. */
  readDir(path: string): Promise<readonly string[]>
  /**
   * Publica un temporal del mismo directorio con `rename` (`replace`) o `link` (creación sin
   * pisar). El destino nunca queda truncado a medias y no sobrevive ningún temporal (D241).
   */
  writeFileAtomic?(
    path: string,
    bytes: Uint8Array,
    options: { readonly replace: boolean },
  ): Promise<"created" | "replaced">
  /** Crea un directorio; `recursive` crea los padres que falten. */
  makeDir?(path: string, options: { readonly recursive: boolean }): Promise<void>
  /** Borra un archivo o un directorio **vacío**; un directorio con entradas falla. */
  remove?(path: string): Promise<void>
  /** Renombra sin reemplazar el destino; `CrossDevice` si cruza de dispositivo. */
  rename?(from: string, to: string): Promise<void>
  /** Crea un symlink; `target` es el destino que el enlace referencia. */
  symlink?(target: string, path: string): Promise<void>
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
  /**
   * Lo que este backend garantiza (D252).
   *
   * Las features salen de los métodos que el puerto implementa: un puerto parcial —un backend remoto
   * que solo lee y escribe objetos— no declara directorios, movimiento ni symlinks, y la composición
   * no registra esas familias. La escritura y el borrado de archivos van juntos: `remove_path` es
   * parte de la familia de escritura (D246).
   */
  const features: FsFeatures = {
    write: typeof port.writeFileAtomic === "function" && typeof port.remove === "function",
    bytes: typeof port.writeFileAtomic === "function",
    dirs: typeof port.makeDir === "function" && typeof port.remove === "function",
    move: typeof port.rename === "function",
    links: typeof port.symlink === "function",
  }
  const writable = features.write || features.bytes || features.dirs || features.move ||
    features.links
  const { locate, locateCreatable, locateTarget, roots: resolveRoots } = createRootResolver(
    configuredRoots,
    port,
  )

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

  /**
   * Toma los locks de varias rutas en orden estable.
   *
   * Un `move` toca dos targets y dos movimientos cruzados no pueden esperarse mutuamente: el orden
   * lexicográfico fija uno solo.
   */
  const withLocks = async <T>(keys: readonly string[], op: () => Promise<T>): Promise<T> => {
    const ordered = [...new Set(keys)].sort()
    const run = (index: number): Promise<T> =>
      index === ordered.length ? op() : withLock(ordered[index]!, () => run(index + 1))
    return await run(0)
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
    // La lectura acotada es una sola operación sobre el descriptor (D242): el puerto corta antes de
    // materializar un archivo mayor que `maxBytes` y la versión sale de esos mismos bytes.
    const bytes = await readPortBytes(target, limits.maxBytes)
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
            `The file already exists: ${target.displayPath}. Read the file, then retry with the current version (${
              current?.version ?? "unknown"
            }).`,
          )
        }
      } else {
        if (info === undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file no longer exists: ${target.displayPath}. Read the file, then retry.`,
          )
        }
        if (current === undefined || current.version !== intent.version) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file changed since it was read: ${target.displayPath}. Read the file, then retry (version ${
              current?.version ?? "unknown"
            }).`,
          )
        }
      }
      signal?.throwIfAborted()
      try {
        // La creación publica sin pisar (`link`) y el reemplazo con `rename`; en ambos casos el
        // destino pasa de una versión completa a otra, nunca por un estado truncado (D241).
        await port.writeFileAtomic!(target.targetKey, bytes, {
          replace: intent.kind === "replaceIfVersion",
        })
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
          `The file no longer exists: ${target.displayPath}. Read the file, then retry.`,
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
          `The file changed since it was read: ${target.displayPath}. Read the file, then retry (version ${current.version}).`,
        )
      }
      const applied = applyExactEdit(current.text, edit)
      const bytes = ENCODER.encode(applied.content)
      if (bytes.length > limits.maxBytes) {
        throw tooLarge(target.displayPath, limits.maxBytes)
      }
      signal?.throwIfAborted()
      try {
        await port.writeFileAtomic!(target.targetKey, bytes, { replace: true })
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

  /** Lectura del puerto: bytes acotados y error de política traducido. */
  const readPortBytes = async (target: FsTarget, maxBytes?: number): Promise<Uint8Array> => {
    try {
      return await port.readFile(target.targetKey, maxBytes)
    } catch (error) {
      throw mapPortError(error, target.displayPath)
    }
  }

  const readBinary = async (
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly version: FsVersion }> => {
    signal?.throwIfAborted()
    const info = await stat(target, signal)
    if (info === undefined) throw notFound(target.displayPath)
    if (info.kind !== "file") {
      throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${target.displayPath}`)
    }
    const bytes = await readPortBytes(target, limits.maxBytes)
    if (bytes.length > limits.maxBytes) throw tooLarge(target.displayPath, limits.maxBytes)
    signal?.throwIfAborted()
    return { bytes, version: await versionOf(bytes) }
  }

  const writeBytes = async (
    target: FsTarget,
    bytes: Uint8Array,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsMutationResult> => {
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError("fs.writeBytes requires the content as a Uint8Array")
    }
    if (bytes.length > limits.maxBytes) throw tooLarge(target.displayPath, limits.maxBytes)
    return await withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      const info = await stat(target, signal)
      if (info !== undefined && info.kind !== "file") {
        throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${target.displayPath}`)
      }
      let current: { readonly bytes: Uint8Array; readonly version: FsVersion } | undefined
      if (info !== undefined) current = await readBinary(target, limits, signal)
      if (intent.kind === "createIfAbsent") {
        if (info !== undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file already exists: ${target.displayPath}. Read the file, then retry with the current version (${
              current?.version ?? "unknown"
            }).`,
          )
        }
      } else {
        if (info === undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file no longer exists: ${target.displayPath}. Read the file, then retry.`,
          )
        }
        if (current === undefined || current.version !== intent.version) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file changed since it was read: ${target.displayPath}. Read the file, then retry (version ${
              current?.version ?? "unknown"
            }).`,
          )
        }
      }
      signal?.throwIfAborted()
      try {
        await port.writeFileAtomic!(target.targetKey, bytes, {
          replace: intent.kind === "replaceIfVersion",
        })
      } catch (error) {
        throw mapPortError(error, target.displayPath)
      }
      return {
        target,
        operation: "write-bytes",
        bytes: bytes.length,
        version: await versionOf(bytes),
      }
    })
  }

  /** Resuelve un directorio que puede no existir, con sus padres ausentes (P13). */
  const resolveDirectory = async (path: string, signal?: AbortSignal): Promise<FsTarget> => {
    signal?.throwIfAborted()
    const resolved = await locateCreatable(path)
    signal?.throwIfAborted()
    return targetOf(resolved.path)
  }

  const makeDir = async (
    target: FsTarget,
    options: { readonly parents: boolean },
    _limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsMutationResult> => {
    return await withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      const info = await stat(target, signal)
      if (info !== undefined) {
        // Crear un directorio que ya existe es un no-op: `make_dir` no deja el árbol peor.
        if (info.kind === "directory") return { target, operation: "mkdir" }
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Not a directory: ${target.displayPath}`,
        )
      }
      try {
        await port.makeDir!(target.targetKey, { recursive: options.parents })
      } catch (error) {
        throw mapPortError(error, target.displayPath)
      }
      return { target, operation: "mkdir" }
    })
  }

  /** Un root declarado no se borra ni se mueve: es la frontera, no un destino. */
  const assertMutable = async (target: FsTarget): Promise<void> => {
    const roots = await resolveRoots()
    if (roots.some((root) => isSamePath(root, target.targetKey, port.pathStyle))) {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `Refusing to modify a configured root: ${target.displayPath}`,
      )
    }
  }

  const remove = async (target: FsTarget, signal?: AbortSignal): Promise<FsMutationResult> => {
    await assertMutable(target)
    return await withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      const info = await stat(target, signal)
      if (info === undefined) throw notFound(target.displayPath)
      if (info.kind === "other") {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Not a file or directory: ${target.displayPath}`,
        )
      }
      if (info.kind === "directory") {
        // Un directorio con entradas no se borra: el borrado recursivo no está soportado (P45).
        let names: readonly string[]
        try {
          names = await port.readDir(target.targetKey)
        } catch (error) {
          throw mapPortError(error, target.displayPath)
        }
        if (names.length > 0) {
          throw new HarnessError(
            HarnessErrorCode.INVALID_INPUT,
            `Directory is not empty: ${target.displayPath}`,
          )
        }
      }
      signal?.throwIfAborted()
      try {
        await port.remove!(target.targetKey)
      } catch (error) {
        throw mapPortError(error, target.displayPath)
      }
      return { target, operation: "delete" }
    })
  }

  const move = async (
    target: FsTarget,
    destination: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult> => {
    await assertMutable(target)
    return await withLocks([target.targetKey, destination.targetKey], async () => {
      signal?.throwIfAborted()
      const from = await stat(target, signal)
      if (from === undefined) throw notFound(target.displayPath)
      const to = await stat(destination, signal)
      if (to !== undefined) {
        throw new HarnessError(
          HarnessErrorCode.CONFLICT,
          `The destination already exists: ${destination.displayPath}`,
        )
      }
      if (
        from.kind === "directory" &&
        isInsidePath(target.targetKey, destination.targetKey, port.pathStyle)
      ) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `Cannot move a directory into itself: ${target.displayPath}`,
        )
      }
      signal?.throwIfAborted()
      try {
        await port.rename!(target.targetKey, destination.targetKey)
      } catch (error) {
        throw mapPortError(error, destination.displayPath)
      }
      return { target: destination, operation: "move" }
    })
  }

  const symlink = async (
    referent: FsTarget,
    link: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult> => {
    return await withLocks([referent.targetKey, link.targetKey], async () => {
      signal?.throwIfAborted()
      const existing = await stat(link, signal)
      if (existing !== undefined) {
        throw new HarnessError(
          HarnessErrorCode.CONFLICT,
          `The path already exists: ${link.displayPath}`,
        )
      }
      signal?.throwIfAborted()
      try {
        await port.symlink!(referent.targetKey, link.targetKey)
      } catch (error) {
        throw mapPortError(error, link.displayPath)
      }
      return { target: link, operation: "symlink" }
    })
  }

  // Solo se publican los métodos que las features declaran: la coherencia se valida al construir la
  // capacidad (D252) y un método sin feature es un error de composición.
  const backend: FsBackend = {
    writable,
    features,
    resolve,
    stat,
    readText,
    list,
    ...(features.write ? { writeText, editText, remove } : {}),
    ...(features.bytes ? { readBytes: readBinary, writeBytes } : {}),
    ...(features.dirs ? { resolveDirectory, makeDir } : {}),
    ...(features.move ? { move } : {}),
    ...(features.links ? { symlink } : {}),
    // `remove` también sirve a un backend de directorios sin escritura de texto.
    ...(features.dirs && !features.write ? { remove } : {}),
  }
  return backend
}

/**
 * Misma ruta canónica; en Windows no distingue mayúsculas.
 */
function isSamePath(a: string, b: string, style: PathStyle): boolean {
  return style === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** ¿`child` cae dentro de `parent`? Comparación por segmento, como la política de roots. */
function isInsidePath(parent: string, child: string, style: PathStyle): boolean {
  const sep = style === "win32" ? "\\" : "/"
  const [base, candidate] = style === "win32"
    ? [parent.toLowerCase(), child.toLowerCase()]
    : [parent, child]
  return candidate.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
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
