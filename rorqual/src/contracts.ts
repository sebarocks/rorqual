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

export interface SessionInfo {
  readonly id: string
  readonly createdAt: string
}

export interface ManagedSession extends SessionInfo {
  readonly session: Session
  readonly agent: Agent
  readonly tools: ToolSet
  onMessage(listener: (message: Message) => void): () => void
  dispose(): Promise<void>
}

export interface SessionStore {
  create(): Promise<ManagedSession>
  get(id: string): ManagedSession | undefined
  list(): readonly SessionInfo[]
  remove(id: string): Promise<boolean>
}

export type HarnessEvent =
  | { readonly type: "session.created"; readonly sessionId: string }
  | { readonly type: "session.deleted"; readonly sessionId: string }
  | {
    readonly type: "run.started"
    readonly sessionId: string
    readonly runId: string
    readonly input: string
  }
  | {
    readonly type: "run.message"
    readonly sessionId: string
    readonly runId: string
    readonly message: Message
  }
  | {
    readonly type: "tool.call"
    readonly sessionId: string
    readonly runId: string
    readonly call: ToolCall
  }
  | {
    readonly type: "tool.result"
    readonly sessionId: string
    readonly runId: string
    readonly message: Message
  }
  | {
    readonly type: "run.completed"
    readonly sessionId: string
    readonly runId: string
    readonly answer: string
  }
  | {
    readonly type: "run.failed"
    readonly sessionId: string
    readonly runId: string
    readonly error: string
  }
  | { readonly type: "run.cancelled"; readonly sessionId: string; readonly runId: string }

export interface HarnessEvents {
  publish(event: HarnessEvent): void
  subscribe(listener: (event: HarnessEvent) => void): () => void
}

export interface RunResult {
  readonly status: "completed" | "cancelled" | "failed"
  readonly answer?: string
  readonly error?: string
}

export interface RunHandle {
  readonly id: string
  readonly sessionId: string
  readonly done: Promise<RunResult>
}

export interface RunManager {
  start(sessionId: string, input: string): RunHandle
  cancel(sessionId: string): boolean
  active(sessionId: string): RunHandle | undefined
  removeSession(sessionId: string): Promise<boolean>
}

export interface Cli {
  run(): Promise<void>
}

// La ampliación es el mecanismo previsto por Stroma para que la app tipifique sus service keys.
// deno-lint-ignore no-slow-types
declare module "@stroma/core" {
  interface Services {
    llm: Llm
    tools: ToolSet
    session: Session
    agent: Agent
    sessionStore: SessionStore
    events: HarnessEvents
    runManager: RunManager
    cli: Cli
  }
}

export type RorqualServices = Services
