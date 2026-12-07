/**
 * Componente `acp.server`: el agente ACP v1 sobre un flujo de líneas (M21).
 *
 * Monta la conexión JSON-RPC y el registro de sesiones, y despacha los métodos del subconjunto
 * ([`modo-acp.md`](../../../dev-docs/modo-acp.md), §2). El componente **no conoce el host**: recibe la
 * entrada por líneas y el canal de frames, y no escribe en `stdout` por su cuenta. El modo del
 * lanzador ([`acp.ts`](../../../launcher/src/modes/acp.ts)) es quien aporta esos puertos.
 *
 * Invariantes que este archivo hace cumplir:
 *
 * 1. `output` lleva solo frames JSON-RPC. Todo aviso va por `diagnostics`.
 * 2. Un método que no está en el subconjunto responde `-32601`: es lo que el cliente espera de una
 *    capacidad no anunciada.
 * 3. Nada de estado fuera del store: el turno en vuelo es lo único que vive aquí, y se drena antes
 *    de responder.
 */
import type { Component } from "../contracts.ts"
import { HARNESS_VERSION } from "../version.ts"
import type { AcpServer } from "../contracts.ts"
import type { StdinPort } from "../cli.ts"
import type { OutputPort } from "../presenter.ts"
import type { PathPort, PathStyle } from "../capabilities/paths.ts"
import {
  AcpConnection,
  AcpError,
  AcpFatalError,
  type AcpIncomingRequest,
  methodNotFound,
} from "./connection.ts"
import { AcpSessions } from "./session.ts"
import {
  ACP_PROTOCOL_VERSION,
  type AcpRequestId,
  type AgentCapabilities,
  type ContentBlock,
  type InitializeResponse,
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  type ListSessionsResponse,
  type PromptResponse,
} from "./protocol.ts"

export interface AcpServerOptions {
  /** Entrada de líneas del host: un mensaje JSON-RPC por línea. */
  readonly stdin: StdinPort
  /** Canal de frames: la única escritura que el cliente interpreta. */
  readonly output: OutputPort
  /** Avisos que no son protocolo. Sin él, el modo no informa de nada. */
  readonly diagnostics?: (line: string) => void
  /**
   * Fallo de preflight ya resuelto por el lanzador, con mensaje accionable y sin secretos.
   * Se responde al primer new/load/resume/prompt, se diagnostica y `run()` rechaza con error.
   * La entrada debe respetar la señal de abort de `StdinPort`. Sin esta opción no cambia nada.
   */
  readonly preflightError?: string
  /** Workspace del proceso; el `cwd` de cada sesión tiene que ser este. */
  readonly workspace: string
  readonly pathStyle: PathStyle
  /** Resolución canónica de rutas para comparar `cwd`; sin él se compara léxicamente. */
  readonly pathPort?: PathPort
  /** Versión que se anuncia en `agentInfo`; por defecto, la del harness. */
  readonly version?: string
  /** Tope de una línea entrante, en bytes. Por defecto, 1 MiB. */
  readonly maxLineBytes?: number
  /**
   * Montar los servidores MCP que el editor asocie a cada sesión (M23).
   *
   * Por defecto, no: el despliegue lo habilita con `--client-mcp` y el aviso de que se ignoran ya no
   * aparece (D187 → M23).
   */
  readonly clientMcp?: boolean
}

/** Capacidades anunciadas en `initialize`. La presencia es «soportado»; `fork` no existe en v1. */
export function agentCapabilities(): AgentCapabilities {
  return {
    loadSession: true,
    promptCapabilities: { image: false, audio: false, embeddedContext: true },
    mcpCapabilities: { http: false, sse: false },
    sessionCapabilities: { close: {}, list: {}, resume: {}, delete: {} },
  }
}

export function acpServerComponent(options: AcpServerOptions): Component {
  if (options.stdin === undefined) {
    throw new TypeError("acpServerComponent requires a stdin port")
  }
  const diagnostics = options.diagnostics ?? (() => {})
  const version = options.version ?? HARNESS_VERSION

  return {
    inject: ["sessionStore", "runManager", "events"],
    provide: ["acp"],
    apply: async function* (ctx) {
      // La conexión se guarda en el componente y no en el árbol de sesiones: una recomposición
      // futura del grafo no debe arrastrarla (Anexo A.5 del plan).
      let abortInput = (): void => {}
      const connection = new AcpConnection({
        output: (line) => options.output(line),
        diagnostics,
        onFatal: (error) => {
          try {
            diagnostics(error.message)
          } finally {
            abortInput()
          }
        },
        ...(options.maxLineBytes === undefined ? {} : { maxLineBytes: options.maxLineBytes }),
        dispatcher: {
          request: (request) => dispatch(request),
          notification: (method, params) => notify(method, params),
        },
      })
      const sessions = new AcpSessions({
        store: ctx.sessionStore,
        runs: ctx.runManager,
        events: ctx.events,
        connection,
        workspace: options.workspace,
        pathStyle: options.pathStyle,
        ...(options.pathPort === undefined ? {} : { pathPort: options.pathPort }),
        ...(options.clientMcp === undefined ? {} : { clientMcp: options.clientMcp }),
        diagnostics,
      })
      sessions.start()

      /** Atiende una petición del cliente. */
      async function dispatch(request: AcpIncomingRequest): Promise<unknown> {
        if (
          options.preflightError !== undefined &&
          ["session/new", "session/load", "session/resume", "session/prompt"].includes(
            request.method,
          )
        ) {
          throw new AcpFatalError(JSON_RPC_INTERNAL_ERROR, options.preflightError)
        }
        const params = asRecord(request.params)
        switch (request.method) {
          case "initialize":
            return initialize(params)
          case "authenticate":
            // No hay segundo principal: el proceso es del editor y no se pide credencial.
            return {}
          case "session/new": {
            const sessionId = await sessions.create({
              cwd: params.cwd,
              mcpServers: params.mcpServers,
              additionalDirectories: params.additionalDirectories,
              systemPrompt: params.systemPrompt,
            })
            return { sessionId } satisfies { readonly sessionId: string }
          }
          case "session/list": {
            const sessions_ = await sessions.list(readOptionalString(params.cwd))
            return { sessions: sessions_ } satisfies ListSessionsResponse
          }
          case "session/load": {
            const sessionId = readString(params.sessionId, "sessionId")
            await sessions.load({
              sessionId,
              cwd: params.cwd,
              mcpServers: params.mcpServers,
              additionalDirectories: params.additionalDirectories,
              systemPrompt: params.systemPrompt,
            })
            return {}
          }
          case "session/resume": {
            const sessionId = readString(params.sessionId, "sessionId")
            await sessions.resume({
              sessionId,
              cwd: params.cwd,
              mcpServers: params.mcpServers,
              additionalDirectories: params.additionalDirectories,
              systemPrompt: params.systemPrompt,
            })
            return {}
          }
          case "session/close":
            await sessions.close(readString(params.sessionId, "sessionId"))
            return {}
          case "session/delete":
            await sessions.delete(readString(params.sessionId, "sessionId"))
            return {}
          case "session/prompt": {
            const sessionId = readString(params.sessionId, "sessionId")
            const prompt = readPrompt(params.prompt)
            const stopReason = await sessions.prompt(sessionId, prompt, request.requestId)
            return { stopReason } satisfies PromptResponse
          }
          default:
            throw methodNotFound(request.method)
        }
      }

      /** Atiende una notificación: no lleva respuesta, así que un fallo se informa y se sigue. */
      function notify(method: string, raw: unknown): void {
        const params = asRecord(raw)
        switch (method) {
          case "session/cancel":
            sessions.cancel(readString(params.sessionId, "sessionId"))
            return
          case "$/cancel_request":
            sessions.cancelRequest(readRequestId(params.requestId))
            return
          default:
            // `$ /` está reservado al protocolo y una notificación desconocida se ignora: ACP
            // permite a cada lado descartar lo que no implementa.
            diagnostics(`acp: ignoring notification ${method}`)
        }
      }

      function initialize(params: Record<string, unknown>): InitializeResponse {
        const requested = params.protocolVersion
        if (typeof requested !== "number" || !Number.isInteger(requested)) {
          throw new AcpError(JSON_RPC_INVALID_PARAMS, "protocolVersion must be an integer")
        }
        // Una sola versión: si el cliente habla otra, se le responde la que hay y su decisión de
        // desconectar es suya (el protocolo dice exactamente eso).
        return {
          protocolVersion: ACP_PROTOCOL_VERSION,
          agentInfo: { name: "rorqual", version },
          agentCapabilities: agentCapabilities(),
          authMethods: [],
        }
      }

      const server: AcpServer = {
        async run() {
          const controller = new AbortController()
          abortInput = () => controller.abort()
          const stop = ctx.effect(() => () => controller.abort())
          try {
            await connection.run(options.stdin(controller.signal))
          } finally {
            stop()
            connection.close()
          }
        },
      }

      // El cierre desmonta las sesiones antes de que el árbol raíz se desmonte: soltar un `.jsonl`
      // con un run vivo deja un turno sin desenlace en el archivo.
      yield async () => {
        await sessions.shutdown()
        connection.close()
      }
      yield ctx.provide("acp", server)
    },
  }
}

/** Un `params` ausente o que no es objeto se trata como objeto vacío; los campos se validan uno a uno. */
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

function readString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new AcpError(
      JSON_RPC_INVALID_PARAMS,
      `${name} is required and must be a non-empty string`,
    )
  }
  return value
}

function readOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

function readRequestId(value: unknown): AcpRequestId {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.length > 0) return value
  throw new AcpError(JSON_RPC_INVALID_PARAMS, "requestId is required")
}

/**
 * Lee el `prompt` del cliente.
 *
 * Se validan los tipos aquí y el significado lo decide `promptText`: un bloque que no se reconoce
 * viaja como `invalid_params` con su `type`, que es lo que el cliente necesita para corregir.
 */
function readPrompt(value: unknown): readonly ContentBlock[] {
  if (!Array.isArray(value)) {
    throw new AcpError(JSON_RPC_INVALID_PARAMS, "prompt must be an array of content blocks")
  }
  return value as readonly ContentBlock[]
}
