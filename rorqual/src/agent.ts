import type { Component } from "./contracts.ts"
import { stringifyResult } from "./result.ts"
import type {
  Agent,
  CompactionService,
  Llm,
  LlmRequest,
  LlmResponse,
  LlmWebSearchOptions,
  Message,
  PromptService,
  Session,
  ToolCall,
  ToolSet,
  WebSearchService,
} from "./contracts.ts"

export interface AgentOptions {
  /**
   * Tope de idas y vueltas al modelo dentro de un run. Sin él no hay tope (D307).
   *
   * El agente de la sesión corre sin tope: el run termina cuando el modelo responde sin llamadas o
   * cuando el abort del cliente lo corta. El subagente sí lo fija, porque su resultado tiene que
   * volver al padre y su cupo es una decisión de coste (D196).
   */
  readonly maxTurns?: number
}

/**
 * Dependencias del ciclo del agente (M11.0).
 *
 * El ciclo pide lo que usa y no el árbol que lo contiene: un subagente lo corre con su propio
 * `Session`, sus tools filtradas y su `maxTurns`, sin publicar la key `agent` en ningún sitio.
 */
export interface AgentLoopOptions {
  readonly llm: Llm
  readonly tools: ToolSet
  readonly session: Session
  /** Mensaje inicial del turno: la petición del usuario o la tarea delegada. */
  readonly input: string
  /** Tope de turnos del ciclo; sin él, solo el modelo o el abort lo terminan. */
  readonly maxTurns?: number
  readonly prompt?: PromptService
  readonly compaction?: CompactionService
  /** Servicio de búsqueda web: reinicia el cupo por turno y coordina el respaldo de nivel 2 (D327). */
  readonly webSearch?: WebSearchService
  readonly onTextDelta?: (text: string) => void
  readonly signal?: AbortSignal
  /**
   * Superficie A2UI congelada del turno (corte 5, D296).
   *
   * Se apunta en el mensaje `user` que abre el turno; el loop no la interpreta ni la manda al
   * modelo. Un subagente no la usa: su turno es la tarea delegada, sin superficie.
   */
  readonly uiSnapshot?: unknown
}

/**
 * Resultado terminal del ciclo.
 *
 * `max-turns` no es un fallo del bucle: el subagente necesita la salida parcial para devolverla como
 * resultado. Solo aparece cuando el llamador fijó `maxTurns`; el agente de la sesión corre sin tope
 * (D307). `agentComponent` la convierte en el error de siempre, así que el camino del agente no
 * cambia de comportamiento.
 */
export interface AgentLoopResult {
  readonly output: string
  readonly stopReason: "completed" | "max-turns"
}

/**
 * Un turno de conversación completo: pide, apunta, ejecuta tools y repite hasta que el modelo
 * responde sin llamadas o se agotan los turnos cuando hay tope.
 */
export async function runLoop(options: AgentLoopOptions): Promise<AgentLoopResult> {
  const { llm, tools, session, prompt, compaction, webSearch, signal, onTextDelta, uiSnapshot } =
    options
  const maxTurns = options.maxTurns
  if (maxTurns !== undefined && (!Number.isInteger(maxTurns) || maxTurns < 1)) {
    throw new RangeError("maxTurns must be a positive integer")
  }

  signal?.throwIfAborted()
  // Cada turno del usuario reinicia el presupuesto de búsquedas locales (D327).
  webSearch?.resetTurn?.()
  // El prompt se confirma **antes** del input del usuario: así el primer commit del
  // `system prompt` queda primero en el `.jsonl` y los refrescos de contexto posteriores
  // aparecen donde tocó. `prepare()` es idempotente: sin cambios no escribe.
  await prompt?.prepare()
  signal?.throwIfAborted()
  // Respaldo de nivel 2 (D327): solo se evalúa una vez por turno cuando no hay backend local
  // (`mode === "provider"`) y el modelo activo declara soporte nativo (`capabilities.webSearch`).
  let providerWebSearch: LlmWebSearchOptions | undefined
  if (webSearch?.mode === "provider" && llm.capabilities?.webSearch === true) {
    providerWebSearch = await webSearch.authorizeProviderSearch?.(signal)
    signal?.throwIfAborted()
  }
  // El snapshot es metadato aditivo del turno (A2UI, corte 5): viaja en el `user` que lo abre y no
  // entra en la petición al modelo. El loop no lo interpreta.
  await session.append({
    role: "user",
    content: options.input,
    ...(uiSnapshot === undefined ? {} : { uiSnapshot }),
  })

  let output = ""
  for (let turn = 0; maxTurns === undefined || turn < maxTurns; turn++) {
    signal?.throwIfAborted()
    await prompt?.prepare()
    // El umbral se comprueba antes de pedir: si el contexto ya no cabe, se corta y la
    // petición de este turno usa el contexto compactado.
    await compaction?.maybeCompact()
    signal?.throwIfAborted()
    const response = await completeTurn(
      llm,
      {
        messages: session.context?.() ?? session.messages(),
        tools: tools.list(),
        signal,
        ...(providerWebSearch === undefined ? {} : { webSearch: providerWebSearch }),
      },
      onTextDelta,
      signal,
    )
    signal?.throwIfAborted()
    const assistantMessage: Message = {
      role: "assistant",
      content: response.content ?? "",
      ...(response.toolCalls ? { toolCalls: response.toolCalls } : {}),
      // El uso del proveedor queda en el mensaje: es la contabilidad durable del paso y
      // el replay la congela con el resto del transcript.
      ...(response.usage === undefined ? {} : { usage: response.usage }),
      // El sobre de replay (M1b) viaja con el mensaje: el dialecto lo reenvía en el turno
      // siguiente si el modelo no cambió. El loop no lo interpreta.
      ...(response.replay === undefined ? {} : { replay: response.replay }),
      // La procedencia del turno (M3) la sella el resolutor: ref pedida, dialecto y lo que la
      // ruta reportó (proveedor servido, tier, coste). El loop la copia tal cual.
      ...(response.turn === undefined ? {} : { turn: response.turn }),
    }
    await session.append(assistantMessage)

    output = response.content ?? ""
    if (!response.toolCalls?.length) return { output, stopReason: "completed" }
    for (const call of response.toolCalls) {
      signal?.throwIfAborted()
      await executeTool(tools, session, call, signal)
    }
  }

  return { output, stopReason: "max-turns" }
}

/** Adaptador del ciclo al servicio `agent`: mismo comportamiento y mismo error de `max-turns`. */
export function agentComponent(options: AgentOptions = {}): Component {
  const maxTurns = options.maxTurns
  if (maxTurns !== undefined && (!Number.isInteger(maxTurns) || maxTurns < 1)) {
    throw new RangeError("maxTurns must be a positive integer")
  }

  return {
    inject: ["llm", "tools", "session"],
    // El prompt es opcional: una composición mínima (agente sobre un `session` de memoria) sigue
    // siendo válida y el loop no inventa instrucciones.
    optional: ["prompt", "compaction", "webSearch"],
    provide: ["agent"],
    apply: async function* (ctx) {
      const prompt = ctx.get("prompt") as PromptService | undefined
      const compaction = ctx.get("compaction") as CompactionService | undefined
      const webSearch = ctx.get("webSearch") as WebSearchService | undefined
      const agent: Agent = {
        async run(input, { signal, onTextDelta, uiSnapshot } = {}) {
          const result = await runLoop({
            llm: ctx.llm,
            tools: ctx.tools,
            session: ctx.session,
            input,
            ...(maxTurns === undefined ? {} : { maxTurns }),
            ...(prompt === undefined ? {} : { prompt }),
            ...(compaction === undefined ? {} : { compaction }),
            ...(webSearch === undefined ? {} : { webSearch }),
            ...(signal === undefined ? {} : { signal }),
            ...(onTextDelta === undefined ? {} : { onTextDelta }),
            ...(uiSnapshot === undefined ? {} : { uiSnapshot }),
          })
          if (result.stopReason === "max-turns" && maxTurns !== undefined) {
            throw new Error(`Agent exceeded the maximum of ${maxTurns} turns`)
          }
          return result.output
        },
      }
      yield ctx.provide("agent", agent)
    },
  }
}

/**
 * Pide una respuesta al modelo, por streaming si el proveedor lo ofrece (M1).
 *
 * El stream es transporte: el loop consume los deltas para avisar al transporte y se queda con la
 * respuesta que trae el cierre, que es exactamente lo que `complete` habría devuelto. Un stream que
 * no cierra, que cierra dos veces o que emite algo que no es un delta es un defecto del proveedor:
 * el turno falla en vez de apuntar un mensaje inventado.
 */
async function completeTurn(
  llm: Llm,
  request: LlmRequest,
  onTextDelta: ((text: string) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<LlmResponse> {
  if (llm.stream === undefined) return await llm.complete(request)

  let response: LlmResponse | undefined
  for await (const event of llm.stream(request)) {
    // La cancelación se comprueba también entre deltas: un stream que sigue enviando no puede
    // mantener vivo un run que ya se abortó.
    signal?.throwIfAborted()
    if (event.type === "content") {
      if (typeof event.text !== "string") {
        throw new TypeError("LLM stream yielded a non-string delta")
      }
      if (event.text.length > 0) onTextDelta?.(event.text)
      continue
    }
    if (event.type === "done") {
      if (response !== undefined) {
        throw new Error("LLM stream yielded more than one done event")
      }
      response = event.response
      continue
    }
    throw new Error(
      `LLM stream yielded an unknown event: ${String((event as { type?: unknown }).type)}`,
    )
  }
  if (response === undefined) throw new Error("LLM stream ended without a done event")
  return response
}

async function executeTool(
  tools: ToolSet,
  session: Session,
  call: ToolCall,
  signal?: AbortSignal,
): Promise<void> {
  await executeToolCall(tools, session, call, signal)
}

/**
 * Ejecuta un tool call y lo apunta en el transcript (D295).
 *
 * Es el único lugar donde un resultado de tool se convierte en mensaje `tool`: lo usa el ciclo del
 * agente y lo usa el run manager cuando un llamador externo —una acción de superficie— entrega el
 * call ya resuelto. Así la proyección al modelo (`modelResult`) y el resultado completo en
 * `toolResult` (D257) no pueden divergir entre los dos caminos.
 *
 * Devuelve el contenido que se apuntó: el `answer` del run de un call externo, que no tiene modelo
 * del que sacar una respuesta.
 */
export async function executeToolCall(
  tools: ToolSet,
  session: Session,
  call: ToolCall,
  signal?: AbortSignal,
): Promise<{ readonly content: string }> {
  try {
    const result = await tools.execute(call.name, call.input, signal, call.id)
    // El modelo ve la proyección —un resultado grande no viaja entero—; el resultado completo queda
    // en `toolResult` como metadato de UI, que no se envía al proveedor (D257).
    const projected = tools.definition(call.name)?.modelResult?.(result) ?? result
    const content = stringifyResult(projected)
    await session.append({
      role: "tool",
      name: call.name,
      toolCallId: call.id,
      content,
      toolResult: result,
    })
    return { content }
  } catch (error) {
    if (signal?.aborted) throw error
    const content = stringifyResult({
      error: error instanceof Error ? error.message : String(error),
    })
    await session.append({
      role: "tool",
      name: call.name,
      toolCallId: call.id,
      content,
    })
    return { content }
  }
}
