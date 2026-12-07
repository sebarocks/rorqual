import type {
  ProviderAdminTemplate,
  ProviderContribution,
  ProviderErrorObserver,
  RoutePreset,
} from "@rorqual/harness"
import { connectGoogle } from "./connect.ts"
import {
  type GoogleDialectOptions,
  googleInteractionsDialect,
  retiredGenerateContentDialect,
} from "./dialect.ts"
import { GOOGLE_BASE_URL } from "./plugin.ts"
import { GOOGLE_INTERACTIONS } from "./wire.ts"

/**
 * Aporta los dialectos sin crear rutas ni catálogos.
 *
 * El dialecto retirado viaja aquí para que una configuración vieja falle con un mensaje que dice
 * qué cambiar; no habla ninguna API.
 */
export function googleDialects(options: GoogleDialectOptions = {}): ProviderContribution {
  return {
    id: "google-dialects",
    dialects: [googleInteractionsDialect(options), retiredGenerateContentDialect()],
  }
}

/** Plantilla de detección y fábrica de rutas sin credencial implícita. */
export const googleTemplate: ProviderAdminTemplate = {
  id: "google",
  dialect: GOOGLE_INTERACTIONS,
  baseUrl: GOOGLE_BASE_URL,
  credentialStore: "google",
  credentialEnv: ["GOOGLE_API_KEY", "GEMINI_API_KEY"] as readonly string[],
  baseUrlEnv: "GOOGLE_BASE_URL",
  contribution(
    route: RoutePreset,
    options?: { readonly onResponseError?: ProviderErrorObserver },
  ): ProviderContribution {
    return {
      id: route.id,
      routes: [{
        ...route,
        baseUrl: route.baseUrl ?? GOOGLE_BASE_URL,
        auth: route.auth ?? { header: "x-goog-api-key", scheme: "raw" },
      }],
      catalog: { entries: [], modelsDev: { provider: "google" } },
      connect: connectGoogle(options),
    }
  },
} as const
