/**
 * Comprueba que `HARNESS_VERSION` coincide con `rorqual/deno.json` (M14.10).
 *
 * Vive fuera de la suite compartida a propósito: la suite corre también bajo Node, y el runner de
 * Node no soporta la importación JSON con atributos que sí usa este chequeo de Deno. `verify` lo
 * ejecuta antes de las pruebas.
 */
import { HARNESS_VERSION } from "../rorqual/mod.ts"
import config from "../rorqual/deno.json" with { type: "json" }

if (config.version !== HARNESS_VERSION) {
  console.error(
    `HARNESS_VERSION (${HARNESS_VERSION}) does not match rorqual/deno.json (${config.version})`,
  )
  Deno.exit(1)
}
console.log(`HARNESS_VERSION ${HARNESS_VERSION}: ok`)
