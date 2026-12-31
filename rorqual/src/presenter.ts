/**
 * Presentación de la CLI como contrato (M17).
 *
 * El presenter traduce los eventos del bus a líneas; no decide qué se ejecuta ni qué se persiste.
 * El de por defecto conserva la paridad con M15 —mismos prefijos, mismo truncado y mismo detalle de
 * aprobación— salvo el prompt `y/n/a`, que sustituye a la línea de «Reply /approve»; cuando el host
 * aporta escritura de trozos pinta además el texto en vuelo de `run.delta` (M1) y, si el bucle le
 * pasa un `Styler`, aplica la paleta ANSI de M17.3. Con un terminal interactivo, además, las tools
 * de capacidades se pintan con su propio formato (M17.4): una cabecera por llamada y un cuerpo con
 * los hechos del resultado. Un host o un plugin puede sustituirlo montando un componente que provea
 * `presenter`; la composición no cambia.
 */
import { createStyler, type Styler } from "./ansi.ts"
import { type HarnessEvent, type Message, type ToolCall, UNSERIALIZABLE } from "./contracts.ts"
import { sanitizeText, type Segment, toolView, type ViewLine } from "./tool-view.ts"
import { stringifyResult } from "./result.ts"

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
  /**
   * Formato por tool (M17.4).
   *
   * Lo decide el bucle desde el terminal, no la salida: con `true`, `read_file`, `write_file`,
   * `edit_file` y `run_command` se pintan como cabecera más cuerpo. Ausente o `false` conserva el
   * formato anterior —`Tool call:`/`Tool result:`—, que es lo que ve una tubería, así que la
   * salida no interactiva no cambia.
   */
  readonly interactive?: boolean
}

/** Cap de llamadas recordadas para emparejar resultados; una sesión no las acumula sin fin. */
const MAX_REMEMBERED_CALLS = 64

/** Presenter por defecto: una línea por hecho, con paleta ANSI y formato por tool si hay TTY. */
export function linePresenter(options: LinePresenterOptions): Presenter {
  const output = options.output
  const write = options.write
  const ink = options.styler ?? createStyler(false)
  const rich = options.interactive === true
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
  // Llamadas pendientes de resultado, por id: la vista de una tool necesita la ruta o el argv que
  // solo están en el input, y el mensaje `tool` únicamente trae su `toolCallId`.
  const calls = new Map<string, ToolCall>()
  const remember = (call: ToolCall): void => {
    if (calls.size >= MAX_REMEMBERED_CALLS) {
      const oldest = calls.keys().next().value
      if (oldest !== undefined) calls.delete(oldest)
    }
    calls.set(call.id, call)
  }
  // La paleta es del presenter (D177): la vista solo dice el tono de cada trozo.
  const paint = (segment: Segment): string => {
    const text = sanitizeText(segment.text)
    switch (segment.tone) {
      case "dim":
        return ink.dim(text)
      case "name":
      case "warn":
        return ink.yellow(text)
      case "target":
        return ink.cyan(text)
      case "ok":
      case "add":
        return ink.green(text)
      case "fail":
      case "remove":
        return ink.red(text)
      default:
        return text
    }
  }
  const render = (line: ViewLine): string => line.map(paint).join("")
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
            if (rich) {
              remember(call)
              const header = toolView(call.name)?.call?.(call.input)
              if (header !== undefined) {
                output(render(header))
                continue
              }
            }
            // `JSON.stringify` puede devolver `undefined` con un input raro: la línea de respaldo no
            // puede romper el bucle.
            output(`Tool call: ${ink.yellow(call.name)}(${inputOf(call)})`)
          }
        } else if (message.role === "tool") {
          const call = rich && message.toolCallId !== undefined
            ? calls.get(message.toolCallId)
            : undefined
          if (rich && message.toolCallId !== undefined) calls.delete(message.toolCallId)
          // La vista lee el resultado completo del metadato de UI; el mensaje al modelo puede ser la
          // proyección compacta (D257). Sin metadato, cae al contenido de siempre.
          const payload = message.toolResult === undefined
            ? message.content
            : stringifyResult(message.toolResult)
          const body = rich && message.name !== undefined
            ? toolView(message.name)?.result?.(payload, call)
            : undefined
          if (body !== undefined) {
            // El cuerpo va sangrado dos espacios: la cabecera ya nombra la tool y su objetivo.
            for (const line of body) output(`  ${render(line)}`)
            return
          }
          output(`Tool result: ${sanitizeText(truncate(payload))}`)
        }
      } else if (event.type === "run.completed") {
        calls.clear()
        output(`Run ${event.runId} ${ink.green("completed")}`)
      } else if (event.type === "run.failed") {
        calls.clear()
        output(`Run ${event.runId} ${ink.red("failed")}: ${event.error}`)
      } else if (event.type === "run.cancelled") {
        calls.clear()
        output(`Run ${event.runId} ${ink.yellow("cancelled")}`)
      } else if (event.type === "approval.requested") {
        output(
          `${approvalLabel} ${event.request.id} (${event.request.kind}) for session ${event.sessionId}: ${event.request.summary}`,
        )
        const card = approvalCardLines(event.request.details)
        if (card !== undefined) {
          for (const line of card) output(`  ${ink.dim(line)}`)
        } else if (event.request.details !== undefined) {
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
      } else if (event.type === "run.settled") {
        // El run cerró: un resultado que llegue después ya no puede emparejarse con su llamada.
        calls.clear()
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

/**
 * La tarjeta de un plan de despliegue (B.3, D202) y el informe de capacidades (A-lite).
 *
 * Muestra la huella, el diff y **todos** los nodos con poder sobre el proceso; los de sesión se
 * resumen en un recuento. El cierre completo sigue en `details`, que es lo que guarda la auditoría
 * y lo que `--show --json` puede volcar; la tarjeta no lo imprime. Un plan irresoluble se pinta con
 * su motivo aunque no haya plan. `capabilitySummary` y `surface` se muestran siempre que existan: la
 * tarjeta dice qué se observó y que `consumes` es intención, no límite.
 */
function approvalCardLines(details: unknown): readonly string[] | undefined {
  if (!isRecord(details)) return undefined
  const lines: string[] = []
  if (isRecord(details.plan)) {
    const plan = details.plan
    const fingerprint = typeof plan.fingerprint === "string" ? plan.fingerprint : "(sin huella)"
    const nodes = Array.isArray(plan.nodes) ? plan.nodes.filter(isRecord) : []
    lines.push(`plan ${fingerprint} (${nodes.length} nodos)`)
    if (typeof details.before === "string") lines.push(`antes: ${details.before}`)
    if (isRecord(details.diff)) {
      const added = stringList(details.diff.added)
      const removed = stringList(details.diff.removed)
      const changed = stringList(details.diff.changed)
      const parts: string[] = []
      if (added.length > 0) parts.push(`+${added.join(",")}`)
      if (removed.length > 0) parts.push(`-${removed.join(",")}`)
      if (changed.length > 0) parts.push(`~${changed.join(",")}`)
      if (parts.length > 0) lines.push(`diff: ${parts.join(" ")}`)
    }
    const power = nodes.filter((node) => node.mount !== "session")
    for (const node of power) {
      const id = typeof node.id === "string" ? node.id : "?"
      const mount = typeof node.mount === "string" ? node.mount : "?"
      const hash = typeof node.hash === "string" ? `@${node.hash}` : ""
      lines.push(`poder: ${id}${hash} (${mount})`)
    }
    const session = nodes.length - power.length
    if (session > 0) lines.push(`${session} nodo(s) de sesión`)
    if (typeof details.privilege === "string") lines.push(`privilegio: ${details.privilege}`)
    if (typeof details.planError === "string") {
      lines.push(`plan no resoluble: ${details.planError}`)
    }
    if (typeof details.effect === "string") lines.push(`efecto: ${details.effect}`)
  } else if (typeof details.planError === "string") {
    // Sin plan, el motivo sigue siendo lo que la persona necesita para decidir: no se sepulta en
    // un JSON truncado (C4).
    lines.push(`plan no resoluble: ${details.planError}`)
  }
  if (typeof details.needs === "string" && details.needs.length > 0) {
    lines.push(`necesita: ${details.needs}`)
  }
  if (typeof details.capabilitySummary === "string") {
    lines.push(`capacidades: ${details.capabilitySummary}`)
  }
  if (typeof details.surface === "string") lines.push(`superficie: ${details.surface}`)
  if (typeof details.sourceDiff === "string" && details.sourceDiff.length > 0) {
    lines.push(`cambios:\n${details.sourceDiff}`)
  }
  return lines.length === 0 ? undefined : lines
}

function stringList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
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

/**
 * Input de una llamada en una línea y saneado.
 *
 * La línea de respaldo no puede romper el bucle: `JSON.stringify` devuelve `undefined` para
 * `undefined` y lanza con una estructura circular.
 */
function inputOf(call: ToolCall): string {
  try {
    return sanitizeText(JSON.stringify(call.input) ?? "undefined")
  } catch {
    return "?"
  }
}
