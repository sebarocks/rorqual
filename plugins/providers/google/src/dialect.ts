/**
 * Dialectos de `llm-google` (M4, D302).
 *
 * `google-interactions` habla `POST /v1/interactions` sobre `llm.transport`: mismo origen,
 * credencial inyectada por el kernel en `x-goog-api-key`, timeout y abort del transporte, sin
 * reintentos (D280). El id del modelo ya no viaja en la ruta: va en el cuerpo, junto a la historia
 * completa en `input` y `store: false`, porque el transcript es del harness.
 *
 * El paquete registra además un dialecto **retirado** con el id viejo. No habla ninguna API: existe
 * para que una `providers.json` que todavía diga `google-generate-content` falle con un mensaje
 * accionable en vez de con «dialecto no registrado».
 */
import {
  HarnessError,
  type Llm,
  type LlmDialect,
  type LlmRequest,
  type LlmStreamEvent,
} from "@rorqual/harness"
import {
  failStatus,
  interactionsUrl,
  normalizeGoogleModel,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"
import {
  fromGoogleInteraction,
  GOOGLE_GENERATE_CONTENT,
  GOOGLE_INTERACTIONS,
  googleInteractionsBody,
  GoogleInteractionStream,
  type GoogleWireContext,
  isRecord,
} from "./wire.ts"

/** Opciones que el despliegue pasa al dialecto; no son identidad del modelo. */
export interface GoogleDialectOptions {
  /** Parámetros de `generation_config` declarados por el despliegue (`thinking_level`, …). */
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/**
 * Dialecto de Google Interactions.
 *
 * `complete` usa `json` y el stream pide `stream: true` sobre el **mismo** endpoint: los frames son
 * eventos con nombre (`interaction.created`, `step.start`, `step.delta`, `interaction.completed`) y
 * el cierre lo marca `interaction.completed`. El cuerpo no se valida antes de salir: la API no
 * declara una capacidad de tools por modelo que el catálogo pueda negar, y un modelo inexistente
 * falla con su estado HTTP.
 */
export function googleInteractionsDialect(
  options: GoogleDialectOptions = {},
): LlmDialect {
  return {
    id: GOOGLE_INTERACTIONS,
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
      const body = (request: LlmRequest, stream: boolean): string =>
        JSON.stringify(googleInteractionsBody({ request, context: wire, stream }))

      const send = async (request: LlmRequest, stream: boolean) =>
        await transport.send({
          route: context.route,
          url: interactionsUrl(context.route),
          headers: requestHeaders(stream),
          body: body(request, stream),
          framing: stream ? "sse" : "json",
          model: context.ref,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        })

      const supportsWebSearch = context.info.supportsTools !== false &&
        isOfficialGoogleOrigin(context.route.baseUrl)
      const llm: Llm = {
        model: { name: model },
        ...(supportsWebSearch ? { capabilities: { webSearch: true } } : {}),
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromGoogleInteraction(parseJson(raw, "LLM response was not valid JSON"), model)
        },
        stream(request) {
          return (async function* (): AsyncGenerator<LlmStreamEvent> {
            const response = await send(request, true)
            if (response.status < 200 || response.status >= 300) {
              // El framing SSE no entrega el cuerpo de un error como frames; se informa el estado.
              failStatus(response, "", options.onResponseError)
            }
            const accumulator = new GoogleInteractionStream(model)
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "" || data === "[DONE]") continue
              const payload = parseJson(data, "LLM stream chunk was not valid JSON")
              if (!isRecord(payload)) throw new Error("LLM stream chunk was not an object")
              // Un `error` puede llegar con estado 200; su cuerpo va al log del host, no al run.
              if (payload.event_type === "error" || isRecord(payload.error)) {
                options.onResponseError?.({
                  status: response.status,
                  body: JSON.stringify(payload),
                })
              }
              const text = accumulator.accept(payload, frame.event)
              if (text !== undefined) yield { type: "content", text }
            }
            yield { type: "done", response: accumulator.finish() }
          })()
        },
      }
      return llm
    },
  }
}

/**
 * Dialecto retirado: GenerateContent ya no se implementa.
 *
 * Falla al crear el `Llm` —es decir, al resolver una ruta vieja— y no al cargar el archivo, porque
 * el plugin no intercepta la lectura de `providers.json`. El mensaje dice qué cambiar.
 */
export function retiredGenerateContentDialect(): LlmDialect {
  return {
    id: GOOGLE_GENERATE_CONTENT,
    create(context) {
      throw new HarnessError(
        "dialect_unsupported",
        `dialect "${GOOGLE_GENERATE_CONTENT}" was removed: Google AI migrated to the Interactions ` +
          `API. Delete "dialect" from route "${context.route.id}" in providers.json (the "google" ` +
          `template now uses "${GOOGLE_INTERACTIONS}") and open the session again.`,
      )
    },
  }
}

/** JSON de un cuerpo o de un chunk; el mensaje del error no cita el cuerpo. */
function parseJson(raw: string, message: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(message)
  }
}

function isOfficialGoogleOrigin(baseUrl: string | undefined): boolean {
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) return false
  try {
    return new URL(baseUrl).origin === "https://generativelanguage.googleapis.com"
  } catch {
    return false
  }
}
