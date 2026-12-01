/**
 * Tabla de metadata de `llm-openai` (M1a).
 *
 * El listado de `/v1/models` solo da ids, `created` y `owned_by`: la ventana, la salida máxima, los
 * endpoints y el soporte de tools no vienen de ahí. Esta tabla es el snapshot pineado del paquete y
 * la fuente de metadata mientras M2 agrega `connect` y el fallback a models.dev.
 *
 * La tabla no es la identidad del modelo: un modelo del despliegue que no figure aquí sigue siendo
 * usable en la ruta `openai` (la entrada la agrega `openAiCatalog` con lo que el operador declara) y
 * en `openai-compatible`, que no tiene catálogo. Un id desconocido en la ruta `openai` falla
 * cerrado con `unknown_model`, en vez de inventar una ventana.
 */
import type { ModelCatalogEntry } from "@rorqual/harness"

/** Procedencia del snapshot; `--show` y `providers list` la publican. */
export const OPENAI_TABLE_SOURCE = "llm-openai@0.1.0"

/**
 * Hash del snapshot pineado (M2).
 *
 * Es el SHA-256 del JSON canónico de las entradas de la tabla, sin overrides del despliegue: la
 * sesión lo graba en su cabecera y `providers list` lo publica. Una prueba del paquete comprueba que
 * el valor corresponde a las filas actuales; regenerarlo es parte del release.
 */
export const OPENAI_TABLE_HASH = "8051ad19fa50038c0a2f66a93ba1902159333d3d9f8d789c8df23992a5054b04"

/**
 * Una fila de la tabla.
 *
 * `chatTools` es una capacidad, no un nombre de modelo: OpenAI no soporta function calling en Chat
 * Completions para GPT-6 Astra, GPT-6.1 Sol ni GPT-6 Luna junto a `reasoning_effort`, y el dialecto
 * falla cerrado con `dialect_unsupported` en vez de degradar en silencio. `endpoints` declara los
 * dialectos que el modelo acepta.
 */
export interface OpenAiModelRow {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
  readonly endpoints: readonly string[]
  readonly chatTools: boolean
  readonly reasoningEffort?: "minimal" | "low" | "medium" | "high"
  readonly reasoningSummary?: "auto" | "concise" | "detailed" | "none"
}

/** Snapshot pineado del paquete; el release lo regenera y lo commitea con su hash (M2). */
const ROWS: readonly OpenAiModelRow[] = [
  {
    id: "gpt-5.2",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-5.2-pro",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses"],
    chatTools: false,
    reasoningEffort: "high",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-5.6",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-5.1",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-5",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-5-mini",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "low",
  },
  {
    id: "gpt-5-nano",
    contextWindow: 400_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "minimal",
  },
  {
    id: "gpt-6",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  // Chat Completions no soporta function calling en estos modelos; el dialecto lo declara y falla
  // cerrado cuando la petición lleva tools (M1a).
  {
    id: "gpt-6-astra",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    endpoints: ["responses"],
    chatTools: false,
    reasoningEffort: "high",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-6.1-sol",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    endpoints: ["responses"],
    chatTools: false,
    reasoningEffort: "high",
    reasoningSummary: "auto",
  },
  // `gpt-6-luna` sí habla chat, pero no con function tools: la API responde 400 y remite a
  // `/v1/responses` (o a `reasoning_effort: "none"`, que apagaría el razonamiento). Chat sigue
  // disponible para una petición sin tools; con tools, el dialecto falla cerrado y nombra la
  // alternativa.
  {
    id: "gpt-6-luna",
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    endpoints: ["responses", "chat"],
    chatTools: false,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "gpt-4.1",
    contextWindow: 1_047_576,
    maxOutput: 32_768,
    endpoints: ["responses", "chat"],
    chatTools: true,
  },
  {
    id: "gpt-4.1-mini",
    contextWindow: 1_047_576,
    maxOutput: 32_768,
    endpoints: ["responses", "chat"],
    chatTools: true,
  },
  {
    id: "gpt-4.1-nano",
    contextWindow: 1_047_576,
    maxOutput: 32_768,
    endpoints: ["responses", "chat"],
    chatTools: true,
  },
  {
    id: "gpt-4o",
    contextWindow: 128_000,
    maxOutput: 16_384,
    endpoints: ["responses", "chat"],
    chatTools: true,
  },
  {
    id: "gpt-4o-mini",
    contextWindow: 128_000,
    maxOutput: 16_384,
    endpoints: ["responses", "chat"],
    chatTools: true,
  },
  {
    id: "o3",
    contextWindow: 200_000,
    maxOutput: 100_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
  {
    id: "o4-mini",
    contextWindow: 200_000,
    maxOutput: 100_000,
    endpoints: ["responses", "chat"],
    chatTools: true,
    reasoningEffort: "medium",
    reasoningSummary: "auto",
  },
]

/** Fila de la tabla para un id exacto, sin normalizar. */
export function openAiModelRow(id: string): OpenAiModelRow | undefined {
  return ROWS.find((row) => row.id === id)
}

/** Filas del snapshot, en el orden del paquete. */
export function openAiModelRows(): readonly OpenAiModelRow[] {
  return ROWS
}

/** Entradas del snapshot pineado, sin overrides del despliegue ni modelo declarado. */
export function openAiPinnedEntries(): readonly ModelCatalogEntry[] {
  return ROWS.map((row) => entryOf(row))
}

/**
 * Completa una entrada descubierta con la metadata de la tabla (M1c).
 *
 * `connect` ya cruza el listado vivo con la tabla, pero un snapshot hecho antes de que el paquete
 * aprendiera una fila no se refresca solo: `gpt-6-luna` llegó al catálogo del despliegue como un id
 * suelto, sin endpoints ni capacidad, y el dialecto automático no tenía con qué preferir Responses.
 * Aquí se rellena el hueco campo a campo —lo descubierto gana— sin cambiar el id ni agregar
 * entradas. Sobre una entrada pineada es idempotente.
 */
export function enrichOpenAiEntry(entry: ModelCatalogEntry): ModelCatalogEntry {
  const row = openAiModelRow(entry.id)
  if (row === undefined) return entry
  const pinned = entryOf(row)
  const params = entry.params === undefined ? pinned.params : { ...pinned.params, ...entry.params }
  const provenance = { ...pinned.provenance, ...entry.provenance }
  return {
    ...pinned,
    ...entry,
    ...(params === undefined ? {} : { params }),
    ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
  }
}

/**
 * Entradas de catálogo de la ruta `openai`.
 *
 * El operador gana: una `contextWindow` declarada por el despliegue (`RORQUAL_CONTEXT_WINDOW`) pisa
 * la de la tabla solo para el modelo del despliegue, y la procedencia lo dice campo a campo. Un
 * modelo declarado que no está en la tabla se agrega con la metadata que el operador conozca; si no
 * declara ninguna, la entrada existe para que la ref resuelva y el medidor cae a su heurística.
 */
export function openAiCatalogEntries(options: {
  readonly model?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
} = {}): readonly ModelCatalogEntry[] {
  const entries: ModelCatalogEntry[] = [...openAiPinnedEntries()]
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
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
    endpoints: ["responses", "chat"],
    params: { "chat.tools": true },
    provenance: {
      ...(options.contextWindow === undefined ? {} : { contextWindow: "deployment" }),
      ...(options.maxOutput === undefined ? {} : { maxOutput: "deployment" }),
    },
  }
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

/** Proyecta una fila a entrada de catálogo con su procedencia por campo. */
function entryOf(row: OpenAiModelRow): ModelCatalogEntry {
  return {
    id: row.id,
    ...(row.contextWindow === 0 ? {} : { contextWindow: row.contextWindow }),
    ...(row.maxOutput === 0 ? {} : { maxOutput: row.maxOutput }),
    endpoints: row.endpoints,
    params: {
      "chat.tools": row.chatTools,
      ...(row.reasoningEffort === undefined ? {} : {
        "reasoning.effort": row.reasoningEffort,
      }),
      ...(row.reasoningSummary === undefined ? {} : {
        "reasoning.summary": row.reasoningSummary,
      }),
    },
    provenance: {
      ...(row.contextWindow === 0 ? {} : { contextWindow: OPENAI_TABLE_SOURCE }),
      ...(row.maxOutput === 0 ? {} : { maxOutput: OPENAI_TABLE_SOURCE }),
      endpoints: OPENAI_TABLE_SOURCE,
      "chat.tools": OPENAI_TABLE_SOURCE,
    },
  }
}
