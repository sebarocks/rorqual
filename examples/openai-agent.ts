/**
 * Opt-in smoke test against an OpenAI-compatible endpoint.
 *
 *   OPENAI_API_KEY=... OPENAI_MODEL=... deno run --allow-env --allow-net examples/openai-agent.ts
 *
 * OPENAI_BASE_URL may point to a compatible gateway or local server.
 * This file is intentionally not part of the automated test suite.
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  calculateTool,
  memorySessionProvider,
  openAiCompatibleProvider,
  toolsProvider,
} from "@rorqual/harness"

const apiKey = Deno.env.get("OPENAI_API_KEY")
const model = Deno.env.get("OPENAI_MODEL")
if (!apiKey || !model) {
  throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL before running this example")
}

const baseUrl = Deno.env.get("OPENAI_BASE_URL")
const prompt = "What is 20 * (2 + 1)? Use the calculator tool."
const ctx = Context.create()

console.log("[setup] Configurando agente OpenAI-compatible")
console.log(`[setup] Modelo: ${model}`)
console.log(`[setup] Endpoint: ${baseUrl ?? "https://api.openai.com/v1 (default)"}`)

const providers = [
  ctx.use(openAiCompatibleProvider({
    apiKey,
    model,
    baseUrl,
  })),
  ctx.use(toolsProvider([calculateTool()])),
  ctx.use(memorySessionProvider({ maxMessages: 100 })),
]
console.log("[setup] Esperando a que estén listos el proveedor LLM, las tools y la memoria...")
await Promise.all(providers.map((fiber) => fiber.await()))
console.log("[setup] Providers listos; activando agente...")
const agent = ctx.use(agentComponent())
await agent.await()

try {
  console.log(`[user] ${prompt}`)
  console.log("[agent] Ejecutando... (puede hacer varias llamadas al modelo y usar tools)")
  const answer = await ctx.agent.run(prompt)
  console.log(`[assistant] ${answer}`)

  console.log("[trace] Transcripción completa:")
  for (const message of ctx.session.messages()) {
    const toolCalls = message.toolCalls?.map((call) =>
      `${call.name}(${JSON.stringify(call.input)})`
    ).join(", ")
    const label = message.name ? `${message.role}:${message.name}` : message.role
    console.log(
      `  [${label}] ${message.content || "(sin texto)"}${
        toolCalls ? ` | tool calls: ${toolCalls}` : ""
      }`,
    )
  }
} catch (error) {
  console.error("[error] Falló la ejecución del agente:", error)
  throw error
} finally {
  console.log("[cleanup] Cerrando contexto...")
  await ctx.fiber.dispose()
  console.log("[cleanup] Contexto cerrado")
}
