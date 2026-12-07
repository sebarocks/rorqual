/**
 * Respuestas a una solicitud de aprobación.
 *
 * `/approve`, `/deny` y el prompt `y/n/a` comparten este módulo: el parseo y la resolución viven en
 * un solo lugar y el comando y el prompt no pueden divergir. Ninguno elige el id: se contesta la
 * solicitud pendiente más reciente, que es la que la CLI acaba de anunciar.
 */
import type { Context } from "@rorqual/stroma"
import type { ApprovalScope } from "./contracts.ts"

/** Veredicto que el cliente puede dar a una solicitud. */
export type ApprovalVerdict = "allow" | "deny"

/** Respuesta ya parseada, sin destino: el id lo elige quien llama. */
export interface ApprovalAnswer {
  readonly verdict: ApprovalVerdict
  readonly scope?: ApprovalScope
  readonly reason?: string
}

/**
 * Traduce una línea del prompt a una respuesta.
 *
 * `a`/`always` es un `allow` con ámbito de workspace: la regla queda atada a la operación exacta
 * (clase, tool y huella), no al proyecto entero. `undefined` significa que la línea no es una
 * respuesta y el prompt sigue esperando.
 */
export function promptAnswer(line: string): ApprovalAnswer | undefined {
  const value = line.trim().toLowerCase()
  if (value === "y" || value === "yes" || value === "allow") return { verdict: "allow" }
  if (value === "n" || value === "no" || value === "deny") return { verdict: "deny" }
  if (value === "a" || value === "always") return { verdict: "allow", scope: "workspace" }
  return undefined
}

/** Destino de una respuesta: la solicitud y la sesión que la pidió. */
export interface ApprovalTarget {
  readonly id: string
  readonly sessionId: string
}

/** Salida mínima que necesita la resolución; la CLI y sus pruebas la implementan con una línea. */
export interface ApprovalSink {
  line(text: string): void
  /**
   * Retira del seguimiento local una solicitud ya resuelta.
   *
   * El evento `approval.resolved` llega después de la auditoría; sin este olvido inmediato, dos
   * respuestas seguidas verían como pendiente la que la primera acaba de cerrar.
   */
  forgetApproval?(approvalId: string): void
}

/**
 * Resuelve `target` y escribe el desenlace.
 *
 * Devuelve `true` solo si la solicitud seguía pendiente y se cerró. Un ámbito de workspace que la
 * sesión no puede recordar no resuelve nada: la solicitud sigue pendiente y el cliente puede
 * contestar `y` o `n` sin perderla.
 */
export async function resolveApproval(
  ctx: Context,
  target: ApprovalTarget,
  answer: ApprovalAnswer,
  sink: ApprovalSink,
): Promise<boolean> {
  // La solicitud la resuelve el servicio de la sesión que la pidió; la CLI no guarda estado de
  // aprobación propio.
  const managed = await ctx.sessionStore.open(target.sessionId)
  const approval = managed?.service("approval")
  const pending = approval?.pending().find((request) => request.id === target.id)
  if (approval === undefined || pending === undefined) {
    // La solicitud ya no existe en el servicio (plazo, cancelación o sesión descargada): se olvida
    // también en el cliente para que el prompt no la siga ofreciendo.
    sink.forgetApproval?.(target.id)
    sink.line(`No pending approval: ${target.id}`)
    return false
  }
  if (answer.scope === "workspace" && !approval.scopes().includes("workspace")) {
    sink.line("This session has no persistent rule store; use once")
    return false
  }
  if (answer.scope === "workspace" && pending.inputDigest === undefined) {
    sink.line("The request has no input digest to bind a workspace rule; use once")
    return false
  }
  const reason = answer.reason?.trim() ?? ""
  const resolved = approval.resolve(target.id, {
    outcome: answer.verdict === "allow" ? "allowed" : "denied",
    ...(answer.scope === undefined ? {} : { scope: answer.scope }),
    ...(reason.length === 0 ? {} : { reason }),
  })
  if (resolved) sink.forgetApproval?.(target.id)
  sink.line(
    resolved
      ? `Approval ${target.id}: ${answer.verdict === "allow" ? "allowed" : "denied"}${
        answer.scope === "workspace" ? " (workspace rule)" : ""
      }`
      : `Approval ${target.id} is no longer pending`,
  )
  return resolved
}
