import type { Component } from "@rorqual/stroma"
import { executeToolCall } from "./agent.ts"
import type {
  Agent,
  ExternalToolCall,
  ExternalTurnOptions,
  HarnessEvents,
  Message,
  RunHandle,
  RunManager,
  RunResult,
  Session,
  ToolSet,
} from "./contracts.ts"
import { HarnessError } from "./errors.ts"

export interface RunManagerOptions {
  readonly createId?: () => string
  /**
   * Tope de bytes del `uiSnapshot` de un turno externo (corte 5, D296).
   *
   * El snapshot de una superficie es un mensaje A2UI completo —componentes y data model— y el
   * límite del protocolo son 64 KB por lote; el default es ese mismo número. Un snapshot mayor se
   * descarta con `payload_too_large` antes de abrir el run: el transcript no guarda algo que el
   * cliente no debería haber mandado.
   */
  readonly maxSnapshotBytes?: number
}

interface ActiveRun {
  readonly handle: RunHandle
  readonly controller: AbortController
}

/** Lo que un cuerpo de run recibe: la sesión abierta, sus piezas y el aviso de delta. */
interface RunRuntime {
  readonly session: Session
  readonly agent: Agent
  readonly tools: ToolSet
  readonly signal: AbortSignal
  readonly onTextDelta: (text: string) => void
}

export function runManagerComponent(options: RunManagerOptions = {}): Component {
  const createId = options.createId ?? (() => crypto.randomUUID())
  const maxSnapshotBytes = options.maxSnapshotBytes ?? 64 * 1024

  /**
   * Comprueba el snapshot de un turno externo sin interpretarlo.
   *
   * El arnés no conoce A2UI: el llamador ya lo validó contra su catálogo. Aquí solo se comprueba
   * que sea serializable y que quepa, porque el mensaje `user` del transcript lo conserva entero.
   */
  const checkSnapshot = (snapshot: unknown): void => {
    let bytes
    try {
      bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength
    } catch {
      throw new HarnessError("invalid_input", "uiSnapshot is not serializable")
    }
    if (bytes > maxSnapshotBytes) {
      throw new HarnessError(
        "payload_too_large",
        `uiSnapshot exceeds ${maxSnapshotBytes} bytes`,
      )
    }
  }

  /** Mensaje `user` de un turno externo: el texto que ve la persona y, si hay, su superficie. */
  const externalTurn = (input: string, turn: ExternalTurnOptions | undefined): Message => {
    if (turn?.uiSnapshot === undefined) return { role: "user", content: input }
    return { role: "user", content: input, uiSnapshot: turn.uiSnapshot }
  }
  return {
    inject: ["sessionStore", "sessionRuns", "events"],
    provide: ["runManager"],
    apply: async function* (ctx) {
      const active = new Map<string, ActiveRun>()
      const events: HarnessEvents = ctx.events

      /**
       * Ciclo común de un turno: abre la sesión, toma el lease y publica `run.*`.
       *
       * El cuerpo decide de dónde sale el turno —el agente o un tool call externo—; el ciclo no
       * cambia. `run.message` sigue siendo el único canal del transcript: el `onMessage` de la
       * sesión publica lo que el cuerpo apunte, sin que el cuerpo conozca el transporte.
       */
      const launch = async (
        sessionId: string,
        input: string,
        body: (runtime: RunRuntime) => Promise<string>,
        turn?: ExternalTurnOptions,
      ): Promise<RunHandle> => {
        // El snapshot se comprueba antes de abrir el run: un turno rechazado por tamaño no puede
        // dejar un `run.started` publicado ni un lease tomado.
        if (turn?.uiSnapshot !== undefined) checkSnapshot(turn.uiSnapshot)
        // Abrir la sesión puede montar su árbol; a partir de ahí el lease es la autoridad.
        const session = await ctx.sessionStore.open(sessionId)
        if (!session) {
          throw new HarnessError("not_found", `Unknown session: ${sessionId}`)
        }
        const lease = ctx.sessionRuns.acquire(sessionId)
        try {
          const id = createId()
          const controller = new AbortController()
          const onMessage = session.onMessage((message) => {
            // Único canal del transcript: el ciclo de las tools se deriva de los roles.
            events.publish({ type: "run.message", sessionId, runId: id, message })
          })
          const runtime: RunRuntime = {
            session: session.session,
            agent: session.agent,
            tools: session.tools,
            signal: controller.signal,
            // El delta es transporte (M1): se publica con la identidad del run y no se persiste.
            // Se descarta después del abort para no alargar un run ya cancelado.
            onTextDelta: (text: string) => {
              if (controller.signal.aborted) return
              events.publish({ type: "run.delta", sessionId, runId: id, text })
            },
          }
          const done = Promise.resolve().then(() => body(runtime))
            .then<RunResult>((answer) => {
              if (controller.signal.aborted) {
                events.publish({ type: "run.cancelled", sessionId, runId: id })
                return { status: "cancelled" }
              }
              events.publish({ type: "run.completed", sessionId, runId: id, answer })
              return { status: "completed", answer }
            })
            .catch((error: unknown): RunResult => {
              if (controller.signal.aborted) {
                events.publish({ type: "run.cancelled", sessionId, runId: id })
                return { status: "cancelled" }
              }
              const message = error instanceof Error ? error.message : String(error)
              events.publish({ type: "run.failed", sessionId, runId: id, error: message })
              return { status: "failed", error: message }
            })
            .finally(() => {
              onMessage()
              if (active.get(sessionId)?.handle.id === id) active.delete(sessionId)
              lease.release()
              // Quien actúe sobre la sesión quieta —la recarga diferida de M16.4— necesita este
              // aviso: en los eventos del run el lease sigue vivo.
              events.publish({ type: "run.settled", sessionId, runId: id })
            })
          const handle: RunHandle = { id, sessionId, done }
          active.set(sessionId, { handle, controller })
          events.publish({ type: "run.started", sessionId, runId: id, input })
          return handle
        } catch (error) {
          lease.release()
          throw error
        }
      }

      const manager: RunManager = {
        start(sessionId, input, turn) {
          return launch(
            sessionId,
            input,
            ({ agent, signal, onTextDelta }) =>
              agent.run(input, {
                signal,
                onTextDelta,
                // El turno del agente apunta la superficie igual que el del tool externo; sin esto
                // la acción que abre turno perdía el snapshot y no sobrevivía a la recarga.
                ...(turn?.uiSnapshot === undefined ? {} : { uiSnapshot: turn.uiSnapshot }),
              }),
            turn,
          )
        },
        invokeTool(sessionId, input, call: ExternalToolCall, turn) {
          return launch(sessionId, input, async ({ session, tools, signal }) => {
            // El turno externo se apunta como cualquier otro: lo que vio la persona —y la superficie
            // de la que salió la acción, si la trae—, el tool call explícito y su resultado. El
            // modelo del turno siguiente ve el par `assistant`/`tool`; el snapshot no le llega.
            await session.append(externalTurn(input, turn))
            await session.append({ role: "assistant", content: "", toolCalls: [call] })
            const outcome = await executeToolCall(tools, session, call, signal)
            return outcome.content
          }, turn)
        },
        cancel(sessionId) {
          const run = active.get(sessionId)
          if (!run || run.controller.signal.aborted) return false
          run.controller.abort(new DOMException("Run cancelled", "AbortError"))
          return true
        },
        active(sessionId) {
          return active.get(sessionId)?.handle
        },
      }

      yield () => {
        const runs = [...active.values()]
        for (const run of runs) {
          run.controller.abort(new DOMException("Run manager disposed", "AbortError"))
        }
        return Promise.all(runs.map((run) => run.handle.done)).then(() => active.clear())
      }
      yield ctx.provide("runManager", manager)
    },
  }
}
