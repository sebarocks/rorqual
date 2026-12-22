// Rorqual: el harness y el agente, construido sobre la API pública de Stroma.
export {
  asFsVersion,
  EXECUTION_MODES,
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
  AgentRunOptions,
  ApprovalArtifact,
  ApprovalAudit,
  ApprovalDecision,
  ApprovalDecisionSource,
  ApprovalOperation,
  ApprovalOutcome,
  ApprovalPolicy,
  ApprovalPolicyContext,
  ApprovalPolicyUpdate,
  ApprovalRequest,
  ApprovalRule,
  ApprovalRuleStore,
  ApprovalScope,
  ApprovalService,
  ArtifactFile,
  ArtifactObject,
  ArtifactReader,
  ArtifactStore,
  ArtifactTree,
  AuthorityCeiling,
  CapabilityReport,
  CapabilityState,
  CapabilityValue,
  CatalogChange,
  CatalogDiff,
  CatalogSnapshot,
  Cli,
  CompactionAudit,
  CompactionInfo,
  CompactionOutcome,
  CompactionReason,
  CompactionRequest,
  CompactionService,
  CompactionStatus,
  CompositionResolver,
  ConfinedCommand,
  ContainmentEnforcement,
  ContainmentReport,
  ContainmentService,
  CreateComponentInput,
  CredentialRef,
  CredentialResolver,
  DeploymentApproval,
  DialectContext,
  DispatchMode,
  EventStreamOptions,
  ExecutionMode,
  ExecutionModeAvailability,
  ExecutionModesReport,
  ExtensionDeployInfo,
  ExtensionDeployment,
  ExtensionFormat,
  ExtensionInfo,
  ExtensionIntent,
  ExtensionLink,
  ExtensionManifest,
  ExtensionMount,
  ExtensionProvenance,
  ExtensionRecord,
  Extensions,
  ExtensionScope,
  ExtensionState,
  ExtensionStore,
  ExtensionStoreFactory,
  ExternalToolCall,
  ExternalTurnOptions,
  FsBackend,
  FsEditIntentRequest,
  FsEditRequest,
  FsEditResult,
  FsFeatures,
  FsInfo,
  FsIntentDecision,
  FsLimits,
  FsMutationResult,
  FsObservation,
  FsObserved,
  FsPatchFailure,
  FsPatchFileResult,
  FsPatchResult,
  FsPolicyUpdate,
  FsService,
  FsStat,
  FsTarget,
  FsVersion,
  FsWriteIntent,
  FsWriteIntentRequest,
  FsWriteResult,
  HarnessEvent,
  HarnessEvents,
  HarnessEventStream,
  HarnessHookMap,
  HookObserver,
  HookResult,
  HttpAccess,
  HttpAddress,
  HttpAdmissionContext,
  HttpAdmissionOutcome,
  HttpCarrier,
  HttpFacts,
  HttpInterceptor,
  HttpObservation,
  HttpObserve,
  HttpPipeline,
  HttpRequestContext,
  HttpResponder,
  HttpSurfaceRoute,
  HttpUpgradeHandler,
  HttpWire,
  Llm,
  LlmCache,
  LlmCatalog,
  LlmDialect,
  LlmDialects,
  LlmModelInfo,
  LlmReplay,
  LlmRequest,
  LlmResponse,
  LlmRoutes,
  LlmServed,
  LlmStreamEvent,
  LlmTransport,
  LlmTurn,
  ManagedSession,
  McpCallResult,
  McpServerInfo,
  McpServerStatus,
  McpToolDescriptor,
  Message,
  ModelCatalogEntry,
  ModelCatalogSource,
  ModelInfo,
  ModelRef,
  ModelResolveOptions,
  ModelsDevMapping,
  ModelService,
  ObserverSource,
  OperationMetadata,
  PlatformCapabilities,
  PlatformCapability,
  Principal,
  ProfileArtifactDescriptor,
  PromptContribution,
  PromptSection,
  PromptService,
  PromptSnapshot,
  ProviderCatalogInfo,
  ProviderConnectContext,
  ProviderConnectResult,
  ProviderContribution,
  QuarantinedSession,
  ResolvedPreset,
  Reversibility,
  RoutePreset,
  RunHandle,
  RunManager,
  RunResult,
  SandboxBackend,
  SandboxCommand,
  SandboxPolicy,
  SandboxRequest,
  SandboxVerdict,
  SequencedEvent,
  Session,
  SessionBlocked,
  SessionCreateOptions,
  SessionEntryInfo,
  SessionInfo,
  SessionLease,
  SessionMcpServer,
  SessionOpenOptions,
  SessionRuns,
  SessionStatus,
  SessionStore,
  SessionSummary,
  SessionUsage,
  SessionView,
  ShellLimits,
  ShellPolicyUpdate,
  ShellResult,
  ShellRunRequest,
  ShellService,
  SkillDefinition,
  SkillDiagnostic,
  SkillsService,
  SkillSummary,
  SubagentPreset,
  SubagentRequest,
  SubagentResult,
  SubagentService,
  TokenMeasurement,
  TokenMeter,
  TokenUsage,
  ToolApproval,
  ToolCall,
  ToolDefinition,
  ToolExecutionDecision,
  ToolExecutionRequest,
  ToolExecutionResult,
  ToolExposure,
  ToolSet,
  ToolSummary,
  TransportFrame,
  TransportFraming,
  TransportRequest,
  TransportResponse,
  Veto,
  WaterfallOutcome,
  WebFetchRequest,
  WebLimits,
  WebPolicyUpdate,
  WebResponse,
  WebService,
  WorkspaceGroup,
} from "./src/contracts.ts"
export {
  agentComponent,
  type AgentLoopOptions,
  type AgentLoopResult,
  type AgentOptions,
  runLoop,
} from "./src/agent.ts"
export { promptComponent, type PromptOptions } from "./src/capabilities/prompt.ts"
export {
  environmentContextComponent,
  type EnvironmentOptions,
} from "./src/capabilities/environment.ts"
export { instructionsComponent, type InstructionsOptions } from "./src/capabilities/instructions.ts"
export { SKILL_FILE, skillsComponent, type SkillsOptions } from "./src/capabilities/skills.ts"
export {
  parseSkillFile,
  SKILL_MAX_COMPATIBILITY,
  SKILL_MAX_DESCRIPTION,
  SKILL_MAX_NAME,
  SKILL_NAME_PATTERN,
  type SkillFrontmatter,
  type SkillParseDiagnostic,
  type SkillParseResult,
} from "./src/capabilities/skills-frontmatter.ts"
export { tokenMeterComponent, type TokenMeterOptions } from "./src/capabilities/meter.ts"
export {
  compactionComponent,
  type CompactionOptions,
  type SummarizeInput,
  type Summarizer,
  type SummarizeResult,
} from "./src/capabilities/compaction.ts"
export {
  type CompactionCut,
  conversationEntries,
  leafPath,
  MAX_TOOL_RESULT_CHARS,
  renderSummaryRequest,
  selectCompactionCut,
  serializeConversation,
  SUMMARY_TEMPLATE,
} from "./src/compaction.ts"
export {
  capabilitiesComposition,
  type CapabilitiesCompositionOptions,
  type CapabilityOptions,
  creatorComposition,
  defaultComposition,
  type DefaultCompositionOptions,
  defaultNodes,
  delegatingComposition,
  minimalCompositionEntry,
  SESSION_STORE_KEYS,
  type SessionCompositionEntry,
  type SessionNode,
  sessionNode,
  sessionNodes,
} from "./src/composition.ts"
export {
  approvalComponent,
  type ApprovalOptions,
  MAX_TIMEOUT_MS,
} from "./src/capabilities/approval.ts"
export {
  compositionResolver,
  type CompositionResolverOptions,
  subagentComponent,
  type SubagentOptions,
  subagentTool,
  type SubagentToolOptions,
} from "./src/capabilities/subagent.ts"
export {
  approvalRulesComponent,
  type ApprovalRulesOptions,
  jsonlApprovalRuleStore,
  type JsonlApprovalRuleStoreOptions,
} from "./src/capabilities/approval-rules.ts"
export {
  checkSource,
  contentVersion,
  EXTENSION_MAX_KEYS,
  EXTENSION_SOURCE_MAX_BYTES,
  readCreateInput,
  readFiles,
  readFormat,
  readLink,
  readMount,
} from "./src/capabilities/extension-source.ts"
export {
  ARTIFACT_ENTRY,
  ARTIFACT_MAX_FILE_BYTES,
  ARTIFACT_MAX_FILES,
  ARTIFACT_MAX_PATH_LENGTH,
  ARTIFACT_MAX_TREE_BYTES,
  artifactEntry,
  type ArtifactFileRecord,
  artifactTreeBytes,
  artifactTreeHash,
  artifactTreeRecords,
  readArtifactFile,
  readArtifactTree,
} from "./src/capabilities/artifact-tree.ts"
export {
  artifactImporter,
  artifactReader,
  withArtifactKey,
} from "./src/capabilities/artifact-mount.ts"
export { collectArtifacts, type GcOptions, type GcResult } from "./src/capabilities/artifact-gc.ts"
export {
  type InstallPlanOptions,
  type InstallPlanView,
  planChangedError,
  resolveInstallPlan,
} from "./src/capabilities/install-plan.ts"
export {
  type ApprovedClosure,
  type ApprovedClosureScopeKeys,
  type ProfilePlanInput,
  readApprovedClosure,
  readApprovedClosureHashes,
  readApprovedClosureScopeKeys,
  resolveProfilePlan,
  resolveStoredProfilePlan,
  sealProfilePlan,
  serializeClosure,
  verifyApprovedClosure,
} from "./src/capabilities/profile-plan.ts"
export {
  type Closure,
  type ClosureDiff,
  ClosureError,
  type ClosureErrorCode,
  type ClosureInput,
  type ClosureNode,
  type DeclaredNode,
  diffClosures,
  type InstalledNode,
  type NodeLink,
  type NodeMount,
  resolveClosure,
} from "./src/capabilities/closure.ts"
export {
  analyzeSource,
  capabilityReportFor,
  mergeCapabilityReports,
  STATIC_BUILDER,
  staticBuilder,
  summarizeCapabilities,
} from "./src/capabilities/extension-build.ts"
export {
  EXTENSION_BUNDLE_MAX_BYTES,
  EXTENSION_MAX_EFFECTS,
  manifestFromCreateInput,
  manifestToCreateInput,
  manifestTree,
  readCapabilityReport,
  readExtensionManifest,
  unverifiedReport,
} from "./src/capabilities/extension-manifest.ts"
export {
  type AuthoringToolOptions,
  authoringTools,
} from "./src/capabilities/extension-authoring.ts"
export {
  type ExtensionIndex,
  type ExtensionIndexEntry,
  readExtensionIndex,
} from "./src/capabilities/extension-index.ts"
export {
  EXTENSION_INSTALL_KIND,
  type ExtensionDeployToolOptions,
  installExtensionTool,
  listExtensionsTool,
  removeExtensionTool,
} from "./src/capabilities/extension-tools.ts"
export {
  containmentProvider,
  containmentReport,
  readExecutionMode,
  resolveContainment,
} from "./src/capabilities/containment.ts"
export {
  EXTENSION_MAX_PER_PROFILE,
  extensionHostComponent,
  type ExtensionHostOptions,
} from "./src/capabilities/extensions.ts"
export {
  profileExtensionHostComponent,
  type ProfileExtensionHostOptions,
} from "./src/capabilities/profile-extension-host.ts"
export { HARNESS_VERSION } from "./src/version.ts"
export {
  installProfileArtifact,
  type ProfileInstallOptions,
  type ProfileInstallResult,
  type ProfileRemoveOptions,
  type ProfileRemoveResult,
  removeProfileArtifact,
} from "./src/capabilities/profile-install.ts"
export { mcpClientComponent } from "./src/capabilities/mcp.ts"
export { mcpSessionComponent, type McpSessionOptions } from "./src/capabilities/mcp-session.ts"
export {
  MCP_MAX_DETAILS_CHARS,
  MCP_MAX_RESULT_BYTES,
  mcpToolsComponent,
  type McpToolsOptions,
} from "./src/capabilities/mcp-tools.ts"
export { toolSearchComponent, type ToolSearchOptions } from "./src/capabilities/tool-search.ts"
export { fsProvider, type FsProviderOptions } from "./src/capabilities/fs.ts"
export {
  fsByteTools,
  fsDirTools,
  fsLinkTools,
  fsMoveTools,
  fsPatchTools,
  fsTools,
  fsWriteTools,
} from "./src/capabilities/fs-tools.ts"
export { fsObservationPolicy } from "./src/capabilities/fs-observation.ts"
export {
  type FileSystemStat,
  localFileSystemBackend,
  type LocalFileSystemBackendOptions,
  type LocalFileSystemPort,
} from "./src/capabilities/fs-local.ts"
// Puerto de rutas compartido por el backend local de `fs` y por el `cwd` de `shell`.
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
export {
  createMcpClient,
  MCP_CALL_TIMEOUT_MS,
  MCP_CLIENT_NAME,
  MCP_CLIENT_VERSION,
  MCP_INITIALIZE_TIMEOUT_MS,
  MCP_MAX_LINE_BYTES,
  MCP_MAX_PAGES,
  MCP_MAX_SERVERS,
  MCP_MAX_TOOLS_PER_SERVER,
  MCP_PROTOCOL_VERSION,
  type McpCatalog,
  type McpClientOptions,
  type McpServerConfig,
  publicToolName,
} from "./src/mcp-client.ts"
export {
  childEnvironment,
  createHttpTransport,
  createStdioTransport,
  DEFAULT_MAX_RESPONSE_BYTES,
  type HttpTransportOptions,
  type McpHttpConfig,
  type McpProcess,
  type McpStdioConfig,
  type McpStdioPort,
  type McpTransportConfig,
  type StdioTransportOptions,
} from "./src/mcp-transport.ts"
export { acpServerComponent, type AcpServerOptions, agentCapabilities } from "./src/acp/server.ts"
export { AcpConnection, type AcpDispatcher, AcpError } from "./src/acp/connection.ts"
export {
  ACP_APPROVAL_TIMEOUT_MS,
  AcpSessions,
  type AcpSessionsOptions,
  decisionOf,
  lexically,
  permissionOptions,
  reportIgnoredServers,
  type SessionParams,
  type SessionSummaryLine,
  validateSessionParams,
} from "./src/acp/session.ts"
export {
  ACP_PROTOCOL_VERSION,
  type AgentCapabilities,
  type ContentBlock as AcpContentBlock,
  type SessionUpdate,
  type StopReason,
  type ToolCall as AcpToolCall,
  type ToolCallUpdate as AcpToolCallUpdate,
} from "./src/acp/protocol.ts"
export { cliComponent, type CliOptions, type StdinPort } from "./src/cli.ts"
export {
  type CliCommand,
  type CommandInvocation,
  type CommandResolution,
  type Commands,
  commandsComponent,
  type CommandSurface,
} from "./src/commands.ts"
export { coreCommandsComponent } from "./src/core-commands.ts"
export {
  type ApprovalAnswer,
  type ApprovalSink,
  type ApprovalTarget,
  type ApprovalVerdict,
  promptAnswer,
  resolveApproval,
} from "./src/approval-answers.ts"
export { createStyler, type Styler, supportsColor } from "./src/ansi.ts"
export {
  APPROVAL_PROMPT,
  formatMessage,
  linePresenter,
  type LinePresenterOptions,
  type OutputPort,
  type Presenter,
  preview,
  truncate,
} from "./src/presenter.ts"
export { type DiffBudget, diffLines, type LineChange, type LineDiff } from "./src/line-diff.ts"
export {
  sanitizeText,
  type Segment,
  type Tone,
  type ToolView,
  toolView,
  type ViewLine,
} from "./src/tool-view.ts"
export type { TerminalPort } from "./src/terminal.ts"
export { HarnessError, HarnessErrorCode } from "./src/errors.ts"
export {
  CHARS_PER_TOKEN,
  estimateMessagesTokens,
  estimateMessageTokens,
  estimateTextTokens,
  estimateToolsTokens,
  lastUsage,
  measureContext,
  type MeasureContextOptions,
  sessionUsage,
  usageTokens,
  usageTotals,
} from "./src/tokens.ts"
export {
  diffPromptSections,
  isSectionName,
  PROMPT_CONTEXT_ORDERS,
  PROMPT_ORDERS,
  type PromptState,
  readSectionName,
  renderPrompt,
  renderPromptSection,
  renderSections,
  replayPrompt,
  sortPromptSections,
} from "./src/prompt.ts"
export { eventsComponent, type EventsOptions } from "./src/events.ts"
export {
  carrierComponent,
  type CarrierOptions,
  type ServeAddress,
  type ServeFn,
  type ServeHandle,
  type ServeOptions,
} from "./src/http-carrier.ts"
export { healthComponent } from "./src/http-health.ts"
export { trustComponent, type TrustOptions } from "./src/http-trust.ts"
export {
  AUTH_COOKIE,
  bearerIdentityComponent,
  cookieIdentityComponent,
  cookieValue,
  noneIdentityComponent,
} from "./src/http-identity.ts"
export { ownerAccessComponent } from "./src/http-access.ts"
export { limitsComponent, type LimitsOptions } from "./src/http-limits.ts"
export { corsComponent, type CorsOptions } from "./src/http-cors.ts"
export { observeComponent, type ObserveOptions } from "./src/http-observe.ts"
export {
  authExchangeComponent,
  type AuthExchangeOptions,
  authLaunchComponent,
  type AuthLaunchOptions,
} from "./src/http-auth.ts"
export { assetsUiComponent, type UiAssets } from "./src/http-assets.ts"
export {
  createWebAssetHandler,
  mergeWebAssets,
  type WebAsset,
  type WebAssetSet,
} from "./src/web-assets.ts"
export {
  failureResponse,
  httpWire,
  jsonWireComponent,
  statusForCode,
  TRANSPORT_ERROR_CODES,
} from "./src/http-wire.ts"
export {
  assertSurfaceRoute,
  hasValidAccess,
  isLoopbackHost,
  isWildcardHost,
  type SurfaceCompositionInput,
  validateSurfaceComposition,
} from "./src/http-validate.ts"
export {
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  sessionRoutesComponent,
  type SessionRoutesOptions,
} from "./src/http-sessions.ts"
export {
  cacheComponent,
  type CacheFileSystem,
  llmCache,
  type LlmCacheOptions,
} from "./src/cache.ts"
export {
  type CredentialFileSystem,
  type Credentials,
  credentialService,
  type CredentialsOptions,
  type CredentialSource,
  type CredentialStatus,
  type CredentialStore,
  fileCredentialStore,
  type FileCredentialStoreOptions,
} from "./src/credentials.ts"
export {
  assertModelRef,
  boundLlm,
  directDialect,
  formatModelRef,
  isModelRef,
  llmRegistriesComponent,
  missingModelLlm,
  modelsComponent,
  modelService,
  modelsProvider,
  parseModelRef,
  providerComponent,
  type StaticModel,
  staticModels,
  type StaticModelsOptions,
} from "./src/models.ts"
export {
  MODELS_DEV_SNAPSHOT,
  MODELS_DEV_SOURCE,
  type ModelsDevCatalog,
  type ModelsDevModel,
  modelsDevModel,
} from "./src/models-dev.ts"
export {
  llmTransport,
  type TransportAudit,
  transportComponent,
  type TransportOptions,
  transportProvider,
} from "./src/transport.ts"
export {
  llmProvider,
  type MemorySessionOptions,
  memorySessionProvider,
  openAiCompatibleLlm,
  type OpenAiCompatibleOptions,
  openAiCompatibleProvider,
  toolsProvider,
  type ToolsProviderOptions,
} from "./src/providers.ts"
export {
  APP_DIRECTORY,
  HOME_DIRECTORY,
  type HomeLayout,
  homeLayout,
  type HomeOptions,
  type HomeRoots,
  type HomeRootsSource,
  type LocalLayout,
  localLayout,
  resolveHome,
  resolveHomeRoots,
  resolveUserDirectory,
  singleHomeRoots,
  type UserDirectoryOptions,
  userSkillsRoots,
} from "./src/home.ts"
export {
  type HomeMigrationBucket,
  type HomeMigrationEntry,
  type HomeMigrationFs,
  type HomeMigrationItem,
  type HomeMigrationReport,
  migrateHome,
  type MigrateHomeOptions,
} from "./src/home-migrate.ts"
export {
  addProfilePlugin,
  builtinPluginId,
  type ProfilePlugin,
  readProfilePlugins,
  removeProfilePlugin,
} from "./src/profile-plugins.ts"
export {
  isProfileName,
  PROFILE_NAME,
  profileDirectory,
  profileFilePath,
  type ProfileReader,
  profileReader,
  type ProfileReaderOptions,
  type SeededProfile,
  seedProfiles,
  type SeedProfilesOptions,
} from "./src/profiles.ts"
export { canonicalJson } from "./src/capabilities/approval-audit.ts"
export { runManagerComponent, type RunManagerOptions } from "./src/runs.ts"
export {
  DEFAULT_SESSION_DIRECTORY,
  SESSION_FORMAT_VERSION,
  type SessionConfig,
  type SessionFileSystem,
  sessionStoreComponent,
  type SessionStoreOptions,
} from "./src/sessions.ts"
export { sseComponent, type SseOptions } from "./src/sse.ts"
export { calculateTool } from "./src/tools.ts"
export {
  fileProviderConfigStore,
  type FileProviderConfigStoreOptions,
  parseProviderConfig,
  PROVIDER_TEMPLATES,
  type ProviderConfig,
  ProviderConfigError,
  type ProviderConfigStore,
  type ProviderRouteConfig,
  type ProviderTemplate,
  validateProviderConfig,
} from "./src/provider-config.ts"
export {
  type ManagedModelReplacement,
  type ManagedModelService,
  managedModelService,
  type ManagedModelServiceOptions,
  readContextWindow,
} from "./src/models.ts"
export {
  type ProviderAdmin,
  providerAdmin,
  type ProviderAdminModels,
  type ProviderAdminOptions,
  type ProviderAdminRoute,
  type ProviderAdminTemplate,
  type ProviderAdminTemplateInfo,
  type ProviderAdminView,
  type ProviderAutoDetectReport,
  type ProviderCreateOptions,
  type ProviderDetection,
  type ProviderErrorObserver,
  type ProviderMutationOptions,
  type ProviderReadiness,
  type ProviderResponseError,
  type ProviderRoutePatch,
} from "./src/provider-admin.ts"
export { providerRoutesComponent, type ProviderRoutesOptions } from "./src/http-providers.ts"
export {
  type Component,
  Context,
  type DependencyKey,
  type RorqualServices,
  type Services,
} from "./src/contracts.ts"
