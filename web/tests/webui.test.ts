/**
 * Pruebas unitarias de `@rorqual/webui`: subpaths programáticos, controlador headless de sesión,
 * pestañas WAI-ARIA, panel de proveedores, panel de temas con swatches y copia de código (D318, D320).
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import {
  ApiError,
  createApi,
  createSessionController,
  modeHelp,
  modeLabel,
  streamEvents,
} from "../ui/src/client.ts"
import {
  copyCodeText,
  enhanceCodeBlocks,
  extractCodeLanguage,
  markdownNodes,
} from "../ui/src/markdown.ts"
import { activeThemeSummary, THEME_IDS, THEME_ROLES, themeSourceLabel } from "../ui/src/themes.ts"
import { createTabs } from "../ui/src/widgets.ts"
import { assets as uiAssets } from "../ui/mod.ts"
import { createProviderPanel, providerErrorMessage } from "../a2ui/lib/provider-panel.js"
import { renderThemePanel } from "../a2ui/lib/theme-settings.js"

/** Nodo DOM mínimo para probar sin navegador ni JSDOM. */
interface FakeNode {
  readonly tag: string
  className: string
  type?: string
  value: string
  disabled: boolean
  hidden: boolean
  open: boolean
  tabIndex: number
  focused: boolean
  textContent: string
  parentNode: FakeNode | null
  readonly parentElement: FakeNode | null
  readonly children: FakeNode[]
  readonly attrs: Record<string, string>
  readonly listeners: Record<string, Array<(event?: unknown) => unknown>>
  readonly classList: { contains(name: string): boolean }
  readonly ownerDocument?: FakeDocument
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  removeAttribute(name: string): void
  addEventListener(event: string, fn: (event?: unknown) => unknown): void
  removeEventListener(event: string, fn: (event?: unknown) => unknown): void
  focus(): void
  append(...items: Array<FakeNode | string>): void
  replaceChildren(...items: FakeNode[]): void
  insertBefore(node: FakeNode, ref: FakeNode): void
  querySelector(selector: string): FakeNode | null
  querySelectorAll(selector: string): FakeNode[]
  texts(): string
}

interface FakeDocument {
  createElement(tag: string): FakeNode
  createTextNode(text: string): FakeNode
}

function makeFakeDoc(): FakeDocument {
  const doc: FakeDocument = {
    createTextNode(text: string): FakeNode {
      const node = doc.createElement("#text")
      node.textContent = text
      return node
    },
    createElement(tag: string): FakeNode {
      const node: FakeNode = {
        tag,
        className: "",
        value: "",
        disabled: false,
        hidden: false,
        open: false,
        tabIndex: 0,
        focused: false,
        textContent: "",
        parentNode: null,
        get parentElement() {
          return this.parentNode
        },
        children: [],
        attrs: {},
        listeners: {},
        classList: {
          contains(name: string) {
            return node.className.split(/\s+/).includes(name)
          },
        },
        ownerDocument: doc,
        setAttribute(name, value) {
          this.attrs[name] = value
          if (name === "class") this.className = value
        },
        getAttribute(name) {
          if (name === "class") return this.attrs.class ?? (this.className || null)
          return this.attrs[name] ?? null
        },
        removeAttribute(name) {
          delete this.attrs[name]
        },
        addEventListener(event, fn) {
          this.listeners[event] ??= []
          this.listeners[event]!.push(fn)
        },
        removeEventListener(event, fn) {
          const list = this.listeners[event]
          if (!list) return
          const idx = list.indexOf(fn)
          if (idx >= 0) list.splice(idx, 1)
        },
        focus() {
          this.focused = true
        },
        append(...items) {
          for (const item of items) {
            if (typeof item === "string") {
              this.textContent += item
              continue
            }
            if (item.parentNode !== null) {
              const idx = item.parentNode.children.indexOf(item)
              if (idx >= 0) item.parentNode.children.splice(idx, 1)
            }
            item.parentNode = this
            this.children.push(item)
          }
        },
        replaceChildren(...items) {
          this.children.length = 0
          this.append(...items)
        },
        insertBefore(child, ref) {
          const idx = this.children.indexOf(ref)
          if (idx < 0) throw new Error("ref not found")
          child.parentNode = this
          this.children.splice(idx, 0, child)
        },
        querySelector(selector) {
          return this.querySelectorAll(selector)[0] ?? null
        },
        querySelectorAll(selector) {
          const found: FakeNode[] = []
          const walk = (parent: FakeNode) => {
            for (const child of parent.children) {
              if (child.tag === selector) found.push(child)
              walk(child)
            }
          }
          walk(this)
          return found
        },
        texts() {
          return [this.textContent, ...this.children.map((child) => child.texts())].join(" ")
        },
      }
      return node
    },
  }
  return doc
}

Deno.test("webui theme-settings: etiquetas de procedencia y resumen con preferencia system", () => {
  assertEquals(themeSourceLabel({ official: true }), "paleta propia")
  assertEquals(themeSourceLabel({ official: false }), "derivado no oficial")
  assertEquals(
    themeSourceLabel({
      official: false,
      basedOn: { name: "Nord", author: "Arctic Ice Studio", license: "MIT" },
    }),
    "derivado no oficial de Nord · Arctic Ice Studio · MIT",
  )
  assertEquals(
    themeSourceLabel({
      official: false,
      attribution: "Inspirado en Radio CITTSB - Sebarocks",
      basedOn: { name: "Radio CITTSB", author: "Sebarocks", license: "propia" },
    }),
    "Inspirado en Radio CITTSB - Sebarocks",
  )
  const themes = [
    { id: "classic", name: "Classic" },
    { id: "nord", name: "Nord" },
  ]
  assertEquals(activeThemeSummary(themes, { tema: "nord", mode: "dark" }), "Activo: Nord · oscuro")
  assertEquals(
    activeThemeSummary(themes, { tema: "nord", mode: "dark", preference: "system" }),
    "Activo: Nord · oscuro (sistema)",
  )
  assertEquals(
    activeThemeSummary(themes, { tema: "classic", mode: "light", preference: "light" }),
    "Activo: Classic · claro",
  )
})

Deno.test("webui theme-settings: pinta swatches CSP-safe, modo Sistema/Claro/Oscuro y persiste", () => {
  const doc = makeFakeDoc()
  const grid = doc.createElement("div")
  const mode = doc.createElement("div")
  const current = doc.createElement("p")

  let state = { tema: "classic", mode: "light", preference: "system" }
  const calls: Array<{ tema: string; preference: string }> = []
  const fakeTheme = {
    TEMA_KEY: "rorqual-tema",
    MODO_KEY: "rorqual-tema-modo",
    temario: () => ["classic", "nord"],
    normalizarTema: (v: unknown) => String(v),
    normalizarModo: (v: unknown) => (v === "dark" ? "dark" : "light") as "light" | "dark",
    actual: () => ({ ...state }),
    definir: (tema: string, nextPref: string) => {
      state = {
        tema,
        mode: nextPref === "dark" ? "dark" : "light",
        preference: nextPref,
      }
      calls.push({ tema, preference: nextPref })
    },
  }
  const catalogo = {
    themes: [
      { id: "classic", name: "Classic", official: true },
      {
        id: "nord",
        name: "Nord",
        official: false,
        basedOn: { name: "Nord", author: "Arctic Ice Studio", license: "MIT" },
      },
    ],
  }
  const createElement = (
    tag: string,
    props: Record<string, unknown> = {},
    children: unknown[] = [],
  ) => {
    const node = doc.createElement(tag)
    for (const [key, value] of Object.entries(props)) {
      if (key === "text") node.textContent = String(value)
      else if (key === "onclick" && typeof value === "function") {
        node.addEventListener("click", value as () => unknown)
      } else if (value !== undefined) node.setAttribute(key, String(value))
    }
    for (const child of children) {
      if (typeof child === "string") node.append(child)
      else if (child !== undefined && child !== null) node.append(child as FakeNode)
    }
    return node
  }

  renderThemePanel({
    grid,
    mode,
    current,
    theme: fakeTheme,
    catalogo,
    createElement,
  })

  assertEquals(grid.children.length, 2)
  assertEquals(grid.children[0]!.getAttribute("aria-pressed"), "true")
  assertEquals(grid.children[1]!.getAttribute("aria-pressed"), "false")
  // Cada tarjeta incluye swatches con data-tema y data-theme sin ningún estilo inline.
  const nordHead = grid.children[1]!.children[0]!
  const swatches = nordHead.children[1]!
  assertEquals(swatches.className, "theme-swatches")
  assertEquals(swatches.getAttribute("data-tema"), "nord")
  assertEquals(swatches.getAttribute("data-theme"), "light")
  assertEquals(swatches.getAttribute("style"), null)
  assertEquals(swatches.children.length, 4)

  // Tres botones de modo: Sistema, Claro, Oscuro.
  assertEquals(mode.children.length, 3)
  assertEquals(mode.children[0]!.getAttribute("aria-pressed"), "true")
  assertEquals(current.textContent, "Activo: Classic · claro (sistema)")

  // Al elegir Nord conserva la preferencia `system`.
  grid.children[1]!.listeners.click![0]!()
  assertEquals(calls[0], { tema: "nord", preference: "system" })
  assertEquals(grid.children[1]!.getAttribute("aria-pressed"), "true")
  assertEquals(current.textContent, "Activo: Nord · claro (sistema)")

  // Al elegir Oscuro (índice 2) conserva Nord y fija `dark`.
  mode.children[2]!.listeners.click![0]!()
  assertEquals(calls[1], { tema: "nord", preference: "dark" })
  assertEquals(mode.children[2]!.getAttribute("aria-pressed"), "true")
  assertEquals(current.textContent, "Activo: Nord · oscuro")
})

Deno.test("webui code-copy: extrae el lenguaje y copia con manejo de errores", async () => {
  assertEquals(extractCodeLanguage("language-ts"), "ts")
  assertEquals(extractCodeLanguage("foo language-c++ bar"), "c++")
  assertEquals(extractCodeLanguage(""), "")
  assertEquals(extractCodeLanguage(null), "")

  const copied: string[] = []
  assertEquals(
    await copyCodeText("const x = 1", {
      writeText: (value) => {
        copied.push(value)
        return Promise.resolve()
      },
    }),
    true,
  )
  assertEquals(copied, ["const x = 1"])
  assertEquals(
    await copyCodeText("x", { writeText: () => Promise.reject(new Error("denied")) }),
    false,
  )
  assertEquals(await copyCodeText("x", {}), false)
})

Deno.test("webui code-copy: envuelve <pre><code>, es idempotente y restaura la etiqueta", async () => {
  const doc = makeFakeDoc()
  const root = doc.createElement("div")
  const pre = doc.createElement("pre")
  const code = doc.createElement("code")
  code.setAttribute("class", "language-js")
  code.textContent = "console.log(42)"
  pre.append(code)
  root.append(pre)

  const copied: string[] = []
  let scheduled: (() => void) | undefined
  const opts = {
    clipboard: {
      writeText: (value: string) => {
        copied.push(value)
        return Promise.resolve()
      },
    },
    schedule: (fn: () => void) => {
      scheduled = fn
      return 1
    },
    cancel: () => {},
  }

  enhanceCodeBlocks(root, opts)
  enhanceCodeBlocks(root, opts)

  assertEquals(root.children.length, 1)
  const wrapper = root.children[0]!
  assertEquals(wrapper.className, "md-code")
  assertEquals(wrapper.children.length, 2)
  const head = wrapper.children[0]!
  assertEquals(head.className, "md-code__head")
  assertEquals(head.children[0]!.textContent, "js")
  const button = head.children[1]!
  assertEquals(button.textContent, "Copiar")
  assertEquals(button.getAttribute("aria-label"), "Copiar código js")

  await button.listeners.click![0]!()
  assertEquals(copied, ["console.log(42)"])
  assertEquals(button.textContent, "Copiado")
  assertEquals(button.getAttribute("data-copied"), "true")
  assert(scheduled !== undefined)
  scheduled!()
  assertEquals(button.textContent, "Copiar")
  assertEquals(button.getAttribute("data-copied"), null)
})

Deno.test("webui tabs: navega con flechas, Home/End y limpia listeners en destroy", () => {
  const doc = makeFakeDoc()
  const t1 = doc.createElement("button")
  const t2 = doc.createElement("button")
  const t3 = doc.createElement("button")
  const p1 = doc.createElement("section")
  const p2 = doc.createElement("section")
  const p3 = doc.createElement("section")
  const selected: string[] = []

  const controller = createTabs({
    tabs: {
      uno: { tab: t1, panel: p1 },
      dos: { tab: t2, panel: p2 },
      tres: { tab: t3, panel: p3 },
    },
    onSelect: (name) => selected.push(name),
  })

  controller.select("uno")
  assertEquals(controller.active(), "uno")
  assertEquals(p1.hidden, false)
  assertEquals(p2.hidden, true)

  let prevented = 0
  const key = (k: string) => ({ key: k, preventDefault: () => prevented++ })

  t1.listeners.keydown![0]!(key("ArrowDown"))
  assertEquals(controller.active(), "dos")
  assertEquals(t2.focused, true)

  t2.listeners.keydown![0]!(key("End"))
  assertEquals(controller.active(), "tres")
  assertEquals(t3.focused, true)

  t3.listeners.keydown![0]!(key("Home"))
  assertEquals(controller.active(), "uno")
  assertEquals(t1.focused, true)
  assertEquals(prevented, 3)
  assertEquals(selected, ["uno", "dos", "tres", "uno"])

  controller.destroy()
  assertEquals(t1.listeners.click!.length, 0)
  assertEquals(t1.listeners.keydown!.length, 0)
})

Deno.test("webui client: api.request genérico y streamEvents omite since tras lastEventId", async () => {
  const urls: string[] = []
  const api = createApi({
    baseUrl: "http://harness.test",
    token: "secret",
    fetchImpl: (input) => {
      urls.push(String(input))
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }))
    },
  })
  assertEquals(await api.request("/custom/ping", { method: "POST", body: { a: 1 } }), { ok: true })
  assertEquals(urls, ["http://harness.test/custom/ping"])

  // streamEvents: primer intento lleva ?since=5; el segundo ya tiene Last-Event-ID y omite ?since.
  const sseUrls: string[] = []
  const controller = new AbortController()
  let attempt = 0
  const encoder = new TextEncoder()
  await streamEvents({
    url: "http://harness.test/sessions/s1/events",
    since: 5,
    signal: controller.signal,
    retryBaseMs: 1,
    jitter: false,
    fetchImpl: (input) => {
      sseUrls.push(String(input))
      attempt++
      if (attempt === 1) {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode("id: 9\nevent: run.message\ndata: {}\n\n"))
            c.close()
          },
        })
        return Promise.resolve(new Response(body, { status: 200 }))
      }
      controller.abort()
      return Promise.reject(new DOMException("aborted", "AbortError"))
    },
    onError: () => {},
  })
  assertEquals(sseUrls, [
    "http://harness.test/sessions/s1/events?since=5",
    "http://harness.test/sessions/s1/events",
  ])
})

Deno.test("webui session-stream: gestiona selección, frames, aprobaciones y cambio de sesión", async () => {
  let detailCalls = 0
  let streamOpens = 0
  let activeStream: Parameters<typeof streamEvents>[0] | undefined

  const api = createApi({
    baseUrl: "http://harness.test",
    fetchImpl: (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === "/sessions/s1" && (init?.method ?? "GET") === "GET") {
        detailCalls++
        return Promise.resolve(
          new Response(JSON.stringify({
            id: "s1",
            status: "idle",
            lastSeq: 3,
            messages: [{ role: "user", content: "hola" }],
            approvals: [],
            approvalScopes: ["once", "workspace"],
          })),
        )
      }
      if (path === "/sessions/s1/messages") {
        return Promise.resolve(new Response(JSON.stringify({ runId: "r1" }), { status: 202 }))
      }
      if (path === "/sessions/s1/approvals/a1") {
        return Promise.resolve(
          new Response(JSON.stringify({ resolved: true, approvalId: "a1", outcome: "allowed" })),
        )
      }
      return Promise.resolve(
        new Response('{"error":{"code":"not_found","message":"missing"}}', {
          status: 404,
        }),
      )
    },
  })

  const streamImpl: typeof streamEvents = (opts) => {
    streamOpens++
    activeStream = opts
    opts.onOpen?.()
    return new Promise((resolve) => {
      opts.signal?.addEventListener("abort", () => resolve(), { once: true })
    })
  }

  const controller = createSessionController({ api, streamImpl })
  const snapshots: Array<ReturnType<typeof controller.snapshot>> = []
  controller.subscribe((s) => snapshots.push(s))

  await controller.select("s1")
  assertEquals(streamOpens, 1)
  assertEquals(activeStream?.since, 3)
  assertEquals(controller.snapshot().connection, "open")
  assertEquals(controller.snapshot().messages.length, 1)
  assertEquals(controller.snapshot().approvalScopes, ["once", "workspace"])

  await controller.send("siguiente")
  assertEquals(controller.snapshot().run.status, "running")
  assertEquals(controller.snapshot().run.runId, "r1")

  activeStream?.onFrame?.({
    id: "4",
    event: "run.delta",
    data: JSON.stringify({ type: "run.delta", text: "Parcial" }),
  })
  assertEquals(controller.snapshot().streaming, "Parcial")
  assertEquals(controller.snapshot().run.lastSeq, 4)

  activeStream?.onFrame?.({
    id: "5",
    event: "approval.requested",
    data: JSON.stringify({
      type: "approval.requested",
      request: { id: "a1", sessionId: "s1", kind: "shell", summary: "ls" },
    }),
  })
  // Duplicado de backlog se ignora.
  activeStream?.onFrame?.({
    id: "5",
    event: "approval.requested",
    data: JSON.stringify({
      type: "approval.requested",
      request: { id: "a1", sessionId: "s1", kind: "shell", summary: "ls" },
    }),
  })
  assertEquals(controller.snapshot().approvals.length, 1)

  await controller.respondApproval("a1", { outcome: "allowed" })
  assertEquals(controller.snapshot().approvals.length, 0)

  activeStream?.onFrame?.({
    id: "6",
    event: "run.message",
    data: JSON.stringify({
      type: "run.message",
      message: { role: "assistant", content: "Listo" },
    }),
  })
  assertEquals(controller.snapshot().streaming, "")
  assertEquals(controller.snapshot().messages.length, 2)

  // Desconectar invalida el stream anterior.
  const staleStream = activeStream
  controller.disconnect()
  staleStream?.onFrame?.({
    id: "7",
    event: "run.message",
    data: JSON.stringify({ type: "run.message", message: { role: "assistant", content: "viejo" } }),
  })
  assertEquals(controller.snapshot().sessionId, undefined)
  assertEquals(controller.snapshot().messages.length, 0)
  assert(detailCalls >= 1)
  assert(snapshots.length > 0)

  // Error 404 en select propaga y marca conexión en error.
  await assertRejects(() => controller.select("inexistente"), ApiError)
  assertEquals(controller.snapshot().connection, "error")
})

Deno.test("webui provider-panel: doc inyectable, filtro de modelos y errores seguros", async () => {
  assertEquals(
    providerErrorMessage(new ApiError("raw secret body", { code: "conflict", status: 409 })),
    "Ya existe un proveedor con ese identificador o hay un conflicto.",
  )
  assertEquals(
    providerErrorMessage(new ApiError("leak-token-123", { code: "internal", status: 500 })),
    "No se pudo completar la operación.",
  )

  const doc = makeFakeDoc()
  const snapshot = {
    routes: [
      {
        id: "openrouter",
        template: "openrouter",
        readiness: { state: "ready" },
        models: [
          { ref: { model: "anthropic/claude-sonnet" } },
          { ref: { model: "openai/gpt-5" } },
          { ref: { model: "google/gemini-2.5" } },
        ],
      },
    ],
    templates: [{ id: "openrouter" }],
    onboarding: { completedAt: "2026-01-01T00:00:00Z" },
    default: { provider: "openrouter", model: "openai/gpt-5" },
  }

  const panel = createProviderPanel({
    api: {
      list: () => Promise.resolve(snapshot),
      detect: () => Promise.resolve([]),
      create: () => Promise.resolve({}),
      update: () => Promise.resolve({}),
      remove: () => Promise.resolve({}),
      connect: () => Promise.resolve({}),
      setDefault: () => Promise.resolve({}),
      credential: () => Promise.resolve({}),
      start: () => Promise.resolve({}),
      complete: () => Promise.resolve({}),
    },
    doc,
    filterThreshold: 2,
  })
  await panel.init()
  const root = panel.element as FakeNode
  const search = root.querySelector("input")
  const select = root.querySelector("select")
  assert(search !== null, "search input should render when models exceed filterThreshold")
  assert(select !== null)
  assertEquals(select.querySelectorAll("option").length, 4) // vacío + 3 modelos

  // Filtrar por "gemini" mantiene "gemini" y conserva el modelo default activo.
  search.value = "gemini"
  search.listeners.input![0]!()
  const labels = select.querySelectorAll("option").map((o) => o.textContent)
  assert(labels.includes("google/gemini-2.5"))
  assert(labels.includes("openai/gpt-5"))
  assert(!labels.includes("anthropic/claude-sonnet"))
})

Deno.test("webui subpaths: exportaciones programáticas básicas coherentes", () => {
  assertEquals(THEME_IDS.length, 6)
  assert(THEME_IDS.includes("radiocity"))
  assertEquals(THEME_ROLES.length, 18)
  assertEquals(modeLabel("read-only"), "Solo lectura")
  assert(modeHelp("full").includes("workspace"))
  const create = Object.assign(
    (tag: string, props?: Record<string, string>, children?: unknown[]) => ({
      tag,
      props,
      children,
    }),
    { text: (value: string) => value },
  )
  assertEquals(markdownNodes("**ok**", create).length, 1)

  // D330: @rorqual/webui conserva solo primitivas base; los paneles de Ajustes viven en los clientes.
  const routes = new Set(uiAssets.map((entry) => entry.route))
  for (
    const removed of [
      "/lib/provider-panel.js",
      "/lib/provider-settings.css",
      "/lib/theme-settings.js",
      "/lib/theme-settings.css",
      "/lib/settings-window.css",
      "/lib/settings-tabs.js",
    ]
  ) {
    assert(!routes.has(removed), `@rorqual/webui must not ship ${removed}`)
  }
})
