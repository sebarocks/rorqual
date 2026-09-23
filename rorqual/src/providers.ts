import type { Component } from "@stroma/core"
import type { Llm, Message, Session, ToolDefinition, ToolSet } from "./contracts.ts"

export function llmProvider(llm: Llm): Component {
  return {
    inject: [],
    provide: ["llm"],
    apply: async function* (ctx) {
      yield ctx.provide("llm", llm)
    },
  }
}

export function toolsProvider(definitions: readonly ToolDefinition[]): Component {
  const tools: ToolSet = {
    list: () =>
      definitions.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    async execute(name, input, signal) {
      const tool = definitions.find((definition) => definition.name === name)
      if (!tool) throw new Error(`Unknown tool: ${name}`)
      signal?.throwIfAborted()
      return await tool.execute(input, signal)
    },
  }
  return {
    inject: [],
    provide: ["tools"],
    apply: async function* (ctx) {
      yield ctx.provide("tools", tools)
    },
  }
}

export function memorySessionProvider(): Component {
  const history: Message[] = []
  const session: Session = {
    messages: () => history.slice(),
    append: (message) => {
      history.push(message)
    },
  }
  return {
    inject: [],
    provide: ["session"],
    apply: async function* (ctx) {
      yield ctx.provide("session", session)
    },
  }
}
