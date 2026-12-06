/**
 * `@rorqual/web-basic`: cliente web básico y su modo `web-basic` (D312).
 *
 * El paquete es un addon opcional del arnés: exporta su modo y su tabla de assets, y el `bin` lo
 * descubre al arrancar. Instalarlo añade `web-basic` al `--help`; quitarlo lo retira. No depende de
 * `@rorqual/harness-deno` ni de `@rorqual/harness-node`, solo de `@rorqual/harness` y
 * `@rorqual/launcher` para definir el modo.
 *
 * La tabla de assets es generada: los archivos del cliente son la fuente y
 * `tools/generate-web-assets.ts` los convierte en `src/assets.generated.ts`. El paquete publica los
 * dos, así que el arnés no lee `web/` del disco ni necesita imports de texto.
 */
export { assets } from "./src/assets.ts"
export { mode } from "./src/mode.ts"

/** Versión del paquete; el descubrimiento la compara con la del arnés. */
export const version = "0.1.0"
