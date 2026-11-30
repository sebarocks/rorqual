/**
 * Rutas propias de la composición `web-a2ui` (D289, D290).
 *
 * El modo es un cliente en paralelo al modo `web`: sirve su shell bajo `/a2ui/` y publica el
 * catálogo que el cliente compila. La raíz redirige al shell para que el enlace de lanzamiento
 * (`/auth/launch` redirige a `/`) aterrice en el cliente correcto, sin tocar el fallback del modo
 * `web`.
 */
import type { Component } from "@stroma/core"
import catalogDocument from "./catalog.json" with { type: "json" }

const NO_STORE = { "cache-control": "no-store" } as const

/** Componente que registra la raíz, el prefijo y el catálogo del modo `a2ui`. */
export function a2uiRoutesComponent(): Component {
  return {
    inject: ["http"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.http.register({
        method: "GET",
        path: "/",
        access: "principal",
        handler: () =>
          new Response(null, {
            status: 302,
            headers: { location: "/a2ui/", ...NO_STORE },
          }),
      })
      yield ctx.http.register({
        method: "GET",
        path: "/a2ui/catalog.json",
        access: "principal",
        handler: () =>
          new Response(JSON.stringify(catalogDocument), {
            headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE },
          }),
      })
    },
  }
}
