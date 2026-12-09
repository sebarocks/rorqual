/**
 * Tabla de assets propios del cliente `web-basic` (D317, D318).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. Los compartidos de `/lib/*`
 * viven en `@rorqual/webui`; este paquete solo declara los archivos propios de `web-basic`.
 */
import type { WebAsset } from "@rorqual/webui"
import { ASSETS } from "./assets.generated.ts"

export type { WebAsset }

/** Assets propios del cliente básico, en el orden de servicio. */
export const assets: readonly WebAsset[] = ASSETS
