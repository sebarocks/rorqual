/**
 * Tabla de assets del cliente `web-basic` (D317).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. El paquete es puro de datos:
 * declara el tipo estructural `WebAsset` sin importar `@rorqual/harness` ni `@rorqual/launcher`.
 */
import { ASSETS } from "./assets.generated.ts"

/** Un archivo servido por el cliente web: ruta HTTP, archivo fuente, tipo MIME y cuerpo. */
export interface WebAsset {
  readonly route: string
  readonly file: string
  readonly contentType: string
  readonly body: string
}

/** Assets del cliente básico, en el orden de servicio. */
export const assets: readonly WebAsset[] = ASSETS
