/**
 * Corre la suite completa bajo Node.
 *
 * Descubre los `*.test.ts` de Stroma y Rorqual y los importa: cada uno registra sus pruebas con el
 * shim de `Deno.test`, que delega en `node:test`. Node ejecuta TypeScript en modo strip-only (sin
 * transformación), así que el núcleo y los tests usan solo sintaxis erasable.
 */
import { testFiles } from "./tests.mjs"

const root = new URL("../../", import.meta.url).pathname
for (const file of testFiles(root)) await import(`${root}${file}`)
