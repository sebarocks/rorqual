/**
 * Capacidad `fs`: lectura acotada (6.1) y escritura con guarda (M10/M10b).
 *
 * `fsProvider` publica un `FsService` sobre un `FsBackend`; `fsTools`/`fsWriteTools`
 * ([`fs-tools.ts`](fs-tools.ts)) registran las tools y `fsObservationPolicy`
 * ([`fs-observation.ts`](fs-observation.ts)) decide la intención de cada mutación. La lectura no
 * muta nada; la escritura pasa por las mismas puertas que el resto de capacidades: backend, límites
 * de la sesión, **modo de ejecución** (M3), observación como política (D243), autorización por
 * llamada (M4) y auditoría durable.
 *
 * La capacidad conserva el **enforcement** de la política: límites vivos, aprobación, modo y
 * auditoría. La observación —qué se leyó y con qué versión— ya no vive aquí: la publica con
 * `fs/observed` y la consulta por los waterfalls `fs/write-intent`/`fs/edit-intent` (D243), así que
 * una política alternativa puede decidir sin tocar la capacidad. El backend conserva el
 * **enforcement** del mundo de ejecución: resuelve nombres a targets, produce la versión, revalida
 * la intención y publica. La capacidad no interpreta ni el `targetKey` ni la `FsVersion`.
 *
 * **Guarda de versión (M10b, D260).** Escribir un archivo existente exige que la política tenga una
 * observación `present`: la intención `replaceIfVersion` lleva la versión observada y el backend la
 * revalida bajo su lock, así que un cambio externo entre la observación y la escritura falla con
 * `conflict`. Crear no exige lectura previa. En una edición la capacidad lee **en la misma llamada**
 * y esa lectura es la base de `replaceIfVersion`: es la que produce el diff aprobado, la que el
 * backend revalida y la que decide `rebased` cuando el contenido cambió desde la observación. La
 * política solo decide permitir o rechazar, no aporta la versión (D260). La publicación es atómica
 * por contrato del backend (D241) y la lectura es acotada por descriptor (D242).
 *
 * Límites: `maxBytes` acota el archivo que se lee **y el contenido que se escribe**; `maxEntries` el
 * directorio que se lista. Son política viva **de la sesión** (6.5): el backend recibe la
 * instantánea en cada operación, así que dos sesiones que comparten backend no comparten límites.
 *
 * El texto se decodifica en UTF-8 **estricto** en el backend local: un archivo binario falla con
 * `invalid_input` en vez de entrar en la sesión con caracteres de reemplazo (F9). La escritura es
 * siempre UTF-8.
 */
import type { Component } from "../contracts.ts"
import type {
  ApprovalService,
  ContainmentService,
  FsBackend,
  FsEditIntentRequest,
  FsEditRequest,
  FsFeatures,
  FsIntentDecision,
  FsObservation,
  FsPatchFileResult,
  FsPatchResult,
  FsPolicyUpdate,
  FsService,
  FsTarget,
  FsVersion,
  FsWriteIntent,
  FsWriteIntentRequest,
  Reversibility,
  WaterfallOutcome,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { applyExactEdit } from "../fs-edit.ts"
import { applyUpdate, parsePatch, type PatchFile } from "../fs-patch.ts"
import { diffLines } from "../line-diff.ts"
import { encodeBase64 } from "../base64.ts"
import { positiveInteger, readPolicyPatch } from "./policy.ts"
import { sessionIdOf } from "./session.ts"

const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_MAX_ENTRIES = 1000
/** Tope de archivos de un `apply_patch` (D255). */
const DEFAULT_MAX_PATCH_FILES = 20
/** Tope de bytes del texto de un `apply_patch` (D255). */
const DEFAULT_MAX_PATCH_BYTES = 512 * 1024
/** Presupuesto por archivo del diff que viaja en la aprobación de un patch. */
const PATCH_DIFF_LINES = 200
const PATCH_DIFF_CHARS = 64 * 1024
/** Líneas de diff que la aprobación muestra antes de resumir el resto. */
const PATCH_DIFF_SHOWN = 120
/** La escritura es siempre UTF-8. */
const ENCODER = new TextEncoder()

/** Decisión de permiso ya validada; su `intent` es la intención que recibe el backend. */
type FsAllowDecision = Extract<FsIntentDecision, { readonly outcome: "allow" }>

/** Un archivo del patch ya resuelto y pre-validado: nada se escribe hasta que todos pasen. */
interface PatchPlanFile {
  readonly operation: "add" | "update" | "delete" | "move"
  readonly path: string
  readonly movedTo?: string
  readonly target: FsTarget
  readonly destination?: FsTarget
  readonly content?: string
  readonly intent?: FsWriteIntent
  readonly baseVersion?: FsVersion
  readonly before: string | null
  readonly after: string | null
  readonly additions: number
  readonly deletions: number
  readonly fuzzy?: boolean
}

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
  /** Máximo de archivos que un `apply_patch` puede tocar. Por defecto 20. */
  readonly maxPatchFiles?: number
  /** Máximo de bytes del texto de un `apply_patch`. Por defecto 512 KiB. */
  readonly maxPatchBytes?: number
  /**
   * Habilita la escritura (M10). Por defecto `false`: montar lectura no concede escritura por
   * accidente. Un `true` exige un backend con la feature `write` y permite montar `fsWriteTools`; el
   * valor es del montaje y no se cambia en vivo.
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
  const initialMaxPatchFiles = positiveInteger(
    options.maxPatchFiles ?? DEFAULT_MAX_PATCH_FILES,
    "maxPatchFiles",
  )
  const initialMaxPatchBytes = positiveInteger(
    options.maxPatchBytes ?? DEFAULT_MAX_PATCH_BYTES,
    "maxPatchBytes",
  )
  const writable = options.writable === true
  if (writable && backend.writable !== true) {
    throw new TypeError("fs requires a writable backend when writable: true")
  }

  return {
    // El bus del ámbito de la sesión: por ahí se emite la metadata de cada operación (6.5) y se
    // despachan los hooks de observación (D86, D243).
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
      let maxPatchFiles = initialMaxPatchFiles
      let maxPatchBytes = initialMaxPatchBytes
      const limits = () => ({ maxBytes, maxEntries })
      // La sesión se lee del config que el store entrega a cada componente de la composición (D88).
      // Montada fuera de una sesión no hay a quién pedir autorización ni política a quién informar,
      // y sin autorización no se escribe.
      const sessionId = sessionIdOf(config)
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

      /** La sesión es requisito de toda mutación: sin ella no hay política ni autorización. */
      const requireSession = (action: "write" | "edit"): string => {
        if (sessionId === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The ${action} was not authorized: fs is not mounted in a session`,
          )
        }
        return sessionId
      }

      /** La feature del backend es requisito de la operación, aunque el montaje sea escribible. */
      const requireFeature = (feature: keyof FsFeatures, action: string): void => {
        if (features[feature] !== true) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The filesystem backend does not support ${action}`,
          )
        }
      }

      /**
       * Publica lo observado en la política de la sesión (D243).
       *
       * Sin sesión no hay política a la que informar; la lectura sigue siendo válida y solo la
       * escritura exige sesión, así que una composición de solo lectura puede montarse fuera de
       * una.
       */
      const observe = async (target: FsTarget, observation: FsObservation): Promise<void> => {
        if (sessionId === undefined) return
        await ctx.events.serial("fs/observed", { sessionId, target, observation })
      }

      /**
       * Interpreta el resultado de un waterfall de intención (D243).
       *
       * Un veto, una petición sin decisión y un `refuse` son fallos cerrados; solo `allow` deja
       * pasar la intención. La invariante no se delega: el backend revalida la intención igual.
       */
      const readDecision = (
        outcome: WaterfallOutcome<FsWriteIntentRequest | FsEditIntentRequest>,
        action: "write" | "edit",
      ): FsAllowDecision => {
        if (outcome.status === "vetoed") {
          const reason = outcome.reason ?? "the observation policy vetoed the operation"
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The ${action} was not authorized: ${reason}`,
          )
        }
        const decision = outcome.value.decision
        if (decision === undefined) {
          throw new HarnessError(
            HarnessErrorCode.PERMISSION_DENIED,
            `The ${action} was not authorized: no fs observation policy is mounted`,
          )
        }
        if (decision.outcome === "refuse") {
          const code = decision.code === "conflict"
            ? HarnessErrorCode.CONFLICT
            : HarnessErrorCode.PERMISSION_DENIED
          throw new HarnessError(code, decision.reason)
        }
        return decision
      }

      /** Pregunta la intención de una escritura a la política de la sesión. */
      const writeIntent = async (
        target: FsTarget,
        operation: "create" | "update",
        content: string,
        signal: AbortSignal | undefined,
      ): Promise<FsWriteIntent> => {
        const id = requireSession("write")
        signal?.throwIfAborted()
        const outcome = await ctx.events.waterfall("fs/write-intent", {
          sessionId: id,
          target,
          operation,
          content,
        })
        return readDecision(outcome, "write").intent
      }

      /**
       * Pregunta si una edición puede ocurrir.
       *
       * La decisión **no** aporta la base de la comparación: la versión la fija la lectura de esta
       * misma llamada (D260). El `intent` que la política devuelve se usa solo para saber qué
       * versión había observado —y marcar `rebased`—, nunca como base del reemplazo.
       */
      const editIntent = async (
        target: FsTarget,
        edit: FsEditRequest,
        signal: AbortSignal | undefined,
      ): Promise<FsAllowDecision> => {
        const id = requireSession("edit")
        signal?.throwIfAborted()
        const outcome = await ctx.events.waterfall("fs/edit-intent", {
          sessionId: id,
          target,
          edit,
        })
        return readDecision(outcome, "edit")
      }

      /**
       * Autoriza una mutación después de las comprobaciones de política y antes de tocar el backend.
       *
       * La auditoría de la operación se emite **después** de la decisión y antes de escribir: una
       * llamada denegada no deja registro de una operación que no ocurrió.
       */
      const authorize = async (request: {
        readonly kind: "fs.write" | "fs.delete" | "fs.patch"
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
        const id = requireSession("write")
        const decision = await approval.authorize({
          sessionId: id,
          kind: request.kind,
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

      const fs: FsService = {
        get limits() {
          return { maxBytes, maxEntries }
        },
        writable,
        features,
        async resolve(path, signal) {
          return await backend.resolve(path, signal)
        },
        async readTextFile(path) {
          const target = await backend.resolve(path)
          const info = await backend.stat(target)
          if (info === undefined) {
            // La ausencia se observa antes de fallar: es lo que bloquea escribir un archivo que
            // apareció después (D243).
            await observe(target, { kind: "absent" })
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          // La metadata se emite pasadas las puertas de política y antes de leer: un archivo que no
          // existe no registra una operación que no ocurrió.
          await report("readTextFile", "reversible")
          const current = await backend.readText(target, limits())
          await observe(target, { kind: "present", version: current.version })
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
          requireFeature("write", "writing text files")
          if (typeof content !== "string") {
            throw new TypeError("fs.writeTextFile requires the content as a string")
          }
          const target = await backend.resolve(path, signal)
          const info = await backend.stat(target, signal)
          if (info !== undefined && info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          const bytes = ENCODER.encode(content)
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          const operation = info === undefined ? "create" : "update"
          const intent = await writeIntent(target, operation, content, signal)
          const previousBytes = info?.size ?? 0
          await authorize({
            kind: "fs.write",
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
          await observe(target, { kind: "present", version: result.version })
          return result
        },
        async editTextFile(path, edit, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("write", "editing text files")
          const request = readEditRequest(edit)
          const target = await backend.resolve(path, signal)
          const info = await backend.stat(target, signal)
          if (info === undefined) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          // La política decide si la edición puede ocurrir antes de leer; si rechaza, no se toca el
          // contenido.
          const decision = await editIntent(target, request, signal)
          // La base de la intención es la lectura **de esta llamada** (D260): es la que produce el
          // diff que se aprueba, y la que el backend revalida bajo su lock. La versión observada
          // que trajo la política solo sirve para informar `rebased`.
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
            kind: "fs.write",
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
          // `rebased` compara la base aprobada con la versión que la política había observado: el
          // cambio externo se conserva y el resultado lo dice, sin exigir que el modelo relea.
          const observedVersion = decision.intent.kind === "replaceIfVersion"
            ? decision.intent.version
            : undefined
          const rebased = observedVersion !== undefined && observedVersion !== current.version
          await observe(target, { kind: "present", version: result.version })
          return rebased ? { ...result, rebased: true } : result
        },
        async makeDirectory(path, options, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("dirs", "creating directories")
          const target = await backend.resolveDirectory!(path, signal)
          // Crear lo que ya existe no pide autorización: no hay mutación que aprobar.
          const existing = await backend.stat(target, signal)
          if (existing !== undefined) {
            if (existing.kind !== "directory") {
              throw new HarnessError(
                HarnessErrorCode.INVALID_INPUT,
                `Not a directory: ${path}`,
              )
            }
            return { target, operation: "mkdir" }
          }
          await authorize({
            kind: "fs.write",
            tool: "make_dir",
            input: { path: target.displayPath },
            summary: `Create directory ${target.displayPath}`,
            details: { path: target.displayPath, operation: "mkdir" },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("makeDirectory", "irreversible")
          return await backend.makeDir!(
            target,
            { parents: options?.parents !== false },
            limits(),
            signal,
          )
        },
        async removePath(path, signal) {
          signal?.throwIfAborted()
          guardWrite()
          if (features.write !== true && features.dirs !== true) {
            throw new HarnessError(
              HarnessErrorCode.PERMISSION_DENIED,
              "The filesystem backend does not support removing paths",
            )
          }
          // El destino debe existir: `resolve` falla con `not_found` y la aprobación no se pide.
          const target = await backend.resolve(path, signal)
          await authorize({
            kind: "fs.delete",
            tool: "remove_path",
            input: { path: target.displayPath },
            summary: `Remove ${target.displayPath}`,
            details: { path: target.displayPath, operation: "delete" },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("removePath", "irreversible")
          return await backend.remove!(target, signal)
        },
        async movePath(path, destination, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("move", "moving paths")
          const target = await backend.resolve(path, signal)
          // El destino puede no existir: `resolve` canoniza el padre, y el backend comprueba que no
          // esté ocupado antes de renombrar. Se comprueba aquí también para no pedir una aprobación
          // de un movimiento que ya se sabe que va a fallar.
          const dest = await backend.resolve(destination, signal)
          if (await backend.stat(dest, signal) !== undefined) {
            throw new HarnessError(
              HarnessErrorCode.CONFLICT,
              `The destination already exists: ${dest.displayPath}`,
            )
          }
          await authorize({
            // El origen desaparece: la clase es la del borrado (D247), no la de la escritura.
            kind: "fs.delete",
            tool: "move_path",
            input: { path: target.displayPath, destination: dest.displayPath },
            summary: `Move ${target.displayPath} to ${dest.displayPath}`,
            details: {
              path: target.displayPath,
              destination: dest.displayPath,
              operation: "move",
            },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("movePath", "irreversible")
          return await backend.move!(target, dest, signal)
        },
        async createSymlink(target, path, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("links", "creating symlinks")
          // Los dos extremos se resuelven: el referente canoniza los symlinks intermedios y el
          // enlace exige un padre existente dentro de los roots.
          const referent = await backend.resolve(target, signal)
          const link = await backend.resolve(path, signal)
          if (await backend.stat(link, signal) !== undefined) {
            throw new HarnessError(
              HarnessErrorCode.CONFLICT,
              `The link path already exists: ${link.displayPath}`,
            )
          }
          await authorize({
            kind: "fs.write",
            tool: "create_symlink",
            input: { path: link.displayPath, target: referent.displayPath },
            summary: `Create symlink ${link.displayPath} -> ${referent.displayPath}`,
            details: {
              path: link.displayPath,
              target: referent.displayPath,
              operation: "symlink",
            },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("createSymlink", "irreversible")
          return await backend.symlink!(referent, link, signal)
        },
        async readBinaryFile(path) {
          requireFeature("bytes", "reading binary files")
          const target = await backend.resolve(path)
          const info = await backend.stat(target)
          if (info === undefined) {
            throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${path}`)
          }
          if (info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          await report("readBinaryFile", "reversible")
          const current = await backend.readBytes!(target, limits())
          // Mirar los bytes es observar el contenido: la versión queda anotada para la guarda.
          await observe(target, { kind: "present", version: current.version })
          return { path: target.displayPath, bytes: current.bytes, version: current.version }
        },
        async writeBinaryFile(path, bytes, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("bytes", "writing binary files")
          if (!(bytes instanceof Uint8Array)) {
            throw new TypeError("fs.writeBinaryFile requires the content as a Uint8Array")
          }
          const target = await backend.resolve(path, signal)
          const info = await backend.stat(target, signal)
          if (info !== undefined && info.kind !== "file") {
            throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `Not a file: ${path}`)
          }
          if (bytes.length > maxBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Content exceeds ${maxBytes} bytes: ${path}`,
            )
          }
          let intent: FsWriteIntent
          if (info === undefined) {
            // Crear no exige lectura previa: no hay nada que pisar.
            intent = { kind: "createIfAbsent" }
          } else {
            // La base de la guarda es la lectura de esta llamada, como en una edición (D260).
            const current = await backend.readBytes!(target, limits(), signal)
            intent = { kind: "replaceIfVersion", version: current.version }
          }
          const previousBytes = info?.size ?? 0
          const operation = info === undefined ? "create" : "update"
          await authorize({
            kind: "fs.write",
            tool: "write_binary_file",
            // La huella ata la ruta y el contenido exacto, igual que en la escritura de texto.
            input: { path: target.displayPath, content: encodeBase64(bytes) },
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
          signal?.throwIfAborted()
          await report("writeBinaryFile", "irreversible")
          const result = await backend.writeBytes!(target, bytes, intent, limits(), signal)
          if (result.version !== undefined) {
            await observe(target, { kind: "present", version: result.version })
          }
          return result
        },
        async applyPatch(patch, signal) {
          signal?.throwIfAborted()
          guardWrite()
          requireFeature("write", "applying patches")
          if (typeof patch !== "string") {
            throw new TypeError("fs.applyPatch requires the patch as a string")
          }
          if (ENCODER.encode(patch).length > maxPatchBytes) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Patch exceeds ${maxPatchBytes} bytes`,
            )
          }
          const parsed = parsePatch(patch)
          if (parsed.files.length > maxPatchFiles) {
            throw new HarnessError(
              HarnessErrorCode.TOO_LARGE,
              `Patch touches ${parsed.files.length} files; the limit is ${maxPatchFiles}`,
            )
          }

          const checkContent = (content: string, path: string): void => {
            if (ENCODER.encode(content).length > maxBytes) {
              throw new HarnessError(
                HarnessErrorCode.TOO_LARGE,
                `Content exceeds ${maxBytes} bytes: ${path}`,
              )
            }
          }

          const planFile = async (file: PatchFile): Promise<PatchPlanFile> => {
            if (file.operation === "add") {
              let target: FsTarget
              try {
                target = await backend.resolve(file.path, signal)
              } catch (error) {
                if (error instanceof HarnessError && error.code === HarnessErrorCode.NOT_FOUND) {
                  // D255: `Add` no crea padres; el error dice qué hacer.
                  throw new HarnessError(
                    HarnessErrorCode.NOT_FOUND,
                    `The parent directory does not exist: ${file.path}. Create it with make_dir first.`,
                    { cause: error },
                  )
                }
                throw error
              }
              if (await backend.stat(target, signal) !== undefined) {
                throw new HarnessError(
                  HarnessErrorCode.CONFLICT,
                  `The file already exists: ${target.displayPath}. Use Update File or remove_path.`,
                )
              }
              checkContent(file.content, target.displayPath)
              const intent = await writeIntent(target, "create", file.content, signal)
              return {
                operation: "add",
                path: target.displayPath,
                target,
                content: file.content,
                intent,
                before: null,
                after: file.content,
                additions: countLines(file.content),
                deletions: 0,
              }
            }

            if (file.operation === "delete") {
              const target = await backend.resolve(file.path, signal)
              const info = await backend.stat(target, signal)
              if (info === undefined) {
                throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${file.path}`)
              }
              if (info.kind !== "file") {
                throw new HarnessError(
                  HarnessErrorCode.INVALID_INPUT,
                  `Delete File only removes files; use remove_path for directories: ${target.displayPath}`,
                )
              }
              let before: string | null = null
              try {
                before = (await backend.readText(target, limits(), signal)).text
              } catch (error) {
                // Un archivo binario no se puede leer como texto, pero sí borrar: el patch no lleva
                // contenido en `Delete`.
                if (
                  !(error instanceof HarnessError) ||
                  error.code !== HarnessErrorCode.INVALID_INPUT
                ) {
                  throw error
                }
              }
              return {
                operation: "delete",
                path: target.displayPath,
                target,
                before,
                after: null,
                additions: 0,
                deletions: before === null ? 0 : countLines(before),
              }
            }

            const target = await backend.resolve(file.path, signal)
            const info = await backend.stat(target, signal)
            if (info === undefined) {
              throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Not found: ${file.path}`)
            }
            if (info.kind !== "file") {
              throw new HarnessError(
                HarnessErrorCode.INVALID_INPUT,
                `Update File only edits files: ${target.displayPath}`,
              )
            }
            const current = await backend.readText(target, limits(), signal)
            const applied = applyUpdate(target.displayPath, current.text, file.chunks)
            checkContent(applied.content, target.displayPath)
            // La intención de la edición se pregunta con la versión de esta lectura (D260); la
            // política decide y el backend revalida la versión bajo su lock.
            await editIntent(
              target,
              { oldText: current.text, newText: applied.content },
              signal,
            )
            const diff = diffLines(current.text, applied.content)
            const additions = diff?.added ?? applied.additions
            const deletions = diff?.removed ?? applied.deletions
            if (file.moveTo !== undefined) {
              if (features.move !== true) {
                throw new HarnessError(
                  HarnessErrorCode.INVALID_INPUT,
                  "`*** Move to:` requires the move feature of the backend",
                )
              }
              const destination = await backend.resolve(file.moveTo, signal)
              if (await backend.stat(destination, signal) !== undefined) {
                throw new HarnessError(
                  HarnessErrorCode.CONFLICT,
                  `The destination already exists: ${destination.displayPath}`,
                )
              }
              const intent = await writeIntent(destination, "create", applied.content, signal)
              return {
                operation: "move",
                path: target.displayPath,
                movedTo: destination.displayPath,
                target,
                destination,
                content: applied.content,
                intent,
                before: current.text,
                after: applied.content,
                additions,
                deletions,
                ...(applied.fuzzy ? { fuzzy: true } : {}),
              }
            }
            return {
              operation: "update",
              path: target.displayPath,
              target,
              content: applied.content,
              baseVersion: current.version,
              before: current.text,
              after: applied.content,
              additions,
              deletions,
              ...(applied.fuzzy ? { fuzzy: true } : {}),
            }
          }

          const applyPlan = async (plan: PatchPlanFile): Promise<void> => {
            if (plan.operation === "delete") {
              await backend.remove!(plan.target, signal)
              await observe(plan.target, { kind: "absent" })
              return
            }
            if (plan.operation === "move") {
              const written = await backend.writeText!(
                plan.destination!,
                plan.content!,
                plan.intent!,
                limits(),
                signal,
              )
              await observe(plan.destination!, { kind: "present", version: written.version })
              await backend.remove!(plan.target, signal)
              await observe(plan.target, { kind: "absent" })
              return
            }
            const intent = plan.operation === "add"
              ? plan.intent!
              : { kind: "replaceIfVersion" as const, version: plan.baseVersion! }
            const written = await backend.writeText!(
              plan.target,
              plan.content!,
              intent,
              limits(),
              signal,
            )
            await observe(plan.target, { kind: "present", version: written.version })
          }

          const plans: PatchPlanFile[] = []
          const files: { path: string; operation: string; destination?: string }[] = []
          for (const file of parsed.files) {
            const plan = await planFile(file)
            plans.push(plan)
            files.push({
              path: plan.path,
              operation: plan.operation,
              ...(plan.movedTo === undefined ? {} : { destination: plan.movedTo }),
            })
          }

          // Una sola decisión por parche, después de pre-validar y antes de la primera escritura
          // (D256).
          await authorize({
            kind: "fs.patch",
            tool: "apply_patch",
            input: { files },
            summary: patchSummary(plans),
            details: { files: plans.map(patchDetails) },
            ...(signal === undefined ? {} : { signal }),
          })
          signal?.throwIfAborted()
          await report("applyPatch", "irreversible")

          const appliedFiles: FsPatchFileResult[] = []
          let additions = 0
          let deletions = 0
          for (const plan of plans) {
            try {
              await applyPlan(plan)
            } catch (error) {
              if (signal?.aborted) throw error
              // No hay rollback: lo aplicado queda y el resultado lo dice con honestidad (D255).
              return {
                files: appliedFiles,
                additions,
                deletions,
                partial: true,
                applied: appliedFiles.length,
                failed: {
                  path: plan.path,
                  reason: error instanceof Error ? error.message : String(error),
                },
              } satisfies FsPatchResult
            }
            appliedFiles.push({
              path: plan.path,
              operation: plan.operation,
              ...(plan.movedTo === undefined ? {} : { movedTo: plan.movedTo }),
              ...(plan.fuzzy === true ? { fuzzy: true } : {}),
            })
            additions += plan.additions
            deletions += plan.deletions
          }
          return { files: appliedFiles, additions, deletions } satisfies FsPatchResult
        },
        update(patch) {
          // Solo límites operacionales: la identidad del backend y `writable` son ámbito del
          // montaje, así que un intento de cambiarlos lanza en vez de fingir una actualización viva.
          const checked = readPolicyPatch<FsPolicyUpdate>("fs", patch, [
            "maxBytes",
            "maxEntries",
            "maxPatchFiles",
            "maxPatchBytes",
          ])
          if (checked.maxBytes !== undefined) {
            maxBytes = positiveInteger(checked.maxBytes, "maxBytes")
          }
          if (checked.maxEntries !== undefined) {
            maxEntries = positiveInteger(checked.maxEntries, "maxEntries")
          }
          if (checked.maxPatchFiles !== undefined) {
            maxPatchFiles = positiveInteger(checked.maxPatchFiles, "maxPatchFiles")
          }
          if (checked.maxPatchBytes !== undefined) {
            maxPatchBytes = positiveInteger(checked.maxPatchBytes, "maxPatchBytes")
          }
        },
      }

      yield ctx.provide("fs", fs)
    },
  }
}

/** Líneas de un texto, sin contar el salto final como una línea vacía. */
function countLines(content: string): number {
  if (content.length === 0) return 0
  const lines = content.split(/\r?\n/)
  return lines.at(-1) === "" ? lines.length - 1 : lines.length
}

/** Resumen de la aprobación: «Apply patch: 2 updates, 1 add» (D256). */
function patchSummary(plans: readonly PatchPlanFile[]): string {
  const counts = new Map<string, number>()
  for (const plan of plans) counts.set(plan.operation, (counts.get(plan.operation) ?? 0) + 1)
  const parts = [...counts].map(([operation, count]) =>
    `${count} ${operation}${count === 1 ? "" : "s"}`
  )
  return `Apply patch: ${parts.join(", ")}`
}

/** Metadato de un archivo del patch: operación, totales y diff acotado si lo hay. */
function patchDetails(plan: PatchPlanFile): Record<string, unknown> {
  const details: Record<string, unknown> = {
    path: plan.path,
    operation: plan.operation,
    ...(plan.movedTo === undefined ? {} : { destination: plan.movedTo }),
    additions: plan.additions,
    deletions: plan.deletions,
    ...(plan.fuzzy === true ? { fuzzy: true } : {}),
  }
  if (plan.before !== null || plan.after !== null) {
    details.diff = renderPatchDiff(plan.before ?? "", plan.after ?? "")
  }
  return details
}

/** Diff unificado mínimo, acotado; si el tramo no cabe, se resume en vez de fingir que no existe. */
function renderPatchDiff(before: string, after: string): string {
  const diff = diffLines(before, after, {
    maxLines: PATCH_DIFF_LINES,
    maxChars: PATCH_DIFF_CHARS,
  })
  if (diff === undefined) return "(diff omitted: the changed block is too large)"
  if (diff.changes.length === 0) return "(no textual change)"
  const shown = diff.changes.slice(0, PATCH_DIFF_SHOWN)
  const lines = shown.map((change) => `${change.kind === "add" ? "+" : "-"}${change.text}`)
  if (diff.changes.length > PATCH_DIFF_SHOWN) {
    lines.push(`… (${diff.changes.length - PATCH_DIFF_SHOWN} more lines)`)
  }
  return lines.join("\n")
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
    ["write", ["writeText", "editText", "remove"]],
    ["bytes", ["readBytes", "writeBytes"]],
    ["dirs", ["resolveDirectory", "makeDir", "remove"]],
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
      // `remove` lo comparten `write` y `dirs`: se valida aparte para no exigir las dos features.
      if (method !== "remove" && features[feature] !== true && has(method)) {
        throw new TypeError(
          `fs backend implements ${method} without declaring the ${feature} feature`,
        )
      }
    }
  }
  if (has("remove") && features.write !== true && features.dirs !== true) {
    throw new TypeError(
      "fs backend implements remove without declaring the write or dirs feature",
    )
  }
  const writable = features.write || features.bytes || features.dirs || features.move ||
    features.links
  if (backend.writable !== writable) {
    throw new TypeError("fs backend must declare writable exactly when it has a mutation feature")
  }
  return features
}

/** Valida la forma de una edición; la política de apariciones vive en `applyExactEdit`. */
function readEditRequest(value: unknown): FsEditRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("edit_file requires an input object")
  }
  const record = value as Record<string, unknown>
  const replaceAll = record.replaceAll
  if (replaceAll !== undefined && typeof replaceAll !== "boolean") {
    throw new TypeError("edit_file requires replaceAll to be a boolean")
  }
  const read = (field: string): string => {
    const text = record[field]
    if (typeof text !== "string") throw new TypeError(`edit_file requires a ${field} string`)
    return text
  }
  return {
    oldText: read("oldText"),
    newText: read("newText"),
    ...(replaceAll === undefined ? {} : { replaceAll }),
  }
}
