/**
 * Dialecto `anthropic-messages` de `llm-anthropic` (M4).
 *
 * Habla `POST /v1/messages` sobre `llm.transport`: mismo origen, credencial inyectada por el kernel,
 * timeout y abort del transporte, sin reintentos (D280). El string del modelo viaja exacto; el
 * dialecto no lo normaliza, así que una ruta apuntada a un proveedor compatible —el caso de la API
 * Anthropic de DeepSeek— funciona con el mismo código.
 *
 * El stream de Anthropic trae eventos con nombre y un `type` dentro del JSON; el dialecto se guía
 * por el segundo, así que un frame sin `event` —el error que algunos proveedores mandan sin
 * nombre— también falla cerrado. Los bloques de razonamiento no se leen ni se reenvían (P54).
 */
import {
  HarnessError,
  type Llm,
  type LlmDialect,
  type LlmRequest,
  type LlmStreamEvent,
  type ToolCall,
} from "@rorqual/harness"
import {
  endpointUrl,
  failStatus,
  readJsonBody,
  requestHeaders,
  requireTransport,
} from "./transport.ts"
import {
  ANTHROPIC_MESSAGES,
  anthropicBody,
  fromAnthropicPayload,
  isRecord,
  lacksEndpoint,
  lacksMessagesTools,
  mergeUsageParts,
  providerError,
  readUsageParts,
  usageFromParts,
  type UsageParts,
  type WireContext,
} from "./wire.ts"

/** Opciones que el despliegue pasa al dialecto; no son identidad del modelo. */
export interface AnthropicDialectOptions {
  readonly temperature?: number
  readonly params?: Readonly<Record<string, unknown>>
  readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
}

/** Dialecto de Anthropic Messages. */
export function anthropicMessagesDialect(options: AnthropicDialectOptions = {}): LlmDialect {
  return {
    id: ANTHROPIC_MESSAGES,
    create(context) {
      const transport = requireTransport(context.transport, context.route)
      const params = {
        ...context.info.params,
        ...context.route.defaults?.params,
        ...options.params,
      }
      const wire: WireContext = {
        model: context.ref.model,
        params,
        ...(context.info.maxOutput === undefined ? {} : { maxOutput: context.info.maxOutput }),
      }
      const body = (request: LlmRequest, stream: boolean): string =>
        JSON.stringify(
          anthropicBody({
            request,
            context: wire,
            ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
            stream,
          }),
        )

      const assertUsable = (request: LlmRequest): void => {
        if (lacksEndpoint(context.info, "messages")) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not offer the "messages" endpoint`,
          )
        }
        if (
          (request.tools.length > 0 || request.webSearch !== undefined) &&
          lacksMessagesTools(context.info)
        ) {
          throw new HarnessError(
            "dialect_unsupported",
            `model "${context.ref.model}" does not support tools on dialect "${ANTHROPIC_MESSAGES}"`,
          )
        }
      }

      const send = async (request: LlmRequest, stream: boolean) => {
        assertUsable(request)
        return await transport.send({
          route: context.route,
          url: endpointUrl(context.route, "v1/messages"),
          headers: requestHeaders(stream),
          body: body(request, stream),
          framing: stream ? "sse" : "json",
          model: context.ref,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        })
      }

      const supportsWebSearch = !lacksEndpoint(context.info, "messages") &&
        !lacksMessagesTools(context.info) &&
        context.info.supportsTools !== false &&
        isOfficialAnthropicOrigin(context.route.baseUrl)
      const llm: Llm = {
        model: { name: context.ref.model },
        ...(supportsWebSearch ? { capabilities: { webSearch: true } } : {}),
        async complete(request) {
          const response = await send(request, false)
          const raw = await readJsonBody(response)
          if (response.status < 200 || response.status >= 300) {
            failStatus(response, raw, options.onResponseError)
          }
          return fromAnthropicPayload(parseJson(raw))
        },
        stream(request) {
          return (async function* (): AsyncGenerator<LlmStreamEvent> {
            const response = await send(request, true)
            if (response.status < 200 || response.status >= 300) {
              // El framing SSE no entrega el cuerpo de un error como frames; se informa el estado.
              failStatus(response, "", options.onResponseError)
            }
            let content = ""
            let usage: UsageParts | undefined
            let generationId: string | undefined
            let refused = false
            const blocks = new Map<number, ToolBlock>()
            for await (const frame of response.frames()) {
              const data = frame.data.trim()
              if (data === "" || data === "[DONE]") continue
              const payload = parseJson(data)
              if (!isRecord(payload)) throw new Error("LLM stream chunk was not a JSON object")
              // Un error puede llegar con `type: "error"` o como frame suelto sin tipo.
              if (payload.type === "error" || isRecord(payload.error)) {
                throw new Error(providerError(payload.error))
              }
              switch (payload.type) {
                case "message_start": {
                  const message = isRecord(payload.message) ? payload.message : undefined
                  if (message !== undefined) {
                    if (typeof message.id === "string") generationId = message.id
                    usage = mergeUsageParts(usage, readUsageParts(message))
                  }
                  break
                }
                case "content_block_start": {
                  const block = isRecord(payload.content_block) ? payload.content_block : undefined
                  const index = indexOf(payload, blocks.size)
                  if (
                    block !== undefined && block.type === "tool_use" &&
                    typeof block.id === "string" && typeof block.name === "string"
                  ) {
                    blocks.set(index, { id: block.id, name: block.name, json: "" })
                  }
                  break
                }
                case "content_block_delta": {
                  const delta = isRecord(payload.delta) ? payload.delta : undefined
                  if (delta === undefined) break
                  if (delta.type === "text_delta" && typeof delta.text === "string") {
                    if (delta.text.length > 0) {
                      content += delta.text
                      yield { type: "content", text: delta.text }
                    }
                    break
                  }
                  if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
                    const block = blocks.get(indexOf(payload, -1))
                    if (block !== undefined) block.json += delta.partial_json
                  }
                  // `thinking_delta` y `signature_delta` quedan fuera de v1 (P54).
                  break
                }
                case "message_delta": {
                  usage = mergeUsageParts(usage, readUsageParts(payload))
                  const delta = isRecord(payload.delta) ? payload.delta : undefined
                  if (delta !== undefined && delta.stop_reason === "refusal") refused = true
                  break
                }
                  // `content_block_stop`, `message_stop` y `ping` no aportan nada al contrato.
              }
            }
            if (refused) throw new Error("LLM refused the request")
            const toolCalls = finishToolBlocks(blocks)
            const merged = usageFromParts(usage)
            yield {
              type: "done",
              response: {
                content: content.length > 0 ? content : null,
                ...(toolCalls.length > 0 ? { toolCalls } : {}),
                ...(merged === undefined ? {} : { usage: merged }),
                ...(generationId === undefined ? {} : { served: { generationId } }),
              },
            }
          })()
        },
      }
      return llm
    },
  }
}

/** Bloque `tool_use` en construcción: la API reparte el JSON de `input` por deltas. */
interface ToolBlock {
  readonly id: string
  readonly name: string
  json: string
}

/** Índice del bloque que anuncia el frame; `fallback` cuando no viene. */
function indexOf(payload: Record<string, unknown>, fallback: number): number {
  return typeof payload.index === "number" ? payload.index : fallback
}

/** Cierra los bloques `tool_use` parseando su JSON acumulado; vacío es `{}`. */
function finishToolBlocks(blocks: ReadonlyMap<number, ToolBlock>): readonly ToolCall[] {
  return [...blocks.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, block]) => ({
      id: block.id,
      name: block.name,
      input: parseToolInput(block),
    }))
}

/** JSON del `input` acumulado; un fragmento inválido es un defecto del proveedor. */
function parseToolInput(block: ToolBlock): unknown {
  const raw = block.json.trim()
  if (raw === "") return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`LLM tool call ${block.id} had invalid JSON arguments`)
  }
}

/** JSON del cuerpo o de un chunk; el mensaje del error no cita el cuerpo. */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error("LLM response was not valid JSON")
  }
}

function isOfficialAnthropicOrigin(baseUrl: string | undefined): boolean {
  if (typeof baseUrl !== "string" || baseUrl.trim().length === 0) return false
  try {
    return new URL(baseUrl).origin === "https://api.anthropic.com"
  } catch {
    return false
  }
}
