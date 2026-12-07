/**
 * Pruebas del host de extensión de perfil (M16, D156) y del instalador de perfil (M14.6–M14.10).
 *
 * El importador falso es deliberado: el contrato de plataforma ya ejercita la escritura y la
 * importación reales con el store de cada runtime. Aquí se fija la lógica del host —índice,
 * versión por hash, validación del intent, tope y estado de las tools— y la del camino humano de
 * instalación (`installProfileArtifact`/`removeProfileArtifact`), sin ejecutar el código del
 * artefacto ni ampliar permisos del proceso.
 *
 * La autoextensión de sesión, su índice, sus tools, la generación y el snapshot se retiraron en
 * M16.1; no hay pruebas de lo que ya no existe.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context, type ModuleImporter } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ArtifactObject,
  type ArtifactStore,
  type ArtifactTree,
  artifactTreeHash,
  carrierComponent,
  type Closure,
  type CreateComponentInput,
  type DeploymentApproval,
  eventsComponent,
  extensionHostComponent,
  type Extensions,
  type ExtensionStore,
  type ExtensionStoreFactory,
  HARNESS_VERSION,
  HarnessError,
  type HarnessEvent,
  installProfileArtifact,
  jsonWireComponent,
  type Llm,
  llmProvider,
  type ManagedSession,
  modelsProvider,
  type ProfileArtifactDescriptor,
  profileExtensionHostComponent,
  readArtifactTree,
  readCreateInput,
  readExtensionIndex,
  readExtensionManifest,
  removeProfileArtifact,
  resolveProfilePlan,
  serializeClosure,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
  unverifiedReport,
} from "../mod.ts"
import { echoLlm, MemorySessionFileSystem, nextEvent, TEST_MODEL } from "./support/harness.ts"

// -------------------------------------------------------------------------------------------------
// Store en memoria (solo ámbito de perfil)
// -------------------------------------------------------------------------------------------------

class MemoryArtifactStore implements ArtifactStore {
  /** Árboles por raíz. */
  readonly trees = new Map<string, ArtifactTree>()
  /** Raíz → id, para que el importador falso resuelva el componente de la prueba. */
  readonly owners = new Map<string, string>()

  putTree(tree: ArtifactTree, hash: string): Promise<ArtifactObject> {
    const existing = this.trees.get(hash)
    if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(tree)) {
      return Promise.reject(new Error(`tree ${hash} already exists with another content`))
    }
    this.trees.set(hash, tree)
    return Promise.resolve({
      hash,
      path: `mem://objects/${hash}`,
      entryUrl: `mem://objects/${hash}/mod.js`,
    })
  }

  readTree(hash: string): Promise<ArtifactTree | undefined> {
    return Promise.resolve(this.trees.get(hash))
  }

  entryUrl(hash: string): string {
    return `mem://objects/${hash}/mod.js`
  }

  list(): Promise<readonly string[]> {
    return Promise.resolve([...this.trees.keys()])
  }

  removeTree(hash: string): Promise<void> {
    this.trees.delete(hash)
    return Promise.resolve()
  }
}

class MemoryExtensionStoreFactory implements ExtensionStoreFactory {
  readonly objects = new MemoryArtifactStore()
  /** Índice por nombre de perfil. */
  readonly indexes = new Map<string, string>()
  /** Cierre aprobado por perfil. */
  readonly closures = new Map<string, string>()
  /** Declaración por perfil. */
  readonly declarations = new Map<string, string>()
  /** Aprobaciones de perfil registradas (M14.6). */
  readonly approvals: DeploymentApproval[] = []
  /** Descriptores de publicación escritos (M14.8). */
  readonly descriptors: Array<{ readonly name: string; readonly descriptor: unknown }> = []
  /** Simula un store cuyo índice no se puede leer (permisos, disco). */
  failIndexRead = false

  forProfile(name: string): ExtensionStore {
    return new MemoryExtensionStore(this, name)
  }

  profiles(): Promise<readonly string[]> {
    const names = new Set([
      ...this.indexes.keys(),
      ...this.closures.keys(),
      ...this.declarations.keys(),
    ])
    return Promise.resolve([...names].sort())
  }

  recordProfileApproval(_name: string, approval: DeploymentApproval): Promise<void> {
    this.approvals.push(approval)
    return Promise.resolve()
  }

  writeProfileDescriptor(name: string, descriptor: ProfileArtifactDescriptor): Promise<void> {
    this.descriptors.push({ name, descriptor })
    return Promise.resolve()
  }

  index(profile: string): string | undefined {
    return this.indexes.get(profile)
  }

  /** Sustituye `mod.js` de un árbol para simular un archivo alterado. */
  tamper(hash: string, source: string): void {
    const tree = this.objects.trees.get(hash)
    if (tree === undefined) throw new Error(`no tree ${hash}`)
    this.objects.trees.set(hash, {
      files: tree.files.map((file) =>
        file.path === "mod.js" ? { path: file.path, content: source } : file
      ),
    })
  }
}

class MemoryExtensionStore implements ExtensionStore {
  readonly #factory: MemoryExtensionStoreFactory
  readonly #profile: string

  constructor(factory: MemoryExtensionStoreFactory, profile: string) {
    this.#factory = factory
    this.#profile = profile
  }

  readIndex(): Promise<string | undefined> {
    if (this.#factory.failIndexRead) {
      return Promise.reject(new Error("the index is unreadable"))
    }
    return Promise.resolve(this.#factory.indexes.get(this.#profile))
  }

  appendIndex(line: string): Promise<void> {
    const previous = this.#factory.indexes.get(this.#profile) ?? ""
    this.#factory.indexes.set(this.#profile, `${previous}${line}\n`)
    return Promise.resolve()
  }

  readClosure(): Promise<string | undefined> {
    return Promise.resolve(this.#factory.closures.get(this.#profile))
  }

  writeClosure(text: string): Promise<void> {
    this.#factory.closures.set(this.#profile, text)
    return Promise.resolve()
  }

  readDeclaration(): Promise<string | undefined> {
    return Promise.resolve(this.#factory.declarations.get(this.#profile))
  }

  writeDeclaration(text: string): Promise<void> {
    this.#factory.declarations.set(this.#profile, text)
    return Promise.resolve()
  }

  removeAll(): Promise<void> {
    this.#factory.indexes.delete(this.#profile)
    this.#factory.closures.delete(this.#profile)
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

/** Raíz del árbol de un módulo de una sola entrada. */
async function treeHashOf(source: string): Promise<string> {
  return await artifactTreeHash(
    readArtifactTree({ files: [{ path: "mod.js", content: source }] }),
  )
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

/** Componente que registra una tool. */
function toolModule(name: string): Component {
  return {
    inject: ["tools"] as Component["inject"],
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

/** Componente que lee un asset de su árbol por `ctx.artifact`. */
function artifactModule(name: string, key: string): Component {
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      const content = ctx.artifact(key)
      yield ctx.tools.register({
        name,
        description: `${name} tool`,
        execute: () => content,
      })
    },
  }
}

/** Componente que publica un servicio con una key arbitraria. */
function providerModule(key: string): Component {
  return {
    inject: [],
    provide: [key] as Component["provide"],
    apply: async function* (ctx) {
      yield ctx.provide(key, { key })
    },
  }
}

/** Importador que resuelve `mem://objects/<raíz>/mod.js` contra un mapa por id. */
function importerFor(
  modules: Map<string, Component | Error>,
  store: MemoryExtensionStoreFactory,
): ModuleImporter {
  return (url) => {
    const hash = /^mem:\/\/objects\/([^/]+)\//.exec(url)?.[1]
    const id = hash === undefined ? undefined : store.objects.owners.get(hash)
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
  readonly maxExtensions?: number
  /** Perfil que selecciona el lanzamiento; sin él la sesión monta el árbol base (D158). */
  readonly profile?: string
  /** Componentes montados **antes** del host (D118): proveedores que un artefacto puede inyectar. */
  readonly beforeHost?: readonly Component[]
  /** Plan del perfil (A2.2): con él el host monta el cierre y no lee el índice. */
  readonly plan?: Closure
}

interface Mounted {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly fileSystem: MemorySessionFileSystem
  /** Eventos publicados desde antes de montar la sesión (incluye los del host). */
  readonly events: readonly HarnessEvent[]
}

async function mount(
  options: SetupOptions,
  open?: {
    readonly fileSystem: MemorySessionFileSystem
    readonly sessionId: string
  },
): Promise<Mounted> {
  const sessionId = open?.sessionId ?? "session-1"
  const fileSystem = open?.fileSystem ?? new MemorySessionFileSystem()
  const ctx = Context.create()
  const llm = options.llm ?? echoLlm()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(llmProvider(llm)).await(),
    ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
      .await(),
    ctx.use(toolsProvider([])).await(),
  ])
  const composition: Component[] = [
    approvalComponent({ policy: () => "allow" }),
    ...(options.beforeHost ?? []),
    extensionHostComponent({
      store: options.store,
      importer: importerFor(options.modules, options.store),
      ...(options.maxExtensions === undefined ? {} : { maxExtensions: options.maxExtensions }),
    }),
    agentComponent(),
  ]
  // Se suscribe antes de montar la sesión: así la prueba ve lo que publica el montaje
  // (`extension.failed` con `<profile>`), que ocurre dentro de `create` u `open`.
  const events: HarnessEvent[] = []
  ctx.events.subscribe((event) => events.push(event))
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem,
    createId: () => sessionId,
    ...(options.profile === undefined ? {} : { profile: options.profile }),
    ...(options.plan === undefined ? {} : { plan: options.plan }),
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

function eventsOf(mounted: Mounted, type: HarnessEvent["type"]) {
  return mounted.events.filter((event) => event.type === type)
}

/**
 * Siembra un `install` en el índice del perfil sin pasar por el host.
 *
 * Es la forma de probar el montaje y la tolerancia del índice con un `intent` que el árbol puede o
 * no resolver; la instalación humana (`installProfileArtifact`) valida antes de escribir.
 */
async function seedInstall(
  store: MemoryExtensionStoreFactory,
  profile: string,
  record: {
    readonly id: string
    readonly purpose?: string
    readonly source: string
    readonly inject: readonly string[]
    readonly provide?: readonly string[]
    /** Assets del árbol; el artefacto los lee por `ctx.artifact`. */
    readonly files?: readonly { readonly path: string; readonly content: string }[]
    /** Dónde corre la fiber (M19); omitido es sesión. */
    readonly mount?: "session" | "profile" | "mode"
  },
): Promise<string> {
  // El fuente lleva el perfil y el id: dos artefactos de prueba con el mismo cuerpo tienen que
  // ser árboles distintos, o el store content-addressed los deduplica y el importador falso no
  // puede atribuir el módulo a cada uno.
  const source = `${record.source}// ${profile}/${record.id}\n`
  const tree = readArtifactTree({
    files: [{ path: "mod.js", content: source }, ...(record.files ?? [])],
  })
  const hash = await artifactTreeHash(tree)
  await store.objects.putTree(tree, hash)
  store.objects.owners.set(hash, record.id)
  await store.forProfile(profile).appendIndex(JSON.stringify({
    type: "install",
    id: record.id,
    purpose: record.purpose ?? `Purpose of ${record.id}`,
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    ...(record.mount === undefined ? {} : { mount: record.mount }),
    intent: { inject: record.inject, provide: record.provide ?? [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  }))
  return hash
}

// -------------------------------------------------------------------------------------------------
// Montaje desde el perfil
// -------------------------------------------------------------------------------------------------

Deno.test("el perfil monta su artefacto y la tool aparece en la sesión", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const listed = extensionsOf(mounted.session).list()
    assertEquals(listed.length, 1)
    assertEquals(listed[0]?.id, "line_count")
    assertEquals(listed[0]?.scope, "profile")
    assertEquals(listed[0]?.state, "active")
    assertEquals(listed[0]?.tools, ["line_count"])
    assertEquals(listed[0]?.errors, [])
    assert(mounted.session.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(await mounted.session.tools.execute("line_count", {}), "ran:line_count")
    // El perfil grabado en la cabecera es metadata informativa (v6, D158).
    assertEquals(mounted.session.profile, "dev")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin perfil seleccionado no se monta el índice", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    assert(!mounted.session.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(mounted.session.profile, undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un artefacto con un inject que no resuelve queda failed", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "dependent",
    source: moduleSource("v1"),
    inject: ["tools", "missing"],
  })
  const modules = new Map<string, Component | Error>([["dependent", toolModule("dependent")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const [info] = extensionsOf(mounted.session).list()
    assertEquals(info?.state, "failed")
    assertEquals(info?.unresolved, ["missing"])
    assert(info?.errors.some((error) => error.includes('does not publish "missing"')) === true)
    assert(!mounted.session.tools.list().some((tool) => tool.name === "dependent"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un artefacto alterado no se monta y se reporta failed", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  store.tamper(hash, "export const component = {}\n")
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const [info] = extensionsOf(mounted.session).list()
    assertEquals(info?.state, "failed")
    assert(info?.errors.some((error) => error.includes("does not match its root")) === true)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un artefacto sin módulo queda failed", async () => {
  const store = new MemoryExtensionStoreFactory()
  await store.forProfile("dev").appendIndex(JSON.stringify({
    type: "install",
    id: "line_count",
    purpose: "Count lines",
    hash: "0123456789abcdef",
    format: "source",
    link: "inline",
    scope: "profile",
    intent: { inject: ["tools"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  }))
  const mounted = await setup({
    store,
    modules: new Map([["line_count", toolModule("line_count")]]),
    profile: "dev",
  })
  try {
    const [info] = extensionsOf(mounted.session).list()
    assertEquals(info?.state, "failed")
    assert(info?.errors.some((error) => error.includes("is missing")) === true)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un fallo de importación deja el artefacto failed con la causa", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([
    ["line_count", new Error("the module threw on import")],
  ])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const [info] = extensionsOf(mounted.session).list()
    assertEquals(info?.state, "failed")
    assert(info?.errors.some((error) => error.includes("threw on import")) === true)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un índice ilegible no impide montar la sesión", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  store.failIndexRead = true
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    const failed = eventsOf(mounted, "extension.failed")
    assert(
      failed.some((event) =>
        event.type === "extension.failed" &&
        event.id === "<profile>" &&
        event.errors.some((error) => error.includes("unreadable"))
      ),
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un índice con líneas corruptas se salta lo inválido y monta lo válido", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const index = store.forProfile("dev")
  await index.appendIndex("{not json")
  await index.appendIndex('{"type":"unknown"}')
  await index.appendIndex('{"type":"install","id":"../escape"}')
  await index.appendIndex('{"type":"remove"}')
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const listed = extensionsOf(mounted.session).list()
    assertEquals(listed.map((info) => info.id), ["line_count"])
    const failed = eventsOf(mounted, "extension.failed")
    const errors = failed.flatMap((event) => event.type === "extension.failed" ? event.errors : [])
    assert(errors.some((error) => error.includes("not valid JSON")))
    assert(errors.some((error) => error.includes("unknown type")))
    assert(errors.some((error) => error.includes("malformed install record")))
    assert(errors.some((error) => error.includes("malformed remove record")))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una línea con scope session es malformada para el índice del perfil", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  // El ámbito `session` está reservado (M16): el índice del perfil no lo acepta.
  await store.forProfile("dev").appendIndex(JSON.stringify({
    type: "install",
    id: "legacy",
    purpose: "Legacy",
    hash,
    format: "source",
    link: "inline",
    scope: "session",
    intent: { inject: ["tools"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  }))
  const modules = new Map<string, Component | Error>([
    ["line_count", toolModule("line_count")],
    ["legacy", toolModule("legacy")],
  ])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list().map((info) => info.id), ["line_count"])
    const errors = eventsOf(mounted, "extension.failed").flatMap((event) =>
      event.type === "extension.failed" ? event.errors : []
    )
    assert(errors.some((error) => error.includes("malformed install record")))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("un remove del índice retira el artefacto del conjunto", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  await store.forProfile("dev").appendIndex(JSON.stringify({
    type: "remove",
    id: "line_count",
    createdAt: "2026-01-02T00:00:00.000Z",
  }))
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    assert(!mounted.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el tope de artefactos no monta el exceso y lo reporta", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", { id: "first", source: moduleSource("v1"), inject: ["tools"] })
  await seedInstall(store, "dev", { id: "second", source: moduleSource("v1"), inject: ["tools"] })
  const modules = new Map<string, Component | Error>([
    ["first", toolModule("first")],
    ["second", toolModule("second")],
  ])
  const mounted = await setup({ store, modules, profile: "dev", maxExtensions: 1 })
  try {
    assertEquals(extensionsOf(mounted.session).list().map((info) => info.id), ["first"])
    const errors = eventsOf(mounted, "extension.failed").flatMap((event) =>
      event.type === "extension.failed" ? event.errors : []
    )
    assert(errors.some((error) => error.includes("more than 1 extensions")))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("ctx.artifact lee el árbol del artefacto y falla cerrado si la clave no existe", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "logo",
    source: moduleSource("v1"),
    inject: ["tools"],
    files: [{ path: "assets/logo.svg", content: "<svg/>\n" }],
  })
  const mounted = await setup({
    store,
    modules: new Map([["logo", artifactModule("logo", "assets/logo.svg")]]),
    profile: "dev",
  })
  try {
    assertEquals(await mounted.session.tools.execute("logo", {}), "<svg/>\n")
  } finally {
    await mounted.ctx.fiber.dispose()
  }

  const missingStore = new MemoryExtensionStoreFactory()
  await seedInstall(missingStore, "dev", {
    id: "missing",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const failed = await setup({
    store: missingStore,
    modules: new Map([["missing", artifactModule("missing", "assets/nope.svg")]]),
    profile: "dev",
  })
  try {
    const [info] = extensionsOf(failed.session).list()
    assertEquals(info?.state, "failed")
    assert(info?.errors.some((error) => error.includes("assets/nope.svg")) === true)
  } finally {
    await failed.ctx.fiber.dispose()
  }
})

Deno.test("el host de sesión monta el cierre aprobado y no lee el índice", async () => {
  const store = new MemoryExtensionStoreFactory()
  const first = await seedInstall(store, "dev", {
    id: "in_plan",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  await seedInstall(store, "dev", {
    id: "not_in_plan",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const plan = await resolveProfilePlan({
    plugins: [{ id: "capabilities" }, { id: "in_plan", hash: first }],
    index: readExtensionIndex(store.index("dev")!).entries,
    available: { session: ["tools"], profile: [], mode: [] },
  })
  store.closures.set("dev", serializeClosure(plan))
  const mounted = await setup({
    store,
    modules: new Map([
      ["in_plan", toolModule("in_plan")],
      ["not_in_plan", toolModule("not_in_plan")],
    ]),
    profile: "dev",
    plan,
  })
  try {
    assertEquals(extensionsOf(mounted.session).list().map((info) => info.id), ["in_plan"])
    assert(mounted.session.tools.list().some((tool) => tool.name === "in_plan"))
    assert(!mounted.session.tools.list().some((tool) => tool.name === "not_in_plan"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la sesión registra el plan con el que se abrió, detrás de la cabecera", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const plan = await resolveProfilePlan({
    plugins: [{ id: "capabilities" }, { id: "line_count", hash }],
    index: readExtensionIndex(store.index("dev")!).entries,
    available: { session: ["tools"], profile: [], mode: [] },
  })
  store.closures.set("dev", serializeClosure(plan))
  const mounted = await setup({
    store,
    modules: new Map([["line_count", toolModule("line_count")]]),
    profile: "dev",
    plan,
  })
  try {
    const text = await mounted.fileSystem.readTextFile("sessions/session-1.jsonl")
    assert(text !== undefined)
    const lines = text.trim().split("\n").map((line) => JSON.parse(line))
    assertEquals(lines[0]?.type, "session")
    assertEquals(lines[1]?.type, "plan")
    assertEquals(lines[1]?.fingerprint, plan.fingerprint)
    // El plan es auditoría, no transcript: `entries()` no lo expone.
    assert(mounted.session.entries().every((entry) => !("plan" in entry)))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el host de sesión falla cerrado si el cierre no está aprobado o no coincide", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const plan = await resolveProfilePlan({
    plugins: [{ id: "capabilities" }, { id: "line_count", hash }],
    index: readExtensionIndex(store.index("dev")!).entries,
    available: { session: ["tools"], profile: [], mode: [] },
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])

  const missing = await setup({ store, modules, profile: "dev", plan })
  try {
    assertEquals(extensionsOf(missing.session).list(), [])
    const errors = eventsOf(missing, "extension.failed").flatMap((event) =>
      event.type === "extension.failed" ? event.errors : []
    )
    assert(errors.some((error) => error.includes("no approved closure")))
  } finally {
    await missing.ctx.fiber.dispose()
  }

  store.closures.set(
    "dev",
    serializeClosure(plan).replace(plan.fingerprint, "0".repeat(64)),
  )
  const modified = await setup({ store, modules, profile: "dev", plan })
  try {
    assertEquals(extensionsOf(modified.session).list(), [])
    const errors = eventsOf(modified, "extension.failed").flatMap((event) =>
      event.type === "extension.failed" ? event.errors : []
    )
    assert(errors.some((error) => error.includes("does not match the resolved plan")))
    // La sesión arranca: el fallo es del montaje, no del proceso.
    assertEquals(modified.session.tools.list().some((tool) => tool.name === "line_count"), false)
  } finally {
    await modified.ctx.fiber.dispose()
  }
})

Deno.test("un proveedor del perfil satisface la dependencia de otro artefacto", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "provider",
    source: moduleSource("v1"),
    inject: [],
    provide: ["kv"],
  })
  await seedInstall(store, "dev", {
    id: "dependent",
    source: moduleSource("v1"),
    inject: ["tools", "kv"],
  })
  const modules = new Map<string, Component | Error>([
    ["provider", providerModule("kv")],
    ["dependent", toolModule("dependent")],
  ])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const listed = extensionsOf(mounted.session).list()
    assertEquals(listed.map((info) => info.id), ["dependent", "provider"])
    assertEquals(
      listed.every((info) => info.state === "active"),
      true,
      JSON.stringify(
        listed.map((i) => ({ id: i.id, state: i.state, tools: i.tools, errors: i.errors })),
      ),
    )
    assert(
      mounted.session.tools.list().some((tool) => tool.name === "dependent"),
      JSON.stringify(
        listed.map((i) => ({ id: i.id, state: i.state, tools: i.tools, errors: i.errors })),
      ),
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("dos perfiles no comparten el conjunto declarado", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  await seedInstall(store, "other", {
    id: "other_tool",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([
    ["line_count", toolModule("line_count")],
    ["other_tool", toolModule("other_tool")],
  ])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list().map((info) => info.id), ["line_count"])
    assert(!mounted.session.tools.list().some((tool) => tool.name === "other_tool"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el servicio de extensiones es de solo lectura", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({
    store,
    modules: new Map(),
    profile: "dev",
  })
  try {
    const service = extensionsOf(mounted.session) as unknown as Record<string, unknown>
    assertEquals("install" in service, false)
    assertEquals("remove" in service, false)
    assertEquals(typeof service.list, "function")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin raíz de perfiles la sesión arranca sin artefactos y lo reporta", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.forProfile = () => {
    throw new TypeError("The extension store has no profiles root")
  }
  const mounted = await setup({ store, modules: new Map(), profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    const errors = eventsOf(mounted, "extension.failed").flatMap((event) =>
      event.type === "extension.failed" ? event.errors : []
    )
    assert(errors.some((error) => error.includes("has no profiles root")))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Reapertura y recarga
// -------------------------------------------------------------------------------------------------

Deno.test("reabrir la sesión vuelve a montar el índice vigente", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const first = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(first.session).list().length, 1)
  } finally {
    await first.ctx.fiber.dispose()
  }
  // El índice cambia sin pasar por la sesión: reabrir monta el conjunto vigente, no una copia.
  await store.forProfile("dev").appendIndex(JSON.stringify({
    type: "remove",
    id: "line_count",
    createdAt: "2026-01-02T00:00:00.000Z",
  }))
  const second = await reopen({ store, modules, profile: "dev" }, first)
  try {
    assertEquals(extensionsOf(second.session).list(), [])
    assert(!second.session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

Deno.test("recargar la sesión remonta contra el índice del perfil", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    const reloaded = nextEvent(mounted.ctx, "session.reloaded")
    await store.forProfile("dev").appendIndex(JSON.stringify({
      type: "remove",
      id: "line_count",
      createdAt: "2026-01-02T00:00:00.000Z",
    }))
    const session = await mounted.ctx.sessionStore.reload(mounted.session.id)
    const event = await reloaded
    // Sin generación (D158): el evento solo confirma qué sesión se remontó.
    assertEquals(event, { type: "session.reloaded", sessionId: mounted.session.id })
    assertEquals(session.service("extensions")?.list(), [])
    assert(!session.tools.list().some((tool) => tool.name === "line_count"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una sesión sin perfil no se recarga", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await setup({ store, modules: new Map() })
  try {
    const error = await assertRejects(
      () => mounted.ctx.sessionStore.reload(mounted.session.id),
      HarnessError,
    )
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("no profile"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("recargar exige un lanzamiento con perfil", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
  const modules = new Map<string, Component | Error>([["line_count", toolModule("line_count")]])
  const first = await setup({ store, modules, profile: "dev" })
  const id = first.session.id
  await first.ctx.fiber.dispose()
  const second = await reopen({ store, modules }, first, id)
  try {
    const error = await assertRejects(() => second.ctx.sessionStore.reload(id), HarnessError)
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("requires a launch with --profile"))
  } finally {
    await second.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Agente: la tool del perfil existe desde el primer turno
// -------------------------------------------------------------------------------------------------

Deno.test("el agente ve la tool del perfil en el primer turno y la usa", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "line_count",
    source: moduleSource("v1"),
    inject: ["tools"],
  })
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
          toolCalls: [{ id: "call-1", name: "line_count", input: {} }],
        })
      }
      return Promise.resolve({ content: "hecho" })
    },
  }
  const mounted = await setup({ store, modules, profile: "dev", llm })
  try {
    assertEquals(await mounted.session.agent.run("cuenta las líneas"), "hecho")
    assertEquals(seen[0]?.includes("line_count"), true)
    const toolMessages = mounted.session.session.messages().filter((m) => m.role === "tool")
    assert(toolMessages.some((message) => message.name === "line_count"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Instalador de perfil (camino humano/CI)
// -------------------------------------------------------------------------------------------------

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
  assertEquals(result.hash, await treeHashOf(moduleSource("profile")))
  const line = store.index("dev")?.trim()
  assert(line !== undefined)
  assertEquals(JSON.parse(line), {
    type: "install",
    id: "profile_tool",
    purpose: "Purpose of profile_tool",
    hash: result.hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject: ["tools"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
  assertEquals(store.approvals, [{
    id: "profile_tool",
    hash: result.hash,
    profile: "dev",
    scope: "profile",
    mount: "session",
    format: "source",
    link: "inline",
    capabilities: unverifiedReport(),
    privilege: "session",
    at: "2026-01-01T00:00:00.000Z",
  }])
})

Deno.test("el instalador declara el artefacto en el perfil y retirarlo lo quita", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const installed = await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile"),
  })
  const declared = JSON.parse(store.declarations.get("dev")!)
  assertEquals(declared.plugins, [
    { id: "capabilities" },
    { id: "profile_tool", hash: installed.hash },
  ])

  await removeProfileArtifact({ store, profile: "dev", id: "profile_tool" })
  assertEquals(JSON.parse(store.declarations.get("dev")!).plugins, [{ id: "capabilities" }])
})

Deno.test("el instalador informa si escribió la declaración (C4)", async () => {
  const store = new MemoryExtensionStoreFactory()
  // Sin declaración el artefacto queda instalado y no declarado: inerte.
  const inert = await installProfileArtifact({
    store,
    profile: "dev",
    input: input("inert_tool", "profile"),
  })
  assertEquals(inert.declared, false)

  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const declared = await installProfileArtifact({
    store,
    profile: "dev",
    input: input("declared_tool", "profile"),
  })
  assertEquals(declared.declared, true)
})

Deno.test("el instalador escribe el descriptor validado", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await treeHashOf(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    link: "inline",
    harness: ">=0.1.0 <0.2.0",
    treeHash: hash,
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
  const hash = await treeHashOf(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "bundle",
    link: "inline",
    harness: ">=0.1.0 <0.2.0",
    treeHash: hash,
    builtWith: "esbuild 0.25",
    provenance: { kind: "built", inputs: ["src/index.ts"] },
  }
  await installProfileArtifact({
    store,
    profile: "dev",
    input: input("profile_tool", "profile", { format: "bundle" }),
    descriptor,
  })
  assertEquals(store.descriptors, [{ name: "dev", descriptor }])
})

Deno.test("un bundle exige builtWith y procedencia construida", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await treeHashOf(moduleSource("profile"))
  const base: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "bundle",
    link: "inline",
    harness: ">=0.1.0 <0.2.0",
    treeHash: hash,
    builtWith: "esbuild 0.25",
    provenance: { kind: "built", inputs: ["src/index.ts"] },
  }
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile", { format: "bundle" }),
      descriptor: { ...base, provenance: { kind: "authored" } },
    })
  )
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile", { format: "bundle" }),
      descriptor: { ...base, builtWith: undefined },
    })
  )
  await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile", { format: "bundle" }),
      descriptor: { ...base, format: "source" },
    })
  )
  assertEquals(store.descriptors, [])
})

Deno.test("el instalador rechaza un descriptor que no coincide con el contenido", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await treeHashOf(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    link: "inline",
    harness: ">=0.1.0 <0.2.0",
    treeHash: hash,
    provenance: { kind: "authored" },
  }
  const error = await assertRejects(() =>
    installProfileArtifact({
      store,
      profile: "dev",
      input: input("profile_tool", "profile"),
      descriptor: { ...descriptor, treeHash: "0".repeat(16) },
    })
  )
  assertEquals(error instanceof HarnessError, true)
  assertEquals(store.objects.trees.size, 0)
  assertEquals(store.indexes.size, 0)
  assertEquals(store.approvals, [])
  assertEquals(store.descriptors, [])
})

Deno.test("el instalador rechaza un rango de harness incompatible", async () => {
  const store = new MemoryExtensionStoreFactory()
  const hash = await treeHashOf(moduleSource("profile"))
  const descriptor: ProfileArtifactDescriptor = {
    id: "profile_tool",
    version: "1.0.0",
    format: "source",
    link: "inline",
    harness: ">=9.0.0",
    treeHash: hash,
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
  assertEquals(store.objects.trees.size, 0)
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
  const lines = store.index("dev")!.trim().split("\n")
  assertEquals(lines.length, 2)
  assertEquals(JSON.parse(lines[1]!), {
    type: "remove",
    id: "profile_tool",
    createdAt: "2026-01-02T00:00:00.000Z",
  })
  // La retirada es una declaración; el árbol sigue para quien lo tenga declarado.
  assertEquals(store.objects.trees.size, 1)

  const modules = new Map<string, Component | Error>([["profile_tool", toolModule("profile_tool")]])
  const mounted = await setup({ store, modules, profile: "dev" })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("retirar un artefacto con un id inválido no escribe", async () => {
  const store = new MemoryExtensionStoreFactory()
  await assertRejects(() => removeProfileArtifact({ store, profile: "dev", id: "Not valid" }))
  assertEquals(store.index("dev"), undefined)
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
  assertEquals(store.objects.trees.size, 0)
  assertEquals(store.indexes.size, 0)
  assertEquals(store.approvals, [])
})

// -------------------------------------------------------------------------------------------------
// Validación de la fuente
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
// Superficie del perfil (M19, D182)
// -------------------------------------------------------------------------------------------------

/** Módulo de superficie: registra una ruta en el carrier del proceso. */
const SURFACE_SOURCE =
  "export const component = { inject: ['http'], provide: [], apply: async function* (ctx) { yield ctx.http.register({ method: 'GET', path: '/surface/hello', access: 'public', handler: () => new Response('hola') }) } }\n"

const EMPTY_SOURCE =
  "export const component = { inject: [], provide: [], apply: async function* () {} }\n"

function surfaceModule(): Component {
  return {
    inject: ["http"] as Component["inject"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.http.register({
        method: "GET",
        path: "/surface/hello",
        access: "public",
        handler: () => Promise.resolve(new Response("hola")),
      })
    },
  }
}

Deno.test("el manifiesto lee mount y por defecto es session", () => {
  const base = {
    id: "surface",
    purpose: "Surface",
    format: "source" as const,
    scope: "profile" as const,
    entry: EMPTY_SOURCE,
  }
  assertEquals(readExtensionManifest(base).mount, "session")
  assertEquals(readExtensionManifest({ ...base, mount: "profile" }).mount, "profile")
  assertThrows(() => readExtensionManifest({ ...base, mount: "host" }), HarnessError)
})

Deno.test("el índice lee mount y una línea sin él es de sesión", () => {
  const line = (mount?: string): string =>
    JSON.stringify({
      type: "install",
      id: "surface",
      purpose: "Surface",
      hash: "0123456789abcdef",
      format: "source",
      link: "inline",
      scope: "profile",
      ...(mount === undefined ? {} : { mount }),
      intent: { inject: [], provide: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
    })
  assertEquals(readExtensionIndex(line()).entries[0]?.mount, "session")
  assertEquals(readExtensionIndex(line("profile")).entries[0]?.mount, "profile")
  const unknown = readExtensionIndex(line("host"))
  assertEquals(unknown.entries, [])
  assert(unknown.errors.length > 0)
})

Deno.test("instalar con mount profile lo persiste en el índice y la aprobación", async () => {
  const store = new MemoryExtensionStoreFactory()
  const result = await installProfileArtifact({
    store,
    profile: "dev",
    input: { ...input("surface"), inject: ["http"], mount: "profile", source: SURFACE_SOURCE },
  })
  assertEquals(result.mount, "profile")
  const record = JSON.parse(store.index("dev")?.trim() ?? "{}") as Record<string, unknown>
  assertEquals(record.mount, "profile")
  assertEquals(store.approvals[0]?.mount, "profile")
})

Deno.test("el host de sesión no monta los artefactos de superficie", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "surface",
    source: SURFACE_SOURCE,
    inject: ["http"],
    mount: "profile",
  })
  const mounted = await mount({
    store,
    profile: "dev",
    modules: new Map<string, Component | Error>([["surface", surfaceModule()]]),
  })
  try {
    assertEquals(extensionsOf(mounted.session).list(), [])
    assertEquals(eventsOf(mounted, "extension.installed"), [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el host de superficie monta el artefacto y su ruta responde", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "surface",
    source: SURFACE_SOURCE,
    inject: ["http"],
    mount: "profile",
  })
  const ctx = Context.create()
  try {
    await ctx.use(eventsComponent()).await()
    await ctx.use(jsonWireComponent()).await()
    await ctx.use(carrierComponent({ serve: null })).await()
    const lines: string[] = []
    await ctx.use(profileExtensionHostComponent({
      store,
      profile: "dev",
      importer: importerFor(
        new Map<string, Component | Error>([["surface", surfaceModule()]]),
        store,
      ),
      logger: (line) => lines.push(line),
    })).await()
    const response = await ctx.http.read(new Request("http://harness.test/surface/hello"))
    assertEquals(response.status, 200)
    assertEquals(await response.text(), "hola")
    assert(lines.some((line) => line.includes('mounted "surface"')))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el host de superficie reporta un inject que el proceso no publica", async () => {
  const store = new MemoryExtensionStoreFactory()
  await seedInstall(store, "dev", {
    id: "surface",
    source: SURFACE_SOURCE,
    inject: ["http"],
    mount: "profile",
  })
  const ctx = Context.create()
  try {
    await ctx.use(eventsComponent()).await()
    await ctx.use(jsonWireComponent()).await()
    const lines: string[] = []
    await ctx.use(profileExtensionHostComponent({
      store,
      profile: "dev",
      importer: importerFor(
        new Map<string, Component | Error>([["surface", surfaceModule()]]),
        store,
      ),
      logger: (line) => lines.push(line),
    })).await()
    assert(lines.some((line) => line.includes('does not publish "http"')))
  } finally {
    await ctx.fiber.dispose()
  }
})
