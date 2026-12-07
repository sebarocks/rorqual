/**
 * Plugin `http.cors`: protocolo CORS (modo-serve.md, §5.2; D179).
 *
 * Responde el preflight `OPTIONS` con 204 cuando el origen está en la allowlist y
 * anuncia las cabeceras pedidas; en peticiones reales añade
 * `access-control-allow-origin` si el `Origin` está autorizado y `vary: Origin`.
 * Sin allowlist no hay cabeceras CORS. Corre antes de la identidad en el pipeline
 * (el preflight no lleva credenciales) y después del fence.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor } from "./contracts.ts"

export interface CorsOptions {
  /** Orígenes autorizados (exactos, por ejemplo `http://127.0.0.1:8788`). */
  readonly origins?: readonly string[]
  /** Métodos anunciados en el preflight. Por defecto, los habituales. */
  readonly allowMethods?: readonly string[]
}

const DEFAULT_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const

/** Plugin `http.cors`: publica el interceptor de protocolo CORS. */
export function corsComponent(options: CorsOptions = {}): Component {
  const origins = options.origins ?? []
  const allowMethods = options.allowMethods ?? [...DEFAULT_METHODS]
  return {
    inject: [],
    provide: ["http.cors"],
    apply: async function* (ctx) {
      const interceptor: HttpInterceptor = {
        key: "cors",
        before(request) {
          if (origins.length === 0) return { kind: "allow" }
          const origin = request.headers.get("origin")
          if (origin === null || !origins.includes(origin)) {
            // Preflight de un origen no autorizado: se deniega; en petición real se
            // deja pasar sin cabeceras y el navegador bloquea la lectura.
            if (request.method === "OPTIONS") {
              return {
                kind: "deny",
                code: "permission_denied",
                message: "The request origin is not allowed",
              }
            }
            return { kind: "allow" }
          }
          const requestedMethod = request.headers.get("access-control-request-method")
          if (request.method === "OPTIONS" && requestedMethod !== null) {
            const requestedHeaders = request.headers.get("access-control-request-headers")
            const headers = new Headers({
              "access-control-allow-origin": origin,
              "access-control-allow-methods": allowMethods.join(", "),
              vary: "Origin, Access-Control-Request-Headers",
            })
            if (requestedHeaders) {
              headers.set("access-control-allow-headers", requestedHeaders)
            }
            return { kind: "response", response: new Response(null, { status: 204, headers }) }
          }
          return { kind: "allow" }
        },
        after(request, response) {
          if (origins.length === 0) return response
          const origin = request.headers.get("origin")
          if (origin === null || !origins.includes(origin)) return response
          const headers = new Headers(response.headers)
          headers.set("access-control-allow-origin", origin)
          const vary = headers.get("vary")
          headers.set("vary", vary === null ? "Origin" : `${vary}, Origin`)
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          })
        },
      }
      yield ctx.provide("http.cors", interceptor)
    },
  }
}
