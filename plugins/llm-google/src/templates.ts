import type { ProviderContribution, ProviderErrorObserver, RoutePreset } from "@rorqual/harness"
import { connectGoogle } from "./connect.ts"
import { type GoogleDialectOptions, googleGenerateContentDialect } from "./dialect.ts"
import { GOOGLE_BASE_URL } from "./plugin.ts"
import { GOOGLE_GENERATE_CONTENT } from "./wire.ts"

/** Aporta el dialecto sin crear rutas ni catálogos. */
export function googleDialects(options: GoogleDialectOptions = {}): ProviderContribution {
  return { id: "google-dialects", dialects: [googleGenerateContentDialect(options)] }
}

/** Plantilla de detección y fábrica de rutas sin credencial implícita. */
export const googleTemplate = {
  id: "google",
  dialect: GOOGLE_GENERATE_CONTENT,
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
