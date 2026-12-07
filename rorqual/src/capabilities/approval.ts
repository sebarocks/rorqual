/**
 * Capacidad `approval` (entrega 6.2; política viva desde la 6.5).
 *
 * `approvalComponent` publica un `ApprovalService` y registra el observador del waterfall
 * `tools.pre_execute` que lo usa (D90/D91). La capacidad no conoce tools concretas: recibe la
 * clasificación que cada tool declara (`kind`, `summary`, `details`) y decide con su política.
 *
 * La política vive en `service.authorize`, no en el observador: así una capacidad que autoriza
 * fuera del seam —el `shell` de la 6.3, que autoriza en su propio servicio para cubrir también al
 * llamador directo— aplica exactamente la misma decisión, y la consulta al cliente sigue siendo el
 * último paso de la política (`ask`).
 *
 * Política y desenlace:
 *
 * - `policy` decide por clase de operación: `allow` autoriza sin preguntar, `deny` niega y `ask`
 *   consulta al cliente. Por defecto `ask`. Solo el literal `ask` consulta: un veredicto que el tipo
 *   no admite deniega en el acto en vez de dejar el run esperando el plazo.
 * - Una solicitud se resuelve una sola vez, por decisión del cliente (`resolve`), por plazo
 *   (`timeoutMs`, con `defaultOutcome`) o por cancelación del run. Una decisión de un solo uso:
 *   `scope` admite hoy únicamente `once`.
 * - `auto` —el modo automático de la sesión— concede el `ask` de la política sin publicar una
 *   solicitud y **audita cada autorización** con `decidedBy: "auto"`, así que el modo no esconde lo
 *   que hizo. Un `deny` de la política sigue negando, las reglas del workspace no se consultan —son
 *   un afinado del `ask`— y las clases exentas (`AUTO_EXEMPT_KINDS`) siguen preguntando: una
 *   aprobación de despliegue no se concede en bloque (D167).
 * - Falla cerrado: sin decisión `allowed` y sin política que la conceda, la tool no se ejecuta.
 *   `defaultOutcome` por defecto es `denied`, y solo admite desenlaces que **no** autorizan: un
 *   plazo que autoriza es fail-open y se expresa con una política `allow`, no como valor por
 *   defecto.
 * - Un `details` declarado por la tool que no se puede serializar a JSON se sustituye por una marca
 *   antes de publicar: el transporte serializa cada evento, y un detalle ilegible no puede tumbar el
 *   stream ni la lectura del detalle de la sesión. `kind` y `summary` —lo que la persona necesita
 *   para decidir— se conservan.
 *
 * La capacidad se monta en la composición de la sesión: cada sesión tiene su servicio y su
 * registro de solicitudes, y el `events` que inyecta es el ámbito de hooks de esa sesión, así que
 * una solicitud de una sesión no aparece en las demás (6.0/6.2). El transporte llega a ella por
 * `ManagedSession.service("approval")`.
 *
 * **Política viva (6.5).** `update` sustituye la política, el plazo o el desenlace por defecto de la
 * sesión: el estado mutable nace en `apply` —no al construir el provider, que el store reutiliza
 * para todas las sesiones— y `authorize`/`request` lo leen en cada llamada, así que el cambio aplica
 * a la operación siguiente sin recargar la fiber. `createId` no es política: cambiarlo exige
 * recomponer. `approval` no emite `capability.operation`: sus transiciones ya viajan como
 * `approval.requested`/`approval.resolved`. Desde M11 `policy()` la expone para que un árbol
 * derivado —un subagente— la degrade en cada llamada sin copiarla.
 *
 * **Auditoría durable (M4a).** Al cerrar una solicitud —por decisión, plazo, cancelación o
 * desmontaje— la capacidad despacha el hook `approval.settled` con un `ApprovalAudit`: el store lo
 * escribe en el `.jsonl` y el registro no entra al transcript. El hook se espera antes de resolver
 * la operación que aguardaba, así que el replay ve el registro antes de su resultado. El input no se
 * guarda completo: `inputDigest` es su SHA-256 canónico y `summary` el resumen que declaró la tool;
 * `artifact` ata la decisión a `id@hash` cuando la operación instala uno (P2 e I9).
 *
 * El plazo se mide con `setTimeout` real, no con un reloj inyectable: sin un planificador falso un
 * reloj no permitiría avanzar una espera, y un plazo corto (`timeoutMs`) prueba lo mismo sin
 * inventar una abstracción. `createId` sí es inyectable, para ids deterministas en las pruebas.
 */
import type { Component } from "@rorqual/stroma"
import { isJsonSerializable, UNSERIALIZABLE } from "../contracts.ts"
import type {
  ApprovalAudit,
  ApprovalDecision,
  ApprovalDecisionSource,
  ApprovalOperation,
  ApprovalOutcome,
  ApprovalPolicy,
  ApprovalPolicyUpdate,
  ApprovalRequest,
  ApprovalRule,
  ApprovalRuleStore,
  ApprovalScope,
  ApprovalService,
  HarnessEvent,
  ToolApproval,
  ToolExecutionDecision,
} from "../contracts.ts"
import { HarnessError } from "../errors.ts"
import { approvalInputDigest } from "./approval-audit.ts"
import { readPolicyPatch } from "./policy.ts"

/**
 * La política y su contexto son contrato del servicio desde la 6.5 —una actualización viva los
 * sustituye—, así que viven en `contracts.ts` y se reexportan aquí para no romper a quien los
 * importaba de esta capacidad.
 */
export type { ApprovalPolicy, ApprovalPolicyContext } from "../contracts.ts"

/** Plazo por defecto de una solicitud: cinco minutos. */
const DEFAULT_TIMEOUT_MS = 5 * 60_000

/**
 * Plazo máximo admitido.
 *
 * `setTimeout` guarda el retardo en un entero de 32 bits con signo y, por encima de este valor, la
 * plataforma no programa la espera: la recorta a 1 ms y avisa por stderr. Aceptar un plazo mayor
 * convertiría toda solicitud en una denegación instantánea con un motivo que afirma haber esperado
 * el plazo completo.
 */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1

/**
 * Clases que el modo automático **no** cubre.
 *
 * Instalar o actualizar un artefacto exige que una persona apruebe ese `id@hash` (D167): concederlo
 * en bloque convertiría la tarjeta en un sello de goma y el artefacto se aprobaría a sí mismo.
 */
export const AUTO_EXEMPT_KINDS: readonly string[] = Object.freeze(["extension.install"])

/** Clase de operación y contexto que la política recibe para decidir: ver `contracts.ts`. */

export interface ApprovalOptions {
  readonly policy?: ApprovalPolicy
  /**
   * Autoriza sin preguntar desde el arranque (`true`), o pregunta según la política (`false`).
   *
   * Es el modo automático de la sesión: cada autorización queda auditada con `decidedBy: "auto"` y
   * las clases de `AUTO_EXEMPT_KINDS` siguen consultando. Se puede cambiar en vivo con
   * `update({ auto })`; el perfil lo declara en `capabilities.approval.auto` y el lanzador lo fuerza
   * con `--approve-all`.
   */
  readonly auto?: boolean
  /**
   * Plazo máximo para resolver una solicitud, en milisegundos. Por defecto 5 minutos.
   *
   * El máximo admitido es `MAX_TIMEOUT_MS`: por encima, el temporizador de la plataforma desborda y
   * el plazo vencería de inmediato.
   */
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
  const initialTimeoutMs = readTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const initialDefaultOutcome = readDefaultOutcome(options.defaultOutcome ?? "denied")
  if (options.policy !== undefined && typeof options.policy !== "function") {
    throw new TypeError("policy must be a function")
  }
  const initialPolicy = options.policy ?? (() => "ask" as const)
  const initialAuto = readAuto(options.auto ?? false)
  const createId = options.createId ?? (() => crypto.randomUUID())

  return {
    // El bus del ámbito de la sesión: por ahí sale la solicitud al cliente y por ahí llega el
    // waterfall que la pide.
    inject: ["events"],
    // Almacén de reglas persistentes del workspace (M4b): opcional. Sin él, `scopes()` solo ofrece
    // `once` y una decisión con `scope: "workspace"` se rechaza en vez de fingir que se recuerda.
    optional: ["approvalRules"],
    provide: ["approval"],
    apply: async function* (ctx) {
      const pending = new Map<string, PendingApproval>()
      const rules = ctx.get("approvalRules") as ApprovalRuleStore | undefined
      const scopes: readonly ApprovalScope[] = Object.freeze(
        rules === undefined ? ["once"] : ["once", "workspace"],
      )
      // Estado vivo de la sesión (6.5): la autoridad y el plazo se leen en cada operación, así que
      // `update` los cambia sin recargar la fiber y el cambio no cruza a otra sesión.
      let policy: ApprovalPolicy = initialPolicy
      let timeoutMs = initialTimeoutMs
      let defaultOutcome = initialDefaultOutcome
      let auto = initialAuto

      const publish = (event: HarnessEvent): void => ctx.events.publish(event)

      /**
       * Cierra una solicitud: la saca de `pending`, programa la auditoría y resuelve a quien espera.
       *
       * La escritura del registro se espera **antes** de resolver la promesa de la operación: el
       * store la persiste por el hook `approval.settled`, así que el replay ve el registro antes del
       * resultado de la tool. Un fallo del observador se cuenta como el de cualquier hook y no deja
       * la solicitud colgada: el `finally` publica y resuelve igual.
       *
       * Devuelve la promesa de cierre, o `undefined` si el id no está pendiente. `resolve` usa el
       * booleano y el desmontaje la promesa.
       */
      const begin = (
        id: string,
        decision: ApprovalDecision,
        decidedBy: ApprovalDecisionSource,
      ): Promise<void> | undefined => {
        const entry = pending.get(id)
        if (!entry) return undefined
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.signal?.removeEventListener("abort", entry.onAbort)
        return (async () => {
          // Una decisión con ámbito de workspace se persiste antes de auditar y resolver. Si la
          // regla no se puede guardar, un `allowed` se convierte en `denied`: el cliente pidió
          // recordar el permiso y no se puede fingir que se recordó. Un `denied` sigue denegando,
          // pero el registro dice que la regla no quedó guardada.
          let effective = decision
          let ruleError: string | undefined
          if (decision.scope === "workspace") {
            const digest = entry.request.inputDigest
            if (rules === undefined || digest === undefined) {
              ruleError = "the workspace scope is not available for this request"
              effective = { outcome: "denied", reason: ruleError, scope: "once" }
            } else {
              try {
                await rules.add({
                  kind: entry.request.kind,
                  ...(entry.request.tool === undefined ? {} : { tool: entry.request.tool }),
                  inputDigest: digest,
                  decision: decision.outcome === "allowed" ? "allow" : "deny",
                })
              } catch (error) {
                const detail = error instanceof Error ? error.message : String(error)
                ruleError = `the workspace rule could not be saved: ${detail}`
                effective = decision.outcome === "allowed"
                  ? { outcome: "denied", reason: ruleError, scope: "once" }
                  : { ...decision, scope: "once" }
              }
            }
          }
          const audit: ApprovalAudit = {
            approvalId: entry.request.id,
            kind: entry.request.kind,
            ...(entry.request.tool === undefined ? {} : { tool: entry.request.tool }),
            summary: entry.request.summary,
            outcome: effective.outcome,
            ...(effective.reason === undefined ? {} : { reason: effective.reason }),
            ...(entry.request.inputDigest === undefined
              ? {}
              : { inputDigest: entry.request.inputDigest }),
            ...(effective.scope === undefined ? {} : { scope: effective.scope }),
            ...(ruleError === undefined ? {} : { ruleError }),
            decidedBy,
            ...(entry.request.artifact === undefined ? {} : { artifact: entry.request.artifact }),
          }
          try {
            await ctx.events.serial("approval.settled", audit)
          } finally {
            publish({
              type: "approval.resolved",
              sessionId: entry.request.sessionId,
              approvalId: id,
              outcome: effective.outcome,
              ...(effective.reason === undefined ? {} : { reason: effective.reason }),
            })
            entry.resolve(effective)
          }
        })()
      }

      /**
       * Cierra una solicitud y devuelve si seguía pendiente.
       *
       * El plazo, la cancelación y el desmontaje no tienen a quién devolver la promesa; la operación
       * que esperaba la decisión sí la espera, porque su promesa se resuelve al final del cierre.
       */
      const settle = (
        id: string,
        decision: ApprovalDecision,
        decidedBy: ApprovalDecisionSource,
      ): boolean => {
        const closing = begin(id, decision, decidedBy)
        if (closing === undefined) return false
        void closing
        return true
      }

      /**
       * Audita una autorización del modo automático.
       *
       * El modo no publica `approval.requested` —no hay nadie a quien preguntar—, pero deja el mismo
       * registro durable que una decisión de cliente, con `decidedBy: "auto"`: la sesión que no
       * pregunta tampoco esconde lo que hizo. Un fallo del observador no cambia el desenlace —la
       * política ya concedió el permiso— y no se convierte en una denegación tardía.
       */
      const auditAuto = async (
        operation: ApprovalOperation,
        inputDigest: string | undefined,
      ): Promise<void> => {
        const audit: ApprovalAudit = {
          approvalId: createId(),
          kind: operation.kind,
          ...(operation.tool === undefined ? {} : { tool: operation.tool }),
          summary: operation.summary,
          outcome: "allowed",
          reason: `session auto-approval for ${operation.kind}`,
          ...(inputDigest === undefined ? {} : { inputDigest }),
          decidedBy: "auto",
          ...(operation.artifact === undefined ? {} : { artifact: operation.artifact }),
        }
        try {
          await ctx.events.serial("approval.settled", audit)
        } catch {
          // El registro es observación: no puede tumbar una autorización ya concedida.
        }
      }

      const service: ApprovalService = {
        async authorize(operation, signal) {
          // La política es una función de la aplicación: decide por clase de operación y por los
          // argumentos, y solo el literal `ask` consulta. Un veredicto que el tipo no admite deniega
          // en el acto: convertir su error en una consulta dejaría el run esperando el plazo entero
          // con un motivo que culpa al cliente.
          const verdict: unknown = policy({
            kind: operation.kind,
            sessionId: operation.sessionId,
            // Una capacidad que autoriza en su servicio no habla en nombre de una tool del registro;
            // la política recibe cadena vacía en vez de `undefined` para no ampliar su contrato.
            tool: operation.tool ?? "",
            input: operation.input,
            summary: operation.summary,
          })
          if (verdict === "allow") {
            return { outcome: "allowed", reason: `policy allows ${operation.kind}` }
          }
          if (verdict === "deny") {
            return { outcome: "denied", reason: `policy denies ${operation.kind}` }
          }
          if (verdict !== "ask") {
            return {
              outcome: "denied",
              reason: `policy returned an invalid verdict: ${describeVerdict(verdict)}`,
            }
          }
          const inputDigest = await approvalInputDigest(operation.input)
          // Modo automático: el `ask` de la política se concede sin publicar una solicitud, pero se
          // audita cada autorización. Las clases exentas siguen preguntando (D167) y las reglas del
          // workspace no se consultan: son un afinado del `ask`, no una autoridad paralela.
          if (auto && !AUTO_EXEMPT_KINDS.includes(operation.kind)) {
            await auditAuto(operation, inputDigest)
            return {
              outcome: "allowed",
              reason: `session auto-approval for ${operation.kind}`,
            }
          }
          // Las reglas del workspace afinan el caso `ask`: la política de código ya decidió `allow`
          // o `deny` y no se toca. Se comparan por operación exacta —clase, tool y huella—, así que
          // aprobar un `git status` no aprueba un `git push`. Un almacén ilegible no autoriza nada:
          // se sigue preguntando.
          if (rules !== undefined && inputDigest !== undefined) {
            let active: readonly ApprovalRule[] = []
            try {
              active = await rules.list()
            } catch {
              active = []
            }
            const match = active.filter((rule) =>
              rule.kind === operation.kind &&
              (rule.tool ?? "") === (operation.tool ?? "") &&
              rule.inputDigest === inputDigest
            )
            const denied = match.find((rule) => rule.decision === "deny")
            if (denied !== undefined) {
              return {
                outcome: "denied",
                reason: `workspace rule ${denied.id} denies ${operation.kind}`,
              }
            }
            const allowed = match.find((rule) => rule.decision === "allow")
            if (allowed !== undefined) {
              return {
                outcome: "allowed",
                reason: `workspace rule ${allowed.id} allows ${operation.kind}`,
              }
            }
          }
          return await service.request({
            sessionId: operation.sessionId,
            kind: operation.kind,
            summary: operation.summary,
            ...(operation.tool === undefined ? {} : { tool: operation.tool }),
            ...(operation.details === undefined ? {} : { details: operation.details }),
            ...(inputDigest === undefined ? {} : { inputDigest }),
            ...(operation.toolCallId === undefined ? {} : { toolCallId: operation.toolCallId }),
            ...(operation.artifact === undefined ? {} : { artifact: operation.artifact }),
          }, signal)
        },
        async request(input, signal) {
          // Un run ya cancelado no publica una solicitud que nadie va a contestar.
          if (signal?.aborted) return { outcome: "cancelled", reason: "the run was cancelled" }
          const id = createId()
          // Un id repetido pisaría una solicitud pendiente y dejaría a su run esperando para
          // siempre: se rechaza en vez de sobrescribir, con el código estable de un choque de
          // estado (un llamador directo del servicio no pasa por el seam, que sí lo traduce).
          if (pending.has(id)) {
            throw new HarnessError("conflict", `Duplicate approval id: ${id}`)
          }
          const request: ApprovalRequest = {
            ...input,
            id,
            // El detalle es lo único que puede no serializar. `kind` y `summary` —lo que la persona
            // necesita para decidir— se conservan: falla el campo, no la autorización.
            ...(input.details === undefined || isJsonSerializable(input.details)
              ? {}
              : { details: UNSERIALIZABLE }),
          }
          let resolveDecision!: (decision: ApprovalDecision) => void
          const decision = new Promise<ApprovalDecision>((resolve) => resolveDecision = resolve)
          const onAbort = () => {
            settle(request.id, { outcome: "cancelled", reason: "the run was cancelled" }, "cancel")
          }
          const timer = setTimeout(() => {
            settle(request.id, {
              outcome: defaultOutcome,
              reason: `no decision within ${timeoutMs} ms`,
            }, "timeout")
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
          // `workspace` exige almacén y una huella con la que atar la regla; sin ellas la solicitud
          // sigue pendiente y el cliente puede volver a decidir con `once`. Una cancelación no crea
          // una regla.
          if (decision.scope === "workspace") {
            if (rules === undefined || decision.outcome === "cancelled") return false
            const entry = pending.get(id)
            if (entry === undefined || entry.request.inputDigest === undefined) return false
          }
          return settle(id, decision, "client")
        },
        pending: () => [...pending.values()].map((entry) => entry.request),
        scopes: () => scopes,
        // Lectura de la autoridad viva (M11): devuelve la función actual y no una copia, así que un
        // árbol derivado que la degrade ve los `update` posteriores.
        policy: () => policy,
        auto: () => auto,
        update(patch) {
          // El parche se lee contra la lista de claves de política: `createId` —identidad del
          // provider— no está y un intento de cambiarla falla en vez de fingir una actualización.
          const checked = readPolicyPatch<ApprovalPolicyUpdate>("approval", patch, [
            "policy",
            "auto",
            "timeoutMs",
            "defaultOutcome",
          ])
          if (checked.policy !== undefined) {
            if (typeof checked.policy !== "function") {
              throw new TypeError("policy must be a function")
            }
            policy = checked.policy
          }
          if (checked.auto !== undefined) auto = readAuto(checked.auto)
          if (checked.timeoutMs !== undefined) timeoutMs = readTimeout(checked.timeoutMs)
          if (checked.defaultOutcome !== undefined) {
            defaultOutcome = readDefaultOutcome(checked.defaultOutcome)
          }
        },
      }

      /**
       * Observador del seam de tools: convierte la autorización declarada en un desenlace.
       *
       * Se abstiene —devuelve `undefined`— cuando la tool no declara autorización o cuando otro
       * observador ya decidió; el registro de tools exige un `allowed` explícito, así que
       * abstenerse nunca autoriza. La decisión la toma `service.authorize`, la misma puerta que usa
       * una capacidad que autoriza fuera del seam (el `shell` de la 6.3), así que la política no
       * puede divergir entre las dos.
       */
      const observe = async (
        decision: ToolExecutionDecision,
      ): Promise<ToolExecutionDecision | undefined> => {
        const { request } = decision
        const approval = request.approval
        if (decision.outcome !== undefined || approval === undefined) return undefined
        // La declaración es código de la tool: el tipo la describe, pero en ejecución puede llegar
        // sin `kind` ni `summary` (una tool escrita en JS, o un `as`). Una declaración incompleta no
        // autoriza ni se publica como una tarjeta vacía: se deniega con el motivo.
        if (!isDeclaration(approval)) {
          return {
            ...decision,
            outcome: "denied",
            reason: "the tool declared an incomplete approval (kind and summary are required)",
          }
        }
        const resolved = await service.authorize({
          sessionId: request.sessionId,
          kind: approval.kind,
          tool: request.name,
          input: request.input,
          summary: approval.summary,
          ...(request.toolCallId === undefined ? {} : { toolCallId: request.toolCallId }),
          ...(approval.details === undefined ? {} : { details: approval.details }),
          ...(approval.artifact === undefined ? {} : { artifact: approval.artifact }),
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
      // un temporizador vivo hasta el vencimiento y un `approval.resolved` publicado después. Se
      // espera el cierre para que la auditoría de las cancelaciones llegue al log antes de que el
      // store se descargue.
      yield async () => {
        const closing: Promise<void>[] = []
        for (const id of [...pending.keys()]) {
          const settled = begin(id, {
            outcome: "cancelled",
            reason: "the approval capability was unloaded",
          }, "unload")
          if (settled !== undefined) closing.push(settled)
        }
        await Promise.all(closing)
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
  if (decision.scope !== undefined && decision.scope !== "once" && decision.scope !== "workspace") {
    return false
  }
  return decision.reason === undefined || typeof decision.reason === "string"
}

/**
 * Comprueba la forma de la autorización que la tool declaró.
 *
 * El contrato la describe, pero lo que llega en ejecución es lo que la tool devolvió: una tool sin
 * tipos puede omitir `kind` o `summary`, y con ellos la política decide a ciegas y el cliente pinta
 * una tarjeta sin nada que leer.
 */
function isDeclaration(value: ToolApproval): boolean {
  return typeof value.kind === "string" && value.kind.length > 0 &&
    typeof value.summary === "string" && value.summary.length > 0
}

/** Describe un veredicto inesperado sin depender del `toString` del valor. */
function describeVerdict(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value)
  if (value === null) return "null"
  if (typeof value === "object") return Array.isArray(value) ? "an array" : "an object"
  if (typeof value === "function") return "a function"
  return String(value)
}

/**
 * Valida un plazo con la misma regla que las opciones del provider.
 *
 * El máximo no es cosmético: `setTimeout` guarda el retardo en un entero de 32 bits con signo y, por
 * encima, la plataforma lo recorta a 1 ms, así que un plazo que se aceptara como válido vencería de
 * inmediato. Lo usan el montaje y `update`, para que una actualización no acepte lo que el montaje
 * habría rechazado.
 */
function readTimeout(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_TIMEOUT_MS) {
    throw new RangeError(`timeoutMs must be an integer between 1 and ${MAX_TIMEOUT_MS}`)
  }
  return value as number
}

/** Valida el desenlace por defecto: solo valores que no autorizan. */
function readDefaultOutcome(value: unknown): Extract<ApprovalOutcome, "denied" | "cancelled"> {
  if (value !== "denied" && value !== "cancelled") {
    throw new Error("defaultOutcome must be 'denied' or 'cancelled'")
  }
  return value
}

/**
 * Valida el modo automático: un booleano explícito.
 *
 * Lo usan el montaje y `update`. Un valor que no sea booleano se rechaza en vez de leerse por
 * verdad: el modo cambia quién autoriza, y `"false"` o `0` no pueden convertirse en un sí.
 */
function readAuto(value: unknown): boolean {
  if (typeof value !== "boolean") throw new TypeError("auto must be a boolean")
  return value
}
