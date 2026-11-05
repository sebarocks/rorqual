/**
 * Servidor MCP mínimo para el smoke de stdio (M12.2).
 *
 * Habla JSON-RPC por líneas, como el transporte real: `initialize`, `tools/list` con una tool
 * `echo` y `tools/call`. No lee archivos ni red; solo stdin y stdout. El smoke lo lanza con el
 * propio runtime para ejercitar `McpStdioPort` de la plataforma, no un transporte falso.
 */
const encoder = new TextEncoder()
const decoder = new TextDecoder()

const INITIALIZE = {
  protocolVersion: "2025-06-18",
  capabilities: { tools: {} },
  serverInfo: { name: "rorqual-stub", version: "1.0.0" },
}

const TOOLS = [
  {
    name: "echo",
    description: "Devuelve el texto recibido con el prefijo echo.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
      additionalProperties: false,
    },
  },
]

async function write(message: unknown): Promise<void> {
  await Deno.stdout.write(encoder.encode(`${JSON.stringify(message)}\n`))
}

async function respond(line: string): Promise<void> {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return
  }
  if (!isRecord(value) || typeof value.method !== "string") return
  const method = value.method
  const id = value.id
  // Las notificaciones del cliente no llevan `id` y no se responden.
  if (id === undefined) return
  if (typeof id !== "number" && typeof id !== "string") return

  if (method === "initialize") {
    await write({ jsonrpc: "2.0", id, result: INITIALIZE })
    return
  }
  if (method === "ping") {
    await write({ jsonrpc: "2.0", id, result: {} })
    return
  }
  if (method === "tools/list") {
    await write({ jsonrpc: "2.0", id, result: { tools: TOOLS } })
    return
  }
  if (method === "tools/call") {
    const params = isRecord(value.params) ? value.params : {}
    const name = params.name
    const args = isRecord(params.arguments) ? params.arguments : {}
    if (name !== "echo") {
      await write({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${String(name)}` },
      })
      return
    }
    const text = typeof args.text === "string" ? args.text : ""
    await write({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: `echo: ${text}` }] },
    })
    return
  }
  await write({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

let buffer = ""
for await (const chunk of Deno.stdin.readable) {
  buffer += decoder.decode(chunk, { stream: true })
  let newline = buffer.indexOf("\n")
  while (newline !== -1) {
    const line = buffer.slice(0, newline).replace(/\r$/, "")
    buffer = buffer.slice(newline + 1)
    if (line.length > 0) await respond(line)
    newline = buffer.indexOf("\n")
  }
}
