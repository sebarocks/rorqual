/**
 * Pruebas del servidor ACP de extremo a extremo (M21.1, M21.3).
 *
 * Montan el componente real sobre el store real con un filesystem en memoria y un LLM simulado, y
 * hablan JSON-RPC crudo por líneas, que es lo que hace un editor. Cubren lo que rompe la integración:
 * la forma de `initialize`, el `cwd` que el proceso no puede honrar, el orden y la no duplicación de
 * las actualizaciones, el ciclo de una tool, la aprobación por las cuatro opciones, la cancelación y
 * el cierre idempotente.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  acpServerComponent,
  agentComponent,
  approvalComponent,
  eventsComponent,
  type Llm,
  llmProvider,
  type LlmRequest,
  type LlmResponse,
  modelsProvider,
  runManagerComponent,
  sessionStoreComponent,
  staticModels,
  tokenMeterComponent,
  type ToolApproval,
  type ToolDefinition,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import type { ContentBlock } from "../src/acp/protocol.ts"
import { mcpServersFromAcp } from "../src/acp/session.ts"
import {
  MemoryRuleStore,
  MemorySessionFileSystem,
  TEST_MODEL,
  withTimeout,
} from "./support/harness.ts"

const WORKSPACE = "/project"

/** Frame ya parseado del canal de salida. */
interface Frame {
  readonly id?: number | string | null
  readonly result?: Record<string, unknown>
  readonly error?: { readonly code: number; readonly message: string }
  readonly method?: string
  readonly params?: Record<string, unknown>
}

interface Harness {
  readonly ctx: Context
  /** Todas las líneas escritas en `stdout`, para la prueba de pureza. */
  readonly lines: string[]
  readonly executed: string[]
  /** Avisos escritos por el canal de diagnóstico, que es `stderr` en el proceso real. */
  readonly diagnostics: string[]
  /** Desenlace del servidor, capturado inmediatamente para evitar rechazos sin observar. */
  readonly outcome: Promise<unknown>
  send(message: unknown): void
  endInput(): void
  next(predicate?: (frame: Frame) => boolean): Promise<Frame>
  request(id: number, method: string, params: unknown): void
  initialize(): Promise<Frame>
  newSession(cwd?: string): Promise<string>
  /** Envía el prompt y devuelve su id y la marca de líneas desde la que hay que leer updates. */
  prompt(sessionId: string, text: string): { readonly id: number; readonly from: number }
  /** Actualizaciones emitidas desde una marca: el turno que se está probando. */
  updatesFrom(from: number): Record<string, unknown>[]
  dispose(): Promise<void>
}

/** Entrada controlable: el test empuja líneas cuando le conviene. */
function controllableInput(): {
  readonly lines: AsyncIterable<string>
  push(line: string): void
  end(): void
} {
  const queue: string[] = []
  let wake: (() => void) | undefined
  let done = false
  const signal = (): void => {
    const resolve = wake
    wake = undefined
    resolve?.()
  }
  const lines = (async function* () {
    while (true) {
      const line = queue.shift()
      if (line !== undefined) {
        yield line
        continue
      }
      if (done) return
      await new Promise<void>((resolve) => wake = resolve)
    }
  })()
  return {
    lines,
    push: (line) => {
      queue.push(line)
      signal()
    },
    end: () => {
      done = true
      signal()
    },
  }
}

interface MountOptions {
  readonly llm: Llm
  readonly tools?: readonly ToolDefinition[]
  readonly rules?: MemoryRuleStore
  /** Habilita el montaje de los servidores MCP del cliente (M23). */
  readonly clientMcp?: boolean
  readonly preflightError?: string
  /** Ventana de agrupación del texto en vuelo (M21.5). */
  readonly flushMs?: number
}

async function mount(options: MountOptions): Promise<Harness> {
  const ctx = Context.create()
  const input = controllableInput()
  const lines: string[] = []
  const executed: string[] = []
  const diagnostics: string[] = []
  let cursor = 0
  let wake: (() => void) | undefined
  const signal = (): void => {
    const resolve = wake
    wake = undefined
    resolve?.()
  }

  let nextId = 100
  const tools = (options.tools ?? []).map((tool) => ({
    ...tool,
    execute: (value: unknown, abortSignal?: AbortSignal) => {
      executed.push(tool.name)
      return tool.execute(value, abortSignal)
    },
  }))

  await ctx.use(eventsComponent()).await()
  await ctx.use(llmProvider(options.llm)).await()
  await ctx.use(
    modelsProvider(staticModels([{ ref: TEST_MODEL, llm: options.llm }], { default: TEST_MODEL })),
  ).await()
  await ctx.use(toolsProvider(tools)).await()
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem: new MemorySessionFileSystem(),
    workspace: WORKSPACE,
    ...(options.rules === undefined ? {} : { approvalRules: options.rules }),
    composition: [approvalComponent(), tokenMeterComponent(), agentComponent()],
  })).await()
  await ctx.use(runManagerComponent()).await()
  await ctx.use(acpServerComponent({
    stdin: (abortSignal) => {
      abortSignal.addEventListener("abort", input.end, { once: true })
      return input.lines
    },
    output: (line) => {
      lines.push(line)
      signal()
    },
    diagnostics: (line) => void diagnostics.push(line),
    workspace: WORKSPACE,
    pathStyle: "posix",
    clientMcp: options.clientMcp === true,
    ...(options.preflightError === undefined ? {} : { preflightError: options.preflightError }),
    ...(options.flushMs === undefined ? {} : { flushMs: options.flushMs }),
  })).await()

  const outcome = ctx.acp.run().then(() => undefined, (error: unknown) => error)

  const next = async (predicate?: (frame: Frame) => boolean): Promise<Frame> => {
    while (true) {
      for (; cursor < lines.length; cursor++) {
        const frame = JSON.parse(lines[cursor] as string) as Frame
        if (predicate === undefined || predicate(frame)) {
          cursor += 1
          return frame
        }
      }
      await new Promise<void>((resolve) => {
        wake = resolve
        if (cursor < lines.length) signal()
      })
    }
  }

  const send = (message: unknown): void => {
    input.push(JSON.stringify(message))
  }

  const harness: Harness = {
    ctx,
    lines,
    executed,
    diagnostics,
    outcome,
    send,
    endInput: input.end,
    next: (predicate) => withTimeout(next(predicate)),
    request: (id, method, params) => send({ jsonrpc: "2.0", id, method, params }),
    async initialize() {
      harness.request(1, "initialize", { protocolVersion: 1 })
      return await harness.next((frame) => frame.id === 1)
    },
    async newSession(cwd: string = WORKSPACE) {
      const id = nextId++
      harness.request(id, "session/new", { cwd, mcpServers: [] })
      const frame = await harness.next((candidate) => candidate.id === id)
      const sessionId = frame.result?.sessionId
      if (typeof sessionId !== "string") {
        throw new Error(`session/new failed: ${JSON.stringify(frame.error ?? frame.result)}`)
      }
      return sessionId
    },
    prompt(sessionId, text) {
      const id = nextId++
      // La marca se toma antes de enviar: todo lo que llegue después pertenece a este turno.
      const from = lines.length
      harness.request(id, "session/prompt", { sessionId, prompt: [{ type: "text", text }] })
      return { id, from }
    },
    updatesFrom(from) {
      return lines.slice(from)
        .map((line) => JSON.parse(line) as Frame)
        .filter((frame) => frame.method === "session/update")
        .map((frame) => frame.params?.update as Record<string, unknown>)
    },
    async dispose() {
      input.end()
      const result = await outcome
      await ctx.fiber.dispose()
      if (result !== undefined && options.preflightError === undefined) throw result
    },
  }
  return harness
}

/** LLM que streamea el texto por trozos y cierra con la respuesta agregada. */
function streamingLlm(parts: readonly string[]): Llm {
  return {
    complete: () => Promise.resolve({ content: parts.join("") }),
    async *stream() {
      for (const part of parts) yield { type: "content" as const, text: part }
      const response: LlmResponse = { content: parts.join("") }
      yield { type: "done" as const, response }
    },
  }
}

/** LLM que responde entero, sin streaming: el texto solo existe en el mensaje cerrado. */
function plainLlm(content: string): Llm {
  return { complete: () => Promise.resolve({ content }) }
}

/** LLM con respuestas preparadas, una por paso. */
function scriptedLlm(responses: readonly LlmResponse[]): Llm {
  let index = 0
  return {
    complete: () => Promise.resolve(responses[Math.min(index++, responses.length - 1)]),
  }
}

/** Tool que pide autorización, como `run_command` en el perfil de capacidades. */
function guardedTool(approval: ToolApproval): ToolDefinition {
  return {
    name: "run_command",
    description: "Ejecuta un comando permitido",
    approval: () => approval,
    execute: (input) => ({ command: (input as { command?: string }).command ?? "", ok: true }),
  }
}

Deno.test("initialize anuncia ACP v1 sin fork y con las capacidades del subconjunto", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const frame = await harness.initialize()
    const result = frame.result as {
      protocolVersion: number
      agentInfo: { name: string; version: string }
      agentCapabilities: Record<string, unknown>
      authMethods: unknown[]
    }
    assertEquals(result.protocolVersion, 1)
    assertEquals(result.agentInfo.name, "rorqual")
    assertEquals(result.authMethods, [])
    assertEquals(
      result.agentCapabilities.sessionCapabilities,
      { close: {}, list: {}, resume: {}, delete: {} },
    )
    assertEquals(
      result.agentCapabilities.promptCapabilities,
      { image: false, audio: false, embeddedContext: true },
    )
    assertEquals(result.agentCapabilities.loadSession, true)
    assert(!("fork" in (result.agentCapabilities.sessionCapabilities as object)))
  } finally {
    await harness.dispose()
  }
})

Deno.test("preflight responde al primer método de agente y termina sin esperar EOF", async () => {
  const message = "Configura un proveedor con rorqual config"
  for (const method of ["session/new", "session/load", "session/resume", "session/prompt"]) {
    const harness = await mount({ llm: plainLlm("hola"), preflightError: message })
    try {
      assertEquals((await harness.initialize()).error, undefined)
      harness.request(2, "session/list", {})
      assertEquals((await harness.next((frame) => frame.id === 2)).result?.sessions, [])
      // Una notificación no tiene respuesta y no consume el fallo.
      harness.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "x" } })
      harness.send({ jsonrpc: "2.0", id: "fallo", method, params: {} })
      const response = await harness.next((frame) => frame.id === "fallo")
      assertEquals(response.error, { code: -32603, message })
      const error = await withTimeout(harness.outcome)
      assert(error instanceof Error)
      assertEquals(error.message, message)
      assertEquals(harness.diagnostics, [message])
      assertEquals(harness.lines.map((line) => JSON.parse(line).jsonrpc), ["2.0", "2.0", "2.0"])
    } finally {
      await harness.dispose()
    }
  }
})

Deno.test("preflight responde aunque el cliente cierre la entrada inmediatamente", async () => {
  const message = "Configura un proveedor con rorqual config"
  const harness = await mount({ llm: plainLlm("hola"), preflightError: message })
  try {
    harness.request(1, "initialize", { protocolVersion: 1 })
    harness.request(2, "session/new", { cwd: WORKSPACE })
    harness.endInput()
    const error = await withTimeout(harness.outcome)
    assert(error instanceof Error)
    assertEquals(error.message, message)
    const frames = harness.lines.map((line) => JSON.parse(line) as Frame)
    assertEquals(frames.find((frame) => frame.id === 1)?.result?.protocolVersion, 1)
    assertEquals(frames.find((frame) => frame.id === 2)?.error, { code: -32603, message })
    assertEquals(harness.diagnostics, [message])
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/new rechaza un cwd que el proceso no puede honrar", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    harness.request(2, "session/new", { cwd: "/otro/proyecto", mcpServers: [] })
    const frame = await harness.next((candidate) => candidate.id === 2)
    assertEquals(frame.error?.code, -32602)
    assert(frame.error?.message.includes(WORKSPACE))
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/new acepta el workspace con separador final y mcpServers vacío", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    harness.request(2, "session/new", { cwd: "/project/", mcpServers: [] })
    const frame = await harness.next((candidate) => candidate.id === 2)
    assert(typeof frame.result?.sessionId === "string")
  } finally {
    await harness.dispose()
  }
})

Deno.test("los mcpServers del cliente se ignoran con aviso y la sesión nace igual", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    // Zed reenvía sus servidores MCP sin mirar la capacidad: rechazarlos dejaría el alta rota.
    harness.request(2, "session/new", {
      cwd: WORKSPACE,
      mcpServers: [
        { name: "fs", command: "/bin/mcp" },
        { name: "otro", command: "/bin/otro" },
      ],
    })
    const created = await harness.next((candidate) => candidate.id === 2)
    assert(typeof created.result?.sessionId === "string")
    const warning = harness.diagnostics.find((line) => line.includes("MCP server"))
    assert(warning !== undefined)
    assert(warning.includes("2 MCP server(s)"))
    assert(warning.includes("ignored"))
  } finally {
    await harness.dispose()
  }
})

Deno.test("con --client-mcp el alta no avisa de los servidores: se montan", async () => {
  const harness = await mount({ llm: plainLlm("hola"), clientMcp: true })
  try {
    harness.request(2, "session/new", {
      cwd: WORKSPACE,
      mcpServers: [{ name: "zed-fs", command: "/bin/mcp", args: ["--stdio"], env: [] }],
    })
    const created = await harness.next((candidate) => candidate.id === 2)
    assert(typeof created.result?.sessionId === "string")
    assertEquals(harness.diagnostics.filter((line) => line.includes("MCP server")), [])
  } finally {
    await harness.dispose()
  }
})

Deno.test("los servidores MCP del cliente se mapean a la forma de la sesión", () => {
  const notes: string[] = []
  const servers = mcpServersFromAcp([
    {
      name: "zed-fs",
      command: "/bin/mcp",
      args: ["--stdio"],
      env: [{ name: "TOKEN", value: "secreto" }],
    },
    // HTTP no se anuncia: se descarta con aviso, no rompe el alta.
    { type: "http", name: "remoto", url: "https://example.com/mcp", headers: [] },
    // El nombre se sanea a lo que acepta el catálogo, y el repetido se numera.
    { name: "con espacios", command: "/bin/otro" },
    { name: "con-espacios", command: "/bin/tercero" },
    // Un comando vacío no es un servidor.
    { name: "vacio", command: "" },
  ], (line) => notes.push(line))

  assertEquals(servers, [
    { name: "zed-fs", command: "/bin/mcp", args: ["--stdio"], env: { TOKEN: "secreto" } },
    { name: "con-espacios", command: "/bin/otro" },
    { name: "con-espacios-2", command: "/bin/tercero" },
  ])
  assertEquals(notes.length, 2)
  assert(notes.some((line) => line.includes("HTTP")))
  assert(notes.some((line) => line.includes("no command")))
})

Deno.test("session/new rechaza el systemPrompt y los directorios adicionales", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    harness.request(3, "session/new", {
      cwd: WORKSPACE,
      mcpServers: [],
      systemPrompt: { mode: "append", content: [{ type: "text", text: "sé breve" }] },
    })
    const prompt = await harness.next((candidate) => candidate.id === 3)
    assertEquals(prompt.error?.code, -32602)
    assert(prompt.error?.message.includes("systemPrompt"))

    harness.request(4, "session/new", {
      cwd: WORKSPACE,
      mcpServers: [],
      additionalDirectories: ["/otro"],
    })
    const directories = await harness.next((candidate) => candidate.id === 4)
    assertEquals(directories.error?.code, -32602)
    assert(directories.error?.message.includes("additionalDirectories"))
  } finally {
    await harness.dispose()
  }
})

Deno.test("el texto en vuelo se agrupa y llega antes de la respuesta", async () => {
  const harness = await mount({ llm: streamingLlm(["ho", "la ", "mundo"]) })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "saluda")
    const answer = await harness.next((frame) => frame.id === id)
    assertEquals(answer.result?.stopReason, "end_turn")
    // Los tres deltas caben en una ventana: un solo frame, y antes de la respuesta.
    const chunks = harness.updatesFrom(from)
    assertEquals(chunks.map((update) => update.sessionUpdate), ["agent_message_chunk"])
    assertEquals((chunks[0]?.content as { text: string }).text, "hola mundo")
  } finally {
    await harness.dispose()
  }
})

Deno.test("un delta lento abre su propio frame al vencer la ventana", async () => {
  const harness = await mount({
    llm: {
      complete: () => Promise.resolve({ content: "uno dos" }),
      async *stream() {
        yield { type: "content" as const, text: "uno " }
        // Más que la ventana de agrupación: el primer trozo sale sin esperar al segundo.
        await new Promise((resolve) => setTimeout(resolve, 25))
        yield { type: "content" as const, text: "dos" }
        yield { type: "done" as const, response: { content: "uno dos" } }
      },
    },
    flushMs: 1,
  })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "cuenta")
    await harness.next((frame) => frame.id === id)
    const texts = harness.updatesFrom(from)
      .filter((update) => update.sessionUpdate === "agent_message_chunk")
      .map((update) => (update.content as { text: string }).text)
    assertEquals(texts, ["uno ", "dos"])
  } finally {
    await harness.dispose()
  }
})

Deno.test("con ventana declarada el turno emite usage_update", async () => {
  const harness = await mount({
    llm: {
      // La ventana viene del proveedor, que es donde la pone el host con RORQUAL_CONTEXT_WINDOW.
      model: { name: "gpt-6-luna", contextWindow: 1_050_000 },
      complete: () => Promise.resolve({ content: "hola", usage: { input: 10, output: 5 } }),
    },
  })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "hola")
    await harness.next((frame) => frame.id === id)
    const usage = harness.updatesFrom(from).find((update) =>
      update.sessionUpdate === "usage_update"
    )
    assert(usage !== undefined, "el turno debe anunciar el uso del contexto")
    assertEquals(usage.size, 1_050_000)
    assert(typeof usage.used === "number" && (usage.used as number) > 0)
  } finally {
    await harness.dispose()
  }
})

Deno.test("un LLM sin streaming emite el texto una sola vez", async () => {
  const harness = await mount({ llm: plainLlm("sin stream") })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "hola")
    await harness.next((frame) => frame.id === id)
    const chunks = harness.updatesFrom(from).filter((update) =>
      update.sessionUpdate === "agent_message_chunk"
    )
    assertEquals(chunks.length, 1)
    assertEquals((chunks[0]?.content as { text: string }).text, "sin stream")
  } finally {
    await harness.dispose()
  }
})

Deno.test("solo las líneas de stdout son JSON-RPC: la pureza del canal", async () => {
  const harness = await mount({ llm: plainLlm("ok") })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "hola")
    await harness.next((frame) => frame.id === id)
    assert(harness.lines.length > 0)
    for (const line of harness.lines) {
      const parsed = JSON.parse(line) as { jsonrpc?: string }
      assertEquals(parsed.jsonrpc, "2.0")
      assert(!line.includes("\n"))
    }
  } finally {
    await harness.dispose()
  }
})

Deno.test("una tool se anuncia antes de ejecutarse y se cierra como completed", async () => {
  const harness = await mount({
    llm: scriptedLlm([
      { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: { command: "ls" } }] },
      { content: "listo" },
    ]),
    tools: [{
      name: "run_command",
      description: "Ejecuta un comando permitido",
      execute: () => ({ stdout: "a.txt" }),
    }],
  })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "lista")
    await harness.next((frame) => frame.id === id)
    const emitted = harness.updatesFrom(from)
    const open = emitted.find((update) => update.sessionUpdate === "tool_call")
    const close = emitted.find((update) => update.sessionUpdate === "tool_call_update")
    assert(open !== undefined && close !== undefined)
    assertEquals(open.toolCallId, "call-1")
    assertEquals(open.status, "in_progress")
    assertEquals(open.kind, "execute")
    assertEquals(close.status, "completed")
    assertEquals(harness.executed, ["run_command"])
  } finally {
    await harness.dispose()
  }
})

Deno.test("la aprobación viaja como request_permission y allow_once ejecuta la tool", async () => {
  const harness = await mount({
    llm: scriptedLlm([
      { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: { command: "ls" } }] },
      { content: "hecho" },
    ]),
    tools: [guardedTool({ kind: "shell", summary: "run ls" })],
  })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "lista")
    const permission = await harness.next((frame) => frame.method === "session/request_permission")
    const params = permission.params as {
      sessionId: string
      toolCall: { toolCallId: string }
      options: { optionId: string; kind: string }[]
    }
    assertEquals(params.sessionId, sessionId)
    assertEquals(params.toolCall.toolCallId, "call-1")
    // Sin almacén de reglas montado, los `always` no se ofrecen.
    assertEquals(params.options.map((option) => option.kind), ["allow_once", "reject_once"])
    harness.send({
      jsonrpc: "2.0",
      id: permission.id,
      result: { outcome: { outcome: "selected", optionId: "allow-once" } },
    })
    const answer = await harness.next((frame) => frame.id === id)
    assertEquals(answer.result?.stopReason, "end_turn")
    assertEquals(harness.executed, ["run_command"])
  } finally {
    await harness.dispose()
  }
})

Deno.test("con almacén de reglas se ofrecen los cuatro ámbitos y allow_always lo usa", async () => {
  const rules = new MemoryRuleStore()
  const harness = await mount({
    llm: scriptedLlm([
      { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: { command: "ls" } }] },
      { content: "hecho" },
    ]),
    tools: [guardedTool({ kind: "shell", summary: "run ls" })],
    rules,
  })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "lista")
    const permission = await harness.next((frame) => frame.method === "session/request_permission")
    const params = permission.params as { options: { optionId: string; kind: string }[] }
    assertEquals(params.options.map((option) => option.kind), [
      "allow_once",
      "reject_once",
      "allow_always",
      "reject_always",
    ])
    harness.send({
      jsonrpc: "2.0",
      id: permission.id,
      result: { outcome: { outcome: "selected", optionId: "allow-always" } },
    })
    await harness.next((frame) => frame.id === id)
    assertEquals(rules.rules.size, 1)
    const [rule] = [...rules.rules.values()]
    assertEquals(rule?.decision, "allow")
    assertEquals(harness.executed, ["run_command"])
  } finally {
    await harness.dispose()
  }
})

Deno.test("rechazar la aprobación deja la tool como failed y no la ejecuta", async () => {
  const harness = await mount({
    llm: scriptedLlm([
      { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: { command: "rm" } }] },
      { content: "no pude" },
    ]),
    tools: [guardedTool({ kind: "shell", summary: "run rm" })],
  })
  try {
    const sessionId = await harness.newSession()
    const { id, from } = harness.prompt(sessionId, "borra")
    const permission = await harness.next((frame) => frame.method === "session/request_permission")
    harness.send({
      jsonrpc: "2.0",
      id: permission.id,
      result: { outcome: { outcome: "selected", optionId: "reject-once" } },
    })
    await harness.next((frame) => frame.id === id)
    const close = harness.updatesFrom(from).find((update) =>
      update.sessionUpdate === "tool_call_update"
    )
    assertEquals(close?.status, "failed")
    assertEquals(harness.executed, [])
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/cancel responde cancelled", async () => {
  const started = Promise.withResolvers<void>()
  const harness = await mount({
    llm: {
      complete({ signal }: LlmRequest) {
        started.resolve()
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        })
      },
    },
  })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "espera")
    await withTimeout(started.promise)
    harness.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } })
    const answer = await harness.next((frame) => frame.id === id)
    assertEquals(answer.result?.stopReason, "cancelled")
  } finally {
    await harness.dispose()
  }
})

Deno.test("$ /cancel_request también cancela el turno", async () => {
  const started = Promise.withResolvers<void>()
  const harness = await mount({
    llm: {
      complete({ signal }: LlmRequest) {
        started.resolve()
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        })
      },
    },
  })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "espera")
    await withTimeout(started.promise)
    harness.send({ jsonrpc: "2.0", method: "$/cancel_request", params: { requestId: id } })
    const answer = await harness.next((frame) => frame.id === id)
    assertEquals(answer.result?.stopReason, "cancelled")
  } finally {
    await harness.dispose()
  }
})

Deno.test("un segundo prompt sobre la misma sesión se rechaza mientras corre", async () => {
  const started = Promise.withResolvers<void>()
  const harness = await mount({
    llm: {
      complete({ signal }: LlmRequest) {
        started.resolve()
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
        })
      },
    },
  })
  try {
    const sessionId = await harness.newSession()
    const first = harness.prompt(sessionId, "uno")
    await withTimeout(started.promise)
    const second = harness.prompt(sessionId, "dos")
    const failure = await harness.next((frame) => frame.id === second.id)
    assert(failure.error !== undefined)
    assert(failure.error.message.includes("already running"))
    harness.send({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } })
    await harness.next((frame) => frame.id === first.id)
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/close es idempotente y una sesión desconocida cierra sin error", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const sessionId = await harness.newSession()
    harness.request(20, "session/close", { sessionId })
    assertEquals((await harness.next((frame) => frame.id === 20)).result, {})
    harness.request(21, "session/close", { sessionId })
    assertEquals((await harness.next((frame) => frame.id === 21)).result, {})
    harness.request(22, "session/close", { sessionId: "sess_desconocida" })
    assertEquals((await harness.next((frame) => frame.id === 22)).result, {})
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/load reenvía la conversación antes de responder", async () => {
  const harness = await mount({ llm: streamingLlm(["ho", "la"]) })
  try {
    const sessionId = await harness.newSession()
    const { id } = harness.prompt(sessionId, "saluda")
    await harness.next((frame) => frame.id === id)
    harness.request(30, "session/close", { sessionId })
    await harness.next((frame) => frame.id === 30)

    const from = harness.lines.length
    harness.request(31, "session/load", { sessionId, cwd: WORKSPACE, mcpServers: [] })
    const loaded = await harness.next((frame) => frame.id === 31)
    assertEquals(loaded.result, {})

    // El historial se escribe antes de la respuesta y en orden: usuario y luego el modelo.
    const replayed = harness.updatesFrom(from)
    // El transcript guarda el mensaje cerrado, así que el modelo se reenvía una sola vez aunque en
    // vivo haya llegado por deltas.
    assertEquals(replayed.map((update) => update.sessionUpdate), [
      "user_message_chunk",
      "agent_message_chunk",
    ])
    assertEquals((replayed[0]?.content as { text: string }).text, "saluda")
    assertEquals((replayed[1]?.content as { text: string }).text, "hola")
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/load rechaza una sesión desconocida y un cwd ajeno", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    harness.request(40, "session/load", { sessionId: "nope", cwd: WORKSPACE, mcpServers: [] })
    const unknown = await harness.next((frame) => frame.id === 40)
    assertEquals(unknown.error?.code, -32002)

    const sessionId = await harness.newSession()
    harness.request(41, "session/load", { sessionId, cwd: "/otro", mcpServers: [] })
    const wrongCwd = await harness.next((frame) => frame.id === 41)
    assertEquals(wrongCwd.error?.code, -32602)
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/list, session/resume y session/delete recorren el ciclo", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const sessionId = await harness.newSession()
    harness.request(30, "session/list", { cwd: WORKSPACE })
    const listed = await harness.next((frame) => frame.id === 30)
    const sessions = (listed.result?.sessions ?? []) as { sessionId: string; cwd: string }[]
    assertEquals(sessions.map((session) => session.sessionId), [sessionId])
    assertEquals(sessions[0]?.cwd, WORKSPACE)

    harness.request(31, "session/close", { sessionId })
    await harness.next((frame) => frame.id === 31)

    harness.request(32, "session/resume", { sessionId, cwd: WORKSPACE, mcpServers: [] })
    assertEquals((await harness.next((frame) => frame.id === 32)).result, {})

    harness.request(33, "session/delete", { sessionId })
    assertEquals((await harness.next((frame) => frame.id === 33)).result, {})

    harness.request(34, "session/list", { cwd: WORKSPACE })
    const empty = await harness.next((frame) => frame.id === 34)
    assertEquals(empty.result?.sessions, [])
  } finally {
    await harness.dispose()
  }
})

Deno.test("session/resume rechaza un cwd que no es el del proceso", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const sessionId = await harness.newSession()
    harness.request(30, "session/close", { sessionId })
    await harness.next((frame) => frame.id === 30)
    harness.request(31, "session/resume", { sessionId, cwd: "/otro", mcpServers: [] })
    const failure = await harness.next((frame) => frame.id === 31)
    assertEquals(failure.error?.code, -32602)
  } finally {
    await harness.dispose()
  }
})

Deno.test("un método de un modo no anunciado responde -32601", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    harness.request(40, "session/fork", { sessionId: "x", cwd: WORKSPACE })
    const failure = await harness.next((frame) => frame.id === 40)
    assertEquals(failure.error?.code, -32601)
  } finally {
    await harness.dispose()
  }
})

Deno.test("un prompt sin texto se rechaza con -32602", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const sessionId = await harness.newSession()
    harness.request(50, "session/prompt", { sessionId, prompt: [{ type: "text", text: "   " }] })
    const failure = await harness.next((frame) => frame.id === 50)
    assertEquals(failure.error?.code, -32602)
  } finally {
    await harness.dispose()
  }
})

Deno.test("el bloque de imagen en el prompt se rechaza sin romper la conexión", async () => {
  const harness = await mount({ llm: plainLlm("hola") })
  try {
    const sessionId = await harness.newSession()
    const prompt: ContentBlock[] = [{ type: "image", data: "AAAA", mimeType: "image/png" }]
    harness.request(51, "session/prompt", { sessionId, prompt })
    const failure = await harness.next((frame) => frame.id === 51)
    assertEquals(failure.error?.code, -32602)
    harness.request(52, "session/list", {})
    assertEquals((await harness.next((frame) => frame.id === 52)).error, undefined)
  } finally {
    await harness.dispose()
  }
})
