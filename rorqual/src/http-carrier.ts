/**
 * Plugin carrier: bind, tabla de rutas, fallback, `read` en proceso y ciclo de vida
 * (modo-serve.md, §4.2, §5.1, §5.5; D179).
 *
 * El carrier es genérico: no conoce identidad, cuota ni CORS. Corre la lista ordenada de
 * interceptores que la composición eligió (`pipeline`, hoy vacía en el corte mínimo) y
 * delega el formato a `http.wire`, que inyecta como dependencia obligatoria. Sin `http.wire`
 * el carrier queda `PENDING` y la composición no arranca (§7, regla 5).
 *
 * Sin TLS (D179): el puerto `ServeFn` es HTTP plano en las tres plataformas. Un bind no
 * loopback exige `trustedHosts` por el fence, no material de certificado en el harness.
 */
import type { Component, DependencyKey } from "@rorqual/stroma"
import type {
  HttpAccess,
  HttpAddress,
  HttpAdmissionContext,
  HttpCarrier,
  HttpFacts,
  HttpInterceptor,
  HttpPipeline,
  HttpRequestContext,
  HttpResponder,
  HttpSurfaceRoute,
  HttpUpgradeHandler,
  HttpWire,
  Principal,
} from "./contracts.ts"
import { HarnessError } from "./errors.ts"
import { assertSurfaceRoute } from "./http-validate.ts"
import { failureResponse } from "./http-wire.ts"

/** Dirección donde quedó escuchando el servidor. */
export type ServeAddress = HttpAddress

export interface ServeOptions {
  readonly hostname: string
  readonly port: number
  readonly signal: AbortSignal
  readonly onListen?: (address: ServeAddress) => void
}

export interface ServeHandle {
  shutdown(): Promise<void>
}

/**
 * Bind del servidor. **Obligatorio**: el harness no abre un socket por su cuenta, lo aporta la
 * plataforma; `null` desactiva el bind y deja solo `HttpCarrier.read` (tests y mounts
 * embebidos).
 */
export type ServeFn = (
  options: ServeOptions,
  handler: (request: Request) => Promise<Response>,
) => ServeHandle

export interface CarrierOptions {
  /** Interfaz de escucha. Por defecto `127.0.0.1`. El carrier rechaza wildcard. */
  readonly hostname?: string
  /** Puerto de escucha. Por defecto 8787; `0` pide uno asignado por el sistema. */
  readonly port?: number
  /**
   * Orden de admisión como valor (§6). Cada nombre admite la forma corta (`trust`) o la
   * key completa (`http.trust`). El carrier resuelve cada eslabón por su key al activarse.
   */
  readonly pipeline?: HttpPipeline
  /** Bind del servidor; `null` desactiva el bind y deja solo `HttpCarrier.read`. */
  readonly serve: ServeFn | null
  readonly onListen?: (address: ServeAddress) => void
  /** Destino de los errores internos. Por defecto, se descartan. */
  readonly logger?: (line: string) => void
}

interface ResolvedCarrierOptions {
  readonly hostname: string
  readonly port: number
  readonly pipeline: HttpPipeline
  readonly serve: ServeFn | null
  readonly onListen?: (address: ServeAddress) => void
  readonly logger?: (line: string) => void
}

/** Nombre corto del eslabón, igual que en el validador. */
function shortName(name: string): string {
  return name.startsWith("http.") ? name.slice("http.".length) : name
}

/** Key de servicio de un eslabón del pipeline. */
function interceptorKey(name: string): string {
  return `http.${shortName(name)}`
}

function resolveOptions(options: CarrierOptions): ResolvedCarrierOptions {
  const port = options.port ?? 8787
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError("port must be an integer between 0 and 65535")
  }
  if (options.serve === undefined) {
    throw new TypeError(
      "carrierComponent requires a serve port, or serve: null to disable the bind",
    )
  }
  return {
    hostname: options.hostname ?? "127.0.0.1",
    port,
    pipeline: options.pipeline ?? [],
    serve: options.serve,
    onListen: options.onListen,
    logger: options.logger,
  }
}

/**
 * Plugin `http`: el carrier de la superficie.
 *
 * Inyecta `http.wire` y cada interceptor de `pipeline`; publica `http` y, si hay puerto,
 * ata el socket al activarse. Retirar el plugin cierra el carrier: aborta las señales,
 * deja de aceptar y espera a las conexiones.
 */
export function carrierComponent(options: CarrierOptions): Component {
  const resolved = resolveOptions(options)
  const inject: readonly DependencyKey[] = [
    "http.wire",
    ...resolved.pipeline.map((name) => interceptorKey(name) as DependencyKey),
  ]
  return {
    inject,
    provide: ["http"],
    apply: async function* (ctx) {
      const wire = ctx.get("http.wire") as HttpWire
      const interceptors: HttpInterceptor[] = resolved.pipeline.map((name) => {
        const interceptor = ctx.get(interceptorKey(name)) as HttpInterceptor | undefined
        if (interceptor === undefined) {
          throw new Error(`carrier: pipeline names ${interceptorKey(name)} but it is not mounted`)
        }
        return interceptor
      })
      const runtime = new HttpCarrierRuntime(resolved, wire, interceptors)

      yield ctx.provide("http", runtime)

      if (resolved.serve !== null) {
        await runtime.listen()
      }

      yield async () => {
        await runtime.close()
      }
    },
  }
}

class HttpCarrierRuntime implements HttpCarrier {
  readonly #routes: HttpSurfaceRoute[] = []
  readonly #upgrades = new Map<string, HttpUpgradeHandler>()
  #fallback: HttpResponder | undefined
  readonly #closing = new AbortController()
  readonly #options: ResolvedCarrierOptions
  readonly #wire: HttpWire
  readonly #interceptors: readonly HttpInterceptor[]
  #server: ServeHandle | undefined
  #address: HttpAddress | undefined
  #closed = false

  constructor(
    options: ResolvedCarrierOptions,
    wire: HttpWire,
    interceptors: readonly HttpInterceptor[],
  ) {
    this.#options = options
    this.#wire = wire
    this.#interceptors = interceptors
  }

  get facts(): HttpFacts {
    return { host: this.#options.hostname, port: this.#address?.port ?? this.#options.port }
  }

  register(route: HttpSurfaceRoute): () => void {
    assertSurfaceRoute(route)
    if (
      this.#routes.some((candidate) =>
        candidate.method === route.method && candidate.path === route.path
      )
    ) {
      throw new Error(`Duplicate HTTP route: ${route.method} ${route.path}`)
    }
    this.#routes.push(route)
    return () => {
      const index = this.#routes.indexOf(route)
      if (index >= 0) this.#routes.splice(index, 1)
    }
  }

  upgrade(path: string, handler: HttpUpgradeHandler): () => void {
    if (typeof path !== "string" || !path.startsWith("/")) {
      throw new Error(`HTTP upgrade declares no absolute path: ${path}`)
    }
    if (this.#upgrades.has(path)) {
      throw new Error(`Duplicate HTTP upgrade: ${path}`)
    }
    this.#upgrades.set(path, handler)
    return () => {
      if (this.#upgrades.get(path) === handler) this.#upgrades.delete(path)
    }
  }

  fallback(responder: HttpResponder): () => void {
    if (this.#fallback !== undefined) {
      throw new Error("Duplicate HTTP fallback: there is a single fallback seat")
    }
    this.#fallback = responder
    return () => {
      if (this.#fallback === responder) this.#fallback = undefined
    }
  }

  read(request: Request, principal?: Principal): Promise<Response> {
    return this.#dispatch(request, principal, true)
  }

  listen(): Promise<HttpAddress> {
    if (this.#options.serve === null) {
      return Promise.reject(
        new Error("carrier: listen requires a serve port; serve: null disables the bind"),
      )
    }
    if (this.#server !== undefined) {
      return Promise.resolve(
        this.#address ?? { hostname: this.#options.hostname, port: this.#options.port },
      )
    }
    const server = this.#options.serve({
      hostname: this.#options.hostname,
      port: this.#options.port,
      signal: this.#closing.signal,
      onListen: (address) => {
        this.#address = address
        this.#options.onListen?.(address)
      },
    }, (request) => this.#dispatch(request, undefined))
    this.#server = server
    // Un puerto `0` lo asigna el sistema: si el puerto no informó la dirección real
    // (plataformas cuyo `onListen` llega con el bind), los hechos conservan el pedido
    // hasta que el puerto lo informe. `listen` resuelve con la dirección conocida.
    return Promise.resolve(
      this.#address ?? { hostname: this.#options.hostname, port: this.#options.port },
    )
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#closing.abort()
    await this.#server?.shutdown()
  }

  async #dispatch(
    request: Request,
    admitted?: Principal,
    inProcess = false,
  ): Promise<Response> {
    let response: Response
    let principal = admitted
    let access: HttpAccess = "principal"
    try {
      const path = normalizePath(new URL(request.url).pathname)
      const matched = this.#match(request.method, path)
      // Sin match ni fallback: la admisión decide primero (fallar cerrado: como
      // `principal`), para que una petición sin credencial no aprenda que no hay ruta.
      access = matched?.route.access ?? (this.#fallback !== undefined ? "public" : "principal")
      let context: HttpRequestContext = {
        facts: this.facts,
        params: matched?.params ?? {},
        ...(principal === undefined ? {} : { principal }),
        signal: AbortSignal.any([request.signal, this.#closing.signal]),
      }
      // `read` es la vía en proceso: quien llama ya admitió al principal y no hay
      // navegador que confundir, así que el pipeline no corre. Por socket sí (§4.3).
      if (!inProcess) {
        for (const interceptor of this.#interceptors) {
          if (interceptor.before === undefined) continue
          const outcome = await interceptor.before(request, this.facts, {
            access,
            ...(principal === undefined ? {} : { principal }),
          })
          if (outcome.kind === "deny") {
            response = this.#wire.error(outcome.code, outcome.message)
            return this.#after(request, response, {
              access,
              ...(principal === undefined ? {} : { principal }),
            })
          }
          if (outcome.kind === "response") {
            return this.#after(request, outcome.response, {
              access,
              ...(principal === undefined ? {} : { principal }),
            })
          }
          if (outcome.principal !== undefined) principal = outcome.principal
          context = { ...context, ...(principal === undefined ? {} : { principal }) }
        }
      }
      const handler = matched?.route.handler ?? this.#fallback
      if (handler === undefined) {
        response = this.#wire.error("not_found", `No route for ${request.method} ${path}`)
      } else {
        response = await handler(request, context)
      }
    } catch (error) {
      response = failureResponse(error, this.#options.logger)
    }
    return inProcess ? response : this.#after(request, response, {
      access,
      ...(principal === undefined ? {} : { principal }),
    })
  }

  async #after(
    request: Request,
    response: Response,
    admission: HttpAdmissionContext,
  ): Promise<Response> {
    let current = response
    for (let index = this.#interceptors.length - 1; index >= 0; index--) {
      const after = this.#interceptors[index].after
      if (after !== undefined) current = await after(request, current, admission)
    }
    return current
  }

  #match(
    method: string,
    path: string,
  ): { route: HttpSurfaceRoute; params: Record<string, string> } | undefined {
    for (const route of this.#routes) {
      if (route.method !== method) continue
      const params = matchPath(route.path, path)
      if (params) return { route, params }
    }
    return undefined
  }
}

function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/"
  const collapsed = pathname.replace(/\/{2,}/g, "/")
  return collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed
}

/** Empareja un patrón con segmentos `:param`; devuelve los parámetros o `undefined`. */
function matchPath(pattern: string, path: string): Record<string, string> | undefined {
  const expected = segments(pattern)
  const actual = segments(path)
  if (expected.length !== actual.length) return undefined
  const params: Record<string, string> = {}
  for (let index = 0; index < expected.length; index++) {
    const segment = expected[index]
    if (segment.startsWith(":")) {
      try {
        params[segment.slice(1)] = decodeURIComponent(actual[index])
      } catch {
        // Codificación inválida en un parámetro: petición mal formada, no fallo del servidor.
        throw new HarnessError("invalid_input", "Path parameter was not valid percent-encoding")
      }
      continue
    }
    if (segment !== actual[index]) return undefined
  }
  return params
}

function segments(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0)
}
