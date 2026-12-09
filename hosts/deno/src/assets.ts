/**
 * Assets de los clientes web para el arnés de Deno (M15.3, M19, D290, D317).
 *
 * El arnés incluye directamente las tablas generadas de `@rorqual/web-basic` y `@rorqual/web-a2ui`
 * y las compone en un solo handler. La composición falla cerrado si dos paquetes declaran la misma
 * ruta con cuerpos distintos (la copia temporal de `/lib/*` hasta D318).
 *
 * No hay imports de texto ni lectura de `web/` del disco: los cuerpos viajan dentro de los
 * paquetes web, así que el host no necesita `--allow-read` para servirlos.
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
