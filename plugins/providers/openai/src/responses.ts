/**
 * Dialecto `openai-responses` de `llm-openai` (M1b).
 *
 * Habla `POST /responses` sobre `llm.transport`. La diferencia con chat no es la URL: son ítems en
 * vez de mensajes, `function_call`/`function_call_output`, eventos con nombre y un sobre de replay
 * con los items de razonamiento cifrados (`encrypted_content`). Sin ese sobre, los modelos de
 * razonamiento pierden la continuidad en el segundo turno; con un sobre de otro modelo, se descarta.
 */
import {
  HarnessError,
  type Llm,
  type LlmDialect,
  type LlmRequest,
  type LlmStreamEvent,
} from "@rorqual/harness"
import {
  fromResponsesPayload,
  isRecord,
  lacksEndpoint,
  OPENAI_RESPONSES,
  responsesBody,
  type WireContext,
} from "./wire.ts"
import {
  endpointUrl,
  failStatus,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"

/** Opciones del dialecto: las mismas que chat, más la fase de razonamiento si el modelo la usa. */
export interface OpenAiResponsesOptions {
  readonly temperature?: number
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Dialecto de Responses. */
export function openAiResponsesDialect(options: OpenAiResponsesOptions = {}): LlmDialect {
  return {
    id: OPENAI_RESPONSES,
    create(context) {
      const transport = requireTransport(context.transport, context.route)
      const params = {
        ...context.info.params,
        ...context.route.defaults?.params,
        ...options.params,
      }
      const phase = typeof params["phase"] === "string" ? params["phase"] : undefined
      const wire: WireContext = { model: context.ref.model, params }
      const bodyDefaults = context.route.defaults?.body
      const body = (request: LlmRequest, stream: boolean): string =>
        JSON.stringify({
          ...bodyDefaults,
          ...responsesBody({
            request,
            context: wire,
            ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
            stream,
          }),
        })

      const assertUsable = (): void => {
        if (lacksEndpoint(context.info, "responses")) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not offer the "responses" endpoint; use dialect "openai-chat" when the model declares it`,
          )
        }
      }

      const send = async (request: LlmRequest, stream: boolean) => {
        assertUsable()
        return await transport.send({
          route: context.route,
          url: endpointUrl(context.route, "responses"),
          headers: requestHeaders(stream),
          body: body(request, stream),
          framing: stream ? "sse" : "json",
          model: context.ref,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        })
      }

      const supportsWebSearch = !lacksEndpoint(context.info, "responses") &&
        context.info.supportsTools !== false &&
        isOfficialOpenAiOrigin(context.route.baseUrl)
      const llm: Llm = {
        model: { name: context.ref.model },
        ...(supportsWebSearch ? { capabilities: { webSearch: true } } : {}),
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromResponsesPayload(parseJson(raw, "LLM response was not valid JSON"), {
            model: context.ref.model,
            ...(phase === undefined ? {} : { phase }),
          })
        },
        stream(request) {
          return (async function* (): AsyncGenerator<LlmStreamEvent> {
            const response = await send(request, true)
            if (response.status < 200 || response.status >= 300) {
              failStatus(response, "", options.onResponseError)
            }
            let completed: Record<string, unknown> | undefined
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "" || data === "[DONE]") continue
              const payload = parseJson(data, "LLM stream chunk was not valid JSON")
              const type = frame.event ??
                (isRecord(payload) && typeof payload.type === "string" ? payload.type : undefined)
              if (type === undefined) continue
              if (type === "response.output_text.delta" && isRecord(payload)) {
                // Los deltas de texto son transporte: el cierre trae la respuesta completa.
                if (typeof payload.delta === "string" && payload.delta.length > 0) {
                  yield { type: "content", text: payload.delta }
                }
                continue
              }
              if (type === "response.completed") {
                if (isRecord(payload)) {
                  completed = isRecord(payload.response) ? payload.response : payload
                }
                continue
              }
              if (type === "response.failed" || type === "response.incomplete") {
                throw new Error("LLM stream reported a failed response")
              }
              if (type === "error") {
                throw new Error("LLM stream reported an error")
              }
            }
            if (completed === undefined) {
              throw new Error("LLM stream ended without a completed response")
            }
            yield {
              type: "done",
              response: fromResponsesPayload(completed, {
                model: context.ref.model,
                ...(phase === undefined ? {} : { phase }),
              }),
            }
          })()
        },
      }
      return llm
    },
  }
}

function parseJson(raw: string, message: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(message)
  }
}

function isOfficialOpenAiOrigin(baseUrl: string | undefined): boolean {
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) return false
  try {
    return new URL(baseUrl).origin === "https://api.openai.com"
  } catch {
    return false
  }
}
