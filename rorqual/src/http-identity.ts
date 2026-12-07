/**
 * Plugin `http.identity`: quién llama (modo-serve.md, §5.2, §9.2; D179).
 *
 * Tres variantes con la misma key; la composición elige una y montar dos es un error de
 * composición natural del runtime. Las rutas `public` no exigen principal. Sin TLS
 * (D179): la credencial viaja en claro sobre HTTP; en loopback es el caso normal y en
 * no loopback la red y el fence son la condición mínima.
 *
 * La variante `cookie` (composición `web`) lee la cookie `rorqual_token`; el canje de
 * token por cookie es `authExchangeComponent` (ver `http-auth.ts`). Sin TLS (D179):
 * la cookie viaja en claro sobre HTTP, como el bearer.
 */
import type { Component } from "@rorqual/stroma"
import type { HttpInterceptor, Principal } from "./contracts.ts"
import { isLoopbackHost } from "./http-validate.ts"

const UNAUTHORIZED = {
  kind: "deny",
  code: "unauthorized",
  message: "Missing or invalid credentials",
} as const

/** Comparación de tokens sin cortocircuito por el primer byte distinto. */
function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
  return difference === 0
}

function isPublic(access: unknown): boolean {
  return access === "public"
}

/**
 * Variante `bearer` para `serve`: `Authorization: Bearer <token>`.
 *
 * El token lo aporta el entrypoint (flag `--token` o generado por el lanzador); no vive
 * en el harness. El principal es el operador único (`owner`): no se expone el token.
 */
export function bearerIdentityComponent(options: { readonly token: string }): Component {
  if (typeof options.token !== "string" || options.token.length === 0) {
    throw new TypeError("bearerIdentityComponent requires a non-empty token")
  }
  return {
    inject: [],
    provide: ["http.identity"],
    apply: async function* (ctx) {
      const principal: Principal = { kind: "bearer", id: "owner" }
      const interceptor: HttpInterceptor = {
        key: "identity",
        before(request, _facts, admission) {
          if (isPublic(admission.access)) return { kind: "allow" }
          const header = request.headers.get("authorization") ?? ""
          const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : ""
          if (!timingSafeEqual(token, options.token)) return UNAUTHORIZED
          return { kind: "allow", principal }
        },
      }
      yield ctx.provide("http.identity", interceptor)
    },
  }
}

export const AUTH_COOKIE = "rorqual_token"

/** Extrae el valor de una cookie del header `Cookie`. */
export function cookieValue(header: string, name: string): string | undefined {
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=")
    if (key === name) return rest.join("=")
  }
  return undefined
}

/**
 * Variante `cookie` para `web`: la cookie que dejó `POST /auth/exchange`.
 *
 * El valor de la cookie es el propio token del operador (un solo operador): se compara
 * en tiempo constante y el principal es `owner`, igual que en `bearer`.
 */
export function cookieIdentityComponent(options: { readonly token: string }): Component {
  if (typeof options.token !== "string" || options.token.length === 0) {
    throw new TypeError("cookieIdentityComponent requires a non-empty token")
  }
  return {
    inject: [],
    provide: ["http.identity"],
    apply: async function* (ctx) {
      const principal: Principal = { kind: "cookie", id: "owner" }
      const interceptor: HttpInterceptor = {
        key: "identity",
        before(request, _facts, admission) {
          if (isPublic(admission.access)) return { kind: "allow" }
          const value = cookieValue(request.headers.get("cookie") ?? "", AUTH_COOKIE) ?? ""
          if (!timingSafeEqual(value, options.token)) return UNAUTHORIZED
          return { kind: "allow", principal }
        },
      }
      yield ctx.provide("http.identity", interceptor)
    },
  }
}

/**
 * Variante `none` para desarrollo y pruebas: admite a todo el mundo.
 *
 * Exige loopback y fence (§7, regla 8): si el carrier no escucha en loopback, deniega
 * toda petición no pública. Nunca es una bandera: es un plugin que se declara en código.
 * La composición `serve` lo rechaza además al arrancar si el bind no es loopback.
 */
export function noneIdentityComponent(): Component {
  return {
    inject: [],
    provide: ["http.identity"],
    apply: async function* (ctx) {
      const principal: Principal = { kind: "none", id: "anonymous" }
      const interceptor: HttpInterceptor = {
        key: "identity",
        before(_request, facts, admission) {
          if (isPublic(admission.access)) return { kind: "allow" }
          if (!isLoopbackHost(facts.host)) {
            return {
              kind: "deny",
              code: "permission_denied",
              message: "identity.none requires a loopback bind",
            } as const
          }
          return { kind: "allow", principal }
        },
      }
      yield ctx.provide("http.identity", interceptor)
    },
  }
}
