// Rorqual: el harness y el agente, construido sobre la API pública de Stroma.
export { isVeto, VETO, veto } from "./src/contracts.ts"
export type {
  Agent,
  Cli,
  DispatchMode,
  EventStreamOptions,
  FsLimits,
  FsService,
  FsStat,
  HarnessEvent,
  HarnessEvents,
  HarnessEventStream,
  HarnessHookMap,
  HookObserver,
  HookResult,
  HttpAddress,
  HttpRoute,
  HttpServer,
  Llm,
  LlmResponse,
  ManagedSession,
  Message,
  ObserverSource,
  QuarantinedSession,
  RunHandle,
  RunManager,
  RunResult,
  SequencedEvent,
  Session,
  SessionInfo,
  SessionLease,
  SessionRuns,
  SessionStatus,
  SessionStore,
  ToolCall,
  ToolDefinition,
  ToolSet,
  Veto,
  WaterfallOutcome,
} from "./src/contracts.ts"
export { agentComponent, type AgentOptions } from "./src/agent.ts"
export {
  type FileSystemPort,
  type FileSystemStat,
  fsProvider,
  type FsProviderOptions,
  fsTools,
} from "./src/capabilities/fs.ts"
export { cliComponent, type CliOptions } from "./src/cli.ts"
export { HarnessError, HarnessErrorCode } from "./src/errors.ts"
export { eventsComponent, type EventsOptions } from "./src/events.ts"
export {
  httpComponent,
  type HttpOptions,
  type RateLimitOptions,
  type ServeAddress,
  type ServeFn,
} from "./src/http.ts"
export {
  llmProvider,
  type MemorySessionOptions,
  memorySessionProvider,
  type OpenAiCompatibleOptions,
  openAiCompatibleProvider,
  toolsProvider,
} from "./src/providers.ts"
export { runManagerComponent, type RunManagerOptions } from "./src/runs.ts"
export {
  type SessionConfig,
  type SessionFileSystem,
  sessionStoreComponent,
  type SessionStoreOptions,
} from "./src/sessions.ts"
export { sseComponent, type SseOptions } from "./src/sse.ts"
export { calculateTool } from "./src/tools.ts"
