/** Configuración persistente de proveedores; no registra rutas ni resuelve credenciales. */
import type { CredentialRef, ModelRef, RoutePreset } from "./contracts.ts"
import type { CredentialFileSystem } from "./credentials.ts"
import { HarnessError } from "./errors.ts"

export const PROVIDER_TEMPLATES = [
  "openai",
  "openrouter",
  "anthropic",
  "google",
  "openai-compatible",
] as const
export type ProviderTemplate = (typeof PROVIDER_TEMPLATES)[number]

/** Error propio del parser; la ruta es estructural y no contiene claves ni valores arbitrarios. */
export class ProviderConfigError extends HarnessError {
  readonly path: string
  readonly reason: string

  constructor(path: string, reason: string) {
    super("invalid_input", `providers.json: ${path}: ${reason}`)
    this.name = "ProviderConfigError"
    this.path = path
    this.reason = reason
  }
}

/** La plantilla aporta el dialecto y endpoint que no se declaren en la ruta. */
export interface ProviderRouteConfig {
  readonly id: string
  readonly template: ProviderTemplate
  readonly dialect?: string
  readonly baseUrl?: string
  readonly credential?: CredentialRef
  readonly headers?: RoutePreset["headers"]
  readonly defaults?: RoutePreset["defaults"]
}

export interface ProviderConfig {
  readonly version: 1
  readonly routes: readonly ProviderRouteConfig[]
  readonly default?: ModelRef
  readonly onboarding?: Readonly<{ version: 1; completedAt: string }>
}

export interface ProviderConfigStore {
  /** Un archivo ausente representa un despliegue sin rutas, no uno corrupto. */
  read(): Promise<ProviderConfig>
  /** Sustituye el documento completo. No ofrece transacciones read-modify-write. */
  write(config: ProviderConfig): Promise<void>
}

export interface FileProviderConfigStoreOptions {
  /** Ruta decidida por el host, incluido el override RORQUAL_PROVIDERS_FILE. */
  readonly path: string
  /** writePrivateFile debe publicar atómicamente y crear el temporal con permiso 0600. */
  readonly fileSystem: Pick<
    CredentialFileSystem,
    "ensureDirectory" | "readTextFile" | "writePrivateFile"
  >
}

/** El host aporta la ruta y el puerto; no se accede al entorno ni al filesystem directamente. */
export function fileProviderConfigStore(
  options: FileProviderConfigStoreOptions,
): ProviderConfigStore {
  const { path, fileSystem } = options
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new TypeError("fileProviderConfigStore requires a non-empty path")
  }
  return {
    async read() {
      const text = await fileSystem.readTextFile(path)
      return text === undefined ? { version: 1, routes: [] } : parseProviderConfig(text, path)
    },
    async write(config) {
      const checked = validateProviderConfig(config, path)
      const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
      if (slash > 0) {
        const parent = slash === 2 && /^[A-Za-z]:/.test(path)
          ? path.slice(0, 3)
          : path.slice(0, slash)
        await fileSystem.ensureDirectory(parent)
      }
      await fileSystem.writePrivateFile(path, `${JSON.stringify(checked, null, 2)}\n`)
    },
  }
}

/** Parseo estricto: un documento inválido nunca se interpreta como configuración vacía. */
export function parseProviderConfig(text: string, _source = "providers.json"): ProviderConfig {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ProviderConfigError("$", "invalid JSON")
  }
  return validateProviderConfig(value)
}

/** Valida estructura y referencias locales; la pertenencia al catálogo se valida tras hidratarlo.
 * `_source` se acepta por compatibilidad, pero no se refleja: puede contener secretos.
 */
export function validateProviderConfig(value: unknown, _source = "providers.json"): ProviderConfig {
  const fail = (path: string, reason: string): never => {
    throw new ProviderConfigError(path, reason)
  }
  const object = (input: unknown, path: string): Record<string, unknown> => {
    if (
      typeof input !== "object" || input === null || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
    ) {
      return fail(path, "must be an object")
    }
    return input as Record<string, unknown>
  }
  const keys = (input: Record<string, unknown>, allowed: readonly string[], path: string) => {
    for (const key of Object.keys(input)) {
      if (!allowed.includes(key)) fail(`${path}[<unknown field>]`, "unknown field")
    }
  }
  const hasControl = (input: string) =>
    [...input].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  const string = (input: unknown, path: string): string => {
    if (typeof input !== "string" || input.trim().length === 0 || hasControl(input)) {
      return fail(path, "must be a non-empty string without control characters")
    }
    return input
  }
  const json = (input: unknown, path: string, seen = new Set<object>()): void => {
    if (input === null || typeof input === "string" || typeof input === "boolean") return
    if (typeof input === "number" && Number.isFinite(input)) return
    if (typeof input !== "object" || input === null || seen.has(input)) {
      return fail(path, "must contain only JSON values")
    }
    seen.add(input)
    if (Array.isArray(input)) {
      for (let i = 0; i < input.length; i++) json(input[i], `${path}[${i}]`, seen)
    } else {
      const record = object(input, path)
      for (const child of Object.values(record)) json(child, `${path}[<key>]`, seen)
    }
    seen.delete(input)
  }
  const root = object(value, "$")
  keys(root, ["version", "routes", "default", "onboarding"], "$")
  if (root.version !== 1) fail("$.version", "must be 1 (unsupported or missing version)")
  if (!Array.isArray(root.routes)) fail("$.routes", "must be an array")
  const ids = new Set<string>()
  for (const [index, entry] of (root.routes as unknown[]).entries()) {
    const p = `$.routes[${index}]`
    const route = object(entry, p)
    if (Object.hasOwn(route, "models")) {
      fail(`${p}.models`, "static models are not allowed; discover the catalog with connect")
    }
    keys(route, ["id", "template", "dialect", "baseUrl", "credential", "headers", "defaults"], p)
    const id = string(route.id, `${p}.id`)
    if (!/^[a-z][a-z0-9-]*$/.test(id)) fail(`${p}.id`, "must match ^[a-z][a-z0-9-]*$")
    if (ids.has(id)) fail(`${p}.id`, "duplicate route id")
    ids.add(id)
    const template = string(route.template, `${p}.template`)
    if (!(PROVIDER_TEMPLATES as readonly string[]).includes(template)) {
      fail(`${p}.template`, "unknown template")
    }
    if (route.dialect !== undefined) string(route.dialect, `${p}.dialect`)
    if (route.baseUrl !== undefined) {
      const address = string(route.baseUrl, `${p}.baseUrl`)
      let url: URL
      try {
        url = new URL(address)
      } catch {
        return fail(`${p}.baseUrl`, "must be an absolute HTTP(S) URL")
      }
      if (
        !/^https?:\/\//i.test(address) || (url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname || url.username || url.password || url.search || url.hash ||
        /\s|\\/.test(address) || /^https?:\/\/[^/?#]*@/i.test(address)
      ) {
        fail(
          `${p}.baseUrl`,
          "must be an absolute HTTP(S) URL without credentials, query or fragment",
        )
      }
    } else if (template === "openai-compatible") {
      fail(`${p}.baseUrl`, "is required for openai-compatible")
    }
    if (route.credential !== undefined) {
      const credential = object(route.credential, `${p}.credential`)
      keys(credential, ["store", "file", "env"], `${p}.credential`)
      if (
        credential.store === undefined && credential.file === undefined &&
        credential.env === undefined
      ) {
        fail(`${p}.credential`, "must contain at least one reference")
      }
      if (credential.store !== undefined) string(credential.store, `${p}.credential.store`)
      if (credential.file !== undefined) {
        const file = object(credential.file, `${p}.credential.file`)
        keys(file, ["path", "key"], `${p}.credential.file`)
        string(file.path, `${p}.credential.file.path`)
        if (file.key !== undefined) string(file.key, `${p}.credential.file.key`)
      }
      if (credential.env !== undefined) {
        if (!Array.isArray(credential.env) || credential.env.length === 0) {
          fail(`${p}.credential.env`, "must be a non-empty array of environment variable names")
        }
        for (const [i, name] of (credential.env as unknown[]).entries()) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(string(name, `${p}.credential.env[${i}]`))) {
            fail(`${p}.credential.env[${i}]`, "must be an environment variable name")
          }
        }
      }
    }
    if (route.headers !== undefined) {
      const headers = object(route.headers, `${p}.headers`)
      for (const [name, header] of Object.entries(headers)) {
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) fail(`${p}.headers`, "invalid header name")
        if (/^(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key)$/i.test(name)) {
          fail(`${p}.headers[<key>]`, "credentials must use a credential reference")
        }
        if (typeof header !== "string" || hasControl(header)) {
          fail(`${p}.headers[<key>]`, "must be a safe string")
        }
      }
    }
    if (route.defaults !== undefined) {
      const defaults = object(route.defaults, `${p}.defaults`)
      keys(defaults, ["params", "body", "timeoutMs"], `${p}.defaults`)
      for (const field of ["params", "body"] as const) {
        if (defaults[field] !== undefined) {
          object(defaults[field], `${p}.defaults.${field}`)
          json(defaults[field], `${p}.defaults.${field}`)
        }
      }
      if (
        defaults.timeoutMs !== undefined &&
        (typeof defaults.timeoutMs !== "number" || !Number.isFinite(defaults.timeoutMs) ||
          defaults.timeoutMs <= 0)
      ) {
        fail(`${p}.defaults.timeoutMs`, "must be a positive finite number")
      }
    }
  }
  if (root.default !== undefined) {
    const selection = object(root.default, "$.default")
    keys(selection, ["provider", "model"], "$.default")
    const provider = string(selection.provider, "$.default.provider")
    string(selection.model, "$.default.model")
    if (!ids.has(provider)) fail("$.default.provider", "must reference a configured route")
  }
  if (root.onboarding !== undefined) {
    const onboarding = object(root.onboarding, "$.onboarding")
    keys(onboarding, ["version", "completedAt"], "$.onboarding")
    if (onboarding.version !== 1) fail("$.onboarding.version", "must be 1")
    const completedAt = string(onboarding.completedAt, "$.onboarding.completedAt")
    if (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(completedAt) ||
      !Number.isFinite(Date.parse(completedAt)) ||
      new Date(completedAt).toISOString().slice(0, 19) !== completedAt.slice(0, 19)
    ) {
      fail("$.onboarding.completedAt", "must be a valid UTC ISO timestamp")
    }
  }
  return value as ProviderConfig
}
