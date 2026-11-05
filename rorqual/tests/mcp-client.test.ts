import { assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert"
import { HarnessError } from "../mod.ts"
import {
  createMcpClient,
  MCP_PROTOCOL_VERSION,
  type McpServerConfig,
  publicToolName,
} from "../src/mcp-client.ts"
import type {
  JsonRpcFailure,
  JsonRpcId,
  JsonRpcMessage,
  JsonRpcRequest,
  JsonRpcSuccess,
} from "../src/mcp-jsonrpc.ts"

interface FakeTool {
  readonly name: string
  readonly description?: string
  readonly inputSchema?: unknown
}

class FakeServer {
  initializeError: { readonly code: number; readonly message: string } | undefined
  callError: { readonly code: number; readonly message: string } | undefined
  tools: FakeTool[] = [{
    name: "search",
    description: "Search things",
    inputSchema: { type: "object" },
  }]
  pages: FakeTool[][] | undefined
  callResult: unknown = { content: [{ type: "text", text: "ok" }] }
  listChangedOnCall = false
  failNextList = false
  initialized = false
  calls = 0
  callDelayMs = 0
  readonly requests: JsonRpcMessage[] = []

  readonly fetchImpl: typeof fetch = async (_input, init) => {
    this.calls += 1
    const message = JSON.parse(String(init?.body)) as JsonRpcMessage
    this.requests.push(message)
    if (!Object.hasOwn(message, "id")) {
      if ("method" in message && message.method === "notifications/initialized") {
        this.initialized = true
      }
      return new Response(null, { status: 202 })
    }
    const request = message as JsonRpcRequest
    if (this.callDelayMs > 0 && request.method === "tools/call") {
      await new Promise((resolve) => setTimeout(resolve, this.callDelayMs))
    }
    const response = this.respond(request)
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }

  respond(request: JsonRpcRequest): JsonRpcMessage | readonly JsonRpcMessage[] {
    if (request.method === "initialize") {
      if (this.initializeError !== undefined) {
        return failure(request.id, this.initializeError.code, this.initializeError.message)
      }
      return success(request.id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "fake", version: "1.0.0" },
      })
    }
    if (request.method === "tools/list") {
      if (this.failNextList) {
        this.failNextList = false
        return failure(request.id, -32603, "list failed")
      }
      const params = isRecord(request.params) ? request.params : {}
      const cursor = typeof params.cursor === "string" ? Number(params.cursor) : 0
      const pages = this.pages ?? [this.tools]
      const tools = (pages[cursor] ?? []).map(toWireTool)
      const nextCursor = cursor + 1 < pages.length ? String(cursor + 1) : undefined
      return success(request.id, {
        tools,
        ...(nextCursor === undefined ? {} : { nextCursor }),
      })
    }
    if (request.method === "tools/call") {
      if (this.callError !== undefined) {
        return failure(request.id, this.callError.code, this.callError.message)
      }
      const response = success(request.id, this.callResult)
      if (!this.listChangedOnCall) return response
      this.listChangedOnCall = false
      return [response, { jsonrpc: "2.0", method: "notifications/tools/list_changed" }]
    }
    return failure(request.id, -32601, "method not found")
  }
}

function toWireTool(tool: FakeTool): unknown {
  return {
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    inputSchema: tool.inputSchema ?? { type: "object" },
  }
}

function success(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result }
}

function failure(id: JsonRpcId, code: number, message: string): JsonRpcFailure {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function httpServer(serverName: string, extra: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    serverName,
    transport: { kind: "http", url: `https://${serverName}.test/mcp` },
    ...extra,
  }
}

function clientFor(server: FakeServer, serverName = "fake", extra: Partial<McpServerConfig> = {}) {
  return createMcpClient({
    servers: [httpServer(serverName, extra)],
    fetch: server.fetchImpl,
  })
}

async function waitFor(condition: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition was not met before the deadline")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

Deno.test("createMcpClient valida la configuración sin conectar", () => {
  const fetchImpl: typeof fetch = () => Promise.reject(new Error("must not connect"))
  assertThrows(() => createMcpClient({ servers: [], fetch: fetchImpl }), Error, "at least one")
  assertThrows(
    () => createMcpClient({ servers: [httpServer("a"), httpServer("a")], fetch: fetchImpl }),
    Error,
    "Duplicate",
  )
  assertThrows(
    () =>
      createMcpClient({
        servers: [{ ...httpServer("a"), serverName: "bad name" }],
        fetch: fetchImpl,
      }),
    TypeError,
    "Invalid MCP serverName",
  )
  assertThrows(
    () =>
      createMcpClient({
        servers: [{ serverName: "a", transport: { kind: "stdio", command: "x", cwd: "/" } }],
        fetch: fetchImpl,
      }),
    Error,
    "stdio port",
  )
  assertThrows(
    () =>
      createMcpClient({
        servers: [{ serverName: "a", transport: { kind: "http", url: "http://example.test/mcp" } }],
        fetch: fetchImpl,
      }),
    TypeError,
    "requires https",
  )
  assertThrows(
    () => createMcpClient({ servers: [httpServer("a", { callTimeoutMs: 0 })], fetch: fetchImpl }),
    RangeError,
    "callTimeoutMs",
  )
  assertThrows(
    () =>
      createMcpClient({
        servers: [{ ...httpServer("a"), exposure: "hidden" as "direct" }],
        fetch: fetchImpl,
      }),
    TypeError,
    "exposure",
  )
})

Deno.test("start hace initialize, initialized y tools/list, y publica el catálogo", async () => {
  const server = new FakeServer()
  const client = clientFor(server)
  assertEquals(server.calls, 0)

  await client.start()
  assertEquals(client.status("fake"), "ready")
  assertEquals(client.tools("fake").map((tool) => tool.publicName), ["mcp__fake__search"])
  assertEquals(client.tools("fake")[0]?.exposure, "direct")
  assertEquals(client.tools("fake")[0]?.readOnly, false)
  assertEquals(server.initialized, true)
  assertEquals(client.servers, [{ serverName: "fake", status: "ready", toolCount: 1 }])

  const methods = server.requests.flatMap((message) =>
    Object.hasOwn(message, "method") ? [(message as JsonRpcRequest).method] : []
  )
  assertEquals(methods, ["initialize", "notifications/initialized", "tools/list"])

  const initialize = server.requests.find((message) =>
    Object.hasOwn(message, "method") && (message as JsonRpcRequest).method === "initialize"
  ) as JsonRpcRequest
  assertEquals(initialize.params, {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "rorqual", version: "0.1.0" },
  })
  await client.dispose()
  assertEquals(client.status("fake"), "closed")
  assertEquals(client.tools(), [])
})

Deno.test("start sigue los cursores de tools/list", async () => {
  const server = new FakeServer()
  server.pages = [
    [{ name: "a", inputSchema: { type: "object" } }, {
      name: "b",
      inputSchema: { type: "object" },
    }],
    [{ name: "c", inputSchema: { type: "object" } }],
  ]
  const client = clientFor(server)
  await client.start()
  assertEquals(client.tools().map((tool) => tool.rawName), ["a", "b", "c"])
  const lists = server.requests.filter((message) =>
    Object.hasOwn(message, "method") && (message as JsonRpcRequest).method === "tools/list"
  ) as JsonRpcRequest[]
  assertEquals(lists.length, 2)
  assertEquals(lists[1]?.params, { cursor: "1" })
  await client.dispose()
})

Deno.test("readOnlyTools y exposure se reflejan en el descriptor", async () => {
  const server = new FakeServer()
  const client = clientFor(server, "fake", {
    exposure: "deferred",
    readOnlyTools: ["search"],
  })
  await client.start()
  const descriptor = client.tools()[0]
  assertEquals(descriptor?.exposure, "deferred")
  assertEquals(descriptor?.readOnly, true)
  await client.dispose()
})

Deno.test("call envía el nombre crudo y devuelve el resultado validado", async () => {
  const server = new FakeServer()
  const client = clientFor(server)
  await client.start()
  const result = await client.call("fake", "search", { query: "x" })
  assertEquals(result, { content: [{ type: "text", text: "ok" }] })
  const call = server.requests.find((message) =>
    Object.hasOwn(message, "method") && (message as JsonRpcRequest).method === "tools/call"
  ) as JsonRpcRequest
  assertEquals(call.params, { name: "search", arguments: { query: "x" } })
  await client.dispose()
})

Deno.test("call falla cerrado con un nombre desconocido y con un error del servidor", async () => {
  const server = new FakeServer()
  const client = clientFor(server)
  await client.start()
  const before = server.requests.length
  const unknown = await client.call("fake", "missing", {}).then(
    () => undefined,
    (error: unknown) => error,
  )
  if (!(unknown instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(unknown.code, "not_found")
  assertEquals(server.requests.length, before)

  server.callError = { code: -32602, message: "bad arguments" }
  const failed = await client.call("fake", "search", {}).then(
    () => undefined,
    (error: unknown) => error,
  )
  if (!(failed instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(failed.code, "invalid_input")
  await client.dispose()
})

Deno.test("call respeta el plazo aunque el POST siga esperando", async () => {
  const server = new FakeServer()
  server.callDelayMs = 50
  const client = clientFor(server, "fake", { callTimeoutMs: 10 })
  await client.start()
  const error = await client.call("fake", "search", {}).then(
    () => undefined,
    (failure: unknown) => failure,
  )
  if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(error.code, "timeout")
  await client.dispose()
})

Deno.test("tools/list_changed resincroniza y avisa del cambio", async () => {
  const server = new FakeServer()
  const client = clientFor(server)
  const changed: string[] = []
  client.onToolsChanged((serverName) => changed.push(serverName))
  await client.start()

  server.tools = [{ name: "other", inputSchema: { type: "object" } }]
  server.listChangedOnCall = true
  await client.call("fake", "search", {})
  await waitFor(() => client.tools().some((tool) => tool.rawName === "other"))
  assertEquals(client.tools().map((tool) => tool.rawName), ["other"])
  assertEquals(changed.at(-1), "fake")
  await client.dispose()
})

Deno.test("una resincronización que falla conserva la generación anterior", async () => {
  const server = new FakeServer()
  const errors: unknown[] = []
  const clientWithErrors = createMcpClient({
    servers: [httpServer("fake")],
    fetch: server.fetchImpl,
    onError: (error) => errors.push(error),
  })
  await clientWithErrors.start()
  server.tools = [{ name: "other", inputSchema: { type: "object" } }]
  server.failNextList = true
  server.listChangedOnCall = true
  await clientWithErrors.call("fake", "search", {})
  await waitFor(() => errors.length > 0)
  assertEquals(clientWithErrors.tools().map((tool) => tool.rawName), ["search"])
  await clientWithErrors.dispose()
})

Deno.test("un servidor opcional que falla no impide arrancar; uno obligatorio sí", async () => {
  const bad = new FakeServer()
  bad.initializeError = { code: -32603, message: "no" }
  const optional = clientFor(bad, "bad", { optional: true })
  await optional.start()
  assertEquals(optional.status("bad"), "failed")
  assertEquals(optional.tools(), [])
  await optional.dispose()

  const required = clientFor(bad, "bad")
  await assertRejects(() => required.start(), HarnessError)
  assertEquals(required.status("bad"), "failed")
})

Deno.test("dispose cierra el catálogo y las llamadas fallan cerrado", async () => {
  const server = new FakeServer()
  const client = clientFor(server)
  await client.start()
  await client.dispose()
  assertEquals(client.status("fake"), "closed")
  const error = await client.call("fake", "search", {}).then(
    () => undefined,
    (failure: unknown) => failure,
  )
  if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(error.code, "conflict")
})

Deno.test("publicToolName es determinista, cabe en 64 caracteres y desambigua", async () => {
  assertEquals(await publicToolName("github", "create_issue"), "mcp__github__create_issue")

  const dotted = await publicToolName("srv", "a.b")
  assertEquals(/^[A-Za-z0-9_-]{1,64}$/.test(dotted), true)
  assertEquals(await publicToolName("srv", "a.b"), dotted)
  assertNotEquals(dotted, await publicToolName("srv", "a_b"))

  const long = await publicToolName("srv", "x".repeat(100))
  assertEquals(long.length, 64)
  assertEquals(await publicToolName("srv", "x".repeat(100)), long)
})
