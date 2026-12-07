import type {
  ProviderAdminTemplate,
  ProviderContribution,
  ProviderErrorObserver,
  RoutePreset,
} from "@rorqual/harness"
import { connectOpenRouter } from "./connect.ts"
import { openRouterChatDialect, type OpenRouterDialectOptions } from "./dialect.ts"
import { OPENROUTER_BASE_URL } from "./plugin.ts"
import { openRouterModelsDevId } from "./variants.ts"
import { OPENROUTER_CHAT } from "./wire.ts"

/** Aporta el dialecto sin crear rutas ni catálogos. */
export function openRouterDialects(options: OpenRouterDialectOptions = {}): ProviderContribution {
  return { id: "openrouter-dialects", dialects: [openRouterChatDialect(options)] }
}

/** Plantilla de detección y fábrica de rutas sin credencial implícita. */
export const openRouterTemplate: ProviderAdminTemplate = {
  id: "openrouter",
  dialect: OPENROUTER_CHAT,
  baseUrl: OPENROUTER_BASE_URL,
  credentialStore: "openrouter",
  credentialEnv: ["OPENROUTER_API_KEY"] as readonly string[],
  baseUrlEnv: "OPENROUTER_BASE_URL",
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [{
        ...route,
        baseUrl: route.baseUrl ?? OPENROUTER_BASE_URL,
        headers: { "x-openrouter-metadata": "enabled", ...route.headers },
      }],
      // Solo ids descubiertos: los presets opacos y las variantes no listadas no son elegibles.
      catalog: {
        entries: [],
        modelsDev: {
          provider: "openrouter",
          // La metadata no puede invalidar un id que sí fue descubierto.
          canonical: (id) => {
            try {
              return openRouterModelsDevId(id)
            } catch {
              return id
            }
          },
        },
      },
      connect: connectOpenRouter(options),
    }
  },
} as const
