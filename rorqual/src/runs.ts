import type { Component } from "@stroma/core"
import type { HarnessEvents, RunHandle, RunManager, RunResult } from "./contracts.ts"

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
    inject: ["sessionStore", "events"],
    provide: ["runManager"],
    apply: async function* (ctx) {
      const active = new Map<string, ActiveRun>()
      const deleting = new Set<string>()
      const events: HarnessEvents = ctx.events
      const manager: RunManager = {
        start(sessionId, input) {
          const session = ctx.sessionStore.get(sessionId)
          if (!session) throw new Error(`Unknown session: ${sessionId}`)
          if (deleting.has(sessionId)) throw new Error(`Session is being deleted: ${sessionId}`)
          if (active.has(sessionId)) throw new Error(`Session is already running: ${sessionId}`)

          const id = createId()
          const controller = new AbortController()
          const onMessage = session.onMessage((message) => {
            events.publish({ type: "run.message", sessionId, runId: id, message })
            if (message.role === "assistant") {
              for (const call of message.toolCalls ?? []) {
                events.publish({ type: "tool.call", sessionId, runId: id, call })
              }
            } else if (message.role === "tool") {
              events.publish({ type: "tool.result", sessionId, runId: id, message })
            }
          })

          const done = Promise.resolve().then(() =>
            session.agent.run(input, { signal: controller.signal })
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
            })
          const handle: RunHandle = { id, sessionId, done }
          active.set(sessionId, { handle, controller })
          events.publish({ type: "run.started", sessionId, runId: id, input })
          return handle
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
        async removeSession(sessionId) {
          if (active.has(sessionId) || deleting.has(sessionId)) {
            throw new Error(`Cannot delete a running session: ${sessionId}`)
          }
          deleting.add(sessionId)
          try {
            return await ctx.sessionStore.remove(sessionId)
          } finally {
            deleting.delete(sessionId)
          }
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
