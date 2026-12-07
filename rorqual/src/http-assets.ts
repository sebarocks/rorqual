/**
 * Plugin `assets.uiRoute`: el cliente web como fallback (modo-serve.md, §5.2; D179).
 *
 * Registra el fallback del carrier: delega en el handler de assets del host por path;
 * si no existe el asset y la ruta no es API, sirve el shell. El shell por defecto es `/`; un modo
 * con cliente propio —la composición `a2ui`— pasa su prefijo (`/a2ui/`) para que el fallback no
 * sirva el cliente del modo `web`. Las rutas API (`/sessions`, `/health`, `/auth`,
 * `/approval-rules`) sin match responden 404 con el sobre, no el shell.
 */
import type { Component } from "@rorqual/stroma"

export interface UiAssets {
  /** Handler de assets del host: resuelve `/`, `/app.js`, `/lib/…` o 404. */
  readonly serve: (request: Request) => Promise<Response> | Response
}

export interface UiAssetsOptions {
  /** Ruta del shell para el fallback de SPA; debe empezar por `/`. Por defecto, `/`. */
  readonly fallback?: string
}

const API_PREFIXES = ["/sessions", "/health", "/auth", "/approval-rules"] as const

function isApiPath(path: string): boolean {
  return API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

/**
 * Plugin `assets.uiRoute`: monta el fallback con los assets del cliente.
 */
export function assetsUiComponent(assets: UiAssets, options: UiAssetsOptions = {}): Component {
  const fallback = options.fallback ?? "/"
  if (!fallback.startsWith("/")) throw new TypeError('assets fallback must start with "/"')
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
        return assets.serve(new Request(new URL(fallback, request.url).href, { method: "GET" }))
      })
    },
  }
}
