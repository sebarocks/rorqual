/** Construcción compartida del despliegue de proveedores de los tres hosts. */
import {
  type CredentialFileSystem,
  type Credentials,
  fileProviderConfigStore,
  type LlmCache,
  type LlmTransport,
  managedModelService,
  type ModelService,
  type ProviderAdmin,
  providerAdmin,
  type ProviderConfig,
} from "@rorqual/harness"
import { openAiCompatibleTemplate, openAiDialects, openAiTemplate } from "./openai/mod.ts"
import { openRouterDialects, openRouterTemplate } from "./openrouter/mod.ts"
import { anthropicDialects, anthropicTemplate } from "./anthropic/mod.ts"
import { googleDialects, googleTemplate } from "./google/mod.ts"

export const PROVIDER_PREFLIGHT_MESSAGE =
  "no hay un modelo por defecto utilizable: configura un proveedor con `rorqual config` " +
  "(o inicia la web con `web-basic`/`web-a2ui`), o pasa `--provider` y `--model`."

/**
 * El cuerpo de un 400 o 500 lo explica el proveedor; va a la salida del host y nunca al cliente.
 * Se recorta para no volcar una página de error entera en el terminal.
 */
function logResponseError(info: { readonly status: number; readonly body: string }): void {
  const body = info.body.length > 8_000 ? `${info.body.slice(0, 8_000)}…` : info.body
  console.error(`llm: HTTP ${info.status} ${body}`)
}

/** Lo que el despliegue entrega al arnés: el servicio de modelos y su administración. */
export interface ProviderDeployment {
  readonly models: ModelService
  readonly admin: ProviderAdmin
}

/** El host conserva los puertos y la administración fuera del árbol de sesión. */
export function providerDeployment(options: {
  readonly home?: string
  readonly environment: Readonly<Record<string, string | undefined>>
  readonly fileSystem: CredentialFileSystem
  readonly credentials: Credentials
  readonly transport: LlmTransport
  readonly cache?: LlmCache
}): ProviderDeployment {
  const templates = [
    openAiTemplate,
    openRouterTemplate,
    anthropicTemplate,
    googleTemplate,
    openAiCompatibleTemplate,
  ]
  const dialects = [
    openAiDialects({ onResponseError: logResponseError }),
    openRouterDialects({ onResponseError: logResponseError }),
    anthropicDialects({ onResponseError: logResponseError }),
    googleDialects({ onResponseError: logResponseError }),
  ]
  const providerCache = options.cache === undefined
    ? undefined
    : migrateProviderCache(options.cache)
  const models = managedModelService({
    providers: dialects,
    transport: options.transport,
    cache: providerCache,
    missing: PROVIDER_PREFLIGHT_MESSAGE,
  })
  const explicit = options.environment.RORQUAL_PROVIDERS_FILE?.trim()
  const path = explicit ||
    (options.home === undefined ? undefined : `${options.home}/providers.json`)
  const store = path === undefined
    ? {
      read: (): Promise<ProviderConfig> => Promise.resolve({ version: 1, routes: [] }),
      write: (): Promise<void> =>
        Promise.reject(new Error("provider configuration requires a home")),
    }
    : fileProviderConfigStore({ path, fileSystem: options.fileSystem })
  const admin = providerAdmin({
    store,
    templates,
    cache: providerCache,
    models: {
      models: models.models,
      replace: (input) =>
        models.replace({ ...input, providers: [...dialects, ...input.providers] }),
      hydrate: () => models.hydrate(),
    },
    credentials: options.credentials,
    // Sin home no se ofrecen detección ni importación al almacén.
    environment: options.home === undefined ? {} : options.environment,
    // Los conectores también registran el cuerpo de un 400 del listado; el cliente no lo ve.
    onResponseError: logResponseError,
  })
  return { models: models.models, admin }
}

/** Migra snapshots de la ubicación anterior <home>/providers/providers/<id>/models.json. */
export function migrateProviderCache(cache: LlmCache): LlmCache {
  const oldKey = (namespace: string, key: string): string | undefined => {
    if (namespace !== "providers" || !/^[a-z][a-z0-9-]*\/models\.json$/.test(key)) {
      return undefined
    }
    return `providers/${key}`
  }
  const removeOld = async (namespace: string, key: string): Promise<void> => {
    const previousKey = oldKey(namespace, key)
    if (previousKey === undefined) return
    if (await cache.read(namespace, previousKey) !== undefined) {
      await cache.remove(namespace, previousKey)
    }
  }
  return {
    async read(namespace, key) {
      const current = await cache.read(namespace, key)
      if (current !== undefined) return current
      const previousKey = oldKey(namespace, key)
      if (previousKey === undefined) return undefined
      const previous = await cache.read(namespace, previousKey)
      if (previous === undefined) return undefined
      await cache.write(namespace, key, previous)
      await cache.remove(namespace, previousKey)
      return previous
    },
    async write(namespace, key, bytes) {
      await cache.write(namespace, key, bytes)
      await removeOld(namespace, key)
    },
    async remove(namespace, key) {
      await cache.remove(namespace, key)
      await removeOld(namespace, key)
    },
  }
}
