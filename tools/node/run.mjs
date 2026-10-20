/**
 * Corre la suite completa bajo Node.
 *
 * Descubre los `*.test.ts` de Stroma y Rorqual y los importa: cada uno registra sus pruebas con el
 * shim de `Deno.test`, que delega en `node:test`. Node no ejecuta TypeScript con sintaxis que
 * requiere transformación (propiedades del constructor, `enum`), así que el runner se arranca con
 * `--experimental-transform-types`.
 */
import { testFiles } from "./tests.mjs"

const root = new URL("../../", import.meta.url).pathname
for (const file of testFiles(root)) await import(`${root}${file}`)
