/**
 * Parser y cliente de Server-Sent Events.
 *
 * `EventSource` no permite enviar la cabecera `Authorization`, así que el cliente consume el
 * stream con `fetch` y parsea los frames. El parser es puro y el bucle de reconexión reutiliza el
 * último `id` recibido —o el `since` inicial—, que es el punto de reanudación que documenta el
 * transporte (D69/D73): leer el historial, abrir `events?since=lastSeq` y no perder la ventana
 * entre ambas lecturas.
 */
import { ApiError } from "./api.js"

/** Parser incremental de frames SSE. Los frames se completan con una línea en blanco. */
export class SseParser {
  #line = ""
  #data = ""
  #event = ""
  #lastEventId = undefined
  #retry = undefined
  #skipLf = false

  /** Último `id` visto; persiste entre frames, como manda la especificación. */
  get lastEventId() {
    return this.#lastEventId
  }

  /** `retry` sugerido por el servidor, en milisegundos, o `undefined`. */
  get retry() {
    return this.#retry
  }

  /**
   * Alimenta un fragmento arbitrario de texto y devuelve los frames que quedaron completos.
   * Los cortes pueden caer en mitad de una línea o de un `\r\n`.
   *
   * @param {string} chunk
   * @returns {Array<{ id?: string, event: string, data: string }>}
   */
  push(chunk) {
    const frames = []
    for (const char of chunk) {
      if (this.#skipLf) {
        this.#skipLf = false
        if (char === "\n") continue
      }
      if (char === "\n" || char === "\r") {
        this.#consumeLine(frames)
        this.#skipLf = char === "\r"
        continue
      }
      this.#line += char
    }
    return frames
  }

  /** @param {Array<{ id?: string, event: string, data: string }>} frames */
  #consumeLine(frames) {
    const line = this.#line
    this.#line = ""
    if (line === "") {
      // Línea en blanco: despacha solo si hubo `data`; sin datos, el evento se descarta.
      if (this.#data !== "") {
        frames.push({
          id: this.#lastEventId,
          event: this.#event || "message",
          data: this.#data.slice(0, -1),
        })
      }
      this.#data = ""
      this.#event = ""
      return
    }
    if (line.startsWith(":")) return // comentario, por ejemplo el heartbeat `: ping`
    const colon = line.indexOf(":")
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? "" : line.slice(colon + 1)
    if (value.startsWith(" ")) value = value.slice(1)
    if (field === "event") this.#event = value
    else if (field === "data") this.#data += `${value}\n`
    else if (field === "id") {
      if (!value.includes("\0")) this.#lastEventId = value
    } else if (field === "retry") {
      if (/^\d+$/.test(value)) this.#retry = Number(value)
    }
  }
}

/**
 * Lee frames de un `ReadableStream` de bytes con un parser reutilizable.
 *
 * @param {ReadableStream<Uint8Array>} body
 * @param {SseParser} [parser]
 */
export async function* readFrames(body, parser = new SseParser()) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      const text = decoder.decode(value, { stream: true })
      for (const frame of parser.push(text)) yield frame
    }
    const tail = decoder.decode()
    if (tail) { for (const frame of parser.push(tail)) yield frame }
  } finally {
    try {
      await reader.cancel()
    } catch {
      // El cuerpo ya estaba cerrado o abortado.
    }
    reader.releaseLock?.()
  }
}

/**
 * Consume el stream de una sesión y reconecta con backoff hasta que se aborte.
 *
 * En cada intento manda el último `id` recibido como `Last-Event-ID`; si aún no hay ninguno, usa
 * el `since` inicial. Un `401` o un `404` los decide quien llama abortando la señal, para no
 * reintentar contra una credencial inválida o una sesión borrada.
 *
 * @param {{
 *   url: string,
 *   token?: string,
 *   since?: number,
 *   lastEventId?: string | number,
 *   signal?: AbortSignal,
 *   onFrame?: (frame: { id?: string, event: string, data: string }) => void,
 *   onOpen?: () => void,
 *   onClose?: () => void,
 *   onError?: (error: unknown) => void,
 *   fetchImpl?: typeof fetch,
 *   retryBaseMs?: number,
 *   retryMaxMs?: number,
 *   jitter?: boolean,
 *   random?: () => number,
 * }} options
 */
export async function streamEvents(options) {
  const {
    url,
    token = "",
    since,
    signal,
    onFrame,
    onOpen,
    onClose,
    onError,
    fetchImpl = fetch,
    retryBaseMs = 500,
    retryMaxMs = 15_000,
    jitter = true,
    random = Math.random,
  } = options
  let lastEventId = options.lastEventId
  let attempt = 0
  let suggestedRetry

  while (!signal?.aborted) {
    const target = new URL(url)
    // Una vez que existe `Last-Event-ID`, es el punto autoritativo de reanudación y no hace falta
    // reenviar el `since` inicial en la query.
    if (lastEventId === undefined && since !== undefined) {
      target.searchParams.set("since", String(since))
    }
    const headers = { accept: "text/event-stream" }
    if (token) headers.authorization = `Bearer ${token}`
    if (lastEventId !== undefined) headers["last-event-id"] = String(lastEventId)
    const parser = new SseParser()
    try {
      const response = await fetchImpl(target, { credentials: "include", headers, signal })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new ApiError(`Event stream failed with HTTP ${response.status}`, {
          status: response.status,
          code: response.status === 401 ? "unauthorized" : "internal",
        })
      }
      attempt = 0
      onOpen?.()
      for await (const frame of readFrames(response.body, parser)) {
        if (signal?.aborted) break
        if (frame.id !== undefined) lastEventId = frame.id
        onFrame?.(frame)
      }
      if (!signal?.aborted) onClose?.()
    } catch (error) {
      if (signal?.aborted) break
      onError?.(error)
    }
    if (signal?.aborted) break
    if (parser.retry !== undefined) suggestedRetry = parser.retry
    attempt += 1
    const baseBackoff = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.min(attempt - 1, 10))
    const backoff = jitter ? Math.round(baseBackoff * (0.5 + random() * 0.5)) : baseBackoff
    await sleep(suggestedRetry ?? backoff, signal)
  }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}
