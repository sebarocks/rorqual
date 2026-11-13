/**
 * Plugin `assets.uiRoute`: el cliente web como fallback (modo-serve.md, §5.2; D179).
 *
 * Registra el fallback del carrier: delega en el handler de assets del host por path;
 * si no existe el asset y la ruta no es API, sirve el shell (`/`). Las rutas API
 * (`/sessions`, `/health`, `/auth`, `/approval-rules`) sin match responden 404 con el
 * sobre, no el shell.
 */
import type { Component } from "@stroma/core"

export interface UiAssets {
  /** Handler de assets del host: resuelve `/`, `/app.js`, `/lib/…` o 404. */
  readonly serve: (request: Request) => Promise<Response> | Response
}

const API_PREFIXES = ["/sessions", "/health", "/auth", "/approval-rules"] as const

function isApiPath(path: string): boolean {
  return API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

/**
 * Plugin `assets.uiRoute`: monta el fallback con los assets del cliente.
 */
export function assetsUiComponent(assets: UiAssets): Component {
  return {
    inject: ["http", "http.wire"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.http.fallback(async (request) => {
        const path = new URL(request.url).pathname
        const response = await assets.serve(request)
        if (response.status !== 404) return response
        if (isApiPath(path) || request.method !== "GET") {
          return ctx["http.wire"].error("not_found", `No route for ${request.method} ${path}`)
        }
        return assets.serve(new Request(new URL("/", request.url).href, { method: "GET" }))
      })
    },
  }
}
