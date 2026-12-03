/**
 * Subconjunto de ACP v1 que habla Rorqual (M21).
 *
 * ACP (Agent Client Protocol) es el contrato con el que un editor arranca un agente como proceso
 * hijo y conversa por JSON-RPC sobre `stdin`/`stdout`. El esquema completo declara más de doscientas
 * definiciones; aquí están solo las del subconjunto de [`modo-acp.md`](../../../dev-docs/modo-acp.md),
 * congeladas contra v1 estable y sin extensiones `unstable`.
 *
 * Los nombres y la forma de los campos son **del protocolo, no del harness**: `sessionId`, `cwd`,
 * `stopReason`, `sessionUpdate`, `toolCallId`, `kind`, `status`. Un renombre aquí rompe la
 * interoperabilidad con el editor, no una costura interna.
 */

/** Versión de ACP que este servidor habla. Es la única que negocia. */
export const ACP_PROTOCOL_VERSION = 1

/**
 * Códigos de error de ACP v1.
 *
 * Los cuatro primeros son de JSON-RPC; los de ACP tienen su propio rango y significan algo exacto
 * para el cliente: `-32000` pide autenticación, `-32002` dice que la sesión no existe y `-32800`
 * marca una petición cancelada.
 */
export const ACP_AUTH_REQUIRED = -32000
export const ACP_RESOURCE_NOT_FOUND = -32002
export const ACP_REQUEST_CANCELLED = -32800
/** Los códigos de JSON-RPC se repiten aquí para que el subconjunto se lea entero. */
export const JSON_RPC_PARSE_ERROR = -32700
export const JSON_RPC_INVALID_REQUEST = -32600
export const JSON_RPC_METHOD_NOT_FOUND = -32601
export const JSON_RPC_INVALID_PARAMS = -32602
export const JSON_RPC_INTERNAL_ERROR = -32603

/** Identificador de petición JSON-RPC; el protocolo admite número o cadena. */
export type AcpRequestId = number | string

/** Nombre y versión de una implementación, para `agentInfo` y `clientInfo`. */
export interface Implementation {
  readonly name: string
  readonly version: string
}

/** Capacidades que el agente anuncia en `initialize`. */
export interface AgentCapabilities {
  /**
   * Reenvío del historial al cargar una sesión. `false` en v1: `session/resume` existe y no
   * reenvía nada; `session/load` queda para M21.6.
   */
  readonly loadSession?: boolean
  readonly promptCapabilities?: PromptCapabilities
  /** MCP por sesión: `false` en v1 (§4.2 del plan). */
  readonly mcpCapabilities?: McpCapabilities
  readonly sessionCapabilities?: SessionCapabilities
}

/** Qué bloques de contenido acepta el prompt. */
export interface PromptCapabilities {
  readonly image?: boolean
  readonly audio?: boolean
  /** Recursos embebidos (`resource`), además del `resource_link` obligatorio de la base. */
  readonly embeddedContext?: boolean
}

export interface McpCapabilities {
  readonly http?: boolean
  readonly sse?: boolean
}

/**
 * Capacidades de sesión.
 *
 * La **presencia** de la clave es «soportado» y su valor es un objeto vacío; la ausencia es «no
 * soportado». Nunca se envía `true` ni `false` aquí, y `fork` no existe en ACP v1.
 */
export interface SessionCapabilities {
  readonly close?: Record<string, never>
  readonly list?: Record<string, never>
  readonly resume?: Record<string, never>
  readonly delete?: Record<string, never>
  readonly additionalDirectories?: Record<string, never>
  readonly systemPrompt?: Record<string, never>
}

export interface InitializeRequest {
  readonly protocolVersion: number
  readonly clientCapabilities?: unknown
  readonly clientInfo?: Implementation | null
}

export interface InitializeResponse {
  readonly protocolVersion: number
  readonly agentCapabilities: AgentCapabilities
  readonly agentInfo?: Implementation | null
  readonly authMethods: readonly AuthMethod[]
}

/** Método de autenticación anunciado. No se anuncia ninguno: el proceso es del editor. */
export interface AuthMethod {
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** Trozo de un mensaje del usuario, al reenviar el historial (`session/load`). */
export interface UserMessageChunk {
  readonly sessionUpdate: "user_message_chunk"
  readonly messageId?: string | null
  readonly content: ContentBlock
}

/** Bloque de contenido de un prompt. */
export type ContentBlock =
  | { readonly type: "text"; readonly text: string }
  | {
    readonly type: "resource_link"
    readonly uri: string
    readonly name: string
    readonly mimeType?: string | null
    readonly title?: string | null
    readonly description?: string | null
    readonly size?: number | null
  }
  | { readonly type: "resource"; readonly resource: EmbeddedResource }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string }
  | { readonly type: "audio"; readonly data: string; readonly mimeType: string }

/** Contenido de un recurso embebido en el prompt. */
export interface EmbeddedResource {
  readonly uri: string
  readonly mimeType?: string | null
  readonly text?: string
  readonly blob?: string
}

/** Servidor MCP que el cliente pide montar. Se rechaza en v1 si llega no vacío. */
export interface McpServer {
  readonly type?: string
  readonly name: string
  readonly command?: string
  readonly args?: readonly string[]
  readonly url?: string
  readonly headers?: readonly { readonly name: string; readonly value: string }[]
  readonly env?: readonly { readonly name: string; readonly value: string }[]
}

/** Instrucciones de sistema que el cliente puede aportar. Se rechazan en v1. */
export interface SystemPrompt {
  readonly mode: string
  readonly content: readonly ContentBlock[]
}

export interface NewSessionRequest {
  readonly cwd: string
  readonly mcpServers?: readonly McpServer[]
  readonly additionalDirectories?: readonly string[]
  readonly systemPrompt?: SystemPrompt | null
}

export interface NewSessionResponse {
  readonly sessionId: string
}

/**
 * Parámetros de `session/load`.
 *
 * Es `session/resume` más la obligación de **reenviar** la conversación: el cliente reconstruye el
 * hilo con las actualizaciones que llegan antes de la respuesta.
 */
export interface LoadSessionRequest extends ResumeSessionRequest {}

export interface ResumeSessionRequest {
  readonly sessionId: string
  readonly cwd: string
  readonly mcpServers?: readonly McpServer[]
  readonly additionalDirectories?: readonly string[]
  readonly systemPrompt?: SystemPrompt | null
}

export interface ListSessionsRequest {
  readonly cwd?: string | null
  readonly cursor?: string | null
}

/** Sesión tal como la lista `session/list`. */
export interface AcpSessionInfo {
  readonly sessionId: string
  readonly cwd: string
  readonly title?: string | null
  /** Marca de modificación, ISO-8601. `createdAt` es lo único que el store conoce. */
  readonly updatedAt?: string | null
}

export interface ListSessionsResponse {
  readonly sessions: readonly AcpSessionInfo[]
  readonly nextCursor?: string | null
}

export interface PromptRequest {
  readonly sessionId: string
  readonly prompt: readonly ContentBlock[]
}

/**
 * Por qué terminó el turno.
 *
 * Rorqual solo produce `end_turn` y `cancelled`: no hay presupuesto de tokens por turno
 * (`max_tokens`), ni de peticiones (`max_turn_requests`), ni rechazo del modelo (`refusal`).
 */
export type StopReason = "end_turn" | "max_tokens" | "max_turn_requests" | "refusal" | "cancelled"

export interface PromptResponse {
  readonly stopReason: StopReason
}

export interface CancelNotification {
  readonly sessionId: string
}

/** Notificación con la que el cliente cancela una petición concreta por su id. */
export interface CancelRequestNotification {
  readonly requestId: AcpRequestId
}

export interface CloseSessionRequest {
  readonly sessionId: string
}

export interface DeleteSessionRequest {
  readonly sessionId: string
}

/** Petición de permiso al cliente para una llamada de tool. */
export interface RequestPermissionRequest {
  readonly sessionId: string
  /** Datos de la llamada; basta `toolCallId` para correlacionar. */
  readonly toolCall: ToolCallUpdate
  readonly options: readonly PermissionOption[]
}

/**
 * Clase de la opción, que el agente interpreta y el cliente solo pinta.
 *
 * Rorqual mapea las cuatro a su decisión y ámbito: `allow_once` → `allowed`/`once`,
 * `allow_always` → `allowed`/`workspace`, y sus dos simétricas de rechazo.
 */
export type PermissionOptionKind = "allow_once" | "allow_always" | "reject_once" | "reject_always"

export interface PermissionOption {
  readonly optionId: string
  readonly name: string
  readonly kind: PermissionOptionKind
}

/** Decisión del cliente: eligió una opción o canceló el turno. */
export type RequestPermissionOutcome =
  | { readonly outcome: "cancelled" }
  | { readonly outcome: "selected"; readonly optionId: string }

export interface RequestPermissionResponse {
  readonly outcome: RequestPermissionOutcome
}

/** Notificación `session/update`: un cambio de la sesión, ya sea contenido o ciclo de vida. */
export interface SessionNotification {
  readonly sessionId: string
  readonly update: SessionUpdate
}

/**
 * Actualizaciones que este servidor emite.
 *
 * Son las del subconjunto: contenido del modelo, ciclo de una tool y uso de contexto. `plan`,
 * `modes`, `config_option_update`, `available_commands_update` y las de compactación existen en el
 * esquema y no se emiten porque no se anuncian.
 */
export type SessionUpdate =
  | UserMessageChunk
  | AgentMessageChunk
  | AgentThoughtChunk
  | ToolCall
  | ToolCallUpdate
  | UsageUpdate

/** Trozo del mensaje del modelo. */
export interface AgentMessageChunk {
  readonly sessionUpdate: "agent_message_chunk"
  readonly messageId?: string | null
  readonly content: ContentBlock
}

/** Trozo de razonamiento del modelo. Rorqual no separa razonamiento: no se emite. */
export interface AgentThoughtChunk {
  readonly sessionUpdate: "agent_thought_chunk"
  readonly messageId?: string | null
  readonly content: ContentBlock
}

/** Categoría de presentación de una tool. */
export type ToolKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other"

/** Estado de una llamada de tool. */
export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed"

/** Contenido que produce una tool: texto, un diff o una terminal. */
export type ToolCallContent =
  | { readonly type: "content"; readonly content: ContentBlock }
  | {
    readonly type: "diff"
    readonly path: string
    readonly oldText?: string | null
    readonly newText: string
  }
  | { readonly type: "terminal"; readonly terminalId: string }

/** Fichero que toca una llamada de tool, para que el cliente siga al agente. */
export interface ToolCallLocation {
  readonly path: string
  readonly line?: number | null
}

/** Apertura de una llamada de tool. */
export interface ToolCall {
  readonly sessionUpdate: "tool_call"
  readonly toolCallId: string
  readonly title: string
  readonly name?: string | null
  readonly kind?: ToolKind
  readonly status?: ToolCallStatus
  readonly content?: readonly ToolCallContent[]
  readonly locations?: readonly ToolCallLocation[]
  readonly rawInput?: unknown
  readonly rawOutput?: unknown
}

/**
 * Modificación de una llamada de tool.
 *
 * Todo salvo `toolCallId` es opcional: se envían solo los campos que cambian. Omitir un campo deja
 * el valor anterior, así que un `status` final no puede «volver a pending».
 */
export interface ToolCallUpdate {
  readonly sessionUpdate?: "tool_call_update"
  readonly toolCallId: string
  readonly title?: string | null
  readonly name?: string | null
  readonly kind?: ToolKind
  readonly status?: ToolCallStatus | null
  readonly content?: readonly ToolCallContent[] | null
  readonly locations?: readonly ToolCallLocation[] | null
  readonly rawInput?: unknown
  readonly rawOutput?: unknown
}

/**
 * Uso del contexto.
 *
 * `size` es la ventana del modelo, y Rorqual no la conoce si el despliegue no la declara: sin ella
 * la actualización no se emite, porque un `used` sin denominador no dice nada.
 */
export interface UsageUpdate {
  readonly sessionUpdate: "usage_update"
  readonly used: number
  readonly size: number
}
