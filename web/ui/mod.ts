/**
 * `@rorqual/webui`: assets compartidos (`/lib/*`) de los clientes web de Rorqual (D318).
 *
 * Paquete puro de datos sin dependencias: exporta el tipo `WebAsset`, la tabla de assets
 * compartidos entre `@rorqual/web-basic` y `@rorqual/web-a2ui`, y la versión de la familia.
 */
export { assets, type WebAsset } from "./src/assets.ts"

/** Versión del paquete, alineada con la familia. */
export const version = "0.2.0"
