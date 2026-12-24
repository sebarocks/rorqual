/**
 * `@rorqual/webui`: base general de cliente web, sistema de diseño, temas v2 y widgets del harness
 * de Rorqual (D318, D320).
 *
 * El entrypoint raíz es un paquete puro de datos sin dependencias: exporta `WebAsset`, la tabla de
 * assets `/lib/*` y la versión de la familia. La API programática tipada vive en los subpaths
 * `./client` (headless), `./themes`, `./markdown` (opt-in) y `./widgets`.
 */
export { assets, type WebAsset } from "./src/assets.ts"

/** Versión del paquete, alineada con la familia. */
export const version = "0.3.0"
