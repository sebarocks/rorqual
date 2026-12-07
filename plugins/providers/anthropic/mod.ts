// `llm-anthropic`: plugin de proveedor de primera parte para el kernel de proveedores de Rorqual.
export { ANTHROPIC_CONNECT_SOURCE, connectAnthropic } from "./src/connect.ts"
export { type AnthropicDialectOptions, anthropicMessagesDialect } from "./src/dialect.ts"
export { anthropicDialects, anthropicTemplate } from "./src/templates.ts"
export {
  ANTHROPIC_BASE_URL,
  ANTHROPIC_CREDENTIAL,
  ANTHROPIC_VERSION,
  anthropicProvider,
  type AnthropicProviderOptions,
} from "./src/plugin.ts"
export {
  ANTHROPIC_TABLE_HASH,
  ANTHROPIC_TABLE_SOURCE,
  anthropicCatalogEntries,
  type AnthropicModelRow,
  anthropicModelRow,
  anthropicModelRows,
  anthropicPinnedEntries,
} from "./src/table.ts"
export {
  ANTHROPIC_MESSAGES,
  anthropicBody,
  anthropicMessages,
  DEFAULT_MAX_TOKENS,
  foldPrompt,
  fromAnthropicPayload,
  isRecord as isAnthropicRecord,
  lacksEndpoint as lacksAnthropicEndpoint,
  lacksMessagesTools,
  mergeUsageParts,
  providerError,
  readAnthropicUsage,
  readUsageParts,
  toAnthropicTool,
  usageFromParts,
  type UsageParts,
  type WireContext as AnthropicWireContext,
} from "./src/wire.ts"
