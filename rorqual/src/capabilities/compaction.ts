/**
 * Backend de compactación por defecto (M9).
 *
 * Implementa `CompactionService` como un componente más: el contrato vive en `contracts.ts` y un
 * despliegue puede montar otro componente con la misma key —o reemplazar el resumen y el corte por
 * el hook `context.before_compact`— sin tocar el store. El store es el dueño del log: valida el
 * corte y persiste la entrada `compaction` cuando el servicio despacha `context.compacted`.
 *
 * El disparo automático es por umbral de la ventana declarada; `/compact` y la ruta HTTP usan
 * `compact()`. La poda de tool results, el overflow recovery y la compactación asíncrona o nativa
 * quedan fuera (P12).
 */
import type { Component } from "../contracts.ts"
import type {
  CompactionAudit,
  CompactionOutcome,
  CompactionRequest,
  CompactionService,
  CompactionStatus,
  HarnessEvents,
  Llm,
  Message,
  Session,
  TokenMeter,
  TokenUsage,
} from "../contracts.ts"
import {
  DEFAULT_MAX_SUMMARY_CHARS,
  leafPath,
  renderSummaryRequest,
  selectCompactionCut,
} from "../compaction.ts"
import { HarnessError } from "../errors.ts"
import type { SessionConfig } from "../sessions.ts"
import { CHARS_PER_TOKEN } from "../tokens.ts"

const DEFAULT_RESERVE_TOKENS = 16 * 1024
const DEFAULT_KEEP_RECENT_TOKENS = 20 * 1024

/** Entrada del sumidero de resumen. */
export interface SummarizeInput {
  readonly sessionId: string
  readonly reason: "manual" | "threshold"
  readonly messages: readonly Message[]
  readonly previousSummary?: string
  readonly instructions?: string
}

/** Resumen producido por el sumidero, con el uso de la llamada si se conoce. */
export interface SummarizeResult {
  readonly summary: string
  readonly usage?: TokenUsage
}

/** Puerto de resumen: por defecto usa el `llm` de la sesión; un despliegue puede sustituirlo. */
export type Summarizer = (input: SummarizeInput) => Promise<SummarizeResult>

export interface CompactionOptions {
  /** Compactación automática por umbral. Por defecto `true`; `/compact` funciona igual. */
  readonly enabled?: boolean
  /** Tokens que se reservean bajo la ventana antes de compactar. Por defecto 16 384. */
  readonly reserveTokens?: number
  /** Tokens recientes que se conservan sin resumir. Por defecto 20 480. */
  readonly keepRecentTokens?: number
  /** Ventana de contexto; gana sobre la que declare el medidor o el proveedor. */
  readonly contextWindowTokens?: number
  /** Sumidero propio: otro modelo, resumen determinista o salida estructurada. */
  readonly summarizer?: Summarizer
  /** Densidad de la estimación al elegir el corte. Por defecto 4 chars/token. */
  readonly charsPerToken?: number
}

/** Publica `compaction` en el árbol de la sesión. */
export function compactionComponent(options: CompactionOptions = {}): Component {
  const enabled = options.enabled ?? true
  const reserveTokens = options.reserveTokens ?? DEFAULT_RESERVE_TOKENS
  if (!Number.isInteger(reserveTokens) || reserveTokens < 0) {
    throw new RangeError("compaction reserveTokens must be a non-negative integer")
  }
  const keepRecentTokens = options.keepRecentTokens ?? DEFAULT_KEEP_RECENT_TOKENS
  if (!Number.isInteger(keepRecentTokens) || keepRecentTokens < 1) {
    throw new RangeError("compaction keepRecentTokens must be a positive integer")
  }
  const contextWindowTokens = options.contextWindowTokens
  if (
    contextWindowTokens !== undefined &&
    (!Number.isInteger(contextWindowTokens) || contextWindowTokens < 1)
  ) {
    throw new RangeError("compaction contextWindowTokens must be a positive integer")
  }
  const charsPerToken = options.charsPerToken
  if (charsPerToken !== undefined && (!Number.isFinite(charsPerToken) || charsPerToken <= 0)) {
    throw new RangeError("compaction charsPerToken must be a positive number")
  }
  const customSummarizer = options.summarizer
  if (enabled !== true && enabled !== false) {
    throw new TypeError("compaction enabled must be a boolean")
  }

  return {
    inject: ["session", "events", "llm", "tokenMeter"],
    provide: ["compaction"],
    apply: async function* (ctx, config) {
      const session = ctx.session as Session
      const sessionId = (config as SessionConfig).id
      if (typeof session.entries !== "function" || typeof session.compaction !== "function") {
        // Falla cerrado: sin el árbol durable no se puede validar el corte ni persistir la frontera.
        throw new HarnessError(
          "not_implemented",
          `Compaction requires a durable session tree: ${sessionId}`,
        )
      }
      const meter = ctx.tokenMeter as TokenMeter
      const events = ctx.events as HarnessEvents
      const llm = ctx.llm as Llm

      const limitOf = (): {
        readonly measurement: ReturnType<TokenMeter["measure"]>
        readonly limit?: number
      } => {
        const measurement = meter.measure()
        return { measurement, limit: contextWindowTokens ?? measurement.limit }
      }
      const thresholdOf = (limit: number): number => Math.max(0, limit - reserveTokens)
      const summarizer = customSummarizer ??
        defaultSummarizer(
          llm,
          () => summaryCharBudget(limitOf().limit, reserveTokens, charsPerToken ?? CHARS_PER_TOKEN),
        )

      const compact = async (
        reason: "manual" | "threshold",
        instructions?: string,
      ): Promise<CompactionOutcome> => {
        const { measurement, limit } = limitOf()
        const effectiveKeepRecent = limit !== undefined && thresholdOf(limit) > 0
          ? Math.min(keepRecentTokens, Math.max(1, Math.floor(thresholdOf(limit) / 2)))
          : keepRecentTokens
        const path = leafPath(session.entries?.() ?? [])
        const cut = selectCompactionCut(path, effectiveKeepRecent, charsPerToken)
        if (cut === undefined) {
          return { status: "skipped", reason: "nothing to compact" }
        }
        const request: CompactionRequest = {
          sessionId,
          reason,
          messages: cut.messagesToSummarize,
          tokensBefore: measurement.contextTokens,
          firstKeptEntryId: cut.firstKeptEntryId,
          ...(instructions === undefined ? {} : { instructions }),
        }
        const dispatched = await events.waterfall("context.before_compact", request)
        if (dispatched.status === "vetoed") {
          return {
            status: "skipped",
            reason: dispatched.reason ?? "compaction cancelled by an observer",
          }
        }
        let summary: string
        let firstKeptEntryId: string | null = cut.firstKeptEntryId
        let usage: TokenUsage | undefined
        const replacement = dispatched.value.result
        if (replacement !== undefined) {
          summary = replacement.summary
          firstKeptEntryId = replacement.firstKeptEntryId ?? cut.firstKeptEntryId
        } else {
          const previousSummary = session.compaction?.()?.summary
          try {
            const result = await summarizer({
              sessionId,
              reason,
              messages: dispatched.value.messages,
              ...(previousSummary === undefined ? {} : { previousSummary }),
              ...(instructions === undefined ? {} : { instructions }),
            })
            if (result.summary.trim().length === 0) {
              throw new Error("the summarizer returned an empty summary")
            }
            summary = result.summary
            usage = result.usage
          } catch (error) {
            // Un resumen fallido no escribe registro: el run sigue con el contexto intacto.
            return {
              status: "failed",
              reason: error instanceof Error ? error.message : String(error),
            }
          }
        }
        const audit: CompactionAudit = {
          sessionId,
          reason,
          summary,
          firstKeptEntryId,
          tokensBefore: measurement.contextTokens,
          ...(usage === undefined ? {} : { usage }),
        }
        try {
          await events.serial("context.compacted", audit)
        } catch (error) {
          return {
            status: "failed",
            reason: error instanceof Error ? error.message : String(error),
          }
        }
        // El hook `serial` no propaga errores de observador; si el store no llegó a escribir la
        // frontera, la operación no puede darse por completada.
        const persisted = session.compaction?.()
        if (persisted === undefined || persisted.summary !== summary) {
          return {
            status: "failed",
            reason: "the session store did not persist the compaction",
          }
        }
        return {
          status: "completed",
          summary,
          firstKeptEntryId,
          tokensBefore: measurement.contextTokens,
        }
      }

      const service: CompactionService = {
        compact: (input) => compact("manual", input?.instructions),
        maybeCompact(): Promise<CompactionOutcome | undefined> {
          if (!enabled) return Promise.resolve(undefined)
          const { measurement, limit } = limitOf()
          if (limit === undefined) return Promise.resolve(undefined)
          if (measurement.contextTokens <= thresholdOf(limit)) return Promise.resolve(undefined)
          return compact("threshold")
        },
        status(): CompactionStatus {
          const { measurement, limit } = limitOf()
          const compaction = session.compaction?.()
          return {
            enabled,
            contextTokens: measurement.contextTokens,
            ...(limit === undefined ? {} : { limit, threshold: thresholdOf(limit) }),
            ...(compaction === undefined ? {} : { compaction }),
          }
        },
      }
      yield ctx.provide("compaction", service)
    },
  }
}

/** Presupuesto conservador de caracteres para la llamada de resumen según la ventana. */
function summaryCharBudget(
  limit: number | undefined,
  reserveTokens: number,
  charsPerToken: number,
): number {
  if (limit === undefined) return DEFAULT_MAX_SUMMARY_CHARS
  const usable = Math.max(0, limit - reserveTokens)
  const basis = usable > 0 ? usable : limit
  // Densidad conservadora (~1.5 chars/token cuando charsPerToken=4) para absorber textos densos
  // (JSON, código, no-ASCII) sin que la propia llamada de resumen desborde la ventana.
  const conservativeDensity = Math.min(charsPerToken, 2) * 0.75
  return Math.max(1, Math.floor(basis * conservativeDensity))
}

/** Sumidero por defecto: una llamada `complete` al proveedor de la sesión, sin streaming. */
function defaultSummarizer(llm: Llm, budget: () => number): Summarizer {
  return async (input) => {
    const response = await llm.complete({
      messages: [{
        role: "user",
        content: renderSummaryRequest({
          messages: input.messages,
          maxChars: budget(),
          ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
          ...(input.previousSummary === undefined
            ? {}
            : { previousSummary: input.previousSummary }),
        }),
      }],
      tools: [],
    })
    return {
      summary: response.content ?? "",
      ...(response.usage === undefined ? {} : { usage: response.usage }),
    }
  }
}
