/**
 * Pruebas de M13.3: las composiciones registradas.
 *
 * Lo que se fija aquí es el **contrato de la entrada**: qué capacidades monta cada nombre, qué
 * opciones acepta del perfil y en qué orden queda el árbol. Las capacidades concretas ya tienen sus
 * pruebas; esta no las repite, comprueba que la composición las reúne con las puertas correctas.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  type ArtifactStore,
  capabilitiesComposition,
  type CapabilitiesCompositionOptions,
  creatorComposition,
  defaultComposition,
  eventsComponent,
  type ExtensionStore,
  type ExtensionStoreFactory,
  llmProvider,
  localFileSystemBackend,
  type LocalFileSystemPort,
  minimalCompositionEntry,
  modelsProvider,
  runManagerComponent,
  type SessionCompositionEntry,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "../mod.ts"
import { MemorySessionFileSystem, TEST_MODEL } from "./support/harness.ts"

/** Puerto de rutas suficiente para construir la entrada; no se usa al validar opciones. */
const fileSystem: LocalFileSystemPort = {
  pathStyle: "posix",
  realPath: (path) => Promise.resolve(path),
  stat: () => Promise.resolve({ isDirectory: true, isFile: false, size: 0 }),
  readDir: () => Promise.resolve([]),
  readFile: () => Promise.resolve(new Uint8Array()),
  writeFileAtomic: () => Promise.resolve("created"),
  remove: () => Promise.resolve(),
}

/** Puerto de solo lectura: sin `writeFileAtomic` no hay feature `write`. */
const readOnlyFileSystem: LocalFileSystemPort = {
  pathStyle: "posix",
  realPath: (path) => Promise.resolve(path),
  stat: () => Promise.resolve({ isDirectory: true, isFile: false, size: 0 }),
  readDir: () => Promise.resolve([]),
  readFile: () => Promise.resolve(new Uint8Array()),
}

/** Store vacío para las composiciones que solo comprueban qué montan. */
function emptyExtensionStore(): ExtensionStoreFactory {
  const profile: ExtensionStore = {
    readIndex: () => Promise.resolve(undefined),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(undefined),
    writeClosure: () => Promise.resolve(),
    readDeclaration: () => Promise.resolve(undefined),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  const objects: ArtifactStore = {
    putTree: () => Promise.reject(new Error("unused")),
    readTree: () => Promise.resolve(undefined),
    entryUrl: () => "mem://unused/mod.js",
    list: () => Promise.resolve([]),
    removeTree: () => Promise.resolve(),
  }
  return {
    forProfile: () => profile,
    objects,
    profiles: () => Promise.resolve([]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
}

function entry(overrides: Partial<CapabilitiesCompositionOptions> = {}): SessionCompositionEntry {
  return capabilitiesComposition({
    workspace: "/workspace",
    fileSystem,
    pathPort: fileSystem,
    ...overrides,
  })
}

/** Componentes de una entrada registrada: lo que se monta, ya en orden de declaración. */
function componentsOf(entry: SessionCompositionEntry): readonly Component[] {
  return entry.build({}).map((node) => node.component)
}

function provided(tree: Component | readonly Component[]): readonly string[] {
  const list = Array.isArray(tree) ? tree : [tree as Component]
  return list.flatMap((component) => [...(component.provide ?? [])])
}

Deno.test("composición: el contexto por defecto puede montarse sin agente", () => {
  assertEquals(defaultComposition().length, 7)
  assertEquals(defaultComposition({ agent: false }).length, 6)
  assertEquals(provided(defaultComposition()).includes("agent"), true)
  assertEquals(provided(defaultComposition({ agent: false })).includes("agent"), false)
})

Deno.test("composición: la entrada minimal se llama minimal y no acepta opciones", () => {
  const base = minimalCompositionEntry({ agent: false })
  assertEquals(base.name, "minimal")
  assertEquals(base.options, undefined)
  assertEquals(provided(componentsOf(base)).includes("agent"), false)
})

Deno.test("composición: capabilities monta fs, approval y el agente al final", () => {
  const rich = entry()
  const built = componentsOf(rich)
  const keys = provided(built)
  assertEquals(rich.name, "capabilities")
  assertEquals(keys.includes("fs"), true)
  assertEquals(keys.includes("approval"), true)
  assertEquals(keys.includes("agent"), true)
  assertEquals(keys.includes("extensions"), false)
  assertEquals(keys.includes("shell"), false)
  assertEquals(keys.includes("web"), false)
  // El agente va al final para que el host de extensiones quede antes que él (D118).
  const list = built
  assertEquals(list.at(-1)?.provide?.includes("agent"), true)
})

Deno.test("composición: el árbol es una lista de nodos con id y el agente va al final", () => {
  const nodes = entry().build({})
  const ids = nodes.map((node) => node.id)
  assertEquals(ids.includes("approval"), true)
  assertEquals(ids.includes("fs"), true)
  // La observación es un nodo propio: sin él la escritura falla cerrada (D243).
  assertEquals(ids.includes("fs-observation"), true)
  assertEquals(ids.includes("prompt"), true)
  assertEquals(ids.at(-1), "agent")
  assertEquals(new Set(ids).size, ids.length)
})

Deno.test("composición: las extensiones se montan con store y aparecen en kinds", () => {
  const rich = entry({ extensionStore: emptyExtensionStore() })
  assertEquals(rich.kinds?.includes("extension.install"), true)
  assertEquals(provided(componentsOf(rich)).includes("extensions"), true)
  assertEquals(rich.options?.({ extensions: { maxExtensions: 2 } }), {
    extensions: { maxExtensions: 2 },
  })
})

Deno.test("composición: web se monta con web: true y shell con allowlist", () => {
  const runner = {
    run: () => {
      throw new Error("the runner must not run")
    },
  } as never
  const rich = entry({ web: true, webHosts: ["example.test"], shellCommands: ["deno"], runner })
  const keys = provided(componentsOf(rich))
  assertEquals(keys.includes("web"), true)
  assertEquals(keys.includes("shell"), true)
  assertEquals(rich.kinds?.includes("web.mutate"), true)
  assertEquals(rich.kinds?.includes("web.fetch"), true)
  assertEquals(rich.kinds?.includes("shell"), true)

  // Con `web` montado, el perfil puede fijar sus opciones; sin él, es un error del validador.
  rich.options?.({ web: { timeoutMs: 10 } })
  assertThrows(() => entry().options?.({ web: { timeoutMs: 10 } }), TypeError)
  assertThrows(() => entry().options?.({ shell: { timeoutMs: 10 } }), TypeError)

  // `webHosts` sin `web` sigue montando la capacidad: es el camino anterior.
  assertEquals(provided(componentsOf(entry({ webHosts: ["example.test"] }))).includes("web"), true)
})

Deno.test("composición: web con web: true no necesita allowlist", () => {
  const rich = entry({ web: true })
  const keys = provided(componentsOf(rich))
  assertEquals(keys.includes("web"), true)
  assertEquals(rich.kinds?.includes("web.fetch"), true)
  assertEquals(rich.kinds?.includes("web.mutate"), true)
})

Deno.test("composición: una capacidad o una opción que no monta es un error", () => {
  assertThrows(() => entry().options?.({ mcp: {} }), TypeError)
  assertThrows(() => entry().options?.({ fs: { maxFiles: 4 } }), TypeError)
  assertThrows(() => entry().options?.({ compaction: { bogus: 1 } }), TypeError)
  assertThrows(() => entry().options?.({ fs: 4 } as never), TypeError)
})

Deno.test("composición: la política solo nombra clases que la composición produce", () => {
  const rich = entry()
  assertEquals(
    rich.options?.({ approval: { policy: { "fs.write": "deny" } } }),
    { approval: { policy: { "fs.write": "deny" } } },
  )
  assertThrows(() => rich.options?.({ approval: { policy: { shell: "ask" } } }), TypeError)
  assertThrows(
    () => rich.options?.({ approval: { policy: { "fs.write": "maybe" } } }),
    TypeError,
  )
  assertThrows(() => rich.options?.({ approval: { policy: 4 } } as never), TypeError)
})

Deno.test("composición: approval.auto es un booleano del perfil", () => {
  const rich = entry()
  assertEquals(rich.options?.({ approval: { auto: true } }), { approval: { auto: true } })
  assertEquals(rich.options?.({ approval: { auto: false } }), { approval: { auto: false } })
  assertThrows(
    () => rich.options?.({ approval: { auto: "sí" } } as never),
    TypeError,
    "approval.auto must be a boolean",
  )
})

Deno.test("composición: approval.auto llega al servicio de la sesión", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
    .await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "/sessions",
    model: TEST_MODEL,
    workspace: "/workspace",
    fileSystem: new MemorySessionFileSystem(),
    composition: entry().build({ approval: { auto: true } }).map((node) => node.component),
  })).await()
  try {
    const managed = await ctx.sessionStore.create()
    // La opción del perfil es la que monta el componente: el modo automático se lee del servicio.
    assertEquals(managed.service("approval")?.auto(), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("composición: kinds suma las clases que declara el despliegue", () => {
  const rich = entry({ kinds: ["db.write"] })
  assert(rich.kinds?.includes("db.write"), "the deployment kinds must be declared")
  assertEquals(rich.options?.({ approval: { policy: { "db.write": "ask" } } }), {
    approval: { policy: { "db.write": "ask" } },
  })
})

Deno.test("composición: el perfil no puede permitir su propio despliegue", () => {
  const store = { forProfile: () => undefined } as never
  const rich = entry({ extensionStore: store })
  assert(rich.kinds?.includes("extension.install"), "the deployment kind must be declared")
  // Endurecerlo sí; permitirlo sin tarjeta no: el artefacto se aprobaría a sí mismo (D167).
  assertEquals(
    rich.options?.({ approval: { policy: { "extension.install": "ask" } } }),
    { approval: { policy: { "extension.install": "ask" } } },
  )
  assertEquals(
    rich.options?.({ approval: { policy: { "extension.install": "deny" } } }),
    { approval: { policy: { "extension.install": "deny" } } },
  )
  assertThrows(
    () => rich.options?.({ approval: { policy: { "extension.install": "allow" } } }),
    TypeError,
  )
})

Deno.test("composición: sin workspace, sin backend ni puerto, o sin pathPort para shell falla", () => {
  assertThrows(
    () => capabilitiesComposition({ workspace: "", fileSystem, pathPort: fileSystem }),
    TypeError,
  )
  // Sin puerto local ni backend inyectado no hay `fs`.
  assertThrows(
    () => capabilitiesComposition({ workspace: "/ws", instructions: false, skills: false }),
    TypeError,
    "fileSystem or fsBackend",
  )
  // Un backend inyectado no sustituye al puerto que leen instrucciones y skills (D251).
  assertThrows(
    () =>
      capabilitiesComposition({
        workspace: "/ws",
        fsBackend: localFileSystemBackend({ roots: ["/ws"], fileSystem: readOnlyFileSystem }),
        instructions: false,
      }),
    TypeError,
    "for instructions and skills",
  )
  // `shell` necesita la política de rutas del `cwd`.
  assertThrows(
    () =>
      capabilitiesComposition({
        workspace: "/ws",
        fileSystem,
        shellCommands: ["deno"],
        runner: { run: () => Promise.reject(new Error("unused")) },
      }),
    TypeError,
    "pathPort",
  )
})

Deno.test("composición: con fsBackend y sin fileSystem monta fs y sus familias (D251)", async () => {
  const backend = localFileSystemBackend({ roots: ["/workspace"], fileSystem })
  const rich = capabilitiesComposition({
    workspace: "/workspace",
    fsBackend: backend,
    instructions: false,
    skills: false,
  })
  const nodes = rich.build({})
  const ids = nodes.map((node) => node.id)
  assertEquals(ids.includes("fs"), true)
  assertEquals(ids.includes("fs-observation"), true)
  assertEquals(ids.includes("fs-tools"), true)
  assertEquals(ids.includes("fs-write-tools"), true)
  assertEquals(ids.includes("fs-patch-tools"), true)
  // El puerto falso escribe y lee bytes, pero no sabe de directorios, movimiento ni enlaces: esas
  // familias no se registran (D252).
  assertEquals(ids.includes("fs-byte-tools"), true)
  assertEquals(ids.includes("fs-dir-tools"), false)
  assertEquals(ids.includes("fs-move-tools"), false)
  assertEquals(ids.includes("fs-link-tools"), false)
  assertEquals(rich.kinds?.includes("fs.write"), true)
  assertEquals(rich.kinds?.includes("fs.delete"), true)
  assertEquals(rich.kinds?.includes("fs.patch"), true)
  // Sin puerto no hay descubrimiento: la composición no finge instrucciones ni skills.
  assertEquals(ids.includes("instructions"), false)
  assertEquals(ids.includes("skills"), false)

  // El nodo arranca sobre el backend inyectado, sin puerto local en la composición.
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const fsNode = nodes.find((node) => node.id === "fs")
  assert(fsNode !== undefined)
  await ctx.use(fsNode.component, { id: "s", createdAt: "2026-01-01T00:00:00.000Z" }).await()
  assertEquals(ctx.fs.writable, true)
  await ctx.fiber.dispose()
})

Deno.test("composición: un backend sin escritura no monta la familia de escritura (D252)", () => {
  const backend = localFileSystemBackend({
    roots: ["/workspace"],
    fileSystem: readOnlyFileSystem,
  })
  const rich = capabilitiesComposition({
    workspace: "/workspace",
    fsBackend: backend,
    instructions: false,
    skills: false,
  })
  assertEquals(backend.features, {
    write: false,
    bytes: false,
    dirs: false,
    move: false,
    links: false,
  })
  const ids = rich.build({}).map((node) => node.id)
  assertEquals(ids.includes("fs"), true)
  assertEquals(ids.includes("fs-tools"), true)
  assertEquals(ids.includes("fs-write-tools"), false)
  assertEquals(ids.includes("fs-patch-tools"), false)
  assertEquals(ids.includes("fs-byte-tools"), false)
  // Un backend de solo lectura no produce las clases de mutación (D247).
  assertEquals(rich.kinds?.includes("fs.write"), false)
  assertEquals(rich.kinds?.includes("fs.delete"), false)
  assertEquals(rich.kinds?.includes("fs.patch"), false)
})

Deno.test("composición: un backend completo monta todas las familias de fs (D252)", () => {
  const full: LocalFileSystemPort = {
    ...fileSystem,
    makeDir: () => Promise.resolve(),
    rename: () => Promise.resolve(),
    symlink: () => Promise.resolve(),
  }
  const backend = localFileSystemBackend({ roots: ["/workspace"], fileSystem: full })
  const rich = capabilitiesComposition({
    workspace: "/workspace",
    fsBackend: backend,
    instructions: false,
    skills: false,
  })
  const ids = rich.build({}).map((node) => node.id)
  for (
    const id of [
      "fs-tools",
      "fs-write-tools",
      "fs-patch-tools",
      "fs-byte-tools",
      "fs-dir-tools",
      "fs-move-tools",
      "fs-link-tools",
    ]
  ) {
    assertEquals(ids.includes(id), true, `${id} must be mounted`)
  }
})

Deno.test("composición: el árbol rico registra las tools de lectura y escritura", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
    .await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "/sessions",
    model: TEST_MODEL,
    workspace: "/workspace",
    fileSystem: new MemorySessionFileSystem(),
    composition: componentsOf(entry()),
  })).await()
  await ctx.use(runManagerComponent()).await()
  try {
    const managed = await ctx.sessionStore.create()
    const names = managed.tools.list().map((tool) => tool.name)
    assert(
      names.includes("read_file"),
      `the rich composition must mount fs read tools; got: ${names.join(", ")}`,
    )
    assert(names.includes("list_dir"), "the rich composition must mount fs listing")
    assert(names.includes("write_file"), "the rich composition must mount fs write tools")
    assert(names.includes("edit_file"), "the rich composition must mount fs edit tools")
    assert(names.includes("remove_path"), "the rich composition must mount fs delete")
    assert(names.includes("apply_patch"), "the rich composition must mount fs patches")
    assert(names.includes("agent") === false, "agent is not a tool")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("composición: el Creator monta despliegue y autoría; sin store falla", async () => {
  const store = emptyExtensionStore()
  const entry = creatorComposition({
    workspace: "/workspace",
    fileSystem,
    pathPort: fileSystem,
    extensionStore: store,
  })
  assertEquals(entry.name, "creator")
  assert(entry.kinds?.includes("extension.install"), "the creator deploys extensions")

  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
    .await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "/sessions",
    model: TEST_MODEL,
    workspace: "/workspace",
    fileSystem: new MemorySessionFileSystem(),
    composition: entry.build({}).map((node) => node.component),
  })).await()
  await ctx.use(runManagerComponent()).await()
  try {
    const managed = await ctx.sessionStore.create()
    const names = managed.tools.list().map((tool) => tool.name)
    // El Creator es la única composición que puede instalar, retirar y construir (D161).
    assert(names.includes("install_extension"), "the creator installs")
    assert(names.includes("remove_extension"), "the creator removes")
    assert(names.includes("build_extension"), "the creator builds")
    assert(names.includes("list_extensions"), "reading is available too")
    assertEquals(managed.service("extensions")?.list(), [])
  } finally {
    await ctx.fiber.dispose()
  }

  // Sin store no hay perfil donde desplegar: la composición falla donde se declara.
  assertThrows(
    () => creatorComposition({ workspace: "/ws", fileSystem, pathPort: fileSystem }),
    TypeError,
  )
})

Deno.test("composición: con store se monta el host de extensiones sin tools de sesión", async () => {
  const store = emptyExtensionStore()
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
    .await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "/sessions",
    model: TEST_MODEL,
    workspace: "/workspace",
    fileSystem: new MemorySessionFileSystem(),
    composition: entry({ extensionStore: store }).build({}).map((node) => node.component),
  })).await()
  await ctx.use(runManagerComponent()).await()
  try {
    const managed = await ctx.sessionStore.create()
    const names = managed.tools.list().map((tool) => tool.name)
    // M16: la sesión ya no instala. El host monta lo que declara el perfil, y la composición
    // ordinaria solo añade la lectura: instalar y retirar son del Creator (M16.4).
    assert(!names.includes("create_component"), "the session install tools are retired")
    assert(!names.includes("remove_component"), "the session install tools are retired")
    assert(!names.includes("install_extension"), "installing needs the Creator composition")
    assert(names.includes("list_extensions"), "listing is read-only and available")
    assertEquals(managed.service("extensions")?.list(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})
