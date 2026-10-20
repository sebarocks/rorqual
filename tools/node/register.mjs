/**
 * Entrypoint del runner: instala el shim de Deno y registra los hooks con el mapa del grafo.
 *
 *   node --experimental-transform-types --import ./tools/node/register.mjs ./tools/node/run.mjs
 */
import { mkdirSync } from "node:fs"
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

register("./hooks.mjs", import.meta.url, { data: map })
