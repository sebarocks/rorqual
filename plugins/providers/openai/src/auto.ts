/**
 * Dialecto `openai-auto` de `llm-openai` (M1a, M1b, M1c).
 *
 * La ruta no obliga a elegir protocolo: este dialecto compone chat y responses y decide por
 * petición. La regla es la del documento (§6.1): Responses primero —items, continuidad del
 * razonamiento cifrado y function tools junto a `reasoning_effort`— y Chat Completions cuando la
 * ruta o el modelo no hablan Responses, que es el único camino de un gateway compatible. La ruta
 * puede ofrecer menos que el modelo, nunca más. Un `--dialect` explícito no pasa por aquí: el
 * kernel resuelve el dialecto concreto.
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
      const endpoints = usableEndpoints(context.info.endpoints, context.route.endpoints)
      const choose = (request: LlmRequest): Llm => {
        // Sin endpoints conocidos la ruta es un compatible: chat es lo único que se le supone.
        if (endpoints === undefined) {
          return request.tools.length > 0 && lacksChatTools(context.info) ? responsesLlm : chatLlm
        }
        // Responses primero: es el camino que acepta tools con razonamiento y conserva el sobre.
        if (endpoints.includes("responses")) return responsesLlm
        return chatLlm
      }
      const defaultLlm = endpoints !== undefined && endpoints.includes("responses")
        ? responsesLlm
        : chatLlm
      return {
        model: { name: context.ref.model },
        ...(defaultLlm.capabilities === undefined ? {} : { capabilities: defaultLlm.capabilities }),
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

/**
 * Lo que hablan la ruta y el modelo a la vez.
 *
 * La ruta declara su techo —un gateway compatible solo habla chat— y el modelo declara lo suyo;
 * ausente uno de los dos, manda el otro. Un modelo puede ofrecer menos que la ruta, nunca más.
 */
function usableEndpoints(
  declared: readonly string[] | undefined,
  spoken: readonly string[] | undefined,
): readonly string[] | undefined {
  if (declared === undefined) return spoken
  if (spoken === undefined) return declared
  return declared.filter((endpoint) => spoken.includes(endpoint))
}
