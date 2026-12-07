/**
 * Fuente única de verdad de las keys de dependencia.
 *
 * Stroma la define vacía: no conoce ninguna key de dominio. Cada aplicación (o cada
 * provider) la aumenta por declaration merging, de modo que `inject`, `provide` y el
 * acceso mediado (`ctx.counter`) comparten el mismo nombre y el mismo tipo.
 *
 * ```ts
 * declare module "@rorqual/stroma" {
 *   interface Services {
 *     counter: Counter
 *   }
 * }
 * ```
 */
// deno-lint-ignore no-empty-interface
export interface Services {}

/** Key de dependencia: un nombre del mapa `Services`. */
export type DependencyKey = keyof Services & string
