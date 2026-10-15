/**
 * Capacidad `approval` (entrega 6.2).
 *
 * `approvalComponent` publica un `ApprovalService` y registra el observador del waterfall
 * `tools.pre_execute` que lo usa (D90/D91). La capacidad no conoce tools concretas: recibe la
 * clasificación que cada tool declara (`kind`, `summary`, `details`) y decide con su política.
 *
 * Política y desenlace:
 *
 * - `policy` decide por clase de operación: `allow` autoriza sin preguntar, `deny` niega y `ask`
 *   consulta al cliente. Por defecto `ask`.
 * - Una solicitud se resuelve una sola vez, por decisión del cliente (`resolve`), por plazo
 *   (`timeoutMs`, con `defaultOutcome`) o por cancelación del run. Una decisión de un solo uso:
 *   `scope` admite hoy únicamente `once`.
 * - Falla cerrado: sin decisión `allowed` y sin política que la conceda, la tool no se ejecuta.
 *   `defaultOutcome` por defecto es `denied`, y solo admite desenlaces que **no** autorizan: un
 *   plazo que autoriza es fail-open y se expresa con una política `allow`, no como valor por
 *   defecto.
 *
 * La capacidad se monta en la composición de la sesión: cada sesión tiene su servicio y su
 * registro de solicitudes, y el `events` que inyecta es el ámbito de hooks de esa sesión, así que
 * una solicitud de una sesión no aparece en las demás (6.0/6.2). El transporte llega a ella por
 * `ManagedSession.service("approval")`.
 *
 * El plazo se mide con `setTimeout` real, no con un reloj inyectable: sin un planificador falso un
 * reloj no permitiría avanzar una espera, y un plazo corto (`timeoutMs`) prueba lo mismo sin
 * inventar una abstracción. `createId` sí es inyectable, para ids deterministas en las pruebas.
 */
import type { Component } from "@stroma/core"
import type {
  ApprovalDecision,
  ApprovalOutcome,
  ApprovalRequest,
  ApprovalService,
  HarnessEvent,
  ToolExecutionDecision,
} from "../contracts.ts"

/** Plazo por defecto de una solicitud: cinco minutos. */
const DEFAULT_TIMEOUT_MS = 5 * 60_000

/** Clase de operación y contexto que la política recibe para decidir. */
export interface ApprovalPolicyContext {
  /** Clase declarada por la tool: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  readonly sessionId: string
  /** Tool que pidió la autorización. */
  readonly tool: string
  readonly input: unknown
  /** Resumen legible de la llamada. */
  readonly summary: string
}

/**
 * Decisión automática por clase de operación.
 *
 * `allow` autoriza sin consultar, `deny` niega con motivo y `ask` publica la solicitud para que la
 * conteste un cliente. Sin política, toda autorización declarada se pregunta.
 */
export type ApprovalPolicy = (context: ApprovalPolicyContext) => "allow" | "ask" | "deny"

export interface ApprovalOptions {
  readonly policy?: ApprovalPolicy
  /** Plazo máximo para resolver una solicitud, en milisegundos. Por defecto 5 minutos. */
  readonly timeoutMs?: number
  /** Desenlace cuando nadie resuelve dentro del plazo. Por defecto `denied`. */
  readonly defaultOutcome?: Extract<ApprovalOutcome, "denied" | "cancelled">
  /** Generador de identificadores de solicitud. Por defecto `crypto.randomUUID()`. */
  readonly createId?: () => string
}

/** Solicitud en espera: su resolución, su plazo y la cancelación que la puede cerrar. */
interface PendingApproval {
  readonly request: ApprovalRequest
  readonly resolve: (decision: ApprovalDecision) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly signal?: AbortSignal
  readonly onAbort: () => void
}

export function approvalComponent(options: ApprovalOptions = {}): Component {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new RangeError("timeoutMs must be a positive integer")
  }
  const defaultOutcome = options.defaultOutcome ?? "denied"
  if (defaultOutcome !== "denied" && defaultOutcome !== "cancelled") {
    throw new Error("defaultOutcome must be 'denied' or 'cancelled'")
  }
  if (options.policy !== undefined && typeof options.policy !== "function") {
    throw new TypeError("policy must be a function")
  }
  const policy = options.policy ?? (() => "ask" as const)
  const createId = options.createId ?? (() => crypto.randomUUID())

  return {
    // El bus del ámbito de la sesión: por ahí sale la solicitud al cliente y por ahí llega el
    // waterfall que la pide.
    inject: ["events"],
    provide: ["approval"],
    apply: async function* (ctx) {
      const pending = new Map<string, PendingApproval>()

      const publish = (event: HarnessEvent): void => ctx.events.publish(event)

      /**
       * Cierra una solicitud: resuelve a quien espera, apaga el plazo y publica el desenlace.
       *
       * Devuelve `false` si el id no está pendiente, que es lo que hace `resolve` idempotente: una
       * solicitud ya resuelta —o desconocida— no se vuelve a resolver.
       */
      const settle = (id: string, decision: ApprovalDecision): boolean => {
        const entry = pending.get(id)
        if (!entry) return false
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.signal?.removeEventListener("abort", entry.onAbort)
        entry.resolve(decision)
        publish({
          type: "approval.resolved",
          sessionId: entry.request.sessionId,
          approvalId: id,
          outcome: decision.outcome,
          ...(decision.reason === undefined ? {} : { reason: decision.reason }),
        })
        return true
      }

      const service: ApprovalService = {
        async request(input, signal) {
          // Un run ya cancelado no publica una solicitud que nadie va a contestar.
          if (signal?.aborted) return { outcome: "cancelled", reason: "the run was cancelled" }
          const id = createId()
          // Un id repetido pisaría una solicitud pendiente y dejaría a su run esperando para
          // siempre: se rechaza en vez de sobrescribir.
          if (pending.has(id)) throw new Error(`Duplicate approval id: ${id}`)
          const request: ApprovalRequest = { ...input, id }
          let resolveDecision!: (decision: ApprovalDecision) => void
          const decision = new Promise<ApprovalDecision>((resolve) => resolveDecision = resolve)
          const onAbort = () => {
            settle(request.id, { outcome: "cancelled", reason: "the run was cancelled" })
          }
          const timer = setTimeout(() => {
            settle(request.id, {
              outcome: defaultOutcome,
              reason: `no decision within ${timeoutMs} ms`,
            })
          }, timeoutMs)
          pending.set(request.id, {
            request,
            resolve: resolveDecision,
            timer,
            ...(signal === undefined ? {} : { signal }),
            onAbort,
          })
          signal?.addEventListener("abort", onAbort, { once: true })
          publish({ type: "approval.requested", sessionId: request.sessionId, request })
          return await decision
        },
        resolve(id, decision) {
          // Una decisión mal formada no resuelve nada: la solicitud sigue pendiente y el cliente
          // puede corregirla. Los transportes la validan antes de llegar aquí.
          if (!isDecision(decision)) return false
          return settle(id, decision)
        },
        pending: () => [...pending.values()].map((entry) => entry.request),
      }

      /**
       * Observador del seam de tools: convierte la autorización declarada en una solicitud.
       *
       * Se abstiene —devuelve `undefined`— cuando la tool no declara autorización o cuando otro
       * observador ya decidió; el registro de tools exige un `allowed` explícito, así que
       * abstenerse nunca autoriza.
       */
      const observe = async (
        decision: ToolExecutionDecision,
      ): Promise<ToolExecutionDecision | undefined> => {
        const { request } = decision
        const approval = request.approval
        if (decision.outcome !== undefined || approval === undefined) return undefined
        const verdict = policy({
          kind: approval.kind,
          sessionId: request.sessionId,
          tool: request.name,
          input: request.input,
          summary: approval.summary,
        })
        if (verdict === "allow") {
          return { ...decision, outcome: "allowed", reason: `policy allows ${approval.kind}` }
        }
        if (verdict === "deny") {
          return { ...decision, outcome: "denied", reason: `policy denies ${approval.kind}` }
        }
        const resolved = await service.request({
          sessionId: request.sessionId,
          kind: approval.kind,
          tool: request.name,
          summary: approval.summary,
          ...(approval.details === undefined ? {} : { details: approval.details }),
        }, request.signal)
        return {
          ...decision,
          outcome: resolved.outcome,
          ...(resolved.reason === undefined ? {} : { reason: resolved.reason }),
        }
      }

      yield ctx.events.on("tools.pre_execute", observe)
      yield ctx.provide("approval", service)
      // Al desmontar la capacidad ninguna solicitud puede quedarse esperando: se cierran como
      // canceladas, lo que además apaga sus plazos. Sin esto, un run cuyo árbol se descarga dejaría
      // un temporizador vivo hasta el vencimiento y un `approval.resolved` publicado después.
      yield () => {
        for (const id of [...pending.keys()]) {
          settle(id, { outcome: "cancelled", reason: "the approval capability was unloaded" })
        }
      }
    },
  }
}

/** Guarda de forma de una decisión: el transporte ya la validó, pero el servicio no la confía. */
function isDecision(value: unknown): value is ApprovalDecision {
  if (typeof value !== "object" || value === null) return false
  const decision = value as {
    readonly outcome?: unknown
    readonly reason?: unknown
    readonly scope?: unknown
  }
  if (
    decision.outcome !== "allowed" && decision.outcome !== "denied" &&
    decision.outcome !== "cancelled"
  ) {
    return false
  }
  if (decision.scope !== undefined && decision.scope !== "once") return false
  return decision.reason === undefined || typeof decision.reason === "string"
}
