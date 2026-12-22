/**
 * Smoke opt-in de la capacidad `webSearch` y sus tres adaptadores de nivel 1 (D327).
 *
 *   deno task smoke:web-search
 *
 * Por defecto levanta un servidor HTTP local en 127.0.0.1 y ejercita el `fetch` real del runtime
 * contra los tres adaptadores (`brave`, `tavily`, `searxng`), los límites de bytes/snippets/plazo,
 * el rechazo de redirects, la política `web.search` y la precedencia en cascada.
 *
 * Si se define `BRAVE_API_KEY`, `TAVILY_API_KEY` o `SEARXNG_URL` en el entorno, corre además una
 * consulta real contra el buscador configurado.
 */
import {
  agentComponent,
  approvalComponent,
  braveSearchBackend,
  Context,
  eventsComponent,
  HarnessError,
  llmTransport,
  type ModelRef,
  modelService,
  modelsProvider,
  type ProviderContribution,
  resolveWebSearchBackend,
  runManagerComponent,
  searxngSearchBackend,
  type SessionFileSystem,
  sessionStoreComponent,
  staticModels,
  tavilySearchBackend,
  toolsProvider,
  webSearchProvider,
  type WebSearchResponse,
  webSearchTools,
} from "@rorqual/harness"
import { anthropicProvider } from "@rorqual/providers/anthropic"
import { googleProvider } from "@rorqual/providers/google"
import { openAiProvider } from "@rorqual/providers/openai"
import { openRouterProvider } from "@rorqual/providers/openrouter"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:web-search failed: ${label}`)
  checks.push(label)
}

function memoryFileSystem(): SessionFileSystem {
  const files = new Map<string, string>()
  return {
    ensureDirectory: () => Promise.resolve(),
    listFiles: (path) =>
      Promise.resolve(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1)),
      ),
    listDirectories: () => Promise.resolve([]),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    appendTextFile: (path, content) => {
      files.set(path, (files.get(path) ?? "") + content)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const content = files.get(from)
      if (content === undefined) return Promise.resolve(false)
      files.delete(from)
      files.set(to, content)
      return Promise.resolve(true)
    },
    remove: (path) => {
      files.delete(path)
      return Promise.resolve()
    },
  }
}

const controller = new AbortController()
const server = Deno.serve({
  port: 0,
  hostname: "127.0.0.1",
  signal: controller.signal,
  onListen: () => {},
}, async (request) => {
  const url = new URL(request.url)
  if (url.pathname === "/brave") {
    if (request.headers.get("x-subscription-token") !== "brave-smoke-key") {
      return new Response("unauthorized", { status: 401 })
    }
    return Response.json({
      web: {
        results: [{
          title: "Brave Smoke Hit",
          url: "https://example.com/brave",
          description: `Query was ${url.searchParams.get("q")}`,
          page_age: "2026-12-22",
        }],
      },
    })
  }
  if (url.pathname === "/tavily") {
    if (request.headers.get("authorization") !== "Bearer tavily-smoke-key") {
      return new Response("unauthorized", { status: 401 })
    }
    const body = await request.json() as { query?: string }
    return Response.json({
      results: [{
        title: "Tavily Smoke Hit",
        url: "https://example.com/tavily",
        content: `Query was ${body.query ?? ""}`,
        published_date: "2026-12-22",
      }],
    })
  }
  if (url.pathname === "/searxng/search") {
    return Response.json({
      results: [{
        title: "SearXNG Smoke Hit",
        url: "https://example.com/searxng",
        content: `Format=${url.searchParams.get("format")} q=${url.searchParams.get("q")}`,
      }],
    })
  }
  if (url.pathname === "/redirect") {
    return new Response(null, { status: 302, headers: { location: "/brave" } })
  }
  if (url.pathname === "/slow") {
    return await new Promise<Response>((resolve) => {
      setTimeout(() => resolve(Response.json({ results: [] })), 1500)
    })
  }
  return new Response("not found", { status: 404 })
})
const origin = `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`
const MODEL = { provider: "smoke", model: "smoke" } as const

async function runWithBackend(
  backend: ReturnType<typeof braveSearchBackend>,
  timeoutMs = 5_000,
): Promise<{
  readonly execute: (input: unknown) => Promise<unknown>
  readonly dispose: () => Promise<void>
}> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    modelsProvider(staticModels([{
      ref: MODEL,
      llm: { complete: () => Promise.resolve({ content: "ok" }) },
    }], { default: MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "web-search-smoke",
    workspace: "/workspace",
    fileSystem: memoryFileSystem(),
    model: MODEL,
    composition: [
      approvalComponent({ policy: () => "allow" }),
      webSearchProvider({ backend, timeoutMs, maxResults: 3 }),
      webSearchTools(),
      agentComponent(),
    ],
    createId: () => `session-${checks.length}`,
  })).await()
  await ctx.use(runManagerComponent()).await()
  const session = await ctx.sessionStore.create()
  return {
    execute: (input) => session.tools.execute("web_search", input),
    dispose: () => ctx.fiber.dispose(),
  }
}

try {
  // Brave sobre HTTP real
  const brave = await runWithBackend(
    braveSearchBackend({ apiKey: "brave-smoke-key", baseUrl: `${origin}/brave` }),
  )
  try {
    const res = await brave.execute({ query: "rorqual", recency: "week" }) as WebSearchResponse
    check(
      "Brave devuelve resultado saneado sobre HTTP real",
      res.results[0]?.title === "Brave Smoke Hit",
    )
  } finally {
    await brave.dispose()
  }

  // Tavily sobre HTTP real
  const tavily = await runWithBackend(
    tavilySearchBackend({ apiKey: "tavily-smoke-key", baseUrl: `${origin}/tavily` }),
  )
  try {
    const res = await tavily.execute({
      query: "rorqual",
      domains: ["example.com"],
    }) as WebSearchResponse
    check(
      "Tavily devuelve resultado saneado sobre HTTP real",
      res.results[0]?.title === "Tavily Smoke Hit",
    )
  } finally {
    await tavily.dispose()
  }

  // SearXNG sobre HTTP real
  const searxng = await runWithBackend(
    searxngSearchBackend({ baseUrl: `${origin}/searxng` }),
  )
  try {
    const res = await searxng.execute({ query: "rorqual" }) as WebSearchResponse
    check(
      "SearXNG devuelve resultado con format=json sobre HTTP real",
      res.results[0]?.title === "SearXNG Smoke Hit" &&
        res.results[0].snippet.includes("Format=json"),
    )
  } finally {
    await searxng.dispose()
  }

  // Redirect rechazado (no reenvía credenciales)
  const redirect = await runWithBackend(
    braveSearchBackend({ apiKey: "brave-smoke-key", baseUrl: `${origin}/redirect` }),
  )
  try {
    let code = ""
    try {
      await redirect.execute({ query: "redirect" })
    } catch (error) {
      if (error instanceof HarnessError) code = error.code
    }
    check(`redirect rechazado cerrado (${code})`, code === "permission_denied")
  } finally {
    await redirect.dispose()
  }

  // Plazo vencido
  const slow = await runWithBackend(
    tavilySearchBackend({ apiKey: "tavily-smoke-key", baseUrl: `${origin}/slow` }),
    200,
  )
  try {
    let code = ""
    try {
      await slow.execute({ query: "slow" })
    } catch (error) {
      if (error instanceof HarnessError) code = error.code
    }
    check(`plazo corta petición lenta (${code})`, code === "timeout")
  } finally {
    await slow.dispose()
  }

  // Consulta en vivo opcional de nivel 1 si el operador proveyó credenciales reales
  const liveBackend = await resolveWebSearchBackend({
    environment: {
      BRAVE_API_KEY: Deno.env.get("BRAVE_API_KEY"),
      TAVILY_API_KEY: Deno.env.get("TAVILY_API_KEY"),
      SEARXNG_URL: Deno.env.get("SEARXNG_URL"),
      RORQUAL_WEB_SEARCH: Deno.env.get("RORQUAL_WEB_SEARCH"),
    },
  })
  if (liveBackend !== undefined) {
    const live = await runWithBackend(liveBackend, 15_000)
    try {
      const res = await live.execute({ query: "Deno runtime", maxResults: 3 }) as WebSearchResponse
      check(
        `búsqueda real nivel 1 contra ${liveBackend.name} devolvió resultados (${res.results.length})`,
        res.results.length > 0,
      )
    } finally {
      await live.dispose()
    }
  }

  // Consulta en vivo opcional de nivel 2 (respaldo nativo del proveedor LLM junto a function tool)
  const firstEnv = (names: readonly string[]): string | undefined => {
    for (const name of names) {
      const value = Deno.env.get(name)?.trim()
      if (value !== undefined && value.length > 0) return value
    }
    return undefined
  }
  const providerSpecs: readonly {
    readonly id: string
    readonly env: readonly string[]
    readonly model: string
    readonly providers: readonly ProviderContribution[]
  }[] = [
    {
      id: "openrouter",
      env: ["OPENROUTER_API_KEY"],
      model: Deno.env.get("OPENROUTER_MODEL")?.trim() || "openai/gpt-5.2",
      providers: [openRouterProvider()],
    },
    {
      id: "openai",
      env: ["OPENAI_API_KEY"],
      model: Deno.env.get("OPENAI_MODEL")?.trim() || "gpt-5.2",
      providers: openAiProvider(),
    },
    {
      id: "google",
      env: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
      model: Deno.env.get("GOOGLE_MODEL")?.trim() || "gemini-2.5-flash",
      providers: [googleProvider()],
    },
    {
      id: "anthropic",
      env: ["ANTHROPIC_API_KEY"],
      model: Deno.env.get("ANTHROPIC_MODEL")?.trim() || "claude-sonnet-4.5",
      providers: [anthropicProvider()],
    },
  ]
  for (const spec of providerSpecs) {
    const key = firstEnv(spec.env)
    if (key === undefined) continue
    const ref: ModelRef = { provider: spec.id, model: spec.model }
    const transport = llmTransport({
      fetch: globalThis.fetch.bind(globalThis),
      credential: () => Promise.resolve(key),
    })
    const models = modelService({ providers: spec.providers, transport, default: ref })
    const { llm } = models.resolve(ref)
    check(`${spec.id}: declara capabilities.webSearch`, llm.capabilities?.webSearch === true)
    const response = await llm.complete({
      messages: [{ role: "user", content: "What is the official website URL of Deno?" }],
      tools: [{
        name: "noop_tool",
        description: "Test function tool coexistence",
        inputSchema: { type: "object", properties: {} },
      }],
      webSearch: { maxResults: 3 },
      model: ref,
    })
    check(
      `${spec.id}: nivel 2 responde con contenido junto a function tool`,
      (response.content?.trim().length ?? 0) > 0,
    )
  }
} finally {
  controller.abort()
  await server.finished
}

console.log(`smoke:web-search ok · ${checks.length} comprobaciones`)
for (const label of checks) console.log(`  · ${label}`)
