import type { Component } from "@rorqual/stroma"
import { isVeto } from "./contracts.ts"
import type {
  EventStreamOptions,
  HarnessEvent,
  HarnessEvents,
  HarnessEventStream,
  HarnessHookMap,
  HookObserver,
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

/** Observador de un hook, ya borrado su tipo: el bus guarda el payload como `unknown`. */
type AnyHookObserver = (value: unknown) => unknown

/** Una entrada por llamada a `on`, para que una retirada no cancele otro registro. */
interface HookEntry {
  readonly observer: AnyHookObserver
}

/** Informe de un fallo de observador; lo comparten el bus y sus ámbitos. */
type Reporter = (error: unknown, source: ObserverSource) => void

/** Superficie de hooks: el registro de una sesión y el del árbol raíz usan el mismo código. */
type HookDispatch = Pick<HarnessEvents, "on" | "serial" | "parallel" | "waterfall">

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

  const events: HarnessEvents = {
    ...hookRegistry(report),
    publish(event) {
      seq += 1
      const item: SequencedEvent = { seq, event }
      if (event.type === "session.deleted") sessionSeq.delete(event.sessionId)
      else sessionSeq.set(event.sessionId, seq)
      backlog.push(item)
      if (backlog.length > bufferSize) backlog.splice(0, backlog.length - bufferSize)

      // Transportes primero y observadores después, y el orden no es casual: un observador
      // in-process puede publicar de forma anidada —un auto-aprobador que resuelve dentro del
      // despacho de `approval.requested`, o una cancelación dentro de un `run.*`—, y si los
      // suscriptores se llenaran después, el frame del evento anidado adelantaría al que lo
      // provocó. Encolar es O(1) y nunca espera al consumidor; un cliente lento pierde eventos
      // antiguos antes que frenar al agent loop.
      for (const subscriber of [...subscribers]) {
        if (subscriber.sessionId !== undefined && subscriber.sessionId !== event.sessionId) continue
        subscriber.push(item)
      }

      // Observadores in-process: sincrónicos y de confianza, como declaró D60.
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (error) {
          report(error, { kind: "event", event })
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    scope() {
      return scopedEvents(events, report)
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

/**
 * Registro de observadores de hooks de un bus, con sus tres modos de despacho.
 *
 * Vive en una fábrica porque el bus y cada ámbito de sesión necesitan el mismo registro sin
 * compartirlo: dos sesiones con `approval` montado registran cada una el suyo, y el waterfall de
 * una no despierta al observador de la otra. El informe de fallos sí se comparte, así que un
 * observador que lanza se cuenta una sola vez en `observerErrors()`.
 */
function hookRegistry(report: Reporter): HookDispatch {
  const hooks = new Map<string, Set<HookEntry>>()

  const observersOf = <K extends keyof HarnessHookMap & string>(
    name: K,
  ): readonly HookObserver<K>[] =>
    [...hooks.get(name) ?? []].map((entry) => entry.observer as HookObserver<K>)

  return {
    on(name, observer) {
      // Una entrada por registro, no una por función: dos componentes que observan el mismo hook
      // con la misma función son dos observadores, y retirar uno no debe cancelar al otro.
      const entry: HookEntry = { observer: observer as AnyHookObserver }
      const entries = hooks.get(name) ?? new Set<HookEntry>()
      entries.add(entry)
      hooks.set(name, entries)
      return () => {
        const current = hooks.get(name)
        if (!current) return
        current.delete(entry)
        if (!current.size) hooks.delete(name)
      }
    },
    async serial<K extends keyof HarnessHookMap & string>(
      name: K,
      value: HarnessHookMap[K],
    ): Promise<void> {
      const source: ObserverSource = { kind: "hook", name, mode: "serial" }
      for (const observer of observersOf(name)) {
        try {
          await observer(value)
        } catch (error) {
          report(error, source)
        }
      }
    },
    async parallel<K extends keyof HarnessHookMap & string>(
      name: K,
      value: HarnessHookMap[K],
    ): Promise<void> {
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
      let current: HarnessHookMap[K] = value
      for (const observer of observersOf(name)) {
        try {
          const next = await observer(current)
          if (isVeto(next)) {
            return {
              status: "vetoed",
              ...(next.reason === undefined ? {} : { reason: next.reason }),
            }
          }
          // `undefined` es "sin cambios": deja pasar el valor tal como estaba.
          if (next !== undefined) current = next
        } catch (error) {
          // Un observador que no puede decidir no deja pasar el valor, y el motivo queda marcado
          // como crash para no confundirlo con un veto decidido.
          report(error, source)
          return {
            status: "vetoed",
            reason: error instanceof Error ? error.message : String(error),
            crashed: true,
          }
        }
      }
      return { status: "ok", value: current }
    },
  }
}

/**
 * Ámbito de hooks: registro propio, transporte y diagnóstico del bus original.
 *
 * Es lo que permite que una capacidad montada por sesión observe sin ver las demás: `on`, `serial`,
 * `parallel` y `waterfall` operan sobre el registro del ámbito, mientras que `publish`, `subscribe`,
 * `stream` y los contadores siguen siendo los del bus (D86). El ámbito no copia el backlog ni la
 * secuencia: publicar desde una sesión es publicar en el mismo stream.
 */
function scopedEvents(delegate: HarnessEvents, report: Reporter): HarnessEvents {
  return {
    ...hookRegistry(report),
    publish: (event) => delegate.publish(event),
    subscribe: (listener) => delegate.subscribe(listener),
    scope: () => scopedEvents(delegate, report),
    stream: (options) => delegate.stream(options),
    observerErrors: () => delegate.observerErrors(),
    dropped: () => delegate.dropped(),
    lastSeq: () => delegate.lastSeq(),
    lastSeqFor: (sessionId) => delegate.lastSeqFor(sessionId),
  }
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
  return value
}
