import { assert, assertEquals, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  eventsComponent,
  HarnessError,
  type ToolDefinition,
  type ToolSet,
  toolsProvider,
} from "../mod.ts"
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

Deno.test("la retirada de una tool es idempotente y libera el nombre", async () => {
  await withTools([], async (_ctx, tools) => {
    const remove = tools.register(textTool("probe", "first"))
    remove()
    remove()
    assertEquals(tools.list(), [])

    // La baja libera el nombre: un alta nueva no choca con la entrada retirada.
    const removeAgain = tools.register(textTool("probe", "second"))
    assertEquals(await tools.execute("probe", {}), "second")
    removeAgain()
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

Deno.test("definitions() entrega copias y no la entrada viva del registro", async () => {
  await withTools([textTool("calculate", "1")], (_ctx, tools) => {
    const copy = tools.definitions()[0]
    assert(copy !== undefined) // Un consumidor de la vista completa —el store que hereda tools para un árbol derivado— no
     // puede alterar el registro por la referencia que recibe.
    ;(copy as { description?: string }).description = "mutated"
    assertEquals(tools.definitions()[0]?.description, "calculate tool")
    assertEquals(tools.list()[0]?.description, "calculate tool")
  })
})

Deno.test("el registro vacío del proveedor no impide registrar después", async () => {
  await withTools([], async (_ctx, tools) => {
    assertEquals(tools.list(), [])
    tools.register(textTool("later", "ok"))
    assertEquals(await tools.execute("later", {}), "ok")
  })
})

Deno.test("una tool con approval en un registro sin bus no se ejecuta", async () => {
  let executions = 0
  const guarded: ToolDefinition = {
    name: "guarded",
    description: "guarded tool",
    approval: () => ({ kind: "shell", summary: "Run it" }),
    execute: () => {
      executions += 1
      return "ran"
    },
  }
  // Es el registro del árbol raíz, que solo publica definiciones: sin `tools.pre_execute` nadie
  // puede autorizar, así que la tool no se ejecuta y el motivo es el mismo código estable del seam.
  await withTools([guarded], async (_ctx, tools) => {
    const failure = await tools.execute("guarded", {}).then(
      () => undefined,
      (error: unknown) => error,
    )
    assert(failure instanceof HarnessError)
    assertEquals(failure.code, "permission_denied")
    assertEquals(failure.message.includes("no tools.pre_execute bus is configured"), true)
    assertEquals(executions, 0)
  })
})

Deno.test("el proveedor exige bus y sesión juntos", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  try {
    // Un payload sin sesión no se puede autorizar por sesión; una sesión sin bus no se puede
    // despachar. La pareja se comprueba al construir, donde se declara la composición.
    assertThrows(() => toolsProvider([], { sessionId: "s1" }), Error, "requires events")
    assertThrows(() => toolsProvider([], { events: ctx.events }), Error, "requires sessionId")
  } finally {
    await ctx.fiber.dispose()
  }
})

/** Tool que no se lista hasta que la sesión la expone (M12). */
function deferredTool(name: string, result: string): ToolDefinition {
  return { ...textTool(name, result), exposure: "deferred" }
}

Deno.test("una tool diferida no se lista ni se ejecuta desde el modelo hasta exponerla", async () => {
  await withTools(
    [textTool("calculate", "1"), deferredTool("mcp__s__search", "found")],
    (_ctx, tools) => {
      assertEquals(tools.list().map((tool) => tool.name), ["calculate"])
      // La definición completa sigue disponible: el árbol derivado no pierde la tool diferida.
      assertEquals(tools.definitions().map((tool) => tool.name), ["calculate", "mcp__s__search"])
      assertEquals(tools.definitions()[1]?.exposure, "deferred")

      assertEquals(tools.expose(["mcp__s__search"]), ["mcp__s__search"])
      assertEquals(tools.list().map((tool) => tool.name), ["calculate", "mcp__s__search"])
    },
  )
})

Deno.test("expose es idempotente, ignora desconocidas y devuelve las visibles", async () => {
  await withTools(
    [textTool("calculate", "1"), deferredTool("later", "ok")],
    async (_ctx, tools) => {
      assertEquals(tools.expose(["later", "later", "missing", "calculate"]), ["later", "calculate"])
      assertEquals(tools.expose(["later"]), ["later"])
      assertEquals(tools.list().map((tool) => tool.name), ["calculate", "later"])
      assertEquals(await tools.execute("later", {}), "ok")
    },
  )
})

Deno.test("retirar una tool diferida borra su exposición", async () => {
  await withTools([], (_ctx, tools) => {
    const remove = tools.register(deferredTool("temp", "first"))
    assertEquals(tools.list(), [])
    tools.expose(["temp"])
    assertEquals(tools.list().map((tool) => tool.name), ["temp"])

    remove()
    assertEquals(tools.list(), [])

    // Un alta nueva del mismo nombre es una entrada nueva: no hereda la exposición anterior.
    tools.register(deferredTool("temp", "second"))
    assertEquals(tools.list(), [])
  })
})

Deno.test("una tool directa no necesita exposición y sigue listándose", async () => {
  await withTools([textTool("calculate", "1")], (_ctx, tools) => {
    assertEquals(tools.expose(["calculate"]), ["calculate"])
    assertEquals(tools.list().map((tool) => tool.name), ["calculate"])
  })
})
