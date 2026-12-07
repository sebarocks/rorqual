/**
 * Canje de credencial por cookie (modo-serve.md, §8, §9.2; D179, M19).
 *
 * El modo `web` no pide credenciales en la página: el proceso imprime un enlace de lanzamiento con
 * un token de un solo uso y, al abrirlo, la ruta `/auth/launch` deja la cookie y redirige al cliente.
 * Así el token del operador no aparece en la barra de direcciones, no queda en el historial y la
 * página no puede leerlo —la cookie es `HttpOnly`—.
 *
 * `POST /auth/exchange` se conserva para clientes de script: canjea el token explícito por la misma
 * cookie. Ninguna de las dos rutas exige autorización: son la puerta de entrada. No hay `Secure`
 * (D179, sin TLS).
 */
import type { Component } from "@rorqual/stroma"
import { AUTH_COOKIE } from "./http-identity.ts"

/** Vida de la cookie en segundos: 30 días, `HttpOnly`, `Path=/`, `SameSite=Strict`. */
const DEFAULT_MAX_AGE = 30 * 24 * 60 * 60

export interface AuthExchangeOptions {
  /** Token del operador que se canjea por la cookie. */
  readonly token: string
  /** Vida de la cookie en segundos. Por defecto, 30 días. */
  readonly maxAgeSeconds?: number
}

/**
 * Compara en tiempo constante y sin cortocircuito por el primer byte distinto.
 *
 * Vale para comparar secretos: el tiempo no depende de cuántos bytes coinciden.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
  return difference === 0
}

/** Cabecera `Set-Cookie` de la sesión de navegador. */
function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${AUTH_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAgeSeconds}`
}

/**
 * Página que ve el navegador cuando el enlace de lanzamiento ya no vale.
 *
 * Es HTML y no el sobre JSON porque la abre una persona, no un cliente de script; el `401` mantiene
 * el código estable para quien la pida con `fetch`.
 */
function launchDenied(): Response {
  const body = `<!DOCTYPE html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Rorqual</title></head>
  <body>
    <p>Este enlace de lanzamiento no es válido o ya se usó.</p>
    <p>Reinicia el modo <code>web</code> y abre el enlace que imprime el proceso.</p>
  </body>
</html>`
  return new Response(body, {
    status: 401,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  })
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
  const maxAge = options.maxAgeSeconds ?? DEFAULT_MAX_AGE
  return {
    inject: ["http", "http.wire"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.http.register({
        method: "POST",
        path: "/auth/exchange",
        access: "public",
        handler: async (request) => {
          let token: unknown
          try {
            // `Request.json()` devuelve `unknown` en los tipos de Node; el cast fija la forma que
            // este intercambio espera sin depender del `any` de la librería de Deno
            const body = await request.json() as { readonly token?: unknown } | null
            token = body?.token
          } catch {
            token = undefined
          }
          if (typeof token !== "string" || !timingSafeEqual(token, options.token)) {
            return ctx["http.wire"].error("unauthorized", "Missing or invalid credentials")
          }
          return ctx["http.wire"].json(
            200,
            { ok: true },
            { "set-cookie": sessionCookie(options.token, maxAge) },
          )
        },
      })
    },
  }
}

export interface AuthLaunchOptions {
  /** Token del operador que la cookie lleva; el mismo que compara `cookieIdentityComponent`. */
  readonly token: string
  /** Token de un solo uso que viaja en el enlace impreso al arrancar. */
  readonly launchToken: string
  /** Vida de la cookie en segundos. Por defecto, 30 días. */
  readonly maxAgeSeconds?: number
}

/**
 * Plugin del enlace de lanzamiento: registra `GET /auth/launch`.
 *
 * El token de lanzamiento es de un solo uso y vive en memoria del proceso: el primero que abre el
 * enlace se lleva la cookie y los siguientes reciben la página de enlace inválido. Reiniciar el modo
 * emite uno nuevo. No se canjea por el token del operador ni se guarda en disco.
 */
export function authLaunchComponent(options: AuthLaunchOptions): Component {
  if (typeof options.token !== "string" || options.token.length === 0) {
    throw new TypeError("authLaunchComponent requires a non-empty token")
  }
  if (typeof options.launchToken !== "string" || options.launchToken.length === 0) {
    throw new TypeError("authLaunchComponent requires a non-empty launch token")
  }
  const maxAge = options.maxAgeSeconds ?? DEFAULT_MAX_AGE
  return {
    inject: ["http", "http.wire"],
    provide: [],
    apply: async function* (ctx) {
      let used = false
      yield ctx.http.register({
        method: "GET",
        path: "/auth/launch",
        access: "public",
        handler: (request) => {
          const given = new URL(request.url).searchParams.get("t") ?? ""
          // Un enlace ya usado muere aunque se repita: el token no se reutiliza.
          if (used || !timingSafeEqual(given, options.launchToken)) {
            return Promise.resolve(launchDenied())
          }
          used = true
          return Promise.resolve(
            new Response(null, {
              status: 302,
              headers: {
                location: "/",
                "set-cookie": sessionCookie(options.token, maxAge),
                "cache-control": "no-store",
              },
            }),
          )
        },
      })
    },
  }
}
