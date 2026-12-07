/**
 * Plugin `http.observe`: observación por petición (modo-serve.md, §5.2; D179).
 *
 * Un mismo objeto publica `http.observe` y el interceptor `observe`: su `after` (que
 * corre también sobre denegaciones y errores) añade `x-request-id` si falta, emite la
 * observación al sumidero y, si hay logger, una línea por petición. La denegación es
 * 401/403/429; el resto es petición atendida.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor, HttpObservation, HttpObserve } from "./contracts.ts"

export interface ObserveOptions {
  /** Sumidero de observaciones; por defecto solo las cuenta en el logger. */
  readonly sink?: HttpObserve
  /** Logger de una línea por petición. */
  readonly logger?: (line: string) => void
}

const DENIAL_STATUSES = new Set([401, 403, 429])

/** Plugin `http.observe`: publica sumidero e interceptor de observación. */
export function observeComponent(options: ObserveOptions = {}): Component {
  return {
    inject: [],
    provide: ["http.observe"],
    apply: async function* (ctx) {
      const emit = (event: HttpObservation): void => {
        options.sink?.observe(event)
        options.logger?.(`${event.method} ${event.path} ${event.status} ${event.requestId}`)
      }
      const interceptor: HttpInterceptor & HttpObserve = {
        key: "observe",
        observe: emit,
        after(request, response, admission) {
          const requestId = response.headers.get("x-request-id") ?? crypto.randomUUID()
          const headers = new Headers(response.headers)
          headers.set("x-request-id", requestId)
          const observed = new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          })
          emit({
            kind: DENIAL_STATUSES.has(response.status) ? "denial" : "request",
            method: request.method,
            path: new URL(request.url).pathname,
            status: response.status,
            requestId,
            ...(admission.principal === undefined ? {} : { principal: admission.principal }),
          })
          return observed
        },
      }
      yield ctx.provide("http.observe", interceptor)
    },
  }
}
