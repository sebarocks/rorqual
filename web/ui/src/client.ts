/**
 * Capa headless de cliente HTTP, SSE y estado de sesión del harness (`@rorqual/webui/client`).
 *
 * Sin DOM ni acoplamiento a ningún framework o layout de chat: sirve para construir paneles,
 * dashboards, monitores de ejecución, IDEs web o clientes conversacionales sobre `rorqual serve`.
 */
import { ApiError as RawApiError, createApi as rawCreateApi } from "../lib/api.js"
import {
  formatApprovalDetails as rawFormatApprovalDetails,
  formatPlanDetails as rawFormatPlanDetails,
  MAX_DETAILS_CHARS as rawMaxDetailsChars,
  MAX_PLAN_CHARS as rawMaxPlanChars,
} from "../lib/approval.js"
import {
  MODE_TEXT as rawModeText,
  modeHelp as rawModeHelp,
  modeLabel as rawModeLabel,
} from "../lib/execution-modes.js"
import {
  acceptsModel as rawAcceptsModel,
  catalogModel as rawCatalogModel,
  filterModels as rawFilterModels,
  MODEL_CHOICE_KEY as rawModelChoiceKey,
  modelChoice as rawModelChoice,
  parseModelChoice as rawParseModelChoice,
  providerModels as rawProviderModels,
  resolveModelChoice as rawResolveModelChoice,
  serializeModelChoice as rawSerializeModelChoice,
} from "../lib/model-catalog.js"
import {
  initialRunState as rawInitialRunState,
  reduceRunState as rawReduceRunState,
  runStateFromStatus as rawRunStateFromStatus,
  withSequence as rawWithSequence,
} from "../lib/run-state.js"
import { createSessionController as rawCreateSessionController } from "../lib/session-stream.js"
import {
  readFrames as rawReadFrames,
  SseParser as RawSseParser,
  streamEvents as rawStreamEvents,
} from "../lib/sse.js"
import { reduceStreaming as rawReduceStreaming } from "../lib/streaming.js"

/** Opciones de error para `ApiError`. */
export interface ApiErrorOptions {
  readonly code?: string
  readonly status?: number
}

/** Tipo de error del cliente HTTP con código de dominio estable y estado HTTP. */
export interface ApiErrorInstance extends Error {
  readonly code: string
  readonly status: number
}

/** Constructor de `ApiError`. */
export interface ApiErrorConstructor {
  new (message: string, options?: ApiErrorOptions): ApiErrorInstance
  readonly prototype: ApiErrorInstance
}

/** Error de la API con el código estable del sobre `{ error: { code, message } }`. */
export const ApiError: ApiErrorConstructor = RawApiError as unknown as ApiErrorConstructor

/** Opciones de petición genérica en `ApiClient.request`. */
export interface ApiRequestInit {
  readonly method?: string
  readonly body?: unknown
  readonly signal?: AbortSignal
}

/** Referencia `{ provider, model }` de un modelo. */
export interface ModelChoice {
  readonly provider: string
  readonly model: string
}

/** Entrada de modelo publicada en `GET /models`. */
export interface ModelView {
  readonly provider: string
  readonly model: string
  readonly contextWindow?: number
}

/** Vista de proveedor publicada en `GET /models`. */
export interface ProviderView {
  readonly route: string
  readonly dialect: string
  readonly source?: string
  readonly models: readonly ModelView[]
}

/** Opciones para `createApi`. */
export interface CreateApiOptions {
  readonly baseUrl: string
  readonly token?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number | false
}

/** Opciones de reintento al borrar una sesión con lease de lectura activo. */
export interface DeleteSessionOptions {
  readonly attempts?: number
  readonly delayMs?: number
  readonly sleep?: (ms: number) => Promise<void>
}

/** Decisión enviada a `POST /sessions/:id/approvals/:approvalId`. */
export interface ApprovalDecision {
  readonly outcome: "allowed" | "denied" | "cancelled"
  readonly reason?: string
  readonly scope?: "once" | "workspace"
}

/** Subcliente de administración de proveedores y onboarding. */
export interface ProvidersApi {
  readonly list: () => Promise<Record<string, unknown>>
  readonly detect: () => Promise<unknown>
  readonly create: (
    route: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<unknown>
  readonly update: (
    id: string,
    patch: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<unknown>
  readonly remove: (id: string) => Promise<unknown>
  readonly connect: (id: string) => Promise<unknown>
  readonly setDefault: (value: ModelChoice | null) => Promise<unknown>
  readonly credential: (id: string, secret: string) => Promise<unknown>
  readonly start: () => Promise<Record<string, unknown>>
  readonly complete: () => Promise<unknown>
}

/** Cliente HTTP del harness de Rorqual. */
export interface ApiClient {
  readonly baseUrl: string
  readonly request: (path: string, init?: ApiRequestInit) => Promise<unknown>
  readonly exchange: () => Promise<boolean>
  readonly listSessions: () => Promise<Record<string, unknown>>
  readonly createSession: (options?: {
    readonly mode?: string
    readonly model?: ModelChoice
  }) => Promise<Record<string, unknown>>
  readonly executionModes: () => Promise<Record<string, unknown>>
  readonly listModels: () => Promise<Record<string, unknown>>
  readonly providers: ProvidersApi
  readonly getSession: (id: string) => Promise<Record<string, unknown>>
  readonly deleteSession: (id: string, options?: DeleteSessionOptions) => Promise<void>
  readonly sendMessage: (id: string, message: string) => Promise<Record<string, unknown>>
  readonly cancelRun: (id: string) => Promise<Record<string, unknown>>
  readonly respondApproval: (
    id: string,
    approvalId: string,
    decision: ApprovalDecision,
  ) => Promise<Record<string, unknown>>
  readonly listRules: () => Promise<Record<string, unknown>>
  readonly revokeRule: (ruleId: string) => Promise<Record<string, unknown>>
  readonly eventsUrl: (id: string) => string
}

/** Crea un cliente HTTP contra un servidor `rorqual serve` o composición web. */
export function createApi(options: CreateApiOptions): ApiClient {
  return rawCreateApi(options) as unknown as ApiClient
}

/** Un frame SSE parseado. */
export interface SseFrame {
  readonly id?: string
  readonly event: string
  readonly data: string
}

/** Instancia de parser incremental de frames SSE. */
export interface SseParserInstance {
  readonly lastEventId: string | undefined
  readonly retry: number | undefined
  push(chunk: string): SseFrame[]
}

/** Constructor de `SseParser`. */
export interface SseParserConstructor {
  new (): SseParserInstance
  readonly prototype: SseParserInstance
}

/** Parser incremental de frames SSE. */
export const SseParser: SseParserConstructor = RawSseParser as unknown as SseParserConstructor

/** Lee frames SSE desde un `ReadableStream<Uint8Array>`. */
export function readFrames(
  body: ReadableStream<Uint8Array>,
  parser?: SseParserInstance,
): AsyncGenerator<SseFrame, void, unknown> {
  return rawReadFrames(body, parser as never) as AsyncGenerator<SseFrame, void, unknown>
}

/** Opciones para `streamEvents`. */
export interface StreamEventsOptions {
  readonly url: string
  readonly token?: string
  readonly since?: number
  readonly lastEventId?: string | number
  readonly signal?: AbortSignal
  readonly onFrame?: (frame: SseFrame) => void
  readonly onOpen?: () => void
  readonly onClose?: () => void
  readonly onError?: (error: unknown) => void
  readonly fetchImpl?: typeof fetch
  readonly retryBaseMs?: number
  readonly retryMaxMs?: number
  readonly jitter?: boolean
  readonly random?: () => number
}

/** Consume un stream SSE por `fetch` con reconexión, backoff con jitter y `Last-Event-ID`. */
export function streamEvents(options: StreamEventsOptions): Promise<void> {
  return rawStreamEvents(options as never)
}

/** Estado de ejecución de un run del harness. */
export interface RunState {
  readonly status: "idle" | "running"
  readonly runId?: string
  readonly lastError?: string
  readonly lastSeq: number
}

/** Evento mínimo consumido por `reduceRunState`. */
export interface RunEvent {
  readonly type: string
  readonly runId?: string
  readonly error?: string
}

/** Estado inicial del run (`idle`, `lastSeq: 0`). */
export function initialRunState(): RunState {
  return rawInitialRunState()
}

/** Siembra el estado del run a partir del campo `status` de `GET /sessions/:id`. */
export function runStateFromStatus(status?: string): RunState {
  return rawRunStateFromStatus(status)
}

/** Reduce un evento `run.*` sobre el estado actual del run. */
export function reduceRunState(state: RunState, event: RunEvent): RunState {
  return rawReduceRunState(state, event)
}

/** Avanza la marca de secuencia `lastSeq` sin retroceder nunca. */
export function withSequence(state: RunState, seq: number): RunState {
  return rawWithSequence(state, seq)
}

/** Evento mínimo consumido por `reduceStreaming`. */
export interface StreamingEvent {
  readonly type?: string
  readonly text?: string
  readonly message?: { readonly role?: string }
}

/** Acumula `run.delta` y limpia el texto en vuelo al cerrarse el mensaje o el run. */
export function reduceStreaming(text: string, event?: StreamingEvent): string {
  return rawReduceStreaming(text, event)
}

/** Estado de conexión del controlador de sesión. */
export type SessionConnectionState = "idle" | "connecting" | "open" | "reconnecting" | "error"

/** Instantánea inmutable emitida por `SessionController`. */
export interface SessionControllerSnapshot {
  readonly sessionId?: string
  readonly detail?: Record<string, unknown>
  readonly messages: readonly Record<string, unknown>[]
  readonly approvals: readonly Record<string, unknown>[]
  readonly approvalScopes: readonly string[]
  readonly run: RunState
  readonly streaming: string
  readonly connection: SessionConnectionState
  readonly error?: unknown
}

/** Opciones para `createSessionController`. */
export interface CreateSessionControllerOptions {
  readonly api: ApiClient
  readonly token?: string
  readonly streamImpl?: typeof streamEvents
  readonly onEvent?: (event: Record<string, unknown>, frame: SseFrame) => void
  readonly onError?: (error: unknown) => void
}

/** Controlador headless reactivo del ciclo de vida de una sesión y su stream SSE. */
export interface SessionController {
  readonly snapshot: () => SessionControllerSnapshot
  readonly subscribe: (listener: (state: SessionControllerSnapshot) => void) => () => void
  readonly select: (id: string) => Promise<Record<string, unknown>>
  readonly refresh: () => Promise<Record<string, unknown> | undefined>
  readonly send: (message: string) => Promise<Record<string, unknown>>
  readonly cancel: () => Promise<Record<string, unknown> | undefined>
  readonly respondApproval: (
    approvalId: string,
    decision: ApprovalDecision,
    sessionId?: string,
  ) => Promise<Record<string, unknown>>
  readonly disconnect: () => void
}

/** Crea un controlador headless de sesión y stream SSE sobre `createApi()`. */
export function createSessionController(
  options: CreateSessionControllerOptions,
): SessionController {
  return rawCreateSessionController(options as never) as unknown as SessionController
}

/** Caracteres máximos por defecto del detalle de aprobación. */
export const MAX_DETAILS_CHARS: number = rawMaxDetailsChars

/** Caracteres máximos por defecto del resumen de un plan de despliegue. */
export const MAX_PLAN_CHARS: number = rawMaxPlanChars

/** Formatea y acota el detalle de una solicitud de aprobación. */
export function formatApprovalDetails(details: unknown, maxChars?: number): string {
  return rawFormatApprovalDetails(details, maxChars)
}

/** Formatea una tarjeta legible de un plan de despliegue o informe de capacidades. */
export function formatPlanDetails(details: unknown, maxChars?: number): string {
  return rawFormatPlanDetails(details, maxChars)
}

/** Textos descriptivos de cada modo de ejecución del harness. */
export const MODE_TEXT: Readonly<
  Record<string, { readonly label: string; readonly help: string }>
> = rawModeText

/** Etiqueta legible de un modo de ejecución. */
export function modeLabel(mode: string): string {
  return rawModeLabel(mode)
}

/** Descripción de la garantía de contención de un modo de ejecución. */
export function modeHelp(mode: string): string {
  return rawModeHelp(mode)
}

/** Clave de almacenamiento heredada para selección local de modelo. */
export const MODEL_CHOICE_KEY: string = rawModelChoiceKey

/** Normaliza una referencia `{ provider, model }` o devuelve `undefined`. */
export function modelChoice(value: unknown): ModelChoice | undefined {
  return rawModelChoice(value)
}

/** Parsea una referencia de modelo serializada en JSON. */
export function parseModelChoice(raw: string | null | undefined): ModelChoice | undefined {
  return rawParseModelChoice(raw)
}

/** Serializa una referencia de modelo; `undefined` produce `""`. */
export function serializeModelChoice(choice: ModelChoice | undefined): string {
  return rawSerializeModelChoice(choice)
}

/** Contrasta una referencia contra el catálogo vigente de proveedores. */
export function resolveModelChoice(
  choice: ModelChoice | undefined,
  providers: readonly ProviderView[],
): ModelChoice | undefined {
  return rawResolveModelChoice(choice, providers)
}

/** Devuelve el catálogo de modelos declarado por una ruta. */
export function providerModels(
  providers: readonly ProviderView[],
  route: string,
): readonly ModelView[] {
  return rawProviderModels(providers, route)
}

/** Filtra una lista de modelos por subcadena sin distinguir mayúsculas. */
export function filterModels(
  models: readonly ModelView[],
  query: string | null | undefined,
): readonly ModelView[] {
  return rawFilterModels(models, query)
}

/** Indica si una ruta acepta un identificador de modelo concreto. */
export function acceptsModel(route: ProviderView | undefined | null, model: string): boolean {
  return rawAcceptsModel(route, model)
}

/** Busca la metadata de un modelo dentro de los proveedores publicados. */
export function catalogModel(
  providers: readonly ProviderView[],
  provider: string,
  id: string,
): ModelView | undefined {
  return rawCatalogModel(providers, provider, id)
}
