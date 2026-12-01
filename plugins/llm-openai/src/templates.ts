import type { ProviderContribution, ProviderErrorObserver, RoutePreset } from "@rorqual/harness"
import { OPENAI_AUTO, openAiAutoDialect } from "./auto.ts"
import { openAiChatDialect, type OpenAiDialectOptions } from "./chat.ts"
import { connectOpenAi } from "./connect.ts"
import { OPENAI_BASE_URL } from "./plugin.ts"
import { openAiResponsesDialect } from "./responses.ts"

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

/** Metadata de detección y fábrica de rutas configuradas, sin credencial implícita. */
export const openAiTemplate = {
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
      routes: [{ ...route, baseUrl: route.baseUrl ?? OPENAI_BASE_URL }],
      catalog: { entries: [], modelsDev: { provider: "openai" } },
      connect: connectOpenAi(options),
    }
  },
} as const

/** Cada endpoint compatible es una ruta independiente; puede prescindir de credencial. */
export const openAiCompatibleTemplate = {
  id: "openai-compatible",
  dialect: OPENAI_AUTO,
  credentialEnv: [] as readonly string[],
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [route],
      catalog: { entries: [] },
      connect: connectOpenAi(options),
    }
  },
} as const
