import type { Component } from "@stroma/core"
import type { HarnessEvent, HarnessEvents } from "./contracts.ts"

export interface EventsOptions {
  /** Observa los fallos de los observadores; el transporte decide si los registra o los publica. */
  readonly onError?: (error: unknown, event: HarnessEvent) => void
}

export function eventsComponent(options: EventsOptions = {}): Component {
  const listeners = new Set<(event: HarnessEvent) => void>()
  let observerErrors = 0
  const events: HarnessEvents = {
    publish(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (error) {
          // Un observador no puede interrumpir la ejecución del agente, pero su fallo no se
          // descarta en silencio: se cuenta y se ofrece al hook del transporte.
          observerErrors += 1
          if (options.onError) {
            try {
              options.onError(error, event)
            } catch {
              // El propio hook de diagnóstico falla como un observador más.
              observerErrors += 1
            }
          }
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    observerErrors: () => observerErrors,
  }

  return {
    inject: [],
    provide: ["events"],
    apply: async function* (ctx) {
      yield ctx.provide("events", events)
    },
  }
}
