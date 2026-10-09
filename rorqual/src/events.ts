import type { Component } from "@stroma/core"
import { isVeto } from "./contracts.ts"
import type {
  EventStreamOptions,
  HarnessEvent,
  HarnessEvents,
  HarnessEventStream,
  HarnessHookMap,
  ObserverSource,
  SequencedEvent,
  WaterfallOutcome,
} from "./contracts.ts"

export interface EventsOptions {
  /** Observa los fallos de los observadores; el transporte decide si los registra o los publica. */
  readonly onError?: (error: unknown, source: ObserverSource) => void
  /** Tamaño del backlog que se conserva para reanudar streams. Por defecto, 1024 eventos. */
  readonly bufferSize?: number
  /** Tamaño máximo de la cola de cada suscriptor. Por defecto, 256 eventos. */
  readonly queueSize?: number
}

const DEFAULT_BUFFER_SIZE = 1024
const DEFAULT_QUEUE_SIZE = 256

/** Observador de un hook, ya borrado su tipo: el payload de un hook es `unknown` en el bus. */
type AnyHookObserver = (value: unknown) => unknown

/** Suscriptor de un stream: cola acotada que el emisor llena sin esperar a nadie. */
interface StreamSubscriber {
  readonly sessionId?: string
  push(item: SequencedEvent): void
  close(): void
}

export function eventsComponent(options: EventsOptions = {}): Component {
  const bufferSize = positiveInteger(options.bufferSize ?? DEFAULT_BUFFER_SIZE, "bufferSize")
  const queueSize = positiveInteger(options.queueSize ?? DEFAULT_QUEUE_SIZE, "queueSize")
  const listeners = new Set<(event: HarnessEvent) => void>()
  const hooks = new Map<string, Set<AnyHookObserver>>()
  const subscribers = new Set<StreamSubscriber>()
  /** Backlog de arranque y de reanudación: se crea antes que el store, así que ve su recuperación. */
  const backlog: SequencedEvent[] = []
  /** Última secuencia por sesión: la marca que une historial y stream (D69). */
  const sessionSeq = new Map<string, number>()
  let observerErrors = 0
  let dropped = 0
  let seq = 0

  // Un observador no puede interrumpir la ejecución del agente, pero su fallo no se descarta en
  // silencio: se cuenta y se ofrece al hook del transporte.
  const report = (error: unknown, source: ObserverSource): void => {
    observerErrors += 1
    if (!options.onError) return
    try {
      options.onError(error, source)
    } catch {
      // El propio hook de diagnóstico falla como un observador más.
      observerErrors += 1
    }
  }

  const observersOf = (name: string): readonly AnyHookObserver[] => [...hooks.get(name) ?? []]

  const events: HarnessEvents = {
    publish(event) {
      seq += 1
      const item: SequencedEvent = { seq, event }
      if (event.type === "session.deleted") sessionSeq.delete(event.sessionId)
      else sessionSeq.set(event.sessionId, seq)
      backlog.push(item)
      if (backlog.length > bufferSize) backlog.splice(0, backlog.length - bufferSize)

      // Observadores in-process: sincrónicos y de confianza, como declaró D60.
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (error) {
          report(error, { kind: "event", event })
        }
      }

      // Transportes: encolar es O(1) y nunca espera al consumidor. Un cliente lento pierde eventos
      // antiguos antes que frenar al agent loop.
      for (const subscriber of [...subscribers]) {
        if (subscriber.sessionId !== undefined && subscriber.sessionId !== event.sessionId) continue
        subscriber.push(item)
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    on(name, observer) {
      const registered = observer as AnyHookObserver
      const set = hooks.get(name) ?? new Set<AnyHookObserver>()
      set.add(registered)
      hooks.set(name, set)
      return () => {
        const current = hooks.get(name)
        if (!current) return
        current.delete(registered)
        if (!current.size) hooks.delete(name)
      }
    },
    async serial(name, value) {
      const source: ObserverSource = { kind: "hook", name, mode: "serial" }
      for (const observer of observersOf(name)) {
        try {
          await observer(value)
        } catch (error) {
          report(error, source)
        }
      }
    },
    async parallel(name, value) {
      const source: ObserverSource = { kind: "hook", name, mode: "parallel" }
      await Promise.all(
        observersOf(name).map(async (observer) => {
          try {
            await observer(value)
          } catch (error) {
            report(error, source)
          }
        }),
      )
    },
    async waterfall<K extends keyof HarnessHookMap & string>(
      name: K,
      value: HarnessHookMap[K],
    ): Promise<WaterfallOutcome<HarnessHookMap[K]>> {
      const source: ObserverSource = { kind: "hook", name, mode: "waterfall" }
      let current: unknown = value
      for (const observer of observersOf(name)) {
        let next: unknown
        try {
          next = await observer(current)
        } catch (error) {
          // Fail-closed: un observador que no puede decidir no deja pasar el valor.
          report(error, source)
          return {
            status: "vetoed",
            reason: error instanceof Error ? error.message : String(error),
          }
        }
        if (isVeto(next)) {
          return { status: "vetoed", ...(next.reason === undefined ? {} : { reason: next.reason }) }
        }
        // `undefined` es "sin cambios": deja pasar el valor tal como estaba.
        if (next !== undefined) current = next
      }
      return { status: "ok", value: current as HarnessHookMap[K] }
    },
    stream(streamOptions: EventStreamOptions = {}) {
      const backfill = backlog.filter((item) =>
        item.seq > (streamOptions.since ?? seq) &&
        (streamOptions.sessionId === undefined || item.event.sessionId === streamOptions.sessionId)
      )
      if (backfill.length > queueSize) {
        dropped += backfill.length - queueSize
        backfill.splice(0, backfill.length - queueSize)
      }

      let closed = false
      let wake: (() => void) | undefined
      const queue: SequencedEvent[] = backfill
      const signal = (): void => {
        const resolve = wake
        wake = undefined
        resolve?.()
      }
      const subscriber: StreamSubscriber = {
        sessionId: streamOptions.sessionId,
        push(item) {
          if (closed) return
          if (queue.length >= queueSize) {
            // Saturación: se descarta el más antiguo y se cuenta, en vez de bloquear al emisor.
            queue.shift()
            dropped += 1
          }
          queue.push(item)
          signal()
        },
        close() {
          closed = true
          signal()
        },
      }
      subscribers.add(subscriber)

      const iterator = (async function* (): AsyncGenerator<SequencedEvent> {
        try {
          while (true) {
            const item = queue.shift()
            if (item) {
              yield item
              continue
            }
            if (closed) return
            await new Promise<void>((resolve) => wake = resolve)
          }
        } finally {
          closed = true
          subscribers.delete(subscriber)
          signal()
        }
      })()

      const stream: HarnessEventStream = {
        events: iterator,
        close() {
          if (closed) return
          closed = true
          subscribers.delete(subscriber)
          signal()
        },
      }
      return stream
    },
    observerErrors: () => observerErrors,
    dropped: () => dropped,
    lastSeq: () => seq,
    lastSeqFor: (sessionId) => sessionSeq.get(sessionId) ?? 0,
  }

  return {
    inject: [],
    provide: ["events"],
    apply: async function* (ctx) {
      yield ctx.provide("events", events)
    },
  }
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
  return value
}
