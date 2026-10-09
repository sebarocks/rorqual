import { assertEquals, assertThrows } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import { type ToolDefinition, type ToolSet, toolsProvider } from "../mod.ts"
import "../src/contracts.ts"

function textTool(name: string, result: string): ToolDefinition {
  return { name, description: `${name} tool`, execute: () => result }
}

async function withTools(
  definitions: readonly ToolDefinition[],
  run: (ctx: Context, tools: ToolSet) => Promise<void> | void,
): Promise<void> {
  const ctx = Context.create()
  await ctx.use(toolsProvider(definitions)).await()
  try {
    await run(ctx, ctx.tools)
  } finally {
    await ctx.fiber.dispose()
  }
}

/** Componente que registra una tool cediendo la retirada como etapa de su efecto. */
function toolComponent(
  definition: ToolDefinition,
  onRemover?: (remove: () => void) => void,
): Component {
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      const remove = ctx.tools.register(definition)
      onRemover?.(remove)
      yield remove
    },
  }
}

async function assertRejectsUnknown(tools: ToolSet, name: string): Promise<void> {
  let message = ""
  try {
    await tools.execute(name, {})
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  assertEquals(message, `Unknown tool: ${name}`)
}

Deno.test("list y execute resuelven contra el registro vivo", async () => {
  await withTools([textTool("calculate", "1")], async (_ctx, tools) => {
    assertEquals(tools.list().map((tool) => tool.name), ["calculate"])
    assertEquals(await tools.execute("calculate", {}), "1")

    const remove = tools.register(textTool("read_file", "content"))

    // La misma referencia ve el alta: el registro es mutable, no una lista copiada al montar.
    assertEquals(tools.list().map((tool) => tool.name), ["calculate", "read_file"])
    assertEquals(await tools.execute("read_file", {}), "content")

    remove()
    assertEquals(tools.list().map((tool) => tool.name), ["calculate"])
    await assertRejectsUnknown(tools, "read_file")
  })
})

Deno.test("la retirada de una tool es idempotente y no borra un reemplazo", async () => {
  await withTools([], async (_ctx, tools) => {
    const first = textTool("probe", "first")
    const remove = tools.register(first)
    remove()
    remove()

    const replacement = textTool("probe", "replacement")
    const removeReplacement = tools.register(replacement)
    // Una retirada vieja ya consumida no toca la entrada nueva.
    remove()
    assertEquals(await tools.execute("probe", {}), "replacement")
    removeReplacement()
    assertEquals(tools.list(), [])
  })
})

Deno.test("registrar un nombre duplicado es un error de composición", async () => {
  await withTools([textTool("calculate", "1")], (_ctx, tools) => {
    assertThrows(() => tools.register(textTool("calculate", "2")), Error, "Duplicate tool")
    assertEquals(tools.list().length, 1)
  })
})

Deno.test("una definición sin nombre no entra en el registro", async () => {
  await withTools([], (_ctx, tools) => {
    assertThrows(() => tools.register(textTool("", "x")), Error, "requires a name")
    assertEquals(tools.list(), [])
  })
})

Deno.test("ceder la retirada atribuye la tool a la fiber que la registró", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()

  const fiber = ctx.use(toolComponent(textTool("count_lines", "3")))
  await fiber.await()
  assertEquals(ctx.tools.list().map((tool) => tool.name), ["count_lines"])
  assertEquals(await ctx.tools.execute("count_lines", {}), "3")

  // Descargar la fiber revierte el efecto: la tool desaparece sin que el componente la retire.
  await fiber.dispose()
  assertEquals(ctx.tools.list(), [])
  await assertRejectsUnknown(ctx.tools, "count_lines")

  await ctx.fiber.dispose()
})

Deno.test("la retirada cedida se puede ejecutar antes del teardown", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  let remove: (() => void) | undefined

  const fiber = ctx.use(toolComponent(textTool("probe", "x"), (value) => remove = value))
  await fiber.await()
  assertEquals(ctx.tools.list().length, 1)

  remove?.()
  assertEquals(ctx.tools.list(), [])

  // La descarga posterior vuelve a ejecutar la retirada, que es idempotente.
  await fiber.dispose()
  assertEquals(ctx.tools.list(), [])
  await ctx.fiber.dispose()
})

Deno.test("un restart de la fiber retira y vuelve a registrar la tool sin duplicarla", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  const fiber = ctx.use(toolComponent(textTool("probe", "x")))
  await fiber.await()
  assertEquals(ctx.tools.list().map((tool) => tool.name), ["probe"])

  await fiber.restart()

  // La descarga revirtió el registro y la recarga lo volvió a instalar: ni «Duplicate tool» ni
  // una entrada duplicada.
  assertEquals(ctx.tools.list().map((tool) => tool.name), ["probe"])
  assertEquals(await ctx.tools.execute("probe", {}), "x")

  await fiber.dispose()
  assertEquals(ctx.tools.list(), [])
  await ctx.fiber.dispose()
})

Deno.test("el registro vacío del proveedor no impide registrar después", async () => {
  await withTools([], async (_ctx, tools) => {
    assertEquals(tools.list(), [])
    tools.register(textTool("later", "ok"))
    assertEquals(await tools.execute("later", {}), "ok")
  })
})
