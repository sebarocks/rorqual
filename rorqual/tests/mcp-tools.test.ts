import { assert, assertEquals } from "@std/assert"
import { type Component, Context, FiberState } from "../src/contracts.ts"
import {
  approvalComponent,
  type ContainmentService,
  eventsComponent,
  type ExecutionMode,
  HarnessError,
  type McpCallResult,
  type McpCatalog,
  type McpServerInfo,
  type McpServerStatus,
  type McpToolDescriptor,
  mcpToolsComponent,
  type ToolDefinition,
  toolsProvider,
} from "../mod.ts"

class FakeCatalog implements McpCatalog {
  descriptors: McpToolDescriptor[]
  statusValue: McpServerStatus = "ready"
  result: McpCallResult = { content: [{ type: "text", text: "ok" }] }
  readonly calls: Array<{ server: string; raw: string; input: unknown }> = []
  readonly #listeners = new Set<(serverName: string) => void>()
  startCalls = 0
  disposeCalls = 0

  constructor(descriptors: readonly McpToolDescriptor[]) {
    this.descriptors = [...descriptors]
  }

  start(): Promise<void> {
    this.startCalls += 1
    return Promise.resolve()
  }

  dispose(): Promise<void> {
    this.disposeCalls += 1
    return Promise.resolve()
  }

  get servers(): readonly McpServerInfo[] {
    const names = [...new Set(this.descriptors.map((descriptor) => descriptor.serverName))]
    return names.map((serverName) => ({
      serverName,
      status: this.statusValue,
      toolCount:
        this.descriptors.filter((descriptor) => descriptor.serverName === serverName).length,
    }))
  }

  tools(serverName?: string): readonly McpToolDescriptor[] {
    return serverName === undefined
      ? this.descriptors
      : this.descriptors.filter((descriptor) => descriptor.serverName === serverName)
  }

  call(serverName: string, rawName: string, input: unknown): Promise<McpCallResult> {
    this.calls.push({ server: serverName, raw: rawName, input })
    return Promise.resolve(this.result)
  }

  onToolsChanged(listener: (serverName: string) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  status(serverName: string): McpServerStatus {
    return this.descriptors.some((descriptor) => descriptor.serverName === serverName)
      ? this.statusValue
      : "idle"
  }

  emit(serverName: string): void {
    for (const listener of [...this.#listeners]) listener(serverName)
  }
}

function tool(rawName: string, overrides: Partial<McpToolDescriptor> = {}): McpToolDescriptor {
  return {
    serverName: "fake",
    rawName,
    publicName: `mcp__fake__${rawName}`,
    description: `${rawName} tool`,
    inputSchema: { type: "object" },
    exposure: "direct",
    readOnly: false,
    ...overrides,
  }
}

function containmentProvider(mode: ExecutionMode): Component {
  return {
    inject: [],
    provide: ["containment"],
    apply: async function* (ctx) {
      yield ctx.provide(
        "containment",
        {
          mode,
          enforcement: "none",
          backend: "test",
          denialSignatures: [],
          confine: (spec, _roots) => ({ command: spec.command, args: spec.args }),
        } satisfies ContainmentService,
      )
    },
  }
}

interface Setup {
  readonly policy?: (context: { kind: string; tool: string }) => "allow" | "ask" | "deny"
  readonly mode?: ExecutionMode
  readonly options?: { readonly maxResultBytes?: number }
}

async function withMcpTools(
  catalog: FakeCatalog,
  setup: Setup,
  run: (ctx: Context) => Promise<void> | void,
): Promise<void> {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: setup.policy ?? (() => "allow") })).await()
  await ctx.use(toolsProvider([], { events: ctx.events, sessionId: "test" })).await()
  if (setup.mode !== undefined) await ctx.use(containmentProvider(setup.mode)).await()
  const fiber = ctx.use(mcpToolsComponent(catalog, setup.options))
  await fiber.await()
  try {
    await run(ctx)
  } finally {
    await fiber.dispose()
    await ctx.fiber.dispose()
  }
}

Deno.test("registra la tool con su nombre público y llama con el nombre crudo", async () => {
  const catalog = new FakeCatalog([tool("echo", { readOnly: true })])
  await withMcpTools(catalog, {}, async (ctx) => {
    assertEquals(ctx.tools.list().map((entry) => entry.name), ["mcp__fake__echo"])
    const definition = ctx.tools.definitions()[0]
    assertEquals(definition?.exposure, "direct")
    assertEquals(definition?.approval, undefined)
    assertEquals(await ctx.tools.execute("mcp__fake__echo", { text: "hola" }), "ok")
    assertEquals(catalog.calls, [{ server: "fake", raw: "echo", input: { text: "hola" } }])
  })
})

Deno.test("una tool normal declara mcp.call y pasa por la aprobación de la sesión", async () => {
  const catalog = new FakeCatalog([tool("write")])
  await withMcpTools(catalog, {}, async (ctx) => {
    const definition = ctx.tools.definitions()[0] as ToolDefinition
    assert(definition.approval !== undefined)
    assertEquals(await definition.approval({ text: "x" }), {
      kind: "mcp.call",
      summary: "fake:write",
      details: { server: "fake", tool: "write", arguments: { text: "x" } },
    })
    assertEquals(await ctx.tools.execute("mcp__fake__write", { text: "x" }), "ok")
  })
})

Deno.test("una política deny bloquea la llamada antes de tocar el servidor", async () => {
  const catalog = new FakeCatalog([tool("write")])
  await withMcpTools(catalog, { policy: () => "deny" }, async (ctx) => {
    const error = await ctx.tools.execute("mcp__fake__write", {}).then(
      () => undefined,
      (failure: unknown) => failure,
    )
    if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
    assertEquals(error.code, "permission_denied")
    assertEquals(catalog.calls.length, 0)
  })
})

Deno.test("read-only registra solo readOnlyTools; full registra todas", async () => {
  const catalog = new FakeCatalog([tool("read", { readOnly: true }), tool("write")])
  await withMcpTools(catalog, { mode: "read-only" }, (ctx) => {
    assertEquals(ctx.tools.list().map((entry) => entry.name), ["mcp__fake__read"])
    assertEquals(ctx.tools.definitions().length, 1)
  })
  await withMcpTools(catalog, { mode: "full" }, (ctx) => {
    assertEquals(
      ctx.tools.list().map((entry) => entry.name),
      ["mcp__fake__read", "mcp__fake__write"],
    )
  })
})

Deno.test("sin containment se registran todas y la aprobación sigue siendo la puerta", async () => {
  const catalog = new FakeCatalog([tool("read", { readOnly: true }), tool("write")])
  await withMcpTools(catalog, {}, (ctx) => {
    assertEquals(ctx.tools.list().length, 2)
    const write = ctx.tools.definitions().find((entry) => entry.name === "mcp__fake__write")
    assert(write?.approval !== undefined)
  })
})

Deno.test("los argumentos grandes viajan como preview acotado en el detalle", async () => {
  const catalog = new FakeCatalog([tool("write")])
  await withMcpTools(catalog, {}, async (ctx) => {
    const definition = ctx.tools.definitions()[0] as ToolDefinition
    const approval = await definition.approval?.({ text: "x".repeat(5_000) })
    const details = approval?.details as Record<string, unknown>
    assertEquals(details.truncated, true)
    assertEquals(details.arguments, undefined)
    assert(typeof details.argumentsPreview === "string")
    assert(details.argumentsPreview.length > 4_096)
  })
})

Deno.test("proyecta texto, imagen, recurso y structuredContent", async () => {
  const catalog = new FakeCatalog([tool("read", { readOnly: true })])
  catalog.result = {
    content: [
      { type: "text", text: "hola" },
      { type: "image", data: "AAAA", mimeType: "image/png" },
      { type: "resource", resource: { uri: "file:///x", text: "recurso" } },
      { type: "mystery" },
    ],
    structuredContent: { ok: true },
  }
  await withMcpTools(catalog, {}, async (ctx) => {
    const text = await ctx.tools.execute("mcp__fake__read", {})
    assert(typeof text === "string")
    assert(text.includes("hola"))
    assert(text.includes("[image omitted: image/png, 3 bytes]"))
    assert(text.includes("recurso"))
    assert(text.includes('{"ok":true}'))
    assert(text.includes("[unsupported content: mystery]"))
  })
})

Deno.test("un resultado isError se convierte en error de tool", async () => {
  const catalog = new FakeCatalog([tool("read", { readOnly: true })])
  catalog.result = { content: [{ type: "text", text: "boom" }], isError: true }
  await withMcpTools(catalog, {}, async (ctx) => {
    const error = await ctx.tools.execute("mcp__fake__read", {}).then(
      () => undefined,
      (failure: unknown) => failure,
    )
    assert(error instanceof Error)
    assertEquals(error.message, "boom")
  })
})

Deno.test("recorta el resultado al tope configurado", async () => {
  const catalog = new FakeCatalog([tool("read", { readOnly: true })])
  catalog.result = { content: [{ type: "text", text: "0123456789" }] }
  await withMcpTools(catalog, { options: { maxResultBytes: 8 } }, async (ctx) => {
    const text = await ctx.tools.execute("mcp__fake__read", {})
    assert(typeof text === "string")
    assert(text.startsWith("01234567"))
    assert(text.includes("[truncated: 2 bytes omitted]"))
  })
})

Deno.test("tools/list_changed reemplaza la generación del servidor", async () => {
  const catalog = new FakeCatalog([tool("one", { readOnly: true })])
  await withMcpTools(catalog, {}, (ctx) => {
    assertEquals(ctx.tools.list().map((entry) => entry.name), ["mcp__fake__one"])
    catalog.descriptors = [tool("two", { readOnly: true })]
    catalog.emit("fake")
    assertEquals(ctx.tools.list().map((entry) => entry.name), ["mcp__fake__two"])
  })
})

Deno.test("la retirada de la fiber desregistra las tools MCP", async () => {
  const catalog = new FakeCatalog([tool("echo", { readOnly: true })])
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  const fiber = ctx.use(mcpToolsComponent(catalog))
  await fiber.await()
  assertEquals(ctx.tools.list().map((entry) => entry.name), ["mcp__fake__echo"])
  await fiber.dispose()
  assertEquals(ctx.tools.list(), [])
  await ctx.fiber.dispose()
})

Deno.test("un catálogo sin mcpClientComponent falla al montar", async () => {
  const catalog = new FakeCatalog([tool("echo")])
  catalog.statusValue = "idle"
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  try {
    const fiber = ctx.use(mcpToolsComponent(catalog))
    await fiber.await()
    assertEquals(fiber.state, FiberState.PENDING)
    assert(
      fiber.errors.some((error) => String(error).includes("requires mcpClientComponent")),
    )
  } finally {
    await ctx.fiber.dispose()
  }
})
