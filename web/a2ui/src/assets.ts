/**
 * Tabla de assets del cliente `web-a2ui` (D317).
 *
 * El cuerpo de cada archivo lo genera `tools/generate-web-assets.ts`. Las rutas `/lib/*` son su
 * copia temporal de los compartidos hasta D318 (`@rorqual/webui`); las `/a2ui/*` son propias. El
 * paquete es puro de datos y no importa `@rorqual/harness` ni `@rorqual/launcher`.
 */
import { ASSETS } from "./assets.generated.ts"

/** Un archivo servido por el cliente web: ruta HTTP, archivo fuente, tipo MIME y cuerpo. */
export interface WebAsset {
  readonly route: string
  readonly file: string
  readonly contentType: string
  readonly body: string
}

/** Assets del cliente A2UI y su copia temporal de los compartidos. */
export const assets: readonly WebAsset[] = ASSETS
