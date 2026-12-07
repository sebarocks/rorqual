/**
 * Pruebas de M11.1–M11.2: el resolvedor de subagente, el techo de autoridad y el árbol hijo.
 *
 * El resolvedor es puro salvo por el registro de tools que consulta, así que se prueba con
 * definiciones fabricadas. El montaje se prueba contra un `Context` real: lo que importa es que la
 * fase 2 quede activa y que la retirada devuelva el árbol a su estado anterior.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalPolicyContext,
  type AuthorityCeiling,
  compositionResolver,
  containmentProvider,
  type ContainmentService,
  delegatingComposition,
  eventsComponent,
  type ExecutionMode,
  HarnessError,
  type Llm,
  llmProvider,
  type LlmRequest,
  type LocalFileSystemPort,
  memorySessionProvider,
  promptComponent,
  type SessionConfig,
  subagentComponent,
  type SubagentPreset,
  subagentTool,
  type ToolDefinition,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"

/** Contexto de política mínimo: al resolvedor solo le importa el `kind` de la operación. */
function policyContext(kind: string): ApprovalPolicyContext {
  return { kind, sessionId: "parent", tool: "", input: null, summary: "" }
}

function ceiling(overrides: Partial<AuthorityCeiling> = {}): AuthorityCeiling {
  return { mode: "full", kinds: ["fs.write"], approval: () => "ask", ...overrides }
}

function preset(overrides: Partial<SubagentPreset> = {}): SubagentPreset {
  return { name: "explore", description: "Solo lectura", kinds: [], tools: [], ...overrides }
}

function resolver(presets: readonly SubagentPreset[], definitions: readonly ToolDefinition[] = []) {
  return compositionResolver({ presets, definitions: () => definitions })
}

Deno.test("el resolvedor degrada la política del padre: allow o deny, nunca ask", () => {
  const resolved = resolver([preset()]).resolve(
    "explore",
    ceiling({
      approval: (context) => {
        if (context.kind === "fs.write") return "allow"
        if (context.kind === "shell") return "deny"
        return "ask"
      },
    }),
  )

  assertEquals(resolved.approval(policyContext("fs.write")), "allow")
  // `deny` y `ask` se convierten en `deny`: un hijo no tiene canal humano y falla cerrado.
  assertEquals(resolved.approval(policyContext("shell")), "deny")
  assertEquals(resolved.approval(policyContext("web.mutate")), "deny")
})

Deno.test("la degradación lee la política viva, no una copia del montaje", () => {
  let verdict: "allow" | "ask" = "ask"
  const resolved = resolver([preset()]).resolve(
    "explore",
    ceiling({ approval: () => verdict }),
  )

  assertEquals(resolved.approval(policyContext("fs.write")), "deny")
  // Un `update` del padre posterior al montaje también alcanza al hijo.
  verdict = "allow"
  assertEquals(resolved.approval(policyContext("fs.write")), "allow")
})

Deno.test("un preset desconocido falla al resolver", () => {
  assertThrows(
    () => resolver([preset()]).resolve("work", ceiling()),
    HarnessError,
    "Unknown subagent preset",
  )
})

Deno.test("un preset no puede introducir un kind que el padre no produce", () => {
  assertThrows(
    () => resolver([preset({ kinds: ["shell"] })]).resolve("explore", ceiling()),
    HarnessError,
    'declares "shell"',
  )
  // Un padre sin `kinds` declarados no admite ninguno: el chequeo falla cerrado.
  assertThrows(
    () => resolver([preset({ kinds: ["fs.write"] })]).resolve("explore", ceiling({ kinds: [] })),
    HarnessError,
    "does not produce",
  )
})

Deno.test("un preset no puede heredar una tool ausente del registro del padre", () => {
  assertThrows(
    () => resolver([preset({ tools: ["read_file"] })]).resolve("explore", ceiling()),
    HarnessError,
    "which the parent does not have",
  )
})

Deno.test("una tool que autoriza en su servicio no se hereda", () => {
  const writeFile: ToolDefinition = {
    name: "write_file",
    authority: "service",
    execute: () => "no",
  }
  assertThrows(
    () => resolver([preset({ tools: ["write_file"] })], [writeFile]).resolve("explore", ceiling()),
    HarnessError,
    "authorizes outside the tool seam",
  )

  // Una tool del seam sí se hereda: la allowlist recorta el conjunto, no lo vacía.
  const echo: ToolDefinition = { name: "echo", execute: () => "ok" }
  const resolved = resolver([preset({ tools: ["echo"] })], [echo]).resolve("explore", ceiling())
  assertEquals(resolved.tools, ["echo"])
})

Deno.test("dos presets con el mismo nombre fallan al construir el resolvedor", () => {
  assertThrows(() => resolver([preset(), preset()]), TypeError, "Duplicate subagent preset")
})

Deno.test("el montaje activa la fase 2 y la retirada la desmonta", async () => {
  const probe: Component = {
    inject: [],
    provide: ["prompt"],
    apply: async function* (ctx) {
      yield ctx.provide("prompt", "mounted")
    },
  }
  const resolved = resolver([preset({ build: () => [probe] })]).resolve("explore", ceiling())
  const target = Context.create()

  assertEquals(target.get("prompt"), undefined)
  const unmount = await resolved.mount(target)
  assertEquals(target.get("prompt"), "mounted")
  await unmount()
  assertEquals(target.get("prompt"), undefined)

  await target.fiber.dispose()
})

Deno.test("un preset cuyo árbol no se puede construir falla al montar", async () => {
  const resolved = resolver([preset({
    build: () => {
      throw new Error("no build")
    },
  })]).resolve("explore", ceiling())
  const target = Context.create()

  await assertRejects(() => resolved.mount(target), Error, "no build")
  await target.fiber.dispose()
})

/** Árbol padre mínimo: lo que la capacidad `subagent` inyecta, más su composición. */
async function parentTree(options: {
  readonly llm: Llm
  readonly tools?: readonly ToolDefinition[]
  readonly approval?: boolean
  readonly mode?: ExecutionMode
  readonly policy?: ApprovalPolicy
}): Promise<Context> {
  const ctx = Context.create()
  const containment: ContainmentService = {
    mode: options.mode ?? "full",
    enforcement: "none",
    backend: "none",
    denialSignatures: [],
    confine: (spec) => ({ command: spec.command, args: spec.args }),
  }
  await ctx.use(eventsComponent()).await()
  await ctx.use(llmProvider(options.llm)).await()
  await ctx.use(toolsProvider([...(options.tools ?? [])])).await()
  await ctx.use(memorySessionProvider()).await()
  await ctx.use(promptComponent()).await()
  await ctx.use(containmentProvider(containment)).await()
  if (options.approval !== false) {
    await ctx.use(approvalComponent(options.policy === undefined ? {} : { policy: options.policy }))
      .await()
  }
  return ctx
}

/**
 * Puerto escribible en memoria para los presets: un workspace vacío, `writeFileAtomic` y `remove`.
 *
 * No implementa directorios, movimiento ni enlaces, así que el preset monta solo las familias de
 * escritura y bytes (D252).
 */
function recordingPort(): {
  readonly port: LocalFileSystemPort
  readonly files: Map<string, string>
  readonly writes: string[]
} {
  const files = new Map<string, string>()
  const writes: string[] = []
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const port: LocalFileSystemPort = {
    pathStyle: "posix",
    realPath: (path) => {
      if (path === "/workspace" || files.has(path)) return Promise.resolve(path)
      throw new Deno.errors.NotFound(path)
    },
    stat: (path) => {
      if (path === "/workspace") {
        return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
      }
      const content = files.get(path)
      if (content === undefined) throw new Deno.errors.NotFound(path)
      return Promise.resolve({ size: content.length, isFile: true, isDirectory: false })
    },
    readFile: (path) => {
      const content = files.get(path)
      if (content === undefined) throw new Deno.errors.NotFound(path)
      return Promise.resolve(encoder.encode(content))
    },
    readDir: () => Promise.resolve([]),
    writeFileAtomic: (path, bytes, options) => {
      if (!options.replace && files.has(path)) throw new Deno.errors.AlreadyExists(path)
      files.set(path, decoder.decode(bytes))
      writes.push(path)
      return Promise.resolve(options.replace ? "replaced" : "created")
    },
    remove: (path) => {
      if (!files.delete(path)) throw new Deno.errors.NotFound(path)
      return Promise.resolve()
    },
  }
  return { port, files, writes }
}

/** Modelo simulado que responde en un paso y anota cada petición. */
function scriptedLlm(seen: LlmRequest[]): Llm {
  return {
    complete(request) {
      seen.push(request)
      return Promise.resolve({ content: "done", usage: { input: 7, output: 3 } })
    },
  }
}

Deno.test("un subagente corre con el llm del padre y devuelve salida y uso", async () => {
  const requests: LlmRequest[] = []
  const ctx = await parentTree({ llm: scriptedLlm(requests) })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()

  const result = await ctx.subagent.run({
    prompt: "resume el archivo",
    preset: "explore",
    signal: new AbortController().signal,
  })

  assertEquals(result, {
    output: "done",
    usage: { input: 7, output: 3 },
    stopReason: "completed",
  })
  // El transcript del hijo es efímero: el del padre no se toca.
  assertEquals(ctx.session.messages(), [])
  // El prompt del hijo lleva la declaración de ámbito, no el transcript del padre.
  const system = requests[0].messages.filter((message) => message.role === "system")
  assertEquals(system.length > 0, true)
  await ctx.fiber.dispose()
})

Deno.test("el hijo solo ve las tools que el preset hereda", async () => {
  const requests: LlmRequest[] = []
  const tools: ToolDefinition[] = [
    { name: "alpha", execute: () => "a" },
    { name: "beta", execute: () => "b" },
  ]
  const ctx = await parentTree({ llm: scriptedLlm(requests), tools })
  await ctx.use(subagentComponent({ presets: [preset({ tools: ["alpha"] })], kinds: [] })).await()

  await ctx.subagent.run({
    prompt: "usa alpha",
    preset: "explore",
    signal: new AbortController().signal,
  })

  assertEquals(requests[0].tools.map((tool) => tool.name), ["alpha"])
  await ctx.fiber.dispose()
})

Deno.test("el árbol del hijo se retira al terminar", async () => {
  let disposed = 0
  const probe: Component = {
    inject: [],
    provide: [],
    apply: async function* () {
      yield () => {
        disposed += 1
      }
    },
  }
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  await ctx.use(subagentComponent({ presets: [preset({ build: () => [probe] })], kinds: [] }))
    .await()

  await ctx.subagent.run({
    prompt: "trabaja",
    preset: "explore",
    signal: new AbortController().signal,
  })

  assertEquals(disposed, 1)
  await ctx.fiber.dispose()
})

Deno.test("el hijo hereda la contención del padre", async () => {
  let inherited: ContainmentService | undefined
  const probe: Component = {
    inject: ["containment"],
    provide: [],
    apply: async function* (ctx) {
      inherited = ctx.containment
      // Sin efectos que retirar: cede un no-op para que la fiber quede activa de forma explícita.
      yield () => {}
    },
  }
  const ctx = await parentTree({ llm: scriptedLlm([]), mode: "workspace-write" })
  const parent = ctx.get("containment") as ContainmentService
  await ctx.use(subagentComponent({ presets: [preset({ build: () => [probe] })], kinds: [] }))
    .await()

  await ctx.subagent.run({
    prompt: "trabaja",
    preset: "explore",
    signal: new AbortController().signal,
  })

  // El hijo monta el servicio del padre, no una copia: hereda el modo **y** el punto de
  // enforcement, así que su `shell` envuelve con el mismo backend.
  assertEquals(inherited === parent, true)
  assertEquals(inherited?.mode, "workspace-write")
  assertEquals(typeof inherited?.confine, "function")
  await ctx.fiber.dispose()
})

Deno.test("cancelar la señal del padre aborta al hijo", async () => {
  let started!: () => void
  const startedPromise = new Promise<void>((resolve) => started = resolve)
  const llm: Llm = {
    complete({ signal }) {
      started()
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    },
  }
  const ctx = await parentTree({ llm })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  const controller = new AbortController()

  const run = ctx.subagent.run({ prompt: "espera", preset: "explore", signal: controller.signal })
  await startedPromise
  controller.abort()

  assertEquals((await run).stopReason, "aborted")
  await ctx.fiber.dispose()
})

Deno.test("el hijo no abre solicitudes de aprobación en el bus del padre", async () => {
  const requests: LlmRequest[] = []
  const guarded: ToolDefinition = {
    name: "guarded",
    approval: () => ({ kind: "fs.write", summary: "write" }),
    execute: () => "wrote",
  }
  // Pide la tool guardada en el primer turno y responde en el segundo, ya con su resultado.
  let turn = 0
  const llm: Llm = {
    complete(request) {
      requests.push(request)
      turn += 1
      return Promise.resolve(
        turn === 1
          ? { content: "", toolCalls: [{ id: "call-1", name: "guarded", input: {} }] }
          : { content: "done", usage: { input: 4, output: 2 } },
      )
    },
  }
  // La política del padre es `ask`; el hijo la degrada a `deny` y no pregunta.
  const ctx = await parentTree({ llm, tools: [guarded] })
  const seen: string[] = []
  ctx.events.subscribe((event) => seen.push(event.type))
  await ctx.use(subagentComponent({ presets: [preset({ tools: ["guarded"] })], kinds: [] })).await()

  const result = await ctx.subagent.run({
    prompt: "escribe",
    preset: "explore",
    signal: new AbortController().signal,
  })

  assertEquals(result.stopReason, "completed")
  assertEquals(seen.includes("approval.requested"), false)
  // La tool se denegó: el hijo recibe el error como resultado de tool, no una concesión.
  const toolMessage = requests[1].messages.find((message) => message.role === "tool")
  assertEquals(toolMessage?.content.includes("denied"), true)
  await ctx.fiber.dispose()
})

Deno.test("la profundidad es 1: un preset que registra un subagente falla", async () => {
  const nested: Component = {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register({ name: "subagent_work", execute: () => "no" })
    },
  }
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  await ctx.use(
    subagentComponent({ presets: [preset({ build: () => [nested] })], kinds: [] }),
  ).await()

  await assertRejects(
    () =>
      ctx.subagent.run({
        prompt: "delega",
        preset: "explore",
        signal: new AbortController().signal,
      }),
    HarnessError,
    "depth is fixed at 1",
  )
  await ctx.fiber.dispose()
})

Deno.test("la tool de subagente delega en el servicio y rinde motivo y uso", async () => {
  const requests: LlmRequest[] = []
  const ctx = await parentTree({ llm: scriptedLlm(requests) })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  await ctx.use(subagentTool({ name: "subagent_explore", preset: "explore" })).await()

  const result = await ctx.tools.execute(
    "subagent_explore",
    { prompt: "busca el archivo" },
    new AbortController().signal,
  ) as string

  assertEquals(result.includes("done"), true)
  // El padre ve por qué terminó el hijo y cuánto costó, aunque su transcript sea efímero.
  assertEquals(result.includes("[subagent_explore: completed · 7 in / 3 out]"), true)
  await ctx.fiber.dispose()
})

Deno.test("el esquema de la tool no expone preset, cupo ni profundidad", async () => {
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  await ctx.use(subagentTool({ name: "subagent_explore", preset: "explore" })).await()

  const summary = ctx.tools.list().find((tool) => tool.name === "subagent_explore")
  const schema = summary?.inputSchema as {
    readonly properties?: Readonly<Record<string, unknown>>
    readonly required?: readonly string[]
  }
  // Solo la tarea: ni preset, ni profundidad, ni cupo, ni política.
  assertEquals(Object.keys(schema.properties ?? {}), ["prompt", "tasks"])
  assertEquals(schema.required, undefined)
  await ctx.fiber.dispose()
})

Deno.test("un prompt vacío en la tool falla cerrado", async () => {
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  await ctx.use(subagentTool({ name: "subagent_explore", preset: "explore" })).await()

  await assertRejects(
    () => ctx.tools.execute("subagent_explore", { prompt: "  " }, new AbortController().signal),
    HarnessError,
    "non-empty task text",
  )
  await ctx.fiber.dispose()
})

Deno.test("un preset que monta la capacidad de subagente viola la profundidad 1", async () => {
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  const nested = subagentComponent({ presets: [], kinds: [] })
  await ctx.use(
    subagentComponent({ presets: [preset({ build: () => [nested] })], kinds: [] }),
  ).await()

  await assertRejects(
    () =>
      ctx.subagent.run({
        prompt: "delega",
        preset: "explore",
        signal: new AbortController().signal,
      }),
    HarnessError,
    "cannot mount the subagent capability",
  )
  await ctx.fiber.dispose()
})

/** Config de la sesión padre, como la entrega el store a cada componente de la composición. */
function parentConfig(id = "parent-1"): SessionConfig {
  const containment: ContainmentService = {
    mode: "full",
    enforcement: "none",
    backend: "none",
    denialSignatures: [],
    confine: (spec) => ({ command: spec.command, args: spec.args }),
  }
  return {
    id,
    createdAt: "2026-01-01T00:00:00.000Z",
    containment,
    workspace: "/workspace",
  }
}

/** Capacidad que autoriza en su servicio, como `fs`: la monta el preset en el árbol del hijo. */
function serviceAuthorizedTool(): Component {
  return {
    inject: ["approval", "tools"],
    provide: [],
    apply: async function* (ctx) {
      const tool: ToolDefinition = {
        name: "custom_write",
        // No se hereda: el preset la monta donde corre.
        authority: "service",
        execute: async () => {
          const decision = await ctx.approval.authorize({
            sessionId: "child",
            kind: "fs.write",
            tool: "custom_write",
            input: null,
            summary: "write",
          })
          return decision.outcome
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

Deno.test("la capacidad del preset autoriza con el approval del hijo, en nombre del padre", async () => {
  const run = async (verdict: "allow" | "deny") => {
    const calls: { kind: string; sessionId: string }[] = []
    const policy: ApprovalPolicy = (context) => {
      calls.push({ kind: context.kind, sessionId: context.sessionId })
      return context.kind === "fs.write" ? verdict : "ask"
    }
    let turn = 0
    const llm: Llm = {
      complete() {
        turn += 1
        return Promise.resolve(
          turn === 1
            ? { content: "", toolCalls: [{ id: "call-1", name: "custom_write", input: {} }] }
            : { content: "listo" },
        )
      },
    }
    const ctx = await parentTree({ llm, policy })
    await ctx.use(
      subagentComponent({
        presets: [preset({ kinds: ["fs.write"], build: () => [serviceAuthorizedTool()] })],
        kinds: ["fs.write"],
      }),
      parentConfig(),
    ).await()

    const result = await ctx.subagent.run({
      prompt: "escribe",
      preset: "explore",
      signal: new AbortController().signal,
    })
    await ctx.fiber.dispose()
    return { result, calls }
  }

  // El padre deniega: el hijo deniega. El padre permite: el hijo permite. La decisión se consulta
  // siempre en nombre de la sesión del padre, aunque la capacidad corra en el árbol del hijo.
  const denied = await run("deny")
  assertEquals(denied.result.stopReason, "completed")
  assertEquals(denied.calls, [{ kind: "fs.write", sessionId: "parent-1" }])
  assertEquals(denied.result.output, "listo")

  const allowed = await run("allow")
  assertEquals(allowed.calls, [{ kind: "fs.write", sessionId: "parent-1" }])
  assertEquals(allowed.result.output, "listo")
})

Deno.test("la entrada delegating monta la capacidad y las tools de sus presets", async () => {
  const disk: LocalFileSystemPort = {
    pathStyle: "posix",
    realPath: (path) => Promise.resolve(path),
    stat: () => Promise.reject(new Error("the tree is only mounted")),
    readFile: () => Promise.reject(new Error("the tree is only mounted")),
    readDir: () => Promise.reject(new Error("the tree is only mounted")),
    // `writable: true` en el preset `work` exige un puerto que sepa escribir; no se llama aquí.
    writeFileAtomic: () => Promise.reject(new Error("the tree is only mounted")),
    remove: () => Promise.reject(new Error("the tree is only mounted")),
  }
  const entry = delegatingComposition({
    workspace: "/workspace",
    fileSystem: disk,
    pathPort: disk,
    instructions: false,
  })
  const ctx = Context.create()
  const config = parentConfig()
  await ctx.use(eventsComponent(), config).await()
  await ctx.use(llmProvider(scriptedLlm([])), config).await()
  await ctx.use(toolsProvider([]), config).await()
  await ctx.use(memorySessionProvider(), config).await()
  await ctx.use(promptComponent(), config).await()
  await ctx.use(containmentProvider(config.containment), config).await()
  for (const node of entry.build({})) {
    await ctx.use(node.component, config).await()
  }

  const names = ctx.tools.list().map((tool) => tool.name)
  assertEquals(names.includes("subagent_explore"), true)
  assertEquals(names.includes("subagent_work"), true)
  assertEquals(ctx.get("subagent") !== undefined, true)
  await ctx.fiber.dispose()
})

Deno.test("el preset work escribe en el hijo con su política de observación (E17.2)", async () => {
  const { port, files, writes } = recordingPort()
  // El primer turno del hijo pide escribir; el segundo cierra. Sin la política de observación del
  // preset, la escritura fallaría cerrada (D243).
  let turn = 0
  const llm: Llm = {
    complete() {
      turn += 1
      if (turn === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{
            id: "call-1",
            name: "write_file",
            input: { path: "new.txt", content: "hola" },
          }],
        })
      }
      return Promise.resolve({ content: "listo" })
    },
  }
  const ctx = await parentTree({ llm, policy: () => "allow" })
  const entry = delegatingComposition({
    workspace: "/workspace",
    fileSystem: port,
    pathPort: port,
    instructions: false,
  })
  const config = parentConfig()
  for (const node of entry.build({})) await ctx.use(node.component, config).await()
  try {
    const result = await ctx.tools.execute("subagent_work", { prompt: "escribe" })
    assertEquals(writes, ["/workspace/new.txt"])
    assertEquals(files.get("/workspace/new.txt"), "hola")
    assertEquals(typeof result, "string")
    assertEquals((result as string).includes("listo"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el preset explore no ve ninguna tool de mutación (E17.3)", async () => {
  const { port } = recordingPort()
  const requests: LlmRequest[] = []
  const llm: Llm = {
    complete(request) {
      requests.push(request)
      return Promise.resolve({ content: "listo" })
    },
  }
  const ctx = await parentTree({ llm, policy: () => "allow" })
  const entry = delegatingComposition({
    workspace: "/workspace",
    fileSystem: port,
    pathPort: port,
    instructions: false,
  })
  const config = parentConfig()
  for (const node of entry.build({})) await ctx.use(node.component, config).await()
  try {
    await ctx.tools.execute("subagent_explore", { prompt: "mira" })
    const names = (requests[0]?.tools ?? []).map((tool) => tool.name)
    assertEquals(names.includes("read_file"), true)
    assertEquals(names.includes("list_dir"), true)
    for (
      const mutation of [
        "write_file",
        "edit_file",
        "remove_path",
        "make_dir",
        "move_path",
        "create_symlink",
        "write_binary_file",
      ]
    ) {
      assertEquals(names.includes(mutation), false, `${mutation} must not reach explore`)
    }
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el cupo pone en cola al segundo hijo", async () => {
  const starts: string[] = []
  let releaseFirst!: () => void
  const firstStarted = new Promise<void>((resolve) => releaseFirst = resolve)
  const llm: Llm = {
    complete({ messages, signal }) {
      const prompt = messages.find((message) => message.role === "user")?.content ?? ""
      starts.push(prompt)
      if (prompt === "a") {
        releaseFirst()
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        })
      }
      return Promise.resolve({ content: "listo" })
    },
  }
  const ctx = await parentTree({ llm })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [], maxConcurrent: 1 })).await()
  const controller = new AbortController()

  const first = ctx.subagent.run({ prompt: "a", preset: "explore", signal: controller.signal })
  await firstStarted
  // El segundo espera turno: no arranca su modelo mientras el primero está vivo.
  const second = ctx.subagent.run({
    prompt: "b",
    preset: "explore",
    signal: new AbortController().signal,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assertEquals(starts, ["a"])

  controller.abort()
  assertEquals((await first).stopReason, "aborted")
  assertEquals((await second).stopReason, "completed")
  assertEquals(starts, ["a", "b"])
  await ctx.fiber.dispose()
})

Deno.test("el subagente no corta a los 20 pasos: su tope por defecto es 250 (D308)", async () => {
  let calls = 0
  const llm: Llm = {
    complete() {
      calls += 1
      if (calls <= 21) {
        return Promise.resolve({
          content: `paso ${calls}`,
          toolCalls: [{ id: `call-${calls}`, name: "noop", input: {} }],
        })
      }
      return Promise.resolve({ content: "fin" })
    },
  }
  const ctx = await parentTree({ llm, tools: [{ name: "noop", execute: () => "ok" }] })
  await ctx.use(subagentComponent({
    presets: [preset({ tools: ["noop"] })],
    kinds: [],
    maxConcurrent: 1,
  })).await()

  const result = await ctx.subagent.run({
    prompt: "trabaja",
    preset: "explore",
    signal: new AbortController().signal,
  })

  // El doble pide tools más veces que el tope viejo: sin `maxTurns` explícito el hijo sigue hasta
  // que el modelo responde sin llamadas.
  assertEquals(result.stopReason, "completed")
  assertEquals(result.output, "fin")
  assertEquals(calls, 22)
  await ctx.fiber.dispose()
})

Deno.test("tasks reparte el fan-out y agrega en orden de tarea", async () => {
  const llm: Llm = {
    complete({ messages }) {
      const prompt = messages.find((message) => message.role === "user")?.content ?? ""
      // La primera tarea tarda más: la agregación no puede depender del orden de llegada.
      return new Promise((resolve) => {
        setTimeout(
          () => resolve({ content: `hecho:${prompt}`, usage: { input: 1, output: 2 } }),
          prompt === "uno" ? 15 : 0,
        )
      })
    },
  }
  const ctx = await parentTree({ llm })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  await ctx.use(subagentTool({ name: "subagent_explore", preset: "explore" })).await()

  const result = await ctx.tools.execute(
    "subagent_explore",
    { tasks: ["uno", "dos", "tres"] },
    new AbortController().signal,
  ) as string

  const first = result.indexOf("hecho:uno")
  const second = result.indexOf("hecho:dos")
  const third = result.indexOf("hecho:tres")
  assertEquals(first >= 0 && first < second && second < third, true)
  assertEquals(result.includes("## Task 1"), true)
  // El uso se suma al final: tres tareas de 1 in / 2 out.
  assertEquals(result.includes("[subagent_explore: 3 tasks · 3 in / 6 out]"), true)
  await ctx.fiber.dispose()
})

Deno.test("el fan-out no pasa de cuatro tareas ni mezcla prompt con tasks", async () => {
  const ctx = await parentTree({ llm: scriptedLlm([]) })
  await ctx.use(subagentComponent({ presets: [preset()], kinds: [] })).await()
  await ctx.use(subagentTool({ name: "subagent_explore", preset: "explore" })).await()
  const signal = new AbortController().signal

  await assertRejects(
    () => ctx.tools.execute("subagent_explore", { tasks: ["1", "2", "3", "4", "5"] }, signal),
    HarnessError,
    "at most 4 tasks",
  )
  await assertRejects(
    () => ctx.tools.execute("subagent_explore", { prompt: "a", tasks: ["b"] }, signal),
    HarnessError,
    "not both",
  )
  await ctx.fiber.dispose()
})
