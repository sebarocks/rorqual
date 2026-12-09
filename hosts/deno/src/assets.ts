/**
 * Assets de los clientes web para el arnés de Deno (M15.3, M19, D290, D317, D318).
 *
 * El arnés compone directamente la capa compartida `@rorqual/webui` con las tablas propias de
 * `@rorqual/web-basic` y `@rorqual/web-a2ui` en un solo handler. No hay copias duplicadas de
 * `/lib/*`, ni imports de texto, ni lectura de `web/` del disco.
 */
import { createWebAssetHandler, mergeWebAssets } from "@rorqual/harness"
import { assets as a2uiAssets } from "@rorqual/web-a2ui"
import { assets as basicAssets } from "@rorqual/web-basic"
import { assets as uiAssets } from "@rorqual/webui"

/** Handler de assets compuesto con `webui`, `web-basic` y `web-a2ui`. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  const table = mergeWebAssets([
    { name: "webui", assets: uiAssets },
    { name: "web-basic", assets: basicAssets },
    { name: "web-a2ui", assets: a2uiAssets },
  ])
  return createWebAssetHandler(table)
}
