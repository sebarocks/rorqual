/**
 * Pruebas de la Fase 7: store en memoria, importador falso y el host real.
 *
 * El importador falso es deliberado: el contrato de plataforma ya ejercita la escritura y la
 * importación reales con el store de cada runtime. Aquí se fija la lógica del host —validación,
 * versión por hash, índice, restauración, aprobación y ciclo de las tools— sin ejecutar el código
 * generado ni ampliar permisos del proceso.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context, type ModuleImporter } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRequest,
  contentVersion,
  type CreateComponentInput,
  createComponentTool,
  eventsComponent,
  type ExtensionArtifact,
  extensionCleanupComponent,
  extensionHostComponent,
  type ExtensionInfo,
  type Extensions,
  type ExtensionStore,
  type ExtensionStoreFactory,
  HarnessError,
  HarnessErrorCode,
  listComponentsTool,
  type Llm,
  llmProvider,
  type ManagedSession,
  readCreateInput,
  removeComponentTool,
  sessionStoreComponent,
  toolsProvider,
} from "../mod.ts"
import { echoLlm, MemorySessionFileSystem, withTimeout } from "./support/harness.ts"

// -------------------------------------------------------------------------------------------------
// Store en memoria
// -------------------------------------------------------------------------------------------------

class MemoryExtensionStoreFactory implements ExtensionStoreFactory {
  readonly files = new Map<string, string>()
  readonly indexes = new Map<string, string>()
  /** Simula un store cuyo índice no se puede leer (permisos, disco). */
  failIndexRead = false

  forSession(sessionId: string): ExtensionStore {
    return new MemoryExtensionStore(this, sessionId)
  }

  forProfile(name: string): ExtensionStore {
    return new MemoryExtensionStore(this, `profile:${name}`)
  }

  listSessions(): Promise<readonly string[]> {
    const sessions = new Set<string>()
    for (const key of this.files.keys()) sessions.add(key.split("/")[0])
    for (const key of this.indexes.keys()) sessions.add(key)
    return Promise.resolve([...sessions].sort())
  }

  index(sessionId: string): string | undefined {
    return this.indexes.get(sessionId)
  }

  /** Sustituye el contenido de una versión para simular un archivo alterado. */
  tamper(sessionId: string, id: string, version: string, source: string): void {
    this.files.set(`${sessionId}/${id}/${version}`, source)
  }
}

class MemoryExtensionStore implements ExtensionStore {
  readonly #factory: MemoryExtensionStoreFactory
  readonly #sessionId: string

  constructor(factory: MemoryExtensionStoreFactory, sessionId: string) {
    this.#factory = factory
    this.#sessionId = sessionId
  }

  writeModule(id: string, version: string, source: string): Promise<ExtensionArtifact> {
    const key = `${this.#sessionId}/${id}/${version}`
    const existing = this.#factory.files.get(key)
    if (existing !== undefined && existing !== source) {
      return Promise.reject(new Error(`version ${version} already exists with another content`))
    }
    this.#factory.files.set(key, source)
    return Promise.resolve({
      version,
      url: `mem://${this.#sessionId}/${id}/${version}`,
      path: `${this.#sessionId}/${id}/${version}/mod.js`,
    })
  }

  removeModule(id: string): Promise<void> {
    const prefix = `${this.#sessionId}/${id}/`
    for (const key of [...this.#factory.files.keys()]) {
      if (key.startsWith(prefix)) this.#factory.files.delete(key)
    }
    return Promise.resolve()
  }

  readModule(id: string, version: string): Promise<string | undefined> {
    return Promise.resolve(this.#factory.files.get(`${this.#sessionId}/${id}/${version}`))
  }

  readIndex(): Promise<string | undefined> {
    if (this.#factory.failIndexRead) {
      return Promise.reject(new Error("the index is unreadable"))
    }
    return Promise.resolve(this.#factory.indexes.get(this.#sessionId))
  }

  appendIndex(line: string): Promise<void> {
    const previous = this.#factory.indexes.get(this.#sessionId) ?? ""
    this.#factory.indexes.set(this.#sessionId, `${previous}${line}\n`)
    return Promise.resolve()
  }

  removeAll(): Promise<void> {
    const prefix = `${this.#sessionId}/`
    for (const key of [...this.#factory.files.keys()]) {
      if (key.startsWith(prefix)) this.#factory.files.delete(key)
    }
    this.#factory.indexes.delete(this.#sessionId)
    return Promise.resolve()
  }
}

// -------------------------------------------------------------------------------------------------
// Componentes e importador falsos
// -------------------------------------------------------------------------------------------------

const SOURCE =
  "export const component = { inject: ['tools'], provide: [], apply: async function* (ctx) {} }\n"

function moduleSource(label: string): string {
  return `${SOURCE}// ${label}\n`
}

function input(
  id: string,
  label = "v1",
  overrides: Partial<CreateComponentInput> = {},
): CreateComponentInput {
  return {
    id,
    purpose: `Purpose of ${id}`,
    inject: ["tools"],
    provide: [],
    source: moduleSource(label),
    ...overrides,
  }
}

/** Componente que registra una tool y cuenta cuántas veces se montó. */
function toolModule(name: string, onApply?: () => void): Component {
  return {
    inject: ["tools"] as Component["inject"],
    provide: [],
    apply: async function* (ctx) {
      onApply?.()
      yield ctx.tools.register({
        name,
        description: `${name} tool`,
        execute: () => `ran:${name}`,
      })
    },
  }
}

/** Componente que declara una dependencia que la sesión no publica. */
function pendingModule(name: string, dependency: string): Component {
  return {
    inject: ["tools", dependency] as Component["inject"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register({
        name,
        description: `${name} tool`,
        execute: () => `ran:${name}`,
      })
    },
  }
}

/** Componente que publica un servicio. */
function providerModule(key: string): Component {
  return {
    inject: [],
    provide: [key] as Component["provide"],
    apply: async function* (ctx) {
      yield ctx.provide(key, { key })
    },
  }
}

/** Importador que resuelve `mem://<sesión>/<id>/<versión>` contra un mapa por id. */
function importerFor(modules: Map<string, Component | Error>): ModuleImporter {
  return (url) => {
    const id = /^mem:\/\/[^/]+\/([^/]+)\//.exec(url)?.[1]
    const entry = id === undefined ? undefined : modules.get(id)
    if (entry === undefined) return Promise.reject(new Error(`no module registered for ${url}`))
    if (entry instanceof Error) return Promise.reject(entry)
    return Promise.resolve({ component: entry })
  }
}

// -------------------------------------------------------------------------------------------------
// Montaje
// -------------------------------------------------------------------------------------------------

interface SetupOptions {
  readonly store: MemoryExtensionStoreFactory
  readonly modules: Map<string, Component | Error>
  readonly llm?: Llm
  readonly policy?: ApprovalPolicy
  readonly maxExtensions?: number
  readonly extraComposition?: readonly Component[]
  /** Sin `approvalComponent` el seam de tools debe fallar cerrado. */
  readonly withApproval?: boolean
}

interface Mounted {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly fileSystem: MemorySessionFileSystem
}

async function mount(options: SetupOptions, open?: {
  readonly fileSystem: MemorySessionFileSystem
  readonly sessionId: string
}): Promise<Mounted> {
  const sessionId = open?.sessionId ?? "session-1"
  const fileSystem = open?.fileSystem ?? new MemorySessionFileSystem()
  const ctx = Context.create()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(llmProvider(options.llm ?? echoLlm())).await(),
    ctx.use(toolsProvider([])).await(),
  ])
  const composition: Component[] = [
    ...(options.withApproval === false
      ? []
      : [approvalComponent({ policy: options.policy ?? (() => "allow") })]),
    extensionHostComponent({
      store: options.store,
      importer: importerFor(options.modules),
      ...(options.maxExtensions === undefined ? {} : { maxExtensions: options.maxExtensions }),
    }),
    createComponentTool(),
    removeComponentTool(),
    listComponentsTool(),
    ...(options.extraComposition ?? []),
    agentComponent(),
  ]
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    fileSystem,
    createId: () => sessionId,
    composition,
  })).await()
  const session = open === undefined
    ? await ctx.sessionStore.create()
    : await ctx.sessionStore.open(open.sessionId)
  if (!session) throw new Error(`the session ${sessionId} was not restored`)
  return { ctx, session, fileSystem }
}

async function setup(options: SetupOptions): Promise<Mounted> {
  return await mount(options)
}

async function reopen(options: SetupOptions, previous: Mounted, sessionId = "session-1") {
  return await mount(options, { fileSystem: previous.fileSystem, sessionId })
}

function extensionsOf(session: ManagedSession): Extensions {
  const service = session.service("extensions")
  if (!service) throw new Error("the extensions service is not mounted")
  return service
}

function counts(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

// -------------------------------------------------------------------------------------------------
// Instalación, tools y servicio
// -------------------------------------------------------------------------------------------------

Deno.test("instalar un componente registra su tool y lo refleja list_components", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const result = await extensions.install(input("line_count"))

    assertEquals(result.state, "active")
    assertEquals(result.version?.length, 16)
    assertEquals(result.tools, ["line_count"])
    assert(mounted.session.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(await mounted.session.tools.execute("line_count", {}), "ran:line_count")

    const listed = extensions.list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].id, "line_count")
    assertEquals(listed[0].state, "active")
    assertEquals(listed[0].tools, ["line_count"])
    assertEquals(listed[0].errors, [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el agente ve la tool en el turno siguiente y puede usarla", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const seen: string[][] = []
  let step = 0
  const llm: Llm = {
    complete({ tools }) {
      seen.push(tools.map((tool) => tool.name))
      step += 1
      if (step === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-1", name: "create_component", input: input("line_count") }],
        })
      }
      if (step === 2) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-2", name: "line_count", input: {} }],
        })
      }
      return Promise.resolve({ content: "done" })
    },
  }
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules, llm })
  try {
    assertEquals(await mounted.session.agent.run("necesito contar líneas"), "done")
    assert(!seen[0].includes("line_count"), "the tool cannot exist before it is installed")
    assert(seen[1].includes("line_count"), "the tool must appear in the next turn")
    assert(
      mounted.session.session.messages().some((message) =>
        message.role === "tool" && message.content === "ran:line_count"
      ),
      "the new tool must run in the second turn",
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("remove_component retira la tool y persiste la baja", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const extensions = extensionsOf(mounted.session)
    await extensions.install(input("line_count"))
    assertEquals(await extensions.remove("line_count"), true)
    assert(!mounted.session.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(extensions.list(), [])
    assert(store.index("session-1")?.includes('"type":"remove"'))
    assertEquals(await extensions.remove("line_count"), false)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una dependencia ausente deja la extensión PENDING con unresolved", async () => {
  const modules = new Map<string, Component | Error>([
    ["waits", pendingModule("waits_tool", "extra_service")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const result = await extensions.install(input("waits", "v1", {
      inject: ["tools", "extra_service"],
    }))
    assertEquals(result.state, "pending")
    assertEquals(result.unresolved, ["extra_service"])
    assertEquals(result.tools, [])
    assert(store.index("session-1")?.includes('"type":"install"'))
    assert(!mounted.session.tools.list().some((tool) => tool.name === "waits_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un import roto no destruye la versión anterior", async () => {
  const modules = new Map<string, Component | Error>([["broken", toolModule("kept_tool")]])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const first = await extensions.install(input("broken", "v1"))
    assertEquals(first.state, "active")

    modules.set("broken", new Error("import blew up"))
    const failed = await extensions.install(input("broken", "v2"))
    assertEquals(failed.state, "failed")
    assert(failed.errors[0].includes("import blew up"))
    assert(failed.errors.some((error) => error.includes("previous version")))

    // La versión anterior sigue viva y es la que el índice conserva.
    assert(mounted.session.tools.list().some((tool) => tool.name === "kept_tool"))
    const listed = extensions.list()
    assertEquals(listed[0].version, first.version)
    assertEquals(listed[0].state, "active")
    assertEquals(counts(store.index("session-1") ?? "", '"type":"install"'), 1)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un provide duplicado revierte y reporta el conflicto", async () => {
  const modules = new Map<string, Component | Error>([
    ["provider-a", providerModule("dup_service")],
    ["provider-b", providerModule("dup_service")],
  ])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const first = await extensions.install(
      input("provider-a", "v1", { inject: [], provide: ["dup_service"] }),
    )
    assertEquals(first.state, "active")

    const second = await extensions.install(input("provider-b", "v1", {
      inject: [],
      provide: ["dup_service"],
    }))
    assertEquals(second.state, "failed")
    assert(second.errors.length > 0)

    const listed = extensions.list()
    assertEquals(listed.map((extension) => extension.id), ["provider-a"])
    assertEquals(listed[0].state, "active")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un nombre de tool duplicado falla sin tumbar la extensión anterior", async () => {
  const modules = new Map<string, Component | Error>([
    ["tool-a", toolModule("same_tool")],
    ["tool-b", toolModule("same_tool")],
  ])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  try {
    const extensions = extensionsOf(mounted.session)
    await extensions.install(input("tool-a"))
    const failed = await extensions.install(input("tool-b"))
    assertEquals(failed.state, "failed")
    assert(failed.errors.some((error) => error.includes("same_tool")))
    assertEquals(extensions.list().map((extension) => extension.id), ["tool-a"])
    assert(mounted.session.tools.list().some((tool) => tool.name === "same_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("actualizar el mismo id con otra fuente crea una versión y una URL nuevas", async () => {
  const modules = new Map<string, Component | Error>([["counter", toolModule("one")]])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const first = await extensions.install(input("counter", "v1"))
    modules.set("counter", toolModule("two"))
    const second = await extensions.install(input("counter", "v2"))

    assert(first.version !== second.version)
    assert(first.url !== second.url)
    assertEquals(second.tools, ["two"])
    assertEquals(extensions.list()[0].tools, ["two"])
    assert(mounted.session.tools.list().some((tool) => tool.name === "two"))
    assert(!mounted.session.tools.list().some((tool) => tool.name === "one"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la misma fuente produce la misma versión y no vuelve a montar", async () => {
  let applies = 0
  const modules = new Map<string, Component | Error>([
    ["stable", toolModule("stable_tool", () => applies += 1)],
  ])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const first = await extensions.install(input("stable"))
    const second = await extensions.install(input("stable"))
    assertEquals(second.version, first.version)
    assertEquals(second.url, first.url)
    assertEquals(applies, 1)
    assertEquals(counts(store.index("session-1") ?? "", '"type":"install"'), 1)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un máximo de extensiones por sesión se aplica antes de escribir", async () => {
  const modules = new Map<string, Component | Error>([
    ["one", toolModule("one_tool")],
    ["two", toolModule("two_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules, maxExtensions: 1 })
  try {
    const extensions = extensionsOf(mounted.session)
    await extensions.install(input("one"))
    const error = await assertRejects(() => extensions.install(input("two")))
    assert(error instanceof HarnessError)
    assertEquals(error.code, HarnessErrorCode.CONFLICT)
    assertEquals(extensions.list().length, 1)
    assert(![...store.files.keys()].some((key) => key.startsWith("session-1/two/")))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Aprobación
// -------------------------------------------------------------------------------------------------

Deno.test("una aprobación denegada no escribe ni importa", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules, policy: () => "deny" })
  try {
    const error = await assertRejects(() =>
      mounted.session.tools.execute("create_component", input("line_count"))
    )
    assert(error instanceof HarnessError)
    assertEquals(error.code, HarnessErrorCode.PERMISSION_DENIED)
    assertEquals(store.files.size, 0)
    assertEquals(store.index("session-1"), undefined)
    assert(!mounted.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una aprobación permitida instala y list_components lo refleja", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({
    store: new MemoryExtensionStoreFactory(),
    modules,
    policy: () => "allow",
  })
  try {
    const created = await mounted.session.tools.execute(
      "create_component",
      input("line_count"),
    ) as ExtensionInfo
    assertEquals(created.state, "active")
    assertEquals(created.tools, ["line_count"])

    const listed = await mounted.session.tools.execute("list_components", {}) as ExtensionInfo[]
    assertEquals(listed.length, 1)
    assertEquals(listed[0].id, "line_count")
    assertEquals(listed[0].state, "active")
    assertEquals(listed[0].tools, ["line_count"])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la aprobación de una instalación lleva el id@hash del artefacto", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({
    store: new MemoryExtensionStoreFactory(),
    modules,
    policy: () => "ask",
  })
  try {
    const requested = new Promise<ApprovalRequest>((resolve) => {
      const unsubscribe = mounted.ctx.events.subscribe((event) => {
        if (event.type !== "approval.requested") return
        unsubscribe()
        resolve(event.request)
      })
    })
    const installing = mounted.session.tools.execute("create_component", input("line_count"))
    const request = await requested
    // El hash es el mismo que usará la instalación (D113): la aprobación queda atada a la versión
    // exacta que se va a escribir, no a «la instalación de line_count».
    assertEquals(request.artifact, {
      id: "line_count",
      hash: await contentVersion(input("line_count").source),
      scope: "session",
    })
    const approval = mounted.session.service("approval")
    assert(approval !== undefined)
    assertEquals(approval.resolve(request.id, { outcome: "allowed" }), true)
    const created = await installing as ExtensionInfo
    assertEquals(created.state, "active")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin approvalComponent la instalación falla cerrada", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules, withApproval: false })
  try {
    const error = await assertRejects(() =>
      mounted.session.tools.execute("create_component", input("line_count"))
    )
    assert(error instanceof HarnessError)
    assertEquals(error.code, HarnessErrorCode.PERMISSION_DENIED)
    assertEquals(store.files.size, 0)
    assertEquals(store.index("session-1"), undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("los eventos de extensión acompañan al ciclo", async () => {
  const modules = new Map<string, Component | Error>([
    ["ok", toolModule("ok_tool")],
    ["bad", new Error("boom")],
  ])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  const seen: string[] = []
  const off = mounted.ctx.events.subscribe((event) => {
    if (event.type.startsWith("extension.")) seen.push(event.type)
  })
  try {
    const extensions = extensionsOf(mounted.session)
    await extensions.install(input("ok"))
    await extensions.remove("ok")
    await extensions.install(input("bad"))
    assertEquals(seen, ["extension.installed", "extension.removed", "extension.failed"])
  } finally {
    off()
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Validación de portabilidad
// -------------------------------------------------------------------------------------------------

Deno.test("la validación rechaza ids, imports y globals de host", () => {
  const bad = [
    { id: "../escape" },
    { id: "Uppercase" },
    { source: "import x from './y.js'\n" },
    { source: "const x = await import('./y.js')\n" },
    { source: "Deno.exit(0)\n" },
    { source: "process.exit(0)\n" },
    { source: "Bun.serve({})\n" },
    { source: "require('fs')\n" },
    { source: "fetch('https://example.test')\n" },
    { source: "globalThis.answer = 1\n" },
    { source: "eval('1')\n" },
    { source: "new Function('return 1')\n" },
    { inject: ["tools"], provide: ["tools"] },
    { inject: Array.from({ length: 17 }, (_, index) => `key_${index}`) },
  ]
  for (const override of bad) {
    assertThrows(() => readCreateInput({ ...input("probe"), ...override }))
  }
  const tooLarge = `${SOURCE}// ${"a".repeat(64 * 1024)}\n`
  assertThrows(() => readCreateInput({ ...input("probe"), source: tooLarge }))
  for (const source of ["export { x } from './y.js'\n", "export * from './y.js'\n"]) {
    assertThrows(() => readCreateInput({ ...input("probe"), source }))
  }
  // Una propiedad `from` en un objeto exportado no es una re-exportación.
  const validSource = `export const config = { from: "x" }\n${SOURCE}`
  assertEquals(readCreateInput({ ...input("probe"), source: validSource }).source, validSource)
})

// -------------------------------------------------------------------------------------------------
// Persistencia, restauración y borrado
// -------------------------------------------------------------------------------------------------

Deno.test("una extensión retirada no se restaura al reabrir la sesión", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules })
  await extensionsOf(first.session).install(input("line_count"))
  await extensionsOf(first.session).remove("line_count")
  await first.ctx.fiber.dispose()

  const second = await reopen({ store, modules }, first)
  try {
    assertEquals(extensionsOf(second.session).list(), [])
    assert(!second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("un archivo alterado no se restaura y se reporta como failed", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules })
  try {
    const installed = await extensionsOf(first.session).install(input("line_count"))
    store.tamper("session-1", "line_count", installed.version!, "export const component = {}\n")
  } finally {
    await first.ctx.fiber.dispose()
  }

  const second = await reopen({ store, modules }, first)
  try {
    const listed = extensionsOf(second.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].state, "failed")
    assert(listed[0].errors.some((error) => error.includes("does not match")))
    assert(!second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("un índice con una línea corrupta no tumba la sesión", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules })
  try {
    await extensionsOf(first.session).install(input("line_count"))
    await store.forSession("session-1").appendIndex("{not json")
  } finally {
    await first.ctx.fiber.dispose()
  }

  const second = await reopen({ store, modules }, first)
  try {
    const listed = extensionsOf(second.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].id, "line_count")
    assertEquals(listed[0].state, "active")
    assertEquals(listed[0].tools, ["line_count"])
    assert(second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("un índice ilegible no impide montar la sesión", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.failIndexRead = true
  const mounted = await setup({ store, modules: new Map() })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    // La sesión sigue viva: el fallo del índice se reporta, no se propaga al montaje.
    assertEquals(await mounted.session.agent.run("hola"), "answer:hola")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una extensión restaurada se activa cuando aparece el servicio que inyecta", async () => {
  const modules = new Map<string, Component | Error>([
    ["waits", pendingModule("waits_tool", "extra_service")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules })
  try {
    const result = await extensionsOf(first.session).install(input("waits", "v1", {
      inject: ["tools", "extra_service"],
    }))
    assertEquals(result.state, "pending")
  } finally {
    await first.ctx.fiber.dispose()
  }

  // El proveedor se monta después del host: la extensión queda PENDING y se activa sola.
  const second = await reopen({
    store,
    modules,
    extraComposition: [providerModule("extra_service")],
  }, first)
  try {
    const listed = extensionsOf(second.session).list()
    assertEquals(listed[0].state, "active")
    assert(second.session.tools.list().some((tool) => tool.name === "waits_tool"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("el barrido y el listener de sesión borrada limpian el store", async () => {
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  // Huérfano: hay directorio de extensión, no sesión.
  await store.forSession("ghost").writeModule("probe", "0123456789abcdef", SOURCE)
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  try {
    await Promise.all([
      ctx.use(eventsComponent()).await(),
      ctx.use(llmProvider(echoLlm())).await(),
      ctx.use(toolsProvider([])).await(),
    ])
    await ctx.use(sessionStoreComponent({
      directory: "sessions",
      fileSystem,
      createId: () => "session-1",
      composition: [
        approvalComponent(),
        extensionHostComponent({ store, importer: importerFor(modules) }),
        createComponentTool(),
        removeComponentTool(),
        listComponentsTool(),
        agentComponent(),
      ],
    })).await()
    await ctx.use(extensionCleanupComponent({ store })).await()

    // El barrido de arranque ya retiró el huérfano.
    assertEquals(await store.listSessions(), [])

    const session = await ctx.sessionStore.create()
    await extensionsOf(session).install(input("line_count"))
    assert((await store.listSessions()).includes("session-1"))

    assertEquals(await ctx.sessionStore.remove("session-1"), true)
    await withTimeout((async () => {
      while ((await store.listSessions()).includes("session-1")) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    })())
    assertEquals(await store.listSessions(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})
