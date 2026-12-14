/**
 * Entrypoint del runner: instala el shim de Deno y registra los hooks con el mapa del grafo.
 *
 *   node --import ./tools/node/register.mjs ./tools/node/run.mjs
 *
 * Para un ejemplo que solo importa los paquetes del workspace, usa `examples.mjs`: no necesita
 * `deno` en `PATH`.
 */
import { mkdirSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { register } from "node:module"
import { buildMap } from "./graph.mjs"
import { testFiles } from "./tests.mjs"
import "./shim.mjs"

const root = new URL("../../", import.meta.url).pathname
const scratch = `${root}.scratch/node`
// El entrypoint sintético vive en `scratch`, que está fuera de git y puede no existir.
mkdirSync(scratch, { recursive: true })
// Un entrypoint sintético que importa la suite entera da el grafo completo en una sola consulta.
const map = buildMap({
  cwd: root,
  entry: `${scratch}/graph-entry.ts`,
  imports: testFiles(root).map((file) => `${root}${file}`),
})

// Los paquetes del workspace no aparecen en el grafo de los tests (los tests los importan por ruta
// relativa), así que se declaran aquí: es lo que permite usar el mismo runner para un script del
// repo que haga `import ... from "@rorqual/harness"`.
map.bare["@rorqual/harness"] = pathToFileURL(`${root}rorqual/mod.ts`).href
map.bare["@rorqual/launcher"] = pathToFileURL(`${root}launcher/mod.ts`).href
map.bare["@rorqual/webui"] = pathToFileURL(`${root}web/ui/mod.ts`).href
for (const name of ["client", "themes", "markdown", "widgets"]) {
  map.bare[`@rorqual/webui/${name}`] = pathToFileURL(`${root}web/ui/src/${name}.ts`).href
}
map.bare["@rorqual/web-basic"] = pathToFileURL(`${root}web/basic/mod.ts`).href
map.bare["@rorqual/web-a2ui"] = pathToFileURL(`${root}web/a2ui/mod.ts`).href
map.bare["@rorqual/sandbox"] = pathToFileURL(`${root}sandbox/mod.ts`).href
map.bare["@rorqual/providers"] = pathToFileURL(`${root}plugins/providers/mod.ts`).href
for (const name of ["openai", "openrouter", "anthropic", "google"]) {
  map.bare[`@rorqual/providers/${name}`] = pathToFileURL(
    `${root}plugins/providers/${name}/mod.ts`,
  ).href
}
for (const name of ["deno", "node", "bun"]) {
  map.bare[`@rorqual/platform-${name}`] = pathToFileURL(`${root}platforms/${name}/mod.ts`).href
}
map.bare["@rorqual/harness-node/bun"] = pathToFileURL(`${root}hosts/node/mod-bun.ts`).href

register("./hooks.mjs", import.meta.url, { data: map })
