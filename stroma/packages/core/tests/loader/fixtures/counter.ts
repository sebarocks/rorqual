import type { Context } from "@rorqual/stroma"
import type { Counter } from "../../support/services.ts"

/** Componente local de prueba: publica `counter`. */
export const component = {
  inject: [],
  provide: ["counter"],
  apply: async function* (ctx: Context) {
    const counter: Counter = { name: "fixture", count: () => 0 }
    yield ctx.provide("counter", counter)
  },
}
