import { assert, assertEquals, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { HarnessError, type ToolDefinition, toolSearchComponent, toolsProvider } from "../mod.ts"

function deferred(name: string, description: string): ToolDefinition {
  return {
    name,
    description,
    exposure: "deferred",
    inputSchema: { type: "object" },
    execute: () => `ran ${name}`,
  }
}

function native(name: string): ToolDefinition {
  return { name, description: `${name} native`, execute: () => name }
}

async function withSearch(
  tools: readonly ToolDefinition[],
  options: { readonly maxResults?: number } = {},
  run: (ctx: Context) => Promise<void> | void = () => undefined,
): Promise<void> {
  const ctx = Context.create()
  await ctx.use(toolsProvider(tools)).await()
  const fiber = ctx.use(toolSearchComponent(options))
  await fiber.await()
  try {
    await run(ctx)
  } finally {
    await fiber.dispose()
    await ctx.fiber.dispose()
  }
}

Deno.test("tool_search no lista las diferidas y las expone al encontrarlas", async () => {
  await withSearch(
    [
      deferred("mcp__s__read_file", "Read a file"),
      deferred("mcp__s__write_file", "Write a file"),
      deferred("mcp__s__search", "Search the web"),
      native("native"),
    ],
    {},
    async (ctx) => {
      assertEquals(ctx.tools.list().map((tool) => tool.name), ["native", "tool_search"])

      const result = await ctx.tools.execute("tool_search", { query: "read" })
      assertEquals(result, { tools: [{ name: "mcp__s__read_file", description: "Read a file" }] })
      assertEquals(ctx.tools.list().map((tool) => tool.name), [
        "mcp__s__read_file",
        "native",
        "tool_search",
      ])

      // Ya visible: la segunda búsqueda no la vuelve a devolver.
      assertEquals(await ctx.tools.execute("tool_search", { query: "read" }), { tools: [] })
      // La tool sigue ejecutándose después de exponerse.
      assertEquals(await ctx.tools.execute("mcp__s__read_file", {}), "ran mcp__s__read_file")
    },
  )
})

Deno.test("tool_search puntúa nombre y descripción y respeta maxResults", async () => {
  await withSearch(
    [
      deferred("mcp__s__alpha_file", "Alpha file"),
      deferred("mcp__s__beta_file", "Beta file"),
      deferred("mcp__s__gamma_file", "Gamma file"),
    ],
    { maxResults: 2 },
    async (ctx) => {
      const result = await ctx.tools.execute("tool_search", { query: "file" })
      const names = (result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name)
      assertEquals(names.length, 2)
      assert(names.every((name) => name.endsWith("_file")))
    },
  )
})

Deno.test("una coincidencia exacta de nombre gana el ranking", async () => {
  await withSearch(
    [deferred("mcp__s__search", "Search the web"), deferred("mcp__s__search_all", "Search all")],
    {},
    async (ctx) => {
      const result = await ctx.tools.execute("tool_search", { query: "mcp__s__search" })
      const tools = (result as { tools: Array<{ name: string }> }).tools
      assertEquals(tools[0]?.name, "mcp__s__search")
    },
  )
})

Deno.test("tool_search falla con una consulta ausente o vacía y con un tope inválido", async () => {
  await withSearch([deferred("mcp__s__a", "A")], {}, async (ctx) => {
    for (const input of [{}, { query: "" }, { query: "   " }, { query: 3 }]) {
      const error = await ctx.tools.execute("tool_search", input).then(
        () => undefined,
        (failure: unknown) => failure,
      )
      if (!(error instanceof HarnessError)) throw new Error("expected a HarnessError")
      assertEquals(error.code, "invalid_input")
    }
  })
  assertThrows(() => toolSearchComponent({ maxResults: 0 }), RangeError, "maxResults")
  assertThrows(() => toolSearchComponent({ maxResults: 51 }), RangeError, "maxResults")
})

Deno.test("tool_search ignora mayúsculas y diacríticos", async () => {
  await withSearch([deferred("mcp__s__local", "Búsqueda de archivos")], {}, async (ctx) => {
    assertEquals(await ctx.tools.execute("tool_search", { query: "busqueda" }), {
      tools: [{ name: "mcp__s__local", description: "Búsqueda de archivos" }],
    })
  })
})

Deno.test("una búsqueda sin coincidencias no expone nada", async () => {
  await withSearch([deferred("mcp__s__a", "A")], {}, async (ctx) => {
    assertEquals(await ctx.tools.execute("tool_search", { query: "zzz" }), { tools: [] })
    assertEquals(ctx.tools.list().map((tool) => tool.name), ["tool_search"])
  })
})

Deno.test("la retirada de toolSearchComponent desregistra tool_search", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([deferred("mcp__s__a", "A")])).await()
  const fiber = ctx.use(toolSearchComponent())
  await fiber.await()
  assertEquals(ctx.tools.list().map((tool) => tool.name), ["tool_search"])
  await fiber.dispose()
  assertEquals(ctx.tools.list(), [])
  await ctx.fiber.dispose()
})
