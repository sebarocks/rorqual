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
  extensionGeneration,
  extensionHostComponent,
  type ExtensionInfo,
  type Extensions,
  type ExtensionScope,
  type ExtensionStore,
  type ExtensionStoreFactory,
  type GenerationSnapshot,
  HARNESS_VERSION,
  HarnessError,
  HarnessErrorCode,
  type HarnessEvent,
  installProfileArtifact,
  listComponentsTool,
  type Llm,
  llmProvider,
  type ManagedSession,
  type ProfileArtifactApproval,
  type ProfileArtifactDescriptor,
  readCreateInput,
  removeComponentTool,
  removeProfileArtifact,
  SESSION_FORMAT_VERSION,
  type SessionRuns,
  type SessionStore,
  sessionStoreComponent,
  toolsProvider,
  verifyGeneration,
} from "../mod.ts"
import { echoLlm, MemorySessionFileSystem, nextEvent, withTimeout } from "./support/harness.ts"

// -------------------------------------------------------------------------------------------------
// Store en memoria
// -------------------------------------------------------------------------------------------------

class MemoryExtensionStoreFactory implements ExtensionStoreFactory {
  readonly files = new Map<string, string>()
  readonly indexes = new Map<string, string>()
  /** Llamadas a `archiveDeclaration`: nombre del perfil y generación (M14.5). */
  readonly archived: Array<{ readonly name: string; readonly hash: string }> = []
  /** Aprobaciones de perfil registradas (M14.6). */
  readonly approvals: ProfileArtifactApproval[] = []
  /** Descriptores de publicación escritos (M14.8). */
  readonly descriptors: Array<{ readonly name: string; readonly descriptor: unknown }> = []
  /** Conjuntos archivados por generación (M14.11). */
  readonly archivedEntries: Array<{
    readonly name: string
    readonly hash: string
    readonly snapshot: GenerationSnapshot
  }> = []
  /** Simula un store cuyo índice no se puede leer (permisos, disco). */
  failIndexRead = false

  forSession(sessionId: string): ExtensionStore {
    return new MemoryExtensionStore(this, sessionId)
  }

  forProfile(name: string): ExtensionStore {
    return new MemoryExtensionStore(this, `profile:${name}`)
  }

  archiveDeclaration(name: string, hash: string): Promise<void> {
    this.archived.push({ name, hash })
    return Promise.resolve()
  }

  recordProfileApproval(_name: string, approval: ProfileArtifactApproval): Promise<void> {
    this.approvals.push(approval)
    return Promise.resolve()
  }

  writeProfileDescriptor(name: string, descriptor: unknown): Promise<void> {
    this.descriptors.push({ name, descriptor })
    return Promise.resolve()
  }

  archiveGenerationEntries(
    name: string,
    hash: string,
    snapshot: GenerationSnapshot,
  ): Promise<void> {
    this.archivedEntries.push({ name, hash, snapshot })
    return Promise.resolve()
  }

  readGenerationEntries(name: string, hash: string): Promise<GenerationSnapshot | undefined> {
    return Promise.resolve(
      this.archivedEntries.find((record) => record.name === name && record.hash === hash)?.snapshot,
    )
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
function dependentModule(name: string, dependency: string): Component {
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
  /**
   * Componentes montados **antes** del host; es la disciplina de composición de D118 (§6.3): el
   * host va después de todo proveedor cuyas keys un artefacto pueda inyectar.
   */
  readonly beforeHost?: readonly Component[]
  /** Perfil cuyas extensiones se montan por sesión (S1, M14.3). */
  readonly profile?: string
  /** Digest canónico del perfil; entra en la generación (M14.4). */
  readonly profileDigest?: string
  /** Sin `approvalComponent` el seam de tools debe fallar cerrado. */
  readonly withApproval?: boolean
}

interface Mounted {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly fileSystem: MemorySessionFileSystem
  /** Eventos publicados desde antes de montar la sesión (incluye la reproducción). */
  readonly events: readonly HarnessEvent[]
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
    ...(options.beforeHost ?? []),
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
  // Se suscribe antes de montar la sesión: así la prueba ve lo que publica la reproducción
  // (`extension.failed` con `<profile>`), que ocurre dentro de `open`.
  const events: HarnessEvent[] = []
  ctx.events.subscribe((event) => events.push(event))
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    fileSystem,
    createId: () => sessionId,
    ...(options.profile === undefined ? {} : { profile: options.profile }),
    ...(options.profileDigest === undefined ? {} : { profileDigest: options.profileDigest }),
    composition,
  })).await()
  const session = open === undefined
    ? await ctx.sessionStore.create()
    : await ctx.sessionStore.open(open.sessionId)
  if (!session) throw new Error(`the session ${sessionId} was not restored`)
  return { ctx, session, fileSystem, events }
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

/**
 * Siembra un `install` en el índice de un ámbito sin pasar por el host.
 *
 * Es la forma de probar la restauración —y el montaje de un perfil (S1)— con un `intent` que el
 * árbol puede o no resolver: la instalación normal lo rechazaría antes de escribir (D118).
 */
async function seedInstall(
  store: MemoryExtensionStoreFactory,
  target: string,
  record: {
    readonly id: string
    readonly purpose: string
    readonly source: string
    readonly inject: readonly string[]
  },
  scope: ExtensionScope = "session",
): Promise<void> {
  const version = await contentVersion(record.source)
  const session = scope === "profile" ? store.forProfile(target) : store.forSession(target)
  await session.writeModule(record.id, version, record.source)
  await session.appendIndex(JSON.stringify({
    type: "install",
    id: record.id,
    purpose: record.purpose,
    version,
    scope,
    intent: { inject: record.inject, provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  }))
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

Deno.test("el índice declara el ámbito y el intent de cada instalación", async () => {
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const result = await extensionsOf(mounted.session).install(input("line_count"))
    assertEquals(result.scope, "session")

    const line = store.index("session-1")?.trim().split("\n").at(-1)
    assert(line !== undefined)
    const record = JSON.parse(line) as Record<string, unknown>
    assertEquals(record.type, "install")
    assertEquals(record.id, "line_count")
    assertEquals(record.version, result.version)
    assertEquals(record.scope, "session")
    assertEquals(record.intent, { inject: ["tools"], provide: [] })
    // La forma anterior dejaba `inject`/`provide` en la raíz; la actual los anida en `intent`.
    assert(!("inject" in record), "the install record must not keep a top-level inject")
    assert(!("provide" in record), "the install record must not keep a top-level provide")
    assertEquals(typeof record.createdAt, "string")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un índice anterior a M14.1 se lee como ámbito de sesión", async () => {
  const source = moduleSource("legacy")
  const version = await contentVersion(source)
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const first = await setup({ store, modules })
  try {
    await store.forSession("session-1").writeModule("line_count", version, source)
    await store.forSession("session-1").appendIndex(JSON.stringify({
      type: "install",
      id: "line_count",
      purpose: "Legacy extension",
      inject: ["tools"],
      provide: [],
      version,
      createdAt: "2026-01-01T00:00:00.000Z",
    }))
  } finally {
    await first.ctx.fiber.dispose()
  }

  const second = await reopen({ store, modules }, first)
  try {
    const listed = extensionsOf(second.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].scope, "session")
    assertEquals(listed[0].inject, ["tools"])
    assertEquals(listed[0].provide, [])
    assertEquals(listed[0].state, "active")
    assert(second.session.tools.list().some((tool) => tool.name === "line_count"))
    // Leer un índice viejo no reescribe sus líneas: el registro se normaliza en memoria.
    assertEquals(store.index("session-1")?.includes('"scope"'), false)
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("un ámbito desconocido descarta el registro del índice", async () => {
  const source = moduleSource("unknown-scope")
  const version = await contentVersion(source)
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const first = await setup({ store, modules })
  try {
    await store.forSession("session-1").writeModule("line_count", version, source)
    await store.forSession("session-1").appendIndex(JSON.stringify({
      type: "install",
      id: "line_count",
      purpose: "Impossible scope",
      version,
      scope: "workspace",
      intent: { inject: ["tools"], provide: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
    }))
  } finally {
    await first.ctx.fiber.dispose()
  }

  const second = await reopen({ store, modules }, first)
  try {
    assertEquals(extensionsOf(second.session).list(), [])
    assert(!second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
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

Deno.test("una dependencia ausente rechaza la instalación sin escribir", async () => {
  const modules = new Map<string, Component | Error>([
    ["waits", dependentModule("waits_tool", "extra_service")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const result = await extensions.install(input("waits", "v1", {
      inject: ["tools", "extra_service"],
    }))
    // D118: `pending` no es un estado aceptable; el `intent` se valida contra el árbol.
    assertEquals(result.state, "failed")
    assertEquals(result.unresolved, ["extra_service"])
    assert(result.errors[0]?.includes("extra_service") === true)
    assertEquals(result.tools, [])
    // El rechazo ocurre antes de escribir: no deja artefacto ni registro que se reintente.
    assertEquals(store.files.size, 0)
    assertEquals(store.index("session-1"), undefined)
    assert(!mounted.session.tools.list().some((tool) => tool.name === "waits_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un servicio provisto por otra extensión satisface el intent", async () => {
  const modules = new Map<string, Component | Error>([
    ["provider", providerModule("extra_service")],
    ["waits", dependentModule("waits_tool", "extra_service")],
  ])
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules })
  try {
    const extensions = extensionsOf(mounted.session)
    const provider = await extensions.install(input("provider", "v1", {
      inject: [],
      provide: ["extra_service"],
    }))
    assertEquals(provider.state, "active")
    const dependent = await extensions.install(input("waits", "v1", {
      inject: ["tools", "extra_service"],
    }))
    assertEquals(dependent.state, "active")
    assert(mounted.session.tools.list().some((tool) => tool.name === "waits_tool"))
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

Deno.test("una extensión restaurada sin su servicio se abre en failed y no tumba el resto", async () => {
  const modules = new Map<string, Component | Error>([
    ["waits", dependentModule("waits_tool", "extra_service")],
    ["line_count", toolModule("line_count")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules: new Map() })
  await first.ctx.fiber.dispose()
  await seedInstall(store, "session-1", {
    id: "waits",
    purpose: "Waits on a service the session does not publish",
    source: moduleSource("waits"),
    inject: ["tools", "extra_service"],
  })
  await seedInstall(store, "session-1", {
    id: "line_count",
    purpose: "Counts lines",
    source: moduleSource("line_count"),
    inject: ["tools"],
  })

  const second = await reopen({ store, modules }, first)
  try {
    const listed = extensionsOf(second.session).list()
    const waits = listed.find((extension) => extension.id === "waits")
    const count = listed.find((extension) => extension.id === "line_count")
    assertEquals(waits?.state, "failed")
    assertEquals(waits?.unresolved, ["extra_service"])
    assert(waits?.errors.some((error) => error.includes("extra_service")) === true)
    assert(!second.session.tools.list().some((tool) => tool.name === "waits_tool"))
    // El resto del árbol queda intacto: la otra extensión se activa.
    assertEquals(count?.state, "active")
    assert(second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("una extensión restaurada se activa si la composición publica su servicio", async () => {
  const modules = new Map<string, Component | Error>([
    ["waits", dependentModule("waits_tool", "extra_service")],
  ])
  const store = new MemoryExtensionStoreFactory()
  const first = await setup({ store, modules: new Map() })
  await first.ctx.fiber.dispose()
  await seedInstall(store, "session-1", {
    id: "waits",
    purpose: "Waits on a service the composition publishes",
    source: moduleSource("waits"),
    inject: ["tools", "extra_service"],
  })

  // D118: el host se declara después de los proveedores; con el servicio publicado, activa.
  const second = await reopen({
    store,
    modules,
    beforeHost: [providerModule("extra_service")],
  }, first)
  try {
    const listed = extensionsOf(second.session).list()
    assertEquals(listed[0].state, "active")
    assert(second.session.tools.list().some((tool) => tool.name === "waits_tool"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Perfil: declaración e instanciación por sesión (M14.3)
// -------------------------------------------------------------------------------------------------

Deno.test("un artefacto de perfil se monta en el árbol de la sesión", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")

  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const listed = extensionsOf(mounted.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].scope, "profile")
    assertEquals(listed[0].state, "active")
    assert(mounted.session.tools.list().some((tool) => tool.name === "profile_tool"))
    assertEquals(await mounted.session.tools.execute("profile_tool", {}), "ran:profile_tool")
    // Montarla no modifica el índice del perfil: la declaración es del perfil (I11).
    const profileIndex = await store.forProfile("dev").readIndex()
    assertEquals(counts(profileIndex ?? "", '"type":"install"'), 1)
    assertEquals(profileIndex?.includes('"scope":"profile"'), true)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin perfil, la declaración del perfil no se monta", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")

  const mounted = await setup({ store, modules })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    assert(!mounted.session.tools.list().some((tool) => tool.name === "profile_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una declaración de sesión gana a la del perfil con el mismo id (S5)", async () => {
  const modules = new Map<string, Component | Error>([["shared", toolModule("shared_tool")]])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "shared",
    purpose: "Profile version",
    source: moduleSource("profile-version"),
    inject: ["tools"],
  }, "profile")

  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const extensions = extensionsOf(mounted.session)
    assertEquals(extensions.list()[0]?.scope, "profile")
    const sessionVersion = await contentVersion(moduleSource("session-version"))
    const installed = await extensions.install(input("shared", "session-version"))
    assertEquals(installed.state, "active")
    assertEquals(installed.scope, "session")
    assertEquals(installed.version, sessionVersion)

    const listed = extensions.list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].scope, "session")
    assertEquals(listed[0].version, sessionVersion)
    assertEquals(counts(await store.forProfile("dev").readIndex() ?? "", '"type":"install"'), 1)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una declaración de perfil no se retira desde la sesión", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")

  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const extensions = extensionsOf(mounted.session)
    assertEquals(await extensions.remove("profile_tool"), false)
    assertEquals(extensions.list()[0]?.scope, "profile")
    assert(mounted.session.tools.list().some((tool) => tool.name === "profile_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un índice de perfil no monta registros de la sesión", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  // Se cambia el ámbito de la línea: el índice del perfil no puede declarar ámbito de sesión.
  const key = "profile:dev"
  store.indexes.set(
    key,
    (store.indexes.get(key) ?? "").replace('"scope":"profile"', '"scope":"session"'),
  )

  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    assert(!mounted.session.tools.list().some((tool) => tool.name === "profile_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Generación del perfil (M14.4)
// -------------------------------------------------------------------------------------------------

Deno.test("la generación canónica es estable y sensible al orden y a la declaración", async () => {
  const a = {
    id: "a",
    version: "0123456789abcdef",
    scope: "profile" as const,
    intent: { inject: [], provide: [] },
  }
  const b = {
    id: "b",
    version: "fedcba9876543210",
    scope: "profile" as const,
    intent: { inject: ["tools"], provide: [] },
  }
  const first = await extensionGeneration("declaration", [a, b])
  assertEquals(first.length, 64)
  assertEquals(first, await extensionGeneration("declaration", [a, b]))
  assert(first !== await extensionGeneration("declaration", [b, a]))
  assert(first !== await extensionGeneration("other", [a, b]))
})

Deno.test("la sesión registra en la cabecera la generación del perfil", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "a".repeat(64)

  const mounted = await setup({ store, modules, profile: "dev", profileDigest: digest })
  try {
    const generation = (mounted.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
    const expected = await extensionGeneration(digest, [{
      id: "profile_tool",
      version: await contentVersion(moduleSource("profile")),
      scope: "profile",
      intent: { inject: ["tools"], provide: [] },
    }])
    assertEquals(generation, expected)

    // La cabecera es v5 y lleva la generación, el perfil y su digest (I5/I6, M14.12).
    const text = await mounted.fileSystem.readTextFile("sessions/session-1.jsonl")
    const header = JSON.parse((text ?? "").split("\n")[0] ?? "{}") as Record<string, unknown>
    assertEquals(header.v, SESSION_FORMAT_VERSION)
    assertEquals(header.generation, generation)
    assertEquals(header.profile, "dev")
    assertEquals(header.profileDigest, digest)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la declaración del perfil se archiva con la generación", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "d".repeat(64)

  const mounted = await setup({ store, modules, profile: "dev", profileDigest: digest })
  try {
    const generation = (mounted.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
    assertEquals(generation !== undefined, true)
    assertEquals(store.archived, [{ name: "dev", hash: generation }])
    assertEquals(store.archivedEntries.length, 1)
    const archived = store.archivedEntries[0]!
    assertEquals(archived.hash, generation)
    assertEquals(archived.snapshot.declaration, digest)
    assertEquals(archived.snapshot.entries[0]?.id, "profile_tool")
    assertEquals(await verifyGeneration(store, "dev", generation!), { ok: true })
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la verificación falla si el conjunto archivado cambió o falta", async () => {
  const store = new MemoryExtensionStoreFactory()
  const declaration = "d".repeat(64)
  const entries = [{
    id: "profile_tool",
    version: "a".repeat(16),
    scope: "profile" as const,
    intent: { inject: ["tools"], provide: [] },
  }]
  const generation = await extensionGeneration(declaration, entries)
  store.archivedEntries.push({
    name: "dev",
    hash: generation,
    snapshot: { declaration, entries },
  })
  assertEquals(await verifyGeneration(store, "dev", generation), { ok: true })

  store.archivedEntries[0] = {
    name: "dev",
    hash: generation,
    snapshot: { declaration, entries: [{ ...entries[0]!, version: "b".repeat(16) }] },
  }
  assertEquals((await verifyGeneration(store, "dev", generation)).ok, false)
  assertEquals((await verifyGeneration(store, "dev", "f".repeat(16))).ok, false)
})

Deno.test("el instalador de perfil escribe módulo, índice y aprobación", async () => {
  const store = new MemoryExtensionStoreFactory()
  const now = () => new Date("2026-01-01T00:00:00.000Z")
  const result = await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
    now,
  })

  assertEquals(result.scope, "profile")
  assertEquals(result.version, await contentVersion(moduleSource("profile")))
  const line = store.index("profile:dev")?.trim()
  assert(line !== undefined)
  assertEquals(JSON.parse(line), {
    type: "install",
    id: "profile_tool",
    purpose: "Purpose of profile_tool",
    version: result.version,
    scope: "profile",
    intent: { inject: ["tools"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
  assertEquals(store.approvals, [{
    id: "profile_tool",
    version: result.version,
    scope: "profile",
    at: "2026-01-01T00:00:00.000Z",
  }])
})

Deno.test("el instalador escribe el descriptor validado", async () => {
  const store = new MemoryExtensionStoreFactory()
  const version = await contentVersion(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    harness: ">=0.1.0 <0.2.0",
    bundleHash: version,
    provenance: { kind: "authored" },
  }
  await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
    descriptor,
  })
  assertEquals(store.descriptors, [{ name: "dev", descriptor }])
})

Deno.test("el instalador acepta un bundle con procedencia construida", async () => {
  const store = new MemoryExtensionStoreFactory()
  const version = await contentVersion(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "bundle",
    harness: ">=0.1.0 <0.2.0",
    bundleHash: version,
    builtWith: "esbuild 0.25",
    provenance: { kind: "built", inputs: ["src/index.ts"] },
  }
  await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
    descriptor,
  })
  assertEquals(store.descriptors, [{ name: "dev", descriptor }])
})

Deno.test("un bundle exige builtWith y procedencia construida", async () => {
  const store = new MemoryExtensionStoreFactory()
  const version = await contentVersion(moduleSource("profile"))
  const base: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "bundle",
    harness: ">=0.1.0 <0.2.0",
    bundleHash: version,
    builtWith: "esbuild 0.25",
    provenance: { kind: "built", inputs: ["src/index.ts"] },
  }
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor: { ...base, provenance: { kind: "authored" } },
    })
  )
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor: { ...base, builtWith: undefined },
    })
  )
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor: { ...base, format: "source" },
    })
  )
  assertEquals(store.descriptors, [])
})

Deno.test("el instalador rechaza un descriptor que no coincide con el contenido", async () => {
  const store = new MemoryExtensionStoreFactory()
  const version = await contentVersion(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    harness: ">=0.1.0 <0.2.0",
    bundleHash: version,
    provenance: { kind: "authored" },
  }
  const error = await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor: { ...descriptor, bundleHash: "0".repeat(16) },
    })
  )
  assertEquals(error instanceof HarnessError, true)
  assertEquals(store.files.size, 0)
  assertEquals(store.indexes.size, 0)
  assertEquals(store.approvals, [])
  assertEquals(store.descriptors, [])
})

Deno.test("el instalador rechaza un rango de harness incompatible", async () => {
  const store = new MemoryExtensionStoreFactory()
  const version = await contentVersion(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    harness: ">=9.0.0",
    bundleHash: version,
    provenance: { kind: "authored" },
  }
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor,
    })
  )
  assertEquals(store.files.size, 0)
})

Deno.test("la versión del núcleo tiene forma semver", () => {
  assertEquals(/^\d+\.\d+\.\d+$/.test(HARNESS_VERSION), true)
})

Deno.test("retirar un artefacto anexa un remove y conserva el módulo", async () => {
  const store = new MemoryExtensionStoreFactory()
  await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
  })
  const result = await removeProfileArtifact({
    store,
    profile: "dev",
    id: "profile_tool",
    now: () => new Date("2026-01-02T00:00:00.000Z"),
  })
  assertEquals(result.scope, "profile")
  const lines = store.index("profile:dev")!.trim().split("\n")
  assertEquals(lines.length, 2)
  assertEquals(JSON.parse(lines[1]!), {
    type: "remove",
    id: "profile_tool",
    createdAt: "2026-01-02T00:00:00.000Z",
  })
  // La retirada es una declaración; el módulo sigue para las generaciones vivas (§5.2).
  assertEquals(
    [...store.files.keys()].some((key) => key.startsWith("profile:dev/profile_tool/")),
    true,
  )

  const mounted = await setup({
    store,
    modules: new Map<string, Component | Error>([["profile_tool", toolModule("profile_tool")]]),
    profile: "dev",
  })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("retirar un artefacto con un id inválido no escribe", async () => {
  const store = new MemoryExtensionStoreFactory()
  await assertRejects(() => removeProfileArtifact({ store, profile: "dev", id: "Not valid" }))
  assertEquals(store.index("profile:dev"), undefined)
})

Deno.test("el instalador rechaza una fuente no portable sin escribir", async () => {
  const store = new MemoryExtensionStoreFactory()
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("bad", "v1", { source: "import x from './y.js'\n" }),
    })
  )
  assertEquals(store.files.size, 0)
  assertEquals(store.indexes.size, 0)
  assertEquals(store.approvals, [])
})

Deno.test("un artefacto instalado en el perfil se monta en la sesión", async () => {
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
  })

  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const listed = extensionsOf(mounted.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0].scope, "profile")
    assertEquals(listed[0].state, "active")
    assert(mounted.session.tools.list().some((tool) => tool.name === "profile_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin perfil, la sesión no registra generación", async () => {
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules: new Map() })
  try {
    assertEquals(
      (mounted.ctx.get("sessionStore") as SessionStore).list()[0]?.generation,
      undefined,
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la generación cambia cuando cambia el índice del perfil", async () => {
  const modules = new Map<string, Component | Error>([
    ["one", toolModule("one_tool")],
    ["two", toolModule("two_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "one",
    purpose: "First profile tool",
    source: moduleSource("one"),
    inject: ["tools"],
  }, "profile")
  const digest = "b".repeat(64)

  const first = await setup({ store, modules, profile: "dev", profileDigest: digest })
  const firstGeneration = (first.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
  await first.ctx.fiber.dispose()

  await seedInstall(store, "dev", {
    id: "two",
    purpose: "Second profile tool",
    source: moduleSource("two"),
    inject: ["tools"],
  }, "profile")
  const second = await setup({ store, modules, profile: "dev", profileDigest: digest })
  const secondGeneration = (second.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
  await second.ctx.fiber.dispose()

  assert(firstGeneration !== undefined)
  assert(secondGeneration !== undefined)
  assert(firstGeneration !== secondGeneration)
})

Deno.test("reabrir reproduce el conjunto grabado aunque no se pase el perfil", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")

  const first = await setup({ store, modules, profile: "dev", profileDigest: "c".repeat(64) })
  const generation = (first.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
  await first.ctx.fiber.dispose()
  assert(generation !== undefined)

  // La sesión v5 grabó su perfil: sin `--profile` en el lanzamiento reabre el conjunto archivado,
  // que es lo que la sesión cargó (I6, M14.12).
  const second = await reopen({ store, modules }, first)
  try {
    const info = (second.ctx.get("sessionStore") as SessionStore).list()[0]
    assertEquals(info?.profile, "dev")
    assertEquals(info?.generation, generation)
    assertEquals(extensionsOf(second.session).list().map((extension) => extension.id), [
      "profile_tool",
    ])
    assert(second.session.tools.list().some((tool) => tool.name === "profile_tool"))
    assertEquals(
      extensionsOf(second.session).list()[0]?.purpose,
      "A tool declared by the profile",
    )
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("reabrir reproduce el conjunto archivado y no el índice vigente", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
    ["extra_tool", toolModule("extra_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "e".repeat(64)

  const first = await setup({ store, modules, profile: "dev", profileDigest: digest })
  const generation = (first.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
  assert(generation !== undefined)

  // El perfil cambia después de crear la sesión: retira la tool y añade otra. La sesión grabó su
  // conjunto, así que al reabrir sigue montando el suyo (I6) y el índice vigente solo se usa para
  // sesiones nuevas.
  await removeProfileArtifact({ store, profile: "dev", id: "profile_tool" })
  await seedInstall(store, "dev", {
    id: "extra_tool",
    purpose: "A later tool",
    source: moduleSource("extra"),
    inject: ["tools"],
  }, "profile")
  await first.ctx.fiber.dispose()

  const second = await reopen({ store, modules, profile: "dev", profileDigest: digest }, first)
  try {
    const info = (second.ctx.get("sessionStore") as SessionStore).list()[0]
    assertEquals(info?.generation, generation)
    assertEquals(extensionsOf(second.session).list().map((extension) => extension.id), [
      "profile_tool",
    ])
    assert(second.session.tools.list().some((tool) => tool.name === "profile_tool"))
    assert(!second.session.tools.list().some((tool) => tool.name === "extra_tool"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("sin snapshot, la sesión abre degradada y lo reporta", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "f".repeat(64)

  const first = await setup({ store, modules, profile: "dev", profileDigest: digest })
  const generation = (first.ctx.get("sessionStore") as SessionStore).list()[0]?.generation
  assert(generation !== undefined)
  store.archivedEntries.length = 0
  await first.ctx.fiber.dispose()

  const second = await reopen({ store, modules, profile: "dev", profileDigest: digest }, first)
  try {
    // La generación grabada no se pierde y la sesión se abre: lo que falta es el conjunto, y eso
    // deja la sesión sin artefactos de perfil y con el fallo reportado (M14.12).
    assertEquals((second.ctx.get("sessionStore") as SessionStore).list()[0]?.generation, generation)
    assertEquals(extensionsOf(second.session).list(), [])
    assert(!second.session.tools.list().some((tool) => tool.name === "profile_tool"))
    const failure = second.events.find((event) =>
      event.type === "extension.failed" && event.id === "<profile>"
    )
    assert(failure?.type === "extension.failed")
    assert(failure.errors.some((error) => error.includes("no archived snapshot")))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("un snapshot alterado no se monta y la sesión abre degradada", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "a".repeat(64)

  const first = await setup({ store, modules, profile: "dev", profileDigest: digest })
  assert((first.ctx.get("sessionStore") as SessionStore).list()[0]?.generation !== undefined)
  const archived = store.archivedEntries[0]!
  store.archivedEntries[0] = {
    name: archived.name,
    hash: archived.hash,
    snapshot: {
      ...archived.snapshot,
      entries: [{ ...archived.snapshot.entries[0]!, version: "0".repeat(16) }],
    },
  }
  await first.ctx.fiber.dispose()

  const second = await reopen({ store, modules, profile: "dev", profileDigest: digest }, first)
  try {
    assertEquals(extensionsOf(second.session).list(), [])
    const failure = second.events.find((event) =>
      event.type === "extension.failed" && event.id === "<profile>"
    )
    assert(failure?.type === "extension.failed")
    assert(failure.errors.some((error) => error.includes("hashes to")))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("la recarga anexa un registro de generación y remonta el conjunto nuevo", async () => {
  const modules = new Map<string, Component | Error>([
    ["profile_tool", toolModule("profile_tool")],
    ["extra_tool", toolModule("extra_tool")],
  ])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const digest = "b".repeat(64)

  const first = await setup({ store, modules, profile: "dev", profileDigest: digest })
  const sessions = first.ctx.get("sessionStore") as SessionStore
  const oldGeneration = sessions.list()[0]?.generation
  assert(oldGeneration !== undefined)
  await first.session.session.append({ role: "user", content: "hola" })

  await removeProfileArtifact({ store, profile: "dev", id: "profile_tool" })
  await seedInstall(store, "dev", {
    id: "extra_tool",
    purpose: "A later tool",
    source: moduleSource("extra"),
    inject: ["tools"],
  }, "profile")

  const reloaded = nextEvent(first.ctx, "session.reloaded")
  const managed = await sessions.reload("session-1")
  const event = await reloaded
  const newGeneration = sessions.list()[0]?.generation
  assert(newGeneration !== undefined)
  assert(newGeneration !== oldGeneration)
  assertEquals(event, {
    type: "session.reloaded",
    sessionId: "session-1",
    generation: newGeneration,
  })
  assertEquals(managed.session.messages(), [{ role: "user", content: "hola" }])
  assertEquals(extensionsOf(managed).list().map((extension) => extension.id), ["extra_tool"])
  assert(managed.tools.list().some((tool) => tool.name === "extra_tool"))

  // La cabecera no se reescribe; el registro nuevo queda al final y es la generación vigente.
  const text = await first.fileSystem.readTextFile("sessions/session-1.jsonl")
  const lines = (text ?? "").trimEnd().split("\n").map((line) => JSON.parse(line))
  const header = lines[0] as Record<string, unknown>
  assertEquals(header.v, SESSION_FORMAT_VERSION)
  assertEquals(header.generation, oldGeneration)
  const record = lines.at(-1) as Record<string, unknown>
  assertEquals(record.type, "generation")
  assertEquals(record.generation, newGeneration)
  assertEquals(record.profileDigest, digest)
  assertEquals(typeof record.createdAt, "string")

  await first.ctx.fiber.dispose()

  // Reabrir sin perfil reproduce la generación nueva, no la original ni el índice vigente.
  const second = await reopen({ store, modules }, first)
  try {
    assertEquals(
      (second.ctx.get("sessionStore") as SessionStore).list()[0]?.generation,
      newGeneration,
    )
    assertEquals(extensionsOf(second.session).list().map((extension) => extension.id), [
      "extra_tool",
    ])
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("la recarga se rechaza mientras la sesión ejecuta", async () => {
  const modules = new Map<string, Component | Error>([["profile_tool", toolModule("profile_tool")]])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")
  const mounted = await setup({
    store,
    modules,
    profile: "dev",
    profileDigest: "9".repeat(64),
  })
  try {
    const runs = mounted.ctx.get("sessionRuns") as SessionRuns
    const lease = runs.acquire("session-1")
    try {
      await assertRejects(
        () => (mounted.ctx.get("sessionStore") as SessionStore).reload("session-1"),
        HarnessError,
        "running",
      )
    } finally {
      lease.release()
    }
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la recarga exige el perfil de la sesión en el lanzamiento", async () => {
  const modules = new Map<string, Component | Error>([["profile_tool", toolModule("profile_tool")]])
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "profile_tool",
    purpose: "A tool declared by the profile",
    source: moduleSource("profile"),
    inject: ["tools"],
  }, "profile")

  const first = await setup({ store, modules, profile: "dev", profileDigest: "7".repeat(64) })
  await first.ctx.fiber.dispose()

  // El perfil grabado manda al abrir, pero recargar exige el digest vigente del lanzamiento.
  const second = await reopen(
    { store, modules, profile: "other", profileDigest: "8".repeat(64) },
    first,
  )
  try {
    await assertRejects(
      () => (second.ctx.get("sessionStore") as SessionStore).reload("session-1"),
      HarnessError,
      "--profile dev",
    )
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("una sesión sin perfil no se recarga", async () => {
  const mounted = await setup({ store: new MemoryExtensionStoreFactory(), modules: new Map() })
  try {
    await assertRejects(
      () => (mounted.ctx.get("sessionStore") as SessionStore).reload("session-1"),
      HarnessError,
      "no profile",
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una sesión v4 no se recarga", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/legacy.jsonl",
    `${
      JSON.stringify({
        type: "session",
        v: 4,
        id: "legacy",
        createdAt: "2026-01-01T00:00:00.000Z",
        mode: "full",
      })
    }\n`,
  )
  const mounted = await mount(
    { store: new MemoryExtensionStoreFactory(), modules: new Map() },
    { fileSystem, sessionId: "legacy" },
  )
  try {
    await assertRejects(
      () => (mounted.ctx.get("sessionStore") as SessionStore).reload("legacy"),
      HarnessError,
      "predates",
    )
    // Abrir no reescribe la cabecera vieja.
    assertEquals((await fileSystem.readTextFile("sessions/legacy.jsonl"))?.includes('"v":4'), true)
  } finally {
    await mounted.ctx.fiber.dispose()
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
