/**
 * Assets de los clientes web para el arnés de Deno (M15.3, M19, D290, D312).
 *
 * El arnés no importa los clientes: los recibe como addons descubiertos por el `bin`. Cada addon
 * trae su tabla generada y aquí solo se componen. La composición falla cerrado si dos addons
 * declaran la misma ruta con cuerpos distintos (la copia de `/lib/*` de los dos clientes).
 *
 * Ya no hay imports de texto ni lectura de `web/` del disco: los cuerpos viajan dentro del paquete,
 * así que `deno publish` del arnés no arrastra assets y el host no necesita `--allow-read` para
 * servirlos.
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
