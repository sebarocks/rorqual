/**
 * `@rorqual/web-a2ui`: assets del cliente web A2UI de Rorqual (D317).
 *
 * Paquete puro de datos: no importa `@rorqual/harness` ni `@rorqual/launcher`. El modo `web-a2ui`
 * vive en `@rorqual/launcher` y los arneses CLI (`@rorqual/harness-deno`, `@rorqual/harness-node`)
 * incluyen directamente esta tabla de assets.
 *
 * Incluye su propia copia de la porción compartida de `/lib/*` hasta D318 (`@rorqual/webui`).
 * Mientras dure, el arnés comprueba que los cuerpos de `web-basic` y `web-a2ui` coinciden y falla
 * cerrado si divergen.
 */
export { assets, type WebAsset } from "./src/assets.ts"

/** Versión del paquete, alineada con la familia. */
export const version = "0.1.1"
