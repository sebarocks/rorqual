/**
 * Tabla de assets propios del cliente `web-a2ui` (D317, D318).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. Los compartidos de `/lib/*`
 * viven en `@rorqual/webui`; este paquete solo declara las rutas `/a2ui/*`.
 */
import type { WebAsset } from "@rorqual/webui"
import { ASSETS } from "./assets.generated.ts"

export type { WebAsset }

/** Assets propios del cliente A2UI. */
export const assets: readonly WebAsset[] = ASSETS
