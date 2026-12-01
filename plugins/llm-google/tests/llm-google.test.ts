/**
 * Pruebas de `llm-google` (M4).
 *
 * Cubren el criterio de la etapa sin red real: el catálogo pineado resuelve una ref y falla cerrado
 * con un id desconocido, el cuerpo traduce turnos y tools al cable de Gemini, el stream ignora los
 * pensamientos y cierra con un único `done`, y `connect` traduce el listado vivo sin persistir nada
 * cuando el esquema no cuadra. El transporte es del kernel y aquí se sustituye su `fetch`.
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
  type ModelService,
  modelService,
} from "@rorqual/harness"
import {
  fromGooglePayload,
  generateContentUrl,
  GOOGLE_GENERATE_CONTENT,
  GOOGLE_TABLE_HASH,
  GOOGLE_TABLE_SOURCE,
  googleGenerateContentBody,
  googlePinnedEntries,
  googleProvider,
  normalizeGoogleModel,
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
    readonly contextWindow?: number
    readonly maxOutput?: number
    readonly params?: Readonly<Record<string, unknown>>
    readonly credential?: () => Promise<string | undefined>
    readonly onResponseError?: (info: { readonly status: number; readonly body: string }) => void
  } = {},
): { readonly models: ModelService; readonly calls: Captured[] } {
  const captured = capture(() => jsonResponse({ candidates: [] }))
  return {
    models: modelService({
      providers: [googleProvider({
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
        ...(options.maxOutput === undefined ? {} : { maxOutput: options.maxOutput }),
        ...(options.params === undefined ? {} : { params: options.params }),
        ...(options.onResponseError === undefined
          ? {}
          : { onResponseError: options.onResponseError }),
      })],
      transport: llmTransport({
        fetch: options.captureFetch ?? captured.fetch,
        credential: options.credential ?? (() => Promise.resolve("goog-test")),
      }),
    }),
    calls: captured.calls,
  }
}

Deno.test("llm-google: el catálogo pineado resuelve la ref y publica su ruta", () => {
  const { models } = service()
  const pro = models.resolve({ provider: "google", model: "gemini-2.5-pro" }).info
  assertEquals(pro.catalogId, "gemini-2.5-pro")
  assertEquals(pro.contextWindow, 1_048_576)
  assertEquals(pro.maxOutput, 65_536)
  assertEquals(pro.endpoints, ["generateContent"])
  assertEquals(pro.inputModalities, ["text", "image", "file", "audio", "video"])
  assertEquals(pro.supportsTools, true)
  assertEquals(pro.supportsReasoning, true)
  assertEquals(pro.status, "stable")
  assertEquals(pro.releaseDate, "2025-06-17")
  assertEquals(pro.cost, { input: 1.25, output: 10 })
  assertEquals(pro.provenance?.contextWindow, GOOGLE_TABLE_SOURCE)
  assertEquals(pro.provenance?.cost, GOOGLE_TABLE_SOURCE)

  const neon = models.resolve({ provider: "google", model: "gemini-4-neon" }).info
  assertEquals(neon.maxOutput, 943_718)

  const route = models.providers().find((candidate) => candidate.route === "google")
  assertEquals(route?.source, "pinned")
  assertEquals(route?.hash, GOOGLE_TABLE_HASH)
  assertEquals(route?.dialect, "google-generate-content")
  assertEquals(route?.baseUrl, "https://generativelanguage.googleapis.com")
  assertEquals(route?.credential?.store, "google")
  assertEquals(route?.credential?.env, ["GOOGLE_API_KEY", "GEMINI_API_KEY"])
})

Deno.test("llm-google: un id fuera de la tabla falla cerrado y el despliegue lo agrega", () => {
  const { models } = service()
  const error = assertThrows(() =>
    models.resolve({ provider: "google", model: "gemini-9-inventado" })
  )
  assertEquals((error as { code?: string }).code, "unknown_model")

  // Un modelo declarado por el despliegue entra con lo que el operador conozca, nunca con cero.
  const deployed = service({ model: "gemini-9-inventado", contextWindow: 123_456 })
  const added = deployed.models.resolve({
    provider: "google",
    model: "gemini-9-inventado",
  }).info
  assertEquals(added.contextWindow, 123_456)
  assertEquals(added.maxOutput, undefined)
  assertEquals(added.provenance?.contextWindow, "deployment")
  assertEquals(added.endpoints, ["generateContent"])

  // El operador también pisa la ventana de una fila conocida.
  const overridden = service({ model: "gemini-2.5-pro", maxOutput: 4_096 })
  const row = overridden.models.resolve({ provider: "google", model: "gemini-2.5-pro" }).info
  assertEquals(row.maxOutput, 4_096)
  assertEquals(row.provenance?.maxOutput, "deployment")
  assertEquals(row.contextWindow, 1_048_576)
})

Deno.test("llm-google: generateContent arma el cuerpo y funde los turnos", async () => {
  const captured = capture(() => jsonResponse({ candidates: [{ content: { parts: [] } }] }))
  const { models } = service({
    captureFetch: captured.fetch,
    params: { temperature: 0.2, maxOutputTokens: 100 },
  })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  await llm.complete({
    messages: [
      { role: "system", content: "eres útil" },
      { role: "user", content: "busca" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "call_abc", name: "buscar", input: { q: "x" } },
          { id: "gcall_2", name: "buscar", input: { q: "y" } },
        ],
      },
      { role: "tool", content: '{"ok":true}', toolCallId: "call_abc" },
      { role: "tool", content: "listo", toolCallId: "gcall_2" },
    ],
    tools: [TOOL],
  })

  const call = captured.calls[0]
  assertEquals(
    call.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
  )
  assertEquals(call.headers["x-goog-api-key"], "goog-test")
  assertEquals(call.headers.authorization, undefined)
  assertEquals(call.headers.accept, "application/json")
  assertEquals(call.body.systemInstruction, { parts: [{ text: "eres útil" }] })
  // El id del modelo lo declaró el modelo y se conserva; el sintetizado no se repite, y el
  // `functionResponse` viaja sin id cuando el id era inventado (se empareja por nombre).
  assertEquals(call.body.contents, [
    { role: "user", parts: [{ text: "busca" }] },
    {
      role: "model",
      parts: [
        { functionCall: { name: "buscar", args: { q: "x" }, id: "call_abc" } },
        { functionCall: { name: "buscar", args: { q: "y" } } },
      ],
    },
    {
      role: "user",
      parts: [
        { functionResponse: { name: "buscar", response: { ok: true }, id: "call_abc" } },
        { functionResponse: { name: "buscar", response: { result: "listo" } } },
      ],
    },
  ])
  assertEquals(call.body.tools, [{
    functionDeclarations: [{
      name: "buscar",
      description: "Busca en el proyecto",
      parameters: TOOL.inputSchema,
    }],
  }])
  assertEquals(call.body.generationConfig, { temperature: 0.2, maxOutputTokens: 100 })
  assertEquals(call.body.model, undefined)
  assertEquals(call.body.stream, undefined)
})

Deno.test("llm-google: un resultado de tool sin nombre ni llamada previa falla explícito", async () => {
  const captured = capture(() => jsonResponse({ candidates: [{ content: { parts: [] } }] }))
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(() =>
    llm.complete({
      messages: [
        { role: "user", content: "x" },
        { role: "tool", content: "listo", toolCallId: "call_desconocido" },
      ],
      tools: [],
    })
  ) as Error
  assertEquals((error as { code?: string }).code, "invalid_input")
  assertStringIncludes(error.message, "call_desconocido")
  assertEquals(captured.calls.length, 0)
})

Deno.test("llm-google: sin overrides el maxOutputTokens sale del catálogo", async () => {
  const captured = capture(() => jsonResponse({ candidates: [{ content: { parts: [] } }] }))
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-4-neon" })
  await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  assertEquals(captured.calls[0].body.generationConfig, { maxOutputTokens: 943_718 })
  assertEquals(captured.calls[0].body.tools, undefined)
  assertEquals(captured.calls[0].body.systemInstruction, undefined)
})

Deno.test("llm-google: la respuesta completa trae texto, tools, uso y el turno", async () => {
  const captured = capture(() =>
    jsonResponse({
      responseId: "resp-1",
      candidates: [{
        content: {
          parts: [
            { text: "voy" },
            { functionCall: { name: "buscar", args: { q: "x" }, id: "call_abc" } },
            { functionCall: { name: "buscar", args: { q: "y" } } },
          ],
        },
        finishReason: "STOP",
      }],
      usageMetadata: {
        promptTokenCount: 3,
        candidatesTokenCount: 4,
        cachedContentTokenCount: 1,
        thoughtsTokenCount: 2,
      },
    })
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const response = await llm.complete({
    messages: [{ role: "user", content: "busca" }],
    tools: [TOOL],
  })
  assertEquals(response.content, "voy")
  assertEquals(response.toolCalls, [
    { id: "call_abc", name: "buscar", input: { q: "x" } },
    { id: "gcall_2", name: "buscar", input: { q: "y" } },
  ])
  // `total` no se emite: Gemini no lo reporta.
  assertEquals(response.usage, { input: 3, output: 4, cachedInput: 1, reasoning: 2 })
  assertEquals(response.served, { generationId: "resp-1" })
  assertEquals(response.replay, undefined)
  assertEquals(response.turn, {
    model: { provider: "google", model: "gemini-2.5-pro" },
    dialect: "google-generate-content",
    generationId: "resp-1",
  })
})

Deno.test("llm-google: el stream ignora pensamientos y cierra con un solo done", async () => {
  const captured = capture(() =>
    sseResponse([
      'data: {"responseId":"resp-s","candidates":[{"content":{"parts":[{"text":"ho","thought":true}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"ho"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"la"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"buscar","args":{"q":"x"},"id":"call_s"},"thoughtSignature":"sig-stream"}]}}]}\n\n',
      'data: {"responseId":"resp-s","candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":2}}\n\n',
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-flash" })
  assert(llm.stream !== undefined)
  const deltas: string[] = []
  let done:
    | {
      readonly content?: string | null
      readonly toolCalls?: readonly { id: string; name: string; input?: unknown }[]
      readonly usage?: { input: number; output: number }
      readonly served?: { generationId?: string }
      readonly replay?: { readonly items?: readonly unknown[] }
    }
    | undefined
  for await (
    const event of llm.stream!({
      messages: [{ role: "user", content: "x" }],
      tools: [TOOL],
    })
  ) {
    if (event.type === "content") deltas.push(event.text)
    else done = event.response
  }
  assertEquals(deltas, ["ho", "la"])
  assertEquals(done?.content, "hola")
  assertEquals(done?.toolCalls, [{ id: "call_s", name: "buscar", input: { q: "x" } }])
  assertEquals(done?.usage, { input: 1, output: 2 })
  assertEquals(done?.served, { generationId: "resp-s" })
  assert(
    done?.replay?.items?.some((part) =>
      (part as { readonly thoughtSignature?: string }).thoughtSignature === "sig-stream"
    ),
  )
  assertEquals(
    captured.calls[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
  )
  assertEquals(captured.calls[0].headers.accept, "text/event-stream")
})

Deno.test("llm-google: un estado no exitoso falla sin propagar el cuerpo", async () => {
  const seen: { status: number; body: string }[] = []
  const captured = capture(() => jsonResponse({ error: { message: "cuota" } }, 429))
  const { models } = service({
    captureFetch: captured.fetch,
    onResponseError: (info) => seen.push({ status: info.status, body: info.body }),
  })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(() =>
    llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  ) as Error
  assertEquals(error.message, "LLM request failed: HTTP 429")
  assert(!error.message.includes("cuota"))
  assertEquals(seen, [{ status: 429, body: JSON.stringify({ error: { message: "cuota" } }) }])
})

Deno.test("llm-google: un error o un bloqueo en el cuerpo es un fallo", async () => {
  const cases: readonly { payload: unknown; expected: string }[] = [
    { payload: { error: { message: "API key not valid" } }, expected: "API key not valid" },
    {
      payload: { promptFeedback: { blockReason: "SAFETY" } },
      expected: "blocked: SAFETY",
    },
    {
      payload: {
        candidates: [{ content: { parts: [] }, finishReason: "SAFETY" }],
      },
      expected: "blocked: SAFETY",
    },
  ]
  for (const item of cases) {
    const captured = capture(() => jsonResponse(item.payload))
    const { models } = service({ captureFetch: captured.fetch })
    const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
    const error = await assertRejects(() =>
      llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
    ) as Error
    assertStringIncludes(error.message, item.expected)
  }

  // Un bloqueo también puede llegar dentro del stream, con estado 200.
  const captured = capture(() =>
    sseResponse(['data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}\n\n'])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(async () => {
    for await (const _ of llm.stream!({ messages: [], tools: [] })) {
      throw new Error("no debe entregar eventos")
    }
  }) as Error
  assertStringIncludes(error.message, "PROHIBITED_CONTENT")
})

Deno.test("llm-google: sin credencial la llamada falla nombrando el almacén y las variables", async () => {
  const { models } = service({ credential: () => Promise.resolve(undefined) })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(() =>
    llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  ) as Error
  assertEquals((error as { code?: string }).code, "missing_credential")
  assertStringIncludes(error.message, 'store "google"')
  assertStringIncludes(error.message, "$GOOGLE_API_KEY")
  assertStringIncludes(error.message, "$GEMINI_API_KEY")
})

Deno.test("llm-google: el id del modelo se normaliza y se codifica en la ruta", () => {
  assertEquals(normalizeGoogleModel("models/gemini-2.5-pro"), "gemini-2.5-pro")
  assertEquals(normalizeGoogleModel("gemini-2.5-pro"), "gemini-2.5-pro")
  const route = {
    id: "google",
    dialect: "google-generate-content",
    baseUrl: "https://generativelanguage.googleapis.com/",
  }
  assertEquals(
    generateContentUrl(route, "models/gemini-2.5-pro", false),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
  )
  assertEquals(
    generateContentUrl(route, "models/tuned/a", true),
    "https://generativelanguage.googleapis.com/v1beta/models/tuned%2Fa:streamGenerateContent?alt=sse",
  )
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

Deno.test("llm-google: el hash pineado corresponde a las filas del paquete", async () => {
  const bytes = new TextEncoder().encode(canonicalJson({ entries: googlePinnedEntries() }))
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  )
  assertEquals(hash, GOOGLE_TABLE_HASH)
})

Deno.test("llm-google: connect traduce el listado vivo y persiste el snapshot", async () => {
  const captured = capture(() =>
    jsonResponse({
      models: [
        {
          name: "models/gemini-2.5-pro",
          baseModelId: "gemini-2.5-pro",
          inputTokenLimit: 2_000_000,
          outputTokenLimit: 65_536,
          supportedGenerationMethods: ["generateContent", "countTokens"],
          thinking: true,
        },
        {
          name: "models/text-embedding-004",
          supportedGenerationMethods: ["embedContent"],
        },
        {
          name: "models/gemini-nuevo",
          inputTokenLimit: 128_000,
          outputTokenLimit: 8_192,
          supportedGenerationMethods: ["generateContent"],
          thinking: false,
        },
      ],
    })
  )
  const cache = memoryCache()
  const models = modelService({
    providers: [googleProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("goog-test"),
    }),
    cache,
  })

  assertEquals(models.providers()[0]?.source, "pinned")
  assertEquals(models.providers()[0]?.hash, GOOGLE_TABLE_HASH)

  const diff = await models.connect!("google")
  assertEquals(
    captured.calls[0]?.url,
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
  )
  assertEquals(captured.calls[0]?.headers["x-goog-api-key"], "goog-test")
  // El listado descarta lo que no sirve `generateContent` y agrega el id nuevo con lo que reporta.
  assertEquals(diff.added, ["gemini-nuevo"])
  assertEquals(diff.removed.includes("gemini-2.5-flash"), true)
  assertEquals(diff.changed, [{ id: "gemini-2.5-pro", fields: ["contextWindow"] }])

  const connected = models.providers()[0]
  assertEquals(connected?.source, "connected")
  assertEquals(connected?.hash, diff.hash)

  // El proveedor gana en la ventana; un id que la tabla no conoce conserva lo que el listado declara.
  const pro = models.resolve({ provider: "google", model: "gemini-2.5-pro" }).info
  assertEquals(pro.contextWindow, 2_000_000)
  assertEquals(pro.provenance?.contextWindow, "google@connect")
  assertEquals(pro.cost, { input: 1.25, output: 10 })

  const fresh = models.resolve({ provider: "google", model: "gemini-nuevo" }).info
  assertEquals(fresh.contextWindow, 128_000)
  assertEquals(fresh.maxOutput, 8_192)
  assertEquals(fresh.provenance?.contextWindow, "google@connect")
  assertEquals(fresh.cost, undefined)

  assertEquals(cache.files.has("providers/google/models.json"), true)
})

Deno.test("llm-google: una ventana inválida se descarta y la tabla completa el hueco", async () => {
  const captured = capture(() =>
    jsonResponse({
      models: [
        {
          name: "models/gemini-2.5-pro",
          inputTokenLimit: -1,
          outputTokenLimit: 8_192,
          supportedGenerationMethods: ["generateContent"],
        },
        {
          name: "models/gemini-nuevo",
          inputTokenLimit: 0,
          outputTokenLimit: 4_096,
          supportedGenerationMethods: ["generateContent"],
        },
      ],
    })
  )
  const cache = memoryCache()
  const models = modelService({
    providers: [googleProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("goog-test"),
    }),
    cache,
  })
  const diff = await models.connect!("google")
  assertEquals(diff.added, ["gemini-nuevo"])

  // La tabla pineada completa la ventana que el listado declara mal.
  const pro = models.resolve({ provider: "google", model: "gemini-2.5-pro" }).info
  assertEquals(pro.contextWindow, 1_048_576)
  assertEquals(pro.provenance?.contextWindow, GOOGLE_TABLE_SOURCE)

  // Sin tabla ni models.dev para un id nuevo, no se inventa una ventana; la salida válida sí viaja.
  const fresh = models.resolve({ provider: "google", model: "gemini-nuevo" }).info
  assertEquals(fresh.contextWindow, undefined)
  assertEquals(fresh.maxOutput, 4_096)
  assertEquals(cache.files.has("providers/google/models.json"), true)
})

Deno.test("llm-google: un listado inválido no se persiste", async () => {
  const captured = capture(() => jsonResponse({ models: [{ nombre: "sin-name" }] }))
  const cache = memoryCache()
  const models = modelService({
    providers: [googleProvider()],
    transport: llmTransport({
      fetch: captured.fetch,
      credential: () => Promise.resolve("goog-test"),
    }),
    cache,
  })
  const error = await assertRejects(() => models.connect!("google"))
  assertEquals((error as { code?: string }).code, "invalid_input")
  assertEquals(cache.files.size, 0)
  assertEquals(models.providers()[0]?.source, "pinned")
})

Deno.test("llm-google: las declaraciones usan el subconjunto de Schema de Gemini", () => {
  const inputSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      mode: { type: "string", enum: ["a", "b"], description: "modo" },
      nested: {
        type: "object",
        additionalProperties: false,
        properties: {
          value: { type: "string", additionalProperties: { type: "string" } },
        },
        required: ["value"],
      },
      list: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { id: { type: "string" } },
        },
      },
    },
    required: ["mode"],
  }
  const body = googleGenerateContentBody({
    request: {
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "t", inputSchema }],
    },
    context: { params: {}, model: "gemini-4-hydrogen" },
  })
  const declarations =
    (body.tools as { functionDeclarations: Record<string, unknown>[] }[])[0].functionDeclarations
  const parameters = declarations[0].parameters as Record<string, unknown>
  assertEquals(JSON.stringify(parameters).includes("additionalProperties"), false)
  assertEquals(parameters.type, "object")
  assertEquals(parameters.required, ["mode"])
  const properties = parameters.properties as Record<string, Record<string, unknown>>
  assertEquals(properties.mode.enum, ["a", "b"])
  assertEquals(properties.nested.required, ["value"])
  const nestedProperties = properties.nested.properties as Record<string, Record<string, unknown>>
  assertEquals(nestedProperties.value.type, "string")
  const items = properties.list.items as Record<string, unknown>
  assertEquals(items.type, "object")
  // El esquema de la tool queda intacto: la validación sigue siendo JSON Schema completo.
  assertEquals(inputSchema.additionalProperties, false)
  assertEquals(inputSchema.properties.nested.additionalProperties, false)
  assertEquals(inputSchema.properties.nested.properties.value.additionalProperties, {
    type: "string",
  })
})

Deno.test("llm-google: el replay devuelve el thoughtSignature en el turno siguiente", () => {
  const parts = [
    { text: "pensando", thought: true, thoughtSignature: "sig-1" },
    {
      functionCall: { name: "buscar", args: { q: "x" }, id: "call_1" },
      thoughtSignature: "sig-1",
    },
  ]
  const response = fromGooglePayload({
    responseId: "resp-1",
    candidates: [{ content: { parts }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2 },
  }, "gemini-4-hydrogen")
  assertEquals(response.replay?.dialect, GOOGLE_GENERATE_CONTENT)
  assertEquals(response.replay?.model, "gemini-4-hydrogen")
  assertEquals(response.replay?.responseId, "resp-1")
  assertEquals(response.replay?.items, parts)

  const request = {
    messages: [
      { role: "user" as const, content: "x" },
      {
        role: "assistant" as const,
        content: "",
        toolCalls: [{ id: "call_1", name: "buscar", input: { q: "x" } }],
        replay: response.replay!,
      },
      { role: "tool" as const, content: '{"ok":true}', toolCallId: "call_1" },
    ],
    tools: [TOOL],
  }
  const body = googleGenerateContentBody({
    request,
    context: { params: {}, model: "gemini-4-hydrogen" },
  })
  assertEquals(body.contents, [
    { role: "user", parts: [{ text: "x" }] },
    { role: "model", parts },
    {
      role: "user",
      parts: [{ functionResponse: { name: "buscar", response: { ok: true }, id: "call_1" } }],
    },
  ])

  // Un sobre de otro modelo se descarta y el turno se reconstruye sin la firma.
  const other = googleGenerateContentBody({
    request,
    context: { params: {}, model: "gemini-4-neon" },
  })
  assertEquals(JSON.stringify(other.contents).includes("sig-1"), false)
})

Deno.test("llm-google: un resultado de tool con lista se envuelve en un objeto", () => {
  const body = googleGenerateContentBody({
    request: {
      messages: [
        { role: "user", content: "lista" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_list", name: "listar", input: {} }],
        },
        { role: "tool", content: '["a","b"]', toolCallId: "call_list" },
      ],
      tools: [{ name: "listar", inputSchema: { type: "object", properties: {} } }],
    },
    context: { params: {}, model: "gemini-4-hydrogen" },
  })
  const contents = body.contents as { role: string; parts: Record<string, unknown>[] }[]
  const response = contents[2].parts[0].functionResponse as Record<string, unknown>
  assertEquals(response, { name: "listar", response: { result: ["a", "b"] }, id: "call_list" })
})
