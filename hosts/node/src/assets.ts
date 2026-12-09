/**
 * Assets de los clientes web para el arnés de Node y Bun (M15.3, M19, D317).
 *
 * El arnés incluye directamente las tablas generadas de `@rorqual/web-basic` y `@rorqual/web-a2ui`
 * y las compone en un solo handler. La composición falla cerrado si dos paquetes declaran la misma
 * ruta con cuerpos distintos (la copia temporal de `/lib/*` hasta D318).
 */
import { createWebAssetHandler, mergeWebAssets } from "@rorqual/harness"
import { assets as a2uiAssets } from "@rorqual/web-a2ui"
import { assets as basicAssets } from "@rorqual/web-basic"

/** Handler de assets compuesto con `web-basic` y `web-a2ui`. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  const table = mergeWebAssets([
    { name: "web-basic", assets: basicAssets },
    { name: "web-a2ui", assets: a2uiAssets },
  ])
  return createWebAssetHandler(table)
}
