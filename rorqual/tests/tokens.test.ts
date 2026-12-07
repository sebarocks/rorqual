/**
 * Pruebas de M8, entrega E4.3: contabilidad de tokens.
 *
 * Cubren la estimación pura (4 chars/token), la lectura del uso del proveedor en `complete` y en el
 * stream, la persistencia en el mensaje `assistant`, el medidor de la sesión y la proyección de la
 * vista sin montar el árbol.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  estimateMessageTokens,
  estimateTextTokens,
  type Llm,
  type LlmStreamEvent,
  measureContext,
  openAiCompatibleProvider,
  promptComponent,
  sessionUsage,
  tokenMeterComponent,
  usageTokens,
  usageTotals,
} from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

function sseResponse(frames: readonly string[]): Response {
  const body = `${frames.map((frame) => `data: ${frame}`).join("\n\n")}\n\ndata: [DONE]\n\n`
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
}

Deno.test("la estimación usa 4 chars/token y cuenta tool calls y secciones", () => {
  assertEquals(estimateTextTokens("12345678"), 2)
  assertEquals(estimateTextTokens(""), 0)
  assertEquals(
    estimateMessageTokens({ role: "user", content: "12345678" }),
    2,
  )
  assertEquals(
    estimateMessageTokens({
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c", name: "tool", input: {} }],
    }),
    2,
  )
  assertEquals(
    estimateMessageTokens({ role: "system", content: "", sections: { a: "12345678" } }),
    3,
  )
})

Deno.test("measureContext parte del uso medido y estima la cola", () => {
  const context = [
    { role: "user" as const, content: "hola" },
    { role: "assistant" as const, content: "ok", usage: { input: 100, output: 20 } },
    { role: "user" as const, content: "12345678" },
  ]
  const measurement = measureContext(context, { limit: 1000 })
  // 120 del uso medido + 2 de la cola estimada.
  assertEquals(measurement.contextTokens, 122)
  assertEquals(measurement.lastUsage, { input: 100, output: 20 })
  assertEquals(measurement.limit, 1000)

  const estimated = measureContext([{ role: "user", content: "12345678" }], {
    tools: [],
  })
  assertEquals(estimated.contextTokens, 2)
  assertEquals(estimated.lastUsage, undefined)
})

Deno.test("usageTotals suma solo los usos medidos y usageTokens prefiere total", () => {
  const messages = [
    { role: "assistant" as const, content: "a", usage: { input: 10, output: 2 } },
    { role: "assistant" as const, content: "b", usage: { input: 5, output: 1, total: 9 } },
    { role: "user" as const, content: "c" },
  ]
  assertEquals(usageTotals(messages), { input: 15, output: 3 })
  assertEquals(usageTokens({ input: 10, output: 2 }), 12)
  assertEquals(usageTokens({ input: 10, output: 2, total: 9 }), 9)
})

Deno.test("el proveedor lee usage en complete y declara la ventana del modelo", async () => {
  const ctx = Context.create()
  const fetcher = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" } }],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 2,
            total_tokens: 12,
            prompt_tokens_details: { cached_tokens: 4 },
            completion_tokens_details: { reasoning_tokens: 1 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "test-key",
    model: "test-model",
    contextWindow: 128_000,
    fetch: fetcher,
  }))
  await fiber.await()
  try {
    const response = await ctx.llm.complete({
      messages: [{ role: "user", content: "hola" }],
      tools: [],
    })
    assertEquals(response, {
      content: "ok",
      usage: { input: 10, output: 2, total: 12, cachedInput: 4, reasoning: 1 },
    })
    assertEquals(ctx.llm.model, { name: "test-model", contextWindow: 128_000 })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el stream pide usage, lo captura y lo entrega en el cierre", async () => {
  let body!: Record<string, unknown>
  const ctx = Context.create()
  const fetcher = (_input: string | URL | Request, init?: RequestInit) => {
    body = JSON.parse(String(init?.body))
    return Promise.resolve(sseResponse([
      JSON.stringify({ choices: [{ delta: { content: "hola" } }] }),
      JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }),
    ]))
  }
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "test-key",
    model: "test-model",
    fetch: fetcher,
  }))
  await fiber.await()
  try {
    const events: LlmStreamEvent[] = []
    for await (
      const event
        of ctx.llm.stream?.({ messages: [{ role: "user", content: "hola" }], tools: [] }) ?? []
    ) {
      events.push(event)
    }
    assertEquals(events.filter((event) => event.type === "content").length > 0, true)
    const done = events.find((event) => event.type === "done")
    assert(done?.type === "done")
    assertEquals(done.response.usage, { input: 10, output: 2, total: 12 })
    assertEquals(body.stream_options, { include_usage: true })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el agente persiste el uso del proveedor en el mensaje assistant", async () => {
  const ctx = Context.create()
  const llm: Llm = {
    complete() {
      return Promise.resolve({ content: "ok", usage: { input: 7, output: 3 } })
    },
  }
  await installBase(ctx, llm)
  const { memorySessionProvider } = await import("../mod.ts")
  const sessionFiber = ctx.use(memorySessionProvider())
  await sessionFiber.await()
  const agentFiber = ctx.use(agentComponent())
  await agentFiber.await()
  try {
    await ctx.agent.run("hola")
    const assistant = ctx.session.messages().find((message) => message.role === "assistant")
    assertEquals(assistant?.usage, { input: 7, output: 3 })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el medidor de la sesión mide el contexto y suma los totales", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const llm: Llm = {
    model: { contextWindow: 64_000 },
    complete() {
      return Promise.resolve({ content: "ok", usage: { input: 20, output: 5 } })
    },
  }
  await installBase(ctx, llm)
  await installStorage(ctx, fileSystem, {
    composition: [
      promptComponent({ identity: "Base." }),
      tokenMeterComponent({ contextWindowTokens: 1000 }),
      agentComponent(),
    ],
  })
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const meter = session.service("tokenMeter")
    assert(meter !== undefined)
    const measurement = meter.measure()
    assertEquals(measurement.limit, 1000)
    assertEquals(measurement.lastUsage, { input: 20, output: 5 })
    assert(measurement.contextTokens >= 25)
    assertEquals(meter.totals(), { input: 20, output: 5 })

    const view = ctx.sessionStore.view(session.id)
    assert(view?.usage !== undefined)
    assertEquals(view.usage.inputTokens, 20)
    assertEquals(view.usage.outputTokens, 5)
    assert(view.usage.contextTokens >= 25)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la vista de una sesión no montada también proyecta el uso", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const llm: Llm = {
    complete() {
      return Promise.resolve({ content: "ok", usage: { input: 30, output: 4 } })
    },
  }
  await installBase(ctx, llm)
  await installStorage(ctx, fileSystem, {
    composition: [promptComponent({ identity: "Base." }), agentComponent()],
  })
  let id = ""
  try {
    const session = await ctx.sessionStore.create()
    id = session.id
    await session.agent.run("hola")
  } finally {
    await ctx.fiber.dispose()
  }

  const reopened = Context.create()
  await installBase(reopened, echoLlm())
  await installStorage(reopened, fileSystem)
  try {
    const view = reopened.sessionStore.view(id)
    assert(view?.usage !== undefined)
    assertEquals(view.usage.inputTokens, 30)
    assertEquals(view.usage.outputTokens, 4)
    assert(view.usage.contextTokens >= 34)
    assertEquals(
      sessionUsage(view.messages, view.messages).inputTokens,
      view.usage.inputTokens,
    )
  } finally {
    await reopened.fiber.dispose()
  }
})
