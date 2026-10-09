/**
 * Capacidad `fs` de solo lectura (entrega 6.1).
 *
 * `fsProvider` publica un `FsService` acotado a una lista de roots y `fsTools` registra las tools
 * que lo consumen. La capacidad no escribe: la mutación queda para una entrega con approval
 * (P9.2), así que aquí no hay operación sensible que autorizar.
 *
 * La política vive en este módulo y el puerto `FileSystemPort` la hace probable sin permisos de
 * Deno: los tests usan un filesystem en memoria y comprueban escapes, symlinks y límites.
 *
 * Resolución canónica (D89). Cada operación resuelve la ruta antes de tocar el contenido:
 *
 * 1. Una ruta relativa se normaliza léxicamente; un `..` que sale por encima del punto de partida
 *    se rechaza con `outside_roots` aunque el destino no exista. Después se une a cada root **en
 *    orden de declaración** y gana el primer root donde la ruta canónica existe, de modo que un
 *    root adicional sea alcanzable por nombre relativo y no solo por ruta absoluta.
 * 2. Una ruta absoluta debe caer dentro de algún root.
 * 3. `realPath` resuelve symlinks y el resultado se compara contra el root que lo produjo; un
 *    symlink que apunta fuera se rechaza con `outside_roots`. Ese chequeo canónico es la frontera
 *    real, porque un `..` y un symlink son dos formas del mismo escape.
 *
 * Límite conocido: la resolución es por ruta y no por descriptor, así que una carrera que cambie un
 * symlink entre `realPath` y la lectura no queda cubierta. El endurecimiento por descriptor es
 * trabajo de una entrega posterior, no de esta.
 */
import type { Component } from "@stroma/core"
import type { FsService, ToolDefinition } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"

const SEP = Deno.build.os === "windows" ? "\\" : "/"
const DEFAULT_MAX_BYTES = 1024 * 1024

/** Metadata que el puerto informa para una entrada. */
export interface FileSystemStat {
  readonly size: number
  readonly isFile: boolean
  readonly isDirectory: boolean
}

/**
 * Puerto de filesystem que consume la capacidad.
 *
 * `realPath` es obligatorio y no opcional: sin resolución canónica no se puede garantizar que la
 * ruta quede dentro de un root. Los errores que lance se traducen por nombre (`NotFound`,
 * `PermissionDenied`, `NotCapable`), así que un puerto falso puede producirlos con
 * `new Deno.errors.NotFound()`.
 */
export interface FileSystemPort {
  /** Resuelve symlinks y normaliza; lanza si la ruta no existe. */
  realPath(path: string): Promise<string>
  stat(path: string): Promise<FileSystemStat>
  readTextFile(path: string): Promise<string>
  /** Nombres de las entradas de un directorio, sin `.` ni `..`. */
  readDir(path: string): Promise<readonly string[]>
}

export interface FsProviderOptions {
  /** Roots dentro de los que se permite operar. Obligatorio y no vacío. */
  readonly roots: readonly string[]
  /** Tamaño máximo de un archivo de texto, en bytes. Por defecto 1 MiB. */
  readonly maxBytes?: number
  /** Puerto de filesystem. Por defecto, las APIs de Deno. */
  readonly fileSystem?: FileSystemPort
}

/** Puerto real: `Deno.*`, con los errores que la capacidad sabe traducir. */
const denoFileSystem: FileSystemPort = {
  realPath: (path) => Deno.realPath(path),
  async stat(path) {
    const info = await Deno.stat(path)
    return { size: info.size, isFile: info.isFile, isDirectory: info.isDirectory }
  },
  readTextFile: (path) => Deno.readTextFile(path),
  async readDir(path) {
    const names: string[] = []
    for await (const entry of Deno.readDir(path)) names.push(entry.name)
    return names
  },
}

/**
 * Publica un `FsService` de solo lectura.
 *
 * Las opciones se validan al construir el componente, no al montarlo, para que una composición mal
 * configurada falle en el sitio donde se declara (D88).
 */
export function fsProvider(options: FsProviderOptions): Component {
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
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBytes must be a positive integer")
  }
  const port = options.fileSystem ?? denoFileSystem

  // Los roots se canonicalizan una sola vez y se memorizan: `realPath` es I/O y la lista no cambia
  // mientras viva el provider. Un root que no se puede resolver es un error de configuración y no
  // una ruta que simplemente no coincide, así que falla en la primera operación en vez de denegar
  // en silencio.
  let canonicalRoots: Promise<readonly string[]> | undefined
  const resolveRoots = (): Promise<readonly string[]> => {
    if (canonicalRoots === undefined) {
      canonicalRoots = Promise.all(
        configuredRoots.map(async (root) => {
          try {
            return await port.realPath(root)
          } catch (error) {
            throw mapFsError(error, root)
          }
        }),
      )
    }
    return canonicalRoots
  }

  /** Resuelve la ruta pedida a su forma canónica, o lanza el error de política. */
  const locate = async (requested: string): Promise<string> => {
    const canonicalRootList = await resolveRoots()
    if (isAbsolutePath(requested)) {
      const canonical = await realPath(port, requested, requested)
      if (!canonicalRootList.some((root) => isInside(root, canonical))) {
        throw outsideRoots(requested)
      }
      return canonical
    }

    // El escape léxico se rechaza sin consultar el puerto: no depende de que el destino exista.
    const relative = normalizeRelative(requested)
    if (relative === undefined) throw outsideRoots(requested)

    for (const root of canonicalRootList) {
      const candidate = relative === "" ? root : `${root}${SEP}${relative}`
      let canonical: string
      try {
        canonical = await port.realPath(candidate)
      } catch (error) {
        // Solo «no existe» habilita el siguiente root; un permiso denegado no se enmascara.
        if (errorName(error) !== "NotFound") throw mapFsError(error, requested)
        continue
      }
      if (!isInside(root, canonical)) throw outsideRoots(requested)
      return canonical
    }
    throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${requested}`)
  }

  const statOf = async (canonical: string, requested: string): Promise<FileSystemStat> => {
    try {
      return await port.stat(canonical)
    } catch (error) {
      throw mapFsError(error, requested)
    }
  }

  const fs: FsService = {
    roots: configuredRoots,
    async readTextFile(path) {
      const canonical = await locate(path)
      const info = await statOf(canonical, path)
      if (!info.isFile) {
        throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
      }
      // El límite se comprueba sobre el `stat` previo a la lectura. La ventana entre ambos no se
      // puede cerrar sin un descriptor, así que el límite se promete sobre el tamaño observado.
      if (info.size > maxBytes) {
        throw new HarnessError(
          HarnessErrorCode.TOO_LARGE,
          `File exceeds ${maxBytes} bytes: ${path}`,
        )
      }
      return await readTextFile(port, canonical, path)
    },
    async listDirectory(path) {
      const canonical = await locate(path)
      const info = await statOf(canonical, path)
      if (!info.isDirectory) {
        throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a directory: ${path}`)
      }
      let names: readonly string[]
      try {
        names = await port.readDir(canonical)
      } catch (error) {
        throw mapFsError(error, path)
      }
      // Rutas canónicas y no nombres sueltos: con varios roots, un nombre podría resolverse en otro
      // root y leer un archivo distinto del que se listó.
      const prefix = canonical.endsWith(SEP) ? canonical : `${canonical}${SEP}`
      return [...names].sort().map((name) => `${prefix}${name}`)
    },
    async stat(path) {
      const canonical = await locate(path)
      const info = await statOf(canonical, path)
      if (info.isFile) return { path: canonical, size: info.size, kind: "file" }
      if (info.isDirectory) return { path: canonical, size: info.size, kind: "directory" }
      throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file or directory: ${path}`)
    },
  }

  return {
    inject: [],
    provide: ["fs"],
    apply: async function* (ctx) {
      yield ctx.provide("fs", fs)
    },
  }
}

/**
 * Registra las tools `read_file` y `list_dir` sobre el `fs` de la sesión.
 *
 * Cada retirada se cede como etapa del efecto, así que descargar el componente las retira del
 * registro (D87). Las tools no acceden al filesystem por su cuenta: solo hablan con el servicio.
 */
export function fsTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register(readFileTool(ctx.fs))
      yield ctx.tools.register(listDirectoryTool(ctx.fs))
    },
  }
}

function readFileTool(fs: FsService): ToolDefinition {
  return {
    name: "read_file",
    description: "Read a UTF-8 text file inside the configured filesystem roots.",
    inputSchema: pathSchema("Path relative to a configured root, or absolute inside one."),
    execute(input) {
      return fs.readTextFile(readPath(input, "read_file"))
    },
  }
}

function listDirectoryTool(fs: FsService): ToolDefinition {
  return {
    name: "list_dir",
    description: "List a directory inside the configured filesystem roots; returns full paths.",
    inputSchema: pathSchema(
      "Directory path relative to a configured root, or absolute inside one.",
    ),
    execute(input) {
      return fs.listDirectory(readPath(input, "list_dir"))
    },
  }
}

function pathSchema(description: string): unknown {
  return {
    type: "object",
    properties: { path: { type: "string", description } },
    required: ["path"],
    additionalProperties: false,
  }
}

/** Valida el input de una tool de ruta sin confiar en el esquema. */
function readPath(input: unknown, tool: string): string {
  const path = typeof input === "object" && input !== null && "path" in input
    ? (input as { readonly path?: unknown }).path
    : undefined
  if (typeof path !== "string") throw new TypeError(`${tool} requires a path string`)
  return path
}

async function realPath(
  port: FileSystemPort,
  path: string,
  requested: string,
): Promise<string> {
  try {
    return await port.realPath(path)
  } catch (error) {
    throw mapFsError(error, requested)
  }
}

async function readTextFile(
  port: FileSystemPort,
  path: string,
  requested: string,
): Promise<string> {
  try {
    return await port.readTextFile(path)
  } catch (error) {
    throw mapFsError(error, requested)
  }
}

/** Error estable para una ruta que sale de los roots declarados. */
function outsideRoots(path: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.OUTSIDE_ROOTS,
    `Path is outside the configured roots: ${path}`,
  )
}

/** Nombre de un error del puerto, que es la parte estable entre Deno y un puerto falso. */
function errorName(error: unknown): string {
  if (typeof error !== "object" || error === null || !("name" in error)) return ""
  const name = (error as { readonly name?: unknown }).name
  return typeof name === "string" ? name : ""
}

/** Traduce los errores conocidos del puerto a errores del harness; el resto pasa tal cual. */
function mapFsError(error: unknown, path: string): unknown {
  const name = errorName(error)
  if (name === "NotFound") {
    return new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`, { cause: error })
  }
  if (name === "PermissionDenied" || name === "NotCapable") {
    return new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Permission denied: ${path}`,
      { cause: error },
    )
  }
  return error
}

/** ¿La ruta es absoluta en la plataforma del proceso? */
function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(path)
}

/** Contención por segmento: `/ws2` no está dentro de `/ws`. */
function isInside(root: string, target: string): boolean {
  const [base, candidate] = Deno.build.os === "windows"
    ? [root.toLowerCase(), target.toLowerCase()]
    : [root, target]
  if (candidate === base) return true
  return candidate.startsWith(base.endsWith(SEP) ? base : `${base}${SEP}`)
}

/**
 * Normaliza los segmentos `.` y `..` de una ruta relativa.
 *
 * Devuelve `undefined` si un `..` sale por encima del punto de partida, que es el único caso que
 * interesa rechazar: `sub/../file.txt` es legítimo y se resuelve a `file.txt`.
 */
function normalizeRelative(path: string): string | undefined {
  const segments: string[] = []
  for (const segment of path.split(/[\\/]+/)) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      if (segments.length === 0) return undefined
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments.join(SEP)
}
