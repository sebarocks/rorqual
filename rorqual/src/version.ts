/**
 * Versión del núcleo del harness (M14.8).
 *
 * El descriptor de un artefacto declara un rango `harness` y se valida al registrar contra esta
 * versión. Se mantiene alineada con `rorqual/deno.json`; un test lo comprueba. No confundir con la
 * versión de cada bin (`hosts/<host>/src/version.ts`), que puede evolucionar por separado.
 */
export const HARNESS_VERSION = "0.2.0"
