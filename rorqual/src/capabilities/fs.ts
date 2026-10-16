/**
 * Capacidad `fs` de solo lectura (entrega 6.1).
 *
 * `fsProvider` publica un `FsService` acotado a una lista de roots y `fsTools` registra las tools
 * que lo consumen. La capacidad no escribe: la mutación queda para una entrega con approval
 * (P9.2), así que aquí no hay operación sensible que autorizar.
 *
 * La política de la capacidad vive en este módulo y en la resolución compartida de `paths.ts`; el
 * puerto `FileSystemPort` la hace probable sin permisos de Deno: los tests usan un filesystem en
 * memoria y comprueban escapes, symlinks y límites.
 *
 * Resolución canónica (D89): cada operación resuelve la ruta antes de tocar el contenido. La
 * política —normalización léxica, orden de declaración de los roots, resolución de symlinks y
 * contención por segmento— vive en `paths.ts`, compartida con el `cwd` de `shell` (6.3); este
 * módulo solo la aplica y traduce los errores del puerto.
 *
 * Límites: `maxBytes` acota el archivo que se lee y `maxEntries` el directorio que se lista; ambos
 * se comprueban antes de devolver el contenido, y el de bytes se vuelve a comprobar sobre lo leído.
 *
 * El texto se decodifica en UTF-8 **estricto**: el puerto entrega bytes y la capacidad decide, así
 * que un archivo binario falla con `invalid_input` en vez de entrar en la sesión con caracteres de
 * reemplazo (F9).
 *
 * Límite conocido (P9.7): la resolución es por ruta y no por descriptor, así que una carrera que
 * cambie un symlink entre `realPath` y la lectura no queda cubierta. El endurecimiento por
 * descriptor y la cobertura del puerto real son trabajo posterior, no de esta entrega.
 *
 * Desde la 6.5 la capacidad es **política viva**: `update` sustituye `maxBytes` y `maxEntries` de la
 * sesión sin recargar la fiber, `limits` es la instantánea vigente y cada operación emite su clase
 * de reversibilidad por el hook `capability.operation`. Los roots siguen siendo ámbito del montaje.
 */
import type { Component } from "@stroma/core"
import type { FsPolicyUpdate, FsService, Reversibility, ToolDefinition } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { childPath, createRootResolver, mapPortError } from "./paths.ts"
import { positiveInteger, readPolicyPatch } from "./policy.ts"

const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_MAX_ENTRIES = 1000
/** Decodificador estricto: un archivo que no es UTF-8 válido no se devuelve como texto (F9). */
const UTF8 = new TextDecoder("utf-8", { fatal: true })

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
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`), así que un puerto falso puede
 * producirlos con `new Deno.errors.NotFound()`.
 *
 * `readFile` devuelve **bytes**: la política de texto —decodificar en UTF-8 estricto— vive en la
 * capacidad y no en el puerto, para que valga igual con el puerto real y con uno falso.
 */
export interface FileSystemPort {
  /** Resuelve symlinks y normaliza; lanza si la ruta no existe. */
  realPath(path: string): Promise<string>
  stat(path: string): Promise<FileSystemStat>
  readFile(path: string): Promise<Uint8Array>
  /** Nombres de las entradas de un directorio, sin `.` ni `..`. */
  readDir(path: string): Promise<readonly string[]>
}

export interface FsProviderOptions {
  /** Roots dentro de los que se permite operar. Obligatorio y no vacío. */
  readonly roots: readonly string[]
  /** Tamaño máximo de un archivo de texto, en bytes. Por defecto 1 MiB. */
  readonly maxBytes?: number
  /** Máximo de entradas que `listDirectory` devuelve. Por defecto 1000. */
  readonly maxEntries?: number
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
  readFile: (path) => Deno.readFile(path),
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
 * configurada falle en el sitio donde se declara (D88). Los límites, en cambio, son **política
 * viva** (6.5): el estado mutable nace en cada `apply` —el store reutiliza el mismo `Component` para
 * todas las sesiones— y `update` lo sustituye sin recargar la fiber.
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
  const initialMaxBytes = positiveInteger(options.maxBytes ?? DEFAULT_MAX_BYTES, "maxBytes")
  const initialMaxEntries = positiveInteger(options.maxEntries ?? DEFAULT_MAX_ENTRIES, "maxEntries")
  const port = options.fileSystem ?? denoFileSystem

  // La canonicalización de roots, su orden y la contención por segmento viven en `paths.ts`: `shell`
  // valida el `cwd` con la misma política (6.3). Los roots son ámbito del montaje y no se actualizan.
  const { locate } = createRootResolver(configuredRoots, port)

  const statOf = async (canonical: string, requested: string): Promise<FileSystemStat> => {
    try {
      return await port.stat(canonical)
    } catch (error) {
      throw mapPortError(error, requested)
    }
  }

  return {
    // El bus del ámbito de la sesión: por ahí se emite la metadata de cada operación (6.5).
    inject: ["events"],
    provide: ["fs"],
    apply: async function* (ctx) {
      // Límites vivos de esta sesión: se leen en cada operación, así que un `update` aplica a la
      // siguiente sin recargar la fiber.
      let maxBytes = initialMaxBytes
      let maxEntries = initialMaxEntries
      const report = (operation: string, reversibility: Reversibility): Promise<void> =>
        ctx.events.serial("capability.operation", { service: "fs", operation, reversibility })

      const fs: FsService = {
        roots: configuredRoots,
        get limits() {
          return { maxBytes, maxEntries }
        },
        async readTextFile(path) {
          const canonical = await locate(path)
          // La metadata se emite pasadas las puertas de política y antes de tocar el puerto para el
          // efecto: una ruta fuera de los roots no registra una operación que no ocurrió.
          await report("readTextFile", "reversible")
          const info = await statOf(canonical, path)
          if (!info.isFile) {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          // Doble comprobación del límite: el `stat` evita leer un archivo enorme y el tamaño real
          // de lo leído evita que un archivo que creció entre ambos se cuele (la ventana sin
          // descriptor sigue siendo P9.7).
          if (info.size > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `File exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          const bytes = await readFile(port, canonical, path)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `File exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          // Decodificación estricta: `Deno.readTextFile` decodifica con reemplazo (U+FFFD), así que
          // un binario se leería como texto y entraría en la sesión. El contrato de la tool es texto
          // UTF-8 y un archivo que no lo es falla con un código estable (F9).
          try {
            return UTF8.decode(bytes)
          } catch (cause) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `Text is not valid UTF-8: ${path}`,
              { cause },
            )
          }
        },
        async listDirectory(path) {
          const canonical = await locate(path)
          await report("listDirectory", "reversible")
          const info = await statOf(canonical, path)
          if (!info.isDirectory) {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a directory: ${path}`)
          }
          let names: readonly string[]
          try {
            names = await port.readDir(canonical)
          } catch (error) {
            throw mapPortError(error, path)
          }
          // El tope se comprueba sobre lo que el puerto devolvió y antes de mapear: la lista no
          // llega al modelo. El puerto materializa el directorio igual, así que el límite protege el
          // contexto y no la memoria (F2 de la revisión de la 6.1).
          if (names.length > maxEntries) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Directory exceeds ${maxEntries} entries: ${path}`,
            )
          }
          // Rutas absolutas construidas sobre el directorio canónico, con el nombre sin resolver:
          // con varios roots un nombre suelto podría resolverse en otro root y leer un archivo
          // distinto del que se listó. Una entrada que sea un symlink conserva su propio nombre (F3).
          return [...names].sort().map((name) => childPath(canonical, name))
        },
        async stat(path) {
          const canonical = await locate(path)
          await report("stat", "reversible")
          const info = await statOf(canonical, path)
          if (info.isFile) return { path: canonical, size: info.size, kind: "file" }
          if (info.isDirectory) return { path: canonical, size: info.size, kind: "directory" }
          throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file or directory: ${path}`)
        },
        update(patch) {
          // `roots` no está en la lista: es ámbito del montaje y un intento de cambiarlo lanza en
          // vez de fingir una actualización viva.
          const checked = readPolicyPatch<FsPolicyUpdate>("fs", patch, ["maxBytes", "maxEntries"])
          if (checked.maxBytes !== undefined) {
            maxBytes = positiveInteger(checked.maxBytes, "maxBytes")
          }
          if (checked.maxEntries !== undefined) {
            maxEntries = positiveInteger(checked.maxEntries, "maxEntries")
          }
        },
      }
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
    // La descripción se computa al leerla, no al registrar la tool: un `update` de `maxBytes` no
    // puede dejar al modelo con el límite anterior (6.5).
    get description() {
      return `Read a UTF-8 text file inside the configured filesystem roots (at most ${fs.limits.maxBytes} bytes; the first configured root that contains the path wins). A file that is not valid UTF-8 fails instead of being returned.`
    },
    inputSchema: pathSchema("Path relative to a configured root, or absolute inside one."),
    execute(input) {
      return fs.readTextFile(readPath(input, "read_file"))
    },
  }
}

function listDirectoryTool(fs: FsService): ToolDefinition {
  return {
    name: "list_dir",
    get description() {
      return `List a directory inside the configured filesystem roots; returns full paths. Fails when the directory exceeds ${fs.limits.maxEntries} entries.`
    },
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

async function readFile(
  port: FileSystemPort,
  path: string,
  requested: string,
): Promise<Uint8Array> {
  try {
    return await port.readFile(path)
  } catch (error) {
    throw mapPortError(error, requested)
  }
}
