import type {
  ProviderAdminTemplate,
  ProviderContribution,
  ProviderErrorObserver,
  RoutePreset,
} from "@rorqual/harness"
import { OPENAI_AUTO, openAiAutoDialect } from "./auto.ts"
import { openAiChatDialect, type OpenAiDialectOptions } from "./chat.ts"
import { connectOpenAi } from "./connect.ts"
import { OPENAI_BASE_URL } from "./plugin.ts"
import { openAiResponsesDialect } from "./responses.ts"
import { enrichOpenAiEntry } from "./table.ts"

/** Aporta los dialectos una sola vez, sin crear rutas ni catálogos. */
export function openAiDialects(options: OpenAiDialectOptions = {}): ProviderContribution {
  return {
    id: "openai-dialects",
    dialects: [
      openAiAutoDialect(options),
      openAiChatDialect(options),
      openAiResponsesDialect(options),
    ],
  }
}

/**
 * Endpoints que habla cada plantilla (M1c).
 *
 * La ruta `openai` habla el protocolo completo y el automático prefiere Responses; un gateway
 * `openai-compatible` solo garantiza chat completions, así que su ruta lo declara y el dialecto no
 * manda tools ni razonamiento por `/responses`. La elección explícita de dialecto sigue mandando.
 */
const OPENAI_ROUTE_ENDPOINTS = ["responses", "chat"] as const
const COMPATIBLE_ROUTE_ENDPOINTS = ["chat"] as const

/** Metadata de detección y fábrica de rutas configuradas, sin credencial implícita. */
export const openAiTemplate: ProviderAdminTemplate = {
  id: "openai",
  dialect: OPENAI_AUTO,
  baseUrl: OPENAI_BASE_URL,
  credentialStore: "openai",
  credentialEnv: ["OPENAI_API_KEY"] as readonly string[],
  baseUrlEnv: "OPENAI_BASE_URL",
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [{
        ...route,
        baseUrl: route.baseUrl ?? OPENAI_BASE_URL,
        endpoints: OPENAI_ROUTE_ENDPOINTS,
      }],
      catalog: {
        entries: [],
        enrich: enrichOpenAiEntry,
        modelsDev: { provider: "openai" },
      },
      connect: connectOpenAi(options),
    }
  },
} as const

/** Cada endpoint compatible es una ruta independiente; puede prescindir de credencial. */
export const openAiCompatibleTemplate: ProviderAdminTemplate = {
  id: "openai-compatible",
  dialect: OPENAI_AUTO,
  credentialEnv: [] as readonly string[],
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [{ ...route, endpoints: COMPATIBLE_ROUTE_ENDPOINTS }],
      catalog: { entries: [] },
      connect: connectOpenAi(options),
    }
  },
} as const
