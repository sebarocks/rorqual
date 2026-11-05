/**
 * Smoke real de MCP por HTTP (M12.4).
 *
 * Levanta un servidor MCP mínimo en loopback y lo recorre con el cliente: `initialize` con
 * `Mcp-Session-Id`, `tools/list` por SSE y `tools/call` por JSON. El servidor rechaza cualquier
 * petición posterior sin la sesión, así que el smoke prueba que el transporte la conserva.
 *
 *   deno task smoke:mcp-http
 */
import { createMcpClient } from "@rorqual/harness"

const SESSION = "session-http-1"

const INITIALIZE = {
  protocolVersion: "2025-06-18",
  capabilities: { tools: {} },
  serverInfo: { name: "rorqual-http-stub", version: "1.0.0" },
}

const TOOLS = [
  {
    name: "echo",
    description: "Devuelve el texto recibido con el prefijo http echo.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
      additionalProperties: false,
    },
  },
]

const server = Deno.serve({ hostname: "127.0.0.1", port: 0 }, async (request) => {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  let message: unknown
  try {
    message = await request.json()
  } catch {
    return new Response("invalid json", { status: 400 })
  }
  if (!isRecord(message) || typeof message.method !== "string") {
    return new Response("invalid message", { status: 400 })
  }
  const id = message.id
  if (message.method === "initialize") {
    return json({ jsonrpc: "2.0", id, result: INITIALIZE }, { "mcp-session-id": SESSION })
  }
  if (request.headers.get("mcp-session-id") !== SESSION) {
    return new Response("missing Mcp-Session-Id", { status: 400 })
  }
  if (id === undefined) return new Response(null, { status: 202 })
  if (message.method === "tools/list") {
    // SSE: un mensaje por `data:` y cierre. Es el camino que el transporte tiene que parsear.
    const body = `data: ${JSON.stringify({ jsonrpc: "2.0", id, result: { tools: TOOLS } })}\n\n`
    return new Response(body, { headers: { "content-type": "text/event-stream" } })
  }
  if (message.method === "tools/call") {
    const params = isRecord(message.params) ? message.params : {}
    const args = isRecord(params.arguments) ? params.arguments : {}
    const text = typeof args.text === "string" ? args.text : ""
    return json({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: `http echo: ${text}` }] },
    })
  }
  return json({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${message.method}` },
  })
})

const address = server.addr as Deno.NetAddr
const client = createMcpClient({
  servers: [{
    serverName: "http-stub",
    transport: { kind: "http", url: `http://127.0.0.1:${address.port}/mcp` },
  }],
  onError: (error, serverName) => console.error(`[mcp:${serverName}]`, error),
})

try {
  await client.start()
  const tools = client.tools()
  if (tools.length !== 1 || tools[0]?.rawName !== "echo") {
    throw new Error(`unexpected tools: ${tools.map((tool) => tool.rawName).join(", ")}`)
  }
  const result = await client.call("http-stub", "echo", { text: "hola" })
  const block = result.content[0]
  if (!isRecord(block) || block.type !== "text" || block.text !== "http echo: hola") {
    throw new Error(`unexpected result: ${JSON.stringify(result)}`)
  }
  console.log(`mcp http smoke ok: ${tools[0].publicName} → ${block.text}`)
} finally {
  await client.dispose()
  await server.shutdown()
}

function json(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...headers },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
