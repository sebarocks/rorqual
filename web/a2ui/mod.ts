/**
 * `@rorqual/web-a2ui`: assets del cliente web A2UI de Rorqual (D317, D318).
 *
 * Paquete puro de datos: no importa `@rorqual/harness` ni `@rorqual/launcher`. El modo `web-a2ui`
 * vive en `@rorqual/launcher`, los compartidos `/lib/*` viven en `@rorqual/webui` y los arneses CLI
 * (`@rorqual/harness-deno`, `@rorqual/harness-node`) componen las tablas en un solo handler.
 */
export { assets, type WebAsset } from "./src/assets.ts"

/** Versión del paquete, alineada con la familia. */
export const version = "0.2.0"
