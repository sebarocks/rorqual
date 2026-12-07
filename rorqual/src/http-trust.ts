/**
 * Plugin `http.trust`: el fence de confianza (modo-serve.md, §9.1; D179).
 *
 * Se monta siempre (decisión A) y decide antes de la identidad. Comprueba `Host`,
 * `Origin` y `sec-fetch-site` contra el literal del bind y `trustedHosts`. Nunca
 * establece identidad: cierra el camino del navegador confundido, no el de quien habla
 * HTTP a mano.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor } from "./contracts.ts"
import { isLoopbackHost } from "./http-validate.ts"

export interface TrustOptions {
  /**
   * Autoridades aceptadas además del literal del bind y de loopback (`host` o `host:port`).
   * Se validan al arrancar: una entrada mal formada no llega a atender.
   */
  readonly trustedHosts?: readonly string[]
}

const DENY = {
  kind: "deny",
  code: "permission_denied",
  message: "The request origin is not trusted",
} as const

/** Nombre de host de una autoridad, sin puerto. */
function authorityHost(authority: string): string {
  const trimmed = authority.trim().toLowerCase()
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]")
    return end >= 0 ? trimmed.slice(1, end) : trimmed
  }
  return trimmed.split(":")[0]
}

/** Autoridad normalizada de un `Host` o de una entrada de `trustedHosts`. */
function normalizeAuthority(authority: string): string {
  return authority.trim().toLowerCase()
}

function isMalformedTrustedHost(entry: string): boolean {
  if (entry.length === 0 || /\s/.test(entry) || entry.includes("://") || entry.includes("/")) {
    return true
  }
  return authorityHost(entry).length === 0
}

/**
 * Plugin `http.trust`: publica el fence como interceptor.
 *
 * Las entradas de `trustedHosts` se validan en la fábrica: una mal formada impide
 * el arranque nombrándola.
 */
export function trustComponent(options: TrustOptions = {}): Component {
  const trustedHosts = options.trustedHosts ?? []
  for (const entry of trustedHosts) {
    if (isMalformedTrustedHost(entry)) {
      throw new Error(`trustedHosts entry ${JSON.stringify(entry)} is malformed`)
    }
  }
  return {
    inject: [],
    provide: ["http.trust"],
    apply: async function* (ctx) {
      const interceptor: HttpInterceptor = {
        key: "trust",
        before(request, facts) {
          // 1. Host: loopback, literal del bind, o entrada de trustedHosts.
          const hostHeader = request.headers.get("host") ??
            new URL(request.url).host
          const hostName = authorityHost(hostHeader)
          const accepted = isLoopbackHost(hostName) ||
            authorityHost(facts.host) === hostName ||
            trustedHosts.some((entry) =>
              normalizeAuthority(entry) === normalizeAuthority(hostHeader) ||
              authorityHost(entry) === hostName
            )
          if (!accepted) return DENY
          // 2. Origin: si viene, su autoridad coincide con la del Host o está en
          // `trustedHosts` (cliente en otro origen declarado por el operador).
          const origin = request.headers.get("origin")
          if (origin !== null && origin !== "") {
            let originAuthority: string
            try {
              originAuthority = new URL(origin).host
            } catch {
              return DENY
            }
            const originTrusted = trustedHosts.some((entry) =>
              normalizeAuthority(entry) === normalizeAuthority(originAuthority)
            )
            if (
              normalizeAuthority(originAuthority) !== normalizeAuthority(hostHeader) &&
              !originTrusted
            ) {
              return DENY
            }
          }
          // 3. sec-fetch-site: cross-site se rechaza.
          if (request.headers.get("sec-fetch-site") === "cross-site") return DENY
          return { kind: "allow" }
        },
      }
      yield ctx.provide("http.trust", interceptor)
    },
  }
}
