/**
 * Pruebas de `llm-openai` (M1a y M1b).
 *
 * Cubren los criterios de las dos etapas sin red real: el transporte es del kernel y aquí se
 * sustituye su `fetch`. M1a: el flujo de chat, la metadata de la tabla, `reasoning.*` y el error
 * nombrado cuando el modelo no soporta tools en chat. M1b: items, sobre de replay, continuidad de
 * las tool calls en el segundo turno y descarte del sobre al cambiar de modelo.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert"
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  canonicalJson,
  type LlmCache,
  llmProvider,
  llmTransport,
  memorySessionProvider,
  type Message,
  type ModelService,
  modelService,
  toolsProvider,
} from "@rorqual/harness"
import { OPENAI_TABLE_HASH, openAiModelRow, openAiPinnedEntries, openAiProvider } from "../mod.ts"

const TOOL = {
  name: "buscar",
  description: "Busca en el proyecto",
  inputSchema: {
    type: "object",
    properties: { q: { type: "string" } },
    required: ["q"],
  },
}

interface Captured {
  readonly url: string
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
}

/** `fetch` de prueba: captura cada petición y delega la respuesta. */
function capture(
  respond: (call: Captured, index: number) => Response | Promise<Response>,
): { readonly fetch: typeof globalThis.fetch; readonly calls: Captured[] } {
  const calls: Captured[] = []
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof init?.body === "string" ? init.body : "{}"
    const call: Captured = {
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(raw) as Record<string, unknown>,
    }
    calls.push(call)
    return Promise.resolve(respond(call, calls.length - 1))
  }
  return { fetch: fetch as typeof globalThis.fetch, calls }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  })
}

function sseResponse(events: readonly string[]): Response {
  return new Response(events.join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })
}

function responsesSse(payload: Record<string, unknown>): Response {
  return sseResponse([
    `event: response.completed\ndata: ${JSON.stringify({ response: payload })}\n\n`,
  ])
}

function service(
  options: {
    readonly captureFetch?: typeof globalThis.fetch
    readonly model?: string
    readonly contextWindow?: number
    readonly credential?: string
    readonly compatible?: { readonly baseUrl?: string }
  } = {},
): { readonly models: ModelService; readonly calls: Captured[] } {
  const captured = capture(() => jsonResponse({ choices: [] }))
  const fetch = options.captureFetch ?? captured.fetch
  const transport = llmTransport({
    fetch,
    credential: () => Promise.resolve(options.credential ?? "sk-test"),
  })
  return {
    models: modelService({
      providers: openAiProvider({
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
        ...(options.compatible === undefined ? {} : { compatible: options.compatible }),
      }),
      transport,
    }),
    calls: captured.calls,
  }
}

Deno.test("llm-openai: el catálogo sale de la tabla y el operador gana campo a campo", () => {
  const { models } = service({ model: "modelo-local", contextWindow: 32_000 })
  const known = models.resolve({ provider: "openai", model: "gpt-5.2" }).info
  assertEquals(known.contextWindow, 400_000)
  assertEquals(known.maxOutput, 128_000)
  assertEquals(known.endpoints, ["responses", "chat"])
  assertEquals(known.provenance?.contextWindow, "llm-openai@0.1.0")

  const local = models.resolve({ provider: "openai", model: "modelo-local" }).info
  assertEquals(local.contextWindow, 32_000)
  assertEquals(local.provenance?.contextWindow, "deployment")
  // Un modelo que no está en la tabla y no declara ventana no inventa una.
  assertEquals(local.maxOutput, undefined)

  const routes = models.providers()
  const openai = routes.find((route) => route.route === "openai")
  assertEquals(openai?.source, "pinned")
  assertEquals(openai?.credential?.store, "openai")
  const compatible = routes.find((route) => route.route === "openai-compatible")
  assertEquals(compatible?.source, "none")
  assertEquals(compatible?.models, [])
  // La tabla sigue siendo dato, no identidad: una fila conocida conserva su metadata.
  assertEquals(openAiModelRow("gpt-5.2")?.contextWindow, 400_000)
})

Deno.test("llm-openai: chat usa el transporte, la ruta y los parámetros del catálogo", async () => {
  const captured = capture(() =>
    jsonResponse({
      choices: [{ message: { role: "assistant", content: "hola" } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    })
  )
  const { models } = service({ model: "gpt-5.2", captureFetch: captured.fetch })
  const { llm } = models.resolve(
    { provider: "openai", model: "gpt-5.2" },
    { dialect: "openai-chat" },
  )
  const response = await llm.complete({
    messages: [
      { role: "system", content: "eres útil" },
      { role: "user", content: "saluda" },
    ],
    tools: [],
  })
  assertEquals(response.content, "hola")
  assertEquals(response.usage, { input: 3, output: 2, total: 5 })

  const call = captured.calls[0]
  assertEquals(call.url, "https://api.openai.com/v1/chat/completions")
  assertEquals(call.headers["authorization"], "Bearer sk-test")
  assertEquals(call.body.model, "gpt-5.2")
  assertEquals(call.body.messages, [
    { role: "system", content: "eres útil" },
    { role: "user", content: "saluda" },
  ])
  assertEquals(call.body.reasoning_effort, "medium")
})

Deno.test("llm-openai: chat con tools en un modelo sin tools falla cerrado y nombra la ref", async () => {
  const { models } = service({ model: "gpt-6-astra" })
  const chat = models.resolve(
    { provider: "openai", model: "gpt-6-astra" },
    { dialect: "openai-chat" },
  ).llm
  const error = await assertRejects(
    () => chat.complete({ messages: [{ role: "user", content: "x" }], tools: [TOOL] }),
  )
  assertEquals((error as { code?: string }).code, "dialect_unsupported")
  assertStringIncludes((error as Error).message, "gpt-6-astra")
  assertStringIncludes((error as Error).message, "openai-responses")

  // Un dialecto explícito inexistente falla al resolver, no al llamar.
  const unknown = assertThrows(() =>
    models.resolve({ provider: "openai", model: "gpt-5.2" }, { dialect: "anthropic-messages" })
  )
  assertEquals((unknown as { code?: string }).code, "dialect_unsupported")
})

Deno.test("llm-openai: la ruta automática elige responses cuando chat no soporta tools", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "resp_auto",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "ok" }],
      }],
    })
  )
  const { models } = service({ model: "gpt-6-astra", captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "openai", model: "gpt-6-astra" })
  const response = await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [TOOL] })
  assertEquals(response.content, "ok")
  assertEquals(captured.calls[0].url, "https://api.openai.com/v1/responses")

  // Sin tools, el mismo modelo sigue yendo a responses porque no declara chat.
  await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  assertEquals(captured.calls[1].url, "https://api.openai.com/v1/responses")
})

Deno.test("llm-openai: la ruta automática prefiere responses y el compatible conserva chat", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "resp_auto",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "ok" }],
      }],
    })
  )
  const { models } = service({ model: "gpt-5.2", captureFetch: captured.fetch })
  // Responses es el camino por defecto de la ruta `openai`, aunque la petición no lleve tools.
  await models.resolve({ provider: "openai", model: "gpt-5.2" }).llm.complete({
    messages: [{ role: "user", content: "x" }],
    tools: [],
  })
  assertEquals(captured.calls[0].url, "https://api.openai.com/v1/responses")

  // La ruta compatible declara que solo habla chat: la metadata del modelo no la habilita a
  // mandar una petición a `/responses` que el gateway no garantiza.
  const local = capture(() =>
    jsonResponse({ choices: [{ message: { role: "assistant", content: "local" } }] })
  )
  const compatible = modelService({
    providers: openAiProvider({ compatible: { baseUrl: "http://127.0.0.1:11434/v1" } }),
    transport: llmTransport({
      fetch: local.fetch,
      credential: () => Promise.resolve(undefined),
    }),
  })
  await compatible.resolve({ provider: "openai-compatible", model: "gpt-5.2" }).llm.complete({
    messages: [{ role: "user", content: "x" }],
    tools: [TOOL],
  })
  assertEquals(local.calls[0].url, "http://127.0.0.1:11434/v1/chat/completions")
  assertEquals(local.calls[0].body.tools, [{
    type: "function",
    function: {
      name: "buscar",
      description: "Busca en el proyecto",
      parameters: TOOL.inputSchema,
    },
  }])
})

Deno.test("llm-openai: gpt-6-luna va a responses con tools y chat sigue sin tools", async () => {
  const captured = capture((_call, index) =>
    index === 0
      ? jsonResponse({
        id: "resp_luna",
        status: "completed",
        output: [{
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "ok" }],
        }],
      })
      : jsonResponse({ choices: [{ message: { role: "assistant", content: "sin tools" } }] })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm, info } = models.resolve({ provider: "openai", model: "gpt-6-luna" })
  assertEquals(info.contextWindow, 1_050_000)
  assertEquals(info.endpoints, ["responses", "chat"])
  assertEquals(info.params?.["chat.tools"], false)
  assertEquals(info.provenance?.contextWindow, "llm-openai@0.1.0")

  // Con tools, el automático no manda `reasoning_effort` junto a `tools` a Chat Completions.
  await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [TOOL] })
  assertEquals(captured.calls[0].url, "https://api.openai.com/v1/responses")

  // Chat sigue disponible para el que lo elige: sin tools, el modelo conserva su razonamiento.
  const chat = models.resolve(
    { provider: "openai", model: "gpt-6-luna" },
    { dialect: "openai-chat" },
  ).llm
  await chat.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  assertEquals(captured.calls[1].url, "https://api.openai.com/v1/chat/completions")
  assertEquals(captured.calls[1].body.reasoning_effort, "medium")

  // Con tools y razonamiento, chat falla cerrado y nombra la alternativa en vez de esperar el 400.
  const error = await assertRejects(() =>
    chat.complete({ messages: [{ role: "user", content: "x" }], tools: [TOOL] })
  )
  assertEquals(captured.calls.length, 2)
  assertEquals((error as { code?: string }).code, "dialect_unsupported")
  assertStringIncludes((error as Error).message, "gpt-6-luna")
  assertStringIncludes((error as Error).message, "openai-responses")
})

Deno.test("llm-openai: un snapshot viejo se completa con la tabla del paquete", () => {
  const models = modelService({
    providers: openAiProvider(),
    transport: llmTransport({
      fetch: () => Promise.reject(new Error("no debe salir")),
      credential: () => Promise.resolve("sk-test"),
    }),
    // El listado de OpenAI trajo el id suelto; la tabla lo aprendió después del `connect`.
    snapshots: [{
      provider: "openai",
      route: "openai",
      fetchedAt: "2026-12-01T00:00:00.000Z",
      hash: "snapshot-viejo",
      entries: [{ id: "gpt-6-luna" }],
    }],
  })
  const info = models.resolve({ provider: "openai", model: "gpt-6-luna" }).info
  assertEquals(info.catalogId, "gpt-6-luna")
  assertEquals(info.contextWindow, 1_050_000)
  assertEquals(info.endpoints, ["responses", "chat"])
  assertEquals(info.params?.["chat.tools"], false)
  assertEquals(info.provenance?.contextWindow, "llm-openai@0.1.0")
  // Lo que el snapshot no trae no se inventa, y un id fuera de la tabla queda intacto.
  const unknown = modelService({
    providers: openAiProvider(),
    transport: llmTransport({ fetch: () => Promise.reject(new Error("no debe salir")) }),
    snapshots: [{
      provider: "openai",
      route: "openai",
      fetchedAt: "2026-12-01T00:00:00.000Z",
      hash: "snapshot-viejo",
      entries: [{ id: "modelo-propio", contextWindow: 8_000 }],
    }],
  })
  const own = unknown.resolve({ provider: "openai", model: "modelo-propio" }).info
  assertEquals(own.contextWindow, 8_000)
  assertEquals(own.endpoints, undefined)
})

Deno.test("llm-openai: sin credencial la llamada falla nombrando el almacén y la variable", async () => {
  const transport = llmTransport({
    fetch: () => Promise.reject(new Error("no debe salir")),
    credential: () => Promise.resolve(undefined),
  })
  const models = modelService({
    providers: openAiProvider({ model: "gpt-5.2" }),
    transport,
  })
  const error = await assertRejects(() =>
    models.resolve({ provider: "openai", model: "gpt-5.2" }).llm.complete({
      messages: [{ role: "user", content: "x" }],
      tools: [],
    })
  )
  assertEquals((error as { code?: string }).code, "missing_credential")
  assertStringIncludes((error as Error).message, 'store "openai"')
  assertStringIncludes((error as Error).message, "$OPENAI_API_KEY")
})

Deno.test("llm-openai: responses devuelve tools y sobre de replay; el segundo turno lo reenvía", async () => {
  const captured = capture((_call, index) => {
    if (index === 0) {
      return responsesSse({
        id: "resp_1",
        status: "completed",
        output: [
          { type: "reasoning", id: "rs_1", encrypted_content: "cifrado-1", summary: [] },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "busco" }],
          },
          { type: "function_call", call_id: "call_1", name: "buscar", arguments: '{"q":"x"}' },
        ],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      })
    }
    return responsesSse({
      id: "resp_2",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "listo" }],
      }],
    })
  })
  const { models } = service({ model: "gpt-5.2", captureFetch: captured.fetch })
  const { llm } = models.resolve(
    { provider: "openai", model: "gpt-5.2" },
    { dialect: "openai-responses" },
  )
  const ctx = Context.create()
  const fibers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([{ ...TOOL, execute: () => ({ encontrado: true }) }])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(fibers.map((fiber) => fiber.await()))
  await ctx.use(agentComponent()).await()
  const answer = await (ctx.get("agent") as { run(input: string): Promise<string> })
    .run("busca x")

  assertEquals(answer, "listo")
  assertEquals(captured.calls.length, 2)
  const second = captured.calls[1]
  const input = second.body.input as readonly Record<string, unknown>[]
  const reasoning = input.find((item) => item.type === "reasoning")
  assertEquals(reasoning?.encrypted_content, "cifrado-1")
  assert(input.some((item) => item.type === "function_call_output" && item.call_id === "call_1"))
  assert(input.some((item) => item.type === "function_call" && item.call_id === "call_1"))
  assertEquals(second.body.store, false)
  assertEquals(second.body.include, ["reasoning.encrypted_content"])

  const messages = (ctx.get("session") as { messages(): readonly Message[] }).messages()
  const assistant = messages.find((message) => message.role === "assistant")
  assertEquals(assistant?.replay?.dialect, "openai-responses")
  assertEquals(assistant?.replay?.model, "gpt-5.2")
  assertEquals(assistant?.replay?.responseId, "resp_1")
  const replayItems = assistant?.replay?.items as readonly Record<string, unknown>[] | undefined
  assertEquals(replayItems?.[0]?.encrypted_content, "cifrado-1")
})

Deno.test("llm-openai: el sobre se descarta cuando cambia el modelo", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "resp_3",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "ok" }],
      }],
    })
  )
  const { models } = service({ model: "gpt-5.1", captureFetch: captured.fetch })
  const { llm } = models.resolve(
    { provider: "openai", model: "gpt-5.1" },
    { dialect: "openai-responses" },
  )
  await llm.complete({
    messages: [
      { role: "user", content: "primero" },
      {
        role: "assistant",
        content: "busco",
        toolCalls: [{ id: "call_9", name: "buscar", input: { q: "x" } }],
        replay: {
          dialect: "openai-responses",
          model: "gpt-5.2",
          responseId: "resp_otro",
          items: [{ type: "reasoning", id: "rs_otro", encrypted_content: "cifrado-otro" }],
        },
      },
      { role: "tool", content: '{"ok":true}', toolCallId: "call_9", name: "buscar" },
    ],
    tools: [TOOL],
  })
  const input = captured.calls[0].body.input as readonly Record<string, unknown>[]
  assert(!input.some((item) => item.type === "reasoning"))
  assert(input.some((item) => item.type === "function_call" && item.call_id === "call_9"))
})

Deno.test("llm-openai: el stream de chat entrega deltas y un solo cierre", async () => {
  const captured = capture(() =>
    sseResponse([
      'data: {"choices":[{"delta":{"content":"ho"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"la"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2}}\n\n',
      "data: [DONE]\n\n",
    ])
  )
  const { models } = service({ model: "gpt-5.2", captureFetch: captured.fetch })
  const { llm } = models.resolve(
    { provider: "openai", model: "gpt-5.2" },
    { dialect: "openai-chat" },
  )
  assert(llm.stream !== undefined)
  const deltas: string[] = []
  let done: { content?: string | null } | undefined
  for await (
    const event of llm.stream!({ messages: [{ role: "user", content: "x" }], tools: [] })
  ) {
    if (event.type === "content") deltas.push(event.text)
    else done = event.response
  }
  assertEquals(deltas, ["ho", "la"])
  assertEquals(done?.content, "hola")
  assertEquals(captured.calls[0].body.stream, true)
  assertEquals(captured.calls[0].body.stream_options, { include_usage: true })
})

Deno.test("llm-openai: el stream de responses lee los eventos con nombre y el sobre", async () => {
  const captured = capture(() =>
    sseResponse([
      'event: response.output_text.delta\ndata: {"delta":"ho"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"la"}\n\n',
      `event: response.completed\ndata: ${
        JSON.stringify({
          response: {
            id: "resp_stream",
            status: "completed",
            output: [
              { type: "reasoning", id: "rs_s", encrypted_content: "cifrado-s" },
              {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "hola" }],
              },
            ],
          },
        })
      }\n\n`,
    ])
  )
  const { models } = service({ model: "gpt-5.2", captureFetch: captured.fetch })
  const { llm } = models.resolve(
    { provider: "openai", model: "gpt-5.2" },
    { dialect: "openai-responses" },
  )
  const deltas: string[] = []
  let done: { content?: string | null; replay?: { responseId?: string } } | undefined
  for await (
    const event of llm.stream!({ messages: [{ role: "user", content: "x" }], tools: [] })
  ) {
    if (event.type === "content") deltas.push(event.text)
    else done = event.response
  }
  assertEquals(deltas, ["ho", "la"])
  assertEquals(done?.content, "hola")
  assertEquals(done?.replay?.responseId, "resp_stream")
})

Deno.test("llm-openai: la ruta compatible no tiene catálogo y falla sin endpoint", async () => {
  const { models } = service()
  const info = models.resolve({ provider: "openai-compatible", model: "llama-3.3" }).info
  assertEquals(info.ref, { provider: "openai-compatible", model: "llama-3.3" })
  assertEquals(info.contextWindow, undefined)
  const error = await assertRejects(() =>
    models.resolve({ provider: "openai-compatible", model: "llama-3.3" }).llm.complete({
      messages: [{ role: "user", content: "x" }],
      tools: [],
    })
  )
  assertEquals((error as { code?: string }).code, "invalid_input")
  assertStringIncludes((error as Error).message, "declares no base URL")
})

Deno.test("llm-openai: la ruta compatible con endpoint no inyecta credencial si no la declara", async () => {
  const captured = capture(() =>
    jsonResponse({ choices: [{ message: { role: "assistant", content: "local" } }] })
  )
  const fetch = captured.fetch
  const transport = llmTransport({
    fetch,
    credential: () => Promise.reject(new Error("no debe resolver credencial")),
  })
  const models = modelService({
    providers: openAiProvider({ compatible: { baseUrl: "http://127.0.0.1:11434/v1" } }),
    transport,
  })
  const { llm } = models.resolve({ provider: "openai-compatible", model: "llama-3.3" })
  const response = await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  assertEquals(response.content, "local")
  assertEquals(captured.calls[0].url, "http://127.0.0.1:11434/v1/chat/completions")
  assertEquals(captured.calls[0].headers["authorization"], undefined)
})

/** Caché en memoria para el snapshot de `connect`; el kernel decide cuándo escribe. */
function memoryCache(): LlmCache & { readonly files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    read: (namespace, key) => Promise.resolve(files.get(`${namespace}/${key}`)),
    write: (namespace, key, bytes) => {
      files.set(`${namespace}/${key}`, bytes)
      return Promise.resolve()
    },
    remove: (namespace, key) => {
      files.delete(`${namespace}/${key}`)
      return Promise.resolve()
    },
  }
}

Deno.test("llm-openai: el hash pineado corresponde a las filas del paquete", async () => {
  const bytes = new TextEncoder().encode(canonicalJson({ entries: openAiPinnedEntries() }))
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  )
  assertEquals(hash, OPENAI_TABLE_HASH)
})

Deno.test("llm-openai: connect cruza el listado vivo con la tabla y models.dev completa", async () => {
  const captured = capture(() => jsonResponse({ data: [{ id: "gpt-5.2" }, { id: "nuevo" }] }))
  const cache = memoryCache()
  const models = modelService({
    providers: openAiProvider(),
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("sk-test"),
    }),
    cache,
    modelsDev: {
      source: "models.dev@test",
      providers: { openai: { nuevo: { contextWindow: 123, supportsTools: true } } },
    },
  })

  const pinned = models.providers()[0]
  assertEquals(pinned?.source, "pinned")
  assertEquals(pinned?.hash, OPENAI_TABLE_HASH)

  const diff = await models.connect!("openai")
  assertEquals(captured.calls[0]?.url, "https://api.openai.com/v1/models")
  assertEquals(captured.calls[0]?.headers.accept, "application/json")
  assertEquals(diff.added.includes("nuevo"), true)

  const connected = models.providers()[0]
  assertEquals(connected?.source, "connected")
  assertEquals(connected?.hash, diff.hash)
  assertEquals(connected?.fetchedAt !== undefined, true)

  // La tabla sigue ganando en los ids que conoce y models.dev completa el id nuevo.
  const known = models.resolve({ provider: "openai", model: "gpt-5.2" }).info
  assertEquals(known.contextWindow, 400_000)
  assertEquals(known.provenance?.contextWindow, "llm-openai@0.1.0")
  const fresh = models.resolve({ provider: "openai", model: "nuevo" }).info
  assertEquals(fresh.contextWindow, 123)
  assertEquals(fresh.supportsTools, true)
  assertEquals(fresh.provenance, {
    contextWindow: "models.dev@test",
    supportsTools: "models.dev@test",
  })

  // El kernel persiste el snapshot validado en su namespace del caché.
  assertEquals(cache.files.has("providers/openai/models.json"), true)
})

Deno.test("llm-openai: connect detecta la ventana del listado y models.dev completa el hueco", async () => {
  const captured = capture(() =>
    jsonResponse({
      data: [
        { id: "gpt-5.2", context_length: 8_192 },
        { id: "nuevo", max_model_len: 32_768 },
        { id: "sin-ventana" },
        { id: "rota", context_length: -5 },
        { id: "texto", max_input_tokens: "128000" },
      ],
    })
  )
  const cache = memoryCache()
  const models = modelService({
    providers: openAiProvider(),
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("sk-test"),
    }),
    cache,
    modelsDev: {
      source: "models.dev@test",
      providers: {
        openai: {
          "sin-ventana": { contextWindow: 123 },
          rota: { contextWindow: 999 },
          texto: { contextWindow: 777 },
        },
      },
    },
  })
  await models.connect!("openai")

  // La ventana que declara el listado gana sobre la tabla pineada.
  const known = models.resolve({ provider: "openai", model: "gpt-5.2" }).info
  assertEquals(known.contextWindow, 8_192)
  assertEquals(known.provenance?.contextWindow, "openai@connect")

  // Un id nuevo conserva la ventana que reporta el gateway, sin tabla que la complete.
  const fresh = models.resolve({ provider: "openai", model: "nuevo" }).info
  assertEquals(fresh.contextWindow, 32_768)
  assertEquals(fresh.provenance?.contextWindow, "openai@connect")

  // Sin ventana en el listado, models.dev completa; un valor inválido se descarta y también completa.
  for (const [model, expected] of [["sin-ventana", 123], ["rota", 999], ["texto", 777]] as const) {
    const info = models.resolve({ provider: "openai", model }).info
    assertEquals(info.contextWindow, expected)
    assertEquals(info.provenance?.contextWindow, "models.dev@test")
  }
  assertEquals(cache.files.has("providers/openai/models.json"), true)
})

Deno.test("llm-openai: un listado inválido no se persiste", async () => {
  const captured = capture(() => jsonResponse({ data: [{ nombre: "sin-id" }] }))
  const cache = memoryCache()
  const models = modelService({
    providers: openAiProvider(),
    transport: llmTransport({ fetch: captured.fetch, credential: () => Promise.resolve("sk") }),
    cache,
  })
  await assertRejects(() => models.connect!("openai"), Error)
  assertEquals(cache.files.size, 0)
  assertEquals(models.providers()[0]?.source, "pinned")
})

Deno.test("llm-openai: respaldo webSearch (P63) en Responses oficial, ausente en compatible y proxy", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "resp_ws_1",
      status: "completed",
      output: [
        { type: "web_search_call", id: "ws_1", status: "completed" },
        {
          type: "message",
          content: [{ type: "output_text", text: "Encontrado en la web." }],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 5 },
    })
  )
  const transport = llmTransport({
    fetch: captured.fetch,
    credential: () => Promise.resolve("sk-test"),
  })
  const official = modelService({ providers: openAiProvider(), transport })
  const officialLlm = official.resolve({ provider: "openai", model: "gpt-5.2" }).llm
  assertEquals(officialLlm.capabilities, { webSearch: true })

  // openai-compatible (p. ej. DeepSeek) nunca anuncia webSearch nativo
  const compatLlm = official.resolve({
    provider: "openai-compatible",
    model: "deepseek-chat",
  }).llm
  assertEquals(compatLlm.capabilities, undefined)

  // Ruta openai apuntando a un proxy no oficial tampoco anuncia webSearch nativo
  const proxy = modelService({
    providers: openAiProvider({ baseUrl: "https://proxy.example.com/v1" }),
    transport,
  })
  assertEquals(proxy.resolve({ provider: "openai", model: "gpt-5.2" }).llm.capabilities, undefined)

  const res = await officialLlm.complete({
    messages: [{ role: "user", content: "noticias" }],
    tools: [{ name: "read_file", inputSchema: { type: "object", properties: {} } }],
    webSearch: { maxResults: 5, allowedDomains: ["openai.com", "github.com"] },
  })
  assertEquals(res.content, "Encontrado en la web.")
  const sent = captured.calls[0].body as Record<string, unknown>
  assertEquals(sent.tools, [
    { type: "function", name: "read_file", parameters: { type: "object", properties: {} } },
    { type: "web_search", filters: { allowed_domains: ["openai.com", "github.com"] } },
  ])
})
