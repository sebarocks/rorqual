import { assertEquals, assertRejects } from "@std/assert"
import { Context } from "@stroma/core"
import {
  agentComponent,
  llmProvider,
  memorySessionProvider,
  type Message,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"

Deno.test("agent runs tool calls, records the transcript, and returns the final answer", async () => {
  const ctx = Context.create()
  const prompts: Message[][] = []
  let completion = 0
  const llm = {
    complete({ messages }: { messages: readonly Message[] }) {
      prompts.push([...messages])
      completion++
      if (completion === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-1", name: "add", input: { a: 2, b: 3 } }],
        })
      }
      return Promise.resolve({ content: "5" })
    },
  }
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{
      name: "add",
      execute: (input) => {
        const { a, b } = input as { a: number; b: number }
        return a + b
      },
    }])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()

  assertEquals(ctx.agent.run instanceof Function, true)
  assertEquals(await ctx.agent.run("sum 2 and 3"), "5")
  assertEquals(ctx.session.messages(), [
    { role: "user", content: "sum 2 and 3" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call-1", name: "add", input: { a: 2, b: 3 } }],
    },
    { role: "tool", name: "add", toolCallId: "call-1", content: "5" },
    { role: "assistant", content: "5" },
  ])
  assertEquals(prompts[1].at(-1), {
    role: "tool",
    name: "add",
    toolCallId: "call-1",
    content: "5",
  })

  await ctx.fiber.dispose()
})

Deno.test("agent records tool failures as tool results", async () => {
  const ctx = Context.create()
  const llm = {
    complete() {
      return Promise.resolve({
        content: "",
        toolCalls: [{ id: "bad-1", name: "missing", input: null }],
      })
    },
  }
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent({ maxTurns: 1 }))
  await fiber.await()

  await assertRejects(() => ctx.agent.run("try it"), Error, "maximum of 1 turns")
  assertEquals(ctx.session.messages().at(-1)?.content, '{"error":"Unknown tool: missing"}')
  await ctx.fiber.dispose()
})

Deno.test("agent honors cancellation before recording input", async () => {
  const ctx = Context.create()
  const providers = [
    ctx.use(llmProvider({ complete: () => Promise.resolve({ content: "unused" }) })),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()
  const controller = new AbortController()
  controller.abort()

  await assertRejects(() => ctx.agent.run("cancel", { signal: controller.signal }))
  assertEquals(ctx.session.messages(), [])
  await ctx.fiber.dispose()
})

Deno.test("agent forwards cancellation to an in-flight completion", async () => {
  const ctx = Context.create()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const providers = [
    ctx.use(llmProvider({
      complete({ signal }) {
        markStarted()
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        })
      },
    })),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()
  const controller = new AbortController()
  const run = ctx.agent.run("wait", { signal: controller.signal })
  await started
  controller.abort()

  await assertRejects(() => run)
  assertEquals(ctx.session.messages(), [{ role: "user", content: "wait" }])
  await ctx.fiber.dispose()
})

Deno.test("agent propagates LLM errors without fabricating an assistant message", async () => {
  const ctx = Context.create()
  const failure = new Error("LLM unavailable")
  const providers = [
    ctx.use(llmProvider({ complete: () => Promise.reject(failure) })),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()

  try {
    await ctx.agent.run("hello")
    throw new Error("expected the LLM error to propagate")
  } catch (error) {
    assertEquals(error, failure)
  }
  assertEquals(ctx.session.messages(), [{ role: "user", content: "hello" }])
  await ctx.fiber.dispose()
})
