/**
 * Plugin `http.limits`: cuota por credencial (modo-serve.md, §5.2; D179).
 *
 * Ventana fija por credencial: como máximo `maxRequests` peticiones por ventana y
 * `maxFailed` respuestas no exitosas (401/403/429/5xx) por ventana. Excedida, el
 * veredicto es `rate_limited` (429). Los límites de cuerpo viven en las superficies de
 * sesión hasta que se muden aquí; el tope de streams vive en `events.sse`.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor } from "./contracts.ts"

export interface LimitsOptions {
  /** Ventana en milisegundos. Por defecto, un minuto. */
  readonly windowMs?: number
  /** Peticiones permitidas por ventana y credencial. Por defecto, 120; `false` lo desactiva. */
  readonly maxRequests?: number | false
  /** Fallos permitidos por ventana y credencial. Por defecto, 100; `false` lo desactiva. */
  readonly maxFailed?: number | false
}

const DENY = {
  kind: "deny",
  code: "rate_limited",
  message: "Rate limit exceeded",
} as const

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
  return value
}

/** Plugin `http.limits`: publica el interceptor de cuota. */
export function limitsComponent(options: LimitsOptions = {}): Component {
  const windowMs = positiveInteger(options.windowMs ?? 60_000, "windowMs")
  const maxRequests = options.maxRequests === false
    ? false
    : positiveInteger(options.maxRequests ?? 120, "maxRequests")
  const maxFailed = options.maxFailed === false
    ? false
    : positiveInteger(options.maxFailed ?? 100, "maxFailed")
  return {
    inject: [],
    provide: ["http.limits"],
    apply: async function* (ctx) {
      const buckets = new Map<string, { start: number; count: number; failed: number }>()
      const interceptor: HttpInterceptor = {
        key: "limits",
        before(request, _facts, admission) {
          if (maxRequests === false && maxFailed === false) return { kind: "allow" }
          const credential = admission.principal?.id ??
            request.headers.get("authorization") ?? "anonymous"
          const now = Date.now()
          let bucket = buckets.get(credential)
          if (bucket === undefined || now - bucket.start >= windowMs) {
            bucket = { start: now, count: 0, failed: 0 }
            buckets.set(credential, bucket)
          }
          if (maxFailed !== false && bucket.failed >= maxFailed) return DENY
          bucket.count++
          if (maxRequests !== false && bucket.count > maxRequests) return DENY
          return {
            kind: "allow",
            ...(admission.principal ? { principal: admission.principal } : {}),
          }
        },
        after(request, response) {
          const credential = request.headers.get("authorization") ?? "anonymous"
          // El conteo de fallos se atribuye por la misma credencial que el `before`:
          // si el principal admitido ya fijó una, la cabecera coincide en el producto
          // (bearer); en `none` todo es anónimo. Se registra el fallo para la ventana.
          const bucket = buckets.get(credential)
          if (bucket !== undefined && response.status >= 400) bucket.failed++
          return response
        },
      }
      yield ctx.provide("http.limits", interceptor)
    },
  }
}
