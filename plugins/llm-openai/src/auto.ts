/**
 * Dialecto `openai-auto` de `llm-openai` (M1a, M1b).
 *
 * La ruta no obliga a elegir protocolo: este dialecto compone chat y responses y decide por
 * petición. La regla es la del documento (§6.1): chat por defecto; responses cuando el modelo no
 * ofrece chat o cuando la petición lleva tools y el modelo no las soporta en chat. Un `--dialect`
 * explícito no pasa por aquí: el kernel resuelve el dialecto concreto.
 */
import type { Llm, LlmDialect, LlmRequest } from "@rorqual/harness"
import { lacksChatTools } from "./wire.ts"
import { openAiChatDialect, type OpenAiDialectOptions } from "./chat.ts"
import { openAiResponsesDialect, type OpenAiResponsesOptions } from "./responses.ts"

/** Id del dialecto compuesto; las rutas de M1a lo declaran como su dialecto por defecto. */
export const OPENAI_AUTO = "openai-auto"

/** Compone los dos protocolos bajo un solo dialecto. */
export function openAiAutoDialect(
  options: OpenAiDialectOptions & OpenAiResponsesOptions = {},
): LlmDialect {
  const chat = openAiChatDialect(options)
  const responses = openAiResponsesDialect(options)
  return {
    id: OPENAI_AUTO,
    create(context) {
      const chatLlm = chat.create(context)
      const responsesLlm = responses.create(context)
      const endpoints = context.info.endpoints
      const choose = (request: LlmRequest): Llm => {
        if (endpoints !== undefined && !endpoints.includes("chat")) return responsesLlm
        if (endpoints !== undefined && !endpoints.includes("responses")) return chatLlm
        if (request.tools.length > 0 && lacksChatTools(context.info)) return responsesLlm
        return chatLlm
      }
      return {
        model: { name: context.ref.model },
        complete: (request) => choose(request).complete(request),
        stream: (request) => {
          const chosen = choose(request)
          if (chosen.stream === undefined) {
            throw new Error(`dialect of model "${context.ref.model}" does not support streaming`)
          }
          return chosen.stream(request)
        },
      }
    },
  }
}
