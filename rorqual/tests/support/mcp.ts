/**
 * Utilidades de prueba para MCP: una cola asíncrona y un transporte JSON-RPC en memoria.
 *
 * El transporte no simula MCP: entrega lo que el test empuja y guarda lo que el cliente envía.
 * Los tests de cliente montan encima un servidor falso que responde a `initialize`, `tools/list` y
 * `tools/call`.
 */
import type { JsonRpcMessage, JsonRpcTransport } from "../../src/mcp-jsonrpc.ts"

/** Cola asíncrona acotada por el consumidor; `close` despierta a los que esperan. */
export class AsyncQueue<T> implements AsyncIterable<T> {
  readonly #items: T[] = []
  readonly #waiters: Array<(result: IteratorResult<T>) => void> = []
  #closed = false

  push(item: T): void {
    if (this.#closed) return
    const waiter = this.#waiters.shift()
    if (waiter !== undefined) {
      waiter({ value: item, done: false })
      return
    }
    this.#items.push(item)
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    for (const waiter of this.#waiters.splice(0)) {
      waiter({ value: undefined, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const item = this.#items.shift()
        if (item !== undefined) return Promise.resolve({ value: item, done: false })
        if (this.#closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise<IteratorResult<T>>((resolve) => this.#waiters.push(resolve))
      },
      return: () => {
        this.close()
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
}

/** Transporte JSON-RPC en memoria: `sent` es el registro de lo que el cliente escribió. */
export class MemoryTransport implements JsonRpcTransport {
  readonly sent: JsonRpcMessage[] = []
  readonly #queue = new AsyncQueue<JsonRpcMessage>()
  readonly #onSend: ((message: JsonRpcMessage) => void) | undefined

  constructor(onSend?: (message: JsonRpcMessage) => void) {
    this.#onSend = onSend
  }

  get messages(): AsyncIterable<JsonRpcMessage> {
    return this.#queue
  }

  send(message: JsonRpcMessage): Promise<void> {
    this.sent.push(message)
    this.#onSend?.(message)
    return Promise.resolve()
  }

  close(): Promise<void> {
    this.#queue.close()
    return Promise.resolve()
  }

  /** Entrega un mensaje al cliente como si lo hubiera emitido el servidor. */
  push(message: JsonRpcMessage): void {
    this.#queue.push(message)
  }
}

/** Cede el turno al bucle de lectura del peer. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}
