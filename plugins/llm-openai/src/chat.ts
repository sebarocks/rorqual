/**
 * Dialecto `openai-chat` de `llm-openai` (M1a).
 *
 * Habla `POST /chat/completions` sobre `llm.transport`: mismo origen, credencial inyectada por el
 * kernel, timeout y abort del transporte, sin reintentos (D280). Valida la capacidad del modelo
 * antes de salir: un modelo que no ofrece chat, o que no soporta tools en chat, falla cerrado con
 * `dialect_unsupported` en vez de degradar en silencio (M1a).
 */
import {
  HarnessError,
  type Llm,
  type LlmDialect,
  type LlmRequest,
  type LlmResponse,
  type LlmStreamEvent,
  type ToolCall,
} from "@rorqual/harness"
import {
  chatBody,
  type ChatPartialCall,
  fromChatPayload,
  lacksChatTools,
  lacksEndpoint,
  mergeChatToolCall,
  OPENAI_CHAT,
  readChatDelta,
  readChatUsage,
  type WireContext,
} from "./wire.ts"
import {
  endpointUrl,
  failStatus,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"

/** Opciones que el despliegue pasa al dialecto; no son identidad del modelo. */
export interface OpenAiDialectOptions {
  readonly temperature?: number
  readonly streamUsage?: boolean
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Dialecto de Chat Completions. */
export function openAiChatDialect(options: OpenAiDialectOptions = {}): LlmDialect {
  return {
    id: OPENAI_CHAT,
    create(context) {
      const transport = requireTransport(context.transport, context.route)
      const params = {
        ...context.info.params,
        ...context.route.defaults?.params,
        ...options.params,
      }
      const wire: WireContext = { model: context.ref.model, params }
      // El cuerpo base de la ruta ambienta el del dialecto (extra headers/body del despliegue);
      // `model`, `messages` y `tools` los fija el dialecto y no se pueden pisar.
      const bodyDefaults = context.route.defaults?.body
      const body = (request: LlmRequest, stream: boolean): string =>
        JSON.stringify({
          ...bodyDefaults,
          ...chatBody({
            request,
            context: wire,
            ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
            stream,
            streamUsage: options.streamUsage !== false,
          }),
        })

      const assertUsable = (request: LlmRequest): void => {
        if (lacksEndpoint(context.info, "chat")) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not offer the "chat" endpoint; use dialect "openai-responses" when the model declares it`,
          )
        }
        if (request.tools.length > 0 && lacksChatTools(context.info)) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not support tools on dialect "${OPENAI_CHAT}"; use "openai-responses"`,
          )
        }
      }

      const send = async (request: LlmRequest, stream: boolean) => {
        assertUsable(request)
        return await transport.send({
          route: context.route,
          url: endpointUrl(context.route, "chat/completions"),
          headers: requestHeaders(stream),
          body: body(request, stream),
          framing: stream ? "sse" : "json",
          model: context.ref,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        })
      }

      const llm: Llm = {
        model: { name: context.ref.model },
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromChatPayload(parseJson(raw, "LLM response was not valid JSON"))
        },
        stream(request) {
          return (async function* (): AsyncGenerator<LlmStreamEvent> {
            const response = await send(request, true)
            if (response.status < 200 || response.status >= 300) {
              // El framing SSE no entrega el cuerpo de un error como frames; se informa el estado.
              failStatus(response, "", options.onResponseError)
            }
            let content: string | undefined
            let usage: LlmResponse["usage"]
            const partials = new Map<number, ChatPartialCall>()
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "" || data === "[DONE]") continue
              const payload = parseJson(data, "LLM stream chunk was not valid JSON")
              usage = readChatUsage(payload) ?? usage
              const delta = readChatDelta(payload)
              if (delta.content !== undefined) {
                content = (content ?? "") + delta.content
                if (delta.content.length > 0) yield { type: "content", text: delta.content }
              }
              for (const part of delta.toolCalls) mergeChatToolCall(partials, part)
            }
            const toolCalls = finishToolCalls(partials)
            yield {
              type: "done",
              response: {
                content: content ?? null,
                ...(toolCalls.length > 0 ? { toolCalls } : {}),
                ...(usage === undefined ? {} : { usage }),
              },
            }
          })()
        },
      }
      return llm
    },
  }
}

/** Cierra los huecos del stream: un hueco sin id o sin nombre es un defecto del proveedor. */
function finishToolCalls(partials: ReadonlyMap<number, ChatPartialCall>): ToolCall[] {
  const calls: ToolCall[] = []
  for (const [index, partial] of [...partials.entries()].sort(([a], [b]) => a - b)) {
    if (partial.id === undefined || partial.name === undefined) {
      throw new Error(`LLM stream tool call ${index} is incomplete`)
    }
    calls.push({
      id: partial.id,
      name: partial.name,
      input: parseArguments(partial.arguments, partial.id),
    })
  }
  return calls
}

function parseArguments(raw: string, id: string): unknown {
  if (raw.length === 0) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`LLM tool call ${id} had invalid JSON arguments`)
  }
}

function parseJson(raw: string, message: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(message)
  }
}
