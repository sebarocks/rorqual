import type { Component } from "@stroma/core"
import type { Agent, Message, ToolCall } from "./contracts.ts"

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
    provide: ["agent"],
    apply: async function* (ctx) {
      const agent: Agent = {
        async run(input, { signal } = {}) {
          signal?.throwIfAborted()
          await ctx.session.append({ role: "user", content: input })

          for (let turn = 0; turn < maxTurns; turn++) {
            signal?.throwIfAborted()
            const response = await ctx.llm.complete({
              messages: ctx.session.messages(),
              tools: ctx.tools.list(),
              signal,
            })
            signal?.throwIfAborted()
            const assistantMessage: Message = {
              role: "assistant",
              content: response.content ?? "",
              ...(response.toolCalls ? { toolCalls: response.toolCalls } : {}),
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

async function executeTool(
  ctx: Parameters<NonNullable<Component["apply"]>>[0],
  call: ToolCall,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const result = await ctx.tools.execute(call.name, call.input, signal)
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
