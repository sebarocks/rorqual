/**
 * Contribución de `llm-anthropic` (M4, D266).
 *
 * Aporta el dialecto `anthropic-messages`, la ruta `anthropic` y el snapshot pineado. El plugin no
 * hace red ni conoce credenciales: declara la referencia y el `baseUrl`, y el kernel resuelve,
 * inyecta y acota. El endpoint es dato del despliegue, no del código: apuntar la ruta a la API
 * Anthropic de DeepSeek (`https://api.deepseek.com/anthropic`) es cambiar `ANTHROPIC_BASE_URL`.
 */
import type { CredentialRef, ProviderContribution } from "@rorqual/harness"
import { connectAnthropic } from "./connect.ts"
import { type AnthropicDialectOptions, anthropicMessagesDialect } from "./dialect.ts"
import {
  ANTHROPIC_TABLE_HASH,
  ANTHROPIC_TABLE_SOURCE,
  anthropicCatalogEntries,
  anthropicModelRow,
  anthropicModelRows,
} from "./table.ts"
import { ANTHROPIC_MESSAGES } from "./wire.ts"

/** Endpoint por defecto de la ruta `anthropic`; el despliegue puede pisarlo con `ANTHROPIC_BASE_URL`. */
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com"

/** Versión del protocolo que exige la API; un proveedor compatible puede ignorarla. */
export const ANTHROPIC_VERSION = "2023-06-01"

/** Referencia por defecto de la ruta: almacén y entorno, en el orden de D281. */
export const ANTHROPIC_CREDENTIAL: CredentialRef = Object.freeze({
  store: "anthropic",
  env: Object.freeze(["ANTHROPIC_API_KEY"]),
})

/** Opciones del despliegue; no son identidad del modelo ni del proveedor. */
export interface AnthropicProviderOptions extends AnthropicDialectOptions {
  /** `ANTHROPIC_BASE_URL`: endpoint de la ruta. */
  readonly baseUrl?: string
  /** Credencial de la ruta; por defecto almacén `anthropic` y `ANTHROPIC_API_KEY`. */
  readonly credential?: CredentialRef
  /** Modelo del despliegue (`ANTHROPIC_MODEL`): agrega su entrada si no está en la tabla. */
  readonly model?: string
  /** Ventana declarada por el despliegue; gana sobre la tabla para el modelo declarado. */
  readonly contextWindow?: number
  /** Salida máxima declarada por el despliegue; gana sobre la tabla. */
  readonly maxOutput?: number
  /** Plazo por petición; el transporte lo aplica. */
  readonly timeoutMs?: number
}

/**
 * Contribución del plugin: una ruta, un dialecto y un catálogo con `connect`.
 *
 * La credencial se inyecta como `x-api-key` cruda y la versión del protocolo viaja como cabecera no
 * secreta de la ruta, así que el dialecto no conoce ninguna de las dos.
 */
export function anthropicProvider(
  options: AnthropicProviderOptions = {},
): ProviderContribution {
  return {
    id: "anthropic",
    dialects: [anthropicMessagesDialect(options)],
    routes: [{
      id: "anthropic",
      dialect: ANTHROPIC_MESSAGES,
      baseUrl: options.baseUrl ?? ANTHROPIC_BASE_URL,
      credential: options.credential ?? ANTHROPIC_CREDENTIAL,
      auth: { header: "x-api-key", scheme: "raw" },
      headers: { "anthropic-version": ANTHROPIC_VERSION },
      ...(options.params === undefined && options.timeoutMs === undefined ? {} : {
        defaults: {
          ...(options.params === undefined ? {} : { params: options.params }),
          ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        },
      }),
    }],
    catalog: {
      entries: anthropicCatalogEntries(options),
      provenance: ANTHROPIC_TABLE_SOURCE,
      hash: ANTHROPIC_TABLE_HASH,
      modelsDev: { provider: "anthropic" },
    },
    connect: connectAnthropic(options),
  }
}

/** Fila del snapshot para un id exacto; la usan `--show` y las pruebas del paquete. */
export { anthropicModelRow, anthropicModelRows }
