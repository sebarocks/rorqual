/**
 * Medidor de tokens de la sesión (M8).
 *
 * Publica `tokenMeter` como proyección de lo que ya está en el transcript: el uso del proveedor
 * viaja en cada mensaje `assistant` y la cola no medida se estima con la heurística de 4
 * chars/token. La compactación y las extensiones lo inyectan; la vista del store calcula lo mismo
 * con los helpers puros cuando la sesión no está montada.
 *
 * La ventana se toma de `options.contextWindowTokens` o de la metadata que declara el proveedor
 * (`llm.model.contextWindow`). No hay catálogo de modelos ni coste.
 */
import type { Component } from "@rorqual/stroma"
import type { Llm, Message, TokenMeasurement, TokenMeter, ToolSummary } from "../contracts.ts"
import { measureContext, usageTotals } from "../tokens.ts"

export interface TokenMeterOptions {
  /** Ventana de contexto en tokens; gana sobre la que declare el proveedor. */
  readonly contextWindowTokens?: number
  /** Densidad de la estimación de respaldo. Por defecto 4 chars/token. */
  readonly charsPerToken?: number
  /**
   * Estimador propio. Recibe el contexto, las tools y la densidad, y devuelve la medición completa;
   * permite enchufar un tokenizer real sin tocar el medidor ni la compactación.
   */
  readonly estimate?: (
    messages: readonly Message[],
    tools: readonly ToolSummary[],
    charsPerToken: number,
  ) => TokenMeasurement
}

/** Publica `tokenMeter` en el árbol de la sesión. */
export function tokenMeterComponent(options: TokenMeterOptions = {}): Component {
  const contextWindowTokens = options.contextWindowTokens
  if (
    contextWindowTokens !== undefined &&
    (!Number.isInteger(contextWindowTokens) || contextWindowTokens < 1)
  ) {
    throw new RangeError("contextWindowTokens must be a positive integer")
  }
  const charsPerToken = options.charsPerToken ?? 4
  if (!Number.isFinite(charsPerToken) || charsPerToken <= 0) {
    throw new RangeError("charsPerToken must be a positive number")
  }
  const estimator = options.estimate

  return {
    inject: ["session", "tools"],
    // El proveedor es opcional: sin `llm` no hay ventana declarada y el medidor sigue midiendo.
    optional: ["llm"],
    provide: ["tokenMeter"],
    apply: async function* (ctx) {
      const measure = (): TokenMeasurement => {
        const messages = ctx.session.context?.() ?? ctx.session.messages()
        const tools = ctx.tools.list()
        const declared = (ctx.get("llm") as Llm | undefined)?.model?.contextWindow
        const limit = contextWindowTokens ?? declared
        const base = estimator !== undefined
          ? estimator(messages, tools, charsPerToken)
          : measureContext(messages, { tools, charsPerToken })
        if (limit === undefined || base.limit !== undefined) return base
        return { ...base, limit }
      }
      const meter: TokenMeter = {
        measure,
        totals: () => usageTotals(ctx.session.messages()),
      }
      yield ctx.provide("tokenMeter", meter)
    },
  }
}
