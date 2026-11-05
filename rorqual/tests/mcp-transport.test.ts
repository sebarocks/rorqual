import { assertEquals, assertRejects } from "@std/assert"
import { HarnessError } from "../mod.ts"
import {
  childEnvironment,
  createHttpTransport,
  createStdioTransport,
  type McpProcess,
  type McpStdioPort,
} from "../src/mcp-transport.ts"
import type { JsonRpcMessage } from "../src/mcp-jsonrpc.ts"

class FakeProcess implements McpProcess {
  readonly writes: string[] = []
  readonly #chunks: Array<Uint8Array | null> = []
  readonly #waiters: Array<(value: Uint8Array | null) => void> = []
  #stderrController!: ReadableStreamDefaultController<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  readonly exited: Promise<number>
  #resolveExit!: (code: number) => void
  killed = false

  constructor() {
    this.stderr = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#stderrController = controller
      },
    })
    this.exited = new Promise<number>((resolve) => {
      this.#resolveExit = resolve
    })
  }

  write(bytes: Uint8Array): Promise<void> {
    this.writes.push(new TextDecoder().decode(bytes))
    return Promise.resolve()
  }

  read(): Promise<Uint8Array | null> {
    const value = this.#chunks.shift()
    if (value !== undefined) return Promise.resolve(value)
    return new Promise<Uint8Array | null>((resolve) => this.#waiters.push(resolve))
  }

  push(chunk: Uint8Array | null): void {
    const waiter = this.#waiters.shift()
    if (waiter !== undefined) {
      waiter(chunk)
      return
    }
    this.#chunks.push(chunk)
  }

  pushStderr(text: string): void {
    this.#stderrController.enqueue(new TextEncoder().encode(text))
  }

  kill(): void {
    if (this.killed) return
    this.killed = true
    this.push(null)
    this.#stderrController.close()
    this.#resolveExit(0)
  }
}

class FakePort implements McpStdioPort {
  readonly process = new FakeProcess()
  readonly spawned: Array<{ readonly env: Readonly<Record<string, string>> }> = []

  spawn(spec: { readonly env: Readonly<Record<string, string>> }): Promise<McpProcess> {
    this.spawned.push(spec)
    return Promise.resolve(this.process)
  }
}

const encoder = new TextEncoder()

function stdioTransport(options: {
  readonly maxLineBytes?: number
  readonly environment?: () => Readonly<Record<string, string>>
  readonly env?: Readonly<Record<string, string>>
  readonly onStderr?: (text: string) => void
} = {}) {
  const port = new FakePort()
  const transport = createStdioTransport({
    config: {
      kind: "stdio",
      command: "fake-server",
      args: ["--stdio"],
      cwd: "/tmp",
      ...(options.env === undefined ? {} : { env: options.env }),
    },
    port,
    ...(options.environment === undefined ? {} : { environment: options.environment }),
    maxLineBytes: options.maxLineBytes ?? 1_024,
    ...(options.onStderr === undefined ? {} : { onStderr: options.onStderr }),
  }).then((created) => ({ transport: created, port }))
  return transport
}

Deno.test("childEnvironment filtra credenciales y RORQUAL, y conserva PATH", () => {
  assertEquals(
    childEnvironment(
      {
        PATH: "/bin",
        HOME: "/home/dev",
        GITHUB_TOKEN: "secret",
        DB_PASSWORD: "secret",
        API_SECRET: "secret",
        RORQUAL_SESSION: "x",
        LANG: "es_ES.UTF-8",
      },
      { GITHUB_TOKEN: "explicit", EXTRA: "1" },
    ),
    {
      PATH: "/bin",
      HOME: "/home/dev",
      LANG: "es_ES.UTF-8",
      GITHUB_TOKEN: "explicit",
      EXTRA: "1",
    },
  )
})

Deno.test("el transporte stdio escribe una línea por mensaje y lee tramos partidos", async () => {
  const { transport, port } = await stdioTransport({ env: { EXTRA: "1" } })
  const iterator = transport.messages[Symbol.asyncIterator]()

  await transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  assertEquals(port.process.writes, ['{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'])

  port.process.push(encoder.encode('{"jsonrpc":"2.0","id":1,'))
  port.process.push(encoder.encode('"result":{"tools":[]}}\n'))
  assertEquals(await iterator.next(), {
    value: { jsonrpc: "2.0", id: 1, result: { tools: [] } },
    done: false,
  })

  await transport.close()
  assertEquals(port.process.killed, true)
  assertEquals(await iterator.next(), { value: undefined, done: true })
})

Deno.test("el transporte stdio falla con JSON inválido y con una línea sobre el tope", async () => {
  const invalid = await stdioTransport()
  const invalidIterator = invalid.transport.messages[Symbol.asyncIterator]()
  invalid.port.process.push(encoder.encode("not json\n"))
  await assertRejects(() => invalidIterator.next(), HarnessError)
  await invalid.transport.close()

  const oversized = await stdioTransport({ maxLineBytes: 5 })
  const oversizedIterator = oversized.transport.messages[Symbol.asyncIterator]()
  oversized.port.process.push(encoder.encode('{"a":1}\n'))
  await assertRejects(() => oversizedIterator.next(), HarnessError)
  await oversized.transport.close()
})

Deno.test("el transporte stdio consume el stderr y no lo deja bloquear", async () => {
  let diagnostics = ""
  const { transport, port } = await stdioTransport({
    onStderr: (text) => diagnostics += text,
  })
  port.process.pushStderr("starting server\n")
  await new Promise((resolve) => setTimeout(resolve, 0))
  assertEquals(diagnostics, "starting server\n")
  await transport.close()
})

Deno.test("el transporte stdio proyecta el entorno filtrado al puerto", async () => {
  const { transport, port } = await stdioTransport({
    environment: () => ({ PATH: "/bin", GITHUB_TOKEN: "secret" }),
    env: { EXTRA: "1" },
  })
  assertEquals(port.spawned[0]?.env, { PATH: "/bin", EXTRA: "1" })
  await transport.close()
})

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  })
}

Deno.test("el transporte HTTP enruta una respuesta JSON al peer", async () => {
  const calls: RequestInit[] = []
  const fakeFetch: typeof fetch = (_input, init) => {
    calls.push(init ?? {})
    return Promise.resolve(jsonResponse({ jsonrpc: "2.0", id: 1, result: { tools: [] } }))
  }
  const transport = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: fakeFetch,
  })
  const iterator = transport.messages[Symbol.asyncIterator]()
  await transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  assertEquals(await iterator.next(), {
    value: { jsonrpc: "2.0", id: 1, result: { tools: [] } },
    done: false,
  })
  assertEquals(calls[0]?.method, "POST")
  assertEquals((calls[0]?.headers as Record<string, string>)["content-type"], "application/json")
  await transport.close()
})

Deno.test("el transporte HTTP entiende SSE y conserva Mcp-Session-Id", async () => {
  const calls: RequestInit[] = []
  const fakeFetch: typeof fetch = (_input, init) => {
    calls.push(init ?? {})
    if (calls.length === 1) {
      return Promise.resolve(
        new Response('data: {"jsonrpc":"2.0","id":7,"result":{"content":[]}}\n\n', {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "mcp-session-id": "session-1",
          },
        }),
      )
    }
    return Promise.resolve(new Response(null, { status: 202 }))
  }
  const transport = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: fakeFetch,
  })
  const iterator = transport.messages[Symbol.asyncIterator]()
  await transport.send({ jsonrpc: "2.0", id: 7, method: "tools/call", params: {} })
  assertEquals(await iterator.next(), {
    value: { jsonrpc: "2.0", id: 7, result: { content: [] } },
    done: false,
  })

  await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" })
  assertEquals(
    (calls[1]?.headers as Record<string, string>)["mcp-session-id"],
    "session-1",
  )
  await transport.close()
})

Deno.test("el transporte HTTP rechaza redirects y respuestas de error", async () => {
  const redirect = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: () => Promise.resolve(new Response(null, { status: 302, headers: { location: "/x" } })),
  })
  await assertRejects(
    () => redirect.send({ jsonrpc: "2.0", method: "notifications/initialized" }),
    HarnessError,
  )

  const failure = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: () => Promise.resolve(new Response("nope", { status: 500 })),
  })
  await assertRejects(
    () => failure.send({ jsonrpc: "2.0", method: "notifications/initialized" }),
    HarnessError,
  )
})

Deno.test("el transporte HTTP falla si el cuerpo supera el tope", async () => {
  const transport = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: () => Promise.resolve(jsonResponse({ jsonrpc: "2.0", id: 1, result: {} })),
    maxResponseBytes: 8,
  })
  const iterator = transport.messages[Symbol.asyncIterator]()
  await transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  await assertRejects(() => iterator.next(), HarnessError)
  await transport.close()
})

Deno.test("el transporte HTTP acepta un body JSON con varios mensajes", async () => {
  const messages: JsonRpcMessage[] = [
    { jsonrpc: "2.0", id: 3, result: {} },
    { jsonrpc: "2.0", method: "notifications/tools/list_changed" },
  ]
  const transport = createHttpTransport({
    config: { kind: "http", url: "https://mcp.example.test/mcp" },
    fetch: () => Promise.resolve(jsonResponse(messages)),
  })
  const iterator = transport.messages[Symbol.asyncIterator]()
  await transport.send({ jsonrpc: "2.0", id: 3, method: "tools/list" })
  assertEquals((await iterator.next()).value, messages[0])
  assertEquals((await iterator.next()).value, messages[1])
  await transport.close()
})
