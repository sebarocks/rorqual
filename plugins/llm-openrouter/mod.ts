// `llm-openrouter`: plugin de proveedor de primera parte para el kernel de proveedores de Rorqual.
export { connectOpenRouter, OPENROUTER_CONNECT_SOURCE } from "./src/connect.ts"
export { openRouterChatDialect, type OpenRouterDialectOptions } from "./src/dialect.ts"
export { openRouterDialects, openRouterTemplate } from "./src/templates.ts"
export {
  OPENROUTER_BASE_URL,
  OPENROUTER_CREDENTIAL,
  openRouterProvider,
  type OpenRouterProviderOptions,
} from "./src/plugin.ts"
export {
  OPENROUTER_TABLE_HASH,
  OPENROUTER_TABLE_SOURCE,
  openRouterCatalogEntries,
  type OpenRouterModelRow,
  openRouterModelRow,
  openRouterModelRows,
  openRouterPinnedEntries,
} from "./src/table.ts"
export {
  OPENROUTER_CATALOG_VARIANTS,
  OPENROUTER_ROUTING_VARIANTS,
  openRouterCatalogId,
  type OpenRouterModelParts,
  openRouterModelsDevId,
  openRouterWarnings,
  parseOpenRouterModel,
} from "./src/variants.ts"
export {
  fromOpenRouterPayload,
  mergeServed,
  OPENROUTER_CHAT,
  openRouterChatBody,
  type OpenRouterWireContext,
  readOpenRouterServed,
  readOpenRouterUsage,
} from "./src/wire.ts"
