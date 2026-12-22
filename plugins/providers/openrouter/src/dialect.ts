/**
 * Dialecto `openrouter-chat` de `llm-openrouter` (M3, D267).
 *
 * Habla `POST /chat/completions` de OpenRouter sobre `llm.transport`: mismo origen, credencial
 * inyectada por el kernel, timeout y abort del transporte, sin reintentos (D280). El string del
 * modelo viaja exacto, con sus variantes y presets; el dialecto no lo normaliza.
 *
 * Valida antes de salir que el modelo ofrezca `chat` (una entrada `:batch` no lo hace) y que el
 * catálogo permita tools cuando la petición las lleva. El sobre de razonamiento no se usa: el
 * replay de OpenRouter queda fuera de v1 (P54).
 */
import {
  HarnessError,
  type Llm,
  type LlmDialect,
  type LlmRequest,
  type LlmResponse,
  type LlmStreamEvent,
} from "@rorqual/harness"
import {
  type ChatPartialCall,
  finishChatToolCalls,
  isChatRecord,
  lacksChatTools,
  mergeChatToolCall,
  readChatDelta,
} from "../../openai/mod.ts"
import {
  endpointUrl,
  failStatus,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"
import {
  assertOpenRouterChatModel,
  fromOpenRouterPayload,
  mergeServed,
  OPENROUTER_CHAT,
  openRouterChatBody,
  type OpenRouterWireContext,
  providerError,
  readOpenRouterServed,
  readOpenRouterUsage,
} from "./wire.ts"

/** Opciones que el despliegue pasa al dialecto; no son identidad del modelo. */
export interface OpenRouterDialectOptions {
  readonly temperature?: number
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Dialecto de OpenRouter Chat. */
export function openRouterChatDialect(options: OpenRouterDialectOptions = {}): LlmDialect {
  return {
    id: OPENROUTER_CHAT,
    create(context) {
      const transport = requireTransport(context.transport, context.route)
      const params = {
        ...context.info.params,
        ...context.route.defaults?.params,
        ...options.params,
      }
      const wire: OpenRouterWireContext = { model: context.ref.model, params }
      // El cuerpo base de la ruta ambienta `provider`, `models` o `transforms`; `model`,
      // `messages` y `tools` los fija el dialecto y no se pueden pisar.
      const bodyDefaults = context.route.defaults?.body
      const body = (request: LlmRequest, stream: boolean): string =>
        JSON.stringify({
          ...bodyDefaults,
          ...openRouterChatBody({
            request,
            context: wire,
            ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
            stream,
          }),
        })

      const assertUsable = (request: LlmRequest): void => {
        assertOpenRouterChatModel(context.ref.model, context.info)
        if (
          (request.tools.length > 0 || request.webSearch !== undefined) &&
          lacksChatTools(context.info)
        ) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not support tools on dialect "${OPENROUTER_CHAT}"`,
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

      const supportsWebSearch = !context.ref.model.includes(":batch") &&
        !lacksChatTools(context.info) &&
        context.info.supportsTools !== false &&
        isOfficialOpenRouterOrigin(context.route.baseUrl)
      const llm: Llm = {
        model: { name: context.ref.model },
        ...(supportsWebSearch ? { capabilities: { webSearch: true } } : {}),
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromOpenRouterPayload(parseJson(raw, "LLM response was not valid JSON"))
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
            let served: LlmResponse["served"]
            const partials = new Map<number, ChatPartialCall>()
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "" || data === "[DONE]") continue
              const payload = parseJson(data, "LLM stream chunk was not valid JSON")
              // OpenRouter puede entregar un error dentro del stream, con su metadata; el cuerpo
              // crudo no se propaga.
              if (isChatRecord(payload) && isChatRecord(payload.error)) {
                throw new Error(providerError(payload.error))
              }
              usage = readOpenRouterUsage(payload) ?? usage
              served = mergeServed(served, readOpenRouterServed(payload))
              const delta = readChatDelta(payload)
              if (delta.content !== undefined) {
                content = (content ?? "") + delta.content
                if (delta.content.length > 0) yield { type: "content", text: delta.content }
              }
              for (const part of delta.toolCalls) mergeChatToolCall(partials, part)
            }
            const toolCalls = finishChatToolCalls(partials)
            yield {
              type: "done",
              response: {
                content: content ?? null,
                ...(toolCalls.length > 0 ? { toolCalls } : {}),
                ...(usage === undefined ? {} : { usage }),
                ...(served === undefined ? {} : { served }),
              },
            }
          })()
        },
      }
      return llm
    },
  }
}

/** JSON del cuerpo o de un chunk; el mensaje del error no cita el cuerpo. */
function parseJson(raw: string, message: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(message)
  }
}

function isOfficialOpenRouterOrigin(baseUrl: string | undefined): boolean {
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) return false
  try {
    return new URL(baseUrl).origin === "https://openrouter.ai"
  } catch {
    return false
  }
}
