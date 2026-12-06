/**
 * Addons web para el contrato de modos y los smokes (D312).
 *
 * En el repositorio los dos paquetes viven en el workspace; un `bin` publicado los descubre con
 * `discoverAddons`, pero las pruebas y los ejemplos que quieren UI los importan directamente. La
 * forma es la misma que la de un paquete descubierto: nombre, versión, modo y assets.
 */
import type { WebAddon } from "@rorqual/launcher"
import {
  assets as basicAssets,
  mode as basicMode,
  version as basicVersion,
} from "../../web/basic/mod.ts"
import {
  assets as a2uiAssets,
  mode as a2uiMode,
  version as a2uiVersion,
} from "../../web/a2ui/mod.ts"

/** Los dos addons de primera parte, con la versión que declaran sus manifiestos. */
export function webAddons(): readonly WebAddon[] {
  return [
    { name: basicMode.name, version: basicVersion, mode: basicMode, assets: basicAssets },
    { name: a2uiMode.name, version: a2uiVersion, mode: a2uiMode, assets: a2uiAssets },
  ]
}
