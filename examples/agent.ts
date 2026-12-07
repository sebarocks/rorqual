/**
 * Ejemplo ejecutable del harness mínimo (Fase 5 en curso).
 *
 *   deno run examples/agent.ts
 *
 * Usa un LLM simulado: primero solicita una tool de suma y después devuelve el resultado.
 * No requiere API key ni acceso a la red.
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  type Llm,
  llmProvider,
  memorySessionProvider,
  toolsProvider,
} from "@rorqual/harness"

const ctx = Context.create()

const llm: Llm = {
  complete({ messages }) {
    const result = messages.findLast((message) => message.role === "tool")
    if (result) return Promise.resolve({ content: `El resultado es ${result.content}.` })

    return Promise.resolve({
      content: "Voy a sumar los dos números.",
      toolCalls: [{
        id: "sum-1",
        name: "sum",
        input: { a: 20, b: 22 },
      }],
    })
  },
}

const providers = [
  ctx.use(llmProvider(llm)),
  ctx.use(toolsProvider([{
    name: "sum",
    description: "Suma dos números.",
    inputSchema: {
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
    },
    execute(input) {
      const { a, b } = input as { a: number; b: number }
      return a + b
    },
  }])),
  ctx.use(memorySessionProvider()),
]
await Promise.all(providers.map((fiber) => fiber.await()))

const agentFiber = ctx.use(agentComponent())
await agentFiber.await()

console.log(await ctx.agent.run("¿Cuánto es 20 + 22?"))
console.log("Transcripción:")
for (const message of ctx.session.messages()) {
  console.log(`  ${message.role}: ${message.content}`)
}

await ctx.fiber.dispose()
