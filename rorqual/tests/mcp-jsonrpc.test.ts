import { assertEquals, assertThrows } from "@std/assert"
import { HarnessError } from "../mod.ts"
import {
  encodeJsonRpcMessage,
  isJsonRpcNotification,
  isJsonRpcResponse,
  JSON_RPC_METHOD_NOT_FOUND,
  JsonRpcError,
  type JsonRpcFailure,
  JsonRpcPeer,
  type JsonRpcRequest,
  LineFramer,
  readJsonRpcMessage,
} from "../src/mcp-jsonrpc.ts"
import { flush, MemoryTransport } from "./support/mcp.ts"

Deno.test("readJsonRpcMessage acepta peticiones, notificaciones y respuestas", () => {
  assertEquals(
    readJsonRpcMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/list",
      params: { cursor: "a" },
    }),
    { jsonrpc: "2.0", id: 7, method: "tools/list", params: { cursor: "a" } },
  )

  assertEquals(
    readJsonRpcMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
    { jsonrpc: "2.0", method: "notifications/initialized" },
  )

  assertEquals(
    readJsonRpcMessage({ jsonrpc: "2.0", id: "srv-1", result: null }),
    { jsonrpc: "2.0", id: "srv-1", result: null },
  )

  assertEquals(
    readJsonRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      error: { code: -32602, message: "bad params", data: { field: "name" } },
    }),
    {
      jsonrpc: "2.0",
      id: 2,
      error: { code: -32602, message: "bad params", data: { field: "name" } },
    },
  )
})

Deno.test("readJsonRpcMessage rechaza formas que no cumplen el protocolo", () => {
  for (
    const value of [
      null,
      [],
      "2.0",
      { id: 1, method: "x" },
      { jsonrpc: "1.0", id: 1, method: "x" },
      { jsonrpc: "2.0", id: 1 },
      { jsonrpc: "2.0", id: 1, method: "" },
      { jsonrpc: "2.0", id: null, method: "x" },
      { jsonrpc: "2.0", id: 1, error: { code: "x", message: "y" } },
      { jsonrpc: "2.0", id: 1, error: { code: -1 } },
    ]
  ) {
    assertThrows(() => readJsonRpcMessage(value), TypeError)
  }
})

Deno.test("encodeJsonRpcMessage no añade salto y conserva el mensaje", () => {
  const message = { jsonrpc: "2.0" as const, id: 3, method: "tools/call", params: { name: "a" } }
  const encoded = encodeJsonRpcMessage(message)
  assertEquals(encoded.includes("\n"), false)
  assertEquals(readJsonRpcMessage(JSON.parse(encoded)), message)
})

Deno.test("isJsonRpcResponse e isJsonRpcNotification distinguen por la forma", () => {
  const response = readJsonRpcMessage({ jsonrpc: "2.0", id: 1, result: {} })
  const notification = readJsonRpcMessage({ jsonrpc: "2.0", method: "x" })
  const request = readJsonRpcMessage({ jsonrpc: "2.0", id: 1, method: "x" })
  assertEquals(isJsonRpcResponse(response), true)
  assertEquals(isJsonRpcNotification(notification), true)
  assertEquals(isJsonRpcResponse(request), false)
  assertEquals(isJsonRpcNotification(request), false)
})

Deno.test("LineFramer entrega líneas completas troceadas y con CRLF", () => {
  const framer = new LineFramer(1024)
  const encoder = new TextEncoder()
  assertEquals(framer.push(encoder.encode('{"a":1}\n{"b":2}\n')), ['{"a":1}', '{"b":2}'])
  assertEquals(framer.push(encoder.encode('{"c":')), [])
  assertEquals(framer.push(encoder.encode("3}\r\n\r\n")), ['{"c":3}'])
  assertEquals(framer.push(encoder.encode('{"d":4}')), [])
  assertEquals(framer.end(), '{"d":4}')
  assertEquals(framer.end(), undefined)
})

Deno.test("LineFramer mide bytes, admite UTF-8 y rechaza una línea sobre el tope", () => {
  const framer = new LineFramer(4)
  const encoder = new TextEncoder()
  // «ñ» ocupa dos bytes y el salto no cuenta.
  assertEquals(framer.push(encoder.encode("ñ\n")), ["ñ"])

  const tight = new LineFramer(3)
  assertThrows(() => tight.push(encoder.encode("abcd\n")), HarnessError)
  // Un tramo sin salto que ya supera el tope se rechaza antes de acumular más.
  const partial = new LineFramer(3)
  assertThrows(() => partial.push(encoder.encode("abcd")), HarnessError)
})

Deno.test("el peer correlaciona peticiones y notificaciones", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()

  const first = peer.request("tools/list", { cursor: "a" }, { timeoutMs: 1_000 })
  await flush()
  const sent = transport.sent[0] as JsonRpcRequest
  assertEquals(sent.id, 1)
  assertEquals(sent.method, "tools/list")
  assertEquals(sent.params, { cursor: "a" })

  transport.push({ jsonrpc: "2.0", id: 1, result: { tools: [] } })
  assertEquals(await first, { tools: [] })

  await peer.notify("notifications/initialized")
  assertEquals(transport.sent[1], { jsonrpc: "2.0", method: "notifications/initialized" })
  await peer.close()
})

Deno.test("el peer entrega las notificaciones del servidor", async () => {
  const transport = new MemoryTransport()
  const seen: string[] = []
  const peer = new JsonRpcPeer(transport, {
    onNotification: (message) => seen.push(message.method),
  })
  peer.start()
  transport.push({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })
  transport.push({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info" } })
  await flush()
  assertEquals(seen, ["notifications/tools/list_changed", "notifications/message"])
  await peer.close()
})

Deno.test("el peer responde a ping y rechaza las peticiones que no declara", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()

  transport.push({ jsonrpc: "2.0", id: "srv-1", method: "ping" })
  await flush()
  assertEquals(transport.sent.at(-1), { jsonrpc: "2.0", id: "srv-1", result: {} })

  transport.push({ jsonrpc: "2.0", id: "srv-2", method: "sampling/createMessage" })
  await flush()
  const failure = transport.sent.at(-1) as JsonRpcFailure
  assertEquals(failure.error.code, JSON_RPC_METHOD_NOT_FOUND)
  await peer.close()
})

Deno.test("un plazo rechaza con timeout, cancela y descarta la respuesta tardía", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()

  const request = peer.request("tools/call", {}, { timeoutMs: 10 })
  await flush()
  const id = (transport.sent[0] as JsonRpcRequest).id
  const error = await request.then(() => undefined, (failure: unknown) => failure)
  if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(error.code, "timeout")

  const cancelled = transport.sent.find((message) =>
    "method" in message && message.method === "notifications/cancelled"
  )
  assertEquals(cancelled !== undefined, true)

  // La respuesta del servidor llega después del plazo: se descarta y la conexión sigue viva.
  transport.push({ jsonrpc: "2.0", id, result: { content: [] } })
  await flush()
  assertEquals(peer.closed, false)
  await peer.close()
})

Deno.test("abortar una petición la rechaza y envía la cancelación", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()
  const controller = new AbortController()
  const request = peer.request("tools/call", {}, { signal: controller.signal })
  await flush()
  controller.abort()
  const error = await request.then(() => undefined, (failure: unknown) => failure)
  if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(error.code, "conflict")
  const cancelled = transport.sent.find((message) =>
    "method" in message && message.method === "notifications/cancelled"
  )
  assertEquals(cancelled !== undefined, true)
  await peer.close()
})

Deno.test("cerrar el peer rechaza las peticiones pendientes", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()
  const request = peer.request("tools/list", {}, { timeoutMs: 1_000 })
  await flush()
  await peer.close()
  const error = await request.then(() => undefined, (failure: unknown) => failure)
  if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
  assertEquals(error.code, "conflict")
  assertEquals(peer.closed, true)
})

Deno.test("una respuesta con id desconocido cierra la conexión", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()
  transport.push({ jsonrpc: "2.0", id: 99, result: null })
  await flush()
  assertEquals(peer.closed, true)
  await peer.close()
})

Deno.test("una respuesta duplicada cierra la conexión después de resolver la primera", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()
  const request = peer.request("tools/list", {}, { timeoutMs: 1_000 })
  await flush()
  const id = (transport.sent[0] as JsonRpcRequest).id
  transport.push({ jsonrpc: "2.0", id, result: {} })
  assertEquals(await request, {})
  transport.push({ jsonrpc: "2.0", id, result: {} })
  await flush()
  assertEquals(peer.closed, true)
  await peer.close()
})

Deno.test("un error JSON-RPC del servidor llega como JsonRpcError", async () => {
  const transport = new MemoryTransport()
  const peer = new JsonRpcPeer(transport)
  peer.start()
  const request = peer.request("tools/call", {}, { timeoutMs: 1_000 })
  await flush()
  const id = (transport.sent[0] as JsonRpcRequest).id
  transport.push({ jsonrpc: "2.0", id, error: { code: -32602, message: "unknown tool" } })
  const error = await request.then(() => undefined, (failure: unknown) => failure)
  if (!(error instanceof JsonRpcError)) throw new Error("expected a JsonRpcError")
  assertEquals(error.code, -32602)
  assertEquals(error.message, "unknown tool")
  await peer.close()
})
