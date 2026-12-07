import type { Context } from "@rorqual/stroma"
import type { Greeting } from "../../support/services.ts"

/** Componente local de prueba: crea un hijo con `ctx.use` que publica `greeting`. */
export const component = {
  inject: [],
  provide: [],
  apply: async function* (ctx: Context) {
    ctx.use({
      inject: [],
      provide: ["greeting"],
      apply: async function* (child: Context) {
        const greeting: Greeting = { greet: () => "child" }
        yield child.provide("greeting", greeting)
      },
    })
    yield () => {}
  },
}
