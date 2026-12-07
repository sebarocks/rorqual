/**
 * Snapshot pineado de `llm-anthropic` (M4, D270).
 *
 * `GET /v1/models` de Anthropic entrega ids, `display_name` y `created_at`, nada más: la ventana y
 * la salida máxima no viajan en el listado. Este snapshot es el piso que existe sin red y sin
 * credencial, y la tabla es la única fuente de esos dos campos (`connect` no los inventa).
 *
 * `endpoints` usa el vocabulario del kernel y aquí solo hay uno: `messages`. El dialecto comprueba
 * que el modelo lo declare antes de salir, así que una entrada sin `messages` falla cerrada con
 * `dialect_unsupported` en vez de mandarse a un protocolo que no habla.
 *
 * El razonamiento (`thinking`) queda fuera de v1 en este dialecto (P54): la tabla lo declara como
 * capacidad del modelo, no como algo que este dialecto sepa reenviar.
 */
import type { ModelCatalogEntry } from "@rorqual/harness"

/** Procedencia del snapshot; `--show` y `providers list` la publican. */
export const ANTHROPIC_TABLE_SOURCE = "llm-anthropic@0.1.0"

/**
 * Hash del snapshot pineado.
 *
 * Es el SHA-256 del JSON canónico de las filas, sin overrides del despliegue. Una prueba del
 * paquete comprueba que corresponde a las filas actuales; regenerarlo es parte del release.
 */
export const ANTHROPIC_TABLE_HASH =
  "f1d8a6275460ca11e57fe072edef9cf2e9a26d09ce0131d6fb7c43b8c7874fc4"

/** Una fila del snapshot: el id exacto y la metadata declarada. */
export interface AnthropicModelRow {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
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
const ROWS: readonly AnthropicModelRow[] = [
  {
    id: "claude-fable-5.2",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    endpoints: ["messages"],
    inputModalities: ["text", "image", "file"],
    tools: true,
    reasoning: true,
    status: "stable",
  },
  {
    id: "claude-sonnet-4.5",
    contextWindow: 1_000_000,
    maxOutput: 64_000,
    endpoints: ["messages"],
    inputModalities: ["text", "image", "file"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-09-29",
    cost: { input: 3, output: 15 },
  },
  {
    id: "claude-haiku-4.5",
    contextWindow: 200_000,
    maxOutput: 64_000,
    endpoints: ["messages"],
    inputModalities: ["text", "image", "file"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-10-15",
    cost: { input: 1, output: 5 },
  },
]

/** Filas del snapshot, en el orden del release. */
export function anthropicModelRows(): readonly AnthropicModelRow[] {
  return ROWS
}

/** Fila de un id exacto, si la tabla la conoce. */
export function anthropicModelRow(id: string): AnthropicModelRow | undefined {
  return ROWS.find((row) => row.id === id)
}

/** Entradas del snapshot, sin overrides del despliegue. */
export function anthropicPinnedEntries(): readonly ModelCatalogEntry[] {
  return ROWS.map((row) => entryOf(row))
}

/**
 * Entradas de catálogo de la ruta `anthropic`.
 *
 * El operador gana: una `contextWindow` declarada por el despliegue pisa la de la tabla solo para el
 * modelo del despliegue, y la procedencia lo dice campo a campo. Un modelo declarado que no está en
 * la tabla se agrega con la metadata que el operador conozca —así una ruta apuntada a un proveedor
 * compatible, como `https://api.deepseek.com/anthropic`, resuelve sin tocar el snapshot—; si no
 * declara ninguna, la entrada existe para que la ref resuelva y el medidor cae a su heurística.
 */
export function anthropicCatalogEntries(
  options: {
    readonly model?: string
    readonly contextWindow?: number
    readonly maxOutput?: number
  } = {},
): readonly ModelCatalogEntry[] {
  const entries: ModelCatalogEntry[] = [...anthropicPinnedEntries()]
  const declared = options.model
  if (declared === undefined) return entries
  const known = entries.find((entry) => entry.id === declared)
  if (known === undefined) return [...entries, deploymentEntry(declared, options)]
  if (options.contextWindow === undefined && options.maxOutput === undefined) return entries
  return entries.map((entry) => entry.id === declared ? withOverrides(entry, options) : entry)
}

/** Entrada del modelo declarado por el despliegue que no figura en la tabla. */
function deploymentEntry(
  id: string,
  options: { readonly contextWindow?: number; readonly maxOutput?: number },
): ModelCatalogEntry {
  return {
    id,
    endpoints: ["messages"],
    supportsTools: true,
    params: { "messages.tools": true },
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
    provenance: {
      endpoints: "deployment",
      supportsTools: "deployment",
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
}

/** Aplica los overrides del operador a una entrada conocida y anota su procedencia. */
function withOverrides(
  entry: ModelCatalogEntry,
  options: { readonly contextWindow?: number; readonly maxOutput?: number },
): ModelCatalogEntry {
  return {
    ...entry,
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
    params: { ...entry.params, "messages.tools": entry.supportsTools !== false },
    provenance: {
      ...entry.provenance,
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
}

/** Proyecta una fila a entrada de catálogo con su procedencia por campo. */
function entryOf(row: AnthropicModelRow): ModelCatalogEntry {
  const provenance: Record<string, string> = {
    contextWindow: ANTHROPIC_TABLE_SOURCE,
    maxOutput: ANTHROPIC_TABLE_SOURCE,
    endpoints: ANTHROPIC_TABLE_SOURCE,
    supportsTools: ANTHROPIC_TABLE_SOURCE,
    "messages.tools": ANTHROPIC_TABLE_SOURCE,
  }
  if (row.inputModalities !== undefined) provenance.inputModalities = ANTHROPIC_TABLE_SOURCE
  if (row.reasoning !== undefined) provenance.supportsReasoning = ANTHROPIC_TABLE_SOURCE
  if (row.status !== undefined) provenance.status = ANTHROPIC_TABLE_SOURCE
  if (row.releaseDate !== undefined) provenance.releaseDate = ANTHROPIC_TABLE_SOURCE
  if (row.cost !== undefined) provenance.cost = ANTHROPIC_TABLE_SOURCE
  return {
    id: row.id,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    endpoints: row.endpoints,
    params: { "messages.tools": row.tools },
    ...(row.inputModalities === undefined ? {} : { inputModalities: row.inputModalities }),
    supportsTools: row.tools,
    ...(row.reasoning === undefined ? {} : { supportsReasoning: row.reasoning }),
    ...(row.status === undefined ? {} : { status: row.status }),
    ...(row.releaseDate === undefined ? {} : { releaseDate: row.releaseDate }),
    ...(row.cost === undefined ? {} : { cost: row.cost }),
    provenance,
  }
}
