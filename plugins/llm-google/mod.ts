// `llm-google`: plugin de proveedor de primera parte para el kernel de proveedores de Rorqual.
export { connectGoogle, GOOGLE_CONNECT_SOURCE, type GoogleConnectOptions } from "./src/connect.ts"
export { type GoogleDialectOptions, googleGenerateContentDialect } from "./src/dialect.ts"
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
export { generateContentUrl, normalizeGoogleModel } from "./src/transport.ts"
export {
  assertNotBlocked,
  foldPrompt,
  fromGooglePayload,
  GOOGLE_GENERATE_CONTENT,
  GOOGLE_SYNTHETIC_CALL_PREFIX,
  googleContents,
  googleGenerateContentBody,
  type GoogleTurn,
  type GoogleWireContext,
  isRecord,
  mergeServed,
  readGoogleParts,
  readGoogleServed,
  readGoogleUsage,
} from "./src/wire.ts"
