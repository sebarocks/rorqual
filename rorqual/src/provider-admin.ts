/** Administración de proveedores del despliegue. No se publica como servicio del árbol. */
import type {
  LlmCache,
  ModelInfo,
  ModelRef,
  ModelService,
  ProviderContribution,
  RoutePreset,
} from "./contracts.ts"
import type { Credentials, CredentialSource } from "./credentials.ts"
import { HarnessError } from "./errors.ts"
import { ProviderConfigError, validateProviderConfig } from "./provider-config.ts"
import type { ProviderConfig, ProviderRouteConfig } from "./provider-config.ts"

/** Una plantilla es metadata y una fábrica, nunca una ruta montada. */
/** Cuerpo de un error HTTP del proveedor, para diagnóstico en la salida del host. */
export interface ProviderResponseError {
  readonly status: number
  readonly body: string
}

/** Observador de errores del proveedor; el cuerpo nunca se publica en la proyección. */
export type ProviderErrorObserver = (info: ProviderResponseError) => void

export interface ProviderAdminTemplate {
  readonly id: ProviderRouteConfig["template"]
  readonly dialect: string
  readonly baseUrl?: string
  readonly credentialStore?: string
  readonly credentialEnv: readonly string[]
  readonly baseUrlEnv?: string
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution
}

export interface ProviderAdminTemplateInfo {
  readonly id: string
  readonly dialect: string
  /** Solo el origen, sin usuario, contraseña, ruta, consulta ni fragmento. */
  readonly baseUrl?: string
  readonly credentialStore?: string
  readonly credentialEnv?: readonly string[]
}

export type ProviderReadiness =
  | "ready"
  | "missing_credential"
  | "no_endpoint"
  | "no_catalog"
  | "connect_failed"
  | "unknown"

export interface ProviderAdminRoute {
  readonly id: string
  readonly template: string
  readonly dialect: string
  readonly baseUrl?: string
  readonly credential: {
    readonly required: boolean
    readonly configured: boolean
    readonly source?: CredentialSource
    readonly writable: boolean
    readonly store?: string
    readonly env?: readonly string[]
  }
  readonly readiness: { readonly state: ProviderReadiness; readonly issues: readonly string[] }
  readonly source: "pinned" | "connected" | "deployment" | "none"
  readonly models: readonly ModelInfo[]
  readonly default?: ModelRef
  readonly connect?: { readonly error: string }
}

export interface ProviderAdminView {
  readonly routes: readonly ProviderAdminRoute[]
  readonly templates: readonly ProviderAdminTemplateInfo[]
  readonly default?: ModelRef
  readonly onboarding?: { readonly version: 1; readonly completedAt: string }
}

export interface ProviderDetection {
  readonly template: ProviderRouteConfig["template"]
  readonly credentialEnv: string
  readonly baseUrl?: string
  readonly configured: boolean
}

export interface ProviderAutoDetectReport {
  readonly detected: readonly ProviderDetection[]
  readonly created: readonly ProviderAdminRoute[]
  readonly existing: readonly string[]
  readonly failed: readonly { readonly template: string; readonly error: string }[]
}

export interface ProviderAdminModels {
  readonly models: Pick<ModelService, "providers" | "connect">
  replace(input: {
    readonly providers: readonly ProviderContribution[]
    readonly default?: ModelRef
    readonly invalidate?: readonly string[]
  }): Promise<void>
  hydrate(): Promise<void>
}

export interface ProviderAdminOptions {
  /** write debe ser atómico; todas las operaciones de esta instancia se serializan. */
  readonly store: { read(): Promise<ProviderConfig>; write(config: ProviderConfig): Promise<void> }
  readonly templates: readonly ProviderAdminTemplate[]
  /** Contribuciones de dialectos sin rutas ni catálogo, preservadas en cada reemplazo. */
  readonly providers?: readonly ProviderContribution[]
  readonly models: ProviderAdminModels
  /** El host inyecta la caché con raíz <home>; sin ella el error solo vive en memoria. */
  readonly cache?: LlmCache
  readonly credentials?: Pick<Credentials, "status" | "save" | "remove">
  readonly environment?: Readonly<Record<string, string | undefined>>
  readonly now?: () => Date
  /** Diagnóstico de los conectores; el cuerpo del error no sale de la salida del host. */
  readonly onResponseError?: ProviderErrorObserver
}

/** null elimina un override o una referencia opcional del archivo persistente. */
export type ProviderRoutePatch =
  & Partial<Pick<ProviderRouteConfig, "template">>
  & {
    readonly dialect?: string | null
    readonly baseUrl?: string | null
    readonly credential?: ProviderRouteConfig["credential"] | null
    readonly headers?: ProviderRouteConfig["headers"] | null
    readonly defaults?: ProviderRouteConfig["defaults"] | null
  }

export interface ProviderMutationOptions {
  /** Se conecta por defecto; false permite preparar una ruta para conectarla después. */
  readonly connect?: boolean
}
export interface ProviderCreateOptions extends ProviderMutationOptions {
  /** Nombre declarado por la plantilla, no el valor de la credencial. */
  readonly importEnv?: string
}
export interface ProviderAdmin {
  list(): Promise<ProviderAdminView>
  detect(): Promise<readonly ProviderDetection[]>
  autoDetect(): Promise<ProviderAutoDetectReport>
  create(route: ProviderRouteConfig, options?: ProviderCreateOptions): Promise<ProviderAdminRoute>
  update(
    id: string,
    patch: ProviderRoutePatch,
    options?: ProviderMutationOptions,
  ): Promise<ProviderAdminRoute>
  remove(id: string): Promise<void>
  connect(id: string): Promise<ProviderAdminRoute>
  setDefault(ref: ModelRef | undefined): Promise<void>
  login(id: string, secret: string): Promise<ProviderAdminRoute>
  logout(id: string): Promise<ProviderAdminRoute>
  complete(): Promise<void>
}

function invalid(message: string): never {
  throw new HarnessError("invalid_input", message)
}

/** No proyectar rutas ni información de autenticación embebida en una URL. */
function origin(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
    return url.origin
  } catch {
    return undefined
  }
}

/**
 * Los puertos pueden lanzar cuerpos HTTP, headers o el secreto mismo: no se copia ningún mensaje
 * externo. La escritura de configuración y credenciales debe ser atómica en sus respectivos puertos.
 * La cola protege lecturas y mutaciones concurrentes de esta instancia, incluso tras un rechazo.
 */
export function providerAdmin(options: ProviderAdminOptions): ProviderAdmin {
  const templates = new Map(options.templates.map((template) => [template.id, template]))
  if (templates.size !== options.templates.length) invalid("duplicate provider template")
  if (
    options.providers?.some((provider) => provider.routes?.length || provider.catalog !== undefined)
  ) {
    invalid("static provider contributions must contain dialects only")
  }
  const environment = options.environment ?? {}
  const failures = new Map<string, string>()
  const failureMessage = "Provider connection failed"
  const failureKey = (id: string) => `${id}/connect-error.json`
  async function loadFailures(config: ProviderConfig): Promise<void> {
    if (options.cache === undefined) return
    for (const route of config.routes) {
      let bytes: Uint8Array | undefined
      try {
        bytes = await options.cache.read("providers", failureKey(route.id))
      } catch {
        throw new Error("Unable to read provider connection status")
      }
      if (bytes === undefined) continue
      try {
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
        if (
          typeof value === "object" && value !== null && !Array.isArray(value) &&
          Object.keys(value).length === 2 &&
          (value as Record<string, unknown>).version === 1 &&
          (value as Record<string, unknown>).state === "connect_failed"
        ) failures.set(route.id, failureMessage)
      } catch {
        // Datos corruptos no deben impedir el arranque ni reflejarse en la vista.
      }
    }
  }
  async function clearFailure(id: string): Promise<void> {
    if (options.cache !== undefined) {
      try {
        await options.cache.remove("providers", failureKey(id))
      } catch {
        throw new Error("Unable to clear provider connection status")
      }
    }
    failures.delete(id)
  }
  async function recordFailure(id: string): Promise<void> {
    failures.set(id, failureMessage)
    if (options.cache !== undefined) {
      try {
        await options.cache.write(
          "providers",
          failureKey(id),
          new TextEncoder().encode(JSON.stringify({ version: 1, state: "connect_failed" })),
        )
      } catch {
        throw new Error("Unable to save provider connection status")
      }
    }
  }
  let current: ProviderConfig | undefined
  let tail: Promise<void> = Promise.resolve()
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn)
    tail = result.then(() => undefined, () => undefined)
    return result
  }
  function templateFor(route: ProviderRouteConfig): ProviderAdminTemplate {
    const template = templates.get(route.template)
    if (template === undefined) invalid("unknown provider template")
    return template
  }
  function preset(route: ProviderRouteConfig): RoutePreset {
    const template = templateFor(route)
    return {
      id: route.id,
      dialect: route.dialect ?? template.dialect,
      ...((route.baseUrl ?? template.baseUrl) === undefined
        ? {}
        : { baseUrl: route.baseUrl ?? template.baseUrl }),
      ...(route.credential === undefined ? {} : { credential: route.credential }),
      ...(route.headers === undefined ? {} : { headers: route.headers }),
      ...(route.defaults === undefined ? {} : { defaults: route.defaults }),
    }
  }
  function contributions(config: ProviderConfig): readonly ProviderContribution[] {
    return [
      ...(options.providers ?? []),
      ...config.routes.map((route) => {
        const contribution = templateFor(route).contribution(
          preset(route),
          options.onResponseError === undefined
            ? undefined
            : { onResponseError: options.onResponseError },
        )
        // La tabla pineada no es un catálogo elegible.
        return {
          ...contribution,
          catalog: { ...contribution.catalog, entries: [] },
        }
      }),
    ]
  }
  async function apply(config: ProviderConfig, invalidate: readonly string[] = []): Promise<void> {
    try {
      await options.models.replace({
        providers: contributions(config),
        default: config.default,
        invalidate,
      })
      await options.models.hydrate()
    } catch {
      current = undefined
      throw new Error("Unable to apply provider configuration")
    }
  }
  async function init(): Promise<ProviderConfig> {
    if (current !== undefined) return current
    let config: ProviderConfig
    try {
      config = structuredClone(validateProviderConfig(await options.store.read()))
    } catch (error) {
      if (error instanceof ProviderConfigError) throw error
      throw new Error("Unable to read or validate provider configuration")
    }
    await loadFailures(config)
    await apply(config)
    current = config
    return config
  }
  async function persist(
    config: ProviderConfig,
    invalidate: readonly string[] = [],
  ): Promise<void> {
    try {
      validateProviderConfig(config)
      // Comprueba también que existan las plantillas antes de modificar el archivo.
      for (const route of config.routes) templateFor(route)
    } catch (error) {
      if (error instanceof ProviderConfigError) throw error
      invalid("invalid provider configuration")
    }
    const copy = structuredClone(config)
    try {
      await options.store.write(structuredClone(copy))
    } catch {
      throw new Error("Unable to save provider configuration")
    }
    current = undefined
    for (const id of invalidate) await clearFailure(id)
    await apply(copy, invalidate)
    current = copy
  }
  function routeOf(config: ProviderConfig, id: string): ProviderRouteConfig {
    const route = config.routes.find((item) => item.id === id)
    if (route === undefined) invalid("provider route not found")
    return route
  }
  async function project(
    config: ProviderConfig,
    route: ProviderRouteConfig,
  ): Promise<ProviderAdminRoute> {
    const resolved = preset(route)
    const ref = route.credential
    let status: Awaited<ReturnType<Credentials["status"]>> | undefined
    if (options.credentials !== undefined && ref !== undefined) {
      try {
        status = await options.credentials.status(ref)
      } catch {
        // Un fallo del puerto no puede convertirse en una credencial ausente confirmada.
      }
    }
    let info: ReturnType<ModelService["providers"]>[number] | undefined
    try {
      info = options.models.models.providers().find((item) => item.route === route.id)
    } catch {
      throw new Error("Unable to read provider catalog")
    }
    const error = failures.get(route.id)
    // Una tabla estática no es un catálogo descubierto.
    const models = info?.source === "connected" ? info.models : []
    let state: ProviderReadiness
    if (resolved.baseUrl === undefined || origin(resolved.baseUrl) === undefined) {
      state = "no_endpoint"
    } else if (ref !== undefined && status === undefined) state = "unknown"
    else if (ref !== undefined && !status?.configured) state = "missing_credential"
    else if (error !== undefined) state = "connect_failed"
    else if (models.length === 0) state = "no_catalog"
    else state = "ready"
    const url = origin(resolved.baseUrl)
    return {
      id: route.id,
      template: route.template,
      dialect: resolved.dialect,
      ...(url === undefined ? {} : { baseUrl: url }),
      credential: {
        required: ref !== undefined,
        configured: ref === undefined || status?.configured === true,
        writable: status?.writable ?? false,
        ...(status?.source === undefined ? {} : { source: status.source }),
        ...(ref?.store === undefined ? {} : { store: ref.store }),
        ...(ref?.env === undefined ? {} : { env: [...ref.env] }),
      },
      readiness: { state, issues: state === "ready" ? [] : [state] },
      source: info?.source ?? "none",
      models: structuredClone(models),
      ...(config.default?.provider === route.id ? { default: { ...config.default } } : {}),
      ...(error === undefined ? {} : { connect: { error } }),
    }
  }
  async function view(config: ProviderConfig): Promise<ProviderAdminView> {
    return {
      routes: await Promise.all(config.routes.map((route) => project(config, route))),
      templates: options.templates.map((template) => ({
        id: template.id,
        dialect: template.dialect,
        ...(origin(template.baseUrl) === undefined ? {} : { baseUrl: origin(template.baseUrl) }),
        ...(template.credentialStore === undefined
          ? {}
          : { credentialStore: template.credentialStore }),
        credentialEnv: [...template.credentialEnv],
      })),
      ...(config.default === undefined ? {} : { default: { ...config.default } }),
      ...(config.onboarding === undefined ? {} : { onboarding: { ...config.onboarding } }),
    }
  }
  function detect(config: ProviderConfig): ProviderDetection[] {
    return options.templates.flatMap((template) => {
      const name = template.credentialEnv.find((key) => environment[key]?.trim())
      if (name === undefined) return []
      const url = origin(
        (template.baseUrlEnv && environment[template.baseUrlEnv]) || template.baseUrl,
      )
      return [{
        template: template.id,
        credentialEnv: name,
        ...(url === undefined ? {} : { baseUrl: url }),
        configured: config.routes.some((route) => route.template === template.id),
      }]
    })
  }
  async function connect(config: ProviderConfig, id: string): Promise<ProviderAdminRoute> {
    const route = routeOf(config, id)
    const before = await project(config, route)
    if (
      before.readiness.state === "no_endpoint" || before.readiness.state === "missing_credential" ||
      before.readiness.state === "unknown"
    ) return before
    try {
      if (options.models.models.connect === undefined) throw new Error()
      await options.models.models.connect(id)
    } catch {
      await recordFailure(id)
      return await project(config, route)
    }
    await clearFailure(id)
    return await project(config, route)
  }
  async function create(
    route: ProviderRouteConfig,
    settings: ProviderCreateOptions = {},
  ): Promise<ProviderAdminRoute> {
    const config = await init()
    if (config.routes.some((item) => item.id === route.id)) invalid("provider route already exists")
    const template = templateFor(route)
    let next = route
    if (settings.importEnv !== undefined) {
      if (!template.credentialEnv.includes(settings.importEnv)) {
        invalid("environment variable is not declared by template")
      }
      const secret = environment[settings.importEnv]
      if (!secret?.trim()) invalid("detected credential is unavailable")
      if (options.credentials === undefined) invalid("credential store is unavailable")
      const store = route.id
      next = {
        ...route,
        ...(route.baseUrl === undefined && template.baseUrlEnv &&
            environment[template.baseUrlEnv]?.trim()
          ? { baseUrl: environment[template.baseUrlEnv] }
          : {}),
        credential: { store },
      }
      // Validar antes de guardar el secreto; nunca escribirlo en providers.json.
      try {
        validateProviderConfig({ ...config, routes: [...config.routes, next] })
      } catch (error) {
        if (error instanceof ProviderConfigError) throw error
        invalid("invalid provider configuration")
      }
      try {
        await options.credentials.save(store, secret)
      } catch {
        throw new Error("Unable to save credential")
      }
    }
    const updated = { ...config, routes: [...config.routes, next] }
    await persist(updated, [route.id])
    return settings.connect === false
      ? await project(updated, next)
      : await connect(updated, route.id)
  }
  return {
    list: () => serial(async () => await view(await init())),
    detect: () => serial(async () => detect(await init())),
    autoDetect: () =>
      serial(async () => {
        const detected = detect(await init())
        const created: ProviderAdminRoute[] = []
        const existing: string[] = []
        const failed: { template: string; error: string }[] = []
        for (const candidate of detected) {
          if (candidate.configured) {
            existing.push(candidate.template)
            continue
          }
          try {
            const result = await create({ id: candidate.template, template: candidate.template }, {
              importEnv: candidate.credentialEnv,
            })
            created.push(result)
            if (result.readiness.state !== "ready") {
              failed.push({ template: candidate.template, error: result.readiness.state })
            }
          } catch {
            failed.push({ template: candidate.template, error: "Unable to create provider" })
          }
        }
        return { detected, created, existing, failed }
      }),
    create: (route, settings) => serial(() => create(route, settings)),
    update: (id, patch, settings = {}) =>
      serial(async () => {
        const config = await init()
        const old = routeOf(config, id)
        const mutable: Record<string, unknown> = { ...old, id }
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) delete mutable[key]
          else mutable[key] = value
        }
        const next = mutable as unknown as ProviderRouteConfig
        const updated = {
          ...config,
          routes: config.routes.map((route) => route.id === id ? next : route),
        }
        await persist(updated, [id])
        return settings.connect === false
          ? await project(updated, next)
          : await connect(updated, id)
      }),
    remove: (id) =>
      serial(async () => {
        const config = await init()
        routeOf(config, id)
        await persist({
          ...config,
          routes: config.routes.filter((route) => route.id !== id),
          ...(config.default?.provider === id ? { default: undefined } : {}),
        }, [id])
      }),
    connect: (id) => serial(async () => await connect(await init(), id)),
    setDefault: (ref) =>
      serial(async () => {
        const config = await init()
        if (ref !== undefined) {
          const route = await project(config, routeOf(config, ref.provider))
          if (
            route.readiness.state !== "ready" ||
            !route.models.some((model) =>
              model.ref.provider === ref.provider && model.ref.model === ref.model
            )
          ) invalid("default must identify a ready discovered model")
        }
        await persist({ ...config, default: ref === undefined ? undefined : { ...ref } })
      }),
    login: (id, secret) =>
      serial(async () => {
        const config = await init()
        const route = routeOf(config, id)
        if (options.credentials === undefined || route.credential?.store === undefined) {
          invalid("route has no writable store credential")
        }
        if (!secret.trim()) invalid("credential cannot be empty")
        try {
          await options.credentials.save(route.credential.store, secret)
        } catch {
          throw new Error("Unable to save credential")
        }
        return await project(config, route)
      }),
    logout: (id) =>
      serial(async () => {
        const config = await init()
        const route = routeOf(config, id)
        if (options.credentials === undefined || route.credential?.store === undefined) {
          invalid("route has no writable store credential")
        }
        try {
          await options.credentials.remove(route.credential.store)
        } catch {
          throw new Error("Unable to remove credential")
        }
        return await project(config, route)
      }),
    complete: () =>
      serial(async () => {
        const config = await init()
        await persist({
          ...config,
          onboarding: {
            version: 1,
            completedAt: (options.now ?? (() => new Date()))().toISOString(),
          },
        })
      }),
  }
}
