/**
 * Fallback de metadata desde models.dev (M2, D270).
 *
 * models.dev es **dato, no código**: el kernel trae un snapshot pineado con su procedencia y lo
 * consulta campo a campo cuando el catálogo del proveedor no declara un valor. El proveedor gana
 * siempre que reporte el campo, y el operador gana sobre los dos; models.dev solo completa huecos.
 *
 * El snapshot no descubre modelos, no aporta endpoints ni entiende variantes de ruteo o presets: eso
 * es del proveedor. Sin mapping declarado por el plugin, o sin coincidencia, el campo queda ausente y
 * nadie lo adivina.
 *
 * Datos de <https://models.dev> (MIT). El aviso de licencia viaja con el paquete.
 */
import type { ModelsDevMapping } from "./contracts.ts"

/** Campos que models.dev puede aportar; el catálogo del proveedor y el operador tienen prioridad. */
export interface ModelsDevModel {
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly inputModalities?: readonly string[]
  readonly supportsTools?: boolean
  readonly supportsReasoning?: boolean
  readonly status?: string
  readonly releaseDate?: string
  readonly cost?: Readonly<Record<string, number>>
}

/** Snapshot pineado de models.dev, por proveedor y por id canónico. */
export interface ModelsDevCatalog {
  /** Procedencia que `--show` publica: `models.dev@2026-11`. */
  readonly source: string
  readonly providers: Readonly<Record<string, Readonly<Record<string, ModelsDevModel>>>>
}

/** Procedencia del snapshot pineado. */
export const MODELS_DEV_SOURCE = "models.dev@2026-11"

/**
 * Snapshot pineado de M2.
 *
 * Es deliberadamente chico: solo las entradas que el catálogo de `providers/openai` puede necesitar. El
 * release lo regenera junto con la tabla del plugin; las pruebas inyectan catálogos propios para
 * cubrir el resto del mecanismo sin depender de la red.
 */
export const MODELS_DEV_SNAPSHOT: ModelsDevCatalog = Object.freeze({
  source: MODELS_DEV_SOURCE,
  providers: Object.freeze({
    openai: Object.freeze({
      "gpt-5.2": {
        contextWindow: 400_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-5.2-pro": {
        contextWindow: 400_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-5.6": {
        contextWindow: 400_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-5.1": {
        contextWindow: 400_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-5": {
        contextWindow: 400_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-6": {
        contextWindow: 1_000_000,
        maxOutput: 128_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "gpt-4.1": {
        contextWindow: 1_047_576,
        maxOutput: 32_768,
        inputModalities: ["text", "image"],
        supportsTools: true,
        status: "stable",
      },
      "gpt-4o": {
        contextWindow: 128_000,
        maxOutput: 16_384,
        inputModalities: ["text", "image"],
        supportsTools: true,
        status: "stable",
      },
      o3: {
        contextWindow: 200_000,
        maxOutput: 100_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
      "o4-mini": {
        contextWindow: 200_000,
        maxOutput: 100_000,
        inputModalities: ["text", "image"],
        supportsTools: true,
        supportsReasoning: true,
        status: "stable",
      },
    }),
  }),
})

/**
 * Entrada de models.dev para un id del proveedor.
 *
 * Aplica el mapping del plugin —`canonical` para alias— y devuelve `undefined` sin coincidencia. No
 * normaliza el id por su cuenta: la regla de variantes es del plugin (D269).
 */
export function modelsDevModel(
  catalog: ModelsDevCatalog,
  mapping: ModelsDevMapping,
  id: string,
): ModelsDevModel | undefined {
  const canonical = mapping.canonical === undefined ? id : mapping.canonical(id)
  return catalog.providers[mapping.provider]?.[canonical]
}
