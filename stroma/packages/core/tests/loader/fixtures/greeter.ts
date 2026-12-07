import type { Context } from "@rorqual/stroma"
import type { Greeting } from "../../support/services.ts"

/** Componente local de prueba: consume `counter` y publica `greeting`. */
export const component = {
  inject: ["counter"],
  provide: ["greeting"],
  apply: async function* (ctx: Context) {
    const greeting: Greeting = { greet: () => `hello ${ctx.counter.name}` }
    yield ctx.provide("greeting", greeting)
  },
}
