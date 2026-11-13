/**
 * Assets del cliente web para el arnés de Node (M15.3, M19).
 *
 * Node no importa un `.js` como texto: la tabla se construye leyendo el catálogo compartido
 * (`hosts/shared/assets.ts`) una vez, en la primera petición, y se cachea. El conjunto de rutas es
 * fijo —sale del catálogo, sin wildcard ni lectura por ruta pedida—, así que un `..` no puede
 * escapar de `web/`.
 */
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { assetHandler, type AssetTable, assetTableFromReader } from "../../shared/assets.ts"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../web")

let cache: Promise<AssetTable> | undefined

function table(): Promise<AssetTable> {
  cache ??= assetTableFromReader((file) => readFile(join(ROOT, file), "utf8"))
  return cache
}

/** Handler puro de assets, sin socket; lee `web/` en la primera petición. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  return assetHandler(table)
}
