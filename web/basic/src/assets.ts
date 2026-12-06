/**
 * Tabla de assets del cliente `web-basic` (D312).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. El tipo `WebAsset` vive en
 * `@rorqual/harness` porque es el arnés quien compone las tablas y sirve una sola respuesta.
 */
import type { WebAsset } from "@rorqual/harness"
import { ASSETS } from "./assets.generated.ts"

/** Assets del cliente básico, en el orden de servicio. */
export const assets: readonly WebAsset[] = ASSETS
