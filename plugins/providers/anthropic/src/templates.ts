import type {
  ProviderAdminTemplate,
  ProviderContribution,
  ProviderErrorObserver,
  RoutePreset,
} from "@rorqual/harness"
import { connectAnthropic } from "./connect.ts"
import { type AnthropicDialectOptions, anthropicMessagesDialect } from "./dialect.ts"
import { ANTHROPIC_BASE_URL, ANTHROPIC_VERSION } from "./plugin.ts"
import { ANTHROPIC_MESSAGES } from "./wire.ts"

/** Aporta el dialecto sin crear rutas ni catálogos. */
export function anthropicDialects(options: AnthropicDialectOptions = {}): ProviderContribution {
  return { id: "anthropic-dialects", dialects: [anthropicMessagesDialect(options)] }
}

/** Plantilla de detección y fábrica de rutas sin credencial implícita. */
export const anthropicTemplate: ProviderAdminTemplate = {
  id: "anthropic",
  dialect: ANTHROPIC_MESSAGES,
  baseUrl: ANTHROPIC_BASE_URL,
  credentialStore: "anthropic",
  credentialEnv: ["ANTHROPIC_API_KEY"] as readonly string[],
  baseUrlEnv: "ANTHROPIC_BASE_URL",
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [{
        ...route,
        baseUrl: route.baseUrl ?? ANTHROPIC_BASE_URL,
        auth: route.auth ?? { header: "x-api-key", scheme: "raw" },
        headers: { "anthropic-version": ANTHROPIC_VERSION, ...route.headers },
      }],
      catalog: { entries: [], modelsDev: { provider: "anthropic" } },
      connect: connectAnthropic(options),
    }
  },
} as const
