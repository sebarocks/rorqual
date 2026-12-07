/**
 * Snapshot pineado de `llm-google` (M4, D270).
 *
 * `GET /v1/models` de Google entrega el listado vivo con `inputTokenLimit` y `outputTokenLimit`;
 * este snapshot es el piso que existe sin red y sin credencial. La tabla agrega lo que el listado no
 * dice —precio de referencia, modalidades, estado y fecha de publicación— y declara
 * `endpoints: ["interactions"]` porque el dialecto del paquete no habla Chat Completions,
 * Responses ni el GenerateContent retirado.
 *
 * La tabla no es la identidad del modelo: un modelo declarado por el despliegue que no figure aquí
 * se agrega con la metadata que el operador conozca, y un id desconocido sin declaración falla
 * cerrado con `unknown_model` en vez de inventar una ventana.
 */
import type { ModelCatalogEntry } from "@rorqual/harness"

/** Procedencia del snapshot; `--show` y `providers list` la publican. */
export const GOOGLE_TABLE_SOURCE = "llm-google@0.1.0"

/**
 * Hash del snapshot pineado.
 *
 * Es el SHA-256 del JSON canónico de las filas, sin overrides del despliegue: la sesión lo graba en
 * su cabecera y `providers list` lo publica. Una prueba del paquete comprueba que corresponde a las
 * filas actuales; regenerarlo es parte del release.
 */
export const GOOGLE_TABLE_HASH = "ba2fa2c095e14ed88124f85a4cb6e1637eadcb584a3e87a841c8798a0de2ad6a"

/** Una fila del snapshot: el id exacto que Gemini entiende y su metadata declarada. */
export interface GoogleModelRow {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
  /** Dialectos del modelo; `interactions` es el único que este paquete habla. */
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
const ROWS: readonly GoogleModelRow[] = [
  {
    id: "gemini-2.5-pro",
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    endpoints: ["interactions"],
    inputModalities: ["text", "image", "file", "audio", "video"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-06-17",
    cost: { input: 1.25, output: 10 },
  },
  {
    id: "gemini-2.5-flash",
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    endpoints: ["interactions"],
    inputModalities: ["text", "image", "file", "audio", "video"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2025-06-17",
    cost: { input: 0.3, output: 2.5 },
  },
  {
    id: "gemini-4-neon",
    contextWindow: 1_048_576,
    maxOutput: 943_718,
    endpoints: ["interactions"],
    inputModalities: ["audio", "file", "image", "text", "video"],
    tools: true,
    reasoning: true,
    status: "stable",
    releaseDate: "2026-11-18",
    cost: { input: 3, output: 15 },
  },
]

/** Fila del snapshot para un id exacto, sin normalizar. */
export function googleModelRow(id: string): GoogleModelRow | undefined {
  return ROWS.find((row) => row.id === id)
}

/** Filas del snapshot, en el orden del paquete. */
export function googleModelRows(): readonly GoogleModelRow[] {
  return ROWS
}

/** Entradas del snapshot pineado, sin overrides del despliegue. */
export function googlePinnedEntries(): readonly ModelCatalogEntry[] {
  return ROWS.map((row) => entryOf(row))
}

/**
 * Entradas del catálogo de la ruta `google`.
 *
 * El operador gana: un modelo declarado por el despliegue (`GOOGLE_MODEL`) que no está en la tabla
 * se agrega con la metadata que el operador conozca. Un modelo declarado que sí está en la tabla
 * conserva la fila pineada, salvo la ventana y la salida máxima que el operador pise.
 */
export function googleCatalogEntries(options: {
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
} = {}): readonly ModelCatalogEntry[] {
  const entries: ModelCatalogEntry[] = [...googlePinnedEntries()]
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
    endpoints: ["interactions"],
    provenance: {
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
}

/** Proyecta una fila a entrada de catálogo con su procedencia por campo. */
function entryOf(row: GoogleModelRow): ModelCatalogEntry {
  const provenance: Record<string, string> = {
    contextWindow: GOOGLE_TABLE_SOURCE,
    maxOutput: GOOGLE_TABLE_SOURCE,
    endpoints: GOOGLE_TABLE_SOURCE,
    supportsTools: GOOGLE_TABLE_SOURCE,
  }
  if (row.inputModalities !== undefined) provenance.inputModalities = GOOGLE_TABLE_SOURCE
  if (row.reasoning !== undefined) provenance.supportsReasoning = GOOGLE_TABLE_SOURCE
  if (row.status !== undefined) provenance.status = GOOGLE_TABLE_SOURCE
  if (row.releaseDate !== undefined) provenance.releaseDate = GOOGLE_TABLE_SOURCE
  if (row.cost !== undefined) provenance.cost = GOOGLE_TABLE_SOURCE
  return {
    id: row.id,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    endpoints: row.endpoints,
    ...(row.inputModalities === undefined ? {} : { inputModalities: row.inputModalities }),
    supportsTools: row.tools,
    ...(row.reasoning === undefined ? {} : { supportsReasoning: row.reasoning }),
    ...(row.status === undefined ? {} : { status: row.status }),
    ...(row.releaseDate === undefined ? {} : { releaseDate: row.releaseDate }),
    ...(row.cost === undefined ? {} : { cost: row.cost }),
    provenance,
  }
}
