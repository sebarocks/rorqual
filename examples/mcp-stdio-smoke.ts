/**
 * Smoke real de MCP por stdio (M12.2).
 *
 * Lanza `examples/mcp-server-stub.ts` con `denoMcpStdio`, hace `initialize`, descubre la tool
 * `echo` y la llama. No usa transporte falso: lo que se prueba es el puerto de la plataforma, el
 * framing por líneas y el cliente completos.
 *
 *   deno task smoke:mcp
 */
import { Context } from "@rorqual/harness"
import {
  approvalComponent,
  createMcpClient,
  eventsComponent,
  mcpToolsComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoMcpStdio } from "@rorqual/platform-deno"

const stub = new URL("./mcp-server-stub.ts", import.meta.url)
const client = createMcpClient({
  servers: [{
    serverName: "stub",
    transport: {
      kind: "stdio",
      command: Deno.execPath(),
      args: ["run", stub.pathname],
      cwd: Deno.cwd(),
      env: {},
    },
  }],
  stdio: denoMcpStdio,
  onError: (error, serverName) => console.error(`[mcp:${serverName}]`, error),
})

try {
  await client.start()
  const tools = client.tools()
  if (tools.length !== 1 || tools[0]?.rawName !== "echo") {
    throw new Error(`unexpected tools: ${tools.map((tool) => tool.rawName).join(", ")}`)
  }
  const result = await client.call("stub", "echo", { text: "hola" })
  const block = result.content[0]
  if (!isRecord(block) || block.type !== "text" || block.text !== "echo: hola") {
    throw new Error(`unexpected result: ${JSON.stringify(result)}`)
  }
  // La capa de sesión: registro de tools, aprobación por llamada y ejecución por el registro.
  const ctx = Context.create()
  try {
    await ctx.use(eventsComponent()).await()
    await ctx.use(approvalComponent({ policy: () => "allow" })).await()
    await ctx.use(toolsProvider([], { events: ctx.events, sessionId: "mcp-smoke" })).await()
    const fiber = ctx.use(mcpToolsComponent(client))
    await fiber.await()
    const viaTool = await ctx.tools.execute("mcp__stub__echo", { text: "mundo" })
    if (viaTool !== "echo: mundo") throw new Error(`unexpected tool result: ${String(viaTool)}`)
    console.log(`mcp stdio smoke ok: ${tools[0].publicName} → ${block.text} | ${String(viaTool)}`)
  } finally {
    await ctx.fiber.dispose()
  }
} finally {
  await client.dispose()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
