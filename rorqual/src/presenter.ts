/**
 * Presentación de la CLI como contrato (M17).
 *
 * El presenter traduce los eventos del bus a líneas; no decide qué se ejecuta ni qué se persiste.
 * El de por defecto conserva la paridad con M15 —mismos prefijos, mismo truncado y mismo detalle de
 * aprobación— salvo el prompt `y/n/a`, que sustituye a la línea de «Reply /approve». Un host o un
 * plugin puede sustituirlo montando un componente que provea `presenter`; la composición no cambia.
 */
import { type HarnessEvent, type Message, UNSERIALIZABLE } from "./contracts.ts"

/**
 * Línea del prompt de aprobación.
 *
 * La imprime el presenter al anunciar la solicitud y el bucle la repite cuando la respuesta no la
 * resuelve (por ejemplo, `a` sin almacén de reglas) o cuando queda otra pendiente.
 */
export const APPROVAL_PROMPT = "Allow? [y] once, [n] deny, [a] always (workspace rule), or /quit"

/** Pinta hechos de la CLI. No escribe el transcript ni toca la sesión. */
export interface Presenter {
  /** Pinta un evento del bus ya filtrado por el bucle. */
  event(event: HarnessEvent): void
}

export interface LinePresenterOptions {
  /** Salida de líneas del host: la misma que usa el bucle para sus propios mensajes. */
  readonly output: (line: string) => void
}

/** Presenter por defecto: una línea por hecho, sin color ni estado propio. */
export function linePresenter(options: LinePresenterOptions): Presenter {
  const output = options.output
  return {
    event(event) {
      if (event.type === "run.message") {
        const message = event.message
        if (message.role === "assistant") {
          if (message.content) output(`Assistant: ${message.content}`)
          for (const call of message.toolCalls ?? []) {
            output(`Tool call: ${call.name}(${JSON.stringify(call.input)})`)
          }
        } else if (message.role === "tool") {
          output(`Tool result: ${truncate(message.content)}`)
        }
      } else if (event.type === "run.completed") {
        output(`Run ${event.runId} completed`)
      } else if (event.type === "run.failed") {
        output(`Run ${event.runId} failed: ${event.error}`)
      } else if (event.type === "run.cancelled") {
        output(`Run ${event.runId} cancelled`)
      } else if (event.type === "approval.requested") {
        output(
          `Approval ${event.request.id} (${event.request.kind}) for session ${event.sessionId}: ${event.request.summary}`,
        )
        if (event.request.details !== undefined) {
          output(`  details: ${truncate(formatDetails(event.request.details))}`)
        }
        output(APPROVAL_PROMPT)
      } else if (event.type === "approval.resolved") {
        output(`Approval ${event.approvalId} resolved: ${event.outcome}`)
      }
    },
  }
}

/** Longitud máxima de un resultado de tool antes de recortarlo. */
const MAX_TOOL_RESULT = 500

/** Recorta el contenido de un resultado de tool para no inundar la terminal. */
export function truncate(text: string): string {
  if (text.length <= MAX_TOOL_RESULT) return text
  return `${text.slice(0, MAX_TOOL_RESULT)}… (${text.length - MAX_TOOL_RESULT} chars more)`
}

/** Resumen de una entrada del árbol en una línea, para `/entries`. */
export function preview(text: string, limit = 60): string {
  const single = text.replace(/\s+/g, " ").trim()
  return single.length > limit ? `${single.slice(0, limit)}…` : single
}

/** Una entrada del transcript en una línea, para `/history`. */
export function formatMessage(message: Message): string {
  const role = message.name ? `${message.role}:${message.name}` : message.role
  const calls = message.toolCalls?.map((call) => `${call.name}(${JSON.stringify(call.input)})`)
    .join(", ")
  return `[${role}] ${message.content}${calls ? ` | ${calls}` : ""}`
}

/** Detalle de una solicitud en una línea; la CLI no es un visor de datos. */
function formatDetails(details: unknown): string {
  if (typeof details === "string") return details
  try {
    return JSON.stringify(details) ?? String(details)
  } catch {
    return UNSERIALIZABLE
  }
}
