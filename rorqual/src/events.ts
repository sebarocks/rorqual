import type { Component } from "@stroma/core"
import type { HarnessEvent, HarnessEvents } from "./contracts.ts"

export function eventsComponent(): Component {
  const listeners = new Set<(event: HarnessEvent) => void>()
  const events: HarnessEvents = {
    publish(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch {
          // Event observers must not interrupt agent execution.
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  return {
    inject: [],
    provide: ["events"],
    apply: async function* (ctx) {
      yield ctx.provide("events", events)
    },
  }
}
