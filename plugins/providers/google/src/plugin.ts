/**
 * Contribución de `llm-google` (M4, D266).
 *
 * Aporta el dialecto `google-interactions`, la ruta `google` y el snapshot pineado con su `connect`.
 * El plugin no hace red ni conoce credenciales: declara la referencia y el `baseUrl`, y el kernel
 * resuelve, inyecta y acota.
 *
 * La ruta usa la API nativa de Google AI Studio, no su endpoint compatible con OpenAI: la
 * credencial viaja en `x-goog-api-key` sin esquema y el modelo en el cuerpo de la interacción, que
 * es lo que el contrato de `RoutePreset` ya permite sin tocar el kernel.
 */
import type { CredentialRef, ProviderContribution } from "@rorqual/harness"
import { connectGoogle } from "./connect.ts"
import { type GoogleDialectOptions, googleInteractionsDialect } from "./dialect.ts"
import {
  GOOGLE_TABLE_HASH,
  GOOGLE_TABLE_SOURCE,
  googleCatalogEntries,
  googleModelRow,
  googleModelRows,
} from "./table.ts"
import { GOOGLE_INTERACTIONS } from "./wire.ts"

/** Endpoint por defecto de la ruta `google`; el despliegue puede pisarlo con `GOOGLE_BASE_URL`. */
export const GOOGLE_BASE_URL = "https://generativelanguage.googleapis.com"

/**
 * Referencia por defecto de la ruta: almacén y entorno, en el orden de D281.
 *
 * Las dos variables son la misma clave de AI Studio con nombres distintos: `GOOGLE_API_KEY` la que
 * usa Google y `GEMINI_API_KEY` la que usan varias herramientas del ecosistema.
 */
export const GOOGLE_CREDENTIAL: CredentialRef = Object.freeze({
  store: "google",
  env: Object.freeze(["GOOGLE_API_KEY", "GEMINI_API_KEY"]),
})

/** Opciones del despliegue; no son identidad del modelo ni del proveedor. */
export interface GoogleProviderOptions extends GoogleDialectOptions {
  /** `GOOGLE_BASE_URL`: endpoint de la ruta. */
  readonly baseUrl?: string
  /** Credencial de la ruta; por defecto almacén `google` y `GOOGLE_API_KEY`/`GEMINI_API_KEY`. */
  readonly credential?: CredentialRef
  /** Modelo del despliegue (`GOOGLE_MODEL`): agrega su entrada si no está en la tabla. */
  readonly model?: string
  /** Ventana declarada por el despliegue; gana sobre la tabla para el modelo declarado. */
  readonly contextWindow?: number
  /** Salida máxima declarada por el despliegue; gana sobre la tabla. */
  readonly maxOutput?: number
  /** Plazo por petición; el transporte lo aplica. */
  readonly timeoutMs?: number
}

/** Contribución del plugin: una ruta, un dialecto, un catálogo con `connect`. */
export function googleProvider(
  options: GoogleProviderOptions = {},
): ProviderContribution {
  return {
    id: "google",
    dialects: [googleInteractionsDialect(options)],
    routes: [{
      id: "google",
      dialect: GOOGLE_INTERACTIONS,
      baseUrl: options.baseUrl ?? GOOGLE_BASE_URL,
      credential: options.credential ?? GOOGLE_CREDENTIAL,
      // Google espera la clave cruda en su propio header, no un `Authorization: Bearer`.
      auth: { header: "x-goog-api-key", scheme: "raw" },
      ...(options.timeoutMs === undefined ? {} : {
        defaults: { timeoutMs: options.timeoutMs },
      }),
    }],
    catalog: {
      entries: googleCatalogEntries(options),
      provenance: GOOGLE_TABLE_SOURCE,
      hash: GOOGLE_TABLE_HASH,
      modelsDev: { provider: "google" },
    },
    connect: connectGoogle(options),
  }
}

/** Fila del snapshot para un id exacto; la usan `--show` y las pruebas del paquete. */
export { googleModelRow, googleModelRows }
