import type { Component } from "@rorqual/stroma"
import type { HarnessEventStream, SessionLease } from "./contracts.ts"
import { HarnessError } from "./errors.ts"

export interface SseOptions {
  /** Intervalo del comentario de keep-alive en milisegundos. Por defecto, 15 s; `false` lo apaga. */
  readonly heartbeatMs?: number | false
  /**
   * Bytes máximos en vuelo por stream antes de cerrarlo por desbordamiento. Por defecto, 1 MiB.
   *
   * Es la cota que el bus no puede dar: su cola acota eventos, no bytes. Si el cliente no drena y
   * un frame no cabe en el presupuesto, el stream termina con un frame `error`
   * (`code: stream_overflow`) en vez de acumular memoria sin límite (D68). Un frame que **por sí
   * solo** supera el presupuesto —no cabría ni con el cliente drenando— se descarta y el stream
   * sigue: la secuencia del `id` deja ver el hueco y una capacidad acota en el origen lo que
   * publica (el `details` de `shell`, por ejemplo).
   */
  readonly maxBufferedBytes?: number
  /** Streams simultáneos por credencial. Por defecto 8; `false` lo desactiva. */
  readonly maxStreamsPerCredential?: number | false
}

const DEFAULT_HEARTBEAT_MS = 15_000
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024
const DEFAULT_MAX_STREAMS = 8

/**
 * Plugin SSE: expone el bus de eventos como `GET /sessions/:id/events`.
 *
 * El transporte se suscribe con `events.stream`, cuya cola acotada nunca bloquea al agent loop.
 * Encima, el presupuesto de bytes de la respuesta cierra al cliente que no drena, y el tope de
 * streams por credencial evita que uno solo abra conexiones sin fin. Mientras el stream vive toma
 * un lease de lectura, así que la sesión que se está transmitiendo no se puede borrar (P8.7). El
 * contrato de eventos sigue siendo el de la Fase 5.1 —`run.message` es el único canal canónico del
 * transcript y el cliente deriva el ciclo de las tools de los roles—, con `run.delta` (M1) como
 * evento de proceso: se transmite, no se persiste y no sustituye al mensaje cerrado.
 */
export function sseComponent(options: SseOptions = {}): Component {
  const heartbeatMs = options.heartbeatMs === false
    ? undefined
    : positiveInteger(options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS, "heartbeatMs")
  const maxBufferedBytes = positiveInteger(
    options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES,
    "maxBufferedBytes",
  )
  const maxStreams = options.maxStreamsPerCredential === false ? false : positiveInteger(
    options.maxStreamsPerCredential ?? DEFAULT_MAX_STREAMS,
    "maxStreamsPerCredential",
  )

  return {
    inject: ["http", "events", "sessionRuns"],
    provide: [],
    apply: async function* (ctx) {
      /** Streams vivos por credencial; se comprueba antes de adquirir el lease. */
      const activeStreams = new Map<string, number>()
      const unregister = ctx.http.register({
        method: "GET",
        path: "/sessions/:id/events",
        access: "principal",
        handler: (request, { params, principal, signal }) => {
          const sessionId = params.id
          if (ctx.sessionRuns.status(sessionId) === "missing") {
            throw new HarnessError("not_found", `Unknown session: ${sessionId}`)
          }
          const credential = principal?.id ??
            request.headers.get("authorization") ?? "anonymous"
          const open = activeStreams.get(credential) ?? 0
          if (maxStreams !== false && open >= maxStreams) {
            throw new HarnessError(
              "too_many_streams",
              `Too many concurrent streams for this credential (max ${maxStreams})`,
            )
          }
          // Se adquiere antes de construir la respuesta: si la sesión está en borrado, la petición
          // falla con conflicto en vez de quedarse transmitiendo una sesión a medio borrar.
          const lease = ctx.sessionRuns.acquireRead(sessionId)
          const since = resumePoint(request)
          // La marca se lee antes de abrir el stream: así todo evento con secuencia mayor está o
          // en el backlog que se reproduce o en la cola en vivo, nunca en el hueco (D69).
          const watermark = ctx.events.lastSeqFor(sessionId)
          let stream: HarnessEventStream
          try {
            stream = ctx.events.stream({ sessionId, since })
          } catch (error) {
            lease.release()
            throw error
          }
          activeStreams.set(credential, open + 1)
          return eventStreamResponse({
            stream,
            lease,
            heartbeatMs,
            maxBufferedBytes,
            signal,
            sessionId,
            resumeFrom: since ?? null,
            watermark,
            release: () => {
              const current = activeStreams.get(credential) ?? 1
              if (current <= 1) activeStreams.delete(credential)
              else activeStreams.set(credential, current - 1)
            },
          })
        },
      })
      yield unregister
    },
  }
}

/** Desenlace de un intento de escritura en el cuerpo del stream. */
type FrameWrite = "written" | "full" | "oversized" | "closed"

interface StreamResponseOptions {
  readonly stream: HarnessEventStream
  readonly lease: SessionLease
  readonly heartbeatMs: number | undefined
  readonly maxBufferedBytes: number
  readonly signal: AbortSignal
  readonly sessionId: string
  /** Punto de reanudación pedido por el cliente; `null` si el stream empieza en vivo. */
  readonly resumeFrom: number | null
  /** Última secuencia publicada para la sesión al abrir el stream. */
  readonly watermark: number
  readonly release: () => void
}

function eventStreamResponse(options: StreamResponseOptions): Response {
  const encoder = new TextEncoder()
  let settled = false
  let finished = false
  let heartbeat: ReturnType<typeof setInterval> | undefined

  /** Libera stream, lease y cupo una sola vez, por el camino que sea (cierre, abort o cancel). */
  const finish = () => {
    if (finished) return
    finished = true
    options.stream.close()
    options.lease.release()
    options.release()
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const settle = () => {
        if (settled) return
        settled = true
        if (heartbeat !== undefined) clearInterval(heartbeat)
        options.signal.removeEventListener("abort", settle)
        finish()
        try {
          controller.close()
        } catch {
          // El cliente ya cerró la conexión; no hay nada que cerrar.
        }
      }
      /**
       * Escribe dentro del presupuesto de bytes.
       *
       * Distingue tres fallos: `oversized` es un frame que por sí solo no cabe en el presupuesto
       * —nunca se entregaría, ni con el cliente drenando—, `full` es la cola de un cliente que no
       * drena y `closed` un stream ya cerrado.
       */
      const write = (chunk: string): FrameWrite => {
        if (settled) return "closed"
        const bytes = encoder.encode(chunk)
        if (bytes.byteLength > options.maxBufferedBytes) return "oversized"
        const desired = controller.desiredSize
        if (desired !== null && desired < bytes.byteLength) return "full"
        try {
          controller.enqueue(bytes)
        } catch {
          settle()
          return "closed"
        }
        return "written"
      }
      /** Aviso de cierre que no compite por el presupuesto; es lo último que se escribe. */
      const writeUnchecked = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          // El stream ya no acepta más: el cliente se enterará por la desconexión.
        }
      }

      if (options.heartbeatMs !== undefined) {
        heartbeat = setInterval(() => {
          // Un cliente que no drena agota el presupuesto con los propios latidos: se cierra en vez
          // de acumular memoria sin límite.
          if (write(": ping\n\n") !== "written") settle()
        }, options.heartbeatMs)
      }
      options.signal.addEventListener("abort", settle, { once: true })

      // Frame de apertura. `seq` es la marca de la sesión (no «lo que el cliente ya vio»): el
      // valor autoritativo para reanudar es el `id` del último frame recibido, o el `lastSeq` que
      // devolvió `GET /sessions/:id`.
      write(
        frame(
          "ready",
          JSON.stringify({
            sessionId: options.sessionId,
            seq: options.watermark,
            since: options.resumeFrom,
          }),
        ),
      )

      void (async () => {
        try {
          for await (const item of options.stream.events) {
            if (settled) break
            // Un evento que no serializa —una capacidad publicó un `unknown` con un ciclo o un
            // `BigInt`— no puede tumbar el stream ni copiar la excepción al cliente: se descarta ese
            // frame y la conexión sigue. Cerrar aquí, además, dejaría el evento en el backlog y
            // cada reconexión volvería a fallar en el mismo punto.
            let data: string
            try {
              data = JSON.stringify(item.event)
            } catch {
              continue
            }
            // Un frame que no cabe **por sí solo** se descarta y el stream sigue: no se entregaría
            // ni con el cliente drenando, y cerrar por él dejaría al cliente sin los eventos que
            // vienen detrás —la solicitud de autorización de una tool con un argumento enorme, por
            // ejemplo—. El descarte no es silencioso del todo: cada frame lleva su `id` de
            // secuencia, así que un cliente puede ver el hueco. El presupuesto sigue cerrando el
            // stream cuando lo que se llena es la cola de un cliente que no drena (`full`).
            const written = write(frame(item.event.type, data, item.seq))
            if (written === "oversized") continue
            if (written !== "written") {
              writeUnchecked(
                frame(
                  "error",
                  JSON.stringify({
                    code: "stream_overflow",
                    message: `Stream buffer exceeded ${options.maxBufferedBytes} bytes`,
                  }),
                ),
              )
              break
            }
          }
        } catch (error) {
          writeUnchecked(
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
      finish()
    },
  }, { highWaterMark: options.maxBufferedBytes, size: (chunk) => chunk.byteLength })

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
 * stream empieza en vivo, que es el comportamiento que espera un cliente que ya leyó el historial
 * y trae su marca de `GET /sessions/:id`.
 */
function resumePoint(request: Request): number | undefined {
  const raw = request.headers.get("last-event-id") ??
    new URL(request.url).searchParams.get("since")
  if (raw === null || raw === "") return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : undefined
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
  return value
}
