/**
 * Reglas de variantes y presets de OpenRouter (M3, D269, D273).
 *
 * OpenRouter mezcla tres cosas en el string del modelo, y este módulo las separa sin normalizar el
 * string que se envía:
 *
 * - **Variantes de catálogo** (`:free`, `:batch`, `:thinking`, `:extended`): entradas propias de
 *   `GET /api/v1/models`, con su ventana, precio y endpoints. Se conservan al resolver metadata y
 *   **no caen al modelo base** si la entrada no existe.
 * - **Variantes de ruteo** (`:nitro`, `:floor`, `:exacto`, `:online`): se aceptan en cualquier
 *   modelo, no están en el catálogo y solo cambian el orden o la elegibilidad de proveedores. Se
 *   descartan para resolver metadata; el string exacto las conserva.
 * - **Presets** (`@preset/slug`, `modelo@preset/slug`): string opaco. No se listan, no aportan
 *   metadata y pueden traer tools de servidor que Rorqual no ve; se documenta y se registra.
 *
 * La regla es la documentada por OpenRouter: split por `:`, conservar la variante de catálogo y
 * descartar las de ruteo. Cualquier otro sufijo falla cerrado: no se adivina.
 */
import { HarnessError } from "@rorqual/harness"

/** Variantes que son entradas del catálogo; a lo sumo una por string. */
export const OPENROUTER_CATALOG_VARIANTS = Object.freeze(
  [
    "free",
    "batch",
    "thinking",
    "extended",
  ] as const,
)

/** Variantes de ruteo, aceptadas en cualquier modelo y nunca entradas del catálogo. */
export const OPENROUTER_ROUTING_VARIANTS = Object.freeze(
  [
    "nitro",
    "floor",
    "exacto",
    "online",
  ] as const,
)

/** Variantes de ruteo que OpenRouter ya deprecó; se aceptan con aviso. */
const DEPRECATED_ROUTING = new Set(["online"])

/** Variantes de catálogo deprecadas; sus entradas siguen resolviendo metadata. */
const DEPRECATED_CATALOG = new Set(["thinking", "extended"])

const CATALOG = new Set<string>(OPENROUTER_CATALOG_VARIANTS)
const ROUTING = new Set<string>(OPENROUTER_ROUTING_VARIANTS)

/** Preset aceptado como string opaco: `@preset/<slug>` con un slug URL-safe. */
const PRESET = /^@preset\/[A-Za-z0-9._-]+$/

/** Partes de un string de modelo de OpenRouter, sin normalizarlo. */
export interface OpenRouterModelParts {
  /** Slug base (`vendor/modelo`), sin preset ni sufijos; vacío en un preset puro. */
  readonly base: string
  /** Preset declarado (`@preset/slug`), si lo hay. */
  readonly preset?: string
  /** Variante de catálogo conservada (`free`, `batch`, …), si la hay. */
  readonly catalogVariant?: string
  /** Variantes de ruteo, en el orden en que se escribieron. */
  readonly routing: readonly string[]
}

/**
 * Separa el string exacto en sus partes y valida las variantes contra el conjunto cerrado.
 *
 * No normaliza el string ni decide qué se envía: eso lo hace el dialecto con el original. Esta
 * función solo dice qué entrada de catálogo describe el modelo y qué avisos corresponden.
 */
export function parseOpenRouterModel(model: string): OpenRouterModelParts {
  const { slug, preset } = splitPreset(model)
  if (slug.length === 0) {
    return { base: "", ...(preset === undefined ? {} : { preset }), routing: [] }
  }
  const [base, ...suffixes] = slug.split(":")
  if (base.length === 0) {
    throw new HarnessError("invalid_input", `model "${model}" has an empty base slug`)
  }
  let catalogVariant: string | undefined
  const routing: string[] = []
  for (const suffix of suffixes) {
    if (CATALOG.has(suffix)) {
      if (catalogVariant !== undefined) {
        throw new HarnessError(
          "invalid_input",
          `model "${model}" carries more than one catalog variant; OpenRouter allows at most one`,
        )
      }
      catalogVariant = suffix
      continue
    }
    if (ROUTING.has(suffix)) {
      routing.push(suffix)
      continue
    }
    throw new HarnessError(
      "invalid_input",
      `unknown variant ":${suffix}" in model "${model}"; expected one of ${
        [...OPENROUTER_CATALOG_VARIANTS, ...OPENROUTER_ROUTING_VARIANTS].join(", ")
      }`,
    )
  }
  return {
    base,
    ...(preset === undefined ? {} : { preset }),
    ...(catalogVariant === undefined ? {} : { catalogVariant }),
    routing,
  }
}

/** Id de la entrada de catálogo que describe el string, o `undefined` si no aporta metadata. */
export function openRouterCatalogId(model: string): string | undefined {
  const parts = parseOpenRouterModel(model)
  if (parts.base.length === 0) return undefined
  return parts.catalogVariant === undefined ? parts.base : `${parts.base}:${parts.catalogVariant}`
}

/** Id canónico para models.dev: el slug base, sin preset, variante de catálogo ni ruteo. */
export function openRouterModelsDevId(model: string): string {
  return parseOpenRouterModel(model).base
}

/**
 * Avisos que no cambian la resolución.
 *
 * Una variante deprecada se sigue aceptando; un preset se sigue aceptando, pero puede traer tools
 * de servidor que Rorqual no ve ni aprueba. El kernel no interpreta estos textos: `--show` los
 * publica y el plugin los deja dichos.
 */
export function openRouterWarnings(model: string): readonly string[] {
  const parts = parseOpenRouterModel(model)
  const warnings: string[] = []
  for (const routing of parts.routing) {
    if (DEPRECATED_ROUTING.has(routing)) {
      warnings.push(
        `routing variant ":${routing}" is deprecated; use the openrouter:web_search server tool instead`,
      )
    }
  }
  if (parts.catalogVariant !== undefined && DEPRECATED_CATALOG.has(parts.catalogVariant)) {
    warnings.push(
      `catalog variant ":${parts.catalogVariant}" is deprecated; use the reasoning parameter instead`,
    )
  }
  if (parts.catalogVariant === "batch") {
    warnings.push(
      'catalog variant ":batch" is served by the Batch API and has no interactive endpoint',
    )
  }
  if (parts.preset !== undefined) {
    warnings.push(
      `preset "${parts.preset}" is opaque: it can add server tools that Rorqual does not see or approve, and they are unioned with the request tools`,
    )
  }
  return warnings
}

/** Separa el preset del resto del string; un `@` que no forma `@preset/slug` falla cerrado. */
function splitPreset(model: string): { readonly slug: string; readonly preset?: string } {
  const index = model.indexOf("@preset/")
  if (index === -1) {
    if (model.includes("@")) {
      throw new HarnessError(
        "invalid_input",
        `invalid preset in model "${model}"; expected "@preset/<slug>" or "<modelo>@preset/<slug>"`,
      )
    }
    return { slug: model }
  }
  const preset = model.slice(index)
  if (!PRESET.test(preset)) {
    throw new HarnessError(
      "invalid_input",
      `invalid preset "${preset}"; expected "@preset/<slug>"`,
    )
  }
  return { slug: model.slice(0, index), preset }
}
