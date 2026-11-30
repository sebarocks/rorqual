/**
 * Acciones de superficie del corte 4 (D295).
 *
 * Un botón con `action.event` congela la superficie en el cliente y manda al host el mensaje
 * `renderer_to_agent` de A2UI. Este módulo decide qué hacer con él:
 *
 * - **Tool directa.** Si el nombre de la acción es el de una tool registrada en la sesión, el host
 *   entrega el call al ejecutor de tools, sin modelo: mismo ejecutor y misma política de aprobación
 *   que una llamada del agente, apuntado en el transcript como un turno más (`RunManager.invokeTool`).
 * - **Turno.** Si no hay tool con ese nombre, abre un turno con la acción como entrada: el agente
 *   decide qué tool ejecutar.
 *
 * La acción se resuelve desde la superficie viva del host —`A2uiSurfaces`—, no desde el payload: el
 * cliente puede mandar otra cosa, y no se le cree. El `context` ya viene resuelto por el renderer
 * con el data model vivo (incluido lo que la persona escribió), y es la entrada de la tool o parte
 * de la entrada del turno.
 */
import type { ExternalToolCall, RunHandle } from "@rorqual/harness"
import { HarnessError } from "@rorqual/harness"
import type { A2uiSurfaces } from "./service.ts"

/** Límite del cuerpo de una acción: el mensaje es pequeño y llega por un POST propio. */
const MAX_ACTION_BYTES = 64 * 1024

/** Acción normalizada del mensaje `action` de A2UI v1.0. */
export interface A2uiAction {
  readonly name: string
  readonly surfaceId: string
  readonly sourceComponentId: string
  readonly timestamp: string
  readonly userMessage?: string
  readonly context: Readonly<Record<string, unknown>>
}

/** Lo que la ruta ofrece a `dispatchAction`; se separa para poder probar la decisión sin socket. */
export interface ActionRuntime {
  /** Superficies vivas del host; ausente si la composición no las publica. */
  readonly surfaces: A2uiSurfaces | undefined
  /** Si el nombre resuelve a una tool de la sesión. */
  readonly hasTool: (name: string) => boolean
  readonly startTurn: (input: string) => Promise<Pick<RunHandle, "id">>
  readonly invokeTool: (
    input: string,
    call: ExternalToolCall,
  ) => Promise<Pick<RunHandle, "id">>
  /** Por defecto `crypto.randomUUID()` con prefijo `surface_`. */
  readonly createCallId?: () => string
}

/** Desenlace de una acción: por tool directa o por turno del agente. */
export type ActionOutcome =
  | { readonly via: "tool"; readonly runId: string; readonly callId: string }
  | { readonly via: "turn"; readonly runId: string }

/**
 * Valida y normaliza el mensaje `{ version: "1.0", action: { … } }` que manda el renderer.
 *
 * El sobre es el de A2UI (`renderer_to_agent.json`): `version` y **una sola** clave de tipo. Los
 * campos obligatorios de la acción son los de la especificación; `context` es un objeto y
 * `userMessage` un string. Cualquier otra cosa es `invalid_input` con un motivo legible.
 */
export function readActionMessage(value: unknown): A2uiAction {
  if (!isRecord(value)) {
    throw invalid("el cuerpo debe ser el mensaje A2UI { version, action }")
  }
  if (value.version !== "1.0") throw invalid('el mensaje debe llevar version: "1.0"')
  const keys = Object.keys(value).filter((key) => key !== "version")
  if (keys.length !== 1 || keys[0] !== "action") {
    throw invalid("el mensaje debe llevar una sola clave de tipo: action")
  }
  const action = value.action
  if (!isRecord(action)) throw invalid("action debe ser un objeto")
  const name = readString(action.name, "action.name")
  const surfaceId = readString(action.surfaceId, "action.surfaceId")
  const sourceComponentId = readString(action.sourceComponentId, "action.sourceComponentId")
  const timestamp = readString(action.timestamp, "action.timestamp")
  if (action.context !== undefined && !isRecord(action.context)) {
    throw invalid("action.context debe ser un objeto")
  }
  if (action.userMessage !== undefined && typeof action.userMessage !== "string") {
    throw invalid("action.userMessage debe ser un string")
  }
  return {
    name,
    surfaceId,
    sourceComponentId,
    timestamp,
    ...(action.userMessage === undefined ? {} : { userMessage: action.userMessage }),
    context: action.context === undefined ? {} : action.context,
  }
}

/**
 * Texto del turno que deja una acción.
 *
 * Es lo que ve la persona en el transcript y lo que lee el agente: la acción, su `userMessage` y el
 * contexto resuelto. Para la tool directa es el registro del turno; para el turno, es la entrada.
 */
export function composeActionInput(action: A2uiAction): string {
  const lines = [
    `[Acción de superficie] ${action.name} · superficie ${action.surfaceId} · componente ${action.sourceComponentId}`,
  ]
  if (action.userMessage !== undefined && action.userMessage.trim().length > 0) {
    lines.push(action.userMessage)
  }
  const context = JSON.stringify(action.context)
  if (context !== "{}") lines.push(`Contexto: ${context}`)
  return lines.join("\n")
}

/**
 * Resuelve una acción contra la superficie viva y decide el camino.
 *
 * Rechaza con `conflict` una superficie o un componente que el host no tiene: la acción se resuelve
 * desde el host, y una superficie que no está viva no puede disparar nada. Rechaza con
 * `invalid_input` una acción que no es la declarada por el componente —el payload no manda— y una
 * `functionCall`, que el renderer resuelve sin volver al host.
 */
export async function dispatchAction(
  action: A2uiAction,
  runtime: ActionRuntime,
): Promise<ActionOutcome> {
  if (runtime.surfaces === undefined) {
    throw new HarnessError(
      "not_implemented",
      "this session's composition does not publish A2UI surfaces",
    )
  }
  const declared = runtime.surfaces.actionOf(action.surfaceId, action.sourceComponentId)
  if (declared === undefined) {
    throw new HarnessError(
      "conflict",
      `la superficie «${action.surfaceId}» o el componente «${action.sourceComponentId}» no están vivos en el host`,
    )
  }
  if (declared.via !== "event") {
    throw new HarnessError(
      "invalid_input",
      `el componente «${action.sourceComponentId}» declara una función, no una acción de turno`,
    )
  }
  if (declared.name !== action.name) {
    throw new HarnessError(
      "invalid_input",
      `la acción «${action.name}» no es la declarada por «${action.sourceComponentId}»: ${declared.name}`,
    )
  }
  const input = composeActionInput(action)
  if (!runtime.hasTool(action.name)) {
    const run = await runtime.startTurn(input)
    return { via: "turn", runId: run.id }
  }
  const createCallId = runtime.createCallId ?? (() => `surface_${crypto.randomUUID()}`)
  const call: ExternalToolCall = {
    id: createCallId(),
    name: action.name,
    input: action.context,
  }
  const run = await runtime.invokeTool(input, call)
  return { via: "tool", runId: run.id, callId: call.id }
}

/**
 * Lee el cuerpo JSON de la petición con un tope de bytes.
 *
 * El tope es del canal, no del protocolo: una acción es un mensaje pequeño y un cuerpo enorme no
 * tiene por qué reservarse entero. Se corta y se responde `payload_too_large` como en las rutas de
 * sesión.
 */
export async function readActionBody(request: Request): Promise<A2uiAction> {
  const declared = request.headers.get("content-length")
  if (declared !== null && Number(declared) > MAX_ACTION_BYTES) {
    throw new HarnessError("payload_too_large", `Request body exceeds ${MAX_ACTION_BYTES} bytes`)
  }
  const text = await readBoundedText(request, MAX_ACTION_BYTES)
  if (text.length === 0) throw invalid("el cuerpo está vacío")
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw invalid("el cuerpo no es JSON válido")
  }
  return readActionMessage(value)
}

async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  const body = request.body
  if (!body) return ""
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let text = ""
  try {
    while (true) {
      const { value, done } = await reader.read()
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
    reader.releaseLock()
  }
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalid(`${field} debe ser un string no vacío`)
  }
  return value
}

function invalid(message: string): HarnessError {
  return new HarnessError("invalid_input", message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
