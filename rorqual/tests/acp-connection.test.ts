/**
 * Pruebas de la conexión JSON-RPC de ACP (M21.1).
 *
 * Fijan el comportamiento que el editor ve cuando algo va mal: un mensaje ilegible se responde y la
 * conexión sigue, un método ausente contesta `-32601`, una petición cancelada se abandona sin que su
 * respuesta tardía rompa nada, y una línea desmedida cierra en vez de acumular memoria.
 */
import { assert, assertEquals } from "@std/assert"
import {
  AcpConnection,
  type AcpDispatcher,
  AcpError,
  type AcpIncomingRequest,
  methodNotFound,
} from "../src/acp/connection.ts"
import {
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
} from "../src/acp/protocol.ts"
import { withTimeout } from "./support/harness.ts"

/** Entrada controlable: el test empuja líneas cuando le conviene. */
function controllableInput(): {
  readonly lines: AsyncIterable<string>
  push(line: string): void
  end(): void
} {
  const queue: string[] = []
  let wake: (() => void) | undefined
  let done = false
  const signal = (): void => {
    const resolve = wake
    wake = undefined
    resolve?.()
  }
  const lines = (async function* () {
    while (true) {
      const line = queue.shift()
      if (line !== undefined) {
        yield line
        continue
      }
      if (done) return
      await new Promise<void>((resolve) => wake = resolve)
    }
  })()
  return {
    lines,
    push: (line) => {
      queue.push(line)
      signal()
    },
    end: () => {
      done = true
      signal()
    },
  }
}

/** Salida controlable: el test espera el frame que le interesa. */
function controllableOutput(): {
  readonly output: (line: string) => void
  readonly lines: string[]
  next(predicate?: (frame: Framework) => boolean): Promise<Framework>
} {
  const lines: string[] = []
  let cursor = 0
  let wake: (() => void) | undefined
  const signal = (): void => {
    const resolve = wake
    wake = undefined
    resolve?.()
  }
  const next = async (predicate?: (frame: Framework) => boolean): Promise<Framework> => {
    while (true) {
      for (; cursor < lines.length; cursor++) {
        const frame = JSON.parse(lines[cursor] as string) as Framework
        if (predicate === undefined || predicate(frame)) {
          cursor += 1
          return frame
        }
      }
      await new Promise<void>((resolve) => {
        wake = resolve
        // Una línea pudo llegar entre el escaneo y la espera: se despierta sin esperar al emisor.
        if (cursor < lines.length) signal()
      })
    }
  }
  return {
    output: (line) => {
      lines.push(line)
      signal()
    },
    lines,
    next: (predicate) => withTimeout(next(predicate)),
  }
}

/** Frame ya parseado, con la forma laxa que basta para aserciones. */
interface Framework {
  readonly id?: number | string | null
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
  readonly method?: string
  readonly params?: unknown
}

interface Recorded {
  readonly requests: AcpIncomingRequest[]
  readonly notifications: { readonly method: string; readonly params: unknown }[]
}

function recorder(): { dispatcher: AcpDispatcher; seen: Recorded } {
  const requests: AcpIncomingRequest[] = []
  const notifications: { method: string; params: unknown }[] = []
  return {
    seen: { requests, notifications },
    dispatcher: {
      request(request) {
        requests.push(request)
        // El despacho es quien decide qué métodos existen; la conexión solo transporta.
        if (request.method.startsWith("$/")) throw methodNotFound(request.method)
        return { echo: request.params, id: request.requestId }
      },
      notification(method, params) {
        notifications.push({ method, params })
      },
    },
  }
}

Deno.test("una petición se responde con su id y su resultado", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const diagnostics: string[] = []
  const connection = new AcpConnection({
    output: out.output,
    dispatcher,
    diagnostics: (line) => diagnostics.push(line),
  })
  const running = connection.run(input.lines)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "initialize", params: { a: 1 } }))
  const frame = await out.next()
  assertEquals(frame.id, 7)
  assertEquals(frame.result, { echo: { a: 1 }, id: 7 })
  input.end()
  await running
  assertEquals(diagnostics, [])
})

Deno.test("un EOF con peticiones en vuelo no descarta sus respuestas", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const connection = new AcpConnection({ output: out.output, dispatcher })
  // Un editor que escribe dos peticiones y cierra la entrada: las dos tienen que contestarse.
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }))
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "session/list", params: {} }))
  input.end()
  await connection.run(input.lines)
  const ids = out.lines.map((line) => (JSON.parse(line) as Framework).id).sort()
  assertEquals(ids, [1, 2])
})

Deno.test("un método no soportado responde -32601 y la conexión sigue viva", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "$/nope" }))
  const failure = await out.next()
  assertEquals(failure.error?.code, JSON_RPC_METHOD_NOT_FOUND)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize" }))
  const ok = await out.next()
  assertEquals(ok.id, 2)
  input.end()
  await running
})

Deno.test("un JSON ilegible responde -32700 con id nulo y no cierra", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  input.push("{no es json")
  const frame = await out.next()
  assertEquals(frame.id, null)
  assertEquals(frame.error?.code, JSON_RPC_PARSE_ERROR)
  assert(!connection.closed)
  input.end()
  await running
})

Deno.test("una notificación no responde nada y llega al despacho", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher, seen } = recorder()
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  input.push(
    JSON.stringify({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "s" } }),
  )
  // Se espera al frame siguiente para dar tiempo al despacho.
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }))
  await out.next()
  assertEquals(out.lines.length, 1)
  assertEquals(seen.notifications, [{ method: "session/cancel", params: { sessionId: "s" } }])
  input.end()
  await running
})

Deno.test("$ /cancel_request aborta la señal de la petición nombrada", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  let aborted = false
  const dispatcher: AcpDispatcher = {
    request(request) {
      return new Promise((resolve) => {
        request.signal.addEventListener("abort", () => {
          aborted = true
          resolve({ stopReason: "cancelled" })
        }, { once: true })
      })
    },
    notification() {},
  }
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 42, method: "session/prompt", params: {} }))
  input.push(
    JSON.stringify({ jsonrpc: "2.0", method: "$/cancel_request", params: { requestId: 42 } }),
  )
  const frame = await out.next()
  assertEquals(frame.id, 42)
  assert(aborted)
  input.end()
  await running
})

Deno.test("una petición saliente se correlaciona y una respuesta tardía se descarta", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const diagnostics: string[] = []
  const connection = new AcpConnection({
    output: out.output,
    dispatcher,
    diagnostics: (line) => diagnostics.push(line),
  })
  const running = connection.run(input.lines)
  const controller = new AbortController()
  const pending = connection.request("session/request_permission", { x: 1 }, controller.signal)
  const frame = await out.next((candidate) => candidate.method === "session/request_permission")
  assertEquals(typeof frame.id, "number")
  controller.abort()
  let failure: unknown
  try {
    await pending
  } catch (error) {
    failure = error
  }
  assert(failure instanceof AcpError)
  // La respuesta del cliente llega después del abandono: se descarta y no se convierte en error.
  input.push(JSON.stringify({
    jsonrpc: "2.0",
    id: frame.id,
    result: { outcome: { outcome: "cancelled" } },
  }))
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "initialize" }))
  await out.next((candidate) => candidate.id === 9)
  assertEquals(diagnostics, [])
  input.end()
  await running
})

Deno.test("cerrar rechaza las peticiones salientes en vuelo", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  const pending = connection.request("session/request_permission", {})
  await out.next((candidate) => candidate.method === "session/request_permission")
  connection.close()
  let failure: unknown
  try {
    await pending
  } catch (error) {
    failure = error
  }
  assert(failure instanceof AcpError)
  assertEquals(failure.code, JSON_RPC_INTERNAL_ERROR)
  input.end()
  await running
})

Deno.test("una línea por encima del tope cierra la conexión en vez de acumularla", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const { dispatcher } = recorder()
  const connection = new AcpConnection({
    output: out.output,
    dispatcher,
    maxLineBytes: 32,
  })
  const running = connection.run(input.lines)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }))
  const frame = await out.next()
  assertEquals(frame.error?.code, JSON_RPC_PARSE_ERROR)
  input.end()
  await running
  assert(connection.closed)
})

Deno.test("un params que no es objeto no revienta el despacho", async () => {
  const input = controllableInput()
  const out = controllableOutput()
  const dispatcher: AcpDispatcher = {
    request(request) {
      if (request.params !== "texto") throw new AcpError(JSON_RPC_INVALID_PARAMS, "esperaba texto")
      return {}
    },
    notification() {},
  }
  const connection = new AcpConnection({ output: out.output, dispatcher })
  const running = connection.run(input.lines)
  input.push(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "x", params: "texto" }))
  const frame = await out.next()
  assertEquals(frame.result, {})
  input.end()
  await running
})
