import type { Component } from "@stroma/core"
import { isJsonSerializable, UNSERIALIZABLE } from "./contracts.ts"
import type {
  ApprovalDecision,
  ApprovalRequest,
  ApprovalRuleStore,
  HttpAddress,
  HttpRoute,
  HttpServer,
  SessionCreateOptions,
} from "./contracts.ts"
import { HarnessError, type HarnessErrorCode } from "./errors.ts"
import { readExecutionMode } from "./capabilities/containment.ts"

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
 * plataforma; `null` desactiva el bind y deja solo `httpServer.fetch` (tests y mounts embebidos).
 */
export type ServeFn = (
  options: ServeOptions,
  handler: (request: Request) => Promise<Response>,
) => ServeHandle

export interface RateLimitOptions {
  /** Ventana del limitador en milisegundos. Por defecto, un minuto. */
  readonly windowMs?: number
  /** Peticiones permitidas por ventana y credencial. Por defecto, 120. */
  readonly max?: number
}

export interface HttpOptions {
  /** Interfaz de escucha. Por defecto `127.0.0.1`: el servidor no lleva TLS ni política de origen. */
  readonly hostname?: string
  /** Puerto de escucha. Por defecto 8787; `0` pide uno asignado por el sistema. */
  readonly port?: number
  /**
   * Token `Bearer` exigido en todas las rutas salvo `/health`.
   *
   * Es obligatorio: un servidor sin credencial no arranca, para que la exposición no sea un
   * descuido. `allowAnonymous` es la excepción explícita para desarrollo y pruebas.
   */
  readonly authToken?: string
  /** Desactiva la autenticación. Solo para desarrollo local y pruebas. */
  readonly allowAnonymous?: boolean
  /** Tamaño máximo del cuerpo de una petición. Por defecto, 64 KiB. */
  readonly maxBodyBytes?: number
  /** Plazo máximo para leer el cuerpo de una petición. Por defecto, 30 s. */
  readonly bodyTimeoutMs?: number
  /** Límite básico por credencial. `false` lo desactiva. */
  readonly rateLimit?: RateLimitOptions | false
  /**
   * Orígenes autorizados para CORS.
   *
   * Sin valor, el servidor es **de mismo origen**: no emite cabeceras CORS y un navegador servido
   * desde otro origen no puede consumirlo. Con una lista, el origen que coincida recibe las
   * cabeceras y el preflight `OPTIONS` responde por las rutas existentes (D74).
   */
  readonly allowedOrigins?: readonly string[]
  readonly onListen?: (address: ServeAddress) => void
  /** Bind del servidor; `null` desactiva el bind y deja solo `httpServer.fetch`. */
  readonly serve: ServeFn | null
  /** Destino de los errores internos. Por defecto, se descartan. */
  readonly logger?: (line: string) => void
}

/**
 * Cabeceras que el preflight autoriza.
 *
 * `authorization` y `content-type` son las del cliente HTTP; `last-event-id` es la reanudación del
 * stream (`?since=` es equivalente, pero el cliente `fetch` de la 5.3 la manda como tal), que sin
 * esta entrada el navegador rechazaba al reconectar (D80).
 */
const CORS_ALLOWED_HEADERS = "authorization, content-type, last-event-id"

/**
 * Plugin HTTP: sirve sesiones y ejecuciones sobre el harness.
 *
 * No inyecta `llm` ni conoce credenciales del proveedor: el transporte solo puede hablar de
 * sesiones y ejecuciones, así que las API keys no salen del proceso del harness.
 */
export function httpComponent(options: HttpOptions): Component {
  const resolved = resolveOptions(options)
  return {
    // El transporte lee la vista de sesión (M6) y no el bus ni el árbol de la sesión: por eso ya no
    // inyecta `events` ni consulta `mounted().service(...)`. `llm` sigue fuera, que es la garantía
    // que importa (D64, D69). `approvalRules` es opcional: sin almacén no hay rutas de reglas y una
    // decisión con `scope: "workspace"` se rechaza (M4b).
    inject: ["sessionStore", "sessionRuns", "runManager"],
    optional: ["approvalRules"],
    provide: ["httpServer"],
    apply: async function* (ctx) {
      const runtime = new HttpRuntime(resolved)
      for (const route of sessionRoutes(ctx, resolved)) runtime.register(route)
      runtime.register(approvalRoute(ctx, resolved))
      const rules = ctx.get("approvalRules") as ApprovalRuleStore | undefined
      if (rules !== undefined) {
        for (const route of approvalRulesRoutes(rules)) runtime.register(route)
      }

      const server = resolved.serve === null ? undefined : resolved.serve({
        hostname: resolved.hostname,
        port: resolved.port,
        signal: runtime.signal,
        onListen: (address) => {
          runtime.setAddress(address)
          resolved.onListen?.(address)
        },
      }, (request) => runtime.fetch(request))

      yield async () => {
        // El abort cierra los streams en vuelo (SSE); `shutdown` espera a que las conexiones
        // terminen, en vez de cortarlas a mitad de una respuesta.
        runtime.abort()
        await server?.shutdown()
      }
      yield ctx.provide("httpServer", runtime)
    },
  }
}

type ApplyContext = Parameters<NonNullable<Component["apply"]>>[0]

const STATUS_BY_CODE: Readonly<Record<HarnessErrorCode, number>> = {
  not_found: 404,
  conflict: 409,
  invalid_input: 400,
  payload_too_large: 413,
  request_timeout: 408,
  too_many_streams: 429,
  not_implemented: 501,
  // Errores de capacidad: ninguna ruta HTTP los produce hoy, pero el mapa es exhaustivo.
  outside_roots: 403,
  too_large: 413,
  permission_denied: 403,
  timeout: 504,
  // Manifiesto de despliegue (M16.2): la petición es válida pero pide algo que esta fase no
  // ejecuta. Es un 400 con código propio para que el cliente sepa qué corregir.
  unsupported_format: 400,
  unsupported_scope: 400,
}

function sessionRoutes(ctx: ApplyContext, options: ResolvedHttpOptions): readonly HttpRoute[] {
  return [
    {
      method: "GET",
      path: "/health",
      handler: () => jsonResponse(200, { status: "ok" }),
    },
    {
      method: "POST",
      path: "/sessions",
      handler: async (request) => {
        // El modo es opcional: un cliente sin cuerpo crea la sesión con el default del store. Se lee
        // el cuerpo solo para aceptar `{ mode }`; `readJsonBody` devuelve `undefined` si no hay.
        const session = await ctx.sessionStore.create(
          readSessionCreate(
            await readJsonBody(request, options.maxBodyBytes, options.bodyTimeoutMs),
          ),
        )
        const containment = session.service("containment")
        return jsonResponse(201, {
          id: session.id,
          createdAt: session.createdAt,
          ...(session.workspace === undefined ? {} : { workspace: session.workspace }),
          ...(containment === undefined ? {} : { containment }),
        })
      },
    },
    {
      method: "GET",
      path: "/sessions",
      handler: () =>
        jsonResponse(200, {
          // La agrupación es una proyección de la cabecera (M6): el almacenamiento sigue plano.
          groups: ctx.sessionStore.groups(),
          quarantined: ctx.sessionStore.quarantined(),
        }),
    },
    {
      method: "GET",
      path: "/sessions/:id",
      handler: (_request, params) => {
        // Una sola lectura sirve la vista (M6): historial, estado, aprobaciones pendientes y la
        // marca del stream. No monta el árbol, así que observar no materializa la sesión.
        const view = ctx.sessionStore.view(params.id)
        if (!view) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        return jsonResponse(200, {
          ...view,
          // El `details` de una solicitud puede no serializar; se sustituye en el borde.
          approvals: view.approvals.map(wireApproval),
        })
      },
    },
    {
      method: "GET",
      path: "/sessions/:id/entries",
      handler: (_request, params) => {
        const entries = ctx.sessionStore.entries(params.id)
        if (entries === undefined) {
          throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        }
        return jsonResponse(200, {
          entries,
          // La hoja es el punto de corte por defecto de un fork: el cliente no tiene que adivinarla.
          leafId: entries.at(-1)?.id ?? null,
        })
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/fork",
      handler: async (request, params) => {
        const body = await readJsonBody(request, options.maxBodyBytes, options.bodyTimeoutMs)
        let entryId: string | undefined
        if (body !== undefined) {
          if (!isRecord(body)) {
            throw new HarnessError(
              "invalid_input",
              "Body must be JSON of the form { entryId?: string }",
            )
          }
          if (body.entryId !== undefined && typeof body.entryId !== "string") {
            throw new HarnessError("invalid_input", "entryId must be a string")
          }
          entryId = body.entryId
        }
        const forked = await ctx.sessionStore.fork(params.id, entryId)
        return jsonResponse(201, { id: forked.id, createdAt: forked.createdAt })
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/clone",
      handler: async (_request, params) => {
        const cloned = await ctx.sessionStore.clone(params.id)
        return jsonResponse(201, { id: cloned.id, createdAt: cloned.createdAt })
      },
    },
    {
      method: "DELETE",
      path: "/sessions/:id",
      handler: async (_request, params) => {
        if (!await ctx.sessionStore.remove(params.id)) {
          throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        }
        return new Response(null, { status: 204 })
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/messages",
      handler: async (request, params) => {
        const body = await readJsonBody(request, options.maxBodyBytes, options.bodyTimeoutMs)
        if (!isRecord(body) || typeof body.message !== "string" || !body.message.trim()) {
          throw new HarnessError(
            "invalid_input",
            "Body must be JSON of the form { message: string }",
          )
        }
        const run = await ctx.runManager.start(params.id, body.message)
        return jsonResponse(202, { runId: run.id })
      },
    },
    {
      /**
       * Compactación manual (M9).
       *
       * La lógica vive en el servicio de la sesión: el transporte solo valida el cuerpo y el estado
       * del run. Una sesión que está ejecutando responde 409 —cortar el contexto de una ejecución
       * en vuelo dejaría al loop con una petición a medias— y una composición sin compactación
       * responde 501 en vez de fingir.
       */
      method: "POST",
      path: "/sessions/:id/compact",
      handler: async (request, params) => {
        const body = await readJsonBody(request, options.maxBodyBytes, options.bodyTimeoutMs)
        let instructions: string | undefined
        if (body !== undefined && body !== null) {
          if (!isRecord(body)) {
            throw new HarnessError(
              "invalid_input",
              "Body must be JSON of the form { instructions?: string }",
            )
          }
          if (body.instructions !== undefined && typeof body.instructions !== "string") {
            throw new HarnessError("invalid_input", "instructions must be a string")
          }
          instructions = body.instructions as string | undefined
        }
        const status = ctx.sessionRuns.status(params.id)
        if (status === "missing") {
          throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        }
        if (status === "running") {
          throw new HarnessError("conflict", `Session is running: ${params.id}`)
        }
        const managed = await ctx.sessionStore.open(params.id)
        if (!managed) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        const compaction = managed.service("compaction")
        if (compaction === undefined) {
          throw new HarnessError(
            "not_implemented",
            "This session's composition has no compaction service",
          )
        }
        const outcome = await compaction.compact(
          instructions === undefined ? {} : { instructions },
        )
        return jsonResponse(200, outcome)
      },
    },
    {
      /**
       * Recarga explícita (M14.13, M16).
       *
       * El store desmonta y vuelve a montar el árbol contra el índice vigente del perfil; el
       * transcript no cambia. Una sesión en ejecución responde 409 y una que no puede recargarse
       * —sin perfil, o lanzada sin `--profile`— responde 400 nombrando el motivo. Sin generación
       * (D158), la respuesta solo confirma la sesión que se remontó.
       */
      method: "POST",
      path: "/sessions/:id/reload",
      handler: async (_request, params) => {
        const managed = await ctx.sessionStore.reload(params.id)
        return jsonResponse(200, {
          id: managed.id,
          ...(managed.profile === undefined ? {} : { profile: managed.profile }),
        })
      },
    },
    {
      method: "POST",
      path: "/sessions/:id/cancel",
      handler: (_request, params) => {
        if (ctx.sessionRuns.status(params.id) === "missing") {
          throw new HarnessError("not_found", `Unknown session: ${params.id}`)
        }
        return jsonResponse(200, { cancelled: ctx.runManager.cancel(params.id) })
      },
    },
  ]
}

/**
 * Ruta de respuesta de un approval (D92).
 *
 * La capacidad vive en la composición de la sesión, así que la ruta abre la sesión —ya está
 * abierta si hay algo pendiente: lo pidió una ejecución— y llama a su `resolve`. Cada solicitud es
 * de un solo uso, así que un id desconocido, uno ya resuelto o una sesión sin `approval` montado
 * responden `404`: no hay nada que resolver.
 *
 * El cuerpo es `{ outcome, reason?, scope? }`. La validación es del transporte y no del servicio:
 * `outcome` es obligatorio y solo admite los tres desenlaces, `reason` es texto y `scope` admite
 * `once` o `workspace`. El ámbito persistente exige un almacén de reglas montado y una huella del
 * input; se comprueba **antes** de resolver para que el cliente reciba `invalid_input` en vez de un
 * `404` que ocultaría el motivo.
 */
function approvalRoute(ctx: ApplyContext, options: ResolvedHttpOptions): HttpRoute {
  return {
    method: "POST",
    path: "/sessions/:id/approvals/:approvalId",
    handler: async (request, params) => {
      const decision = readApprovalDecision(
        await readJsonBody(request, options.maxBodyBytes, options.bodyTimeoutMs),
      )
      const managed = await ctx.sessionStore.open(params.id)
      if (!managed) throw new HarnessError("not_found", `Unknown session: ${params.id}`)
      const approval = managed.service("approval")
      if (approval === undefined) {
        throw new HarnessError("not_found", `Unknown approval: ${params.approvalId}`)
      }
      if (decision.scope === "workspace") {
        if (!approval.scopes().includes("workspace")) {
          throw new HarnessError(
            "invalid_input",
            "This session has no persistent approval-rule store; use scope 'once'",
          )
        }
        const pending = approval.pending().find((entry) => entry.id === params.approvalId)
        // Un id ya resuelto o desconocido no se convierte en `invalid_input`: cae al `404` de
        // `resolve`, que es la respuesta de una solicitud de un solo uso.
        if (pending !== undefined && pending.inputDigest === undefined) {
          throw new HarnessError(
            "invalid_input",
            "The approval has no input digest to bind a workspace rule",
          )
        }
      }
      if (!approval.resolve(params.approvalId, decision)) {
        throw new HarnessError("not_found", `Unknown approval: ${params.approvalId}`)
      }
      return jsonResponse(200, {
        resolved: true,
        approvalId: params.approvalId,
        outcome: decision.outcome,
      })
    },
  }
}

/**
 * Rutas de las reglas persistentes de aprobación (M4b).
 *
 * El almacén está acotado al workspace en su construcción, así que estas rutas no llevan sesión.
 * Sin almacén no se registran: un despliegue sin reglas responde `404` en vez de fingir una lista
 * vacía. La revocación es explícita y visible porque un permiso permanente debe poder retirarse.
 */
function approvalRulesRoutes(rules: ApprovalRuleStore): readonly HttpRoute[] {
  return [
    {
      method: "GET",
      path: "/approval-rules",
      handler: async () => jsonResponse(200, { rules: await rules.list() }),
    },
    {
      method: "DELETE",
      path: "/approval-rules/:ruleId",
      handler: async (_request, params) => {
        if (!await rules.revoke(params.ruleId)) {
          throw new HarnessError("not_found", `Unknown approval rule: ${params.ruleId}`)
        }
        return jsonResponse(200, { revoked: true, ruleId: params.ruleId })
      },
    },
  ]
}

/** Valida el cuerpo de una respuesta de approval; el servicio no confía en la forma. */
function readApprovalDecision(body: unknown): ApprovalDecision {
  if (!isRecord(body)) {
    throw new HarnessError("invalid_input", "Body must be JSON of the form { outcome }")
  }
  const outcome = body.outcome
  if (outcome !== "allowed" && outcome !== "denied" && outcome !== "cancelled") {
    throw new HarnessError("invalid_input", "outcome must be 'allowed', 'denied' or 'cancelled'")
  }
  if (body.reason !== undefined && typeof body.reason !== "string") {
    throw new HarnessError("invalid_input", "reason must be a string")
  }
  if (body.scope !== undefined && body.scope !== "once" && body.scope !== "workspace") {
    throw new HarnessError("invalid_input", "scope must be 'once' or 'workspace'")
  }
  return {
    outcome,
    ...(body.reason === undefined ? {} : { reason: body.reason }),
    ...(body.scope === undefined ? {} : { scope: body.scope as "once" | "workspace" }),
  }
}

/**
 * Valida el cuerpo del alta de sesión (M3).
 *
 * Sin cuerpo se usa el modo por defecto del store. Un cuerpo con `mode` lo valida
 * `readExecutionMode`; un valor desconocido es `invalid_input`, no un 500. Un cuerpo que no es un
 * objeto también se rechaza: un cliente que manda basura no puede crear una sesión a medias.
 */
function readSessionCreate(body: unknown): SessionCreateOptions {
  if (body === undefined || body === null) return {}
  if (!isRecord(body)) {
    throw new HarnessError("invalid_input", "Body must be JSON of the form { mode }")
  }
  if (body.mode === undefined) return {}
  try {
    return { mode: readExecutionMode(body.mode) }
  } catch {
    throw new HarnessError(
      "invalid_input",
      "mode must be 'read-only', 'workspace-write' or 'full'",
    )
  }
}

/**
 * Deja una solicitud lista para el JSON de la respuesta.
 *
 * El detalle de la sesión se serializa entero, así que un `details` que no se puede serializar
 * convertiría el `200` en un `500` y dejaría al cliente sin la sesión y sin la solicitud que venía a
 * contestar. La capacidad ya lo sustituye en el origen (6.2); esto cubre a cualquier otro
 * `ApprovalService` de la composición.
 */
function wireApproval(request: ApprovalRequest): ApprovalRequest {
  if (request.details === undefined || isJsonSerializable(request)) return request
  return { ...request, details: UNSERIALIZABLE }
}

class HttpRuntime implements HttpServer {
  readonly #routes: HttpRoute[] = []
  readonly #authToken?: string
  readonly #allowAnonymous: boolean
  readonly #limiter?: RateLimiter
  /** Cubeta compartida de intentos fallidos: frena el forcejeo que rota tokens (D68). */
  readonly #failedLimiter?: RateLimiter
  readonly #allowedOrigins: readonly string[]
  readonly #logger?: (line: string) => void
  readonly #closing = new AbortController()
  #address?: HttpAddress

  constructor(options: ResolvedHttpOptions) {
    this.#authToken = options.authToken
    this.#allowAnonymous = options.allowAnonymous
    this.#limiter = options.rateLimit === false ? undefined : new RateLimiter(options.rateLimit)
    this.#failedLimiter = options.rateLimit === false
      ? undefined
      : new RateLimiter(options.rateLimit)
    this.#allowedOrigins = options.allowedOrigins
    this.#logger = options.logger
  }

  /** Señal de cierre del servidor; se combina con la de cada petición. */
  get signal(): AbortSignal {
    return this.#closing.signal
  }

  abort(): void {
    this.#closing.abort()
  }

  /** Lo llama el `onListen` del bind real; con `serve: null` nunca hay dirección. */
  setAddress(address: HttpAddress): void {
    this.#address = address
  }

  address(): HttpAddress | undefined {
    return this.#address
  }

  register(route: HttpRoute): () => void {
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

  async fetch(request: Request): Promise<Response> {
    const cors = this.#corsHeaders(request)
    try {
      const path = normalizePath(new URL(request.url).pathname)
      // El preflight de un navegador no lleva credencial: se responde antes de autenticar y solo
      // si el origen está autorizado y la ruta existe.
      if (request.method === "OPTIONS") return this.#preflight(path, cors)

      const matched = this.#match(request.method, path)
      if (!matched) throw new HarnessError("not_found", `No route for ${request.method} ${path}`)

      // `/health` queda fuera de autenticación y límite: sirve para saber si el proceso vive.
      if (!(matched.route.method === "GET" && matched.route.path === "/health")) {
        // El límite corre **antes** de autenticar: una credencial inválida es el único canal que
        // un atacante controla y no puede quedar sin throttle (D68).
        const limited = this.#limit(request)
        if (limited) return this.#withCors(limited, cors)
        const unauthorized = this.#authorize(request)
        if (unauthorized) {
          return this.#withCors(this.#chargeInvalidFailure() ?? unauthorized, cors)
        }
      }

      const signal = AbortSignal.any([request.signal, this.#closing.signal])
      return this.#withCors(await matched.route.handler(request, matched.params, signal), cors)
    } catch (error) {
      return this.#withCors(this.#failure(error), cors)
    }
  }

  /** Cabeceras CORS del origen, si está en la allowlist; vacío en el modo de mismo origen. */
  #corsHeaders(request: Request): Record<string, string> {
    const origin = request.headers.get("origin")
    if (!origin || this.#allowedOrigins.length === 0) return {}
    if (!this.#allowedOrigins.includes(origin)) return {}
    return { "access-control-allow-origin": origin, "vary": "origin" }
  }

  #withCors(response: Response, cors: Record<string, string>): Response {
    if (Object.keys(cors).length === 0) return response
    const headers = new Headers(response.headers)
    for (const [name, value] of Object.entries(cors)) headers.set(name, value)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }

  /** Preflight `OPTIONS`: responde por las rutas existentes con los métodos registrados. */
  #preflight(path: string, cors: Record<string, string>): Response {
    const methods = new Set<string>(["OPTIONS"])
    if (Object.keys(cors).length > 0) {
      for (const route of this.#routes) if (matchPath(route.path, path)) methods.add(route.method)
    }
    if (methods.size === 1) {
      return errorResponse(404, "not_found", `No route for OPTIONS ${path}`)
    }
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        "access-control-allow-methods": [...methods].join(", "),
        "access-control-allow-headers": CORS_ALLOWED_HEADERS,
        "access-control-max-age": "600",
      },
    })
  }

  #match(
    method: string,
    path: string,
  ): { route: HttpRoute; params: Record<string, string> } | undefined {
    for (const route of this.#routes) {
      if (route.method !== method) continue
      const params = matchPath(route.path, path)
      if (params) return { route, params }
    }
    return undefined
  }

  #authorize(request: Request): Response | undefined {
    if (this.#allowAnonymous) return undefined
    const header = request.headers.get("authorization") ?? ""
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : ""
    if (!this.#authToken || !token || !timingSafeEqual(token, this.#authToken)) {
      return errorResponse(401, "unauthorized", "Missing or invalid credentials")
    }
    return undefined
  }

  #limit(request: Request): Response | undefined {
    if (!this.#limiter) return undefined
    // La credencial es la identidad más barata y suficiente para un límite básico: restringe por
    // token, no por IP, porque el servidor habla con clientes autenticados.
    const key = request.headers.get("authorization") ?? "anonymous"
    return this.#checkLimit(this.#limiter, key, "Too many requests")
  }

  /**
   * Cobra el intento fallido a una cubeta compartida.
   *
   * El límite por credencial no frena a quien rota tokens: cada token presentado tiene su propia
   * ventana. Esta cubeta es única, así que el total de intentos inválidos por ventana está acotado.
   */
  #chargeInvalidFailure(): Response | undefined {
    if (!this.#failedLimiter) return undefined
    return this.#checkLimit(this.#failedLimiter, "invalid", "Too many failed attempts")
  }

  #checkLimit(limiter: RateLimiter, key: string, message: string): Response | undefined {
    const result = limiter.check(key)
    if (result.allowed) return undefined
    return errorResponse(429, "rate_limited", message, {
      "retry-after": String(result.retryAfterSeconds),
    })
  }

  #failure(error: unknown): Response {
    if (error instanceof HarnessError) {
      return errorResponse(STATUS_BY_CODE[error.code], error.code, error.message)
    }
    this.#logger?.(
      `http: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
    )
    return errorResponse(500, "internal", "Internal error")
  }
}

class RateLimiter {
  readonly #windowMs: number
  readonly #max: number
  readonly #buckets = new Map<string, { count: number; resetAt: number }>()

  constructor(options: { readonly windowMs: number; readonly max: number }) {
    this.#windowMs = options.windowMs
    this.#max = options.max
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    let bucket = this.#buckets.get(key)
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.#windowMs }
      this.#buckets.set(key, bucket)
      this.#prune(now)
    }
    if (bucket.count >= this.#max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      }
    }
    bucket.count += 1
    return { allowed: true, retryAfterSeconds: 0 }
  }

  /** Evita que el mapa crezca sin límite cuando llegan credenciales distintas. */
  #prune(now: number): void {
    if (this.#buckets.size <= 1024) return
    for (const [key, bucket] of this.#buckets) if (bucket.resetAt <= now) this.#buckets.delete(key)
  }
}

interface ResolvedHttpOptions {
  readonly hostname: string
  readonly port: number
  readonly authToken?: string
  readonly allowAnonymous: boolean
  readonly maxBodyBytes: number
  readonly bodyTimeoutMs: number
  readonly allowedOrigins: readonly string[]
  readonly rateLimit: false | { readonly windowMs: number; readonly max: number }
  readonly onListen?: (address: ServeAddress) => void
  readonly serve: ServeFn | null
  readonly logger?: (line: string) => void
}

function resolveOptions(options: HttpOptions): ResolvedHttpOptions {
  const port = options.port ?? 8787
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError("port must be an integer between 0 and 65535")
  }
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RangeError("maxBodyBytes must be a positive integer")
  }
  const bodyTimeoutMs = options.bodyTimeoutMs ?? 30_000
  if (!Number.isInteger(bodyTimeoutMs) || bodyTimeoutMs < 1) {
    throw new RangeError("bodyTimeoutMs must be a positive integer")
  }
  if (options.serve === undefined) {
    throw new TypeError("httpComponent requires a serve port, or serve: null to disable the bind")
  }
  const allowAnonymous = options.allowAnonymous ?? false
  if (!allowAnonymous && !options.authToken) {
    // Falla cerrado: exponer el harness sin credencial no puede ser el camino por defecto.
    throw new Error("httpComponent requires authToken, or allowAnonymous for local development")
  }
  return {
    hostname: options.hostname ?? "127.0.0.1",
    port,
    authToken: options.authToken,
    allowAnonymous,
    maxBodyBytes,
    bodyTimeoutMs,
    allowedOrigins: options.allowedOrigins ?? [],
    rateLimit: options.rateLimit === false ? false : {
      windowMs: options.rateLimit?.windowMs ?? 60_000,
      max: options.rateLimit?.max ?? 120,
    },
    onListen: options.onListen,
    serve: options.serve,
    logger: options.logger,
  }
}

function jsonResponse(status: number, body: unknown, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  })
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return jsonResponse(status, { error: { code, message } }, headers)
}

async function readJsonBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<unknown> {
  const declared = request.headers.get("content-length")
  if (declared !== null && Number(declared) > maxBytes) {
    throw new HarnessError("payload_too_large", `Request body exceeds ${maxBytes} bytes`)
  }
  const text = await readTextBody(request, maxBytes, timeoutMs)
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new HarnessError("invalid_input", "Request body was not valid JSON")
  }
}

async function readTextBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<string> {
  const body = request.body
  if (!body) return ""
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let text = ""
  let timedOut = false
  // Un cliente que abre el cuerpo y no lo termina no puede retener la petición indefinidamente:
  // al vencer el plazo se cancela la lectura y la respuesta es 408 (D68).
  const timer = setTimeout(() => {
    timedOut = true
    try {
      reader.cancel().catch(() => undefined)
    } catch {
      // El lector ya se liberó: la lectura terminó justo antes del plazo.
    }
  }, timeoutMs)
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (timedOut) {
        throw new HarnessError("request_timeout", `Request body timed out after ${timeoutMs} ms`)
      }
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new HarnessError("payload_too_large", `Request body exceeds ${maxBytes} bytes`)
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return text
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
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
        // Codificación inválida en un parámetro: es una petición mal formada, no un fallo del
        // servidor. Antes escapaba del mapeo y salía como 500 (D71).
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

/** Comparación de tokens sin cortocircuito por el primer byte distinto. */
function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index]
  return difference === 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
