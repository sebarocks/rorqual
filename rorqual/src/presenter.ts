/**
 * Presentación de la CLI como contrato (M17).
 *
 * El presenter traduce los eventos del bus a líneas; no decide qué se ejecuta ni qué se persiste.
 * El de por defecto conserva la paridad con M15 —mismos prefijos, mismo truncado y mismo detalle de
 * aprobación— salvo el prompt `y/n/a`, que sustituye a la línea de «Reply /approve»; cuando el host
 * aporta escritura de trozos pinta además el texto en vuelo de `run.delta` (M1) y, si el bucle le
 * pasa un `Styler`, aplica la paleta ANSI de M17.3. Un host o un plugin puede sustituirlo montando
 * un componente que provea `presenter`; la composición no cambia.
 */
import { createStyler, type Styler } from "./ansi.ts"
import { type HarnessEvent, type Message, UNSERIALIZABLE } from "./contracts.ts"

/**
 * Línea del prompt de aprobación.
 *
 * La imprime el presenter al anunciar la solicitud y el bucle la repite cuando la respuesta no la
 * resuelve (por ejemplo, `a` sin almacén de reglas) o cuando queda otra pendiente.
 */
export const APPROVAL_PROMPT = "Allow? [y] once, [n] deny, [a] always (workspace rule), or /quit"

/**
 * Salida de la CLI: líneas completas y, si la superficie lo permite, trozos sin salto de línea.
 *
 * `write` es opcional porque lo decide el host: un terminal interactivo lo aporta y una tubería no.
 * Sin él la CLI ignora `run.delta` y su salida es idéntica a la de una ejecución no interactiva.
 * El marcador de entrada no viaja por aquí: es del bucle (`CliOptions.write`), no de la
 * presentación.
 */
export interface OutputPort {
  /** Escribe una línea completa. */
  (line: string): void
  /** Escribe un trozo sin salto de línea. */
  write?(text: string): void
}

/** Pinta hechos de la CLI. No escribe el transcript ni toca la sesión. */
export interface Presenter {
  /** Pinta un evento del bus ya filtrado por el bucle. */
  event(event: HarnessEvent): void
  /**
   * Cierra el renglón abierto por el texto en vuelo, si lo hay.
   *
   * El bucle lo llama antes de imprimir una línea propia o de un comando, para que su salida no se
   * pegue al texto del modelo. Es idempotente y opcional: un presenter que no lo implemente no
   * retiene texto en vuelo.
   */
  flush?(): void
}

export interface LinePresenterOptions {
  /** Salida de líneas del host: la misma que usa el bucle para sus propios mensajes. */
  readonly output: (line: string) => void
  /**
   * Escritura de trozos sin salto de línea para el texto en vuelo.
   *
   * Ausente en una salida no interactiva: entonces `run.delta` se ignora y la respuesta se pinta
   * entera al llegar `run.message`, como antes de M1 en la CLI.
   */
  readonly write?: (text: string) => void
  /**
   * Estilo ANSI ya decidido por el bucle.
   *
   * Sin él la salida es texto plano, como en una tubería o en un host sin terminal. El presenter no
   * consulta el entorno ni el TTY: esa decisión es del bucle (`supportsColor`), no de la vista.
   */
  readonly styler?: Styler
}

/** Presenter por defecto: una línea por hecho, con paleta ANSI y texto en vuelo si hay trozos. */
export function linePresenter(options: LinePresenterOptions): Presenter {
  const output = options.output
  const write = options.write
  const ink = options.styler ?? createStyler(false)
  // Prefijo de una respuesta del assistant, también en el texto en vuelo.
  const assistantPrefix = `${ink.cyan("Assistant:")} `
  const approvalLabel = ink.yellow("Approval")
  // Renglón abierto por `run.delta`: los trozos llegan sin salto de línea y hay que cerrarlo antes
  // de pintar cualquier otra línea.
  let open = false
  const close = (): void => {
    if (!open) return
    open = false
    write?.("\n")
  }
  return {
    flush: close,
    event(event) {
      if (event.type === "run.delta") {
        // Sin escritura de trozos no hay streaming: la salida queda como la de una tubería.
        if (write === undefined || event.text.length === 0) return
        if (!open) {
          open = true
          write(assistantPrefix)
        }
        write(event.text)
        return
      }

      // Cualquier otro evento cierra el texto en vuelo antes de pintar su línea. Se recuerda si
      // había un renglón abierto porque el mensaje final assistant es ese mismo texto y repetirlo
      // lo duplicaría.
      const streamed = open
      close()
      if (event.type === "run.message") {
        const message = event.message
        if (message.role === "assistant") {
          if (!streamed && message.content) output(`${assistantPrefix}${message.content}`)
          for (const call of message.toolCalls ?? []) {
            output(`Tool call: ${ink.yellow(call.name)}(${JSON.stringify(call.input)})`)
          }
        } else if (message.role === "tool") {
          output(`Tool result: ${truncate(message.content)}`)
        }
      } else if (event.type === "run.completed") {
        output(`Run ${event.runId} ${ink.green("completed")}`)
      } else if (event.type === "run.failed") {
        output(`Run ${event.runId} ${ink.red("failed")}: ${event.error}`)
      } else if (event.type === "run.cancelled") {
        output(`Run ${event.runId} ${ink.yellow("cancelled")}`)
      } else if (event.type === "approval.requested") {
        output(
          `${approvalLabel} ${event.request.id} (${event.request.kind}) for session ${event.sessionId}: ${event.request.summary}`,
        )
        if (event.request.details !== undefined) {
          output(`  ${ink.dim(`details: ${truncate(formatDetails(event.request.details))}`)}`)
        }
        output(ink.yellow(APPROVAL_PROMPT))
      } else if (event.type === "approval.resolved") {
        const outcome = event.outcome
        const painted = outcome.startsWith("allowed")
          ? ink.green(outcome)
          : outcome.startsWith("denied")
          ? ink.red(outcome)
          : outcome
        output(`${approvalLabel} ${event.approvalId} resolved: ${painted}`)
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
