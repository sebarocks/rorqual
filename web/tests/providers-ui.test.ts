import { assertEquals } from "@std/assert"
import { createApi } from "../basic/lib/api.js"
import { createProviderPanel, providerDefaultReady } from "../basic/lib/model-catalog.js"

Deno.test("proveedores: el agente exige default del catálogo listo", () => {
  const route = { id: "local", readiness: { state: "ready" }, models: [{ ref: { model: "m" } }] }
  assertEquals(providerDefaultReady({ routes: [route] }), false)
  assertEquals(
    providerDefaultReady({ routes: [route], default: { provider: "local", model: "m" } }),
    true,
  )
  assertEquals(
    providerDefaultReady({ routes: [route], default: { provider: "local", model: "otro" } }),
    false,
  )
  assertEquals(
    providerDefaultReady({
      routes: [{ ...route, readiness: { state: "connect_failed" } }],
      default: { provider: "local", model: "m" },
    }),
    false,
  )
})

Deno.test("proveedores: adaptador usa carrier y contrato provisional", async () => {
  const calls: Array<
    { path: string; method: string; body: unknown; credentials: RequestCredentials | undefined }
  > = []
  const fetchImpl: typeof fetch = (input, init) => {
    calls.push({
      path: new URL(String(input)).pathname,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      credentials: init?.credentials,
    })
    return Promise.resolve(new Response("{}", { status: 200 }))
  }
  const api = createApi({ baseUrl: "https://host.test", fetchImpl }).providers
  await api.list()
  await api.detect()
  await api.create({ id: "a", template: "openai" })
  await api.update("a/b", { baseUrl: "https://host.test/v1" })
  await api.connect("a/b")
  await api.setDefault({ provider: "a", model: "m" })
  await api.credential("a/b", "secreto")
  await api.remove("a/b")
  await api.complete()
  assertEquals(calls.map(({ path, method }) => [method, path]), [
    ["GET", "/providers"],
    ["GET", "/providers/detect"],
    ["POST", "/providers"],
    ["PATCH", "/providers/a%2Fb"],
    ["POST", "/providers/a%2Fb/connect"],
    ["PUT", "/providers/default"],
    ["PUT", "/providers/a%2Fb/credential"],
    ["DELETE", "/providers/a%2Fb"],
    ["POST", "/onboarding/complete"],
  ])
  assertEquals(calls[2].body, { route: { id: "a", template: "openai" } })
  assertEquals(calls[3].body, { patch: { baseUrl: "https://host.test/v1" } })
  assertEquals(calls[6].body, { secret: "secreto" })
  assertEquals(calls.every((entry) => entry.credentials === "include"), true)
})

Deno.test("proveedores: primer arranque detecta una vez y no proyecta secretos", async () => {
  class Element {
    textContent = ""
    value = ""
    open = false
    children: Element[] = []
    attributes: Record<string, string> = {}
    tag: string
    constructor(tag: string) {
      this.tag = tag
    }
    setAttribute(key: string, value: string) {
      this.attributes[key] = value
    }
    append(...nodes: Element[]) {
      this.children.push(...nodes)
    }
    replaceChildren(...nodes: Element[]) {
      this.children = nodes
    }
    addEventListener() {}
    showModal() {
      this.open = true
    }
    close() {
      this.open = false
    }
    texts(): string {
      return [this.textContent, ...this.children.map((node) => node.texts())].join(" ")
    }
  }
  const body = new Element("body")
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document")
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { body, createElement: (tag: string) => new Element(tag) },
  })
  let starts = 0
  let selected: unknown
  const route = {
    id: "local",
    template: "openai-compatible",
    baseUrl: "https://user:clave@host.test/v1",
    readiness: { state: "ready" },
    credential: { required: true, configured: true, secret: "clave" },
    models: [{ ref: { model: "m" } }],
  }
  const snapshot = {
    routes: [route],
    templates: [{ id: "openai-compatible" }],
    onboarding: {},
    default: undefined as { provider: string; model: string } | undefined,
  }
  const api = {
    list: () => Promise.resolve(snapshot),
    complete: () => Promise.resolve(),
    start: () => {
      starts++
      return Promise.resolve({ detected: [], created: [], existing: [], failed: [] })
    },
    setDefault: (ref: { provider: string; model: string }) => {
      selected = ref
      snapshot.default = ref
      return Promise.resolve()
    },
  }
  try {
    // El resto de operaciones solo se ejecutan por acciones del usuario.
    const panel = createProviderPanel({ api: api as never, onChange: () => {} })
    body.append(panel.element)
    await panel.init()
    assertEquals(starts, 1)
    assertEquals(selected, { provider: "local", model: "m" })
    assertEquals(panel.element.texts().includes("clave"), false)
    assertEquals(panel.element.texts().includes("https://host.test"), true)
    // El panel no abre ninguna ventana: el cliente lo inserta en Ajustes.
    assertEquals(body.texts().includes("Configuración de proveedores"), false)
  } finally {
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument)
    else Reflect.deleteProperty(globalThis, "document")
  }
})
