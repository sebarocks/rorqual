/**
 * Loader mínimo para correr los ejemplos del repo en Node.
 *
 * A diferencia de `register.mjs`, no consulta el grafo de Deno: los ejemplos solo importan los
 * paquetes del workspace y `node:*`, así que un mapa estático basta y Node no necesita `deno` en
 * `PATH`. La suite completa del harness sigue usando `register.mjs`, que sí lee el grafo para
 * resolver `@std/assert`.
 */
import { register } from "node:module"
import { pathToFileURL } from "node:url"

const root = new URL("../../", import.meta.url).pathname
const bare = {
  "@stroma/core": pathToFileURL(`${root}stroma/packages/core/mod.ts`).href,
  "@rorqual/harness": pathToFileURL(`${root}rorqual/mod.ts`).href,
  "@rorqual/platform-deno": pathToFileURL(`${root}platforms/deno/mod.ts`).href,
  "@rorqual/platform-node": pathToFileURL(`${root}platforms/node/mod.ts`).href,
  "@rorqual/platform-bun": pathToFileURL(`${root}platforms/bun/mod.ts`).href,
}

register("./hooks.mjs", import.meta.url, { data: { bare, local: {} } })
