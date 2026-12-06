/**
 * Tabla de assets del cliente `web-a2ui` (D312).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. Las rutas `/lib/*` son su
 * copia de los compartidos; las `/a2ui/*` son propias. El tipo `WebAsset` vive en
 * `@rorqual/harness` porque es el arnés quien compone las tablas.
 */
import type { WebAsset } from "@rorqual/harness"
import { ASSETS } from "./assets.generated.ts"

/** Assets del cliente A2UI y su copia de los compartidos. */
export const assets: readonly WebAsset[] = ASSETS
