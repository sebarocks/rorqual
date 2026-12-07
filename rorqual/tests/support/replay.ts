/**
 * Runner de replay (M7): reproduce una sesión grabada contra un modelo guionizado.
 *
 * El fixture es el `.jsonl` real de una sesión, con su cabecera, sus mensajes y su auditoría. El
 * runner lo usa de dos formas a la vez:
 *
 * 1. **Guion del modelo.** Los mensajes `assistant` grabados, en orden, son las respuestas que el
 *    modelo determinista devuelve turno a turno. Las tools no se guionizan: se ejecutan de verdad,
 *    así que el resultado `tool` se deriva del registro y no del archivo.
 * 2. **Golden.** Los mensajes `user` grabados se reenvían a `agent.run` en orden, y el `.jsonl`
 *    resultante debe coincidir con el fixture **normalizado**: ids de sesión, fechas y ids de tool
 *    call son volátiles y se sustituyen por marcas estables antes de comparar.
 *
 * Es un replay del loop y del formato, no del transporte: `agent.run` es la misma puerta que usa el
 * run manager, pero el replay no publica `run.*` ni depende de un socket. Lo que las grabaciones no
 * guardan —la decisión humana de una aprobación, por ejemplo— se declara en el escenario; si el
 * fixture pide una aprobación y el escenario no la declara, se deniega, que es el desenlace seguro
 * y produce una diferencia visible en el transcript en vez de un run colgado.
 *
 * El fixture se lee con el **mismo lector del store** (`restore`): si el formato grabado ya no es
 * válido, la sesión cae en cuarentena y el replay falla con ese motivo en vez de empezar de cero.
 * Después se retira esa sesión y se recrea con su misma cabecera para que el loop la reescriba; la
 * comparación final es contra el contenido grabado, no contra lo que el store acaba de leer.
 *
 * Los tests no tocan el disco: el fixture llega como texto y el store escribe en el filesystem en
 * memoria de `harness.ts`, así que el replay corre igual en Deno, Node y Bun.
 */
import { type Component, Context } from "../../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ApprovalDecision,
  type ApprovalOutcome,
  eventsComponent,
  type HarnessEvent,
  type Llm,
  llmProvider,
  type LlmResponse,
  type ManagedSession,
  type Message,
  modelsProvider,
  sessionStoreComponent,
  staticModels,
  type ToolDefinition,
  toolsProvider,
} from "../../mod.ts"
import { MemorySessionFileSystem, withTimeout } from "./harness.ts"

/** Decisión que el escenario toma por la persona cuando el fixture pide una aprobación. */
export interface ReplayApproval {
  readonly outcome: Extract<ApprovalOutcome, "allowed" | "denied">
  readonly reason?: string
}

export interface ReplayScenario {
  /** Nombre del escenario; se usa en los diagnósticos. */
  readonly name: string
  /** Contenido íntegro del `.jsonl` grabado: guion del modelo y golden a la vez. */
  readonly log: string
  /** Tools reales que el loop puede ejecutar. Una tool que el fixture llama y no está falla. */
  readonly tools?: readonly ToolDefinition[]
  /**
   * Decisión humana para las solicitudes de aprobación. Sin ella, una solicitud se deniega con un
   * motivo que delata el fixture incompleto.
   */
  readonly approval?: ReplayApproval
  /**
   * Componentes adicionales de la composición de sesión (M8), montados antes del agente.
   *
   * Sirven para ejercitar el servicio de prompt o la compactación en un escenario de replay sin
   * cambiar la composición por defecto del runner.
   */
  readonly components?: readonly Component[]
  /**
   * Gancho entre peticiones del guion, después de cada `agent.run`.
   *
   * Lo usan los escenarios de compactación: comprimir no es una entrada del guion, es una operación
   * que el test dispara sobre la sesión viva. `index` es la posición de la petición que acaba de
   * terminar.
   */
  readonly afterRun?: (session: ManagedSession, index: number) => void | Promise<void>
}

export interface ReplayOutcome {
  readonly sessionId: string
  /** `.jsonl` que el store escribió durante el replay, tal cual. */
  readonly output: string
  /** Eventos de proceso publicados por el replay, en orden de llegada. */
  readonly events: readonly HarnessEvent[]
  /** Solicitudes de aprobación que el replay resolvió. */
  readonly approvals: readonly ReplayApproval[]
}

interface FixtureHeader {
  readonly id: string
  readonly createdAt: string
}

/** Directorio del store en el replay. No es el `.rorqual/sessions` de producción: es memoria. */
const REPLAY_MODEL = { provider: "replay", model: "replay" } as const
const REPLAY_DIRECTORY = "sessions"

/**
 * Reproduce un fixture y devuelve el `.jsonl` resultante.
 *
 * Un fixture con más de un mensaje `user` ejecuta un `agent.run` por mensaje, en orden: así se
 * graban también las sesiones de varias peticiones sin inventar un formato de fixture distinto.
 */
export async function replay(scenario: ReplayScenario): Promise<ReplayOutcome> {
  const header = readHeader(scenario.log, scenario.name)
  const ctx = Context.create()
  // El proveedor se monta antes que el store, pero el guion sale del historial que el store
  // recupera; esta indirección permite resolver el uno con el otro sin montar el árbol dos veces.
  let script: ReturnType<typeof scriptedModel> | undefined
  try {
    await ctx.use(eventsComponent()).await()
    const fileSystem = new MemorySessionFileSystem()
    // El fixture se siembra como archivo: así lo valida el lector del store y no un parser aparte.
    await fileSystem.appendTextFile(replayPath(header.id), scenario.log)
    const llm: Llm = {
      complete(request) {
        if (script === undefined) {
          throw new Error(
            `replay "${scenario.name}": the model was called before the fixture was read`,
          )
        }
        return script.llm.complete(request)
      },
    }
    await ctx.use(llmProvider(llm)).await()
    await ctx.use(
      modelsProvider(staticModels([{ ref: REPLAY_MODEL, llm }], { default: REPLAY_MODEL })),
    ).await()
    await ctx.use(toolsProvider(scenario.tools ?? [])).await()

    const composition: Component[] = []
    let approvalId = 0
    let entryId = 0
    // La capacidad se monta siempre: una sesión grabada que pidió aprobación no se puede reproducir
    // sin ella, y con tools que no la declaran no interviene. Los ids son deterministas porque el
    // replay no persiste aprobaciones (eso es M4), pero los eventos los llevan.
    composition.push(approvalComponent({ createId: () => `approval-${++approvalId}` }))
    composition.push(...(scenario.components ?? []))
    composition.push(agentComponent())
    await ctx.use(sessionStoreComponent({
      directory: REPLAY_DIRECTORY,
      fileSystem,
      // La cabecera del fixture manda: el replay no inventa un id ni una fecha que luego haya que
      // normalizar para que la comparación pase. Los ids de entrada también: el golden los congela.
      createId: () => header.id,
      createEntryId: () => `e${++entryId}`,
      now: () => new Date(header.createdAt),
      model: REPLAY_MODEL,
      composition,
    })).await()

    const restored = ctx.sessionStore.list().some((entry) => entry.id === header.id)
    if (!restored) {
      const quarantined = ctx.sessionStore.quarantined().find((entry) => entry.id === header.id)
      throw new Error(
        `replay "${scenario.name}": the store cannot read the fixture${
          quarantined === undefined ? "" : `: ${quarantined.error}`
        }`,
      )
    }
    const history = ctx.sessionStore.history(header.id) ?? []
    const recorded = scriptFromHistory(history, scenario.name)
    script = scriptedModel(recorded.responses)

    // Se retira la sesión recuperada y se crea otra con la misma cabecera: el loop tiene que
    // reescribir el archivo entero, no continuar el que ya estaba.
    await ctx.sessionStore.remove(header.id)
    const session = await ctx.sessionStore.create()
    const events: HarnessEvent[] = []
    const approvals: ReplayApproval[] = []
    const unsubscribe = ctx.events.subscribe((event) => {
      events.push(event)
      if (event.type !== "approval.requested") return
      const decision = scenario.approval ?? {
        outcome: "denied" as const,
        reason: "the replay fixture records no human decision",
      }
      approvals.push(decision)
      resolveApproval(session, event.request.id, decision)
    })

    try {
      for (const [index, prompt] of recorded.prompts.entries()) {
        await withTimeout(session.agent.run(prompt))
        await scenario.afterRun?.(session, index)
      }
    } finally {
      unsubscribe()
    }

    if (script.remaining() !== 0) {
      throw new Error(
        `replay "${scenario.name}": the loop consumed ${
          recorded.responses.length - script.remaining()
        } of ${recorded.responses.length} recorded responses`,
      )
    }

    const output = fileSystem.text(replayPath(header.id))
    if (output === undefined) {
      throw new Error(`replay "${scenario.name}": the store wrote no session file`)
    }
    return { sessionId: header.id, output, events, approvals }
  } finally {
    await ctx.fiber.dispose()
  }
}

/**
 * Normaliza un `.jsonl` para compararlo.
 *
 * Es el golden que se congela: el **contenido** de los registros es lo que se compara, no la
 * identidad volátil ni el orden en que `JSON.stringify` recorrió las claves. Se sustituyen:
 *
 * - `session.id` y `session.createdAt`;
 * - los ids de tool call (en el mensaje `assistant` y en el `tool` que los acompaña), por su orden
 *   de aparición.
 *
 * Las claves se ordenan en todos los registros, así que un cambio de orden de campos no es un
 * falso positivo; un registro nuevo, un mensaje distinto o un tipo desconocido sí lo son.
 */
export function normalizeSessionLog(source: string): string {
  const lines = source.split("\n")
  if (lines.at(-1) === "") lines.pop()
  const toolCallIds = new Map<string, string>()
  const normalized = lines.map((line, index) => {
    if (line === "") throw new Error(`empty line at ${index + 1} in session log`)
    const record = parseRecord(line, index)
    if (record.type === "session") {
      return canonical({
        ...record,
        id: "<session>",
        createdAt: "<createdAt>",
      })
    }
    if (record.type === "message") {
      return canonical({
        ...record,
        message: normalizeMessage(record.message, `line ${index + 1}`, toolCallIds),
      })
    }
    if (record.type === "operation") return canonical(record)
    if (record.type === "approval") return canonical(record)
    if (record.type === "compaction") return canonical(record)
    throw new Error(`unknown session record type at line ${index + 1}: ${String(record.type)}`)
  })
  return `${normalized.join("\n")}\n`
}

/**
 * Resuelve la aprobación pendiente con la decisión del escenario.
 *
 * La capacidad se monta siempre, así que el servicio existe; el acceso opcional es defensivo y deja
 * el fallo en el `withTimeout` de `replay`, donde se ve como prueba vencida y no como run colgado.
 */
function resolveApproval(
  session: ManagedSession,
  id: string,
  decision: ReplayApproval,
): void {
  const service = session.service("approval")
  service?.resolve(id, decision as ApprovalDecision)
}

function replayPath(id: string): string {
  return `${REPLAY_DIRECTORY}/${id}.jsonl`
}

/** Modelo determinista: devuelve las respuestas grabadas en orden y falla si se acaban. */
function scriptedModel(responses: readonly LlmResponse[]): {
  readonly llm: Llm
  readonly remaining: () => number
} {
  let index = 0
  return {
    llm: {
      complete() {
        const response = responses[index]
        if (response === undefined) {
          return Promise.reject(
            new Error(
              `replay: the loop asked for response ${
                index + 1
              } and the fixture records only ${responses.length}`,
            ),
          )
        }
        index += 1
        return Promise.resolve({
          content: response.content ?? "",
          ...(response.toolCalls === undefined ? {} : {
            toolCalls: response.toolCalls.map((call) => ({
              id: call.id,
              name: call.name,
              input: call.input,
            })),
          }),
          ...(response.usage === undefined ? {} : { usage: response.usage }),
        })
      },
    },
    remaining: () => responses.length - index,
  }
}

/**
 * Lee la cabecera del fixture.
 *
 * Solo se adelanta este registro: el id determina el nombre del archivo que se siembra y la fecha
 * la cabecera que el replay reescribe. El resto del archivo lo valida el lector del store, que es el
 * que decide si la grabación sigue siendo legible.
 */
function readHeader(source: string, name: string): FixtureHeader {
  const first = source.split("\n").find((line) => line !== "")
  if (first === undefined) throw new Error(`replay "${name}": the fixture is empty`)
  const record = parseRecord(first, 0)
  if (record.type !== "session") {
    throw new Error(`replay "${name}": the fixture does not start with a session header`)
  }
  if (typeof record.id !== "string" || typeof record.createdAt !== "string") {
    throw new Error(`replay "${name}": invalid session header`)
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(record.id)) {
    throw new Error(`replay "${name}": invalid session id: ${record.id}`)
  }
  return { id: record.id, createdAt: record.createdAt }
}

/**
 * Deriva el guion del historial que el store recuperó.
 *
 * Los mensajes `assistant` son las respuestas del modelo; los `user`, las entradas del loop. Los
 * `tool` no se guionizan: los produce la ejecución real. La auditoría ya la saltó el lector.
 */
function scriptFromHistory(
  history: readonly Message[],
  name: string,
): { readonly prompts: readonly string[]; readonly responses: readonly LlmResponse[] } {
  const prompts: string[] = []
  const responses: LlmResponse[] = []
  for (const message of history) {
    // El prompt y los contextos durables no son entradas del guion: el fixture los declara y el
    // loop los reescribe, pero el modelo grabado nunca los "dijo".
    if (message.role === "system") continue
    if (message.role === "user" && message.source !== undefined) continue
    if (message.role === "user") prompts.push(message.content)
    else if (message.role === "assistant") {
      responses.push({
        content: message.content,
        ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls }),
        ...(message.usage === undefined ? {} : { usage: message.usage }),
      })
    }
  }
  if (prompts.length === 0) throw new Error(`replay "${name}": the fixture has no user message`)
  if (responses.length === 0) {
    throw new Error(`replay "${name}": the fixture has no assistant message`)
  }
  return { prompts, responses }
}

/**
 * Valida y normaliza un mensaje sin perder campos.
 *
 * La forma se comprueba como la comprobaría el lector del store, pero los campos desconocidos se
 * conservan: si el loop empieza a escribir un campo nuevo, el golden lo tiene que ver. Solo se
 * sustituyen los ids de tool call, que son volátiles.
 */
function normalizeMessage(
  value: unknown,
  where: string,
  toolCallIds: Map<string, string>,
): Record<string, unknown> {
  const message = validateMessage(value, where)
  const normalized: Record<string, unknown> = { ...message }
  if (typeof message.toolCallId === "string") {
    normalized.toolCallId = stableToolCallId(message.toolCallId, toolCallIds)
  }
  if (Array.isArray(message.toolCalls)) {
    normalized.toolCalls = message.toolCalls.map((call, index) => {
      const entry = validateToolCall(call, `${where}:${index + 1}`)
      return { ...entry, id: stableToolCallId(entry.id as string, toolCallIds) }
    })
  }
  return normalized
}

function validateMessage(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`invalid message at ${where}`)
  }
  const message = value as Record<string, unknown>
  if (
    message.role !== "user" && message.role !== "assistant" && message.role !== "tool" &&
    message.role !== "system"
  ) {
    throw new Error(`invalid message role at ${where}`)
  }
  if (typeof message.content !== "string") throw new Error(`invalid message content at ${where}`)
  if (message.name !== undefined && typeof message.name !== "string") {
    throw new Error(`invalid message name at ${where}`)
  }
  if (message.toolCallId !== undefined && typeof message.toolCallId !== "string") {
    throw new Error(`invalid tool call id at ${where}`)
  }
  if (message.source !== undefined) {
    if (typeof message.source !== "string" || message.source.length === 0) {
      throw new Error(`invalid message source at ${where}`)
    }
  }
  if (message.sections !== undefined) {
    if (
      typeof message.sections !== "object" || message.sections === null ||
      Array.isArray(message.sections)
    ) {
      throw new Error(`invalid prompt sections at ${where}`)
    }
    for (const [name, text] of Object.entries(message.sections)) {
      if (!/^[a-z][a-z0-9_-]*$/.test(name)) throw new Error(`invalid section name at ${where}`)
      if (text !== null && typeof text !== "string") {
        throw new Error(`invalid section text at ${where}`)
      }
    }
  }
  if (message.usage !== undefined) {
    if (
      typeof message.usage !== "object" || message.usage === null || Array.isArray(message.usage)
    ) {
      throw new Error(`invalid token usage at ${where}`)
    }
  }
  if (message.toolCalls !== undefined) {
    if (!Array.isArray(message.toolCalls)) throw new Error(`invalid tool calls at ${where}`)
    message.toolCalls.forEach((call, index) => validateToolCall(call, `${where}:${index + 1}`))
  }
  return message
}

function validateToolCall(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`invalid tool call at ${where}`)
  }
  const call = value as Record<string, unknown>
  if (typeof call.id !== "string" || typeof call.name !== "string") {
    throw new Error(`invalid tool call at ${where}`)
  }
  return call
}

function stableToolCallId(id: string, ids: Map<string, string>): string {
  let stable = ids.get(id)
  if (stable === undefined) {
    stable = `<tool-call:${ids.size + 1}>`
    ids.set(id, stable)
  }
  return stable
}

/** JSON canónico: claves ordenadas en todo el árbol, para que el orden no sea un falso positivo. */
function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (typeof value !== "object" || value === null) return value
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    sorted[key] = sortKeys((value as Record<string, unknown>)[key])
  }
  return sorted
}

function parseRecord(line: string, index: number): Record<string, unknown> {
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`invalid session record at line ${index + 1}`)
  }
  return parsed as Record<string, unknown>
}
