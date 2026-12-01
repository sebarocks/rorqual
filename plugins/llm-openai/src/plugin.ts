/**
 * Contribución de `llm-openai` (M1a).
 *
 * Aporta los tres dialectos —`openai-auto`, `openai-chat` y `openai-responses`—, las dos rutas de
 * partida y el snapshot de metadata. El plugin no hace red ni conoce credenciales: declara la
 * referencia y el `baseUrl`, y el kernel resuelve, inyecta y acota.
 *
 * La ruta `openai` tiene catálogo cerrado (tabla + modelo del despliegue): un id que no está falla
 * con `unknown_model` en vez de inventar una ventana. `openai-compatible` no declara catálogo —el
 * preset no tiene endpoint por defecto y cualquier modelo del gateway es válido— así que resuelve
 * con metadata vacía. Las dos rutas comparten los dialectos y el transporte.
 */
import type { CredentialRef, ProviderContribution } from "@rorqual/harness"
import { OPENAI_AUTO, openAiAutoDialect } from "./auto.ts"
import { openAiChatDialect, type OpenAiDialectOptions } from "./chat.ts"
import { connectOpenAi } from "./connect.ts"
import { openAiResponsesDialect } from "./responses.ts"
import {
  enrichOpenAiEntry,
  OPENAI_TABLE_HASH,
  OPENAI_TABLE_SOURCE,
  openAiCatalogEntries,
  openAiModelRow,
  openAiModelRows,
} from "./table.ts"

/** Endpoint por defecto de la ruta `openai`; el despliegue puede pisarlo con `OPENAI_BASE_URL`. */
export const OPENAI_BASE_URL = "https://api.openai.com/v1"

/** Referencia por defecto de la ruta `openai`: almacén y entorno, en el orden de D281. */
export const OPENAI_CREDENTIAL: CredentialRef = Object.freeze({
  store: "openai",
  env: Object.freeze(["OPENAI_API_KEY"]),
})

/** Opciones del despliegue; no son identidad del modelo ni del proveedor. */
export interface OpenAiProviderOptions extends OpenAiDialectOptions {
  /** `OPENAI_BASE_URL`: endpoint de la ruta `openai`. */
  readonly baseUrl?: string
  /** Credencial de la ruta `openai`; por defecto almacén `openai` y `OPENAI_API_KEY`. */
  readonly credential?: CredentialRef
  /**
   * Ruta `openai-compatible`, sin endpoint por defecto (vLLM, LM Studio, LiteLLM, Groq, DeepSeek,
   * Together, Fireworks). Sin `baseUrl` declarado la ruta existe pero una petición falla cerrada.
   */
  readonly compatible?: {
    readonly baseUrl?: string
    /** Sin credencial declarada no se inyecta ninguna: un endpoint local puede no pedir clave. */
    readonly credential?: CredentialRef
  }
  /** Modelo del despliegue (`OPENAI_MODEL`): agrega su entrada al catálogo si no está en la tabla. */
  readonly model?: string
  /** Ventana declarada por el despliegue (`RORQUAL_CONTEXT_WINDOW`); gana sobre la tabla. */
  readonly contextWindow?: number
  /** Salida máxima declarada por el despliegue; gana sobre la tabla. */
  readonly maxOutput?: number
}

/**
 * Contribuciones del plugin.
 *
 * Se devuelve una lista porque las dos rutas no comparten catálogo: `openai` lo declara y
 * `openai-compatible` no. Un host las monta todas con `modelService({ providers: [...] })`.
 */
export function openAiProvider(
  options: OpenAiProviderOptions = {},
): readonly ProviderContribution[] {
  const dialects = [
    openAiAutoDialect(options),
    openAiChatDialect(options),
    openAiResponsesDialect(options),
  ]
  const credential = options.credential ?? OPENAI_CREDENTIAL
  const base: ProviderContribution = {
    id: "openai",
    dialects,
    routes: [{
      id: "openai",
      dialect: OPENAI_AUTO,
      baseUrl: options.baseUrl ?? OPENAI_BASE_URL,
      credential,
      // La API de OpenAI habla los dos protocolos; el automático prefiere Responses (M1c).
      endpoints: ["responses", "chat"],
      ...(options.params === undefined ? {} : { defaults: { params: options.params } }),
    }],
    catalog: {
      entries: openAiCatalogEntries(options),
      enrich: enrichOpenAiEntry,
      provenance: OPENAI_TABLE_SOURCE,
      hash: OPENAI_TABLE_HASH,
      modelsDev: { provider: "openai" },
    },
    connect: connectOpenAi(options),
  }
  const compatible: ProviderContribution = {
    id: "openai-compatible",
    routes: [{
      id: "openai-compatible",
      dialect: OPENAI_AUTO,
      // Un gateway compatible con la API de chat no garantiza `/responses`: la ruta lo declara y
      // el dialecto automático no manda tools ni razonamiento por ese camino.
      endpoints: ["chat"],
      ...(options.compatible?.baseUrl === undefined ? {} : { baseUrl: options.compatible.baseUrl }),
      ...(options.compatible?.credential === undefined
        ? {}
        : { credential: options.compatible.credential }),
      ...(options.params === undefined ? {} : { defaults: { params: options.params } }),
    }],
  }
  return [base, compatible]
}

/** Fila de la tabla para un id exacto; la usan `--show` y las pruebas del paquete. */
export { openAiModelRow, openAiModelRows }
