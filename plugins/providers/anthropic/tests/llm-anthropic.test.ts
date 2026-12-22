/**
 * Pruebas de `llm-anthropic` (M4).
 *
 * Cubren el criterio de la etapa sin red real: el dialecto habla `POST /v1/messages` con el
 * `system` de primer nivel, los `tool_result` fusionados en un turno `user`, `input_schema`, uso con
 * caché, `generationId` y el stream con eventos con nombre. También cubren la ruta apuntada a un
 * proveedor compatible —la API Anthropic de DeepSeek— como dato del despliegue, no del código.
 *
 * El transporte es del kernel y aquí se sustituye su `fetch`.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert"
import {
  canonicalJson,
  type LlmCache,
  llmTransport,
  type Message,
  type ModelsDevCatalog,
  type ModelService,
  modelService,
  type TokenUsage,
} from "@rorqual/harness"
import {
  ANTHROPIC_TABLE_HASH,
  ANTHROPIC_TABLE_SOURCE,
  anthropicPinnedEntries,
  anthropicProvider,
  lacksAnthropicEndpoint,
  lacksMessagesTools,
} from "../mod.ts"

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

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  })
}

/** Cuerpo SSE con el nombre de evento que manda Anthropic. */
function sseResponse(events: readonly (readonly [string, unknown])[]): Response {
  const body = events
    .map(([event, payload]) => `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
    .join("")
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })
}

interface ServiceOptions {
  readonly captureFetch?: typeof globalThis.fetch
  readonly model?: string
  readonly baseUrl?: string
  readonly contextWindow?: number
  readonly params?: Readonly<Record<string, unknown>>
  readonly cache?: LlmCache
  readonly modelsDev?: ModelsDevCatalog
}

function service(
  options: ServiceOptions = {},
): { readonly models: ModelService; readonly calls: Captured[] } {
  const captured = capture(() => jsonResponse({ type: "message", content: [] }))
  return {
    models: modelService({
      providers: [anthropicProvider({
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
        ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
        ...(options.params === undefined ? {} : { params: options.params }),
      })],
      transport: llmTransport({
        fetch: options.captureFetch ?? captured.fetch,
        credential: () => Promise.resolve("sk-ant-test"),
      }),
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      ...(options.modelsDev === undefined ? {} : { modelsDev: options.modelsDev }),
    }),
    calls: captured.calls,
  }
}

const MESSAGES: readonly Message[] = [
  { role: "system", content: "Eres un agente." },
  { role: "user", content: "¿Qué hay en el repo?" },
]

Deno.test("llm-anthropic: el catálogo declara ventana, salida y el endpoint messages", () => {
  const { models } = service()
  const info = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).info
  assertEquals(info.catalogId, "claude-sonnet-4.5")
  assertEquals(info.contextWindow, 1_000_000)
  assertEquals(info.maxOutput, 64_000)
  assertEquals(info.endpoints, ["messages"])
  assertEquals(info.supportsTools, true)
  assertEquals(info.provenance?.contextWindow, ANTHROPIC_TABLE_SOURCE)

  const route = models.providers().find((candidate) => candidate.route === "anthropic")
  assertEquals(route?.source, "pinned")
  assertEquals(route?.hash, ANTHROPIC_TABLE_HASH)
  assertEquals(route?.credential?.store, "anthropic")
  assertEquals(route?.credential?.env, ["ANTHROPIC_API_KEY"])
})

Deno.test("llm-anthropic: un modelo fuera del catálogo falla cerrado", () => {
  const { models } = service()
  const error = assertThrows(() =>
    models.resolve({ provider: "anthropic", model: "claude-inventado-9" })
  )
  assertEquals((error as { code?: string }).code, "unknown_model")
})

Deno.test("llm-anthropic: el despliegue agrega su modelo y apunta la ruta a DeepSeek", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "msg_deepseek",
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "hola desde deepseek" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 5, output_tokens: 4 },
    })
  )
  const { models } = service({
    captureFetch: captured.fetch,
    model: "deepseek-flash",
    baseUrl: "https://api.deepseek.com/anthropic",
    contextWindow: 128_000,
  })
  const info = models.resolve({ provider: "anthropic", model: "deepseek-flash" }).info
  assertEquals(info.contextWindow, 128_000)
  assertEquals(info.endpoints, ["messages"])
  assertEquals(info.provenance?.contextWindow, "deployment")

  const llm = models.resolve({ provider: "anthropic", model: "deepseek-flash" }).llm
  const response = await llm.complete({ messages: MESSAGES, tools: [] })
  assertEquals(response.content, "hola desde deepseek")
  assertEquals(captured.calls[0].url, "https://api.deepseek.com/anthropic/v1/messages")
  assertEquals(captured.calls[0].headers["x-api-key"], "sk-ant-test")
  assertEquals(captured.calls[0].headers["anthropic-version"], "2023-06-01")
  assertEquals(captured.calls[0].body.model, "deepseek-flash")
})

Deno.test("llm-anthropic: el cuerpo pone el system arriba y las tools con input_schema", async () => {
  const captured = capture(() => jsonResponse({ type: "message", content: [] }))
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  await llm.complete({ messages: MESSAGES, tools: [TOOL] })
  const body = captured.calls[0].body
  assertEquals(body.system, "Eres un agente.")
  assertEquals(body.max_tokens, 64_000)
  assertEquals(body.thinking, { type: "disabled" })
  assertEquals(body.messages, [{
    role: "user",
    content: [{ type: "text", text: "¿Qué hay en el repo?" }],
  }])
  assertEquals((body.tools as readonly unknown[])[0], {
    name: "buscar",
    description: "Busca en el proyecto",
    input_schema: TOOL.inputSchema,
  })
  // Sin `stream` en una petición completa.
  assertEquals(body.stream, undefined)
})

Deno.test("llm-anthropic: los tool_result consecutivos van en un solo turno user", async () => {
  const captured = capture(() => jsonResponse({ type: "message", content: [] }))
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  await llm.complete({
    messages: [
      { role: "user", content: "busca dos cosas" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "toolu_1", name: "buscar", input: { q: "uno" } },
          { id: "toolu_2", name: "buscar", input: { q: "dos" } },
        ],
      },
      { role: "tool", name: "buscar", toolCallId: "toolu_1", content: '{"ok":1}' },
      { role: "tool", name: "buscar", toolCallId: "toolu_2", content: "texto plano" },
    ],
    tools: [TOOL],
  })
  const turns = captured.calls[0].body.messages as readonly {
    role: string
    content: readonly Record<string, unknown>[]
  }[]
  assertEquals(turns.length, 3)
  assertEquals(turns[1].role, "assistant")
  assertEquals(turns[1].content, [
    { type: "tool_use", id: "toolu_1", name: "buscar", input: { q: "uno" } },
    { type: "tool_use", id: "toolu_2", name: "buscar", input: { q: "dos" } },
  ])
  assertEquals(turns[2].role, "user")
  assertEquals(turns[2].content, [
    { type: "tool_result", tool_use_id: "toolu_1", content: '{"ok":1}' },
    { type: "tool_result", tool_use_id: "toolu_2", content: "texto plano" },
  ])
})

Deno.test("llm-anthropic: un mensaje tool sin toolCallId falla cerrado", async () => {
  const { models } = service()
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const error = await assertRejects(() =>
    llm.complete({
      messages: [{ role: "tool", name: "buscar", content: "x" }],
      tools: [],
    })
  )
  assertEquals((error as { code?: string }).code, "invalid_input")
})

Deno.test("llm-anthropic: la respuesta completa lee texto, tools, uso y generationId", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "msg_01",
      type: "message",
      role: "assistant",
      content: [
        { type: "thinking", thinking: "pienso…", signature: "firma" },
        { type: "text", text: "Voy a buscar." },
        { type: "tool_use", id: "toolu_9", name: "buscar", input: { q: "rorqual" } },
      ],
      stop_reason: "tool_use",
      usage: {
        input_tokens: 10,
        output_tokens: 7,
        cache_read_input_tokens: 4,
        cache_creation_input_tokens: 2,
      },
    })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const response = await llm.complete({ messages: MESSAGES, tools: [TOOL] })
  assertEquals(response.content, "Voy a buscar.")
  assertEquals(response.toolCalls, [{ id: "toolu_9", name: "buscar", input: { q: "rorqual" } }])
  assertEquals(response.usage, { input: 16, output: 7, cachedInput: 4 })
  assertEquals(response.served, { generationId: "msg_01" })
  // v1 no produce sobre de replay: el razonamiento no se reenvía (P54).
  assertEquals(response.replay, undefined)
})

Deno.test("llm-anthropic: una negativa del modelo es un error, no contenido", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "msg_02",
      type: "message",
      content: [],
      stop_reason: "refusal",
      usage: { input_tokens: 3, output_tokens: 0 },
    })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const error = await assertRejects(() => llm.complete({ messages: MESSAGES, tools: [] }))
  assertStringIncludes((error as Error).message, "refused")
})

Deno.test("llm-anthropic: el stream entrega texto, tools y el uso del cierre", async () => {
  const captured = capture(() =>
    sseResponse([
      [
        "message_start",
        {
          type: "message_start",
          message: {
            id: "msg_stream",
            type: "message",
            role: "assistant",
            content: [],
            usage: { input_tokens: 9, output_tokens: 1, cache_read_input_tokens: 3 },
          },
        },
      ],
      ["ping", { type: "ping" }],
      ["content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      }],
      [
        "content_block_delta",
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hola" } },
      ],
      [
        "content_block_delta",
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: " mundo" } },
      ],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      [
        "content_block_start",
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: "toolu_3", name: "buscar", input: {} },
        },
      ],
      [
        "content_block_delta",
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '{"q":' },
        },
      ],
      [
        "content_block_delta",
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '"repo"}' },
        },
      ],
      ["content_block_stop", { type: "content_block_stop", index: 1 }],
      [
        "message_delta",
        {
          type: "message_delta",
          delta: { stop_reason: "tool_use", stop_sequence: null },
          usage: { output_tokens: 12 },
        },
      ],
      ["message_stop", { type: "message_stop" }],
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const events: string[] = []
  const stream = llm.stream?.({ messages: MESSAGES, tools: [TOOL] })
  assert(stream !== undefined)
  const done = await collect(stream, events)
  assertEquals(events, ["Hola", " mundo"])
  assertEquals(done.content, "Hola mundo")
  assertEquals(done.toolCalls, [{ id: "toolu_3", name: "buscar", input: { q: "repo" } }])
  assertEquals(done.usage, { input: 12, output: 12, cachedInput: 3 })
  assertEquals(done.served, { generationId: "msg_stream" })
  assertEquals(captured.calls[0].body.stream, true)
  assertEquals(captured.calls[0].headers.accept, "text/event-stream")
})

Deno.test("llm-anthropic: un error dentro del stream no se confunde con contenido", async () => {
  const captured = capture(() =>
    sseResponse([
      ["error", { type: "error", error: { type: "overloaded_error", message: "Try again" } }],
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const stream = llm.stream?.({ messages: MESSAGES, tools: [] })
  assert(stream !== undefined)
  const error = await assertRejects(() => collect(stream, []))
  assertStringIncludes((error as Error).message, "Try again")
})

Deno.test("llm-anthropic: un frame de error sin nombre también falla", async () => {
  const body = `data: ${JSON.stringify({ error: { message: "sin tipo" } })}\n\n`
  const captured = capture(() =>
    new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const stream = llm.stream?.({ messages: MESSAGES, tools: [] })
  assert(stream !== undefined)
  const error = await assertRejects(() => collect(stream, []))
  assertStringIncludes((error as Error).message, "sin tipo")
})

Deno.test("llm-anthropic: un estado no exitoso falla con el código y sin el cuerpo", async () => {
  const captured = capture(() => jsonResponse({ error: { message: "boom sk-ant-test" } }, 500))
  const { models } = service({ captureFetch: captured.fetch })
  const llm = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const error = await assertRejects(() => llm.complete({ messages: MESSAGES, tools: [] }))
  assertStringIncludes((error as Error).message, "HTTP 500")
  assert(!(error as Error).message.includes("sk-ant-test"))
})

Deno.test("llm-anthropic: las guardas del catálogo fallan cerrado", () => {
  assertEquals(lacksAnthropicEndpoint({ endpoints: ["chat"] }, "messages"), true)
  assertEquals(lacksAnthropicEndpoint({ endpoints: ["messages"] }, "messages"), false)
  // Sin endpoints declarados no se asume nada: la metadata vacía no prohíbe.
  assertEquals(lacksAnthropicEndpoint({}, "messages"), false)
  assertEquals(lacksMessagesTools({ params: { "messages.tools": false } }), true)
  assertEquals(lacksMessagesTools({ params: { "messages.tools": true } }), false)
  assertEquals(lacksMessagesTools({}), false)
})

Deno.test("llm-anthropic: connect cruza el listado vivo con la tabla y no escribe", async () => {
  const captured = capture(() =>
    jsonResponse({
      data: [
        { id: "claude-sonnet-4.5", display_name: "Claude Sonnet 4.5", created_at: "2025-09-29" },
        { id: "claude-nuevo-9", display_name: "Claude Nuevo", created_at: "2026-01-01" },
      ],
      has_more: false,
    })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const diff = await models.connect?.("anthropic")
  assertEquals(diff?.provider, "anthropic")
  assertEquals(diff?.added, ["claude-nuevo-9"])
  // El listado vivo es la lista completa: lo que la tabla tenía y el proveedor ya no lista se retira.
  assertEquals(diff?.removed, ["claude-fable-5.2", "claude-haiku-4.5"])
  assertEquals(
    captured.calls[0].url,
    "https://api.anthropic.com/v1/models?limit=1000",
  )
})

Deno.test("llm-anthropic: connect detecta la ventana del listado y models.dev completa el hueco", async () => {
  const captured = capture(() =>
    jsonResponse({
      data: [
        { id: "claude-sonnet-4.5", max_input_tokens: 200_000 },
        { id: "claude-fable-5.2" },
        { id: "claude-nuevo-9", context_window: 320_000 },
        { id: "claude-roto", max_input_tokens: 0 },
        { id: "claude-texto", context_length: "128000" },
      ],
      has_more: false,
    })
  )
  const { models } = service({
    captureFetch: captured.fetch,
    modelsDev: {
      source: "models.dev@test",
      providers: {
        anthropic: {
          "claude-roto": { contextWindow: 999 },
          "claude-texto": { contextWindow: 777 },
        },
      },
    },
  })
  await models.connect?.("anthropic")

  // La ventana del listado gana sobre la tabla.
  const sonnet = models.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).info
  assertEquals(sonnet.contextWindow, 200_000)
  assertEquals(sonnet.provenance?.contextWindow, "anthropic@connect")

  // Lo que el listado no reporta lo completa la tabla pineada.
  const fable = models.resolve({ provider: "anthropic", model: "claude-fable-5.2" }).info
  assertEquals(fable.contextWindow, 1_000_000)
  assertEquals(fable.provenance?.contextWindow, ANTHROPIC_TABLE_SOURCE)

  const nuevo = models.resolve({ provider: "anthropic", model: "claude-nuevo-9" }).info
  assertEquals(nuevo.contextWindow, 320_000)
  assertEquals(nuevo.provenance?.contextWindow, "anthropic@connect")

  // Un valor inválido no tumba el descubrimiento: models.dev completa la ventana.
  for (const [model, expected] of [["claude-roto", 999], ["claude-texto", 777]] as const) {
    const info = models.resolve({ provider: "anthropic", model }).info
    assertEquals(info.contextWindow, expected)
    assertEquals(info.provenance?.contextWindow, "models.dev@test")
  }
})

Deno.test("llm-anthropic: connect rechaza un cuerpo que no es un listado", async () => {
  const captured = capture(() => jsonResponse({ models: [] }))
  const { models } = service({ captureFetch: captured.fetch })
  const connect = models.connect
  assert(connect !== undefined)
  const error = await assertRejects(() => connect("anthropic"))
  assertEquals((error as { code?: string }).code, "invalid_input")
})

Deno.test("llm-anthropic: el hash del snapshot corresponde a las filas", async () => {
  const canonical = canonicalJson({ entries: anthropicPinnedEntries() })
  assert(canonical !== undefined)
  const bytes = new TextEncoder().encode(canonical)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("")
  assertEquals(hash, ANTHROPIC_TABLE_HASH)
})

Deno.test("llm-anthropic: respaldo webSearch (P63) emite web_search_20250305 solo en ruta oficial", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "msg_ws_1",
      type: "message",
      role: "assistant",
      stop_reason: "end_turn",
      content: [
        { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "deno" } },
        { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [] },
        { type: "text", text: "Respuesta con búsqueda Anthropic." },
      ],
      usage: { input_tokens: 20, output_tokens: 10 },
    })
  )
  const transport = llmTransport({
    fetch: captured.fetch,
    credential: () => Promise.resolve("sk-ant-test"),
  })
  const official = modelService({ providers: [anthropicProvider()], transport })
  const llm = official.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  assertEquals(llm.capabilities, { webSearch: true })

  // DeepSeek vía plantilla anthropic NO declara capabilities.webSearch
  const deepseek = modelService({
    providers: [anthropicProvider({ baseUrl: "https://api.deepseek.com/anthropic" })],
    transport,
  })
  assertEquals(
    deepseek.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm.capabilities,
    undefined,
  )

  const res = await llm.complete({
    messages: [{ role: "user", content: "deno" }],
    tools: [{ name: "read_file", inputSchema: { type: "object", properties: {} } }],
    webSearch: { maxResults: 3, allowedDomains: ["anthropic.com"] },
  })
  assertEquals(res.content, "Respuesta con búsqueda Anthropic.")
  const sent = captured.calls[0].body as Record<string, unknown>
  assertEquals(sent.tools, [
    { name: "read_file", input_schema: { type: "object", properties: {} } },
    {
      type: "web_search_20250305",
      name: "web_search",
      max_uses: 3,
      allowed_domains: ["anthropic.com"],
    },
  ])

  // El stream ignora bloques server_tool_use / web_search_tool_result sin romper el texto
  const sse = [
    `event: message_start\ndata: ${
      JSON.stringify({
        type: "message_start",
        message: { id: "msg_ws_s1", usage: { input_tokens: 10 } },
      })
    }\n\n`,
    `event: content_block_start\ndata: ${
      JSON.stringify({
        type: "content_block_start",
        index: 0,
        content_block: { type: "server_tool_use", id: "srv_1", name: "web_search" },
      })
    }\n\n`,
    `event: content_block_delta\ndata: ${
      JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '{"query":"deno"}' },
      })
    }\n\n`,
    `event: content_block_start\ndata: ${
      JSON.stringify({
        type: "content_block_start",
        index: 1,
        content_block: { type: "web_search_tool_result", tool_use_id: "srv_1", content: [] },
      })
    }\n\n`,
    `event: content_block_start\ndata: ${
      JSON.stringify({
        type: "content_block_start",
        index: 2,
        content_block: { type: "text", text: "" },
      })
    }\n\n`,
    `event: content_block_delta\ndata: ${
      JSON.stringify({
        type: "content_block_delta",
        index: 2,
        delta: { type: "text_delta", text: "Stream ok" },
      })
    }\n\n`,
    `event: message_delta\ndata: ${
      JSON.stringify({
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 4 },
      })
    }\n\n`,
  ].join("")
  const streamCapture = capture(() =>
    new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })
  )
  const streamModels = modelService({
    providers: [anthropicProvider()],
    transport: llmTransport({
      fetch: streamCapture.fetch,
      credential: () => Promise.resolve("sk-ant-test"),
    }),
  })
  const streamLlm = streamModels.resolve({ provider: "anthropic", model: "claude-sonnet-4.5" }).llm
  const chunks: string[] = []
  const done = await collect(
    streamLlm.stream!({
      messages: [{ role: "user", content: "deno" }],
      tools: [],
      webSearch: { maxResults: 2 },
    }),
    chunks,
  )
  assertEquals(chunks.join(""), "Stream ok")
  assertEquals(done.content, "Stream ok")
  assertEquals(done.toolCalls, undefined)
})

/** Consume el stream y devuelve la respuesta del evento `done`. */
async function collect(
  stream: AsyncIterable<
    { readonly type: string; readonly text?: string; readonly response?: unknown }
  >,
  texts: string[],
): Promise<{
  readonly content?: string | null
  readonly toolCalls?: readonly unknown[]
  readonly usage?: TokenUsage
  readonly served?: Readonly<Record<string, unknown>>
}> {
  let done: unknown
  for await (const event of stream) {
    if (event.type === "content" && event.text !== undefined) texts.push(event.text)
    if (event.type === "done") done = event.response
  }
  assert(done !== undefined)
  return done as {
    readonly content?: string | null
    readonly toolCalls?: readonly unknown[]
    readonly usage?: TokenUsage
    readonly served?: Readonly<Record<string, unknown>>
  }
}
