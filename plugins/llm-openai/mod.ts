// `llm-openai`: plugin de proveedor de primera parte para el kernel de proveedores de Rorqual.
export { OPENAI_AUTO, openAiAutoDialect } from "./src/auto.ts"
export { openAiChatDialect, type OpenAiDialectOptions } from "./src/chat.ts"
export { connectOpenAi, OPENAI_CONNECT_SOURCE } from "./src/connect.ts"
export {
  OPENAI_BASE_URL,
  OPENAI_CREDENTIAL,
  openAiProvider,
  type OpenAiProviderOptions,
} from "./src/plugin.ts"
export { openAiResponsesDialect, type OpenAiResponsesOptions } from "./src/responses.ts"
export { openAiCompatibleTemplate, openAiDialects, openAiTemplate } from "./src/templates.ts"
export {
  type ChatPartialCall,
  type ChatToolCallFragment,
  finishChatToolCalls,
  foldPrompt,
  fromChatPayload,
  isRecord as isChatRecord,
  lacksChatTools,
  lacksEndpoint,
  mergeChatToolCall,
  readChatDelta,
  readChatUsage,
  toChatMessage,
  toChatTool,
} from "./src/wire.ts"
export {
  enrichOpenAiEntry,
  OPENAI_TABLE_HASH,
  OPENAI_TABLE_SOURCE,
  openAiCatalogEntries,
  type OpenAiModelRow,
  openAiModelRow,
  openAiModelRows,
  openAiPinnedEntries,
} from "./src/table.ts"
export { OPENAI_CHAT, OPENAI_RESPONSES } from "./src/wire.ts"
