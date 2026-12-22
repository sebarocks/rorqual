/**
 * Proyección entre el transcript de Rorqual y el cable de ACP (M21).
 *
 * Todo lo de este módulo es **puro**: recibe un mensaje o un bloque de contenido y devuelve el
 * objeto del protocolo, sin tocar servicios ni el bus. Ahí está la mayor parte del trabajo de ACP y
 * es lo que se prueba con mensajes fabricados.
 *
 * Las reglas que no son obvias:
 *
 * - El mensaje `assistant` **no** se proyecta como contenido: con `run.delta` emitiendo
 *   `agent_message_chunk`, volver a mandarlo duplicaría el texto (invariante 7 del plan). De él solo
 *   salen las llamadas de tool.
 * - Los mensajes `system` —parches del prompt— no se proyectan: ACP solo conoce `user`, `assistant`
 *   y `tool`.
 * - El resultado de una tool es una cadena en el transcript, así que el `diff` se reconstruye
 *   leyéndola, igual que hace la presentación del REPL ([`tool-view.ts`](../tool-view.ts#L1)). Si no
 *   se entiende, se entrega como texto: la vista nunca inventa un diff.
 */
import { stringifyResult } from "../result.ts"
import type { Message, TokenUsage, ToolCall as HarnessToolCall } from "../contracts.ts"
import { JSON_RPC_INVALID_PARAMS } from "./protocol.ts"
import { AcpError } from "./connection.ts"
import type {
  ContentBlock,
  SessionUpdate,
  ToolCall,
  ToolCallContent,
  ToolCallUpdate,
  ToolKind,
} from "./protocol.ts"

/** Tope de texto de una tool en un frame; por encima se recorta con un aviso. */
export const MAX_TOOL_TEXT_BYTES = 64 * 1024

/** Tope de cada lado de un diff; por encima se entrega un resumen en vez del diff. */
export const MAX_DIFF_BYTES = 256 * 1024

/**
 * Aplana el prompt del cliente a un texto.
 *
 * Es lo que ve el modelo, así que la forma importa: el texto va tal cual, un `resource_link` queda
 * como referencia entre corchetes —el modelo puede abrirlo con sus propias tools— y un recurso
 * embebido aporta su contenido. Un bloque que este servidor no anuncia (`image`, `audio`) o uno que
 * no entiende **no se descarta en silencio**: se rechaza con `-32602`, porque un prompt mutilado
 * produce una respuesta que nadie puede explicar.
 */
export function promptText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (typeof block !== "object" || block === null || Array.isArray(block)) {
      throw new AcpError(JSON_RPC_INVALID_PARAMS, "prompt content blocks must be objects")
    }
    switch (block.type) {
      case "text":
        parts.push(block.text)
        break
      case "resource_link":
        parts.push(`[resource_link name=${block.name} uri=${block.uri}]`)
        break
      case "resource":
        parts.push(embeddedText(block.resource))
        break
      case "image":
      case "audio":
        throw new AcpError(
          JSON_RPC_INVALID_PARAMS,
          `Unsupported prompt content: ${block.type}. This agent accepts text, resource_link and resource.`,
        )
      default:
        throw new AcpError(JSON_RPC_INVALID_PARAMS, "Unsupported prompt content block")
    }
  }
  return parts.join("\n").trim()
}

/** Texto de un recurso embebido; un binario se nombra en vez de volcarse en base64. */
function embeddedText(
  resource: { readonly uri: string; readonly text?: string; readonly mimeType?: string | null },
): string {
  if (typeof resource.text === "string") return resource.text
  const mime = resource.mimeType ?? "application/octet-stream"
  return `[resource uri=${resource.uri} mimeType=${mime} binary omitted]`
}

/**
 * Categoría de presentación de una tool.
 *
 * Es una tabla por nombre y no una heurística: el editor elige icono y tratamiento con ella, y una
 * tool nueva sin entrada se presenta como `other`, que es lo que el protocolo define por defecto.
 */
const TOOL_KINDS: Readonly<Record<string, ToolKind>> = {
  read_file: "read",
  list_dir: "search",
  write_file: "edit",
  edit_file: "edit",
  run_command: "execute",
  http_fetch: "fetch",
  web_search: "search",
}

export function toolKindOf(name: string): ToolKind {
  return TOOL_KINDS[name] ?? "other"
}

/** Apertura de una llamada de tool a partir de la que pidió el modelo. */
export function toolCallFor(call: HarnessToolCall): ToolCall {
  const target = targetOf(call.input)
  const kind = toolKindOf(call.name)
  const location = locationOf(call.input)
  return {
    sessionUpdate: "tool_call",
    toolCallId: call.id,
    title: target === undefined ? call.name : `${call.name} ${target}`,
    name: call.name,
    kind,
    // La tool arranca en cuanto llega: el loop apunta el mensaje `assistant` antes de ejecutarla.
    status: "in_progress",
    ...(call.input === undefined ? {} : { rawInput: call.input }),
    ...(location === undefined ? {} : { locations: [location] }),
  }
}

/**
 * Cierre de una llamada de tool a partir del mensaje `role: "tool"`.
 *
 * `failed` se reconoce por la forma del resultado: el loop apunta un error de tool como un JSON de
 * una sola clave `error`, así que no hay un campo de estado que leer.
 */
export function toolCallUpdateFor(
  message: Message,
  call: HarnessToolCall | undefined,
): ToolCallUpdate {
  const toolCallId = message.toolCallId ?? call?.id ?? ""
  // El mensaje al modelo puede ser la proyección compacta; el metadato de UI conserva el diff
  // (D257). Sin metadato —una sesión vieja— se cae al contenido, que es lo que había antes.
  const payload = message.toolResult === undefined
    ? message.content
    : stringifyResult(message.toolResult)
  const failure = failureOf(message.content)
  const content = failure === undefined ? contentOf(payload, call) : [textContent(failure)]
  return {
    sessionUpdate: "tool_call_update",
    toolCallId,
    status: failure === undefined ? "completed" : "failed",
    content,
    ...(payload.length === 0 ? {} : { rawOutput: payload }),
  }
}

/** Contenido que entrega una tool: un diff cuando se entiende, texto en cualquier otro caso. */
function contentOf(text: string, call: HarnessToolCall | undefined): readonly ToolCallContent[] {
  const diff = diffOf(text, call)
  if (diff !== undefined) return [diff]
  return [textContent(capText(text))]
}

/**
 * Diff de una escritura, si el resultado lo declara.
 *
 * `write_file` y `edit_file` devuelven `operation`, `bytes`, `before` y `after` en el contenido del
 * mensaje `tool`. Se exige `after`: sin el texto nuevo no hay diff que mostrar y se cae al texto.
 */
function diffOf(text: string, call: HarnessToolCall | undefined): ToolCallContent | undefined {
  const path = call === undefined ? undefined : pathOf(call.input)
  if (path === undefined) return undefined
  const parsed = parseObject(text)
  if (parsed === undefined) return undefined
  const after = parsed.after
  if (typeof after !== "string") return undefined
  const before = parsed.before
  if (before !== undefined && before !== null && typeof before !== "string") return undefined
  if (
    exceeds(after, MAX_DIFF_BYTES) ||
    (typeof before === "string" && exceeds(before, MAX_DIFF_BYTES))
  ) {
    return textContent(
      `Diff omitted: ${path} exceeds ${MAX_DIFF_BYTES} bytes per side. ` +
        `${typeof before === "string" ? before.length : 0} → ${after.length} characters.`,
    )
  }
  return {
    type: "diff",
    path,
    ...(typeof before === "string" ? { oldText: before } : {}),
    newText: after,
  }
}

/** Un error de tool es un JSON de una sola clave; uno grande no se intenta leer. */
function failureOf(text: string): string | undefined {
  if (text.length > 4096) return undefined
  const parsed = parseObject(text)
  if (parsed === undefined) return undefined
  const keys = Object.keys(parsed)
  if (keys.length !== 1 || keys[0] !== "error") return undefined
  const error = parsed.error
  return typeof error === "string" ? error : undefined
}

function textContent(text: string): ToolCallContent {
  return { type: "content", content: { type: "text", text } }
}

function parseObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined
  try {
    const value = JSON.parse(trimmed)
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

function exceeds(text: string, limit: number): boolean {
  if (text.length <= limit) return false
  return new TextEncoder().encode(text).byteLength > limit
}

/** Recorta el texto a un presupuesto de bytes sin partir un carácter. */
function capText(text: string): string {
  if (!exceeds(text, MAX_TOOL_TEXT_BYTES)) return text
  const encoder = new TextEncoder()
  let end = Math.min(text.length, MAX_TOOL_TEXT_BYTES)
  while (end > 0 && encoder.encode(text.slice(0, end)).byteLength > MAX_TOOL_TEXT_BYTES) end -= 1
  return `${text.slice(0, end)}\n… ${text.length - end} characters omitted`
}

/** Ruta que declara el input de una tool, si la declara. */
function pathOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined
  const path = (input as Record<string, unknown>).path
  return typeof path === "string" && path.length > 0 ? path : undefined
}

/** Ubicación que el cliente puede seguir: solo cuando la tool declara una ruta. */
function locationOf(input: unknown): { readonly path: string } | undefined {
  const path = pathOf(input)
  return path === undefined ? undefined : { path }
}

/**
 * Objetivo legible de una llamada: la ruta o el comando, recortado.
 *
 * El `title` de ACP es texto que el editor pinta tal cual, así que se acota: un `run_command` con
 * una línea enorme no puede quedarse con toda la cabecera.
 */
function targetOf(input: unknown): string | undefined {
  const path = pathOf(input)
  if (path !== undefined) return shorten(path)
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined
  const command = (input as Record<string, unknown>).command
  if (typeof command === "string" && command.length > 0) return shorten(command)
  return undefined
}

function shorten(text: string): string {
  const max = 64
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/**
 * Reenvío del historial para `session/load` (M21.6).
 *
 * Recorre el transcript en orden y devuelve las actualizaciones equivalentes: el mensaje del usuario,
 * el del modelo, y el ciclo de cada tool —apertura cerrada más su resultado—. Las mismas reglas que
 * en vivo: los mensajes `system` no se proyectan y el resultado de una tool sale una sola vez.
 *
 * Una llamada histórica se anuncia ya `completed`: el editor reconstruye el hilo, no lo reproduce.
 */
export function historyUpdates(messages: readonly Message[]): readonly SessionUpdate[] {
  const updates: SessionUpdate[] = []
  const calls = new Map<string, HarnessToolCall>()
  for (const message of messages) {
    // El contexto durable —el bloque `<environment>` y cualquier plugin que use `prompt.context`—
    // viaja como mensaje `user` con `source`. Es contexto del modelo, no conversación del editor:
    // reenviarlo pinta etiquetas XML como si fueran lo que escribió la persona.
    if (message.source !== undefined) continue
    if (message.role === "user") {
      if (message.content.length > 0) {
        updates.push({
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: message.content },
        })
      }
      continue
    }
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) {
        calls.set(call.id, call)
        updates.push({ ...toolCallFor(call), status: "completed" })
      }
      if (message.content.length > 0) {
        updates.push({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: message.content },
        })
      }
      continue
    }
    if (message.role === "tool" && message.toolCallId !== undefined) {
      updates.push(toolCallUpdateFor(message, calls.get(message.toolCallId)))
    }
    // `system` es el prompt: no forma parte de la conversación del editor.
  }
  return updates
}

/**
 * `usage_update` del mensaje `assistant`, si hay con qué.
 *
 * `used` es la estimación del contexto y `size` la ventana del modelo: sin ventana no hay
 * porcentaje que mostrar y el protocolo no admite un `size` inventado, así que no se emite nada.
 */
export function usageUpdateFor(
  measurement: { readonly contextTokens: number; readonly limit?: number } | undefined,
  usage: TokenUsage | undefined,
):
  | { readonly sessionUpdate: "usage_update"; readonly used: number; readonly size: number }
  | undefined {
  if (measurement?.limit === undefined) return undefined
  const used = usage === undefined
    ? measurement.contextTokens
    : usage.total ?? usage.input + usage.output
  return { sessionUpdate: "usage_update", used, size: measurement.limit }
}
