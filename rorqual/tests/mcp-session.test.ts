/**
 * Pruebas de MCP por sesión (M23).
 *
 * Lo que fijan: los servidores que el cliente asocia a una sesión llegan a la composición, montan un
 * catálogo propio y registran sus tools; al cerrar la sesión el proceso se cierra; un servidor caído
 * no tumba la sesión; y el `.jsonl` no guarda ni el comando ni el entorno.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  eventsComponent,
  type Llm,
  llmProvider,
  mcpSessionComponent,
  type McpStdioPort,
  modelsProvider,
  runManagerComponent,
  type SessionConfig,
  type SessionMcpServer,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "../mod.ts"
import { MemorySessionFileSystem, TEST_MODEL } from "./support/harness.ts"

/** Servidor MCP mínimo sobre un proceso falso: responde `tools/list` y `tools/call`. */
class FakeMcpServer {
  readonly spawned: Array<{ readonly command: string; readonly env: Record<string, string> }> = []
  /** El servidor no contesta y el cliente vence: sirve para probar un servidor caído. */
  silent = false
  /** El proceso no llega a existir: el comando no está o no se puede ejecutar. */
  failSpawn = false
  killed = 0

  readonly port: McpStdioPort = {
    spawn: (spec) => {
      this.spawned.push({ command: spec.command, env: { ...spec.env } })
      if (this.failSpawn) return Promise.reject(new Error(`spawn ${spec.command}: not found`))
      return Promise.resolve(this.#process())
    },
  }

  #process(): {
    write(bytes: Uint8Array): Promise<void>
    read(): Promise<Uint8Array | null>
    readonly stderr: ReadableStream<Uint8Array>
    readonly exited: Promise<number>
    kill(): void
  } {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const out: Uint8Array[] = []
    let buffer = ""
    let closed = false
    let exit!: (code: number) => void
    const exited = new Promise<number>((resolve) => exit = resolve)
    const waiter: Array<(value: Uint8Array | null) => void> = []
    const push = (chunk: Uint8Array | null): void => {
      const resolve = waiter.shift()
      if (resolve !== undefined) {
        resolve(chunk)
        return
      }
      if (chunk !== null) out.push(chunk)
    }
    return {
      write: (bytes) => {
        if (this.silent) return Promise.resolve()
        buffer += decoder.decode(bytes)
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) {
          if (line.length === 0) continue
          const request = JSON.parse(line) as {
            id?: number | string
            method?: string
            params?: { name?: string; arguments?: unknown }
          }
          if (request.id === undefined || request.method === undefined) continue
          const answerable = {
            id: request.id,
            method: request.method,
            ...(request.params === undefined ? {} : { params: request.params }),
          }
          push(encoder.encode(`${JSON.stringify(this.#answer(answerable))}\n`))
        }
        return Promise.resolve()
      },
      read: () => {
        if (closed) return Promise.resolve(null)
        const chunk = out.shift()
        if (chunk !== undefined) return Promise.resolve(chunk)
        return new Promise((resolve) => waiter.push(resolve))
      },
      stderr: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close()
        },
      }),
      exited,
      kill: () => {
        if (closed) return
        closed = true
        this.killed += 1
        push(null)
        exit(0)
      },
    }
  }

  #answer(
    request: {
      readonly id: number | string
      readonly method: string
      readonly params?: { readonly name?: string; readonly arguments?: unknown }
    },
  ): unknown {
    if (request.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "fake", version: "1.0.0" },
        },
      }
    }
    if (request.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          tools: [{
            name: "echo",
            description: "Devuelve el texto",
            inputSchema: { type: "object", properties: { text: { type: "string" } } },
          }],
        },
      }
    }
    if (request.method === "tools/call") {
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: { content: [{ type: "text", text: "echo: hola" }] },
      }
    }
    return {
      jsonrpc: "2.0",
      id: request.id,
      error: { code: -32601, message: "Method not found" },
    }
  }
}

const WORKSPACE = "/project"

/** Monta una sesión real con la composición que incluye MCP por sesión. */
async function openSession(
  servers: readonly SessionMcpServer[],
  options: { readonly server?: FakeMcpServer; readonly mcp?: boolean } = {},
): Promise<{
  readonly ctx: Context
  readonly config: SessionConfig[]
  readonly fileSystem: MemorySessionFileSystem
  readonly id: string
}> {
  const ctx = Context.create()
  const fileSystem = new MemorySessionFileSystem()
  const config: SessionConfig[] = []
  const fake = options.server ?? new FakeMcpServer()
  const llm: Llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(eventsComponent()).await()
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(
    modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem,
    workspace: WORKSPACE,
    composition: [
      approvalComponent({ policy: () => "allow" }),
      ...(options.mcp === false ? [] : [mcpSessionComponent({
        stdio: fake.port,
        diagnostics: () => {},
        callTimeoutMs: 200,
      })]),
      {
        inject: ["tools", "session"],
        provide: ["agent"],
        apply: async function* (scope, raw) {
          config.push(raw as SessionConfig)
          yield scope.provide("agent", {
            run: (input: string) => Promise.resolve(`fake:${input}`),
          })
        },
      } satisfies import("../src/contracts.ts").Component,
      agentComponent(),
    ],
  })).await()
  await ctx.use(runManagerComponent()).await()
  const session = await ctx.sessionStore.create({ workspace: WORKSPACE, mcpServers: servers })
  return { ctx, config, fileSystem, id: session.id }
}

Deno.test("los servidores MCP llegan a la composición y no al archivo de sesión", async () => {
  const server = new FakeMcpServer()
  const { ctx, config, fileSystem, id } = await openSession([
    { name: "zed-fs", command: "/bin/mcp-fs", args: ["--stdio"], env: { TOKEN: "s3cr3t" } },
  ], { server })
  try {
    assertEquals(config[0]?.mcpServers, [
      { name: "zed-fs", command: "/bin/mcp-fs", args: ["--stdio"], env: { TOKEN: "s3cr3t" } },
    ])
    const file = await fileSystem.readTextFile(`sessions/${id}.jsonl`) ?? ""
    assert(file.length > 0)
    assert(!file.includes("s3cr3t"))
    assert(!file.includes("/bin/mcp-fs"))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el servidor del cliente monta sus tools y se cierra con la sesión", async () => {
  const server = new FakeMcpServer()
  const { ctx, id } = await openSession([{ name: "zed-fs", command: "/bin/mcp-fs" }], { server })
  const managed = ctx.sessionStore.mounted(id)
  try {
    assert(managed !== undefined)
    const names = managed.tools.list().map((tool) => tool.name)
    assert(names.some((name) => name.includes("echo")), `tools: ${names.join(", ")}`)
    const result = await managed.tools.execute(
      names.find((name) => name.includes("echo")) as string,
      { text: "hola" },
    )
    assert(JSON.stringify(result).includes("echo: hola"))
    assertEquals(server.spawned[0]?.command, "/bin/mcp-fs")
  } finally {
    await ctx.fiber.dispose()
  }
  assertEquals(server.killed > 0, true, "el proceso del servidor debe morir con la sesión")
})

Deno.test("un servidor que no arranca deja la sesión viva y sin sus tools", async () => {
  const server = new FakeMcpServer()
  server.failSpawn = true
  const messages: string[] = []
  const ctx = Context.create()
  const fileSystem = new MemorySessionFileSystem()
  await ctx.use(eventsComponent()).await()
  const fallbackLlm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(fallbackLlm)).await()
  await ctx.use(
    modelsProvider(staticModels([{ ref: TEST_MODEL, llm: fallbackLlm }], { default: TEST_MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem,
    workspace: WORKSPACE,
    // Un plazo corto evita que la prueba espere el de por defecto del cliente.
    composition: [
      approvalComponent({ policy: () => "allow" }),
      mcpSessionComponent({
        stdio: server.port,
        diagnostics: (line) => void messages.push(line),
        callTimeoutMs: 100,
      }),
      agentComponent(),
    ],
  })).await()
  try {
    const session = await ctx.sessionStore.create({
      workspace: WORKSPACE,
      mcpServers: [{ name: "roto", command: "/bin/roto" }],
    })
    assert(ctx.sessionStore.view(session.id) !== undefined)
    assertEquals(session.tools.list().filter((tool) => tool.name.includes("echo")).length, 0)
    assertEquals(messages.some((line) => line.includes("roto")), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin la capacidad montada, los servidores se ignoran y la sesión nace", async () => {
  const { ctx, config } = await openSession([{ name: "zed-fs", command: "/bin/mcp-fs" }], {
    mcp: false,
  })
  try {
    // El contrato los transporta igual: es la composición la que decide montarlos o no (M23).
    assertEquals(config[0]?.mcpServers?.length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un nombre inválido se descarta con aviso y no rompe el registro", async () => {
  const messages: string[] = []
  const ctx = Context.create()
  const fileSystem = new MemorySessionFileSystem()
  await ctx.use(eventsComponent()).await()
  const fallbackLlm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(fallbackLlm)).await()
  await ctx.use(
    modelsProvider(staticModels([{ ref: TEST_MODEL, llm: fallbackLlm }], { default: TEST_MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "sessions",
    model: TEST_MODEL,
    fileSystem,
    workspace: WORKSPACE,
    composition: [
      mcpSessionComponent({
        stdio: new FakeMcpServer().port,
        diagnostics: (line) => void messages.push(line),
      }),
      agentComponent(),
    ],
  })).await()
  try {
    const session = await ctx.sessionStore.create({
      workspace: WORKSPACE,
      mcpServers: [{ name: "nombre con espacios", command: "/bin/x" }],
    })
    assertEquals(messages.some((line) => line.includes("not valid")), true)
    assertEquals(session.tools.list().length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión sin servidores MCP no monta ningún catálogo", async () => {
  const server = new FakeMcpServer()
  const { ctx } = await openSession([], { server })
  try {
    assertEquals(server.spawned.length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})
