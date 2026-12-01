/**
 * Dialecto `google-generate-content` de `llm-google` (M4).
 *
 * Habla la API nativa de Gemini sobre `llm.transport`: mismo origen, credencial inyectada por el
 * kernel en `x-goog-api-key`, timeout y abort del transporte, sin reintentos (D280). El id del
 * modelo viaja en la ruta —`generateContent` o `streamGenerateContent?alt=sse`—, no en el cuerpo.
 *
 * `complete` usa `json` y el stream lee frames SSE: cada frame es un `GenerateContentResponse`
 * completo, sin `[DONE]`, así que el cierre lo pone este dialecto con un único `done`. El cuerpo no
 * se valida antes de salir: la API no declara una capacidad de tools por modelo que el catálogo
 * pueda negar, y un modelo inexistente falla con su estado HTTP.
 */
import type {
  Llm,
  LlmDialect,
  LlmRequest,
  LlmResponse,
  LlmStreamEvent,
  ToolCall,
} from "@rorqual/harness"
import {
  failStatus,
  generateContentUrl,
  normalizeGoogleModel,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"
import {
  assertNotBlocked,
  fromGooglePayload,
  GOOGLE_GENERATE_CONTENT,
  googleGenerateContentBody,
  googleReplay,
  type GoogleWireContext,
  isRecord,
  mergeServed,
  readGoogleParts,
  readGoogleServed,
  readGoogleUsage,
} from "./wire.ts"

/** Opciones que el despliegue pasa al dialecto; no son identidad del modelo. */
export interface GoogleDialectOptions {
  /** Parámetros de `generationConfig` declarados por el despliegue (`temperature`, `topP`, …). */
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Dialecto nativo de Gemini. */
export function googleGenerateContentDialect(
  options: GoogleDialectOptions = {},
): LlmDialect {
  return {
    id: GOOGLE_GENERATE_CONTENT,
    create(context) {
      const transport = requireTransport(context.transport, context.route)
      const params = {
        ...context.info.params,
        ...context.route.defaults?.params,
        ...options.params,
      }
      const model = normalizeGoogleModel(context.ref.model)
      const wire: GoogleWireContext = {
        params,
        model,
        ...(context.info.maxOutput === undefined ? {} : { maxOutput: context.info.maxOutput }),
      }
      const body = (request: LlmRequest): string =>
        JSON.stringify(googleGenerateContentBody({ request, context: wire }))

      const send = async (request: LlmRequest, stream: boolean) =>
        await transport.send({
          route: context.route,
          url: generateContentUrl(context.route, model, stream),
          headers: requestHeaders(stream),
          body: body(request),
          framing: stream ? "sse" : "json",
          model: context.ref,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        })

      const llm: Llm = {
        model: { name: model },
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromGooglePayload(parseJson(raw, "LLM response was not valid JSON"), model)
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
            const toolCalls: ToolCall[] = []
            // Las partes crudas conservan `thoughtSignature`, que Gemini 4 y 3 exigen devolver.
            const replayParts: Record<string, unknown>[] = []
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "") continue
              const payload = parseJson(data, "LLM stream chunk was not valid JSON")
              if (!isRecord(payload)) throw new Error("LLM stream chunk was not an object")
              // Un error o un bloqueo pueden llegar en un frame con estado 200.
              assertNotBlocked(payload)
              usage = readGoogleUsage(payload) ?? usage
              served = mergeServed(served, readGoogleServed(payload))
              const parts = candidateParts(payload)
              if (Array.isArray(parts)) {
                for (const part of parts) if (isRecord(part)) replayParts.push(part)
              }
              const delta = readGoogleParts(parts, toolCalls.length)
              content = (content ?? "") + delta.text
              if (delta.text.length > 0) yield { type: "content", text: delta.text }
              toolCalls.push(...delta.toolCalls)
            }
            const replay = googleReplay(replayParts, model, served?.generationId)
            yield {
              type: "done",
              response: {
                content: content === undefined || content.length === 0 ? null : content,
                ...(toolCalls.length === 0 ? {} : { toolCalls }),
                ...(usage === undefined ? {} : { usage }),
                ...(served === undefined ? {} : { served }),
                ...(replay === undefined ? {} : { replay }),
              },
            }
          })()
        },
      }
      return llm
    },
  }
}

/** Partes del primer candidato de un frame; un frame sin candidato no aporta contenido. */
function candidateParts(payload: Record<string, unknown>): unknown {
  const candidates = payload.candidates
  if (!Array.isArray(candidates) || candidates.length === 0) return undefined
  const candidate = candidates[0]
  if (!isRecord(candidate) || !isRecord(candidate.content)) return undefined
  return candidate.content.parts
}

/** JSON de un cuerpo o de un chunk; el mensaje del error no cita el cuerpo. */
function parseJson(raw: string, message: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(message)
  }
}
