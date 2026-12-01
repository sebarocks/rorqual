// `llm-google`: plugin de proveedor de primera parte para el kernel de proveedores de Rorqual.
export { connectGoogle, GOOGLE_CONNECT_SOURCE, type GoogleConnectOptions } from "./src/connect.ts"
export {
  type GoogleDialectOptions,
  googleInteractionsDialect,
  retiredGenerateContentDialect,
} from "./src/dialect.ts"
export { googleDialects, googleTemplate } from "./src/templates.ts"
export {
  GOOGLE_BASE_URL,
  GOOGLE_CREDENTIAL,
  googleProvider,
  type GoogleProviderOptions,
} from "./src/plugin.ts"
export {
  GOOGLE_TABLE_HASH,
  GOOGLE_TABLE_SOURCE,
  googleCatalogEntries,
  type GoogleModelRow,
  googleModelRow,
  googleModelRows,
  googlePinnedEntries,
} from "./src/table.ts"
export { interactionsUrl, normalizeGoogleModel } from "./src/transport.ts"
export {
  foldPrompt,
  fromGoogleInteraction,
  GOOGLE_GENERATE_CONTENT,
  GOOGLE_INTERACTIONS,
  googleInputSteps,
  googleInteractionsBody,
  GoogleInteractionStream,
  googleReplay,
  type GoogleWireContext,
  isRecord,
  providerError,
  readGoogleServed,
  readGoogleUsage,
} from "./src/wire.ts"
