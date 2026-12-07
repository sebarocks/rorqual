/**
 * Pruebas de la entrega 6.5: política viva, metadata de operación y reversibilidad.
 *
 * Los puertos son falsos —filesystem, procesos y red en memoria—, así que ninguna prueba necesita
 * `--allow-read`, `--allow-run` ni `--allow-net`. La sesión usa el store real con un filesystem en
 * memoria porque lo que se comprueba ahí es el registro `operation` del `.jsonl` y que la sesión se
 * relea sin perder mensajes.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type CommandRunner,
  type CommandRunOutput,
  type CommandRunSpec,
  eventsComponent,
  type FileSystemStat,
  fsProvider,
  fsTools,
  HarnessError,
  HarnessErrorCode as Codes,
  type Llm,
  localFileSystemBackend,
  type LocalFileSystemPort,
  type OperationMetadata,
  shellProvider,
  toolsProvider,
  veto,
  type WebFetchOutput,
  type WebFetchPort,
  webProvider,
} from "../mod.ts"
import {
  echoLlm,
  installBase,
  installStorage,
  MemorySessionFileSystem,
  nextEvent,
} from "./support/harness.ts"
import "../src/contracts.ts"

const encoder = new TextEncoder()

/** Filesystem en memoria: solo rutas absolutas, que es lo que usan estas pruebas. */
class MemoryFs implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly #files = new Map<string, Uint8Array>()
  readonly #directories = new Set<string>(["/"])

  addFile(path: string, content: string): this {
    this.#files.set(path, encoder.encode(content))
    const segments = path.split("/").filter(Boolean)
    for (let index = 0; index < segments.length; index++) {
      this.#directories.add(`/${segments.slice(0, index + 1).join("/")}`)
    }
    return this
  }

  addDirectory(path: string): this {
    this.#directories.add(path)
    return this
  }

  realPath(path: string): Promise<string> {
    return Promise.resolve(path)
  }

  stat(path: string): Promise<FileSystemStat> {
    const file = this.#files.get(path)
    if (file !== undefined) {
      return Promise.resolve({ size: file.byteLength, isFile: true, isDirectory: false })
    }
    if (this.#directories.has(path)) {
      return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
    }
    return Promise.reject(new Deno.errors.NotFound())
  }

  readFile(path: string): Promise<Uint8Array> {
    const file = this.#files.get(path)
    return file === undefined ? Promise.reject(new Deno.errors.NotFound()) : Promise.resolve(file)
  }

  readDir(path: string): Promise<readonly string[]> {
    const prefix = path.endsWith("/") ? path : `${path}/`
    const names = new Set<string>()
    for (const key of [...this.#files.keys(), ...this.#directories]) {
      if (!key.startsWith(prefix) || key === path) continue
      const rest = key.slice(prefix.length)
      if (rest === "" || rest.includes("/")) continue
      names.add(rest)
    }
    return Promise.resolve([...names])
  }
}

/** Runner falso: registra cada orden y devuelve una salida guionizable. */
class FakeRunner implements CommandRunner {
  readonly specs: CommandRunSpec[] = []
  readonly stdout: string

  constructor(stdout = "ok\n") {
    this.stdout = stdout
  }

  run(spec: CommandRunSpec): Promise<CommandRunOutput> {
    this.specs.push(spec)
    return Promise.resolve({
      code: 0,
      stdout: encoder.encode(this.stdout),
      stderr: new Uint8Array(),
    })
  }
}

/** Puerto de red falso: registra cada petición y devuelve un cuerpo fijo. */
class FakePort implements WebFetchPort {
  readonly requests: { readonly url: string; readonly method: string }[] = []
  readonly body: string

  constructor(body = "hola") {
    this.body = body
  }

  fetch(
    url: string,
    init: {
      readonly method: string
      readonly headers: Readonly<Record<string, string>>
      readonly body?: string
      readonly signal: AbortSignal
    },
  ): Promise<WebFetchOutput> {
    this.requests.push({ url, method: init.method })
    const bytes = encoder.encode(this.body)
    return Promise.resolve({
      status: 200,
      statusText: "OK",
      url,
      headers: [["content-type", "text/plain"]],
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      }),
    })
  }
}

const SESSION_CONFIG = { id: "test-session", createdAt: "2026-01-01T00:00:00.000Z" }

/** Contexto con bus y un componente: la base de las pruebas de capacidad suelta. */
async function busContext(...components: readonly Component[]): Promise<Context> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  for (const component of components) await ctx.use(component, SESSION_CONFIG).await()
  return ctx
}

/** Observa el hook de auditoría y devuelve la lista donde se acumula. */
function observeOperations(ctx: Context): OperationMetadata[] {
  const seen: OperationMetadata[] = []
  ctx.events.on("capability.operation", (metadata) => {
    seen.push(metadata)
  })
  return seen
}

/** Contexto con un registro de tools sobre el bus (el seam de la 6.2/6.5). */
async function toolsContext(): Promise<Context> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    toolsProvider([
      { name: "leak", description: "returns a secret", execute: () => "secret" },
    ], { events: ctx.events, sessionId: "test-session" }),
  ).await()
  return ctx
}

/** LLM que llama una tool en el primer turno y contesta en el segundo. */
function toolCallLlm(name: string, input: unknown): Llm {
  let calls = 0
  return {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name, input }] }
          : { content: "done" },
      )
    },
  }
}

Deno.test("fs.update cambia el límite y la operación siguiente lo ve", async () => {
  const files = new MemoryFs()
    .addFile("/ws/notes.txt", "hola")
    .addFile("/ws/other.txt", "chau")
  const ctx = await busContext(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      maxBytes: 4,
    }),
  )
  try {
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    ctx.fs.update({ maxBytes: 2 })
    assertEquals(ctx.fs.limits, { maxBytes: 2, maxEntries: 1000 })
    const error = await assertRejects(() => ctx.fs.readTextFile("notes.txt"), HarnessError)
    assertEquals(error.code, Codes.TOO_LARGE)
    ctx.fs.update({ maxBytes: 100 })
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    // `maxEntries` es la otra mitad de la política viva y se lee por su propio camino.
    ctx.fs.update({ maxEntries: 1 })
    const listing = await assertRejects(() => ctx.fs.listDirectory("."), HarnessError)
    assertEquals(listing.code, Codes.TOO_LARGE)
    ctx.fs.update({ maxEntries: 10 })
    assertEquals((await ctx.fs.listDirectory(".")).length, 2)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("update rechaza identidad, proveedor y valores inválidos", async () => {
  const files = new MemoryFs()
  const ctx = await busContext(
    fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }) }),
  )
  try {
    assertThrows(
      () => ctx.fs.update({ roots: ["/other"] } as never),
      TypeError,
      "does not accept",
    )
    assertThrows(
      () => ctx.fs.update({ fileSystem: files } as never),
      TypeError,
      "does not accept",
    )
    assertThrows(() => ctx.fs.update(null as never), TypeError, "policy object")
    assertThrows(() => ctx.fs.update({ maxBytes: 0 }), RangeError, "positive integer")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una actualización de política no cruza de sesión", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  // El mismo `Component` montado dos veces, como hace el store con la composición de la sesión.
  const provider = fsProvider({
    backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
    maxBytes: 2,
  })
  const a = await busContext(provider)
  const b = await busContext(provider)
  try {
    a.fs.update({ maxBytes: 100 })
    assertEquals(a.fs.limits.maxBytes, 100)
    assertEquals(b.fs.limits.maxBytes, 2)
    assertEquals(await a.fs.readTextFile("notes.txt"), "hola")
    const error = await assertRejects(() => b.fs.readTextFile("notes.txt"), HarnessError)
    assertEquals(error.code, Codes.TOO_LARGE)
  } finally {
    await a.fiber.dispose()
    await b.fiber.dispose()
  }
})

Deno.test("approval.update cambia la autoridad y la operación siguiente lo ve", async () => {
  const ctx = await busContext(approvalComponent({ policy: () => "deny" }))
  const operation = { sessionId: "test-session", kind: "shell", summary: "echo" }
  try {
    assertEquals((await ctx.approval.authorize(operation)).outcome, "denied")
    ctx.approval.update({ policy: () => "allow" })
    assertEquals((await ctx.approval.authorize(operation)).outcome, "allowed")
    ctx.approval.update({ policy: () => "deny" })
    assertEquals((await ctx.approval.authorize(operation)).outcome, "denied")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("approval.update cambia el plazo y el desenlace por defecto", async () => {
  const ctx = await busContext(approvalComponent({ policy: () => "ask", timeoutMs: 60_000 }))
  try {
    ctx.approval.update({ timeoutMs: 10, defaultOutcome: "cancelled" })
    const decision = await ctx.approval.authorize({
      sessionId: "test-session",
      kind: "shell",
      summary: "echo",
    })
    assertEquals(decision.outcome, "cancelled")
    assert(decision.reason?.includes("10 ms") === true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("approval.update rechaza la identidad del provider", async () => {
  const ctx = await busContext(approvalComponent())
  try {
    assertThrows(
      () => ctx.approval.update({ createId: () => "x" } as never),
      TypeError,
      "does not accept",
    )
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("shell.update cambia el plazo y el tope de salida vivos", async () => {
  const runner = new FakeRunner("salida larga")
  const paths = new MemoryFs().addDirectory("/ws")
  const ctx = await busContext(
    approvalComponent({ policy: () => "allow" }),
    shellProvider({
      commands: ["echo"],
      cwdRoots: ["/ws"],
      runner,
      fileSystem: paths,
      timeoutMs: 60_000,
      maxOutputBytes: 100,
    }),
  )
  try {
    ctx.shell.update({ timeoutMs: 5_000, maxOutputBytes: 4 })
    assertEquals(ctx.shell.limits, { timeoutMs: 5_000, maxOutputBytes: 4 })
    const result = await ctx.shell.run({ command: "echo", args: ["hi"] })
    assertEquals(result.stdout, "sali")
    assertEquals(result.truncated, true)
    assertEquals(runner.specs.length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("web.update cambia el tope de cuerpo vivo", async () => {
  const port = new FakePort("hola mundo")
  const ctx = await busContext(
    approvalComponent({ policy: () => "allow" }),
    webProvider({
      hosts: ["api.example.com"],
      methods: ["GET", "POST"],
      fetch: port,
      maxBytes: 100,
    }),
  )
  try {
    assertEquals((await ctx.web.fetch({ url: "https://api.example.com/" })).text, "hola mundo")
    ctx.web.update({ maxBytes: 4 })
    assertEquals(ctx.web.limits.maxBytes, 4)
    const response = await ctx.web.fetch({ url: "https://api.example.com/" })
    assertEquals(response.text, "hola")
    assertEquals(response.truncated, true)
    assertEquals(response.bytes, 4)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("fs emite su clase reversible por operación", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const seen = observeOperations(ctx)
  await ctx.use(
    fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }) }),
  ).await()
  try {
    await ctx.fs.readTextFile("notes.txt")
    await ctx.fs.listDirectory(".")
    await ctx.fs.stat("notes.txt")
    assertEquals(seen, [
      { service: "fs", operation: "readTextFile", reversibility: "reversible" },
      { service: "fs", operation: "listDirectory", reversibility: "reversible" },
      { service: "fs", operation: "stat", reversibility: "reversible" },
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una operación denegada por la política no emite metadata", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola").addFile("/etc/passwd", "x")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const seen = observeOperations(ctx)
  await ctx.use(
    fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }) }),
  ).await()
  try {
    const error = await assertRejects(() => ctx.fs.readTextFile("/etc/passwd"), HarnessError)
    assertEquals(error.code, Codes.OUTSIDE_ROOTS)
    assertEquals(seen, [])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("shell emite su clase irreversible antes de lanzar el proceso", async () => {
  const paths = new MemoryFs().addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: () => "deny" })).await()
  const seen = observeOperations(ctx)
  await ctx.use(
    shellProvider({
      commands: ["echo"],
      cwdRoots: ["/ws"],
      runner: new FakeRunner(),
      fileSystem: paths,
    }),
    SESSION_CONFIG,
  ).await()
  try {
    // Denegado: no hay proceso ni registro.
    await assertRejects(() => ctx.shell.run({ command: "echo" }), HarnessError)
    assertEquals(seen, [])
    ctx.approval.update({ policy: () => "allow" })
    await ctx.shell.run({ command: "echo" })
    assertEquals(seen, [{ service: "shell", operation: "run", reversibility: "irreversible" }])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("web distingue la clase de una lectura y de una mutación", async () => {
  const port = new FakePort()
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  const seen = observeOperations(ctx)
  await ctx.use(
    webProvider({
      hosts: ["api.example.com"],
      methods: ["GET", "POST"],
      fetch: port,
    }),
    SESSION_CONFIG,
  ).await()
  try {
    await ctx.web.fetch({ url: "https://api.example.com/" })
    await ctx.web.fetch({ url: "https://api.example.com/", method: "POST", body: "x" })
    assertEquals(seen, [
      { service: "web", operation: "fetch", reversibility: "reversible" },
      { service: "web", operation: "fetch", reversibility: "irreversible" },
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la metadata de operación no entra en el stream de transporte", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }) }),
  ).await()
  const stream = ctx.events.stream()
  try {
    await ctx.fs.readTextFile("notes.txt")
    // Ningún evento: la auditoría viaja por el hook in-process y el contrato del stream no cambia.
    assertEquals(ctx.events.lastSeq(), 0)
  } finally {
    stream.close()
    await ctx.fiber.dispose()
  }
})

Deno.test("la descripción de la tool refleja el límite vivo", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      maxBytes: 4,
    }),
  ).await()
  await ctx.use(fsTools()).await()
  try {
    const before = ctx.tools.list().find((tool) => tool.name === "read_file")?.description ?? ""
    assert(before.includes("at most 4 bytes"), before)
    ctx.fs.update({ maxBytes: 2048 })
    const after = ctx.tools.list().find((tool) => tool.name === "read_file")?.description ?? ""
    assert(after.includes("at most 2048 bytes"), after)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el log de sesión registra la clase de cada operación y la sesión se relee", async () => {
  const files = new MemoryFs().addFile("/workspace/notes.txt", "hola")
  const log = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, log, {
    composition: [
      fsProvider({ backend: localFileSystemBackend({ roots: ["/workspace"], fileSystem: files }) }),
      agentComponent(),
    ],
  })
  let id = ""
  try {
    const session = await ctx.sessionStore.create()
    id = session.id
    await session.session.append({ role: "user", content: "hola" })
    const fs = session.service("fs")
    assert(fs !== undefined)
    await fs.readTextFile("notes.txt")
  } finally {
    await ctx.fiber.dispose()
  }

  const content = await log.readTextFile(`sessions/${id}.jsonl`)
  assert(content !== undefined)
  const records = content.trim().split("\n").map((line) => JSON.parse(line))
  // La identidad de la entrada es del árbol (v2) y es volátil; aquí importa la auditoría.
  assertEquals(
    records
      .filter((record) => record.type === "operation")
      .map(({ service, operation, reversibility }) => ({ service, operation, reversibility })),
    [{ service: "fs", operation: "readTextFile", reversibility: "reversible" }],
  )
  assertEquals(records.filter((record) => record.type === "message").length, 1)

  // El lector salta el registro de auditoría: la sesión se restaura con sus mensajes y sin cuarentena.
  const restored = Context.create()
  await installBase(restored, echoLlm())
  await installStorage(restored, log)
  try {
    assertEquals(restored.sessionStore.quarantined(), [])
    assertEquals(restored.sessionStore.history(id), [{ role: "user", content: "hola" }])
  } finally {
    await restored.fiber.dispose()
  }
})

Deno.test("una emisión malformada no envenena el log", async () => {
  const files = new MemoryFs().addFile("/workspace/notes.txt", "hola")
  const log = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, log, {
    composition: [
      fsProvider({ backend: localFileSystemBackend({ roots: ["/workspace"], fileSystem: files }) }),
      agentComponent(),
    ],
  })
  let id = ""
  try {
    const session = await ctx.sessionStore.create()
    id = session.id
    const events = session.service("events")
    assert(events !== undefined)
    // Un payload sin `operation` ni clase válida: el observador del store lo rechaza y lo cuenta.
    await events.serial("capability.operation", { service: "fs" } as never)
    const fs = session.service("fs")
    assert(fs !== undefined)
    await fs.readTextFile("notes.txt")
    assertEquals(ctx.events.observerErrors(), 1)
  } finally {
    await ctx.fiber.dispose()
  }
  const content = await log.readTextFile(`sessions/${id}.jsonl`)
  const records = (content ?? "").trim().split("\n").map((line) => JSON.parse(line))
  assertEquals(records.filter((record) => record.type === "operation").length, 1)
})

Deno.test("tools.post_execute sin observadores conserva el resultado", async () => {
  const ctx = await toolsContext()
  try {
    assertEquals(await ctx.tools.execute("leak", {}), "secret")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("tools.post_execute reemplaza el resultado", async () => {
  const ctx = await toolsContext()
  try {
    ctx.events.on("tools.post_execute", (value) => ({ ...value, result: "redacted" }))
    assertEquals(await ctx.tools.execute("leak", {}), "redacted")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("tools.post_execute veta el resultado como una operación no autorizada", async () => {
  const ctx = await toolsContext()
  try {
    ctx.events.on("tools.post_execute", () => veto("blocked by the auditor"))
    const error = await assertRejects(() => ctx.tools.execute("leak", {}), HarnessError)
    assertEquals(error.code, Codes.PERMISSION_DENIED)
    assert(error.message.includes("intercepted"), error.message)
    assert(error.message.includes("blocked by the auditor"), error.message)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un observador que lanza veta con crashed y no rompe la llamada de otra tool", async () => {
  const ctx = await toolsContext()
  try {
    ctx.events.on("tools.post_execute", () => {
      throw new Error("boom")
    })
    let calls = 0
    ctx.events.on("tools.post_execute", (value) => {
      calls += 1
      return value
    })
    const error = await assertRejects(() => ctx.tools.execute("leak", {}), HarnessError)
    assertEquals(error.code, Codes.PERMISSION_DENIED)
    assert(error.message.includes("observer failed"), error.message)
    // El segundo observador no llega a ver el valor: el waterfall se corta en el que lanzó.
    assertEquals(calls, 0)
    assertEquals(ctx.events.observerErrors(), 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin bus no hay intercepción de resultados", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([{ name: "leak", execute: () => "secret" }])).await()
  try {
    assertEquals(await ctx.tools.execute("leak", {}), "secret")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un resultado vetado llega al loop como mensaje tool y el run termina", async () => {
  const leakTool: Component = {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register({ name: "leak", execute: () => "secret" })
    },
  }
  const vetoResults: Component = {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.events.on("tools.post_execute", () => veto("not for the model"))
    },
  }
  const log = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("leak", {}))
  await installStorage(ctx, log, {
    composition: [leakTool, vetoResults, agentComponent()],
  })
  try {
    const session = await ctx.sessionStore.create()
    const run = await ctx.runManager.start(session.id, "go")
    const result = await run.done
    assertEquals(result.status, "completed")
    const toolMessage = session.session.messages().find((message) => message.role === "tool")
    assert(toolMessage !== undefined)
    assert(
      toolMessage.content.includes("intercepted") &&
        toolMessage.content.includes("not for the model"),
      toolMessage.content,
    )
    assertEquals(session.session.messages().at(-1)?.content, "done")
  } finally {
    await ctx.fiber.dispose()
  }
})

/** Puerto de red guionizado: un redirect en la primera llamada y un 200 en la segunda. */
class RedirectPort implements WebFetchPort {
  readonly requests: { readonly url: string; readonly method: string }[] = []

  fetch(
    url: string,
    init: {
      readonly method: string
      readonly headers: Readonly<Record<string, string>>
      readonly body?: string
      readonly signal: AbortSignal
    },
  ): Promise<WebFetchOutput> {
    this.requests.push({ url, method: init.method })
    if (this.requests.length === 1) {
      return Promise.resolve({
        status: 302,
        statusText: "Found",
        url,
        headers: [["location", "/next"]],
        body: null,
      })
    }
    const bytes = encoder.encode("ok")
    return Promise.resolve({
      status: 200,
      statusText: "OK",
      url,
      headers: [],
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      }),
    })
  }
}

/** Contexto con store de sesión sobre un log en memoria. */
async function sessionContext(
  log: MemorySessionFileSystem,
  composition: readonly Component[],
  llm: Llm = echoLlm(),
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, llm)
  await installStorage(ctx, log, { composition: [...composition] })
  return ctx
}

Deno.test("un observador de auditoría que lanza no tumba la operación", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  ctx.events.on("capability.operation", () => {
    throw new Error("audit is down")
  })
  await ctx.use(
    fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }) }),
  ).await()
  try {
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    assertEquals(ctx.events.observerErrors(), 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una actualización de autoridad no cruza de sesión", async () => {
  const provider = approvalComponent({ policy: () => "deny" })
  const a = await busContext(provider)
  const b = await busContext(provider)
  const operation = { sessionId: "test-session", kind: "shell", summary: "echo" }
  try {
    a.approval.update({ policy: () => "allow" })
    assertEquals((await a.approval.authorize(operation)).outcome, "allowed")
    assertEquals((await b.approval.authorize(operation)).outcome, "denied")
  } finally {
    await a.fiber.dispose()
    await b.fiber.dispose()
  }
})

Deno.test("una emisión no puede cambiar el tipo del registro de auditoría", async () => {
  const files = new MemoryFs().addFile("/workspace/notes.txt", "hola")
  const log = new MemorySessionFileSystem()
  const ctx = await sessionContext(log, [
    fsProvider({ backend: localFileSystemBackend({ roots: ["/workspace"], fileSystem: files }) }),
    agentComponent(),
  ])
  let id = ""
  try {
    const session = await ctx.sessionStore.create()
    id = session.id
    const events = session.service("events")
    assert(events !== undefined)
    // Un `type` propio en la metadata no puede sobrescribir el del registro: con el spread, este
    // caso escribía `{"type":"message"}` y la sesión quedaba en cuarentena (A1).
    await events.serial("capability.operation", {
      service: "fs",
      operation: "readTextFile",
      reversibility: "reversible",
      type: "message",
    } as never)
  } finally {
    await ctx.fiber.dispose()
  }
  const content = await log.readTextFile(`sessions/${id}.jsonl`)
  const records = (content ?? "").trim().split("\n").map((line) => JSON.parse(line))
  assertEquals(
    records
      .filter((record) => record.type === "operation")
      .map(({ service, operation, reversibility }) => ({ service, operation, reversibility })),
    [{ service: "fs", operation: "readTextFile", reversibility: "reversible" }],
  )

  const restored = Context.create()
  await installBase(restored, echoLlm())
  await installStorage(restored, log)
  try {
    assertEquals(restored.sessionStore.quarantined(), [])
  } finally {
    await restored.fiber.dispose()
  }
})

Deno.test("el registro de auditoría precede al mensaje que lo provoca", async () => {
  const files = new MemoryFs().addFile("/workspace/notes.txt", "hola")
  const log = new MemorySessionFileSystem()
  const ctx = await sessionContext(log, [
    fsProvider({ backend: localFileSystemBackend({ roots: ["/workspace"], fileSystem: files }) }),
    agentComponent(),
  ])
  let id = ""
  try {
    const session = await ctx.sessionStore.create()
    id = session.id
    const fs = session.service("fs")
    assert(fs !== undefined)
    await fs.readTextFile("notes.txt")
    await session.session.append({ role: "user", content: "hola" })
  } finally {
    await ctx.fiber.dispose()
  }
  const content = await log.readTextFile(`sessions/${id}.jsonl`)
  const types = (content ?? "").trim().split("\n").map((line) => JSON.parse(line).type)
  assertEquals(types, ["session", "operation", "message"])
})

Deno.test("el lector pone en cuarentena un registro de operación malformado", async () => {
  const log = new MemorySessionFileSystem()
  await log.appendTextFile(
    "sessions/bad.jsonl",
    [
      JSON.stringify({ type: "session", id: "bad", createdAt: "2026-01-01T00:00:00.000Z" }),
      JSON.stringify({ type: "operation", service: "fs" }),
    ].join("\n") + "\n",
  )
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, log)
  try {
    assertEquals(ctx.sessionStore.quarantined().map((entry) => entry.id), ["bad"])
    assertEquals(ctx.sessionStore.list(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una cadena de redirects registra una sola operación", async () => {
  const port = new RedirectPort()
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  const seen = observeOperations(ctx)
  await ctx.use(
    webProvider({
      hosts: ["api.example.com"],
      fetch: port,
    }),
    SESSION_CONFIG,
  ).await()
  try {
    const response = await ctx.web.fetch({ url: "https://api.example.com/" })
    assertEquals(response.redirects, 1)
    assertEquals(port.requests.length, 2)
    assertEquals(seen, [{ service: "web", operation: "fetch", reversibility: "reversible" }])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("web.update cambia el tope del cuerpo de la petición", async () => {
  const port = new FakePort()
  const ctx = await busContext(
    approvalComponent({ policy: () => "allow" }),
    webProvider({
      hosts: ["api.example.com"],
      methods: ["POST"],
      fetch: port,
    }),
  )
  try {
    ctx.web.update({ maxBodyBytes: 2 })
    const error = await assertRejects(
      () => ctx.web.fetch({ url: "https://api.example.com/", method: "POST", body: "abc" }),
      HarnessError,
    )
    assertEquals(error.code, Codes.TOO_LARGE)
    assertEquals(port.requests.length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un observador identidad de post_execute conserva el resultado", async () => {
  const ctx = await toolsContext()
  try {
    let seen = 0
    ctx.events.on("tools.post_execute", (value) => {
      seen += 1
      return value
    })
    assertEquals(await ctx.tools.execute("leak", {}), "secret")
    assertEquals(seen, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin resultado no hay intercepción: una llamada denegada no llega al waterfall", async () => {
  const ctx = await toolsContext()
  try {
    ctx.events.on("tools.pre_execute", (decision) => ({
      ...decision,
      outcome: "denied",
      reason: "not this time",
    }))
    let post = 0
    ctx.events.on("tools.post_execute", () => {
      post += 1
    })
    const error = await assertRejects(() => ctx.tools.execute("leak", {}), HarnessError)
    assertEquals(error.code, Codes.PERMISSION_DENIED)
    assertEquals(post, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un update no reprograma una solicitud ya pendiente", async () => {
  const ctx = await busContext(
    approvalComponent({ policy: () => "ask", timeoutMs: 60_000, createId: () => "pending-1" }),
  )
  try {
    const requested = nextEvent(ctx, "approval.requested")
    const pending = ctx.approval.authorize({
      sessionId: "test-session",
      kind: "shell",
      summary: "echo",
    })
    await requested
    assertEquals(ctx.approval.pending().map((request) => request.id), ["pending-1"])
    // El plazo de una solicitud en vuelo no se toca: la decisión la sigue resolviendo su id.
    ctx.approval.update({ timeoutMs: 5, defaultOutcome: "cancelled" })
    assertEquals(ctx.approval.resolve("pending-1", { outcome: "allowed" }), true)
    assertEquals((await pending).outcome, "allowed")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la instantánea de límites no es una referencia viva", async () => {
  const files = new MemoryFs().addFile("/ws/notes.txt", "hola")
  const ctx = await busContext(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      maxBytes: 4,
    }),
  )
  try {
    const snapshot = ctx.fs.limits as { maxBytes: number }
    snapshot.maxBytes = 1
    assertEquals(ctx.fs.limits.maxBytes, 4)
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
  } finally {
    await ctx.fiber.dispose()
  }
})
