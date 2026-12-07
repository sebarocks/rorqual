/**
 * Plugin `health`: ruta de vida de la superficie (modo-serve.md, §5.1; D179).
 *
 * `GET /health` es `public`: sirve para saber si el proceso vive, sin principal.
 * Es la primera superficie del carrier mínimo y valida la forma antes de las superficies
 * de sesión.
 */
import type { Component } from "@rorqual/stroma"

/** Monta `GET /health` sobre el carrier. */
export function healthComponent(): Component {
  return {
    inject: ["http"],
    provide: [],
    apply: async function* (ctx) {
      const unregister = ctx.http.register({
        method: "GET",
        path: "/health",
        access: "public",
        handler: () =>
          new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
      })
      yield unregister
    },
  }
}
