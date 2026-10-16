// Rorqual: el harness y el agente, construido sobre la API pública de Stroma.
export { isJsonSerializable, isVeto, UNSERIALIZABLE, VETO, veto } from "./src/contracts.ts"
export type {
  Agent,
  ApprovalDecision,
  ApprovalOperation,
  ApprovalOutcome,
  ApprovalRequest,
  ApprovalService,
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
  ShellLimits,
  ShellResult,
  ShellRunRequest,
  ShellService,
  ToolApproval,
  ToolCall,
  ToolDefinition,
  ToolExecutionDecision,
  ToolExecutionRequest,
  ToolSet,
  ToolSummary,
  Veto,
  WaterfallOutcome,
  WebFetchRequest,
  WebLimits,
  WebResponse,
  WebService,
} from "./src/contracts.ts"
export { agentComponent, type AgentOptions } from "./src/agent.ts"
export {
  approvalComponent,
  type ApprovalOptions,
  type ApprovalPolicy,
  type ApprovalPolicyContext,
  MAX_TIMEOUT_MS,
} from "./src/capabilities/approval.ts"
export {
  type FileSystemPort,
  type FileSystemStat,
  fsProvider,
  type FsProviderOptions,
  fsTools,
} from "./src/capabilities/fs.ts"
// Puerto de rutas compartido por las capacidades acotadas a roots (`fs` y el `cwd` de `shell`).
export type { PathPort } from "./src/capabilities/paths.ts"
export {
  type CommandRunner,
  type CommandRunOutput,
  type CommandRunSpec,
  shellProvider,
  type ShellProviderOptions,
  shellTools,
} from "./src/capabilities/shell.ts"
export {
  type WebFetchOutput,
  type WebFetchPort,
  webProvider,
  type WebProviderOptions,
  type WebResolver,
  webTools,
} from "./src/capabilities/web.ts"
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
  type ToolsProviderOptions,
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
