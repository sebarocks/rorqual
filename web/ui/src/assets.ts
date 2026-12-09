/**
 * Tabla de assets compartidos (`/lib/*`) para los clientes web (D318).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. Es la fuente única del tipo
 * estructural `WebAsset` para los paquetes web.
 */
import { ASSETS } from "./assets.generated.ts"

/** Un archivo servido por el cliente web: ruta HTTP, archivo fuente, tipo MIME y cuerpo. */
export interface WebAsset {
  readonly route: string
  readonly file: string
  readonly contentType: string
  readonly body: string
}

/** Assets compartidos bajo `/lib/*`, en el orden de servicio. */
export const assets: readonly WebAsset[] = ASSETS
