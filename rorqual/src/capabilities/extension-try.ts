/**
 * Tool `try_extension`: prueba en seco (dry-run) de un build de autoría en un árbol desechable
 * (D332).
 *
 * Nunca escribe en `ExtensionStore`, `index.jsonl`, `profile.json` ni `closure.json`, y nunca abre
 * solicitudes de aprobación reales: el servicio `approval` del árbol desechable siempre deniega y
 * el `fs` (si la sesión dispone de uno) se expone en modo estrictamente de solo lectura.
 */
import {
  type ApprovalService,
  type Component,
  Context,
  FiberState,
  type FsService,
  type ModuleImporter,
  type ToolDefinition,
  type ToolSet,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { eventsComponent } from "../events.ts"
import { toolsProvider } from "../providers.ts"
import { artifactReader } from "./artifact-mount.ts"
import { AUTHORING_BUILD_CACHE_KEY, type AuthoringBuildCache } from "./extension-build-cache.ts"
import { manifestTree } from "./extension-manifest.ts"

/** Plazo por defecto (ms) para montar e invocar en `try_extension`. */
const DEFAULT_TIMEOUT_MS = 5_000
/** Límites del parámetro `timeoutMs`. */
const MIN_TIMEOUT_MS = 100
const MAX_TIMEOUT_MS = 15_000
/** Límites de diagnóstico devuelto por `ctx.log`. */
const MAX_LOG_LINES = 64
const MAX_LOG_BYTES = 8 * 1024

/** Servicio ligero de diagnóstico inyectable como `ctx.log` durante `try_extension`. */
export interface DryRunLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface TryExtensionToolOptions {
  /** Caché explícita opcional (pruebas); si se omite se usa el servicio de sesión `authoringBuilds`. */
  readonly cache?: AuthoringBuildCache
  /** Importador opcional para pruebas; por defecto carga ESM vía `data:` URL portable. */
  readonly importer?: ModuleImporter
  /** Plazo por defecto en ms. */
  readonly defaultTimeoutMs?: number
}

/**
 * Registra la tool `try_extension` en la composición de autoría (`creator`).
 *
 * Monta el candidato en un `Context` de Stroma temporal, comprueba que active sin errores ni claves
 * sin resolver, inspecciona las tools registradas (avisando si falta `inputSchema` o descripción) y
 * opcionalmente ejecuta una invocación de prueba antes de revertir el árbol con `dispose()`.
 */
export function tryExtensionTool(options: TryExtensionToolOptions = {}): Component {
  const explicitCache = options.cache
  const importer = options.importer ?? dataUrlImporter
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    inject: ["tools"],
    optional: ["fs", AUTHORING_BUILD_CACHE_KEY],
    provide: [],
    apply: async function* (ctx) {
      const cache = explicitCache ??
        (ctx.get(AUTHORING_BUILD_CACHE_KEY) as AuthoringBuildCache | undefined)
      const tool: ToolDefinition = {
        name: "try_extension",
        description: TRY_DESCRIPTION,
        inputSchema: TRY_SCHEMA,
        execute: async (input) => {
          const parsed = parseTryInput(input, defaultTimeoutMs)
          const built = cache?.get(parsed.buildId)
          if (built === undefined) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `unknown buildId "${parsed.buildId}": run build_extension in this session first`,
            )
          }
          const sessionFs = ctx.get("fs") as FsService | undefined
          return await runDryTrial({
            buildId: built.buildId,
            manifest: built.manifest,
            hash: built.hash,
            importer,
            timeoutMs: parsed.timeoutMs,
            ...(parsed.invoke === undefined ? {} : { invoke: parsed.invoke }),
            ...(sessionFs === undefined ? {} : { sessionFs }),
          })
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

interface ParsedTryInput {
  readonly buildId: string
  readonly invoke?: {
    readonly tool: string
    readonly input: Record<string, unknown>
  }
  readonly timeoutMs: number
}

function parseTryInput(input: unknown, defaultTimeoutMs: number): ParsedTryInput {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "try_extension requires an object input with buildId",
    )
  }
  const record = input as Record<string, unknown>
  if (typeof record.buildId !== "string" || record.buildId.trim().length === 0) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "try_extension requires a non-empty buildId",
    )
  }
  let timeoutMs = defaultTimeoutMs
  if (record.timeoutMs !== undefined) {
    if (
      typeof record.timeoutMs !== "number" ||
      !Number.isInteger(record.timeoutMs) ||
      record.timeoutMs < MIN_TIMEOUT_MS ||
      record.timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `timeoutMs must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
      )
    }
    timeoutMs = record.timeoutMs
  }
  let invoke: ParsedTryInput["invoke"]
  if (record.invoke !== undefined) {
    if (
      typeof record.invoke !== "object" || record.invoke === null || Array.isArray(record.invoke)
    ) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "invoke must be an object with tool and optional input",
      )
    }
    const invokeRec = record.invoke as Record<string, unknown>
    if (typeof invokeRec.tool !== "string" || invokeRec.tool.trim().length === 0) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "invoke.tool must be a non-empty tool name",
      )
    }
    if (
      invokeRec.input !== undefined &&
      (typeof invokeRec.input !== "object" || invokeRec.input === null ||
        Array.isArray(invokeRec.input))
    ) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "invoke.input must be a plain object",
      )
    }
    invoke = {
      tool: invokeRec.tool.trim(),
      input: (invokeRec.input as Record<string, unknown> | undefined) ?? {},
    }
  }
  return {
    buildId: record.buildId.trim(),
    ...(invoke === undefined ? {} : { invoke }),
    timeoutMs,
  }
}

async function runDryTrial(params: {
  readonly buildId: string
  readonly manifest: ReturnType<AuthoringBuildCache["list"]>[number]["manifest"]
  readonly hash: string
  readonly importer: ModuleImporter
  readonly timeoutMs: number
  readonly invoke?: { readonly tool: string; readonly input: Record<string, unknown> }
  readonly sessionFs?: FsService
}): Promise<Record<string, unknown>> {
  const { manifest, importer, timeoutMs } = params
  const logs: string[] = []
  let logBytes = 0
  let logTruncated = false
  const encoder = new TextEncoder()

  const pushLog = (level: "info" | "warn" | "error", args: readonly unknown[]): void => {
    if (logs.length >= MAX_LOG_LINES || logBytes >= MAX_LOG_BYTES) {
      logTruncated = true
      return
    }
    const line = `[${level}] ${args.map(formatLogArg).join(" ")}`
    const size = encoder.encode(line).length
    if (logBytes + size > MAX_LOG_BYTES) {
      logTruncated = true
      return
    }
    logs.push(line)
    logBytes += size
  }

  const logger: DryRunLogger = {
    info: (...args) => pushLog("info", args),
    warn: (...args) => pushLog("warn", args),
    error: (...args) => pushLog("error", args),
  }

  const tree = manifestTree(manifest)
  const root = Context.create()
  const errors: string[] = []
  const warnings: string[] = []

  try {
    // Infraestructura desechable: nunca toca la sesión real ni el store de perfiles.
    const eventsFiber = root.use(eventsComponent())
    await eventsFiber.await()
    const toolsFiber = root.use(toolsProvider())
    await toolsFiber.await()
    root.provide("approval", deniedApprovalService())
    root.provide("artifact", artifactReader(tree))
    root.provide("log", logger)
    if (params.sessionFs !== undefined) {
      root.provide("fs", readOnlyFsWrapper(params.sessionFs))
    }

    const specifier = `data:text/javascript;charset=utf-8,${encodeURIComponent(manifest.entry)}`
    let loaded: unknown
    try {
      loaded = await withTimeout(
        Promise.resolve(importer(specifier)),
        timeoutMs,
        `importing module exceeded ${timeoutMs}ms`,
      )
    } catch (error) {
      return {
        ok: false,
        buildId: params.buildId,
        id: manifest.id,
        hash: params.hash,
        mount: manifest.mount,
        state: "load_error",
        registeredTools: [],
        warnings,
        unresolved: [],
        logs,
        ...(logTruncated ? { logTruncated: true } : {}),
        errors: [describeError(error)],
      }
    }

    const component = extractComponent(loaded)
    if (component === undefined) {
      return {
        ok: false,
        buildId: params.buildId,
        id: manifest.id,
        hash: params.hash,
        mount: manifest.mount,
        state: "invalid_module",
        registeredTools: [],
        warnings,
        unresolved: [],
        logs,
        ...(logTruncated ? { logTruncated: true } : {}),
        errors: ['the module must export a "component" object with an "apply" function'],
      }
    }

    const fiber = root.use(component, { extension: manifest.id, hash: params.hash, dryRun: true })
    try {
      await withTimeout(
        fiber.await(),
        timeoutMs,
        `mounting component exceeded ${timeoutMs}ms`,
      )
    } catch (error) {
      errors.push(describeError(error))
    }

    const unresolved = [...fiber.unresolved]
    for (const err of fiber.errors) errors.push(describeError(err))

    const state = fiberStateLabel(fiber.state)
    const tools = root.get("tools") as ToolSet
    const registered = tools.definitions()
    const registeredTools = registered.map((item) => {
      if (
        item.inputSchema === undefined ||
        item.inputSchema === null ||
        typeof item.inputSchema !== "object" ||
        Object.keys(item.inputSchema).length === 0
      ) {
        warnings.push(`tool "${item.name}" does not declare a non-empty inputSchema`)
      }
      if (typeof item.description !== "string" || item.description.trim().length === 0) {
        warnings.push(`tool "${item.name}" has an empty description`)
      }
      return item.name
    }).sort()

    if (fiber.state !== FiberState.ACTIVE) {
      if (unresolved.length > 0 && errors.length === 0) {
        errors.push(`unresolved dependencies in dry-run tree: ${unresolved.join(", ")}`)
      }
      return {
        ok: false,
        buildId: params.buildId,
        id: manifest.id,
        hash: params.hash,
        mount: manifest.mount,
        state,
        registeredTools,
        warnings,
        unresolved,
        logs,
        ...(logTruncated ? { logTruncated: true } : {}),
        errors,
      }
    }

    let invokeResult: unknown
    let invokeError: string | undefined
    if (params.invoke !== undefined) {
      if (!registeredTools.includes(params.invoke.tool)) {
        invokeError = `tool "${params.invoke.tool}" was not registered by "${manifest.id}"`
      } else {
        const controller = new AbortController()
        try {
          invokeResult = await withTimeout(
            tools.execute(params.invoke.tool, params.invoke.input, controller.signal),
            timeoutMs,
            `invoking "${params.invoke.tool}" exceeded ${timeoutMs}ms`,
            () => controller.abort(),
          )
        } catch (error) {
          invokeError = describeError(error)
        }
      }
    }

    const ok = errors.length === 0 && invokeError === undefined
    return {
      ok,
      buildId: params.buildId,
      id: manifest.id,
      hash: params.hash,
      mount: manifest.mount,
      state,
      registeredTools,
      warnings,
      unresolved,
      ...(params.invoke === undefined || invokeError !== undefined ? {} : { invokeResult }),
      ...(invokeError === undefined ? {} : { invokeError }),
      logs,
      ...(logTruncated ? { logTruncated: true } : {}),
      errors,
    }
  } finally {
    await root.fiber.dispose().catch(() => undefined)
  }
}

/** Importador ESM portable sin APIs de host ni escritura en disco (Deno, Node 24 y Bun). */
const dataUrlImporter: ModuleImporter = (specifier: string) => import(specifier)

function extractComponent(loaded: unknown): Component | undefined {
  if (typeof loaded !== "object" || loaded === null) return undefined
  const mod = loaded as Record<string, unknown>
  const candidate = mod.component ?? mod.default
  if (typeof candidate !== "object" || candidate === null) return undefined
  const record = candidate as Record<string, unknown>
  if (typeof record.apply !== "function") return undefined
  return candidate as Component
}

function fiberStateLabel(state: FiberState): string {
  switch (state) {
    case FiberState.ACTIVE:
      return "active"
    case FiberState.PENDING:
      return "pending"
    case FiberState.LOADING:
      return "loading"
    case FiberState.UNLOADING:
      return "unloading"
    case FiberState.FAILED:
      return "failed"
    case FiberState.DISPOSED:
      return "disposed"
  }
}

/** Servicio `approval` cerrado para dry-run: toda solicitud se deniega sin tocar al usuario. */
function deniedApprovalService(): ApprovalService {
  const denied = Object.freeze({
    outcome: "denied" as const,
    decidedBy: "policy" as const,
    reason: "dry-run (try_extension) does not permit approvals",
  })
  return {
    authorize: () => Promise.resolve(denied),
    request: () => Promise.resolve(denied),
    pending: () => [],
    resolve: () => false,
    scopes: () => [],
    policy: () => () => "deny",
    auto: () => false,
    update: () => undefined,
  }
}

/** Wrapper de `FsService` estrictamente de solo lectura para `try_extension`. */
function readOnlyFsWrapper(fs: FsService): FsService {
  const reject = (op: string): Promise<never> =>
    Promise.reject(
      new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `dry-run (try_extension) does not permit fs.${op}`,
      ),
    )
  return {
    limits: fs.limits,
    writable: false,
    features: { ...fs.features, write: false, dirs: false, move: false, links: false },
    resolve: (path, signal) => fs.resolve(path, signal),
    readTextFile: (path) => fs.readTextFile(path),
    listDirectory: (path) => fs.listDirectory(path),
    stat: (path) => fs.stat(path),
    readBinaryFile: (path) => fs.readBinaryFile(path),
    writeTextFile: () => reject("writeTextFile"),
    editTextFile: () => reject("editTextFile"),
    makeDirectory: () => reject("makeDirectory"),
    removePath: () => reject("removePath"),
    movePath: () => reject("movePath"),
    createSymlink: () => reject("createSymlink"),
    writeBinaryFile: () => reject("writeBinaryFile"),
    applyPatch: () => reject("applyPatch"),
    update: () => {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        "dry-run (try_extension) does not permit fs.update",
      )
    },
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.()
      reject(new HarnessError(HarnessErrorCode.TIMEOUT, message))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function formatLogArg(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const TRY_DESCRIPTION =
  "Dry-run a built extension (by buildId) in a disposable Stroma tree before installing it. " +
  "Never modifies the profile, never prompts for approval (approval always denies), and exposes " +
  "fs strictly read-only. Optionally invokes one registered tool and returns logs, warnings, and errors."

const TRY_SCHEMA = {
  type: "object",
  properties: {
    buildId: {
      type: "string",
      description: "Build identifier returned by build_extension in this session.",
    },
    invoke: {
      type: "object",
      properties: {
        tool: {
          type: "string",
          description: "Name of a tool registered by the extension to test.",
        },
        input: { type: "object", description: "Input object passed to the tool." },
      },
      required: ["tool"],
      additionalProperties: false,
      description: "Optional test invocation of a tool registered by the candidate extension.",
    },
    timeoutMs: {
      type: "integer",
      description:
        `Timeout in ms for mount and invocation (${MIN_TIMEOUT_MS}..${MAX_TIMEOUT_MS}, default ${DEFAULT_TIMEOUT_MS}).`,
    },
  },
  required: ["buildId"],
  additionalProperties: false,
} as const
