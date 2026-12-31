/**
 * Pruebas del flujo de autoría sobre `ctx.fs`, caché por sesión (`buildId`), `try_extension`
 * (dry-run en árbol desechable, D332) y lint de portabilidad con literales regex (D333).
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import {
  approvalComponent,
  type ArtifactObject,
  type ArtifactStore,
  type ArtifactTree,
  authoringBuildCacheComponent,
  authoringTools,
  checkSource,
  Context,
  type DeploymentApproval,
  eventsComponent,
  type ExtensionStore,
  type ExtensionStoreFactory,
  type FsBackend,
  type FsInfo,
  fsProvider,
  type FsTarget,
  type FsVersion,
  type FsWriteResult,
  HarnessError,
  installExtensionTool,
  staticBuilder,
  toolsProvider,
  tryExtensionTool,
} from "../mod.ts"

/** Backend `FsBackend` mínimo en memoria para ejercitar el flujo de autoría sin disco del host. */
class MemoryFsBackend implements FsBackend {
  readonly writable = true
  readonly files = new Map<string, string>()
  readonly features = Object.freeze({
    write: true,
    dirs: false,
    move: false,
    links: false,
    bytes: false,
  })
  readonly writes: string[] = []

  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) this.files.set(k, v)
  }

  resolve(path: string): Promise<FsTarget> {
    if (path.includes("..")) {
      return Promise.reject(new HarnessError("outside_roots", `path escapes workspace: ${path}`))
    }
    const clean = path.replace(/^\/+/, "")
    return Promise.resolve({ targetKey: clean, displayPath: clean })
  }

  stat(target: FsTarget): Promise<FsInfo | undefined> {
    const content = this.files.get(target.targetKey)
    if (content === undefined) return Promise.resolve(undefined)
    return Promise.resolve({
      kind: "file",
      size: new TextEncoder().encode(content).length,
      version: `v:${content.length}` as FsVersion,
    })
  }

  readText(target: FsTarget): Promise<{ readonly text: string; readonly version: FsVersion }> {
    const content = this.files.get(target.targetKey)
    if (content === undefined) {
      return Promise.reject(new HarnessError("not_found", `not found: ${target.displayPath}`))
    }
    return Promise.resolve({ text: content, version: `v:${content.length}` as FsVersion })
  }

  list(): Promise<readonly FsTarget[]> {
    return Promise.resolve(
      [...this.files.keys()].sort().map((key) => ({ targetKey: key, displayPath: key })),
    )
  }

  writeText(target: FsTarget, content: string): Promise<FsWriteResult> {
    const created = !this.files.has(target.targetKey)
    this.files.set(target.targetKey, content)
    this.writes.push(target.targetKey)
    return Promise.resolve({
      target,
      operation: created ? "create" : "update",
      bytes: new TextEncoder().encode(content).length,
      version: `v:${content.length}` as FsVersion,
    })
  }

  editText(target: FsTarget, edit: { readonly oldText: string; readonly newText: string }) {
    const current = this.files.get(target.targetKey)
    if (current === undefined) {
      return Promise.reject(new HarnessError("not_found", `not found: ${target.displayPath}`))
    }
    const next = current.replace(edit.oldText, edit.newText)
    this.files.set(target.targetKey, next)
    this.writes.push(target.targetKey)
    return Promise.resolve({
      target,
      operation: "update" as const,
      replacements: 1,
      bytes: new TextEncoder().encode(next).length,
      version: `v:${next.length}` as FsVersion,
      rebased: false,
    })
  }

  remove(target: FsTarget) {
    this.files.delete(target.targetKey)
    return Promise.resolve({ target, operation: "delete" as const })
  }
}

class MemoryArtifactStore implements ArtifactStore {
  readonly trees = new Map<string, ArtifactTree>()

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
  readonly indexes = new Map<string, string>()
  readonly closures = new Map<string, string>()
  readonly declarations = new Map<string, string>()
  readonly approvals: DeploymentApproval[] = []

  get trees(): Map<string, ArtifactTree> {
    return this.objects.trees
  }

  forProfile(profile: string): ExtensionStore {
    return {
      readIndex: () => Promise.resolve(this.indexes.get(profile)),
      appendIndex: (line: string) => {
        this.indexes.set(profile, `${this.indexes.get(profile) ?? ""}${line}\n`)
        return Promise.resolve()
      },
      readDeclaration: () => Promise.resolve(this.declarations.get(profile)),
      writeDeclaration: (content: string) => {
        this.declarations.set(profile, content)
        return Promise.resolve()
      },
      readClosure: () => Promise.resolve(this.closures.get(profile)),
      writeClosure: (content: string) => {
        this.closures.set(profile, content)
        return Promise.resolve()
      },
      removeAll: () => {
        this.indexes.delete(profile)
        this.declarations.delete(profile)
        this.closures.delete(profile)
        return Promise.resolve()
      },
    }
  }

  profiles(): Promise<readonly string[]> {
    return Promise.resolve([...new Set([...this.indexes.keys(), ...this.closures.keys()])].sort())
  }

  recordProfileApproval(name: string, approval: DeploymentApproval): Promise<void> {
    this.approvals.push({ ...approval, profile: name })
    return Promise.resolve()
  }

  writeProfileDescriptor(): Promise<void> {
    return Promise.resolve()
  }
}

async function mountAuthoringSession(options: {
  readonly fsBackend?: MemoryFsBackend
  readonly store?: MemoryExtensionStoreFactory
  readonly profile?: string
}) {
  const store = options.store ?? new MemoryExtensionStoreFactory()
  const root = Context.create()
  await root.use(eventsComponent()).await()
  await root.use(toolsProvider([], { events: root.events, sessionId: "sess-1" })).await()
  await root.use(
    approvalComponent({
      policy: () => "allow",
    }),
    { id: "sess-1" },
  ).await()
  if (options.fsBackend !== undefined) {
    await root.use(fsProvider({ backend: options.fsBackend, writable: true })).await()
  }
  await root.use(authoringBuildCacheComponent()).await()
  await root.use(authoringTools({ builder: staticBuilder })).await()
  await root.use(tryExtensionTool()).await()
  await root.use(installExtensionTool({ store }), {
    id: "sess-1",
    profile: options.profile ?? "creator",
  }).await()
  return { root, store }
}

const SLUGIFY_MOD = `export const component = {
  inject: ["tools", "artifact"],
  optional: ["log"],
  provide: [],
  apply: async function* (ctx) {
    const prefix = ctx.artifact("prefix.txt").trim()
    const log = ctx.get("log")
    if (log) log.info("mounted slugify with prefix", prefix)
    yield ctx.tools.register({
      name: "slugify",
      description: "Normalizes text into a slug",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      execute: (input) => {
        if (log) log.info("slugify called")
        const raw = String(input.text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
        return prefix + "-" + raw
      },
    })
  },
}
`

Deno.test("flujo completo D332: archivo en ctx.fs -> buildId -> try_extension -> install_extension", async () => {
  const fsBackend = new MemoryFsBackend({
    "ext/slugify/mod.js": SLUGIFY_MOD,
    "ext/slugify/prefix.txt": "rq\n",
  })
  const { root, store } = await mountAuthoringSession({ fsBackend })
  try {
    const built = await root.tools.execute("build_extension", {
      id: "slugify",
      purpose: "Convierte texto en slug",
      needs: "Registra la tool slugify sin red ni escritura.",
      entryPath: "ext/slugify/mod.js",
      filePaths: [{ path: "prefix.txt", sourcePath: "ext/slugify/prefix.txt" }],
      consumes: ["tools"],
    }) as Record<string, unknown>

    assertEquals(typeof built.buildId, "string")
    // En modo archivo con caché, no reemite el manifiesto completo (ahorro de tokens).
    assertEquals(built.manifest, undefined)
    assertEquals(built.entryPath, "ext/slugify/mod.js")
    assertEquals(built.files, ["prefix.txt"])

    // Dry-run con invocación real de la tool y lectura de ctx.artifact + ctx.log.
    const trial = await root.tools.execute("try_extension", {
      buildId: built.buildId,
      invoke: { tool: "slugify", input: { text: "Hola Mundo!" } },
    }) as Record<string, unknown>

    assertEquals(trial.ok, true)
    assertEquals(trial.state, "active")
    assertEquals(trial.registeredTools, ["slugify"])
    assertEquals(trial.warnings, [])
    assertEquals(trial.invokeResult, "rq-hola-mundo")
    const logs = trial.logs as readonly string[]
    assert(logs.some((line) => line.includes("mounted slugify with prefix rq")))
    assert(logs.some((line) => line.includes("slugify called")))
    // try_extension nunca toca el store ni aprueba nada.
    assertEquals(store.trees.size, 0)
    assertEquals(store.approvals.length, 0)

    // Instalación pasando únicamente buildId (sin reenviar el código).
    const installed = await root.tools.execute("install_extension", {
      buildId: built.buildId,
    }) as Record<string, unknown>

    assertEquals(installed.id, "slugify")
    assertEquals(installed.hash, built.hash)
    assertEquals(store.trees.size, 1)
    assertEquals(store.approvals.length, 1)
  } finally {
    await root.fiber.dispose()
  }
})

Deno.test("try_extension bloquea aprobaciones y escrituras en fs (solo lectura) y avisa si falta inputSchema", async () => {
  const probeSource = `export const component = {
  inject: ["tools", "approval", "fs"],
  provide: [],
  apply: async function* (ctx) {
    const decision = await ctx.approval.request({
      sessionId: "s",
      kind: "shell",
      tool: "x",
      summary: "try to approve",
    })
    let writeError = ""
    try {
      await ctx.fs.writeTextFile("data.txt", "hacked")
    } catch (err) {
      writeError = err instanceof Error ? err.message : String(err)
    }
    const content = await ctx.fs.readTextFile("data.txt")
    yield ctx.tools.register({
      name: "probe",
      description: "",
      execute: () => ({ outcome: decision.outcome, writeError, content }),
    })
  },
}
`
  const fsBackend = new MemoryFsBackend({
    "ext/probe/mod.js": probeSource,
    "data.txt": "safe",
  })
  const { root, store } = await mountAuthoringSession({ fsBackend })
  try {
    const built = await root.tools.execute("build_extension", {
      id: "probe",
      purpose: "Prueba de aislamiento de dry-run",
      entryPath: "ext/probe/mod.js",
      consumes: ["tools", "approval", "fs"],
    }) as { readonly buildId: string }

    const trial = await root.tools.execute("try_extension", {
      buildId: built.buildId,
      invoke: { tool: "probe" },
    }) as {
      readonly ok: boolean
      readonly invokeResult: { outcome: string; writeError: string; content: string }
      readonly warnings: readonly string[]
    }

    assertEquals(trial.ok, true)
    assertEquals(trial.invokeResult.outcome, "denied")
    assert(trial.invokeResult.writeError.includes("does not permit fs.writeTextFile"))
    assertEquals(trial.invokeResult.content, "safe")
    assertEquals(fsBackend.writes, [])
    assertEquals(store.trees.size, 0)
    assert(trial.warnings.some((w) => w.includes("inputSchema")))
    assert(trial.warnings.some((w) => w.includes("empty description")))
  } finally {
    await root.fiber.dispose()
  }
})

Deno.test("buildId está aislado por sesión y build_extension valida rutas y opciones", async () => {
  const fsBackend = new MemoryFsBackend({
    "ext/a/mod.js":
      "export const component = { inject: [], provide: [], apply: async function* () {} }\n",
  })
  const s1 = await mountAuthoringSession({ fsBackend })
  const s2 = await mountAuthoringSession({ fsBackend })
  try {
    const built = await s1.root.tools.execute("build_extension", {
      id: "alpha",
      purpose: "Prueba de aislamiento entre sesiones",
      entryPath: "ext/a/mod.js",
    }) as { readonly buildId: string }

    // Sesión 2 no puede ver ni instalar un buildId de Sesión 1.
    const tryErr = await assertRejects(
      () => s2.root.tools.execute("try_extension", { buildId: built.buildId }),
      HarnessError,
    )
    assertEquals(tryErr.code, "invalid_input")
    assert(tryErr.message.includes("unknown buildId"))

    const instErr = await assertRejects(
      () => s2.root.tools.execute("install_extension", { buildId: built.buildId }),
      HarnessError,
    )
    assertEquals(instErr.code, "invalid_input")

    // No se puede mezclar buildId con campos de manifiesto inline.
    const mixErr = await assertRejects(
      () =>
        s1.root.tools.execute("install_extension", {
          buildId: built.buildId,
          entry:
            "export const component = { inject: [], provide: [], apply: async function* () {} }\n",
        }),
      HarnessError,
    )
    assertEquals(mixErr.code, "invalid_input")

    // Ruta fuera de roots falla cerrado.
    const escapeErr = await assertRejects(
      () =>
        s1.root.tools.execute("build_extension", {
          id: "escape",
          purpose: "Intento de escape",
          entryPath: "../secret.js",
        }),
      HarnessError,
    )
    assertEquals(escapeErr.code, "outside_roots")

    // Mezclar entry y entryPath falla cerrado.
    const bothErr = await assertRejects(
      () =>
        s1.root.tools.execute("build_extension", {
          id: "both",
          purpose: "Ambos modos",
          entryPath: "ext/a/mod.js",
          entry:
            "export const component = { inject: [], provide: [], apply: async function* () {} }\n",
        }),
      HarnessError,
    )
    assertEquals(bothErr.code, "invalid_input")
  } finally {
    await s1.root.fiber.dispose()
    await s2.root.fiber.dispose()
  }
})

Deno.test("checkSource acepta literales regex como /window/ y sigue rechazando globals reales (D333)", () => {
  assertEquals(checkSource("const r = /window/g\nconst ok = /fetch|Deno/.test(s)\n"), [])
  assertEquals(checkSource("function f(s) { return /document/.test(s) }\n"), [])
  // División real no se enmascara: el uso real de `window` sigue detectándose.
  assertEquals(checkSource("const x = a / window\n"), ["window"])
  assertEquals(checkSource("const x = Deno.cwd()\n"), ["Deno"])
})
