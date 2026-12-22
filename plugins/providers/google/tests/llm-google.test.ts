/**
 * Pruebas de `llm-google` (M4, D302).
 *
 * Cubren el criterio de la etapa sin red real: el catálogo pineado resuelve una ref y falla cerrado
 * con un id desconocido; el cuerpo es una interacción stateless (`store: false`, historia completa
 * en `input`); el stream traduce los eventos de la API y cierra con `interaction.completed`; el
 * dialecto retirado falla con un mensaje accionable; y `connect` traduce el listado vivo sin
 * persistir nada cuando el esquema no cuadra. El transporte es del kernel y aquí se sustituye su
 * `fetch`.
 *
 * Los cuerpos y eventos de las pruebas siguen la forma de la referencia oficial de la API
 * (`/v1/interactions` y `/v1/models`), no una invención del dialecto.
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
  fromGoogleInteraction,
  GOOGLE_GENERATE_CONTENT,
  GOOGLE_INTERACTIONS,
  GOOGLE_TABLE_HASH,
  GOOGLE_TABLE_SOURCE,
  googleDialects,
  googleInputSteps,
  googleInteractionsBody,
  googlePinnedEntries,
  googleProvider,
  interactionsUrl,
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

/** Paso `thought` de la fixture: es el único estado opaco que viaja en el sobre. */
const THOUGHT = {
  type: "thought",
  signature: "sig-1",
  summary: [{ type: "text", text: "pensando" }],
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

/** Un frame SSE con nombre de evento y JSON; el nombre se repite dentro del cuerpo. */
function sse(event: string, payload: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify({ ...payload, event_type: event })}\n\n`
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
  const captured = capture(() => jsonResponse({ id: "int_0", status: "completed", steps: [] }))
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
  assertEquals(pro.endpoints, ["interactions"])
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
  assertEquals(route?.dialect, GOOGLE_INTERACTIONS)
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
  assertEquals(added.endpoints, ["interactions"])

  // El operador también pisa la ventana de una fila conocida.
  const overridden = service({ model: "gemini-2.5-pro", maxOutput: 4_096 })
  const row = overridden.models.resolve({ provider: "google", model: "gemini-2.5-pro" }).info
  assertEquals(row.maxOutput, 4_096)
  assertEquals(row.provenance?.maxOutput, "deployment")
  assertEquals(row.contextWindow, 1_048_576)
})

Deno.test("llm-google: el cuerpo es una interacción stateless con pasos y tools", async () => {
  const captured = capture(() => jsonResponse({ id: "int_1", status: "completed", steps: [] }))
  const { models } = service({
    captureFetch: captured.fetch,
    params: { temperature: 0.2, max_output_tokens: 100 },
  })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  await llm.complete({
    messages: [
      { role: "system", content: "eres útil" },
      { role: "user", content: "busca" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_abc", name: "buscar", input: { q: "x" } }],
      },
      { role: "tool", content: '{"ok":true}', toolCallId: "call_abc" },
    ],
    tools: [TOOL],
  })

  const call = captured.calls[0]
  assertEquals(call.url, "https://generativelanguage.googleapis.com/v1/interactions")
  assertEquals(call.headers["x-goog-api-key"], "goog-test")
  assertEquals(call.headers.authorization, undefined)
  assertEquals(call.headers.accept, "application/json")
  assertEquals(call.body.model, "gemini-2.5-pro")
  assertEquals(call.body.store, false)
  assertEquals(call.body.stream, undefined)
  assertEquals(call.body.system_instruction, "eres útil")
  // La historia viaja completa en `input`: user_input, la llamada y su resultado con `call_id`.
  assertEquals(call.body.input, [
    { type: "user_input", content: [{ type: "text", text: "busca" }] },
    { type: "function_call", id: "call_abc", name: "buscar", arguments: { q: "x" } },
    {
      type: "function_result",
      name: "buscar",
      call_id: "call_abc",
      result: [{ type: "text", text: '{"ok":true}' }],
    },
  ])
  assertEquals(call.body.tools, [{
    type: "function",
    name: "buscar",
    description: "Busca en el proyecto",
    parameters: TOOL.inputSchema,
  }])
  // `temperature` no viaja: la API no la declara y Gemini 4 la ignora.
  assertEquals(call.body.generation_config, { max_output_tokens: 100 })
})

Deno.test("llm-google: un resultado de tool sin id o sin nombre falla explícito", async () => {
  const captured = capture(() => jsonResponse({ id: "int_1", status: "completed", steps: [] }))
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })

  const noId = await assertRejects(() =>
    llm.complete({
      messages: [
        { role: "user", content: "x" },
        { role: "tool", content: "listo" },
      ],
      tools: [],
    })
  ) as Error
  assertEquals((noId as { code?: string }).code, "invalid_input")
  assertStringIncludes(noId.message, "toolCallId")

  const unknown = await assertRejects(() =>
    llm.complete({
      messages: [
        { role: "user", content: "x" },
        { role: "tool", content: "listo", toolCallId: "call_desconocido" },
      ],
      tools: [],
    })
  ) as Error
  assertEquals((unknown as { code?: string }).code, "invalid_input")
  assertStringIncludes(unknown.message, "call_desconocido")
  assertEquals(captured.calls.length, 0)
})

Deno.test("llm-google: sin overrides el max_output_tokens sale del catálogo", async () => {
  const captured = capture(() => jsonResponse({ id: "int_1", status: "completed", steps: [] }))
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-4-neon" })
  await llm.complete({ messages: [{ role: "user", content: "x" }], tools: [] })
  assertEquals(captured.calls[0].body.generation_config, { max_output_tokens: 943_718 })
  assertEquals(captured.calls[0].body.tools, undefined)
  assertEquals(captured.calls[0].body.system_instruction, undefined)
})

Deno.test("llm-google: la respuesta completa trae pasos, uso, id y sobre de replay", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "int_1",
      status: "requires_action",
      steps: [
        THOUGHT,
        { type: "model_output", content: [{ type: "text", text: "voy" }] },
        { type: "function_call", id: "fc_1", name: "buscar", arguments: { q: "x" } },
      ],
      usage: {
        total_input_tokens: 3,
        total_output_tokens: 4,
        total_cached_tokens: 1,
        total_thought_tokens: 2,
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
  assertEquals(response.toolCalls, [{ id: "fc_1", name: "buscar", input: { q: "x" } }])
  // `total` no se emite: el contrato lo deja opcional y el dialecto no lo inventa.
  assertEquals(response.usage, { input: 3, output: 4, cachedInput: 1, reasoning: 2 })
  assertEquals(response.served, { generationId: "int_1" })
  // El sobre guarda solo el paso opaco: el texto y la llamada se reconstruyen del transcript.
  assertEquals(response.replay, {
    dialect: GOOGLE_INTERACTIONS,
    model: "gemini-2.5-pro",
    responseId: "int_1",
    items: [THOUGHT],
  })
  assertEquals(response.turn, {
    model: { provider: "google", model: "gemini-2.5-pro" },
    dialect: "google-interactions",
    generationId: "int_1",
  })
})

Deno.test("llm-google: el replay reenvía el pensamiento y no duplica el texto", () => {
  const items = [
    { type: "user_input", content: [{ type: "text", text: "busca" }] },
    THOUGHT,
    { type: "model_output", content: [{ type: "text", text: "voy" }] },
    { type: "function_call", id: "fc_1", name: "buscar", arguments: { q: "x" } },
    {
      type: "function_result",
      name: "buscar",
      call_id: "fc_1",
      result: [{ type: "text", text: '{"ok":true}' }],
    },
  ]
  const replay = {
    dialect: GOOGLE_INTERACTIONS,
    model: "gemini-2.5-pro",
    responseId: "int_1",
    items: [THOUGHT],
  }

  const steps = googleInputSteps([
    { role: "system", content: "eres útil" },
    { role: "user", content: "busca" },
    {
      role: "assistant",
      content: "voy",
      toolCalls: [{ id: "fc_1", name: "buscar", input: { q: "x" } }],
      replay,
    },
    { role: "tool", content: '{"ok":true}', toolCallId: "fc_1" },
  ], "gemini-2.5-pro")
  assertEquals(steps, items)

  // Un sobre de otro modelo se descarta; el turno se reconstruye sin el paso de pensamiento.
  const other = googleInputSteps([
    { role: "user", content: "busca" },
    {
      role: "assistant",
      content: "voy",
      toolCalls: [{ id: "fc_1", name: "buscar", input: { q: "x" } }],
      replay,
    },
  ], "gemini-4-neon")
  assertEquals(other, [
    { type: "user_input", content: [{ type: "text", text: "busca" }] },
    { type: "model_output", content: [{ type: "text", text: "voy" }] },
    { type: "function_call", id: "fc_1", name: "buscar", arguments: { q: "x" } },
  ])
})

Deno.test("llm-google: el stream traduce texto, uso, id y pensamiento", async () => {
  const captured = capture(() =>
    sseResponse([
      sse("interaction.created", { interaction: { id: "int_s", status: "in_progress" } }),
      sse("step.start", { index: 0, step: { type: "thought" } }),
      sse("step.delta", {
        index: 0,
        delta: { type: "thought_summary", content: { type: "text", text: "pensando" } },
      }),
      sse("step.delta", { index: 0, delta: { type: "thought_signature", signature: "sig-1" } }),
      sse("step.stop", { index: 0 }),
      sse("step.start", { index: 1, step: { type: "model_output" } }),
      sse("step.delta", { index: 1, delta: { type: "text", text: "ho" } }),
      sse("step.delta", { index: 1, delta: { type: "text", text: "la" } }),
      sse("step.stop", { index: 1 }),
      sse("interaction.completed", {
        interaction: {
          id: "int_s",
          status: "completed",
          usage: { total_input_tokens: 4, total_output_tokens: 2 },
          steps: [THOUGHT, { type: "model_output", content: [{ type: "text", text: "hola" }] }],
        },
      }),
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-flash" })
  assert(llm.stream !== undefined)
  const deltas: string[] = []
  let done:
    | {
      readonly content?: string | null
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
  assertEquals(done?.usage, { input: 4, output: 2 })
  assertEquals(done?.served, { generationId: "int_s" })
  assertEquals(done?.replay?.items, [THOUGHT])
  assertEquals(captured.calls[0].url, "https://generativelanguage.googleapis.com/v1/interactions")
  assertEquals(captured.calls[0].body.stream, true)
  assertEquals(captured.calls[0].headers.accept, "text/event-stream")
})

Deno.test("llm-google: el stream arma la llamada desde arguments_delta si el cierre no trae pasos", async () => {
  const captured = capture(() =>
    sseResponse([
      sse("step.start", {
        index: 0,
        step: { type: "function_call", id: "fc_9", name: "buscar" },
      }),
      sse("step.delta", { index: 0, delta: { type: "arguments_delta", arguments: '{"q":' } }),
      sse("step.delta", { index: 0, delta: { type: "arguments_delta", arguments: '"x"}' } }),
      sse("interaction.completed", {
        interaction: {
          id: "int_call",
          status: "requires_action",
          usage: { total_input_tokens: 2, total_output_tokens: 3 },
        },
      }),
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  let done:
    | { readonly content?: string | null; readonly toolCalls?: readonly unknown[] }
    | undefined
  for await (const event of llm.stream!({ messages: [], tools: [TOOL] })) {
    if (event.type === "done") done = event.response
  }
  assertEquals(done?.content, null)
  assertEquals(done?.toolCalls, [{ id: "fc_9", name: "buscar", input: { q: "x" } }])
})

Deno.test("llm-google: el texto sin step.start se entrega y el de un pensamiento no", async () => {
  const captured = capture(() =>
    sseResponse([
      // Un servidor que no anuncia el paso de salida igual manda el texto: no se pierde.
      sse("step.delta", { index: 0, delta: { type: "text", text: "sin " } }),
      sse("step.delta", { index: 0, delta: { type: "text", text: "paso" } }),
      // El texto de un paso de pensamiento no es contenido del contrato.
      sse("step.start", { index: 1, step: { type: "thought" } }),
      sse("step.delta", { index: 1, delta: { type: "text", text: "razonamiento" } }),
      sse("interaction.completed", {
        interaction: { id: "int_fallback", status: "completed" },
      }),
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const deltas: string[] = []
  let content: string | null | undefined
  for await (const event of llm.stream!({ messages: [], tools: [] })) {
    if (event.type === "content") deltas.push(event.text)
    else content = event.response.content
  }
  assertEquals(deltas, ["sin ", "paso"])
  assertEquals(content, "sin paso")
})

Deno.test("llm-google: un stream sin interaction.completed falla cerrado", async () => {
  const captured = capture(() =>
    sseResponse([
      sse("step.start", { index: 0, step: { type: "model_output" } }),
      sse("step.delta", { index: 0, delta: { type: "text", text: "parcial" } }),
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(async () => {
    for await (const _ of llm.stream!({ messages: [], tools: [] })) {
      // El texto parcial se entrega; el cierre falta.
    }
  }) as Error
  assertStringIncludes(error.message, "interaction.completed")
})

Deno.test("llm-google: unos argumentos de tool inválidos en el stream fallan cerrado", async () => {
  const captured = capture(() =>
    sseResponse([
      sse("step.start", {
        index: 0,
        step: { type: "function_call", id: "fc_1", name: "buscar" },
      }),
      sse("step.delta", { index: 0, delta: { type: "arguments_delta", arguments: "{roto" } }),
      sse("interaction.completed", {
        interaction: { id: "int_x", status: "requires_action" },
      }),
    ])
  )
  const { models } = service({ captureFetch: captured.fetch })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(async () => {
    for await (const _ of llm.stream!({ messages: [], tools: [] })) {
      // sin texto: el fallo llega al cerrar
    }
  }) as Error
  assertStringIncludes(error.message, "invalid JSON arguments")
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

Deno.test("llm-google: un error o un estado terminal en el cuerpo es un fallo", async () => {
  const cases: readonly { payload: unknown; expected: string }[] = [
    { payload: { error: { message: "API key not valid" } }, expected: "API key not valid" },
    { payload: { id: "int_x", status: "failed" }, expected: "LLM interaction failed" },
    { payload: { id: "int_x", status: "cancelled" }, expected: "was cancelled" },
    {
      payload: { id: "int_x", status: "completed" },
      expected: "did not contain steps",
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
})

Deno.test("llm-google: el evento error del stream va al log y no al error del run", async () => {
  const seen: { status: number; body: string }[] = []
  const captured = capture(() =>
    sseResponse([
      sse("error", {
        error: { code: "not_found", message: "Failed to get completed interaction." },
      }),
    ])
  )
  const { models } = service({
    captureFetch: captured.fetch,
    onResponseError: (info) => seen.push({ status: info.status, body: info.body }),
  })
  const { llm } = models.resolve({ provider: "google", model: "gemini-2.5-pro" })
  const error = await assertRejects(async () => {
    for await (const _ of llm.stream!({ messages: [], tools: [] })) {
      throw new Error("no debe entregar eventos")
    }
  }) as Error
  assertStringIncludes(error.message, "LLM request failed: Failed to get completed interaction.")
  assertEquals(seen.length, 1)
  assertStringIncludes(seen[0].body, "Failed to get completed interaction.")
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

Deno.test("llm-google: la URL es la de la versión estable y el modelo no viaja en ella", () => {
  assertEquals(normalizeGoogleModel("models/gemini-2.5-pro"), "gemini-2.5-pro")
  assertEquals(normalizeGoogleModel("gemini-2.5-pro"), "gemini-2.5-pro")
  const route = {
    id: "google",
    dialect: GOOGLE_INTERACTIONS,
    baseUrl: "https://generativelanguage.googleapis.com/",
  }
  assertEquals(
    interactionsUrl(route),
    "https://generativelanguage.googleapis.com/v1/interactions",
  )
  assertEquals(interactionsUrl(route).includes("gemini"), false)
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
          name: "models/gemini-interacciones",
          inputTokenLimit: 128_000,
          outputTokenLimit: 8_192,
          supportedGenerationMethods: ["createInteraction"],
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
    "https://generativelanguage.googleapis.com/v1/models?pageSize=1000",
  )
  assertEquals(captured.calls[0]?.headers["x-goog-api-key"], "goog-test")
  // El listado descarta lo que no genera texto y agrega el id nuevo con lo que reporta.
  assertEquals(diff.added, ["gemini-interacciones"])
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

  const fresh = models.resolve({ provider: "google", model: "gemini-interacciones" }).info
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

Deno.test("llm-google: las declaraciones usan el subconjunto de Schema de Google", () => {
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
  const body = googleInteractionsBody({
    request: {
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "t", inputSchema }],
    },
    context: { params: {}, model: "gemini-4-hydrogen" },
    stream: false,
  })
  const declarations = body.tools as Record<string, unknown>[]
  assertEquals(declarations[0].type, "function")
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

Deno.test("llm-google: una configuración con el dialecto retirado falla con mensaje accionable", () => {
  const models = modelService({
    providers: [
      googleDialects(),
      {
        id: "legacy",
        routes: [{
          id: "google-vieja",
          dialect: GOOGLE_GENERATE_CONTENT,
          baseUrl: "https://generativelanguage.googleapis.com",
        }],
      },
    ],
    transport: llmTransport({
      fetch: () => Promise.resolve(jsonResponse({})),
      credential: () => Promise.resolve("goog-test"),
    }),
  })
  const error = assertThrows(() =>
    models.resolve({ provider: "google-vieja", model: "gemini-2.5-pro" })
  ) as Error
  assertEquals((error as { code?: string }).code, "dialect_unsupported")
  assertStringIncludes(error.message, GOOGLE_GENERATE_CONTENT)
  assertStringIncludes(error.message, GOOGLE_INTERACTIONS)
  assertStringIncludes(error.message, "providers.json")
})

Deno.test("llm-google: una respuesta sin pasos de pensamiento no produce sobre", () => {
  const response = fromGoogleInteraction({
    id: "int_1",
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text: "hola" }] }],
    usage: { total_input_tokens: 1, total_output_tokens: 1 },
  }, "gemini-2.5-pro")
  assertEquals(response.replay, undefined)
  assertEquals(response.content, "hola")
  assertEquals(response.usage, { input: 1, output: 1 })
})

Deno.test("llm-google: respaldo webSearch (P63) añade google_search y tolera pasos de búsqueda", async () => {
  const captured = capture(() =>
    jsonResponse({
      id: "int_ws_1",
      status: "completed",
      steps: [
        { type: "google_search_call", queries: ["deno 2"] },
        { type: "google_search_result", results: [] },
        { type: "model_output", content: [{ type: "text", text: "Respuesta con Google Search." }] },
      ],
      usage: { total_input_tokens: 15, total_output_tokens: 8 },
    })
  )
  const transport = llmTransport({
    fetch: captured.fetch,
    credential: () => Promise.resolve("goog-test"),
  })
  const official = modelService({ providers: [googleProvider()], transport })
  const llm = official.resolve({ provider: "google", model: "gemini-2.5-pro" }).llm
  assertEquals(llm.capabilities, { webSearch: true })

  const proxy = modelService({
    providers: [googleProvider({ baseUrl: "https://proxy.example.com" })],
    transport,
  })
  assertEquals(
    proxy.resolve({ provider: "google", model: "gemini-2.5-pro" }).llm.capabilities,
    undefined,
  )

  const res = await llm.complete({
    messages: [{ role: "user", content: "deno 2" }],
    tools: [{ name: "read_file", inputSchema: { type: "object", properties: {} } }],
    webSearch: { maxResults: 5 },
  })
  assertEquals(res.content, "Respuesta con Google Search.")
  const sent = captured.calls[0].body as Record<string, unknown>
  assertEquals(sent.tools, [
    { type: "function", name: "read_file", parameters: { type: "object", properties: {} } },
    { type: "google_search" },
  ])

  // El stream tolera pasos google_search_call/result y entrega el texto de model_output
  const sse = [
    `event: step.start\ndata: ${
      JSON.stringify({ event_type: "step.start", index: 0, step: { type: "google_search_call" } })
    }\n\n`,
    `event: step.start\ndata: ${
      JSON.stringify({ event_type: "step.start", index: 1, step: { type: "model_output" } })
    }\n\n`,
    `event: step.delta\ndata: ${
      JSON.stringify({
        event_type: "step.delta",
        index: 1,
        delta: { type: "text", text: "Google stream ok" },
      })
    }\n\n`,
    `event: interaction.completed\ndata: ${
      JSON.stringify({
        event_type: "interaction.completed",
        interaction: {
          id: "int_ws_s1",
          status: "completed",
          steps: [
            { type: "google_search_call" },
            { type: "model_output", content: [{ type: "text", text: "Google stream ok" }] },
          ],
          usage: { total_input_tokens: 10, total_output_tokens: 4 },
        },
      })
    }\n\n`,
  ].join("")
  const streamCapture = capture(() =>
    new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })
  )
  const streamModels = modelService({
    providers: [googleProvider()],
    transport: llmTransport({
      fetch: streamCapture.fetch,
      credential: () => Promise.resolve("goog-test"),
    }),
  })
  const streamLlm = streamModels.resolve({ provider: "google", model: "gemini-2.5-pro" }).llm
  const deltas: string[] = []
  let finalText = ""
  for await (
    const ev of streamLlm.stream!({
      messages: [{ role: "user", content: "deno" }],
      tools: [],
      webSearch: { maxResults: 5 },
    })
  ) {
    if (ev.type === "content") deltas.push(ev.text)
    if (ev.type === "done") finalText = ev.response.content ?? ""
  }
  assertEquals(deltas.join(""), "Google stream ok")
  assertEquals(finalText, "Google stream ok")
})
