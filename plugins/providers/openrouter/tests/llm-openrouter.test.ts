/**
 * Pruebas de `llm-openrouter` (M3).
 *
 * Cubren el criterio de la etapa sin red real: `openai/gpt-5.2:nitro:exacto` resuelve contra la
 * entrada `openai/gpt-5.2`, `:free` usa su propia entrada, un preset puro no aporta metadata y el
 * transcript registra el proveedor servido, el tier y el coste. El transporte es del kernel y aquí
 * se sustituye su `fetch`.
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
import {
  OPENROUTER_TABLE_HASH,
  OPENROUTER_TABLE_SOURCE,
  openRouterPinnedEntries,
  openRouterProvider,
  openRouterWarnings,
  parseOpenRouterModel,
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

function service(
  options: {
    readonly captureFetch?: typeof globalThis.fetch
    readonly model?: string
    readonly params?: Readonly<Record<string, unknown>>
  } = {},
): { readonly models: ModelService; readonly calls: Captured[] } {
  const captured = capture(() => jsonResponse({ choices: [] }))
  return {
    models: modelService({
      providers: [openRouterProvider({
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.params === undefined ? {} : { params: options.params }),
      })],
      transport: llmTransport({
        fetch: options.captureFetch ?? captured.fetch,
        credential: () => Promise.resolve("sk-or-test"),
      }),
    }),
    calls: captured.calls,
  }
}

Deno.test("llm-openrouter: el catálogo conserva la variante de catálogo y descarta el ruteo", () => {
  const { models } = service()
  const base = models.resolve({
    provider: "openrouter",
    model: "openai/gpt-5.2:nitro:exacto",
  }).info
  assertEquals(base.ref, { provider: "openrouter", model: "openai/gpt-5.2:nitro:exacto" })
  assertEquals(base.catalogId, "openai/gpt-5.2")
  assertEquals(base.contextWindow, 400_000)
  assertEquals(base.maxOutput, 128_000)
  assertEquals(base.endpoints, ["chat", "responses", "messages"])
  assertEquals(base.provenance?.contextWindow, OPENROUTER_TABLE_SOURCE)
  assertEquals(base.warnings, undefined)

  // `:free` es una entrada propia, no un overlay del modelo base.
  const free = models.resolve({
    provider: "openrouter",
    model: "liquid/lfm-3-1.7b:free:nitro",
  }).info
  assertEquals(free.catalogId, "liquid/lfm-3-1.7b:free")
  assertEquals(free.contextWindow, 262_144)
  assertEquals(free.cost, { input: 0, output: 0 })

  // La ruta publica su snapshot y su referencia de credencial, nunca el valor.
  const route = models.providers().find((candidate) => candidate.route === "openrouter")
  assertEquals(route?.source, "pinned")
  assertEquals(route?.hash, OPENROUTER_TABLE_HASH)
  assertEquals(route?.credential?.store, "openrouter")
})

Deno.test("llm-openrouter: una variante de catálogo ausente no cae al modelo base", () => {
  const { models } = service()
  const error = assertThrows(() =>
    models.resolve({ provider: "openrouter", model: "openai/gpt-5.2:free" })
  )
  assertEquals((error as { code?: string }).code, "unknown_model")
})

Deno.test("llm-openrouter: un preset puro resuelve sin metadata y avisa de sus tools", () => {
  const { models } = service()
  const preset = models.resolve({
    provider: "openrouter",
    model: "@preset/code-reviewer",
  }).info
  assertEquals(preset.ref.model, "@preset/code-reviewer")
  assertEquals(preset.catalogId, undefined)
  assertEquals(preset.contextWindow, undefined)
  assert(preset.warnings?.some((warning) => warning.includes("opaque")))

  // Un preset combinado conserva la metadata del modelo base.
  const combined = models.resolve({
    provider: "openrouter",
    model: "openai/gpt-5.2@preset/code-reviewer",
  }).info
  assertEquals(combined.catalogId, "openai/gpt-5.2")
  assertEquals(combined.contextWindow, 400_000)
})

Deno.test("llm-openrouter: las variantes de ruteo se validan contra el conjunto cerrado", () => {
  assertEquals(parseOpenRouterModel("openai/gpt-5.2:free:nitro:exacto"), {
    base: "openai/gpt-5.2",
    catalogVariant: "free",
    routing: ["nitro", "exacto"],
  })
  const unknown = assertThrows(() => parseOpenRouterModel("openai/gpt-5.2:turbo"))
  assertEquals((unknown as { code?: string }).code, "invalid_input")
  assertStringIncludes((unknown as Error).message, ":turbo")

  const twoVariants = assertThrows(() => parseOpenRouterModel("openai/gpt-5.2:free:batch"))
  assertEquals((twoVariants as { code?: string }).code, "invalid_input")

  const { models } = service()
  const online = models.resolve({
    provider: "openrouter",
    model: "openai/gpt-5.2:online",
  }).info
  assert(online.warnings?.some((warning) => warning.includes("deprecated")))

  // Las variantes de catálogo deprecadas se aceptan y avisan, aunque hoy no haya entradas vivas.
  assert(
    openRouterWarnings("openai/gpt-5.2:thinking:nitro").some((warning) =>
      warning.includes(":thinking")
    ),
  )
  assert(
    openRouterWarnings("openai/gpt-5.2:extended").some((warning) => warning.includes(":extended")),
  )
})

Deno.test("llm-openrouter: chat manda el string exacto y el cuerpo de OpenRouter", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "gen-123",
      model: "openai/gpt-5.2",
      provider: "OpenAI",
      service_tier: "priority",
      choices: [{ message: { role: "assistant", content: "hola" } }],
      usage: {
        prompt_tokens: 3,
        completion_tokens: 2,
        total_tokens: 5,
        cost: 0.0012,
        prompt_tokens_details: { cached_tokens: 1 },
        completion_tokens_details: { reasoning_tokens: 1 },
      },
    })
  )
  const { models } = service({
    captureFetch: captured.fetch,
    params: { "reasoning.effort": "high", "max_output_tokens": 123 },
  })
  const { llm, info } = models.resolve({
    provider: "openrouter",
    model: "openai/gpt-5.2:nitro:exacto",
  })
  const response = await llm.complete({
    messages: [
      { role: "system", content: "eres útil" },
      { role: "user", content: "saluda" },
    ],
    tools: [TOOL],
  })
  assertEquals(response.content, "hola")
  assertEquals(response.usage, {
    input: 3,
    output: 2,
    total: 5,
    cachedInput: 1,
    reasoning: 1,
  })
  assertEquals(response.served, {
    provider: "OpenAI",
    serviceTier: "priority",
    cost: 0.0012,
    generationId: "gen-123",
  })
  // El kernel sella la ref pedida y el dialecto que la atendió.
  assertEquals(response.turn, {
    model: { provider: "openrouter", model: "openai/gpt-5.2:nitro:exacto" },
    dialect: "openrouter-chat",
    provider: "OpenAI",
    serviceTier: "priority",
    cost: 0.0012,
    generationId: "gen-123",
  })

  const call = captured.calls[0]
  assertEquals(call.url, "https://openrouter.ai/api/v1/chat/completions")
  assertEquals(call.headers["authorization"], "Bearer sk-or-test")
  assertEquals(call.headers["x-openrouter-metadata"], "enabled")
  assertEquals(call.body.model, "openai/gpt-5.2:nitro:exacto")
  assertEquals(call.body.reasoning, { effort: "high" })
  assertEquals(call.body.max_completion_tokens, 123)
  assertEquals(call.body.reasoning_effort, undefined)
  assertEquals(call.body.stream_options, undefined)
  assertEquals(call.body.usage, undefined)
  assertEquals((call.body.messages as readonly unknown[])[0], {
    role: "system",
    content: "eres útil",
  })
  assertEquals((call.body.tools as readonly unknown[])[0], {
    type: "function",
    function: {
      name: "buscar",
      description: "Busca en el proyecto",
      parameters: TOOL.inputSchema,
    },
  })
  assertEquals(info.catalogId, "openai/gpt-5.2")
})

Deno.test("llm-openrouter: la respuesta deja el turno en el mensaje del asistente", async () => {
  const captured = capture((call) =>
    call.body.stream === true
      ? sseResponse([
        `data: ${
          JSON.stringify({
            id: "gen-agente",
            provider: "OpenAI",
            service_tier: "flex",
            choices: [{ delta: { content: "listo" } }],
            usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.000001 },
          })
        }\n\n`,
        "data: [DONE]\n\n",
      ])
      : jsonResponse({
        id: "gen-agente",
        provider: "OpenAI",
        service_tier: "flex",
        choices: [{ message: { role: "assistant", content: "listo" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.000001 },
      })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "openrouter", model: "openai/gpt-5.2" })

  const ctx = Context.create()
  const fibers = [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([])),
    ctx.use(memorySessionProvider()),
  ]
  await Promise.all(fibers.map((fiber) => fiber.await()))
  await ctx.use(agentComponent()).await()
  const answer = await (ctx.get("agent") as { run(input: string): Promise<string> }).run("hola")
  assertEquals(answer, "listo")

  const messages = (ctx.get("session") as { messages(): readonly Message[] }).messages()
  const assistant = messages.find((message) => message.role === "assistant")
  assertEquals(assistant?.turn, {
    model: { provider: "openrouter", model: "openai/gpt-5.2" },
    dialect: "openrouter-chat",
    provider: "OpenAI",
    serviceTier: "flex",
    cost: 0.000001,
    generationId: "gen-agente",
  })
})

Deno.test("llm-openrouter: el stream ignora comentarios, entrega deltas y cierra con el uso", async () => {
  const captured = capture(() =>
    sseResponse([
      ": OPENROUTER PROCESSING\n\n",
      'data: {"id":"gen-s","provider":"OpenAI","choices":[{"delta":{"content":"ho"}}]}\n\n',
      'data: {"id":"gen-s","choices":[{"delta":{"content":"la"}}]}\n\n',
      'data: {"id":"gen-s","model":"openai/gpt-5.2","provider":"OpenAI","service_tier":"priority","choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"cost":0.0004}}\n\n',
      "data: [DONE]\n\n",
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "openrouter", model: "openai/gpt-5.2:nitro" })
  assert(llm.stream !== undefined)
  const deltas: string[] = []
  let done: {
    content?: string | null
    served?: { provider?: string; serviceTier?: string; cost?: number; generationId?: string }
  } | undefined
  for await (
    const event of llm.stream!({ messages: [{ role: "user", content: "x" }], tools: [] })
  ) {
    if (event.type === "content") deltas.push(event.text)
    else done = event.response
  }
  assertEquals(deltas, ["ho", "la"])
  assertEquals(done?.content, "hola")
  assertEquals(done?.served, {
    provider: "OpenAI",
    serviceTier: "priority",
    cost: 0.0004,
    generationId: "gen-s",
  })
  assertEquals(captured.calls[0].body.stream, true)
})

Deno.test("llm-openrouter: una entrada de lote no se sirve en modo interactivo", async () => {
  const { models } = service()
  const { llm } = models.resolve({ provider: "openrouter", model: "openai/gpt-5.2:batch" })
  const error = await assertRejects(() =>
    llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  )
  assertEquals((error as { code?: string }).code, "dialect_unsupported")
  assertStringIncludes((error as Error).message, "chat")
})

Deno.test("llm-openrouter: sin credencial la llamada falla nombrando el almacén y la variable", async () => {
  const transport = llmTransport({
    fetch: () => Promise.reject(new Error("no debe salir")),
    credential: () => Promise.resolve(undefined),
  })
  const models = modelService({ providers: [openRouterProvider()], transport })
  const error = await assertRejects(() =>
    models.resolve({ provider: "openrouter", model: "openai/gpt-5.2" }).llm.complete({
      messages: [{ role: "user", content: "x" }],
      tools: [],
    })
  )
  assertEquals((error as { code?: string }).code, "missing_credential")
  assertStringIncludes((error as Error).message, 'store "openrouter"')
  assertStringIncludes((error as Error).message, "$OPENROUTER_API_KEY")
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

Deno.test("llm-openrouter: el hash pineado corresponde a las filas del paquete", async () => {
  const bytes = new TextEncoder().encode(canonicalJson({ entries: openRouterPinnedEntries() }))
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  )
  assertEquals(hash, OPENROUTER_TABLE_HASH)
})

Deno.test("llm-openrouter: connect es público, traduce el listado y persiste el snapshot", async () => {
  const captured = capture(() =>
    jsonResponse({
      data: [
        {
          id: "openai/gpt-5.2",
          context_length: 400_000,
          top_provider: { max_completion_tokens: 128_000 },
          architecture: { input_modalities: ["file", "image", "text"] },
          pricing: { prompt: "0.00000175", completion: "0.000014" },
          supported_parameters: ["tools", "reasoning"],
          created: 1765389775,
          expiration_date: null,
          endpoints: ["/api/v1/chat/completions", "/api/v1/responses"],
        },
        {
          id: "nuevo/modelo:free",
          context_length: 128_000,
          top_provider: { max_completion_tokens: 8_192 },
          architecture: { input_modalities: ["text"] },
          pricing: { prompt: "0", completion: "0" },
          supported_parameters: ["tools"],
          created: 1_700_000_000,
          expiration_date: "2020-01-01",
          endpoints: ["/api/v1/chat/completions"],
        },
      ],
    })
  )
  const cache = memoryCache()
  const models = modelService({
    providers: [openRouterProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      // El listado es público: la ruta no debe resolver la credencial.
      credential: () => Promise.reject(new Error("no debe resolver credencial")),
    }),
    cache,
    modelsDev: {
      source: "models.dev@test",
      providers: { openrouter: { "nuevo/modelo": { supportsReasoning: true } } },
    },
  })

  const pinned = models.providers()[0]
  assertEquals(pinned?.source, "pinned")
  assertEquals(pinned?.hash, OPENROUTER_TABLE_HASH)

  const diff = await models.connect!("openrouter")
  assertEquals(captured.calls[0]?.url, "https://openrouter.ai/api/v1/models")
  assertEquals(captured.calls[0]?.headers.authorization, undefined)
  assertEquals(captured.calls[0]?.headers.accept, "application/json")
  assertEquals(diff.added.includes("nuevo/modelo:free"), true)

  const connected = models.providers()[0]
  assertEquals(connected?.source, "connected")
  assertEquals(connected?.hash, diff.hash)

  const fresh = models.resolve({ provider: "openrouter", model: "nuevo/modelo:free" }).info
  assertEquals(fresh.contextWindow, 128_000)
  assertEquals(fresh.maxOutput, 8_192)
  assertEquals(fresh.cost, { input: 0, output: 0 })
  assertEquals(fresh.status, "deprecated")
  assertEquals(fresh.releaseDate, "2023-11-14")
  assertEquals(fresh.provenance?.contextWindow, "openrouter@connect")

  assertEquals(cache.files.has("providers/openrouter/models.json"), true)
})

Deno.test("llm-openrouter: la ventana cae en top_provider y un valor inválido se descarta", async () => {
  const captured = capture(() =>
    jsonResponse({
      data: [
        { id: "solo-anidada", top_provider: { context_length: 64_000 } },
        { id: "raiz-rota", context_length: -1, top_provider: { context_length: 32_000 } },
        { id: "raiz-texto", context_length: "128000" },
      ],
    })
  )
  const models = modelService({
    providers: [openRouterProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("sk"),
    }),
    modelsDev: {
      source: "models.dev@test",
      providers: { openrouter: { "raiz-texto": { contextWindow: 777 } } },
    },
  })
  await models.connect!("openrouter")

  const nested = models.resolve({ provider: "openrouter", model: "solo-anidada" }).info
  assertEquals(nested.contextWindow, 64_000)
  assertEquals(nested.provenance?.contextWindow, "openrouter@connect")

  // El valor raíz inválido no impide usar el anidado válido.
  const fallback = models.resolve({ provider: "openrouter", model: "raiz-rota" }).info
  assertEquals(fallback.contextWindow, 32_000)

  // Sin ventana creíble en el listado, models.dev completa.
  const text = models.resolve({ provider: "openrouter", model: "raiz-texto" }).info
  assertEquals(text.contextWindow, 777)
  assertEquals(text.provenance?.contextWindow, "models.dev@test")
})

Deno.test("llm-openrouter: un listado inválido no se persiste", async () => {
  const captured = capture(() => jsonResponse({ data: [{ nombre: "sin-id" }] }))
  const cache = memoryCache()
  const models = modelService({
    providers: [openRouterProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("sk"),
    }),
    cache,
  })
  await assertRejects(() => models.connect!("openrouter"), Error)
  assertEquals(cache.files.size, 0)
  assertEquals(models.providers()[0]?.source, "pinned")
})

Deno.test("llm-openrouter: respaldo webSearch (P63) emite openrouter:web_search solo en ruta oficial", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "gen_ws_1",
      choices: [{ message: { role: "assistant", content: "Resultado OpenRouter." } }],
      usage: { prompt_tokens: 12, completion_tokens: 6 },
    })
  )
  const transport = llmTransport({
    fetch: captured.fetch,
    credential: () => Promise.resolve("sk-or-test"),
  })
  const official = modelService({ providers: [openRouterProvider()], transport })
  const llm = official.resolve({ provider: "openrouter", model: "openai/gpt-5.2" }).llm
  assertEquals(llm.capabilities, { webSearch: true })

  // Proxy no oficial no declara capabilities.webSearch
  const proxy = modelService({
    providers: [openRouterProvider({ baseUrl: "https://proxy.example.com/api/v1" })],
    transport,
  })
  assertEquals(
    proxy.resolve({ provider: "openrouter", model: "openai/gpt-5.2" }).llm.capabilities,
    undefined,
  )

  const res = await llm.complete({
    messages: [{ role: "user", content: "última versión de deno" }],
    tools: [{ name: "http_fetch", inputSchema: { type: "object", properties: {} } }],
    webSearch: { maxResults: 4, allowedDomains: ["deno.com"] },
  })
  assertEquals(res.content, "Resultado OpenRouter.")
  const sent = captured.calls[0].body as Record<string, unknown>
  assertEquals(sent.tools, [
    {
      type: "function",
      function: { name: "http_fetch", parameters: { type: "object", properties: {} } },
    },
    {
      type: "openrouter:web_search",
      parameters: { max_results: 4, allowed_domains: ["deno.com"] },
    },
  ])
})
