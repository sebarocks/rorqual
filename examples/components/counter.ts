import type { Context } from "@rorqual/harness"
import type { Counter } from "./services.ts"

/** Componente local: publica `counter`. */
export const component = {
  inject: [],
  provide: ["counter"],
  apply: async function* (ctx: Context) {
    const counter: Counter = { name: "example", count: () => 0 }
    yield ctx.provide("counter", counter)
  },
}
