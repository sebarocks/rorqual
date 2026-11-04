/**
 * Capacidad `fs`: lectura acotada (6.1) y escritura con guarda (M10).
 *
 * `fsProvider` publica un `FsService` acotado a una lista de roots y `fsTools`/`fsWriteTools`
 * registran las tools que lo consumen. La lectura no muta nada; la escritura pasa por las mismas
 * puertas que el resto de capacidades: roots, límites, **modo de ejecución** (M3), autorización por
 * llamada (M4) y auditoría durable.
 *
 * La política de la capacidad vive en este módulo y en la resolución compartida de `paths.ts`; el
 * puerto `FileSystemPort` la hace probable sin permisos del host: los tests usan un filesystem en
 * memoria y comprueban escapes, symlinks y límites.
 *
 * Resolución canónica (D89): cada operación resuelve la ruta antes de tocar el contenido. La
 * política —normalización léxica, orden de declaración de los roots, resolución de symlinks y
 * contención por segmento— vive en `paths.ts`, compartida con el `cwd` de `shell` (6.3); este
 * módulo solo la aplica y traduce los errores del puerto. La escritura usa `locateTarget`, que
 * admite un destino que todavía no existe canonizando el padre.
 *
 * Límites: `maxBytes` acota el archivo que se lee **y el contenido que se escribe**; `maxEntries` el
 * directorio que se lista. Se comprueban antes de devolver el contenido y el de bytes se vuelve a
 * comprobar sobre lo leído.
 *
 * El texto se decodifica en UTF-8 **estricto**: el puerto entrega bytes y la capacidad decide, así
 * que un archivo binario falla con `invalid_input` en vez de entrar en la sesión con caracteres de
 * reemplazo (F9). La escritura es siempre UTF-8.
 *
 * **Guarda de versión (M10, D130).** Una lectura correcta registra la versión (SHA-256 y tamaño) de
 * la ruta canónica en el estado de la sesión. Escribir o editar un archivo existente exige esa
 * observación y que su hash coincida con el contenido actual: sin lectura previa, o si el archivo
 * cambió, la llamada falla con `conflict`. Un archivo nuevo se crea sin guarda; una mutación
 * correcta actualiza la observación. La guarda y la escritura no son atómicas (P13), igual que la
 * ventana de la lectura (P9.7).
 *
 * Límite conocido (P9.7): la resolución es por ruta y no por descriptor, así que una carrera que
 * cambie un symlink entre `realPath` y la lectura no queda cubierta.
 *
 * Desde la 6.5 la capacidad es **política viva**: `update` sustituye `maxBytes` y `maxEntries` de la
 * sesión sin recargar la fiber, `limits` es la instantánea vigente y cada operación emite su clase
 * de reversibilidad por el hook `capability.operation`. Los roots y `writable` siguen siendo ámbito
 * del montaje.
 */
import type { Component } from "@stroma/core"
import type {
  ApprovalService,
  ContainmentService,
  FsEditRequest,
  FsFileVersion,
  FsPolicyUpdate,
  FsService,
  FsWriteResult,
  Reversibility,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { applyExactEdit, contentHash } from "../fs-edit.ts"
import {
  childPath,
  createRootResolver,
  mapPortError,
  type PathPort,
  type TargetResolution,
} from "./paths.ts"
import { positiveInteger, readPolicyPatch } from "./policy.ts"
import { sessionIdOf } from "./session.ts"

const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_MAX_ENTRIES = 1000
/** Decodificador estricto: un archivo que no es UTF-8 válido no se devuelve como texto (F9). */
const UTF8 = new TextDecoder("utf-8", { fatal: true })
/** La escritura es siempre UTF-8. */
const ENCODER = new TextEncoder()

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
 * `NotADirectory`, `PermissionDenied`, `NotCapable`, `FilesystemLoop`), así que un puerto falso
 * puede producirlos con cualquier error cuyo `name` sea el esperado.
 *
 * `readFile` devuelve **bytes**: la política de texto —decodificar en UTF-8 estricto— vive en la
 * capacidad y no en el puerto, para que valga igual con el puerto real y con uno falso.
 *
 * `writeFile` es **opcional** (M5): un host que no puede escribir no lo implementa y su composición
 * monta solo lectura. Un provider `writable` sin este método es un error de composición, no una
 * escritura que falla tarde.
 *
 * Hereda de `PathPort` la semántica de rutas del host (`pathStyle`): la política de roots no lee
 * ninguna global, así que un puerto en memoria declara POSIX y el de Windows declara `win32`.
 */
export interface FileSystemPort extends PathPort {
  stat(path: string): Promise<FileSystemStat>
  readFile(path: string): Promise<Uint8Array>
  /** Nombres de las entradas de un directorio, sin `.` ni `..`. */
  readDir(path: string): Promise<readonly string[]>
  /** Escritura completa del archivo (crea o trunca). Ausente = el host no puede escribir. */
  writeFile?(path: string, bytes: Uint8Array): Promise<void>
}

export interface FsProviderOptions {
  /** Roots dentro de los que se permite operar. Obligatorio y no vacío. */
  readonly roots: readonly string[]
  /** Tamaño máximo de un archivo de texto, en bytes. Por defecto 1 MiB. */
  readonly maxBytes?: number
  /** Máximo de entradas que `listDirectory` devuelve. Por defecto 1000. */
  readonly maxEntries?: number
  /**
   * Puerto de filesystem. **Obligatorio**: el provider no aporta un default, porque un default
   * ataría el harness al host. La plataforma lo entrega desde fuera (`@rorqual/platform-deno` exporta el de Deno).
   */
  readonly fileSystem: FileSystemPort
  /**
   * Habilita la escritura (M10). Por defecto `false`: montar lectura no concede escritura por
   * accidente. Un `true` exige un puerto con `writeFile` y permite montar `fsWriteTools`; el valor
   * es del montaje y no se cambia en vivo.
   */
  readonly writable?: boolean
}

/**
 * Publica un `FsService` acotado a los roots.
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
  if (options.fileSystem === undefined) {
    throw new TypeError("fs requires a fileSystem port")
  }
  const writable = options.writable === true
  if (writable && typeof options.fileSystem.writeFile !== "function") {
    throw new TypeError("fs requires a fileSystem port with writeFile when writable")
  }
  const port = options.fileSystem

  // La canonicalización de roots, su orden y la contención por segmento viven en `paths.ts`: `shell`
  // valida el `cwd` con la misma política (6.3). Los roots son ámbito del montaje y no se actualizan.
  const { locate, locateTarget } = createRootResolver(configuredRoots, port)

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
    // Autorización y contención son opcionales como en `shell`: sin ellas la lectura funciona y la
    // escritura falla cerrada.
    optional: ["approval", "containment"],
    provide: ["fs"],
    apply: async function* (ctx, config) {
      // Límites vivos de esta sesión: se leen en cada operación, así que un `update` aplica a la
      // siguiente sin recargar la fiber.
      let maxBytes = initialMaxBytes
      let maxEntries = initialMaxEntries
      // La sesión se lee del config que el store entrega a cada componente de la composición (D88).
      // Montada fuera de una sesión no hay a quién pedir autorización, y sin autorización no se
      // escribe.
      const sessionId = sessionIdOf(config)
      // `approval` y `containment` se leen **por operación**, no al activar: la composición puede
      // montarlas después de `fs` y una escritura debe ver la que esté viva en ese momento.
      /**
       * Versiones observadas por esta sesión, por ruta canónica (D130).
       *
       * No la aporta el modelo: la registra cada lectura correcta y la compara la mutación. Reabrir
       * una sesión la deja vacía, así que la primera escritura exige leer otra vez; es fail-closed.
       */
      const observed = new Map<string, FsFileVersion>()
      const report = (operation: string, reversibility: Reversibility): Promise<void> =>
        ctx.events.serial("capability.operation", { service: "fs", operation, reversibility })

      /** Decodificación estricta compartida por lectura y guarda (F9). */
      const decode = (bytes: Uint8Array, path: string): string => {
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

      const versionOf = async (bytes: Uint8Array): Promise<FsFileVersion> => ({
        hash: await contentHash(bytes),
        size: bytes.length,
      })

      /** Puerta de escritura: sin `writable` o en `read-only` no se pide ni autorización. */
      const guardWrite = (): void => {
        const containment = ctx.get("containment") as ContainmentService | undefined
        if (!writable) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            "The filesystem capability is read-only: writing is not available",
          )
        }
        if (containment?.mode === "read-only") {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            "The session is read-only: writing files is not available",
          )
        }
      }

      /**
       * Exige que un archivo existente se haya leído en esta sesión y que siga igual.
       *
       * Devuelve el texto actual —ya validado como UTF-8— y su versión. La lectura de la guarda no
       * cuenta como observación: si contara, una escritura a ciegas satisfaría la regla de leer
       * antes de escribir.
       */
      const requireObservation = async (
        target: { readonly path: string },
        requested: string,
        operation: string,
      ): Promise<{ readonly text: string; readonly version: FsFileVersion }> => {
        const info = await statOf(target.path, requested)
        if (!info.isFile) {
          throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${requested}`)
        }
        if (info.size > maxBytes) {
          throw new HarnessError(
            HarnessErrorCode.TOO_LARGE,
            `File exceeds ${maxBytes} bytes: ${requested}`,
          )
        }
        const bytes = await readFile(port, target.path, requested)
        if (bytes.length > maxBytes) {
          throw new HarnessError(
            HarnessErrorCode.TOO_LARGE,
            `File exceeds ${maxBytes} bytes: ${requested}`,
          )
        }
        const version = await versionOf(bytes)
        const seen = observed.get(target.path)
        if (seen === undefined) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file was not read in this session before ${operation}: ${requested}`,
          )
        }
        if (seen.hash !== version.hash) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The file changed since it was read: ${requested}`,
          )
        }
        return { text: decode(bytes, requested), version }
      }

      /**
       * Última puerta de una mutación: autoriza, audita y escribe.
       *
       * El contenido llega ya validado. La autorización se pide **después** de la guarda y de los
       * límites —no se molesta a quien decide por una llamada que no puede ejecutarse— y la
       * auditoría se emite antes de tocar el puerto, así que una llamada denegada no deja registro
       * de una operación que no ocurrió.
       */
      const commit = async (mutation: {
        readonly tool: string
        readonly operation: string
        readonly requested: string
        readonly target: TargetResolution
        readonly content: string
        readonly input: unknown
        readonly summary: string
        readonly details: unknown
        readonly signal?: AbortSignal
      }): Promise<FsWriteResult> => {
        const approval = ctx.get("approval") as ApprovalService | undefined
        if (approval === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The write was not authorized: the session does not mount the approval capability: ${mutation.requested}`,
          )
        }
        if (sessionId === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The write was not authorized: fs is not mounted in a session: ${mutation.requested}`,
          )
        }
        const decision = await approval.authorize({
          sessionId,
          kind: "fs.write",
          tool: mutation.tool,
          input: mutation.input,
          summary: mutation.summary,
          details: mutation.details,
        }, mutation.signal)
        if (decision?.outcome !== "allowed") {
          const outcome = decision?.outcome ?? "no decision"
          const reason = typeof decision?.reason === "string" ? `: ${decision.reason}` : ""
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The write was not authorized: ${outcome}${reason}`,
          )
        }
        // Entre la autorización y la escritura pudo abortarse el run: un permiso concedido a
        // destiempo no escribe.
        mutation.signal?.throwIfAborted()
        const bytes = ENCODER.encode(mutation.content)
        await report(mutation.operation, "irreversible")
        try {
          await port.writeFile!(mutation.target.path, bytes)
        } catch (error) {
          throw mapPortError(error, mutation.requested)
        }
        const version = await versionOf(bytes)
        observed.set(mutation.target.path, version)
        return {
          path: mutation.target.path,
          created: !mutation.target.exists,
          bytes: bytes.length,
          version,
        }
      }

      const fs: FsService = {
        roots: configuredRoots,
        writable,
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
          // Solo una lectura correcta observa la versión: un binario no habilita una escritura.
          const text = decode(bytes, path)
          observed.set(canonical, await versionOf(bytes))
          return text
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
          return [...names].sort().map((name) => childPath(canonical, name, port.pathStyle))
        },
        async stat(path) {
          const canonical = await locate(path)
          await report("stat", "reversible")
          const info = await statOf(canonical, path)
          if (info.isFile) return { path: canonical, size: info.size, kind: "file" }
          if (info.isDirectory) return { path: canonical, size: info.size, kind: "directory" }
          throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file or directory: ${path}`)
        },
        async writeTextFile(path, content, signal) {
          signal?.throwIfAborted()
          guardWrite()
          if (typeof content !== "string") {
            throw new TypeError("fs.writeTextFile requires the content as a string")
          }
          // El destino se resuelve antes de medir para no autorizar una ruta que no existe.
          const target = await locateTarget(path)
          const bytes = ENCODER.encode(content)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          let previousBytes = 0
          if (target.exists) {
            previousBytes = (await requireObservation(target, path, "writing")).version.size
          }
          return await commit({
            tool: "write_file",
            operation: "writeTextFile",
            requested: path,
            target,
            content,
            // La huella de la aprobación ata la ruta canónica y el contenido exacto: dos escrituras
            // con el mismo texto a rutas distintas no comparten regla persistente.
            input: { path: target.path, content },
            summary: target.exists
              ? `Replace ${target.path} (${previousBytes} → ${bytes.length} bytes)`
              : `Create ${target.path} (${bytes.length} bytes)`,
            details: {
              path: target.path,
              created: !target.exists,
              bytes: bytes.length,
              previousBytes,
            },
            ...(signal === undefined ? {} : { signal }),
          })
        },
        async editTextFile(path, edit, signal) {
          signal?.throwIfAborted()
          guardWrite()
          const request = readEditRequest(edit)
          const target = await locateTarget(path)
          if (!target.exists) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          const current = await requireObservation(target, path, "editing")
          const applied = applyExactEdit(current.text, request)
          const bytes = ENCODER.encode(applied.content)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          const result = await commit({
            tool: "edit_file",
            operation: "editTextFile",
            requested: path,
            target,
            content: applied.content,
            input: {
              path: target.path,
              oldText: request.oldText,
              newText: request.newText,
              replaceAll: request.replaceAll === true,
            },
            summary: `Edit ${target.path}: replace ${applied.replacements} ${
              applied.replacements === 1 ? "occurrence" : "occurrences"
            } (${current.version.size} → ${bytes.length} bytes)`,
            details: {
              path: target.path,
              created: false,
              bytes: bytes.length,
              previousBytes: current.version.size,
              replacements: applied.replacements,
            },
            ...(signal === undefined ? {} : { signal }),
          })
          return { ...result, replacements: applied.replacements }
        },
        update(patch) {
          // `roots`, `writable` y el puerto no están en la lista: son ámbito del montaje y un
          // intento de cambiarlos lanza en vez de fingir una actualización viva.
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

/**
 * Registra las tools de mutación `write_file` y `edit_file` (M10).
 *
 * Es un componente **aparte** para que montar lectura no conceda escritura: la composición decide.
 * Exige un `fs` con `writable: true` y falla al montarse si no lo es, porque una tool registrada que
 * siempre falla es peor que una composición incorrecta que no arranca.
 *
 * Ninguna tool declara `approval`: la pide el servicio, que es la frontera que escribe, y así una
 * llamada directa al servicio tampoco se salta la autorización (misma regla que `shell`, D93).
 */
export function fsWriteTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      if (ctx.fs.writable !== true) {
        throw new Error("fsWriteTools requires an fs provider with writable: true")
      }
      yield ctx.tools.register(writeFileTool(ctx.fs))
      yield ctx.tools.register(editFileTool(ctx.fs))
    },
  }
}

function readFileTool(fs: FsService): ToolDefinition {
  return {
    name: "read_file",
    // La descripción se computa al leerla, no al registrar la tool: un `update` de `maxBytes` no
    // puede dejar al modelo con el límite anterior (6.5).
    get description() {
      return `Read a UTF-8 text file inside the configured filesystem roots (at most ${fs.limits.maxBytes} bytes; the first configured root that contains the path wins). A file that is not valid UTF-8 fails instead of being returned. Reading a file records its version, which a later write or edit must match.`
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

function writeFileTool(fs: FsService): ToolDefinition {
  return {
    name: "write_file",
    get description() {
      return `Write a complete UTF-8 text file inside the configured filesystem roots (at most ${fs.limits.maxBytes} bytes). An existing file must have been read in this session and be unchanged since; a new file is created only if its directory exists. Every write needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path relative to a configured root, or absolute inside one.",
        },
        content: { type: "string", description: "Complete new content of the file." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "write_file")
      return fs.writeTextFile(
        readString(record, "path", "write_file"),
        readString(record, "content", "write_file"),
        signal,
      )
    },
  }
}

function editFileTool(fs: FsService): ToolDefinition {
  return {
    name: "edit_file",
    get description() {
      return `Replace exact text in a file inside the configured filesystem roots. The file must have been read in this session and be unchanged since. Without replace_all the old text must appear exactly once; the file keeps its path and every edit needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path relative to a configured root, or absolute inside one.",
        },
        old_text: { type: "string", description: "Exact text to find." },
        new_text: { type: "string", description: "Exact text to put in its place." },
        replace_all: {
          type: "boolean",
          description: "Replace every occurrence; by default exactly one is required.",
        },
      },
      required: ["path", "old_text", "new_text"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "edit_file")
      const replaceAll = record.replace_all
      if (replaceAll !== undefined && typeof replaceAll !== "boolean") {
        throw new TypeError("edit_file requires replace_all to be a boolean")
      }
      return fs.editTextFile(
        readString(record, "path", "edit_file"),
        {
          oldText: readString(record, "old_text", "edit_file"),
          newText: readString(record, "new_text", "edit_file"),
          ...(replaceAll === undefined ? {} : { replaceAll }),
        },
        signal,
      )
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
  return readString(readRecord(input, tool), "path", tool)
}

/** Valida que el input sea un objeto, sin confiar en el esquema. */
function readRecord(input: unknown, tool: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new TypeError(`${tool} requires an input object`)
  }
  return input as Record<string, unknown>
}

/** Valida un campo de texto del input de una tool. */
function readString(
  record: Record<string, unknown>,
  field: string,
  tool: string,
): string {
  const value = record[field]
  if (typeof value !== "string") throw new TypeError(`${tool} requires a ${field} string`)
  return value
}

/** Valida la forma de una edición; la política de apariciones vive en `applyExactEdit`. */
function readEditRequest(value: unknown): FsEditRequest {
  const record = readRecord(value, "edit_file")
  const replaceAll = record.replaceAll
  if (replaceAll !== undefined && typeof replaceAll !== "boolean") {
    throw new TypeError("edit_file requires replaceAll to be a boolean")
  }
  return {
    oldText: readString(record, "oldText", "edit_file"),
    newText: readString(record, "newText", "edit_file"),
    ...(replaceAll === undefined ? {} : { replaceAll }),
  }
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
