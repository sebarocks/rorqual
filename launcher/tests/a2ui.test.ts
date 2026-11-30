/**
 * Corte 3 de A2UI: prompt del catálogo, tool `render_ui` y composición (D293).
 *
 * La tool se prueba sin montar el árbol: su contrato es el input, el resultado, la proyección al
 * modelo y el estado del store. La composición se prueba por sus nodos; montarla necesita el árbol
 * entero y eso ya lo cubren las pruebas de los arneses.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert"
import catalogDocument from "../src/a2ui/catalog.json" with { type: "json" }
import { compileCatalog } from "../../web/a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../../web/a2ui/lib/a2ui/surface.js"
import { catalogPrompt, EXAMPLE_MESSAGES } from "../src/a2ui/prompt.ts"
import { createRenderUiTool } from "../src/a2ui/tool.ts"
import { a2uiComposition } from "../src/a2ui/composition.ts"
import { A2UI_PROFILE } from "../src/shipped.ts"

const catalog = compileCatalog(catalogDocument)

function toolWithStore() {
  const store = createSurfaceStore({ catalog })
  return { store, tool: createRenderUiTool({ catalog, store }) }
}

function modelResult(tool: ReturnType<typeof createRenderUiTool>, result: unknown): string {
  return String(tool.modelResult?.(result))
}

Deno.test("a2ui: el prompt sale del catálogo y el ejemplo compone", () => {
  const prompt = catalogPrompt(catalogDocument)
  assertStringIncludes(prompt, "rorqual.dev:a2ui-kit@1")
  assertStringIncludes(prompt, "render_ui")
  for (const name of ["Text", "Button", "TextField", "KeyValue", "List"]) {
    assertStringIncludes(prompt, `- ${name}:`)
  }
  for (const name of ["formatString", "formatCurrency", "required", "email"]) {
    assertStringIncludes(prompt, `- ${name}(`)
  }
  const store = createSurfaceStore({ catalog })
  const result = store.applyAll(EXAMPLE_MESSAGES)
  assert(result.ok, `el ejemplo no compone: ${JSON.stringify(result)}`)
  assertEquals(store.list().length, 1)
})

Deno.test("a2ui: render_ui valida, devuelve el wrapper y proyecta la superficie", () => {
  const { store, tool } = toolWithStore()
  const result = tool.execute({ messages: EXAMPLE_MESSAGES })
  assert(!("error" in (result as Record<string, unknown>)))
  assertEquals(store.list().length, 1)
  const projection = modelResult(tool, result)
  assertStringIncludes(projection, "superficie order-card")
  assertStringIncludes(projection, "10 componentes")
  assertStringIncludes(projection, "rorqual.dev:a2ui-kit@1")
})

Deno.test("a2ui: render_ui mantiene las superficies entre llamadas", () => {
  const { store, tool } = toolWithStore()
  tool.execute({ messages: EXAMPLE_MESSAGES })
  const update = [{
    version: "1.0",
    updateDataModel: { surfaceId: "order-card", path: "/order/note", value: "Llamar antes" },
  }]
  const result = tool.execute({ messages: update })
  assert(!("error" in (result as Record<string, unknown>)))
  const surface = store.surface("order-card")
  assert(surface !== undefined)
  assertEquals((surface.dataModel as { order: { note: string } }).order.note, "Llamar antes")
  assertStringIncludes(modelResult(tool, result), "superficie order-card")
})

Deno.test("a2ui: un lote inválido rechaza con código y path y no deja nada", () => {
  const { store, tool } = toolWithStore()
  const result = tool.execute({
    messages: [
      EXAMPLE_MESSAGES[0],
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "order-card",
          components: [{ id: "new", component: "Boton", text: "No existe" }],
        },
      },
    ],
  })
  const error = (result as { error: { code: string; path: string; message: string } }).error
  assertEquals(error.code, "VALIDATION_FAILED")
  assertEquals(error.path, "/components/0/component")
  assertStringIncludes(error.message, "Boton")
  assertEquals(store.list().length, 0)
  assertStringIncludes(modelResult(tool, result), "render_ui rechazado")
})

Deno.test("a2ui: render_ui exige el wrapper con messages", () => {
  const { tool } = toolWithStore()
  assertThrows(() => tool.execute({}), TypeError, "messages")
  assertThrows(() => tool.execute({ messages: [] }), TypeError, "messages")
})

Deno.test("a2ui: la composición monta render-ui antes del agente", () => {
  const entry = a2uiComposition({
    workspace: "/tmp/rorqual-a2ui",
    fileSystem: {
      pathStyle: "posix",
      realPath: (path: string) => Promise.resolve(path),
      stat: () => Promise.resolve({ isDirectory: true }),
    } as never,
  })
  const ids = entry.build({}).map((node) => node.id)
  assert(ids.includes("render-ui"))
  assert(ids.indexOf("render-ui") < ids.indexOf("agent"))
  assert(ids.includes("fs-tools"))
})

Deno.test("a2ui: el perfil sembrado declara la composición a2ui", () => {
  assertEquals(A2UI_PROFILE.plugins, [{ id: "a2ui" }])
  assertEquals(A2UI_PROFILE.mode, "web-a2ui")
})
