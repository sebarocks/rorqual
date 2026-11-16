import type { Component } from "@stroma/core"
import type {
  Agent,
  CompactionService,
  Llm,
  LlmRequest,
  LlmResponse,
  Message,
  PromptService,
  ToolCall,
} from "./contracts.ts"

export interface AgentOptions {
  readonly maxTurns?: number
}

export function agentComponent(options: AgentOptions = {}): Component {
  const maxTurns = options.maxTurns ?? 20
  if (!Number.isInteger(maxTurns) || maxTurns < 1) {
    throw new RangeError("maxTurns must be a positive integer")
  }

  return {
    inject: ["llm", "tools", "session"],
    // El prompt es opcional: una composición mínima (agente sobre un `session` de memoria) sigue
    // siendo válida y el loop no inventa instrucciones.
    optional: ["prompt", "compaction"],
    provide: ["agent"],
    apply: async function* (ctx) {
      const prompt = ctx.get("prompt") as PromptService | undefined
      const compaction = ctx.get("compaction") as CompactionService | undefined
      const agent: Agent = {
        async run(input, { signal, onTextDelta } = {}) {
          signal?.throwIfAborted()
          // El prompt se confirma **antes** del input del usuario: así el primer commit del
          // `system prompt` queda primero en el `.jsonl` y los refrescos de contexto posteriores
          // aparecen donde tocó. `prepare()` es idempotente: sin cambios no escribe.
          await prompt?.prepare()
          signal?.throwIfAborted()
          await ctx.session.append({ role: "user", content: input })

          for (let turn = 0; turn < maxTurns; turn++) {
            signal?.throwIfAborted()
            await prompt?.prepare()
            // El umbral se comprueba antes de pedir: si el contexto ya no cabe, se corta y la
            // petición de este turno usa el contexto compactado.
            await compaction?.maybeCompact()
            signal?.throwIfAborted()
            const response = await completeTurn(
              ctx.llm,
              {
                messages: ctx.session.context?.() ?? ctx.session.messages(),
                tools: ctx.tools.list(),
                signal,
              },
              onTextDelta,
              signal,
            )
            signal?.throwIfAborted()
            const assistantMessage: Message = {
              role: "assistant",
              content: response.content ?? "",
              ...(response.toolCalls ? { toolCalls: response.toolCalls } : {}),
              // El uso del proveedor queda en el mensaje: es la contabilidad durable del paso y
              // el replay la congela con el resto del transcript.
              ...(response.usage === undefined ? {} : { usage: response.usage }),
            }
            await ctx.session.append(assistantMessage)

            if (!response.toolCalls?.length) return response.content ?? ""
            for (const call of response.toolCalls) {
              signal?.throwIfAborted()
              await executeTool(ctx, call, signal)
            }
          }

          throw new Error(`Agent exceeded the maximum of ${maxTurns} turns`)
        },
      }
      yield ctx.provide("agent", agent)
    },
  }
}

/**
 * Pide una respuesta al modelo, por streaming si el proveedor lo ofrece (M1).
 *
 * El stream es transporte: el loop consume los deltas para avisar al transporte y se queda con la
 * respuesta que trae el cierre, que es exactamente lo que `complete` habría devuelto. Un stream que
 * no cierra, que cierra dos veces o que emite algo que no es un delta es un defecto del proveedor:
 * el turno falla en vez de apuntar un mensaje inventado.
 */
async function completeTurn(
  llm: Llm,
  request: LlmRequest,
  onTextDelta: ((text: string) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<LlmResponse> {
  if (llm.stream === undefined) return await llm.complete(request)

  let response: LlmResponse | undefined
  for await (const event of llm.stream(request)) {
    // La cancelación se comprueba también entre deltas: un stream que sigue enviando no puede
    // mantener vivo un run que ya se abortó.
    signal?.throwIfAborted()
    if (event.type === "content") {
      if (typeof event.text !== "string") {
        throw new TypeError("LLM stream yielded a non-string delta")
      }
      if (event.text.length > 0) onTextDelta?.(event.text)
      continue
    }
    if (event.type === "done") {
      if (response !== undefined) {
        throw new Error("LLM stream yielded more than one done event")
      }
      response = event.response
      continue
    }
    throw new Error(
      `LLM stream yielded an unknown event: ${String((event as { type?: unknown }).type)}`,
    )
  }
  if (response === undefined) throw new Error("LLM stream ended without a done event")
  return response
}

async function executeTool(
  ctx: Parameters<NonNullable<Component["apply"]>>[0],
  call: ToolCall,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const result = await ctx.tools.execute(call.name, call.input, signal, call.id)
    await ctx.session.append({
      role: "tool",
      name: call.name,
      toolCallId: call.id,
      content: stringifyResult(result),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    await ctx.session.append({
      role: "tool",
      name: call.name,
      toolCallId: call.id,
      content: stringifyResult({ error: error instanceof Error ? error.message : String(error) }),
    })
  }
}

function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
