import { assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { type LlmStreamEvent, memorySessionProvider, openAiCompatibleProvider } from "../mod.ts"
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
    tools: [{
      name: "calculate",
      description: "Calculate",
      inputSchema: {
        type: "object",
        properties: { expression: { type: "string" } },
        required: ["expression"],
      },
    }],
  })
  assertEquals(response, {
    content: null,
    toolCalls: [{ id: "call-1", name: "calculate", input: { expression: "2 + 3" } }],
  })
  assertEquals(requests[0]?.url, "https://example.test/v1/chat/completions")
  assertEquals(requests[0]?.headers.get("authorization"), "Bearer test-key")
  // El esquema viaja en `parameters`: la API de chat no conoce `inputSchema`, y una función sin
  // firma hace que el modelo llame con `{}`.
  assertEquals(await requests[0]?.json(), {
    model: "test-model",
    messages: [{ role: "user", content: "calculate 2 + 3" }],
    tools: [{
      type: "function",
      function: {
        name: "calculate",
        description: "Calculate",
        parameters: {
          type: "object",
          properties: { expression: { type: "string" } },
          required: ["expression"],
        },
      },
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

Deno.test("OpenAI-compatible provider forwards cancellation and sanea el error del upstream", async () => {
  const controller = new AbortController()
  const seen: Array<{ status: number; body: string }> = []
  const fetcher = (_input: string | URL | Request, init?: RequestInit) => {
    assertEquals(init?.signal, controller.signal)
    return Promise.resolve(new Response("upstream failed: sk-secret-123", { status: 502 }))
  }
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "key",
    model: "model",
    fetch: fetcher,
    onResponseError: (info) => seen.push(info),
  }))
  await fiber.await()

  const error = await ctx.llm
    .complete({ messages: [], tools: [], signal: controller.signal })
    .then(() => undefined, (failure: unknown) => failure)
  assertEquals(error instanceof Error, true)
  // El status viaja —y termina en `run.failed`—, pero el cuerpo del proveedor se queda dentro.
  assertEquals((error as Error).message, "LLM request failed: HTTP 502")
  assertEquals((error as Error).message.includes("sk-secret-123"), false)
  assertEquals(seen, [{ status: 502, body: "upstream failed: sk-secret-123" }])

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

/** Respuesta SSE que entrega el texto en trozos arbitrarios para ejercitar el buffer de líneas. */
function sseResponse(text: string, status = 200): Response {
  const bytes = new TextEncoder().encode(text)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let index = 0; index < bytes.length; index += 7) {
        controller.enqueue(bytes.slice(index, index + 7))
      }
      controller.close()
    },
  })
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } })
}

/** Compone el cuerpo SSE de la API de chat a partir de chunks. */
function sseBody(chunks: readonly unknown[], done = true): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
    (done ? "data: [DONE]\n\n" : "")
}

Deno.test("OpenAI-compatible provider ensambla el stream y los tool calls partidos", async () => {
  let requestBody!: Record<string, unknown>
  const body = sseBody([
    { choices: [{ delta: { content: "Hola" } }] },
    { choices: [{ delta: { content: " mundo" } }] },
    {
      choices: [{
        delta: {
          tool_calls: [{
            index: 0,
            id: "call-1",
            function: { name: "calculate", arguments: '{"expr' },
          }],
        },
      }],
    },
    {
      choices: [{
        delta: { tool_calls: [{ index: 0, function: { arguments: 'ession":"2+3"}' } }] },
      }],
    },
    // Un chunk solo de uso no aporta contenido ni tool calls: se ignora.
    { choices: [], usage: { total_tokens: 10 } },
  ])
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "key",
    model: "model",
    fetch: (_input, init) => {
      requestBody = JSON.parse(String(init?.body))
      return Promise.resolve(sseResponse(body))
    },
  }))
  await fiber.await()

  const events = []
  for await (const event of ctx.llm.stream!({ messages: [], tools: [] })) events.push(event)
  assertEquals(requestBody.stream, true)
  assertEquals(events, [
    { type: "content", text: "Hola" },
    { type: "content", text: " mundo" },
    {
      type: "done",
      response: {
        content: "Hola mundo",
        toolCalls: [{ id: "call-1", name: "calculate", input: { expression: "2+3" } }],
      },
    },
  ])
  await ctx.fiber.dispose()
})

Deno.test("OpenAI-compatible provider cierra un stream sin contenido con done y content null", async () => {
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "key",
    model: "model",
    fetch: () => Promise.resolve(sseResponse(sseBody([{ choices: [{ delta: {} }] }]))),
  }))
  await fiber.await()
  const events = []
  for await (const event of ctx.llm.stream!({ messages: [], tools: [] })) events.push(event)
  assertEquals(events, [{ type: "done", response: { content: null } }])
  await ctx.fiber.dispose()
})

Deno.test("OpenAI-compatible provider falla un stream truncado o con JSON inválido", async () => {
  const cases = [
    {
      name: "JSON inválido",
      body: "data: {roto\n\n",
      message: "not valid JSON",
    },
    {
      name: "tool call incompleto",
      // Sin `id` no hay llamada que el loop pueda ejecutar: el cierre la rechaza.
      body: sseBody([{
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] } }],
      }]),
      message: "incomplete",
    },
    {
      name: "argumentos inválidos",
      body: sseBody([{
        choices: [{
          delta: {
            tool_calls: [{ index: 0, id: "call-1", function: { name: "x", arguments: "{roto" } }],
          },
        }],
      }]),
      message: "invalid JSON arguments",
    },
  ] as const
  for (const testCase of cases) {
    const ctx = Context.create()
    const fiber = ctx.use(openAiCompatibleProvider({
      apiKey: "key",
      model: "model",
      fetch: () => Promise.resolve(sseResponse(testCase.body)),
    }))
    await fiber.await()
    const error = await (async () => {
      try {
        for await (const _event of ctx.llm.stream!({ messages: [], tools: [] })) {
          // Los deltas no interesan: el fallo puede llegar antes o después del primero.
        }
      } catch (failure) {
        return failure as Error
      }
      return undefined
    })()
    assertEquals(error?.message.includes(testCase.message), true, testCase.name)
    await ctx.fiber.dispose()
  }
})

Deno.test("OpenAI-compatible provider cierra un stream que termina sin [DONE]", async () => {
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "key",
    model: "model",
    fetch: () =>
      Promise.resolve(
        sseResponse(sseBody([{ choices: [{ delta: { content: "fin" } }] }], false)),
      ),
  }))
  await fiber.await()
  const events: LlmStreamEvent[] = []
  for await (const event of ctx.llm.stream!({ messages: [], tools: [] })) events.push(event)
  assertEquals(events, [
    { type: "content", text: "fin" },
    { type: "done", response: { content: "fin" } },
  ])
  await ctx.fiber.dispose()
})

Deno.test("OpenAI-compatible provider sana el error HTTP del stream", async () => {
  const seen: Array<{ status: number; body: string }> = []
  const ctx = Context.create()
  const fiber = ctx.use(openAiCompatibleProvider({
    apiKey: "key",
    model: "model",
    fetch: () => Promise.resolve(new Response("sk-secret-123", { status: 502 })),
    onResponseError: (info) => seen.push(info),
  }))
  await fiber.await()
  const error = await (async () => {
    try {
      for await (const _event of ctx.llm.stream!({ messages: [], tools: [] })) {
        // No hay eventos: la respuesta no es un stream válido.
      }
    } catch (failure) {
      return failure as Error
    }
    return undefined
  })()
  assertEquals(error?.message, "LLM request failed: HTTP 502")
  assertEquals(error?.message.includes("sk-secret-123"), false)
  assertEquals(seen, [{ status: 502, body: "sk-secret-123" }])
  await ctx.fiber.dispose()
})
