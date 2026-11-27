/**
 * Snapshot pineado de `llm-openrouter` (M3, D269, D270).
 *
 * `GET /api/v1/models` entrega el catálogo vivo con metadata rica; este snapshot es el piso que
 * existe sin red y sin credencial. Incluye las variantes de catálogo que importan —`:free` y
 * `:batch`—; las deprecadas (`:thinking`, `:extended`) se resuelven con la misma regla aunque hoy
 * no haya entradas vivas con esos sufijos. Las variantes de ruteo nunca son filas: se aplican al
 * string exacto y el catálogo las descarta para resolver metadata (D269).
 *
 * `endpoints` usa el vocabulario del kernel (`chat`, `responses`, `messages`), no las rutas HTTP de
 * OpenRouter. Una entrada `:batch` no ofrece `chat`: una petición interactiva falla cerrada con
 * `dialect_unsupported` en vez de mandarse a una ruta que no existe.
 */
import type { ModelCatalogEntry } from "@rorqual/harness"

/** Procedencia del snapshot; `--show` y `providers list` la publican. */
export const OPENROUTER_TABLE_SOURCE = "llm-openrouter@0.1.0"

/**
 * Hash del snapshot pineado.
 *
 * Es el SHA-256 del JSON canónico de las filas, sin overrides del despliegue. Una prueba del
 * paquete comprueba que corresponde a las filas actuales; regenerarlo es parte del release.
 */
export const OPENROUTER_TABLE_HASH =
  "89fa7abb2b2e14e763a324f544f718cbfe793cc54fc32426d512518042508cba"

/** Una fila del snapshot: el string exacto y la metadata que el proveedor declara. */
export interface OpenRouterModelRow {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
  /** Dialectos que el modelo ofrece; vacío para una entrada de lote. */
  readonly endpoints: readonly string[]
  readonly inputModalities?: readonly string[]
  readonly tools: boolean
  readonly reasoning?: boolean
  readonly status?: string
  readonly releaseDate?: string
  /** Tarifa de referencia por millón de tokens, en USD (M2, P55). */
  readonly cost?: Readonly<Record<string, number>>
}

/** Snapshot pineado del paquete; el release lo regenera y lo commitea con su hash. */
const ROWS: readonly OpenRouterModelRow[] = [
  {
    id: "openai/gpt-5.2",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["file", "image", "text"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-12-10",
    cost: { input: 1.75, output: 14 },
  },
  {
    id: "openai/gpt-5.2:batch",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: [],
    inputModalities: ["file", "image", "text"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-12-10",
    cost: { input: 0.875, output: 7 },
  },
  {
    id: "anthropic/claude-sonnet-4.5",
    contextWindow: 1_000_000,
    maxOutput: 64_000,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text", "image", "file"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-09-29",
    cost: { input: 3, output: 15 },
  },
  {
    id: "google/gemini-2.5-pro",
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text", "image", "file", "audio", "video"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-06-17",
    cost: { input: 1.25, output: 10 },
  },
  {
    id: "deepseek/deepseek-chat",
    contextWindow: 163_840,
    maxOutput: 16_000,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text"],
    tools: true,
    status: "stable",
    releaseDate: "2024-12-26",
    cost: { input: 0.2574, output: 1.0287 },
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct",
    contextWindow: 131_072,
    maxOutput: 32_768,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text"],
    tools: true,
    status: "stable",
    releaseDate: "2024-12-06",
    cost: { input: 0.59, output: 0.79 },
  },
  {
    id: "liquid/lfm-3-1.7b",
    contextWindow: 262_144,
    maxOutput: 8_192,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2026-11-06",
    cost: { input: 0.08, output: 0.2 },
  },
  {
    id: "liquid/lfm-3-1.7b:free",
    contextWindow: 262_144,
    maxOutput: 8_192,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2026-11-06",
    cost: { input: 0, output: 0 },
  },
  {
    id: "qwen/qwen3-coder-next",
    contextWindow: 262_144,
    maxOutput: 235_929,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text"],
    tools: true,
    status: "stable",
    releaseDate: "2026-02-04",
    cost: { input: 0.12, output: 0.8 },
  },
  {
    id: "google/gemini-4-neon",
    contextWindow: 1_048_576,
    maxOutput: 943_718,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["audio", "file", "image", "text", "video"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2026-11-18",
    cost: { input: 3, output: 15 },
  },
  {
    id: "anthropic/claude-fable-5.2",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    endpoints: ["chat", "responses", "messages"],
    inputModalities: ["text", "image", "file"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2026-11-09",
    cost: { input: 8, output: 40 },
  },
]

/** Fila del snapshot para un id exacto, sin normalizar. */
export function openRouterModelRow(id: string): OpenRouterModelRow | undefined {
  return ROWS.find((row) => row.id === id)
}

/** Filas del snapshot, en el orden del paquete. */
export function openRouterModelRows(): readonly OpenRouterModelRow[] {
  return ROWS
}

/** Entradas del snapshot pineado, sin overrides del despliegue. */
export function openRouterPinnedEntries(): readonly ModelCatalogEntry[] {
  return ROWS.map((row) => entryOf(row))
}

/**
 * Entradas del catálogo de la ruta `openrouter`.
 *
 * El operador gana: un modelo declarado por el despliegue (`OPENROUTER_MODEL`) que no está en la
 * tabla se agrega con la metadata que el operador conozca. Un modelo declarado que sí está en la
 * tabla conserva la fila pineada.
 */
export function openRouterCatalogEntries(options: {
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
} = {}): readonly ModelCatalogEntry[] {
  const entries: ModelCatalogEntry[] = [...openRouterPinnedEntries()]
  const declared = options.model
  if (declared === undefined) return entries
  const known = entries.find((entry) => entry.id === declared)
  if (known === undefined) return [...entries, deploymentEntry(declared, options)]
  if (options.contextWindow === undefined && options.maxOutput === undefined) return entries
  return entries.map((entry) => entry.id === declared ? withOverrides(entry, options) : entry)
}

/** Aplica los overrides del operador sobre una fila conocida; nunca inventa un campo. */
function withOverrides(
  entry: ModelCatalogEntry,
  options: { readonly contextWindow?: number; readonly maxOutput?: number },
): ModelCatalogEntry {
  return {
    ...entry,
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
    provenance: {
      ...entry.provenance,
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
}

/** Entrada del modelo declarado por el despliegue que no figura en la tabla. */
function deploymentEntry(
  id: string,
  options: { readonly contextWindow?: number; readonly maxOutput?: number },
): ModelCatalogEntry {
  return {
    id,
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
    endpoints: ["chat"],
    params: { "chat.tools": true },
    provenance: {
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
}

/** Proyecta una fila a entrada de catálogo con su procedencia por campo. */
function entryOf(row: OpenRouterModelRow): ModelCatalogEntry {
  const provenance: Record<string, string> = {
    endpoints: OPENROUTER_TABLE_SOURCE,
    supportsTools: OPENROUTER_TABLE_SOURCE,
  }
  if (row.inputModalities !== undefined) provenance.inputModalities = OPENROUTER_TABLE_SOURCE
  if (row.reasoning !== undefined) provenance.supportsReasoning = OPENROUTER_TABLE_SOURCE
  if (row.status !== undefined) provenance.status = OPENROUTER_TABLE_SOURCE
  if (row.releaseDate !== undefined) provenance.releaseDate = OPENROUTER_TABLE_SOURCE
  if (row.cost !== undefined) provenance.cost = OPENROUTER_TABLE_SOURCE
  return {
    id: row.id,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    endpoints: row.endpoints,
    params: { "chat.tools": row.tools },
    ...(row.inputModalities === undefined ? {} : { inputModalities: row.inputModalities }),
    supportsTools: row.tools,
    ...(row.reasoning === undefined ? {} : { supportsReasoning: row.reasoning }),
    ...(row.status === undefined ? {} : { status: row.status }),
    ...(row.releaseDate === undefined ? {} : { releaseDate: row.releaseDate }),
    ...(row.cost === undefined ? {} : { cost: row.cost }),
    provenance: {
      ...provenance,
      contextWindow: OPENROUTER_TABLE_SOURCE,
      maxOutput: OPENROUTER_TABLE_SOURCE,
      "chat.tools": OPENROUTER_TABLE_SOURCE,
    },
  }
}
