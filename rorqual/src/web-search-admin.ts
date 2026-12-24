/**
 * Administración persistente de búsqueda web del despliegue (`<config>/web-search.json`).
 *
 * Igual que `providerAdmin` (D278), nunca se publica como servicio del árbol de Stroma ni expone
 * secretos en sus proyecciones: las credenciales y la URL de SearXNG viven en
 * `<config>/credentials.json` (`WEB_SEARCH_CREDENTIAL_REFS`, D327), mientras que la preferencia
 * de modo y el respaldo de nivel 2 viven en `<config>/web-search.json`.
 *
 * Precedencia (opción A):
 * 1. `<config>/web-search.json` si existe (`source: "file"`).
 * 2. Variable de entorno `RORQUAL_WEB_SEARCH` si está definida (`source: "env"`).
 * 3. Por defecto: `mode: "auto"`, `providerFallback: true` (`source: "default"`).
 */
import type { CredentialRef, ModelService, WebSearchMode } from "./contracts.ts"
import type { CredentialFileSystem, Credentials, CredentialSource } from "./credentials.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"
import type { WebFetchPort } from "./capabilities/web.ts"
import type { WebSearchBackend, WebSearchResolvedConfig } from "./capabilities/web-search.ts"
import {
  resolveWebSearchBackend,
  searxngSearchBackend,
  WEB_SEARCH_CREDENTIAL_REFS,
  type WebSearchBackendId,
} from "./capabilities/web-search-backends.ts"

/** Modos seleccionables en `<config>/web-search.json`. */
export type WebSearchModePreference =
  | "auto"
  | "brave"
  | "tavily"
  | "searxng"
  | "provider"
  | "none"

/** Esquema persistente de `<config>/web-search.json`. Nunca contiene secretos. */
export interface WebSearchConfig {
  readonly version: 1
  readonly mode: WebSearchModePreference
  readonly providerFallback: boolean
}

/** Puerto de lectura/escritura atómica de `<config>/web-search.json`. */
export interface WebSearchConfigStore {
  read(): Promise<WebSearchConfig | undefined>
  write(config: WebSearchConfig): Promise<void>
  remove(): Promise<void>
}

export interface FileWebSearchConfigStoreOptions {
  readonly path: string
  readonly fileSystem: CredentialFileSystem
}

/** Origen de la preferencia activa. */
export type WebSearchConfigSource = "file" | "env" | "default"

/** Estado proyectado de cada adaptador de nivel 1 (sin exponer API keys). */
export interface WebSearchBackendStatus {
  readonly id: WebSearchBackendId
  readonly label: string
  readonly kind: "api_key" | "url"
  readonly configured: boolean
  readonly source?: CredentialSource
  readonly writable: boolean
  readonly store: string
  readonly env: readonly string[]
  /** Solo para SearXNG: URL base saneada (origen + ruta, sin credenciales ni query). */
  readonly endpoint?: string
}

/** Estado del respaldo nativo de nivel 2 según el modelo predeterminado actual. */
export interface WebSearchProviderFallbackStatus {
  readonly supported: boolean
  readonly provider?: string
  readonly model?: string
  readonly reason: "supported" | "unsupported_model" | "no_default_model"
}

/** Resultado efectivo de la cascada para la próxima sesión. */
export interface WebSearchEffectiveStatus {
  /** `1` = backend propio (`web_search`), `2` = respaldo nativo del proveedor LLM, `0` = inactivo. */
  readonly level: 0 | 1 | 2
  readonly mode: WebSearchMode
  readonly backend?: WebSearchBackendId
  readonly provider?: string
  readonly reason:
    | "backend_configured"
    | "provider_fallback"
    | "unsupported_model"
    | "no_default_model"
    | "no_backend"
    | "disabled"
}

/** Proyección completa que consume la interfaz de administración. */
export interface WebSearchAdminView {
  readonly config: {
    readonly mode: WebSearchModePreference
    readonly providerFallback: boolean
    readonly source: WebSearchConfigSource
    readonly writable: boolean
    readonly envSelector?: string
    readonly envInvalid?: boolean
  }
  readonly backends: readonly WebSearchBackendStatus[]
  readonly providerFallback: WebSearchProviderFallbackStatus
  readonly effective: WebSearchEffectiveStatus
}

/** Resultado de la prueba de conectividad de un backend de nivel 1. */
export interface WebSearchTestResult {
  readonly ok: true
  readonly backend: WebSearchBackendId
  readonly resultCount: number
  readonly latencyMs: number
}

/** Actualización de preferencia de búsqueda web. */
export interface WebSearchConfigUpdate {
  readonly mode: WebSearchModePreference
  readonly providerFallback?: boolean
}

/** Servicio de administración de búsqueda web (fuera del árbol de Stroma). */
export interface WebSearchAdmin {
  status(): Promise<WebSearchAdminView>
  update(input: WebSearchConfigUpdate): Promise<WebSearchAdminView>
  reset(): Promise<WebSearchAdminView>
  saveCredential(id: WebSearchBackendId, value: string): Promise<WebSearchAdminView>
  removeCredential(id: WebSearchBackendId): Promise<WebSearchAdminView>
  testBackend(id: WebSearchBackendId, signal?: AbortSignal): Promise<WebSearchTestResult>
  resolveSession(): Promise<WebSearchResolvedConfig>
}

export interface WebSearchAdminOptions {
  /** Almacén de `<config>/web-search.json`; sin él, los cambios de modo no se persisten. */
  readonly store?: WebSearchConfigStore
  /** Servicio de credenciales del despliegue (`credentials.json` + env). */
  readonly credentials?: Pick<Credentials, "resolve" | "status" | "save" | "remove">
  /** Entorno del proceso (`RORQUAL_WEB_SEARCH` y respaldo si no hay `credentials`). */
  readonly environment?: Readonly<Record<string, string | undefined>>
  /** Servicio de modelos para consultar si el default actual soporta nivel 2. */
  readonly models?: Pick<ModelService, "default" | "resolve">
  /** Puerto de red portable para `testBackend`. Por defecto `fetch` con `redirect: "manual"`. */
  readonly fetch?: WebFetchPort
  /** Plazo de la prueba de conectividad en milisegundos. Por defecto 10 000. */
  readonly testTimeoutMs?: number
  /** Reloj inyectable para medir latencia en pruebas. */
  readonly now?: () => number
}

const VALID_MODES: ReadonlySet<string> = new Set([
  "auto",
  "brave",
  "tavily",
  "searxng",
  "provider",
  "none",
])
const VALID_BACKENDS: ReadonlySet<string> = new Set(["brave", "tavily", "searxng"])
const DEFAULT_TEST_TIMEOUT_MS = 10_000
const TEST_MAX_RESPONSE_BYTES = 512 * 1024
const MAX_CREDENTIAL_CHARS = 2_048
// deno-lint-ignore no-control-regex
const ANY_CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f]/

interface BackendMeta {
  readonly id: WebSearchBackendId
  readonly label: string
  readonly kind: "api_key" | "url"
  readonly ref: CredentialRef
}

const BACKENDS: readonly BackendMeta[] = Object.freeze([
  { id: "brave", label: "Brave Search", kind: "api_key", ref: WEB_SEARCH_CREDENTIAL_REFS.brave },
  { id: "tavily", label: "Tavily", kind: "api_key", ref: WEB_SEARCH_CREDENTIAL_REFS.tavily },
  { id: "searxng", label: "SearXNG", kind: "url", ref: WEB_SEARCH_CREDENTIAL_REFS.searxngUrl },
])

/** Puerto de red por defecto para pruebas de backend: sin seguir redirects. */
const defaultTestFetchPort: WebFetchPort = {
  async fetch(url, init) {
    const response = await fetch(url, {
      method: init.method,
      headers: { ...init.headers },
      redirect: "manual",
      signal: init.signal,
      ...(init.body === undefined ? {} : { body: init.body }),
    })
    return {
      status: response.status,
      statusText: response.statusText,
      url: response.url,
      headers: [...response.headers],
      body: response.body,
    }
  },
}

/** Valida el objeto de `<config>/web-search.json` con esquema cerrado. */
export function validateWebSearchConfig(value: unknown): WebSearchConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "web-search.json must be a JSON object",
    )
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (key !== "version" && key !== "mode" && key !== "providerFallback") {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `web-search.json has an unknown key: "${key}"`,
      )
    }
  }
  if (record.version !== 1) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "web-search.json version must be 1")
  }
  if (typeof record.mode !== "string" || !VALID_MODES.has(record.mode)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "web-search.json mode must be auto, brave, tavily, searxng, provider or none",
    )
  }
  if (typeof record.providerFallback !== "boolean") {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "web-search.json providerFallback must be a boolean",
    )
  }
  return {
    version: 1,
    mode: record.mode as WebSearchModePreference,
    providerFallback: record.providerFallback,
  }
}

/** Parsea y valida el texto de `<config>/web-search.json`. */
export function parseWebSearchConfig(text: string): WebSearchConfig {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "web-search.json is not valid JSON")
  }
  return validateWebSearchConfig(parsed)
}

/** Almacén de `<config>/web-search.json` con escritura atómica (`0600`). */
export function fileWebSearchConfigStore(
  options: FileWebSearchConfigStoreOptions,
): WebSearchConfigStore {
  const { path, fileSystem } = options
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new TypeError("fileWebSearchConfigStore requires a non-empty path")
  }
  return {
    async read() {
      const text = await fileSystem.readTextFile(path)
      return text === undefined ? undefined : parseWebSearchConfig(text)
    },
    async write(config) {
      const checked = validateWebSearchConfig(config)
      const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
      if (slash > 0) {
        const parent = slash === 2 && /^[A-Za-z]:/.test(path)
          ? path.slice(0, 3)
          : path.slice(0, slash)
        await fileSystem.ensureDirectory(parent)
      }
      await fileSystem.writePrivateFile(path, `${JSON.stringify(checked, null, 2)}\n`)
    },
    async remove() {
      await fileSystem.remove(path)
    },
  }
}

/** Construye el administrador de búsqueda web del despliegue. */
export function webSearchAdmin(options: WebSearchAdminOptions = {}): WebSearchAdmin {
  const environment = options.environment ?? {}
  const testFetch = options.fetch ?? defaultTestFetchPort
  const testTimeoutMs = options.testTimeoutMs ?? DEFAULT_TEST_TIMEOUT_MS
  if (!Number.isSafeInteger(testTimeoutMs) || testTimeoutMs < 1) {
    throw new RangeError("testTimeoutMs must be a positive integer")
  }
  const now = options.now ?? (() => Date.now())
  let queue: Promise<unknown> = Promise.resolve()

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  const readEnvSelector = (): {
    readonly raw?: string
    readonly parsed?: WebSearchBackendId | "none"
    readonly invalid?: boolean
  } => {
    const raw = environment.RORQUAL_WEB_SEARCH?.trim().toLowerCase()
    if (raw === undefined || raw.length === 0) return {}
    if (raw === "brave" || raw === "tavily" || raw === "searxng" || raw === "none") {
      return { raw, parsed: raw }
    }
    return { raw, invalid: true }
  }

  const readPreference = async (
    strictEnv: boolean,
  ): Promise<{
    readonly mode: WebSearchModePreference
    readonly providerFallback: boolean
    readonly source: WebSearchConfigSource
    readonly envSelector?: string
    readonly envInvalid?: boolean
  }> => {
    const env = readEnvSelector()
    const saved = options.store === undefined ? undefined : await options.store.read()
    if (saved !== undefined) {
      return {
        mode: saved.mode,
        providerFallback: saved.providerFallback,
        source: "file",
        ...(env.raw === undefined ? {} : { envSelector: env.raw }),
        ...(env.invalid === true ? { envInvalid: true } : {}),
      }
    }
    if (env.invalid === true) {
      if (strictEnv) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          `unknown web search backend "${env.raw}": expected brave, tavily, searxng or none`,
        )
      }
      return {
        mode: "auto",
        providerFallback: true,
        source: "default",
        envSelector: env.raw,
        envInvalid: true,
      }
    }
    if (env.parsed !== undefined) {
      return {
        // D327: `RORQUAL_WEB_SEARCH=none` deshabilita el nivel 1 para dejar paso al nivel 2.
        mode: env.parsed === "none" ? "provider" : env.parsed,
        providerFallback: true,
        source: "env",
        envSelector: env.raw,
      }
    }
    return {
      mode: "auto",
      providerFallback: true,
      source: "default",
    }
  }

  const resolveForPreference = async (
    mode: WebSearchModePreference,
    providerFallback: boolean,
  ): Promise<WebSearchResolvedConfig> => {
    if (mode === "none") {
      return { backend: undefined, providerFallback: false }
    }
    if (mode === "provider") {
      return { backend: undefined, providerFallback: true }
    }
    const preferred = mode === "auto" ? undefined : mode
    const backend = await resolveWebSearchBackend({
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      environment: {
        ...environment,
        // Ya resolvimos la preferencia arriba (opción A: archivo → env → default).
        RORQUAL_WEB_SEARCH: undefined,
      },
      ...(preferred === undefined ? {} : { preferred }),
    })
    return {
      ...(backend === undefined ? {} : { backend }),
      providerFallback,
    }
  }

  const inspectProviderFallback = (): WebSearchProviderFallbackStatus => {
    const ref = options.models?.default
    if (ref === undefined) {
      return { supported: false, reason: "no_default_model" }
    }
    try {
      const resolved = options.models!.resolve(ref)
      if (resolved.llm.capabilities?.webSearch === true) {
        return {
          supported: true,
          provider: ref.provider,
          model: ref.model,
          reason: "supported",
        }
      }
      return {
        supported: false,
        provider: ref.provider,
        model: ref.model,
        reason: "unsupported_model",
      }
    } catch {
      return {
        supported: false,
        provider: ref.provider,
        model: ref.model,
        reason: "unsupported_model",
      }
    }
  }

  const readBackendStatus = async (meta: BackendMeta): Promise<WebSearchBackendStatus> => {
    let configured = false
    let source: CredentialSource | undefined
    let writable = false
    if (options.credentials !== undefined) {
      const info = await options.credentials.status(meta.ref)
      configured = info.configured
      source = info.source
      writable = info.writable
    } else {
      for (const envName of meta.ref.env ?? []) {
        const value = environment[envName]?.trim()
        if (value !== undefined && value.length > 0) {
          configured = true
          source = "env"
          break
        }
      }
    }
    let endpoint: string | undefined
    if (meta.id === "searxng" && configured) {
      const rawUrl = options.credentials !== undefined
        ? await options.credentials.resolve(meta.ref)
        : environment.SEARXNG_URL?.trim()
      if (rawUrl !== undefined) endpoint = displayEndpoint(rawUrl)
    }
    return {
      id: meta.id,
      label: meta.label,
      kind: meta.kind,
      configured,
      ...(source === undefined ? {} : { source }),
      writable,
      store: meta.ref.store!,
      env: meta.ref.env ?? [],
      ...(endpoint === undefined ? {} : { endpoint }),
    }
  }

  const buildStatus = async (): Promise<WebSearchAdminView> => {
    const pref = await readPreference(false)
    const backends = await Promise.all(BACKENDS.map((meta) => readBackendStatus(meta)))
    const providerFallback = inspectProviderFallback()
    let resolved: WebSearchResolvedConfig
    try {
      resolved = await resolveForPreference(pref.mode, pref.providerFallback)
    } catch {
      resolved = { backend: undefined, providerFallback: pref.providerFallback }
    }
    const effective = computeEffective(pref.mode, resolved, providerFallback)
    return {
      config: {
        mode: pref.mode,
        providerFallback: pref.providerFallback,
        source: pref.source,
        writable: options.store !== undefined,
        ...(pref.envSelector === undefined ? {} : { envSelector: pref.envSelector }),
        ...(pref.envInvalid === true ? { envInvalid: true } : {}),
      },
      backends,
      providerFallback,
      effective,
    }
  }

  return {
    status: () => buildStatus(),

    update: (input) =>
      serialize(async () => {
        if (options.store === undefined) {
          throw new HarnessError(
            HarnessErrorCode.NOT_IMPLEMENTED,
            "Web search configuration requires a home directory",
          )
        }
        if (typeof input !== "object" || input === null || Array.isArray(input)) {
          throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "Invalid web search configuration")
        }
        if (typeof input.mode !== "string" || !VALID_MODES.has(input.mode)) {
          throw new HarnessError(
            HarnessErrorCode.INVALID_INPUT,
            "mode must be auto, brave, tavily, searxng, provider or none",
          )
        }
        const current = await readPreference(false)
        const nextFallback = input.mode === "none"
          ? false
          : input.mode === "provider"
          ? true
          : (input.providerFallback ?? current.providerFallback)
        if (typeof nextFallback !== "boolean") {
          throw new HarnessError(
            HarnessErrorCode.INVALID_INPUT,
            "providerFallback must be a boolean",
          )
        }
        await options.store.write({
          version: 1,
          mode: input.mode,
          providerFallback: nextFallback,
        })
        return await buildStatus()
      }),

    reset: () =>
      serialize(async () => {
        if (options.store === undefined) {
          throw new HarnessError(
            HarnessErrorCode.NOT_IMPLEMENTED,
            "Web search configuration requires a home directory",
          )
        }
        await options.store.remove()
        return await buildStatus()
      }),

    saveCredential: (id, value) =>
      serialize(async () => {
        const meta = findBackendMeta(id)
        if (options.credentials === undefined) {
          throw new HarnessError(
            HarnessErrorCode.NOT_IMPLEMENTED,
            "This deployment has no credential store",
          )
        }
        const normalized = validateCredentialValue(meta, value)
        await options.credentials.save(meta.ref.store!, normalized)
        return await buildStatus()
      }),

    removeCredential: (id) =>
      serialize(async () => {
        const meta = findBackendMeta(id)
        if (options.credentials === undefined) {
          throw new HarnessError(
            HarnessErrorCode.NOT_IMPLEMENTED,
            "This deployment has no credential store",
          )
        }
        await options.credentials.remove(meta.ref.store!)
        return await buildStatus()
      }),

    async testBackend(id, signal): Promise<WebSearchTestResult> {
      const meta = findBackendMeta(id)
      const backend = await resolveWebSearchBackend({
        ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
        environment: { ...environment, RORQUAL_WEB_SEARCH: undefined },
        preferred: meta.id,
      })
      if (backend === undefined) {
        throw new HarnessError(
          HarnessErrorCode.MISSING_CREDENTIAL,
          `Web search (${meta.id}) is not configured`,
        )
      }
      return await runBackendTest(backend, meta.id, testFetch, testTimeoutMs, now, signal)
    },

    async resolveSession(): Promise<WebSearchResolvedConfig> {
      const pref = await readPreference(true)
      return await resolveForPreference(pref.mode, pref.providerFallback)
    },
  }
}

function findBackendMeta(id: unknown): BackendMeta {
  if (typeof id !== "string" || !VALID_BACKENDS.has(id)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "Unknown web search backend: expected brave, tavily or searxng",
    )
  }
  return BACKENDS.find((entry) => entry.id === id)!
}

function validateCredentialValue(meta: BackendMeta, raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "Credential value must be a string")
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_CREDENTIAL_CHARS) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "Credential value must be non-empty and within length limits",
    )
  }
  if (ANY_CONTROL_CHAR.test(trimmed)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "Credential value must not contain control characters",
    )
  }
  if (meta.id === "searxng") {
    try {
      // Reutiliza la validación estricta del adaptador (http/https, sin credenciales embebidas).
      searxngSearchBackend({ baseUrl: trimmed })
    } catch {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "SearXNG URL must be a valid http(s) URL without embedded credentials",
      )
    }
    const url = new URL(trimmed)
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
  }
  return trimmed
}

function displayEndpoint(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
    if (url.username !== "" || url.password !== "") return undefined
    const path = url.pathname.replace(/\/+$/, "")
    return `${url.origin}${path}`
  } catch {
    return undefined
  }
}

function computeEffective(
  preference: WebSearchModePreference,
  resolved: WebSearchResolvedConfig,
  providerFallback: WebSearchProviderFallbackStatus,
): WebSearchEffectiveStatus {
  if (resolved.backend !== undefined) {
    return {
      level: 1,
      mode: "backend",
      backend: resolved.backend.name as WebSearchBackendId,
      reason: "backend_configured",
    }
  }
  if (resolved.providerFallback === true) {
    if (providerFallback.supported) {
      return {
        level: 2,
        mode: "provider",
        ...(providerFallback.provider === undefined ? {} : { provider: providerFallback.provider }),
        reason: "provider_fallback",
      }
    }
    return {
      level: 0,
      mode: "provider",
      reason: providerFallback.reason === "no_default_model"
        ? "no_default_model"
        : "unsupported_model",
    }
  }
  return {
    level: 0,
    mode: "none",
    reason: preference === "none" ? "disabled" : "no_backend",
  }
}

async function runBackendTest(
  backend: WebSearchBackend,
  id: WebSearchBackendId,
  port: WebFetchPort,
  timeoutMs: number,
  now: () => number,
  signal: AbortSignal | undefined,
): Promise<WebSearchTestResult> {
  signal?.throwIfAborted()
  const controller = new AbortController()
  let timedOut = false
  const forward = () => controller.abort(signal?.reason)
  signal?.addEventListener("abort", forward, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const started = now()
  try {
    const items = await backend.search({
      query: "rorqual",
      maxResults: 1,
      maxResponseBytes: TEST_MAX_RESPONSE_BYTES,
      fetch: port,
      signal: controller.signal,
    })
    signal?.throwIfAborted()
    if (timedOut) {
      throw new HarnessError(HarnessErrorCode.TIMEOUT, `Web search (${id}) test timed out`)
    }
    return {
      ok: true,
      backend: id,
      resultCount: items.length,
      latencyMs: Math.max(0, Math.round(now() - started)),
    }
  } catch (error) {
    signal?.throwIfAborted()
    if (timedOut) {
      throw new HarnessError(HarnessErrorCode.TIMEOUT, `Web search (${id}) test timed out`)
    }
    if (error instanceof HarnessError) throw error
    if (error instanceof Error && error.name === "AbortError") {
      throw new HarnessError(HarnessErrorCode.TIMEOUT, `Web search (${id}) test aborted`)
    }
    throw new HarnessError(HarnessErrorCode.NOT_FOUND, `Web search (${id}) test failed`)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", forward)
  }
}
