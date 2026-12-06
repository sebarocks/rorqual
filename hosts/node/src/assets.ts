/**
 * Assets de los clientes web para el arnés de Node (M15.3, M19, D312).
 *
 * El arnés no lee `web/` del disco ni importa los clientes: los recibe como addons descubiertos por
 * el `bin`, cada uno con su tabla generada. Aquí solo se componen; la composición falla cerrado si
 * dos addons declaran la misma ruta con cuerpos distintos.
 */
import { createWebAssetHandler, mergeWebAssets } from "@rorqual/harness"
import type { WebAddon } from "@rorqual/launcher"

/** Handler de assets compuesto, o `undefined` si el CLI arrancó sin addons web. */
export function createAssetHandler(
  addons: readonly WebAddon[],
): ((request: Request) => Promise<Response>) | undefined {
  if (addons.length === 0) return undefined
  const table = mergeWebAssets(
    addons.map((addon) => ({ name: addon.name, assets: addon.assets })),
  )
  return createWebAssetHandler(table)
}
