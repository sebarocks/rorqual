/**
 * Servicios de prueba.
 *
 * Aumentan el mapa `Services` de Stroma por declaration merging, que es el mismo mecanismo
 * con el que cualquier aplicación añade sus propias keys: `inject`, `provide` y el acceso
 * mediado (`ctx.counter`) quedan vinculados por el mismo nombre tipado.
 */
export interface Counter {
  readonly name: string
  count(): number
}

export interface Greeting {
  greet(): string
}

declare module "@rorqual/stroma" {
  interface Services {
    counter: Counter
    greeting: Greeting
  }
}
