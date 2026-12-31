/**
 * Pruebas del contrato de despliegue de extensiones (M16.2, D157).
 *
 * Cubren las tres piezas nuevas: el manifiesto como dato inerte que se valida y se rechaza con
 * código estable, la aprobación atada a `(perfil, id@hash)` con su tarjeta, y las tools
 * `install_extension`/`remove_extension`/`list_extensions` con su rastro `extension.deployed` en el
 * log de la sesión.
 *
 * El importador es falso, como en las pruebas del host: el contrato de plataforma ya ejercita la
 * escritura y la importación reales de cada runtime.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { type Component, Context, type ModuleImporter } from "../src/contracts.ts"
import {
  agentComponent,
  analyzeSource,
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalService,
  type ArtifactObject,
  type ArtifactStore,
  type ArtifactTree,
  artifactTreeHash,
  authoringTools,
  type Closure,
  type DeploymentApproval,
  eventsComponent,
  extensionHostComponent,
  type ExtensionMount,
  type ExtensionStore,
  type ExtensionStoreFactory,
  HarnessError,
  type HarnessEvent,
  installExtensionTool,
  listExtensionsTool,
  type Llm,
  llmProvider,
  type ManagedSession,
  modelsProvider,
  type ProfileArtifactDescriptor,
  readArtifactTree,
  readExtensionManifest,
  removeExtensionTool,
  runManagerComponent,
  sessionStoreComponent,
  STATIC_BUILDER,
  staticBuilder,
  staticModels,
  toolsProvider,
  unverifiedReport,
} from "../mod.ts"
import {
  echoLlm,
  MemorySessionFileSystem,
  nextEvent,
  TEST_MODEL,
  withTimeout,
} from "./support/harness.ts"

// -------------------------------------------------------------------------------------------------
// Store en memoria y utilidades
// -------------------------------------------------------------------------------------------------

class MemoryArtifactStore implements ArtifactStore {
  /** Árboles por raíz. */
  readonly trees = new Map<string, ArtifactTree>()
  /** Raíz → id, para que el importador falso resuelva el componente de la prueba. */
  readonly owners = new Map<string, string>()

  putTree(tree: ArtifactTree, hash: string): Promise<ArtifactObject> {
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
  /** Aprobaciones durables registradas. */
  readonly approvals: DeploymentApproval[] = []
  /** Descriptores escritos. */
  readonly descriptors: ProfileArtifactDescriptor[] = []
  /** Simula un store que no puede leer la declaración: la comprobación del plan debe propagarlo. */
  failDeclarationRead = false

  forProfile(name: string): ExtensionStore {
    return new MemoryExtensionStore(this, name)
  }

  profiles(): Promise<readonly string[]> {
    return Promise.resolve([...new Set([...this.indexes.keys(), ...this.closures.keys()])].sort())
  }

  recordProfileApproval(name: string, approval: DeploymentApproval): Promise<void> {
    this.approvals.push({ ...approval, profile: name })
    return Promise.resolve()
  }

  writeProfileDescriptor(_name: string, descriptor: ProfileArtifactDescriptor): Promise<void> {
    this.descriptors.push(descriptor)
    return Promise.resolve()
  }

  index(profile: string): string {
    return this.indexes.get(profile) ?? ""
  }

  recordLines(profile: string): readonly Record<string, unknown>[] {
    const text = this.index(profile).trim()
    return text.length === 0 ? [] : text.split("\n").map((line) => JSON.parse(line))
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
    const text = this.#factory.indexes.get(this.#profile)
    return Promise.resolve(text === undefined || text.length === 0 ? undefined : text)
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
    if (this.#factory.failDeclarationRead) {
      return Promise.reject(new Error("the profile store is unavailable"))
    }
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

/** Importador que resuelve `mem://objects/<raíz>/mod.js` contra un mapa por id. */
function importerFor(
  modules: Map<string, Component>,
  store: MemoryExtensionStoreFactory,
): ModuleImporter {
  return (url) => {
    const hash = /^mem:\/\/objects\/([^/]+)\//.exec(url)?.[1]
    const id = hash === undefined ? undefined : store.objects.owners.get(hash)
    // Con un solo módulo en el mapa, la prueba no necesita registrar el dueño de cada raíz.
    const fallback = modules.size === 1 ? [...modules.keys()][0] : undefined
    const entry = modules.get(id ?? fallback ?? "")
    if (entry === undefined) return Promise.reject(new Error(`no module registered for ${url}`))
    return Promise.resolve({ component: entry })
  }
}

/** Componente que registra una tool: es lo que un artefacto montado publica. */
function toolModule(name: string): Component {
  return {
    inject: ["tools"],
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

const SOURCE =
  "export const component = { inject: [], provide: [], apply: async function* () {} }\n"

/** Raíz del árbol de un módulo de una sola entrada. */
async function treeHashOf(source: string): Promise<string> {
  return await artifactTreeHash(
    readArtifactTree({ files: [{ path: "mod.js", content: source }] }),
  )
}

/** Manifiesto mínimo válido de un fuente. */
function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "line_count",
    purpose: "Cuenta líneas del workspace",
    format: "source",
    scope: "profile",
    entry: SOURCE,
    provides: [],
    consumes: [],
    effects: [],
    ...overrides,
  }
}

// -------------------------------------------------------------------------------------------------
// Montaje de una sesión con las tools de despliegue
// -------------------------------------------------------------------------------------------------

interface MountOptions {
  readonly store: MemoryExtensionStoreFactory
  readonly modules?: Map<string, Component>
  readonly profile?: string
  readonly llm?: Llm
  readonly policy?: ApprovalPolicy
  readonly maxExtensions?: number
  /** Monta el plugin de autoría, como hace el Creator (M16.4). */
  readonly authoring?: boolean
  /** Plan del proceso para el host y para la tarjeta (A2.2/B.3). */
  readonly plan?: Closure
  /** Claves base del plan, para la tarjeta aunque el host no monte plan. */
  readonly planAvailable?: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
}

interface Mounted {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly fileSystem: MemorySessionFileSystem
}

async function mount(options: MountOptions, reuse?: Mounted): Promise<Mounted> {
  const fileSystem = reuse?.fileSystem ?? new MemorySessionFileSystem()
  const ctx = Context.create()
  const llm = options.llm ?? echoLlm()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(llmProvider(llm)).await(),
    ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
      .await(),
    ctx.use(toolsProvider([])).await(),
    ctx.use(runManagerComponent()).await(),
  ])
  const composition: Component[] = [
    // Sin política explícita la capacidad pregunta por plazo: las pruebas de flujo esperan que la
    // tarjeta se resuelva sin interacción, y las que la niegan pasan su propia política.
    approvalComponent({ policy: options.policy ?? (() => "allow") }),
    extensionHostComponent({
      store: options.store,
      importer: importerFor(options.modules ?? new Map(), options.store),
    }),
    installExtensionTool({
      store: options.store,
      ...(options.maxExtensions === undefined ? {} : { maxExtensions: options.maxExtensions }),
    }),
    removeExtensionTool({ store: options.store }),
    ...(options.authoring === true ? [authoringTools({ builder: staticBuilder })] : []),
    listExtensionsTool(),
    agentComponent(),
  ]
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem,
    createId: () => "session-1",
    ...(options.profile === undefined ? {} : { profile: options.profile }),
    ...(options.plan === undefined ? {} : { plan: options.plan }),
    ...(options.planAvailable === undefined ? {} : { planAvailable: options.planAvailable }),
    composition,
  })).await()
  const session = reuse === undefined
    ? await ctx.sessionStore.create()
    : await ctx.sessionStore.open("session-1")
  if (!session) throw new Error("the session was not restored")
  return { ctx, session, fileSystem }
}

/** Servicio de aprobación de la sesión montada. */
function approvalOf(mounted: Mounted): ApprovalService {
  const service = mounted.session.service("approval")
  assert(service !== undefined, "la sesión no publica 'approval'")
  return service
}

/** Registros del `.jsonl` de la sesión. */
function recordsOf(mounted: Mounted): readonly Record<string, unknown>[] {
  const text = mounted.fileSystem.text("sessions/session-1.jsonl")
  if (text === undefined) return []
  return text.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

/** Resúmenes de las aprobaciones que llegaron al cliente, en orden. */
function requestedSummaries(events: readonly HarnessEvent[]): readonly string[] {
  return events.flatMap((event) =>
    event.type === "approval.requested" ? [event.request.summary] : []
  )
}

// -------------------------------------------------------------------------------------------------
// Manifiesto
// -------------------------------------------------------------------------------------------------

Deno.test("el manifiesto acepta un fuente y deja unverified lo no declarado", () => {
  const read = readExtensionManifest(manifest())
  assertEquals(read.id, "line_count")
  assertEquals(read.format, "source")
  assertEquals(read.scope, "profile")
  assertEquals(read.capabilities, unverifiedReport())
  assertEquals(read.provenance, { kind: "authored" })
  assertEquals(read.version, undefined)
  assertEquals(read.builtWith, undefined)
})

Deno.test("el manifiesto rechaza format package con su código", () => {
  const error = assertThrowsHarness(() => readExtensionManifest(manifest({ format: "package" })))
  assertEquals(error.code, "unsupported_format")
  assert(error.message.includes("D223"))
})

Deno.test("el manifiesto rechaza scope session con su código", () => {
  const error = assertThrowsHarness(() => readExtensionManifest(manifest({ scope: "session" })))
  assertEquals(error.code, "unsupported_scope")
  assert(error.message.includes("profile deployment"))
})

Deno.test("un bundle exige builtWith y procedencia built", () => {
  const bundle = { format: "bundle", builtWith: "esbuild@0.25.0" }
  const error = assertThrowsHarness(() => readExtensionManifest(manifest(bundle)))
  assert(error.message.includes("requires provenance"))

  const withoutBuilder = assertThrowsHarness(() =>
    readExtensionManifest(manifest({
      format: "bundle",
      provenance: { kind: "built", inputs: ["src/mod.ts"] },
    }))
  )
  assert(withoutBuilder.message.includes("requires builtWith"))

  const read = readExtensionManifest(manifest({
    ...bundle,
    provenance: { kind: "built", inputs: ["src/mod.ts"] },
    sourceHash: "0123456789abcdef",
  }))
  assertEquals(read.format, "bundle")
  assertEquals(read.builtWith, "esbuild@0.25.0")
  assertEquals(read.sourceHash, "0123456789abcdef")
})

Deno.test("un fuente con procedencia built se rechaza", () => {
  const error = assertThrowsHarness(() =>
    readExtensionManifest(manifest({
      builtWith: "esbuild@0.25.0",
      provenance: { kind: "built", inputs: ["src/mod.ts"] },
    }))
  )
  assert(error.message.includes('cannot declare provenance "built"'))
})

Deno.test("el manifiesto aplica el lint de portabilidad al entry", () => {
  const error = assertThrowsHarness(() =>
    readExtensionManifest(manifest({ entry: "const m = await import('node:fs')\n" }))
  )
  assert(error.message.includes("not portable"))
  assertEquals(error.code, "invalid_input")
})

Deno.test("el manifiesto valida keys y efectos", () => {
  assertThrowsHarness(() =>
    readExtensionManifest(manifest({ provides: ["tools"], consumes: ["tools"] }))
  )
  assertThrowsHarness(() => readExtensionManifest(manifest({ effects: [""] })))
  assertThrowsHarness(() => readExtensionManifest(manifest({ provides: ["not a key"] })))
})

Deno.test("las capacidades declaradas llevan uno de los tres estados", () => {
  const capabilities = {
    network: { value: "direct", state: "declared" },
    timers: { value: true, state: "declared" },
    fs: { value: false, state: "unverified" },
    shell: { value: false, state: "unverified" },
    hooks: { value: ["tools.pre_execute"], state: "declared" },
    globals: { value: [], state: "unverified" },
  }
  const read = readExtensionManifest(manifest({ capabilities }))
  assertEquals(read.capabilities.network, { value: "direct", state: "declared" })

  const error = assertThrowsHarness(() =>
    readExtensionManifest(manifest({
      capabilities: { ...capabilities, network: { value: "direct", state: "observed" } },
    }))
  )
  assert(error.message.includes("state must be verified, declared or unverified"))
})

// -------------------------------------------------------------------------------------------------
// Tools de despliegue
// -------------------------------------------------------------------------------------------------

Deno.test("install_extension escribe artefacto, índice, aprobación y rastro", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    const result = await mounted.session.tools.execute("install_extension", manifest()) as {
      readonly id: string
      readonly hash: string
      readonly profile: string
      readonly activeInSession: boolean
    }
    const hash = await treeHashOf(SOURCE)
    assertEquals(result.id, "line_count")
    assertEquals(result.hash, hash)
    assertEquals(result.profile, "dev")
    assertEquals(result.activeInSession, true)

    // El artefacto quedó escrito en el store global con la raíz de su árbol.
    assertEquals(
      store.objects.trees.get(hash)?.files.find((file) => file.path === "mod.js")?.content,
      SOURCE,
    )
    // El índice declara el intent con los nombres del contrato de Stroma.
    assertEquals(store.recordLines("dev"), [{
      type: "install",
      id: "line_count",
      purpose: "Cuenta líneas del workspace",
      hash,
      format: "source",
      link: "inline",
      scope: "profile",
      mount: "session",
      intent: { inject: [], provide: [] },
      createdAt: store.approvals[0]?.at,
    }])
    // La aprobación durable se ata a (perfil, id, hash) y guarda el informe mostrado.
    assertEquals(store.approvals.length, 1)
    assertEquals(store.approvals[0]?.profile, "dev")
    assertEquals(store.approvals[0]?.hash, hash)
    // El informe guardado es el que el escaneo observó: ausencia de red y de fs, verificada.
    assertEquals(store.approvals[0]?.capabilities, analyzeSource(SOURCE))
    // El rastro va al log como auditoría, no como mensaje.
    const deployment = recordsOf(mounted).find((record) => record.type === "extension.deploy")
    assertEquals(deployment?.deployment, {
      action: "install",
      id: "line_count",
      hash,
      profile: "dev",
      at: store.approvals[0]?.at,
    })
    assertEquals(
      mounted.session.entries().some((entry) => entry.extensionDeploy !== undefined),
      true,
    )
    assertEquals(mounted.session.session.messages(), [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la tarjeta de instalación ata id@hash y nombra el perfil", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const card = await tool.approval(manifest({ consumes: ["tools"] }))
    assert(card !== undefined)
    const hash = await treeHashOf(SOURCE)
    assertEquals(card.kind, "extension.install")
    assertEquals(card.artifact, { id: "line_count", hash, scope: "profile" })
    assert(card.summary.includes('profile "dev"'))
    const details = card.details as Record<string, unknown>
    assertEquals(details.artifact, `line_count@${hash}`)
    assertEquals(details.profile, "dev")
    // La tarjeta muestra lo que el escaneo observó, no solo lo que el autor declaró.
    assertEquals(details.capabilities, analyzeSource(SOURCE))
    assert(String(details.effect).includes("live sessions do not change"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la tarjeta de instalación muestra el plan, su diff y el privilegio (B.3)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: [], mode: [] },
  })
  try {
    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const input = manifest({ consumes: ["tools"] })
    const card = await tool.approval(input)
    assert(card !== undefined)
    const details = card.details as Record<string, unknown>
    const plan = details.plan as Record<string, unknown>
    assert(typeof plan.fingerprint === "string")
    assertEquals(details.privilege, "session")
    assertEquals((details.diff as Record<string, unknown>).added, ["line_count"])
    const nodes = plan.nodes as readonly Record<string, unknown>[]
    assertEquals(nodes.map((node) => node.id), ["line_count"])
    assertEquals(card.artifact?.plan, plan.fingerprint)

    // El execute re-verifica el mismo plan y sella el cierre con esa huella.
    await mounted.session.tools.execute("install_extension", input)
    const closure = store.closures.get("dev")
    assert(closure !== undefined)
    assertEquals(closure.includes(String(plan.fingerprint)), true)
    assertEquals(store.approvals[0]?.privilege, "session")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el execute no instala un plan distinto del que mostró la tarjeta (B.3)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: [], mode: [] },
  })
  try {
    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const input = manifest({ consumes: ["tools"] })
    await tool.approval(input)
    // Otro artefacto entra en el perfil entre la tarjeta y la escritura: el plan cambia.
    const other = "e".repeat(16)
    store.declarations.set(
      "dev",
      `${
        JSON.stringify({
          v: 2,
          plugins: [{ id: "capabilities" }, { id: "other", hash: other }],
        })
      }\n`,
    )
    store.indexes.set(
      "dev",
      `${
        JSON.stringify({
          type: "install",
          id: "other",
          purpose: "Other",
          hash: other,
          format: "source",
          link: "inline",
          scope: "profile",
          mount: "session",
          intent: { inject: [], provide: [] },
          createdAt: "2026-01-01T00:00:00.000Z",
        })
      }\n`,
    )
    const error = await assertRejects(
      async () => {
        await tool.execute!(input)
      },
      HarnessError,
    ) as HarnessError
    assertEquals(error.code, "conflict")
    assertEquals(error.message.includes("plan changed"), true)
    // No se instaló el artefacto ni se selló un cierre con el plan viejo.
    assertEquals(store.index("dev").includes("line_count"), false)
    assertEquals(store.closures.get("dev"), undefined)
    assertEquals(error.code, "conflict")
    assertEquals(error.message.includes("plan changed"), true)
    // No se instaló el artefacto ni se selló un cierre con el plan viejo.
    assertEquals(store.index("dev").includes("line_count"), false)
    assertEquals(store.closures.get("dev"), undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("install_extension rechaza el plan «después» irresoluble antes de escribir (C1)", async () => {
  const store = new MemoryExtensionStoreFactory()
  const declaration = `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`
  store.declarations.set("dev", declaration)
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: [], mode: [] },
  })
  try {
    const error = await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest({ consumes: ["http"] })),
      HarnessError,
    ) as HarnessError
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("does not resolve"))
    // Nada escrito: ni árbol, ni índice, ni declaración, ni aprobación, ni cierre.
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.recordLines("dev"), [])
    assertEquals(store.declarations.get("dev"), declaration)
    assertEquals(store.approvals, [])
    assertEquals(store.closures.get("dev"), undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("install_extension propaga un fallo del store al comprobar el plan (C1)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  store.failDeclarationRead = true
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: [], mode: [] },
  })
  try {
    const error = await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest()),
      Error,
    )
    assert(error.message.includes("unavailable"))
    // El fallo de lectura no se convierte en «no hay plan que comprobar»: no se escribe nada.
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.indexes.get("dev"), undefined)
    assertEquals(store.approvals, [])
    assertEquals(store.closures.get("dev"), undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la tarjeta muestra el error del plan aunque no haya plan (C4)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: [], mode: [] },
  })
  try {
    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const card = await tool.approval(manifest({ consumes: ["http"] }))
    assert(card !== undefined)
    const details = card.details as Record<string, unknown>
    assertEquals(typeof details.planError, "string")
    assert(String(details.planError).includes("http"))
    assertEquals(details.plan, undefined)
    // El resumen lo dice sin obligar a abrir el detalle, y el detalle legible no lo sepulta.
    assert(card.summary.includes("plan does not resolve"))
    // D333 (A-1): la tarjeta no incluye resumen regex de capacidades y aclara que corre sin sandbox.
    assertEquals(details.capabilitySummary, undefined)
    assertEquals(typeof details.surface, "string")
    assert(String(details.surface).includes("without a sandbox"))
    assert(String(details.surface).includes("not a security boundary"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("instalar en otro perfil con declaración verifica y rechaza antes de escribir (C3)", async () => {
  const store = new MemoryExtensionStoreFactory()
  const closure = JSON.stringify({
    v: 1,
    fingerprint: "0".repeat(64),
    keys: ["tools"],
    scopeKeys: { session: ["tools"], profile: [], mode: [] },
    nodes: [],
  })
  store.declarations.set(
    "other",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  store.closures.set("other", closure)
  const mounted = await mount({ store, profile: "dev" })
  try {
    const running = mounted.session.tools.execute(
      "install_extension",
      manifest({ profile: "other", consumes: ["http"] }),
    )
    const pending = await waitForPending(mounted)
    assertEquals(approvalOf(mounted).resolve(pending.id, { outcome: "allowed" }), true)
    const error = await assertRejects(() => running, HarnessError) as HarnessError
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("does not resolve"))
    assertEquals(store.index("other"), "")
    // La declaración y el cierre del destino siguen como estaban.
    assertEquals(
      store.declarations.get("other"),
      `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
    )
    assertEquals(store.closures.get("other"), closure)
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.approvals, [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("instalar en otro perfil con declaración y sin cierre se rechaza (C3)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "other",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const mounted = await mount({ store, profile: "dev" })
  try {
    const running = mounted.session.tools.execute(
      "install_extension",
      manifest({ profile: "other" }),
    )
    const pending = await waitForPending(mounted)
    assertEquals(approvalOf(mounted).resolve(pending.id, { outcome: "allowed" }), true)
    const error = await assertRejects(() => running, HarnessError) as HarnessError
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("no approved closure"))
    assertEquals(store.index("other"), "")
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.approvals, [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("instalar en otro perfil sin declaración deja el artefacto inerte (C3)", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    const running = mounted.session.tools.execute(
      "install_extension",
      manifest({ profile: "other", consumes: ["http"] }),
    )
    const pending = await waitForPending(mounted)
    assertEquals(approvalOf(mounted).resolve(pending.id, { outcome: "allowed" }), true)
    await running
    // El artefacto queda instalado y no declarado: inerte, no puede romper el arranque del destino.
    assertEquals(store.recordLines("other").length, 1)
    assertEquals(store.declarations.get("other"), undefined)
    assertEquals(store.closures.get("other"), undefined)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("una sesión sin perfil rechaza la instalación y pide --profile", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store })
  try {
    const error = await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest()),
      HarnessError,
    )
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("--profile"))
    assertEquals(store.index("dev"), "")
    assertEquals(store.approvals, [])
    assertEquals(recordsOf(mounted).some((record) => record.type === "extension.deploy"), false)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("sin aprobación de la tarjeta no se escribe nada", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev", policy: () => "deny" })
  try {
    await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest()),
      HarnessError,
    )
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.index("dev"), "")
    assertEquals(store.approvals, [])
    assertEquals(recordsOf(mounted).some((record) => record.type === "extension.deploy"), false)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("instalar en otro perfil exige una segunda confirmación", async () => {
  const store = new MemoryExtensionStoreFactory()
  const seen: HarnessEvent[] = []
  const mounted = await mount({ store, profile: "dev", policy: () => "allow" })
  try {
    mounted.ctx.events.subscribe((event) => seen.push(event))
    const running = mounted.session.tools.execute(
      "install_extension",
      manifest({ profile: "prod" }),
    )
    const requested = await waitForPending(mounted)
    assert(requested.summary.includes('"prod"'))
    assert(requested.summary.includes('This session belongs to "dev"'))
    // Sin la segunda confirmación el despliegue no ocurre.
    assertEquals(approvalOf(mounted).resolve(requested.id, { outcome: "denied" }), true)
    const error = await assertRejects(() => running, HarnessError)
    assertEquals(error.code, "permission_denied")
    assertEquals(store.index("prod"), "")

    const confirmed = mounted.session.tools.execute(
      "install_extension",
      manifest({ profile: "prod" }),
    )
    const second = await waitForPending(mounted)
    assertEquals(approvalOf(mounted).resolve(second.id, { outcome: "allowed" }), true)
    const result = await confirmed as {
      readonly profile: string
      readonly activeInSession: boolean
    }
    assertEquals(result.profile, "prod")
    assertEquals(result.activeInSession, false)
    assertEquals(store.recordLines("prod").length, 1)
    assertEquals(store.index("dev"), "")
    // La tarjeta del artefacto la resolvió la política; la segunda confirmación sí viaja al
    // cliente —una por intento— y nombra el alcance: otro perfil, no el de la sesión.
    const confirmations = requestedSummaries(seen)
    assertEquals(confirmations.length, 2)
    for (const summary of confirmations) {
      assert(summary.includes('"prod"'))
      assert(summary.includes("another profile"))
    }
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el tope del perfil acota las instalaciones nuevas", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev", maxExtensions: 1 })
  try {
    await mounted.session.tools.execute("install_extension", manifest())
    const error = await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest({ id: "other" })),
      HarnessError,
    )
    assertEquals(error.code, "invalid_input")
    assert(error.message.includes("the limit is 1"))
    // Reinstalar el mismo id es una versión nueva y no suma.
    const updated = await mounted.session.tools.execute(
      "install_extension",
      manifest({ entry: `${SOURCE}// v2\n` }),
    ) as { readonly hash: string }
    const secondHash = await treeHashOf(`${SOURCE}// v2\n`)
    assertEquals(updated.hash, secondHash)
    assertEquals(store.recordLines("dev").length, 2)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("remove_extension anexa la retirada y deja el rastro", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    await mounted.session.tools.execute("install_extension", manifest())
    const result = await mounted.session.tools.execute(
      "remove_extension",
      { id: "line_count" },
    ) as { readonly id: string; readonly profile: string }
    assertEquals(result.profile, "dev")
    assertEquals(store.recordLines("dev").at(-1)?.type, "remove")
    const deployments = mounted.session.entries()
      .map((entry) => entry.extensionDeploy)
      .filter((value) => value !== undefined)
    assertEquals(deployments.length, 2)
    assertEquals(deployments[1], {
      action: "remove",
      id: "line_count",
      profile: "dev",
      at: deployments[1]?.at,
    })
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("list_extensions devuelve el perfil y lo montado", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    // Antes de instalar: el perfil no declara nada.
    assertEquals(await mounted.session.tools.execute("list_extensions", {}), {
      profile: "dev",
      extensions: [],
    })
    await mounted.session.tools.execute("install_extension", manifest())
    // La sesión viva no cambia hasta recargarse (I8): la extensión aún no está montada.
    const listed = await mounted.session.tools.execute("list_extensions", {}) as {
      readonly extensions: readonly unknown[]
    }
    assertEquals(listed.extensions, [])
    const reopened = await mount({
      store,
      profile: "dev",
      modules: new Map([["line_count", toolModule("line_count")]]),
    }, mounted)
    try {
      assertEquals(reopened.session.profile, "dev")
      assert(reopened.session.tools.list().some((tool) => tool.name === "line_count"))
      const after = await reopened.session.tools.execute("list_extensions", {}) as {
        readonly extensions: readonly { readonly id: string; readonly state: string }[]
      }
      assertEquals(after.extensions.map((info) => info.id), ["line_count"])
      assertEquals(after.extensions[0]?.state, "active")
    } finally {
      await reopened.ctx.fiber.dispose()
    }
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el manifiesto inválido no toca el perfil", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev" })
  try {
    const error = await assertRejects(
      () => mounted.session.tools.execute("install_extension", manifest({ format: "package" })),
      HarnessError,
    )
    assertEquals(error.code, "unsupported_format")
    assertEquals(store.objects.trees.size, 0)
    assertEquals(store.approvals, [])
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

/** `assertThrows` con la forma del error del harness. */
function assertThrowsHarness(run: () => unknown): HarnessError {
  try {
    run()
  } catch (error) {
    if (error instanceof HarnessError) return error
    throw error
  }
  throw new Error("the call did not throw")
}

/**
 * Espera la solicitud de aprobación pendiente.
 *
 * Sondea el servicio en vez de escuchar el bus: el evento puede publicarse antes de que la prueba se
 * suscriba, y un `await` sobre un evento ya emitido cuelga. La carrera contra reloj convierte ese
 * cuelgue en un fallo visible.
 */
async function waitForPending(
  mounted: Mounted,
): Promise<{ readonly id: string; readonly summary: string }> {
  return await withTimeout(
    new Promise((resolve) => {
      const poll = (): void => {
        const request = approvalOf(mounted).pending().at(-1)
        if (request === undefined) {
          setTimeout(poll, 5)
          return
        }
        resolve({ id: request.id, summary: request.summary })
      }
      poll()
    }),
  )
}

// -------------------------------------------------------------------------------------------------
// Recarga tras instalar en el perfil propio (M16.4)
// -------------------------------------------------------------------------------------------------

Deno.test("instalar en el perfil propio recarga la sesión al cerrar el run", async () => {
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component>([["line_count", toolModule("line_count")]])
  let calls = 0
  // El modelo pide instalar y después responde: el despliegue ocurre dentro de un run real, que es
  // el único escenario donde la recarga diferida tiene sentido.
  const llm: Llm = {
    complete() {
      const first = calls++ === 0
      return Promise.resolve(
        first
          ? {
            content: "",
            toolCalls: [{ id: "call-1", name: "install_extension", input: manifest() }],
          }
          : { content: "installed" },
      )
    },
  }
  const mounted = await mount({
    store,
    profile: "dev",
    llm,
    modules,
    policy: () => "allow",
  })
  try {
    // Suscripción antes del run: la recarga se publica al cerrar el turno.
    const reloaded = nextEvent(mounted.ctx, "session.reloaded")
    const run = await mounted.ctx.runManager.start("session-1", "deploy it")
    assertEquals(await run.done, { status: "completed", answer: "installed" })
    await reloaded

    // El árbol se remontó contra el perfil vigente: la tool del artefacto ya está disponible.
    const refreshed = mounted.ctx.sessionStore.mounted("session-1")
    assert(refreshed !== undefined, "la sesión sigue montada tras la recarga")
    assert(refreshed.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(await refreshed.tools.execute("line_count", {}), "ran:line_count")
    // La recarga no toca el transcript: los mensajes del turno siguen ahí.
    const messages = refreshed.session.messages()
    assertEquals(messages.some((message) => message.role === "tool"), true)
    // Y el rastro del despliegue sigue en el árbol como auditoría.
    assert(refreshed.entries().some((entry) => entry.extensionDeploy?.action === "install"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("instalar en otro perfil no recarga la sesión", async () => {
  const store = new MemoryExtensionStoreFactory()
  let calls = 0
  const llm: Llm = {
    complete() {
      const first = calls++ === 0
      return Promise.resolve(
        first
          ? {
            content: "",
            toolCalls: [{
              id: "call-1",
              name: "install_extension",
              input: manifest({ profile: "prod" }),
            }],
          }
          : { content: "deployed" },
      )
    },
  }
  const mounted = await mount({ store, profile: "dev", llm, policy: () => "allow" })
  try {
    const seen: HarnessEvent[] = []
    mounted.ctx.events.subscribe((event) => seen.push(event))
    const resolving = (async () => {
      // La segunda confirmación del despliegue cruzado se resuelve a mano.
      const requested = await waitForPending(mounted)
      approvalOf(mounted).resolve(requested.id, { outcome: "allowed" })
    })()
    const run = await mounted.ctx.runManager.start("session-1", "deploy it")
    await resolving
    assertEquals(await run.done, { status: "completed", answer: "deployed" })
    // La sesión no se recarga: el despliegue es de otro perfil.
    assertEquals(seen.some((event) => event.type === "session.reloaded"), false)
    assertEquals(store.recordLines("prod").length, 1)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

// -------------------------------------------------------------------------------------------------
// Plugin de autoría: construir y desplegar sin reconstruir el manifiesto a mano (M16.4)
// -------------------------------------------------------------------------------------------------

Deno.test("build_extension devuelve un manifiesto que install_extension acepta", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev", authoring: true })
  try {
    const built = await mounted.session.tools.execute("build_extension", {
      id: "line_count",
      purpose: "Cuenta líneas del workspace",
      needs: "Solo agrega una herramienta en memoria; no accede a archivos ni red.",
      entry: SOURCE,
    }) as {
      readonly manifest: Record<string, unknown>
      readonly hash: string
      readonly builtWith: string
    }
    assertEquals(built.manifest.format, "bundle")
    assertEquals(built.manifest.scope, "profile")
    assertEquals(built.manifest.builtWith, STATIC_BUILDER)
    assertEquals(
      built.manifest.needs,
      "Solo agrega una herramienta en memoria; no accede a archivos ni red.",
    )
    assertEquals(built.manifest.provenance, { kind: "built", inputs: ["line_count.js"] })
    assertEquals(built.builtWith, STATIC_BUILDER)
    const builtCaps = built.manifest.capabilities as Record<string, { readonly state: string }>
    assertEquals(builtCaps.network?.state, "unverified")

    const installed = await mounted.session.tools.execute(
      "install_extension",
      built.manifest,
    ) as { readonly hash: string; readonly format: string }
    assertEquals(installed.hash, built.hash)
    assertEquals(installed.format, "bundle")
    // El artefacto escrito es el bundle y el índice lo declara con la raíz de su árbol.
    const written = store.objects.trees.get(built.hash)?.files.find((file) =>
      file.path === "mod.js"
    )?.content
    assertEquals(written, built.manifest.entry)
    assertEquals(store.recordLines("dev")[0]?.hash, built.hash)
    // La aprobación durable guarda el informe sin escaneo regex.
    assertEquals(store.approvals[0]?.hash, built.hash)
    assertEquals(store.approvals[0]?.capabilities.network.state, "unverified")
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el diagnóstico de cierre nombra el límite de nivel único entre ámbitos (B)", async () => {
  const store = new MemoryExtensionStoreFactory()
  store.declarations.set(
    "dev",
    `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`,
  )
  const mounted = await mount({
    store,
    profile: "dev",
    planAvailable: { session: ["tools"], profile: ["http"], mode: [] },
  })
  try {
    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const card = await tool.approval(manifest({ mount: "session", consumes: ["http"] }))
    assert(card !== undefined)
    const details = card.details as Record<string, unknown>
    const planError = String(details.planError ?? "")
    assert(planError.includes('available only in mount "profile", not "session"'))
    assert(planError.includes("single mount level"))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("la tarjeta de actualización incluye needs en lenguaje natural y sourceDiff (D333, A-1)", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev", policy: () => "allow" })
  try {
    const v1 = [
      "export const component = {",
      "  inject: [],",
      "  provide: [],",
      "  apply: async function* () {",
      '    const label = "v1"',
      "  },",
      "}",
      "",
    ].join("\n")
    const v2 = [
      "export const component = {",
      "  inject: [],",
      "  provide: [],",
      "  apply: async function* () {",
      '    const label = "v2"',
      "  },",
      "}",
      "",
    ].join("\n")

    const first = await mounted.session.tools.execute(
      "install_extension",
      manifest({
        entry: v1,
        needs: "Versión inicial sin efectos externos.",
      }),
    ) as { readonly hash: string }

    const tool = mounted.session.tools.definitions().find((entry) =>
      entry.name === "install_extension"
    )
    assert(tool?.approval !== undefined)
    const card = await tool.approval(manifest({
      entry: v2,
      needs: "Actualiza la etiqueta devuelta de v1 a v2.",
    }))
    assert(card !== undefined)
    const details = card.details as Record<string, unknown>
    assertEquals(details.needs, "Actualiza la etiqueta devuelta de v1 a v2.")
    assertEquals(details.previousHash, first.hash)
    assertEquals(details.capabilitySummary, undefined)
    const diff = String(details.sourceDiff ?? "")
    assert(diff.includes('-     const label = "v1"'))
    assert(diff.includes('+     const label = "v2"'))
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("build_extension rechaza un fuente que no es portable", async () => {
  const store = new MemoryExtensionStoreFactory()
  const mounted = await mount({ store, profile: "dev", authoring: true })
  try {
    const error = await assertRejects(
      () =>
        mounted.session.tools.execute("build_extension", {
          id: "line_count",
          purpose: "Toca el host",
          entry: "const fs = await import('node:fs')\n",
        }),
      HarnessError,
    )
    assertEquals(error.code, "invalid_input")
    assertEquals(store.objects.trees.size, 0)
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})

Deno.test("el agente escribe el fuente, lo construye y lo instala en un run", async () => {
  const store = new MemoryExtensionStoreFactory()
  const modules = new Map<string, Component>([["line_count", toolModule("line_count")]])
  let turn = 0
  let built: Record<string, unknown> | undefined
  let builtHash: string | undefined
  const llm: Llm = {
    complete({ messages }) {
      if (turn++ === 0) {
        return Promise.resolve({
          content: "",
          toolCalls: [{
            id: "call-build",
            name: "build_extension",
            input: { id: "line_count", purpose: "Cuenta líneas del workspace", entry: SOURCE },
          }],
        })
      }
      if (built === undefined) {
        const result = messages.find((message) =>
          message.role === "tool" && message.name === "build_extension"
        )
        if (result === undefined) return Promise.resolve({ content: "missing build result" })
        const payload = JSON.parse(result.content) as {
          manifest: Record<string, unknown>
          hash: string
        }
        built = payload.manifest
        builtHash = payload.hash
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-install", name: "install_extension", input: built }],
        })
      }
      return Promise.resolve({ content: "installed" })
    },
  }
  const mounted = await mount({
    store,
    profile: "dev",
    llm,
    modules,
    authoring: true,
    policy: () => "allow",
  })
  try {
    const reloaded = nextEvent(mounted.ctx, "session.reloaded")
    const run = await mounted.ctx.runManager.start("session-1", "crea la extensión")
    assertEquals(await run.done, { status: "completed", answer: "installed" })
    await reloaded

    // El árbol se remontó con el artefacto que el modelo escribió y el run instaló.
    const refreshed = mounted.ctx.sessionStore.mounted("session-1")
    assert(refreshed !== undefined, "la sesión sigue montada tras la recarga")
    assert(refreshed.tools.list().some((tool) => tool.name === "line_count"))
    assertEquals(await refreshed.tools.execute("line_count", {}), "ran:line_count")
    assert(built !== undefined, "el modelo recibió el manifiesto construido")
    assert(builtHash !== undefined, "el modelo recibió el hash construido")
    assert(
      store.objects.trees.has(builtHash),
      "el artefacto es el que construyó el modelo",
    )
  } finally {
    await mounted.ctx.fiber.dispose()
  }
})
