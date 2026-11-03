// Rorqual: el harness y el agente, construido sobre la API pública de Stroma.
export {
  isJsonSerializable,
  isVeto,
  PLATFORM_CAPABILITIES,
  readPlatformCapabilities,
  UNSERIALIZABLE,
  VETO,
  veto,
} from "./src/contracts.ts"
export type {
  Agent,
  ApprovalDecision,
  ApprovalOperation,
  ApprovalOutcome,
  ApprovalPolicy,
  ApprovalPolicyContext,
  ApprovalPolicyUpdate,
  ApprovalRequest,
  ApprovalService,
  Cli,
  CreateComponentInput,
  CreateComponentResult,
  DispatchMode,
  EventStreamOptions,
  ExtensionArtifact,
  ExtensionInfo,
  ExtensionRecord,
  Extensions,
  ExtensionState,
  ExtensionStore,
  ExtensionStoreFactory,
  FsLimits,
  FsPolicyUpdate,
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
  OperationMetadata,
  PlatformCapabilities,
  PlatformCapability,
  QuarantinedSession,
  Reversibility,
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
  ShellPolicyUpdate,
  ShellResult,
  ShellRunRequest,
  ShellService,
  ToolApproval,
  ToolCall,
  ToolDefinition,
  ToolExecutionDecision,
  ToolExecutionRequest,
  ToolExecutionResult,
  ToolSet,
  ToolSummary,
  Veto,
  WaterfallOutcome,
  WebFetchRequest,
  WebLimits,
  WebPolicyUpdate,
  WebResponse,
  WebService,
} from "./src/contracts.ts"
export { agentComponent, type AgentOptions } from "./src/agent.ts"
export {
  approvalComponent,
  type ApprovalOptions,
  MAX_TIMEOUT_MS,
} from "./src/capabilities/approval.ts"
export {
  checkSource,
  contentVersion,
  EXTENSION_MAX_KEYS,
  EXTENSION_MAX_PER_SESSION,
  EXTENSION_SOURCE_MAX_BYTES,
  previewSource,
  readCreateInput,
} from "./src/capabilities/extension-source.ts"
export {
  createComponentTool,
  extensionCleanupComponent,
  type ExtensionCleanupOptions,
  extensionHostComponent,
  type ExtensionHostOptions,
  listComponentsTool,
  removeComponentTool,
} from "./src/capabilities/extensions.ts"
export {
  type FileSystemPort,
  type FileSystemStat,
  fsProvider,
  type FsProviderOptions,
  fsTools,
} from "./src/capabilities/fs.ts"
// Puerto de rutas compartido por las capacidades acotadas a roots (`fs` y el `cwd` de `shell`).
export type { PathPort, PathStyle } from "./src/capabilities/paths.ts"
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
  webTools,
} from "./src/capabilities/web.ts"
export { cliComponent, type CliOptions, type StdinPort } from "./src/cli.ts"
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
  SESSION_FORMAT_VERSION,
  type SessionConfig,
  type SessionFileSystem,
  sessionStoreComponent,
  type SessionStoreOptions,
} from "./src/sessions.ts"
export { sseComponent, type SseOptions } from "./src/sse.ts"
export { calculateTool } from "./src/tools.ts"
