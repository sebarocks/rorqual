import { assertEquals, assertRejects } from "@std/assert"
import { Context } from "@stroma/core"
import { memorySessionProvider, openAiCompatibleProvider } from "../mod.ts"
import "../src/contracts.ts"

Deno.test("OpenAI-compatible provider maps text and tool-call responses", async () => {
  const requests: Request[] = []
  const ctx = Context.create()
  const fetcher = (input: string | URL | Request, init?: RequestInit) => {
    requests.push(new Request(input, init))
    return Promise.resolve(
      new Response(
        JSON.stringify({
          choices: [{
            message: {
              content: null,
              tool_calls: [{
                id: "call-1",
                function: { name: "calculate", arguments: '{"expression":"2 + 3"}' },
              }],
            },
          }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )
  }
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "test-key",
    model: "test-model",
    baseUrl: "https://example.test/v1/",
    fetch: fetcher,
  }))
  await fiber.await()

  const response = await ctx.llm.complete({
    messages: [{ role: "user", content: "calculate 2 + 3" }],
    tools: [{ name: "calculate", description: "Calculate", inputSchema: {} }],
  })
  assertEquals(response, {
    content: null,
    toolCalls: [{ id: "call-1", name: "calculate", input: { expression: "2 + 3" } }],
  })
  assertEquals(requests[0]?.url, "https://example.test/v1/chat/completions")
  assertEquals(requests[0]?.headers.get("authorization"), "Bearer test-key")
  assertEquals(await requests[0]?.json(), {
    model: "test-model",
    messages: [{ role: "user", content: "calculate 2 + 3" }],
    tools: [{
      type: "function",
      function: { name: "calculate", description: "Calculate", inputSchema: {} },
    }],
  })
  await ctx.fiber.dispose()
})

Deno.test("OpenAI-compatible provider translates assistant and tool messages", async () => {
  let requestBody!: Record<string, unknown>
  const ctx = Context.create()
  const fetcher = (_input: string | URL | Request, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body))
    return Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: "done" } }] })),
    )
  }
  const fiber = ctx.use(openAiCompatibleProvider({ apiKey: "key", model: "model", fetch: fetcher }))
  await fiber.await()
  await ctx.llm.complete({
    messages: [
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call-1", name: "calculate", input: { expression: "2+3" } }],
      },
      { role: "tool", name: "calculate", toolCallId: "call-1", content: "5" },
    ],
    tools: [],
  })
  assertEquals(requestBody.messages, [
    {
      role: "assistant",
      content: null,
      tool_calls: [{
        id: "call-1",
        type: "function",
        function: { name: "calculate", arguments: '{"expression":"2+3"}' },
      }],
    },
    { role: "tool", content: "5", tool_call_id: "call-1" },
  ])
  await ctx.fiber.dispose()
})

Deno.test("OpenAI-compatible provider forwards cancellation and reports HTTP errors", async () => {
  const controller = new AbortController()
  const fetcher = (_input: string | URL | Request, init?: RequestInit) => {
    assertEquals(init?.signal, controller.signal)
    return Promise.resolve(new Response("upstream failed", { status: 502 }))
  }
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({ apiKey: "key", model: "model", fetch: fetcher }))
  await fiber.await()
  await assertRejects(
    () => ctx.llm.complete({ messages: [], tools: [], signal: controller.signal }),
    Error,
    "HTTP 502",
  )
  await ctx.fiber.dispose()
})

Deno.test("memory session accepts initial messages and bounds history", async () => {
  const ctx = Context.create()
  const fiber = ctx.use(memorySessionProvider({
    initialMessages: [
      { role: "user", content: "old" },
      { role: "assistant", content: "older" },
      { role: "user", content: "initial" },
    ],
    maxMessages: 2,
  }))
  await fiber.await()
  await ctx.session.append({ role: "assistant", content: "middle" })
  await ctx.session.append({ role: "user", content: "new" })
  assertEquals(ctx.session.messages(), [
    { role: "assistant", content: "middle" },
    { role: "user", content: "new" },
  ])
  await ctx.fiber.dispose()
})
