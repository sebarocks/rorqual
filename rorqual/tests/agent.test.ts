import { assertEquals, assertRejects } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  llmProvider,
  type LlmStreamEvent,
  memorySessionProvider,
  type Message,
  runLoop,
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
    { role: "tool", name: "add", toolCallId: "call-1", content: "5", toolResult: 5 },
    { role: "assistant", content: "5" },
  ])
  assertEquals(prompts[1].at(-1), {
    role: "tool",
    name: "add",
    toolCallId: "call-1",
    content: "5",
    toolResult: 5,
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

/** Proveedor de streaming mínimo: emite los eventos dados y nunca llama a `complete`. */
function streamingLlm(events: readonly LlmStreamEvent[], onStream?: () => void): {
  readonly llm: { complete: () => Promise<never>; stream: () => AsyncIterable<LlmStreamEvent> }
} {
  return {
    llm: {
      complete: () => Promise.reject(new Error("complete must not be called when stream exists")),
      stream: async function* () {
        onStream?.()
        for (const event of events) yield event
      },
    },
  }
}

Deno.test("agent consume el stream, reenvía los deltas y apunta el mensaje final", async () => {
  const ctx = Context.create()
  const { llm } = streamingLlm([
    { type: "content", text: "Hola" },
    { type: "content", text: "" },
    { type: "content", text: " mundo" },
    { type: "done", response: { content: "Hola mundo" } },
  ])
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()

  const deltas: string[] = []
  assertEquals(
    await ctx.agent.run("saluda", { onTextDelta: (text) => deltas.push(text) }),
    "Hola mundo",
  )
  // Los deltas son transporte: no se apuntan y el vacío no se reenvía.
  assertEquals(deltas, ["Hola", " mundo"])
  assertEquals(ctx.session.messages(), [
    { role: "user", content: "saluda" },
    { role: "assistant", content: "Hola mundo" },
  ])
  await ctx.fiber.dispose()
})

Deno.test("agent ejecuta los tool calls que trae el cierre del stream", async () => {
  const ctx = Context.create()
  let turn = 0
  const llm = {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* () {
      turn += 1
      if (turn === 1) {
        yield { type: "content", text: "voy a sumar" } as const
        yield {
          type: "done",
          response: {
            content: "voy a sumar",
            toolCalls: [{ id: "call-1", name: "add", input: { a: 2, b: 3 } }],
          },
        } as const
      } else {
        yield { type: "content", text: "5" } as const
        yield { type: "done", response: { content: "5" } } as const
      }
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

  const deltas: string[] = []
  assertEquals(
    await ctx.agent.run("sum 2 and 3", { onTextDelta: (text) => deltas.push(text) }),
    "5",
  )
  assertEquals(deltas, ["voy a sumar", "5"])
  assertEquals(ctx.session.messages(), [
    { role: "user", content: "sum 2 and 3" },
    {
      role: "assistant",
      content: "voy a sumar",
      toolCalls: [{ id: "call-1", name: "add", input: { a: 2, b: 3 } }],
    },
    { role: "tool", name: "add", toolCallId: "call-1", content: "5", toolResult: 5 },
    { role: "assistant", content: "5" },
  ])
  await ctx.fiber.dispose()
})

Deno.test("agent falla cerrado ante un stream sin cierre o con dos cierres", async () => {
  for (
    const events of [
      [{ type: "content", text: "a" }],
      [{ type: "done", response: { content: "a" } }, { type: "done", response: { content: "a" } }],
    ] as const
  ) {
    const ctx = Context.create()
    const { llm } = streamingLlm(events)
    const providers = [
      ctx.use(llmProvider(llm)),
      ctx.use(toolsProvider([])),
      ctx.use(memorySessionProvider()),
    ]
    await Promise.all(providers.map((fiber) => fiber.await()))
    const fiber = ctx.use(agentComponent())
    await fiber.await()
    await assertRejects(() => ctx.agent.run("x"))
    // Sin respuesta completa no se inventa un assistant: el transcript conserva solo la entrada.
    assertEquals(ctx.session.messages(), [{ role: "user", content: "x" }])
    await ctx.fiber.dispose()
  }
})

Deno.test("agent propaga la cancelación a mitad de stream", async () => {
  const ctx = Context.create()
  const controller = new AbortController()
  const llm = {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* ({ signal }: { signal?: AbortSignal }) {
      yield { type: "content", text: "par" } as const
      // La cancelación se dispara desde el observador del delta: si el loop no la comprobara entre
      // deltas, este cierre llegaría y el mensaje se apuntaría igualmente.
      if (signal?.aborted) throw signal.reason
      yield { type: "done", response: { content: "par" } } as const
    },
  }
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()

  const run = ctx.agent.run("espera", {
    signal: controller.signal,
    onTextDelta: () => controller.abort(),
  })
  await assertRejects(() => run)
  assertEquals(ctx.session.messages(), [{ role: "user", content: "espera" }])
  await ctx.fiber.dispose()
})

Deno.test("runLoop corre el ciclo sin publicar la key agent", async () => {
  const ctx = Context.create()
  let completion = 0
  const llm = {
    complete() {
      completion++
      return Promise.resolve(
        completion === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "add", input: { a: 2, b: 3 } }] }
          : { content: "5" },
      )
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

  // Sin `agentComponent` no hay servicio `agent`: el ciclo se pide a `runLoop` con las piezas.
  assertEquals(ctx.get("agent"), undefined)
  const result = await runLoop({
    llm,
    tools: ctx.tools,
    session: ctx.session,
    input: "sum 2 and 3",
    maxTurns: 5,
  })

  assertEquals(result, { output: "5", stopReason: "completed" })
  assertEquals(ctx.session.messages().at(-1), { role: "assistant", content: "5" })
  await ctx.fiber.dispose()
})

Deno.test("runLoop devuelve la salida parcial al agotar los turnos", async () => {
  const ctx = Context.create()
  const llm = {
    complete() {
      return Promise.resolve({
        content: "a medias",
        toolCalls: [{ id: "call-1", name: "noop", input: {} }],
      })
    },
  }
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{ name: "noop", execute: () => "ok" }])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))

  const result = await runLoop({
    llm,
    tools: ctx.tools,
    session: ctx.session,
    input: "trabaja",
    maxTurns: 1,
  })

  // El adaptador `agentComponent` convierte este resultado en el error de siempre; el subagente se
  // queda con la salida parcial en vez de perderla.
  assertEquals(result, { output: "a medias", stopReason: "max-turns" })
  await ctx.fiber.dispose()
})

Deno.test("agent sin maxTurns no corta el turno a los 20 pasos (D307)", async () => {
  const ctx = Context.create()
  let calls = 0
  const llm = {
    complete() {
      calls++
      if (calls <= 21) {
        return Promise.resolve({
          content: `paso ${calls}`,
          toolCalls: [{ id: `call-${calls}`, name: "noop", input: {} }],
        })
      }
      return Promise.resolve({ content: "fin" })
    },
  }
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{ name: "noop", execute: () => "ok" }])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  const fiber = ctx.use(agentComponent())
  await fiber.await()

  // El doble pide tools más veces que el tope viejo: sin `maxTurns` el ciclo solo termina cuando
  // el modelo responde sin llamadas.
  assertEquals(await ctx.agent.run("trabaja"), "fin")
  assertEquals(calls, 22)
  await ctx.fiber.dispose()
})

Deno.test("agent envía la proyección y guarda el resultado completo como metadato (D257)", async () => {
  const full = {
    target: { targetKey: "/a.ts", displayPath: "/a.ts" },
    operation: "update",
    bytes: 3,
    before: "a\n",
    after: "b\n",
  }
  const seen: Message[][] = []
  let turn = 0
  const llm = {
    complete({ messages }: { messages: readonly Message[] }) {
      seen.push([...messages])
      turn++
      if (turn === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-1", name: "write_many", input: { path: "a.ts" } }],
        })
      }
      return Promise.resolve({ content: "ok" })
    },
  }
  const ctx = Context.create()
  const providers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{
      name: "write_many",
      modelResult: () => ({ path: "/a.ts", operation: "update", bytes: 3 }),
      execute: () => full,
    }])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
  await ctx.use(agentComponent()).await()

  assertEquals(await ctx.agent.run("escribe"), "ok")
  const messages = ctx.session.messages()
  const toolMessage = messages.find((message) => message.role === "tool")
  assertEquals(
    toolMessage?.content,
    JSON.stringify({ path: "/a.ts", operation: "update", bytes: 3 }),
  )
  // El resultado completo no viaja al modelo en `content`, pero queda para la UI.
  assertEquals(toolMessage?.toolResult, full)
  // El turno siguiente ve la proyección, no el diff.
  assertEquals(seen[1]?.at(-1)?.content, toolMessage?.content)
  assertEquals(seen[1]?.at(-1)?.toolResult, full)

  await ctx.fiber.dispose()
})
