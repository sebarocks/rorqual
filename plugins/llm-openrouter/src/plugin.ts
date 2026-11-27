/**
 * Contribución de `llm-openrouter` (M3, D266, D269).
 *
 * Aporta el dialecto `openrouter-chat`, la ruta `openrouter` y el snapshot pineado con sus
 * variantes de catálogo. El plugin no hace red ni conoce credenciales: declara la referencia y el
 * `baseUrl`, y el kernel resuelve, inyecta y acota.
 *
 * La ruta reusa el catálogo como regla de resolución: `entryFor` conserva la variante de catálogo y
 * descarta las de ruteo; un preset puro no aporta metadata. Las variantes de ruteo se validan
 * contra el conjunto cerrado y `:online` avisa de su deprecación sin impedir el uso.
 */
import type { CredentialRef, ProviderContribution } from "@rorqual/harness"
import { connectOpenRouter } from "./connect.ts"
import { openRouterChatDialect, type OpenRouterDialectOptions } from "./dialect.ts"
import {
  OPENROUTER_TABLE_HASH,
  OPENROUTER_TABLE_SOURCE,
  openRouterCatalogEntries,
  openRouterModelRow,
  openRouterModelRows,
} from "./table.ts"
import { openRouterCatalogId, openRouterModelsDevId, openRouterWarnings } from "./variants.ts"
import { OPENROUTER_CHAT } from "./wire.ts"

/** Endpoint por defecto de la ruta `openrouter`; el despliegue puede pisarlo con `OPENROUTER_BASE_URL`. */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

/** Referencia por defecto de la ruta: almacén y entorno, en el orden de D281. */
export const OPENROUTER_CREDENTIAL: CredentialRef = Object.freeze({
  store: "openrouter",
  env: Object.freeze(["OPENROUTER_API_KEY"]),
})

/** Opciones del despliegue; no son identidad del modelo ni del proveedor. */
export interface OpenRouterProviderOptions extends OpenRouterDialectOptions {
  /** `OPENROUTER_BASE_URL`: endpoint de la ruta. */
  readonly baseUrl?: string
  /** Credencial de la ruta; por defecto almacén `openrouter` y `OPENROUTER_API_KEY`. */
  readonly credential?: CredentialRef
  /** Modelo del despliegue (`OPENROUTER_MODEL`): agrega su entrada si no está en la tabla. */
  readonly model?: string
  /** Ventana declarada por el despliegue; gana sobre la tabla para el modelo declarado. */
  readonly contextWindow?: number
  /** Salida máxima declarada por el despliegue; gana sobre la tabla. */
  readonly maxOutput?: number
  /** Cuerpo base de la ruta (`provider`, `models`, `transforms`, `route`, …). */
  readonly body?: Readonly<Record<string, unknown>>
  /** Plazo por petición; el transporte lo aplica. */
  readonly timeoutMs?: number
}

/** Contribución del plugin: una ruta, un dialecto, un catálogo con `connect`. */
export function openRouterProvider(
  options: OpenRouterProviderOptions = {},
): ProviderContribution {
  const routes = [{
    id: "openrouter",
    dialect: OPENROUTER_CHAT,
    baseUrl: options.baseUrl ?? OPENROUTER_BASE_URL,
    credential: options.credential ?? OPENROUTER_CREDENTIAL,
    // El listado de endpoints y el proveedor servido viajan en la respuesta solo si se piden.
    headers: { "x-openrouter-metadata": "enabled" },
    ...(options.body === undefined && options.timeoutMs === undefined ? {} : {
      defaults: {
        ...(options.body === undefined ? {} : { body: options.body }),
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      },
    }),
  }]
  return {
    id: "openrouter",
    dialects: [openRouterChatDialect(options)],
    routes,
    catalog: {
      entries: openRouterCatalogEntries(options),
      entryFor: openRouterCatalogId,
      warnings: openRouterWarnings,
      provenance: OPENROUTER_TABLE_SOURCE,
      hash: OPENROUTER_TABLE_HASH,
      modelsDev: { provider: "openrouter", canonical: openRouterModelsDevId },
    },
    connect: connectOpenRouter(options),
  }
}

/** Fila del snapshot para un id exacto; la usan `--show` y las pruebas del paquete. */
export { openRouterModelRow, openRouterModelRows }
