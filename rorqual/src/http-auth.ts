/**
 * Canje de token por cookie (modo-serve.md, §9.2; D179).
 *
 * `POST /auth/exchange { token }` — si el token coincide, responde 200 con
 * `Set-Cookie: rorqual_token=<token>; HttpOnly; Path=/; SameSite=Strict; Max-Age=…`.
 * Si no, 401. La ruta es `public`: es la puerta de entrada a la cookie. No hay
 * `Secure` (D179, sin TLS).
 */
import type { Component } from "@stroma/core"
import { AUTH_COOKIE } from "./http-identity.ts"

export interface AuthExchangeOptions {
  /** Token del operador que se canjea por la cookie. */
  readonly token: string
  /** Vida de la cookie en segundos. Por defecto, 30 días. */
  readonly maxAgeSeconds?: number
}

/** Compara en tiempo constante y sin cortocircuito por el primer byte distinto. */
function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
  return difference === 0
}

/**
 * Plugin del canje: registra `POST /auth/exchange` sobre el carrier.
 *
 * La composición `web` lo monta junto a `cookieIdentityComponent` con el mismo token.
 */
export function authExchangeComponent(options: AuthExchangeOptions): Component {
  if (typeof options.token !== "string" || options.token.length === 0) {
    throw new TypeError("authExchangeComponent requires a non-empty token")
  }
  const maxAge = options.maxAgeSeconds ?? 30 * 24 * 60 * 60
  return {
    inject: ["http", "http.wire"],
    provide: [],
    apply: async function* (ctx) {
      ctx.http.register({
        method: "POST",
        path: "/auth/exchange",
        access: "public",
        handler: async (request) => {
          let token: unknown
          try {
            token = (await request.json())?.token
          } catch {
            token = undefined
          }
          if (typeof token !== "string" || !timingSafeEqual(token, options.token)) {
            return ctx["http.wire"].error("unauthorized", "Missing or invalid credentials")
          }
          const cookie =
            `${AUTH_COOKIE}=${options.token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}`
          return ctx["http.wire"].json(200, { ok: true }, { "set-cookie": cookie })
        },
      })
    },
  }
}
