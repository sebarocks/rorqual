// deno-lint-ignore-file no-slow-types

import type { Services } from "@stroma/core"

export interface Message {
  readonly role: "user" | "assistant" | "tool"
  readonly content: string
  readonly toolCallId?: string
  readonly name?: string
  readonly toolCalls?: readonly ToolCall[]
}

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export interface ToolDefinition {
  readonly name: string
  readonly description?: string
  readonly inputSchema?: unknown
  execute(input: unknown, signal?: AbortSignal): unknown | Promise<unknown>
}

export interface ToolSet {
  list(): readonly Omit<ToolDefinition, "execute">[]
  execute(name: string, input: unknown, signal?: AbortSignal): Promise<unknown>
}

export interface Llm {
  complete(input: {
    readonly messages: readonly Message[]
    readonly tools: readonly Omit<ToolDefinition, "execute">[]
    readonly signal?: AbortSignal
  }): Promise<LlmResponse>
}

export interface LlmResponse {
  readonly content?: string | null
  readonly toolCalls?: readonly ToolCall[]
}

export interface Session {
  messages(): readonly Message[]
  append(message: Message): void | Promise<void>
}

export interface Agent {
  run(input: string, options?: { readonly signal?: AbortSignal }): Promise<string>
}

// La ampliación es el mecanismo previsto por Stroma para que la app tipifique sus service keys.
// deno-lint-ignore no-slow-types
declare module "@stroma/core" {
  interface Services {
    llm: Llm
    tools: ToolSet
    session: Session
    agent: Agent
  }
}

export type RorqualServices = Services
