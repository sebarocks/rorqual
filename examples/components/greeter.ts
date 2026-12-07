import type { Context } from "@rorqual/harness"
import type { Greeting } from "./services.ts"

/** Componente local: consume `counter` y publica `greeting`. */
export const component = {
  inject: ["counter"],
  provide: ["greeting"],
  apply: async function* (ctx: Context) {
    const greeting: Greeting = { greet: () => `hello ${ctx.counter.name}` }
    yield ctx.provide("greeting", greeting)
  },
}
