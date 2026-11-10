import type { Component } from "@stroma/core"
import type { HarnessEvents, RunHandle, RunManager, RunResult } from "./contracts.ts"
import { HarnessError } from "./errors.ts"

export interface RunManagerOptions {
  readonly createId?: () => string
}

interface ActiveRun {
  readonly handle: RunHandle
  readonly controller: AbortController
}

export function runManagerComponent(options: RunManagerOptions = {}): Component {
  const createId = options.createId ?? (() => crypto.randomUUID())
  return {
    inject: ["sessionStore", "sessionRuns", "events"],
    provide: ["runManager"],
    apply: async function* (ctx) {
      const active = new Map<string, ActiveRun>()
      const events: HarnessEvents = ctx.events
      const manager: RunManager = {
        async start(sessionId, input) {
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

            const done = Promise.resolve().then(() =>
              session.agent.run(input, {
                signal: controller.signal,
                // El delta es transporte (M1): se publica con la identidad del run y no se persiste.
                // Se descarta después del abort para no alargar un run ya cancelado.
                onTextDelta: (text) => {
                  if (controller.signal.aborted) return
                  events.publish({ type: "run.delta", sessionId, runId: id, text })
                },
              })
            )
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
