/**
 * `@rorqual/web-a2ui`: cliente A2UI y su modo `web-a2ui` (D312).
 *
 * El paquete es un addon opcional del arnés: exporta su modo y su tabla de assets, y el `bin` lo
 * descubre al arrancar. Instalarlo añade `web-a2ui` al `--help`; quitarlo lo retira.
 *
 * Incluye su propia copia de la porción compartida de `/lib/*` para funcionar solo. La copia es
 * temporal: `@rorqual/webui` será el paquete de los compartidos y la eliminará. Mientras dure, el
 * arnés comprueba que los cuerpos de `web-basic` y `web-a2ui` coinciden y falla si divergen.
 */
export { assets } from "./src/assets.ts"
export { mode } from "./src/mode.ts"

/** Versión del paquete; el descubrimiento la compara con la del arnés. */
export const version = "0.1.0"
