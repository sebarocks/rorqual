import type { Component } from "@stroma/core"
import type { HarnessEventStream, SessionLease } from "./contracts.ts"
import { HarnessError } from "./errors.ts"

export interface SseOptions {
  /** Intervalo del comentario de keep-alive en milisegundos. Por defecto, 15 s; `false` lo apaga. */
  readonly heartbeatMs?: number | false
}

const DEFAULT_HEARTBEAT_MS = 15_000

/**
 * Plugin SSE: expone el bus de eventos como `GET /sessions/:id/events`.
 *
 * El transporte se suscribe con `events.stream`, cuya cola acotada nunca bloquea al agent loop
 * (P8.6). Mientras el stream vive toma un lease de lectura, así que la sesión que se está
 * transmitiendo no se puede borrar (P8.7). El contrato de eventos es el de la Fase 5.1: un único
 * canal `run.message`; el cliente deriva el ciclo de las tools de los roles.
 */
export function sseComponent(options: SseOptions = {}): Component {
  const heartbeatMs = options.heartbeatMs === false
    ? undefined
    : heartbeatInterval(options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS)

  return {
    inject: ["httpServer", "events", "sessionRuns"],
    provide: [],
    apply: async function* (ctx) {
      const unregister = ctx.httpServer.register({
        method: "GET",
        path: "/sessions/:id/events",
        handler: (request, params, signal) => {
          const sessionId = params.id
          if (ctx.sessionRuns.status(sessionId) === "missing") {
            throw new HarnessError("not_found", `Unknown session: ${sessionId}`)
          }
          // Se adquiere antes de construir la respuesta: si la sesión está en borrado, la petición
          // falla con conflicto en vez de quedarse transmitiendo una sesión a medio borrar.
          const lease = ctx.sessionRuns.acquireRead(sessionId)
          let stream: HarnessEventStream
          try {
            stream = ctx.events.stream({ sessionId, since: resumePoint(request) })
          } catch (error) {
            lease.release()
            throw error
          }
          return eventStreamResponse({
            stream,
            lease,
            heartbeatMs,
            signal,
            lastSeq: ctx.events.lastSeq(),
            sessionId,
          })
        },
      })
      yield unregister
    },
  }
}

interface StreamResponseOptions {
  readonly stream: HarnessEventStream
  readonly lease: SessionLease
  readonly heartbeatMs: number | undefined
  readonly signal: AbortSignal
  readonly lastSeq: number
  readonly sessionId: string
}

function eventStreamResponse(options: StreamResponseOptions): Response {
  const encoder = new TextEncoder()
  let settled = false
  let heartbeat: ReturnType<typeof setInterval> | undefined

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const settle = () => {
        if (settled) return
        settled = true
        if (heartbeat !== undefined) clearInterval(heartbeat)
        options.signal.removeEventListener("abort", settle)
        options.stream.close()
        options.lease.release()
        try {
          controller.close()
        } catch {
          // El cliente ya cerró la conexión; no hay nada que cerrar.
        }
      }
      const write = (chunk: string) => {
        if (settled) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          settle()
        }
      }

      if (options.heartbeatMs !== undefined) {
        heartbeat = setInterval(() => write(": ping\n\n"), options.heartbeatMs)
      }
      options.signal.addEventListener("abort", settle, { once: true })

      // Frame de apertura: el cliente conoce la última secuencia y puede reanudar con
      // `Last-Event-ID` sin repetir lo que ya leyó.
      write(frame("ready", JSON.stringify({ sessionId: options.sessionId, seq: options.lastSeq })))

      void (async () => {
        try {
          for await (const item of options.stream.events) {
            if (settled) break
            write(frame(item.event.type, JSON.stringify(item.event), item.seq))
          }
        } catch (error) {
          write(
            frame(
              "error",
              JSON.stringify({ message: error instanceof Error ? error.message : String(error) }),
            ),
          )
        } finally {
          settle()
        }
      })()
    },
    cancel() {
      // El consumidor se fue: liberar el lease es lo que vuelve a permitir borrar la sesión.
      options.stream.close()
      options.lease.release()
    },
  })

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
    },
  })
}

/** Serializa un frame SSE. `data` es JSON de una sola línea, así que no rompe el formato. */
function frame(event: string, data: string, id?: number): string {
  const lines: string[] = []
  if (id !== undefined) lines.push(`id: ${id}`)
  lines.push(`event: ${event}`)
  lines.push(`data: ${data}`)
  return `${lines.join("\n")}\n\n`
}

/**
 * Punto de reanudación pedido por el cliente.
 *
 * `Last-Event-ID` es el identificador del último evento recibido (lo envía `EventSource` solo al
 * reconectar); `?since=` permite lo mismo a un cliente con `fetch`. Sin ninguno de los dos, el
 * stream empieza en vivo, que es el comportamiento que espera un cliente que ya leyó el historial.
 */
function resumePoint(request: Request): number | undefined {
  const raw = request.headers.get("last-event-id") ??
    new URL(request.url).searchParams.get("since")
  if (raw === null || raw === "") return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : undefined
}

function heartbeatInterval(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError("heartbeatMs must be a positive integer or false")
  }
  return value
}
