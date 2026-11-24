/**
 * Capacidad `fs`: lectura acotada (6.1) y escritura con guarda (M10/M10b).
 *
 * `fsProvider` publica un `FsService` sobre un `FsBackend` y `fsTools`/`fsWriteTools` registran las
 * tools que lo consumen. La lectura no muta nada; la escritura pasa por las mismas puertas que el
 * resto de capacidades: backend, límites de la sesión, **modo de ejecución** (M3), autorización por
 * llamada (M4) y auditoría durable.
 *
 * La capacidad conserva la **decisión** de política: observación por sesión, límites vivos,
 * aprobación, modo y auditoría. El backend conserva el **enforcement** del mundo de ejecución:
 * resuelve nombres a targets, produce la versión, revalida la intención y publica. La capacidad no
 * interpreta ni el `targetKey` ni la `FsVersion`.
 *
 * **Guarda de versión (M10b).** Una lectura correcta registra `present` con la versión del backend;
 * una lectura de un archivo ausente registra `absent` y falla con `not_found`. Escribir un archivo
 * existente exige una observación `present`; escribir uno nuevo usa `createIfAbsent` sin lectura
 * previa (se conserva M10). Editar exige una observación `present`. En una escritura la capacidad no
 * relee el contenido: forma la intención con la versión observada y el backend la revalida dentro de
 * la operación que escribe. En una edición sí lee, y esa lectura **de la misma llamada** es la base
 * de `replaceIfVersion` (D260): es la que produce el diff que se aprueba y la que el backend vuelve a
 * comprobar bajo su lock, así que un cambio entre la aprobación y la escritura sigue fallando con
 * `conflict`, mientras que un cambio externo fuera del ancla se aplica y el resultado lo marca
 * `rebased`. La publicación es atómica por contrato del backend (D241) y la lectura es acotada por
 * descriptor (D242).
 *
 * Límites: `maxBytes` acota el archivo que se lee **y el contenido que se escribe**; `maxEntries` el
 * directorio que se lista. Son política viva **de la sesión** (6.5): el backend recibe la
 * instantánea en cada operación, así que dos sesiones que comparten backend no comparten límites.
 *
 * El texto se decodifica en UTF-8 **estricto** en el backend local: un archivo binario falla con
 * `invalid_input` en vez de entrar en la sesión con caracteres de reemplazo (F9). La escritura es
 * siempre UTF-8.
 */
import type { Component } from "@stroma/core"
import type {
  ApprovalService,
  ContainmentService,
  FsBackend,
  FsEditRequest,
  FsFeatures,
  FsObservation,
  FsPolicyUpdate,
  FsService,
  FsTarget,
  FsWriteIntent,
  FsWriteResult,
  Reversibility,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { applyExactEdit } from "../fs-edit.ts"
import { positiveInteger, readPolicyPatch } from "./policy.ts"
import { sessionIdOf } from "./session.ts"

const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_MAX_ENTRIES = 1000
/** La escritura es siempre UTF-8. */
const ENCODER = new TextEncoder()

export interface FsProviderOptions {
  /**
   * Backend del mundo de ejecución. **Obligatorio**: el provider no aporta un default, porque un
   * default ataría el harness a un host. La composición local construye `localFileSystemBackend` y
   * lo pasa; un runtime remoto implementa `FsBackend` directamente.
   */
  readonly backend: FsBackend
  /** Tamaño máximo de un archivo de texto, en bytes. Por defecto 1 MiB. */
  readonly maxBytes?: number
  /** Máximo de entradas que `listDirectory` devuelve. Por defecto 1000. */
  readonly maxEntries?: number
  /**
   * Habilita la escritura (M10). Por defecto `false`: montar lectura no concede escritura por
   * accidente. Un `true` exige un backend `writable` con `writeText`/`editText` y permite montar
   * `fsWriteTools`; el valor es del montaje y no se cambia en vivo.
   */
  readonly writable?: boolean
}

/**
 * Publica un `FsService` sobre el backend.
 *
 * Las opciones se validan al construir el componente, no al montarlo, para que una composición mal
 * configurada falle en el sitio donde se declara (D88). Los límites, en cambio, son **política
 * viva** (6.5): el estado mutable nace en cada `apply` —el store reutiliza el mismo `Component` para
 * todas las sesiones— y `update` lo sustituye sin recargar la fiber.
 */
export function fsProvider(options: FsProviderOptions): Component {
  const backend = options.backend
  if (backend === undefined) {
    throw new TypeError("fs requires a backend")
  }
  const features = readFeatures(backend)
  const initialMaxBytes = positiveInteger(options.maxBytes ?? DEFAULT_MAX_BYTES, "maxBytes")
  const initialMaxEntries = positiveInteger(options.maxEntries ?? DEFAULT_MAX_ENTRIES, "maxEntries")
  const writable = options.writable === true
  if (writable && (backend.writable !== true || features.write !== true)) {
    throw new TypeError("fs requires a writable backend when writable: true")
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
      // siguiente sin recargar la fiber y no cambia los de otra sesión.
      let maxBytes = initialMaxBytes
      let maxEntries = initialMaxEntries
      const limits = () => ({ maxBytes, maxEntries })
      // La sesión se lee del config que el store entrega a cada componente de la composición (D88).
      // Montada fuera de una sesión no hay a quién pedir autorización, y sin autorización no se
      // escribe.
      const sessionId = sessionIdOf(config)
      /**
       * Observaciones de esta sesión, por `targetKey` (D130).
       *
       * No las aporta el modelo: las registra cada lectura correcta o cada ausencia, y las consulta
       * la mutación. Reabrir una sesión la deja vacía, así que la primera escritura de un archivo
       * existente exige leer otra vez; es fail-closed.
       */
      const observed = new Map<string, FsObservation>()
      const report = (operation: string, reversibility: Reversibility): Promise<void> =>
        ctx.events.serial("capability.operation", { service: "fs", operation, reversibility })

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
       * Autoriza una mutación después de las comprobaciones de política y antes de tocar el backend.
       *
       * La auditoría de la operación se emite **después** de la decisión y antes de escribir: una
       * llamada denegada no deja registro de una operación que no ocurrió.
       */
      const authorize = async (request: {
        readonly tool: string
        readonly input: unknown
        readonly summary: string
        readonly details: unknown
        readonly signal?: AbortSignal
      }): Promise<void> => {
        const approval = ctx.get("approval") as ApprovalService | undefined
        if (approval === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            "The write was not authorized: the session does not mount the approval capability",
          )
        }
        if (sessionId === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            "The write was not authorized: fs is not mounted in a session",
          )
        }
        const decision = await approval.authorize({
          sessionId,
          kind: "fs.write",
          tool: request.tool,
          input: request.input,
          summary: request.summary,
          details: request.details,
        }, request.signal)
        if (decision?.outcome !== "allowed") {
          const outcome = decision?.outcome ?? "no decision"
          const reason = typeof decision?.reason === "string" ? `: ${decision.reason}` : ""
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The write was not authorized: ${outcome}${reason}`,
          )
        }
      }

      const observePresent = (target: FsTarget, version: FsWriteResult["version"]): void => {
        observed.set(target.targetKey, { kind: "present", version })
      }

      const fs: FsService = {
        get limits() {
          return { maxBytes, maxEntries }
        },
        writable,
        async resolve(path, signal) {
          return await backend.resolve(path, signal)
        },
        async readTextFile(path) {
          const target = await backend.resolve(path)
          const info = await backend.stat(target)
          if (info === undefined) {
            observed.set(target.targetKey, { kind: "absent" })
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          // La metadata se emite pasadas las puertas de política y antes de leer: un archivo que no
          // existe no registra una operación que no ocurrió.
          await report("readTextFile", "reversible")
          const current = await backend.readText(target, limits())
          observePresent(target, current.version)
          return current.text
        },
        async listDirectory(path) {
          const target = await backend.resolve(path)
          const info = await backend.stat(target)
          if (info === undefined) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "directory") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a directory: ${path}`)
          }
          await report("listDirectory", "reversible")
          const entries = await backend.list(target, limits())
          return entries.map((entry) => entry.displayPath).sort()
        },
        async stat(path) {
          const target = await backend.resolve(path)
          const info = await backend.stat(target)
          if (info === undefined) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind === "other") {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `Not a file or directory: ${path}`,
            )
          }
          await report("stat", "reversible")
          return { path: target.displayPath, size: info.size ?? 0, kind: info.kind }
        },
        async writeTextFile(path, content, signal) {
          signal?.throwIfAborted()
          guardWrite()
          if (typeof content !== "string") {
            throw new TypeError("fs.writeTextFile requires the content as a string")
          }
          const target = await backend.resolve(path, signal)
          const info = await backend.stat(target, signal)
          if (info !== undefined && info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          let intent: FsWriteIntent
          let previousBytes = 0
          if (info !== undefined) {
            previousBytes = info.size ?? 0
            const observation = observed.get(target.targetKey)
            if (observation?.kind !== "present") {
              const reason = observation?.kind === "absent"
                ? "The file appeared after it was observed absent"
                : "The file was not read in this session before writing"
              throw new HarnessError(HarnessErrorCode.CONFLICT, `${reason}: ${path}`)
            }
            intent = { kind: "replaceIfVersion", version: observation.version }
          } else {
            // Crear un archivo nuevo no exige lectura previa: no hay nada que pisar y el backend
            // revalida `createIfAbsent` dentro de la operación que escribe.
            intent = { kind: "createIfAbsent" }
          }
          const bytes = ENCODER.encode(content)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          const operation = info === undefined ? "create" : "update"
          await authorize({
            tool: "write_file",
            // La huella de la aprobación ata la ruta de presentación y el contenido exacto: dos
            // escrituras con el mismo texto a rutas distintas no comparten regla persistente.
            input: { path: target.displayPath, content },
            summary: info === undefined
              ? `Create ${target.displayPath} (${bytes.length} bytes)`
              : `Replace ${target.displayPath} (${previousBytes} → ${bytes.length} bytes)`,
            details: {
              path: target.displayPath,
              operation,
              bytes: bytes.length,
              previousBytes,
            },
            ...(signal === undefined ? {} : { signal }),
          })
          // Entre la autorización y la escritura pudo abortarse el run: un permiso concedido a
          // destiempo no escribe.
          signal?.throwIfAborted()
          await report("writeTextFile", "irreversible")
          const result = await backend.writeText!(target, content, intent, limits(), signal)
          observePresent(target, result.version)
          return result
        },
        async editTextFile(path, edit, signal) {
          signal?.throwIfAborted()
          guardWrite()
          const request = readEditRequest(edit)
          const target = await backend.resolve(path, signal)
          const info = await backend.stat(target, signal)
          if (info === undefined) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          const observation = observed.get(target.targetKey)
          if (observation?.kind !== "present") {
            throw new HarnessError(
              HarnessErrorCode.CONFLICT,
              `The file was not read in this session before editing: ${path}`,
            )
          }
          // La base de la intención es la lectura **de esta llamada** (D260): es la que produce el
          // diff que se aprueba, y la que el backend revalida bajo su lock. La lectura que hizo el
          // modelo turnos atrás no bloquea la edición; solo cuenta para el requisito de política y
          // para marcar `rebased` cuando el contenido cambió desde entonces.
          const current = await backend.readText(target, limits(), signal)
          const applied = applyExactEdit(current.text, request)
          const bytes = ENCODER.encode(applied.content)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          await authorize({
            tool: "edit_file",
            input: {
              path: target.displayPath,
              oldText: request.oldText,
              newText: request.newText,
              replaceAll: request.replaceAll === true,
            },
            summary: `Edit ${target.displayPath}: replace ${applied.replacements} ${
              applied.replacements === 1 ? "occurrence" : "occurrences"
            } (${info.size ?? 0} → ${bytes.length} bytes)`,
            details: {
              path: target.displayPath,
              operation: "update",
              bytes: bytes.length,
              previousBytes: info.size ?? 0,
              replacements: applied.replacements,
            },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("editTextFile", "irreversible")
          const result = await backend.editText!(
            target,
            request,
            { kind: "replaceIfVersion", version: current.version },
            limits(),
            signal,
          )
          const rebased = observation.version !== current.version
          observePresent(target, result.version)
          return rebased ? { ...result, rebased: true } : result
        },
        update(patch) {
          // Solo límites operacionales: la identidad del backend y `writable` son ámbito del
          // montaje, así que un intento de cambiarlos lanza en vez de fingir una actualización viva.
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
 * Valida que `features` y los métodos del backend cuenten la misma historia (D88, D252).
 *
 * Es la red que evita una tool registrada que siempre falla por método ausente, y la que detecta un
 * backend que implementa una mutación sin declararla. Se comprueba al construir el provider, no en
 * la primera llamada.
 */
function readFeatures(backend: FsBackend): FsFeatures {
  const features = backend.features
  if (typeof features !== "object" || features === null) {
    throw new TypeError("fs requires the backend to declare its features")
  }
  const has = (name: keyof FsBackend): boolean => typeof backend[name] === "function"
  const implied: readonly (readonly [keyof FsFeatures, readonly (keyof FsBackend)[]])[] = [
    ["write", ["writeText", "editText"]],
    ["bytes", ["readBytes", "writeBytes"]],
    ["dirs", ["makeDir"]],
    ["move", ["move"]],
    ["links", ["symlink"]],
  ]
  for (const [feature, methods] of implied) {
    for (const method of methods) {
      if (features[feature] === true && !has(method)) {
        throw new TypeError(
          `fs backend declares the ${feature} feature without implementing ${method}`,
        )
      }
      if (features[feature] !== true && has(method)) {
        throw new TypeError(
          `fs backend implements ${method} without declaring the ${feature} feature`,
        )
      }
    }
  }
  const writable = features.write || features.bytes || features.dirs || features.move ||
    features.links
  if (backend.writable !== writable) {
    throw new TypeError("fs backend must declare writable exactly when it has a mutation feature")
  }
  return features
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
    // La lectura anota la versión observada en el árbol que la registró —es la guarda del `write_file`
    // de esa sesión—, así que no se hereda: un preset monta su propio `fs` (M11, D198).
    authority: "service",
    // La descripción se computa al leerla, no al registrar la tool: un `update` de `maxBytes` no
    // puede dejar al modelo con el límite anterior (6.5).
    get description() {
      return `Read a UTF-8 text file from the configured filesystem backend (at most ${fs.limits.maxBytes} bytes; the backend resolves the path). A file that is not valid UTF-8 fails instead of being returned. Reading a file records its version, which a later write or edit must match; reading a missing file records that it is absent.`
    },
    inputSchema: pathSchema("Path resolved by the filesystem backend."),
    execute(input) {
      return fs.readTextFile(readPath(input, "read_file"))
    },
  }
}

function listDirectoryTool(fs: FsService): ToolDefinition {
  return {
    name: "list_dir",
    // Igual que `read_file`: el listado es del `fs` que la montó (M11).
    authority: "service",
    get description() {
      return `List a directory through the filesystem backend; returns display paths. Fails when the directory exceeds ${fs.limits.maxEntries} entries.`
    },
    inputSchema: pathSchema("Directory path resolved by the filesystem backend."),
    execute(input) {
      return fs.listDirectory(readPath(input, "list_dir"))
    },
  }
}

function writeFileTool(fs: FsService): ToolDefinition {
  return {
    name: "write_file",
    // La escritura la autoriza el servicio, no el seam: un árbol derivado que copiara esta
    // definición saltaría su propia política y le pediría la decisión al padre (M11, D198).
    authority: "service",
    get description() {
      return `Write a complete UTF-8 text file through the filesystem backend (at most ${fs.limits.maxBytes} bytes). An existing file must have been read in this session and be unchanged since; a new file is created only if its directory exists. Every write needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path resolved by the filesystem backend.",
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
    // Igual que `write_file`: autoriza el servicio, así que no se hereda a un subárbol (M11).
    authority: "service",
    get description() {
      return `Replace exact text in a file through the filesystem backend. The file must have been read in this session; the edit applies to the content read by this call and the result reports whether it changed since that earlier read. Without replace_all the old text must appear exactly once; the file keeps its path and every edit needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path resolved by the filesystem backend.",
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
