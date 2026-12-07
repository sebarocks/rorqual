/**
 * Plugin `http.access`: qué puede hacer quien llama (modo-serve.md, §5.2; D179).
 *
 * Variante `owner` para el producto: un solo operador; cualquier principal admitido por
 * `http.identity` es el owner y puede llamar las rutas no públicas. Las rutas `public`
 * pasan siempre. La variante `policy` (política por nombre, con roles y bindings) llega
 * con el primer consumidor que la necesite; comparte la misma key.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor } from "./contracts.ts"

const DENY = {
  kind: "deny",
  code: "unauthorized",
  message: "An admitted principal is required",
} as const

/** Plugin `http.access`, variante owner: admitido = owner. */
export function ownerAccessComponent(): Component {
  return {
    inject: [],
    provide: ["http.access"],
    apply: async function* (ctx) {
      const interceptor: HttpInterceptor = {
        key: "access",
        before(_request, _facts, admission) {
          if (admission.access === "public") return { kind: "allow" }
          if (admission.principal === undefined) return DENY
          return { kind: "allow", principal: admission.principal }
        },
      }
      yield ctx.provide("http.access", interceptor)
    },
  }
}
