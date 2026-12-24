import { assert, assertEquals } from "@std/assert"
import { assets as a2uiAssets } from "../a2ui/mod.ts"
import { assets as uiAssets } from "../ui/mod.ts"
import { ApiError, createApi } from "../ui/lib/api.js"
import {
  createWebSearchApi,
  createWebSearchPanel,
  effectiveSummary,
  webSearchErrorMessage,
} from "../a2ui/lib/web-search-panel.js"

class MockElement {
  tag: string
  textContent = ""
  value = ""
  checked = false
  disabled = false
  selected = false
  className = ""
  children: MockElement[] = []
  attributes: Record<string, string> = {}
  listeners = new Map<string, Array<(event?: unknown) => void>>()

  constructor(tag: string) {
    this.tag = tag
  }

  setAttribute(key: string, value: string) {
    this.attributes[key] = value
    if (key === "class") this.className = value
  }

  append(...nodes: MockElement[]) {
    this.children.push(...nodes)
  }

  replaceChildren(...nodes: MockElement[]) {
    this.children = nodes
  }

  addEventListener(type: string, fn: (event?: unknown) => void) {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }

  trigger(type: string, event?: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }

  findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const out: MockElement[] = []
    const walk = (el: MockElement) => {
      if (predicate(el)) out.push(el)
      for (const child of el.children) walk(child)
    }
    walk(this)
    return out
  }

  texts(): string {
    return [this.textContent, ...this.children.map((c) => c.texts())].filter(Boolean).join(" ")
  }
}

function makeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    config: { mode: "auto", providerFallback: true, source: "default", writable: true },
    backends: [
      {
        id: "brave",
        label: "Brave Search",
        kind: "api_key",
        configured: false,
        writable: true,
        store: "web-search:brave",
        env: ["BRAVE_API_KEY"],
      },
      {
        id: "tavily",
        label: "Tavily",
        kind: "api_key",
        configured: false,
        writable: true,
        store: "web-search:tavily",
        env: ["TAVILY_API_KEY"],
      },
      {
        id: "searxng",
        label: "SearXNG",
        kind: "url",
        configured: true,
        source: "store",
        writable: true,
        store: "web-search:searxng-url",
        env: ["SEARXNG_URL"],
        endpoint: "http://127.0.0.1:8888",
      },
    ],
    providerFallback: {
      supported: true,
      provider: "openrouter",
      model: "openai/gpt-5.2",
      reason: "supported",
    },
    effective: {
      level: 1,
      mode: "backend",
      backend: "searxng",
      reason: "backend_configured",
    },
    ...overrides,
  }
}

Deno.test("web-search-ui: adaptador HTTP usa api.request y las rutas esperadas", async () => {
  const calls: Array<{ method: string; path: string; body: unknown; credentials?: string }> = []
  const fetchImpl: typeof fetch = (input, init) => {
    calls.push({
      method: init?.method ?? "GET",
      path: new URL(String(input)).pathname,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      credentials: init?.credentials,
    })
    return Promise.resolve(new Response("{}", { status: 200 }))
  }
  const base = createApi({ baseUrl: "https://host.test", fetchImpl })
  const api = createWebSearchApi((path, init) => base.request(path, init))

  await api.status()
  await api.update({ mode: "provider", providerFallback: true })
  await api.reset()
  await api.saveCredential("brave", "k-1")
  await api.removeCredential("brave")
  await api.testBackend("searxng")

  assertEquals(calls.map((c) => [c.method, c.path]), [
    ["GET", "/web-search"],
    ["PUT", "/web-search"],
    ["DELETE", "/web-search"],
    ["PUT", "/web-search/backends/brave/credential"],
    ["DELETE", "/web-search/backends/brave/credential"],
    ["POST", "/web-search/backends/searxng/test"],
  ])
  assertEquals(calls[1].body, { mode: "provider", providerFallback: true })
  assertEquals(calls[3].body, { value: "k-1" })
  assertEquals(calls.every((c) => c.credentials === "include"), true)
})

Deno.test("web-search-ui: effectiveSummary y errores seguros cubren nivel 1, nivel 2 y desactivado", () => {
  assertEquals(
    effectiveSummary({ effective: { level: 1, mode: "backend", backend: "brave" } }).tone,
    "ok",
  )
  const l2 = effectiveSummary({
    effective: { level: 2, mode: "provider", provider: "google" },
  })
  assertEquals(l2.tone, "ok")
  assert(l2.label.includes("Nivel 2"))
  assert(l2.label.includes("google"))

  const off = effectiveSummary({
    effective: { level: 0, mode: "none", reason: "disabled" },
  })
  assertEquals(off.tone, "neutral")

  const unsupported = effectiveSummary({
    effective: { level: 0, mode: "provider", reason: "unsupported_model" },
  })
  assertEquals(unsupported.tone, "warning")

  // Nunca proyecta el mensaje arbitrario del error.
  const secretErr = new ApiError("token=SECRET_SHOULD_NOT_SHOW", { code: "permission_denied" })
  assert(!webSearchErrorMessage(secretErr).includes("SECRET_SHOULD_NOT_SHOW"))
  assert(!webSearchErrorMessage(new Error("raw SECRET_2")).includes("SECRET_2"))
})

Deno.test("web-search-ui: panel gestiona estrategia, switch nivel 2, credenciales y prueba sin filtrar secretos", async () => {
  const doc = { createElement: (tag: string) => new MockElement(tag) }
  let current = makeSnapshot()
  const calls: unknown[][] = []
  const api = {
    status: () => {
      calls.push(["status"])
      return Promise.resolve(current)
    },
    update: (payload: unknown) => {
      calls.push(["update", payload])
      const next = payload as { mode: string; providerFallback: boolean }
      current = makeSnapshot({
        config: {
          mode: next.mode,
          providerFallback: next.providerFallback,
          source: "file",
          writable: true,
        },
        effective: next.mode === "provider"
          ? { level: 2, mode: "provider", provider: "openrouter", reason: "provider_fallback" }
          : next.mode === "none"
          ? { level: 0, mode: "none", reason: "disabled" }
          : current.effective,
      })
      return Promise.resolve(current)
    },
    reset: () => {
      calls.push(["reset"])
      current = makeSnapshot()
      return Promise.resolve(current)
    },
    saveCredential: (id: string, value: string) => {
      calls.push(["saveCredential", id, value])
      return Promise.resolve(current)
    },
    removeCredential: (id: string) => {
      calls.push(["removeCredential", id])
      return Promise.resolve(current)
    },
    testBackend: (id: string) => {
      calls.push(["testBackend", id])
      return Promise.resolve({ ok: true, backend: id, resultCount: 2, latencyMs: 35 })
    },
  }

  const panel = createWebSearchPanel({ api, doc: doc as never })
  await panel.refresh()
  const root = panel.element as unknown as MockElement

  // Muestra nivel 1 activo, switch de nivel 2 y tarjeta de nivel 2.
  assert(root.texts().includes("Nivel 1 (SearXNG)"))
  assert(root.texts().includes("Nivel 2 · Respaldo del proveedor LLM"))
  assert(root.texts().includes("próxima sesión"))
  const switches = root.findAll((el) => el.attributes.role === "switch")
  assertEquals(switches.length, 1)

  // Apagar switch de Nivel 2 invoca api.update.
  switches[0].checked = false
  switches[0].trigger("change")
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(calls[1], ["update", { mode: "auto", providerFallback: false }])

  // Cambiar a "Solo respaldo del proveedor LLM (Nivel 2)" oculta switch redundante y muestra Nivel 2 activo.
  const select = root.findAll((el) => el.tag === "select")[0]
  select.value = "provider"
  select.trigger("change")
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(calls[2], ["update", { mode: "provider", providerFallback: true }])
  assert(root.texts().includes("Nivel 2 (openrouter)"))
  assertEquals(root.findAll((el) => el.attributes.role === "switch").length, 0)

  // Probar SearXNG muestra resultado y latencia.
  const testBtn = root.findAll((el) => el.tag === "button" && el.textContent === "Probar")[0]
  testBtn.trigger("click")
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(calls[3], ["testBackend", "searxng"])
  assert(root.texts().includes("2 resultados"))
  assert(root.texts().includes("35 ms"))

  // Abrir editor de Brave, ingresar API key y guardar: el secreto no queda en el DOM.
  const configBtn = root.findAll((el) => el.tag === "button" && el.textContent === "Configurar")[0]
  configBtn.trigger("click")
  const input = root.findAll((el) => el.tag === "input" && el.attributes.type === "password")[0]
  input.value = "BRAVE_TOP_SECRET_999"
  input.trigger("input")
  const saveBtn = root.findAll((el) => el.tag === "button" && el.textContent === "Guardar")[0]
  saveBtn.trigger("click")
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(calls[4], ["saveCredential", "brave", "BRAVE_TOP_SECRET_999"])
  assert(!root.texts().includes("BRAVE_TOP_SECRET_999"))
})

Deno.test("web-search-ui: index.html de a2ui enlaza kit.css y monta la pestaña Buscador; kit.css declara .rq-switch", () => {
  const html = a2uiAssets.find((entry) => entry.file === "index.html")?.body ?? ""
  assert(html.includes('href="/lib/kit.css"'))
  assert(html.includes('id="settings-tab-search"'))
  assert(html.includes('id="settings-search"'))
  assert(html.includes('id="web-search-panel"'))

  const kitCss = uiAssets.find((entry) => entry.file === "lib/kit.css")?.body ?? ""
  assert(kitCss.includes(".rq-switch"))
  assert(kitCss.includes("var(--accent)"))
  assert(kitCss.includes("var(--focus)"))
})
