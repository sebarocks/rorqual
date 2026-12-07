/**
 * Búsqueda de tools diferidas (M12.3).
 *
 * `toolSearchComponent` registra `tool_search`: busca entre las tools `deferred` que la sesión
 * todavía no ve y las expone con `ToolSet.expose`. El modelo las recibe en la petición siguiente,
 * con su esquema, así que la búsqueda no gasta contexto en esquemas que no se van a usar.
 *
 * El ranking es léxico y sin dependencias: coincidencia exacta de nombre, prefijo, subcadena y
 * tokens de la descripción. BM25 y los índices propios quedan para P15 si el léxico no alcanza.
 */
import type { Component } from "@rorqual/stroma"
import type { ToolDefinition } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"

const DEFAULT_MAX_RESULTS = 8
const MAX_RESULTS_LIMIT = 50

export interface ToolSearchOptions {
  /** Resultados devueltos por búsqueda; por defecto 8, como máximo 50. */
  readonly maxResults?: number
}

export function toolSearchComponent(options: ToolSearchOptions = {}): Component {
  const maxResults = readMaxResults(options.maxResults ?? DEFAULT_MAX_RESULTS)
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      const search: ToolDefinition = {
        name: "tool_search",
        // Expone tools en el registro del árbol que la registró: heredarla dejaría al hijo cambiar
        // la superficie del padre (M11, D198).
        authority: "service",
        description:
          "Search tools that are not listed yet by keyword. Matches become available on the next turn; use it when the tool you need is not in the current list.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Keywords of the tool name or description.",
            },
          },
          required: ["query"],
          additionalProperties: false,
        },
        execute(input) {
          const query = readQuery(input)
          const visible = new Set(ctx.tools.list().map((tool) => tool.name))
          const candidates = ctx.tools.definitions().filter((tool) =>
            tool.exposure === "deferred" && !visible.has(tool.name)
          )
          const matches = rank(query, candidates).slice(0, maxResults)
          ctx.tools.expose(matches.map((tool) => tool.name))
          return {
            tools: matches.map((tool) => ({
              name: tool.name,
              ...(tool.description === undefined ? {} : { description: tool.description }),
            })),
          }
        },
      }
      yield ctx.tools.register(search)
    },
  }
}

function readQuery(input: unknown): string {
  if (!isRecord(input) || typeof input.query !== "string") {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "tool_search requires a query string")
  }
  const query = input.query.trim()
  if (query.length === 0) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "tool_search requires a non-empty query")
  }
  return query
}

function rank(query: string, tools: readonly ToolDefinition[]): readonly ToolDefinition[] {
  const tokens = tokenize(query)
  if (tokens.length === 0) return []
  return [...tools]
    .map((tool) => ({ tool, score: score(tokens, tool) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) =>
      right.score - left.score || left.tool.name.localeCompare(right.tool.name)
    )
    .map((entry) => entry.tool)
}

function score(tokens: readonly string[], tool: ToolDefinition): number {
  const name = fold(tool.name)
  const description = fold(tool.description ?? "")
  let total = 0
  for (const token of tokens) {
    if (name === token) total += 100
    else if (name.startsWith(token)) total += 60
    else if (name.includes(token)) total += 30
    if (description.includes(token)) total += 5
  }
  if (tokens.length > 1 && tokens.every((token) => name.includes(token))) total += 40
  return total
}

function tokenize(query: string): readonly string[] {
  return fold(query).split(/[^a-z0-9_]+/).filter((token) => token.length > 0)
}

/** Normaliza mayúsculas y diacríticos: «Búsqueda» y «busqueda» son la misma consulta. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
}

function readMaxResults(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_RESULTS_LIMIT) {
    throw new RangeError(`maxResults must be an integer between 1 and ${MAX_RESULTS_LIMIT}`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
