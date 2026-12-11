/**
 * `@rorqual/web-basic`: assets del cliente web básico de Rorqual (D317).
 *
 * Paquete puro de datos: no importa `@rorqual/harness` ni `@rorqual/launcher`. El modo `web-basic`
 * vive en `@rorqual/launcher` y los arneses CLI (`@rorqual/harness-deno`, `@rorqual/harness-node`)
 * incluyen directamente esta tabla de assets.
 *
 * Los archivos del cliente son la fuente y `tools/generate-web-assets.ts` los convierte en
 * `src/assets.generated.ts`, así que el arnés no lee `web/` del disco ni necesita imports de texto.
 */
export { assets, type WebAsset } from "./src/assets.ts"

/** Versión del paquete, alineada con la familia. */
export const version = "0.2.1"
