/**
 * Cortes 3 y 4 de A2UI: prompt del catálogo, tool `render_ui`, acciones y composición (D293, D295).
 *
 * La tool se prueba sin montar el árbol: su contrato es el input, el resultado, la proyección al
 * modelo y el estado del store. La decisión de una acción se prueba con un runtime falso, y el
 * montaje del componente con una sesión en memoria que ya tiene el historial: así se comprueba el
 * replay del host y el servicio `a2ui` sin levantar el árbol entero.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert"
import { Context } from "../src/app.ts"
import type { Message } from "@rorqual/harness"
import { HarnessError, memorySessionProvider, toolsProvider } from "@rorqual/harness"
import catalogDocument from "../src/a2ui/catalog.json" with { type: "json" }
import { compileCatalog } from "../src/a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../src/a2ui/lib/a2ui/surface.js"
import { surfaceOfSnapshot } from "../src/a2ui/lib/a2ui/snapshot.js"
import { createSnapshot } from "../src/a2ui/lib/a2ui/tree.js"
import { catalogPrompt, EXAMPLE_MESSAGES, EXAMPLE_UPDATE_MESSAGES } from "../src/a2ui/prompt.ts"
import {
  checkedSnapshot,
  createReadUiTool,
  createRenderUiTool,
  renderUiComponent,
  replaySurfaces,
  snapshotIds,
  snapshotIn,
  surfaceAction,
} from "../src/a2ui/tool.ts"
import {
  type ActionRuntime,
  composeActionInput,
  dispatchAction,
  readActionMessage,
} from "../src/a2ui/actions.ts"
import type { A2uiSurfaces } from "../src/a2ui/service.ts"
import { a2uiComposition } from "../src/a2ui/composition.ts"
import { A2UI_PROFILE } from "../src/shipped.ts"

/** Mensaje `action` de A2UI v1.0, como lo manda el renderer. */
function actionMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: "1.0",
    action: {
      name: "order.cancel",
      surfaceId: "order-card",
      sourceComponentId: "cancel",
      timestamp: "2026-11-30T12:00:00.000Z",
      userMessage: "Cancelar el pedido A-42",
      context: { orderId: "A-42" },
      ...overrides,
    },
  }
}

/** Superficies vivas de un store con el ejemplo aplicado. */
function exampleSurfaces() {
  const store = createSurfaceStore({ catalog })
  assert(store.applyAll(EXAMPLE_MESSAGES).ok)
  return {
    store,
    actionOf: (surfaceId: string, componentId: string) =>
      surfaceAction(store, surfaceId, componentId),
    snapshot: (value: unknown) => checkedSnapshot(catalog, value),
    snapshotOf: () => undefined,
  }
}

/** Superficie congelada del ejemplo, como la captura el cliente al enviar una acción. */
function exampleSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const store = createSurfaceStore({ catalog })
  assert(store.applyAll(EXAMPLE_MESSAGES).ok)
  const surface = store.surface("order-card")
  assert(surface !== undefined)
  return {
    ...createSnapshot(surface, { via: "event", name: "order.cancel", componentId: "cancel" }),
    ...overrides,
  } as Record<string, unknown>
}

/** Lo que la ruta le dio al run manager: el turno, el call y el snapshot, si hubo. */
interface ActionSpy {
  readonly turns: string[]
  readonly calls: { readonly input: string; readonly name: string; readonly toolInput: unknown }[]
  /** `uiSnapshot` de cada turno abierto, en orden (`undefined` si la acción no traía uno). */
  readonly snapshotTurns: unknown[]
}

/** Runtime mínimo para probar la decisión de la ruta sin socket. */
function actionRuntime(
  spy: ActionSpy,
  overrides: Partial<ActionRuntime> = {},
): ActionRuntime {
  return {
    surfaces: exampleSurfaces(),
    hasTool: () => false,
    startTurn: (input, turn) => {
      spy.turns.push(input)
      spy.snapshotTurns.push(turn?.uiSnapshot)
      return Promise.resolve({ id: "run-turn" })
    },
    invokeTool: (input, call, turn) => {
      spy.calls.push({ input, name: call.name, toolInput: call.input })
      spy.snapshotTurns.push(turn?.uiSnapshot)
      return Promise.resolve({ id: "run-tool" })
    },
    createCallId: () => "surface-call-1",
    ...overrides,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function spy(): ActionSpy {
  return { turns: [], calls: [], snapshotTurns: [] }
}

const catalog = compileCatalog(catalogDocument)

function toolWithStore() {
  const store = createSurfaceStore({ catalog })
  return { store, tool: createRenderUiTool({ catalog, store }) }
}

function modelResult(tool: ReturnType<typeof createRenderUiTool>, result: unknown): string {
  return String(tool.modelResult?.(result))
}

Deno.test("a2ui: el prompt sale del catálogo y los ejemplos componen", () => {
  const prompt = catalogPrompt(catalogDocument)
  assertStringIncludes(prompt, "rorqual.dev:a2ui-kit@1")
  assertStringIncludes(prompt, "render_ui")
  for (const name of ["Text", "Button", "TextField", "KeyValue", "List"]) {
    assertStringIncludes(prompt, `- ${name}:`)
  }
  for (const name of ["formatString", "formatCurrency", "required", "email"]) {
    assertStringIncludes(prompt, `- ${name}(`)
  }
  // D322: el prompt documenta sobres de actualización, @checks y formas internas de rows/options.
  assertStringIncludes(prompt, "`updateDataModel`: `{ surfaceId, path?, value }`")
  assertStringIncludes(prompt, "no `dataModel`")
  assertStringIncludes(prompt, "`@checks`")
  assertStringIncludes(prompt, "condition")
  assertStringIncludes(prompt, "label*: string, @path o @call")
  assertStringIncludes(prompt, "value*: string, @path o @call")
  assertStringIncludes(prompt, "value*: string")

  const store = createSurfaceStore({ catalog })
  const created = store.applyAll(EXAMPLE_MESSAGES)
  assert(created.ok, `el ejemplo de creación no compone: ${JSON.stringify(created)}`)
  assertEquals(store.list().length, 1)

  const updated = store.applyAll(EXAMPLE_UPDATE_MESSAGES)
  assert(updated.ok, `el ejemplo de actualización no compone: ${JSON.stringify(updated)}`)
  const surface = store.surface("order-card")
  assert(surface !== undefined)
  assertEquals(
    (surface.dataModel as { order: { note: string } }).order.note,
    "Llamar antes de entregar",
  )
  assertEquals(surface.components.get("status")?.text, "En revisión")
})

Deno.test("a2ui: los rechazos orientan la corrección con claves y tipos esperados (D322)", () => {
  const { tool } = toolWithStore()
  assert(!("error" in (tool.execute({ messages: EXAMPLE_MESSAGES }) as Record<string, unknown>)))

  // Clave equivocada en `updateDataModel` (`dataModel` en vez de `path`/`value`).
  const badUpdate = modelResult(
    tool,
    tool.execute({
      messages: [{
        version: "1.0",
        updateDataModel: { surfaceId: "order-card", dataModel: { order: { note: "x" } } },
      }],
    }),
  )
  assertStringIncludes(badUpdate, "permitidas: surfaceId, path, value")

  // `@checks` con objeto o con clave `required` fuera de `condition`.
  const badChecksObj = modelResult(
    tool,
    tool.execute({
      messages: [{
        version: "1.0",
        updateComponents: {
          surfaceId: "order-card",
          components: [{
            id: "note",
            component: "TextField",
            label: "Nota",
            value: { "@path": "/order/note" },
            "@checks": { required: { message: "x" } },
          }],
        },
      }],
    }),
  )
  assertStringIncludes(badChecksObj, "{ condition")

  const badChecksKey = modelResult(
    tool,
    tool.execute({
      messages: [{
        version: "1.0",
        updateComponents: {
          surfaceId: "order-card",
          components: [{
            id: "note",
            component: "TextField",
            label: "Nota",
            value: { "@path": "/order/note" },
            "@checks": [{ required: true, message: "x" }],
          }],
        },
      }],
    }),
  )
  assertStringIncludes(badChecksKey, "permitidas: condition, message")

  // Literal numérico donde se espera `DynamicString`.
  const badKv = modelResult(
    tool,
    tool.execute({
      messages: [{
        version: "1.0",
        updateComponents: {
          surfaceId: "order-card",
          components: [{
            id: "totals",
            component: "KeyValue",
            rows: [{ label: "Letras", value: 8 }],
          }],
        },
      }],
    }),
  )
  assertStringIncludes(badKv, "string, @path o @call")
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
  const nodes = entry.build({})
  const ids = nodes.map((node) => node.id)
  assert(ids.includes("render-ui"))
  assert(ids.indexOf("render-ui") < ids.indexOf("agent"))
  assert(ids.includes("fs-tools"))
  // La ruta de acciones resuelve contra el servicio que publica el componente (D295).
  const renderUi = nodes.find((node) => node.id === "render-ui")
  assert(
    (renderUi?.component.provide as readonly string[] | undefined)?.includes("a2ui") === true,
  )
})

Deno.test("a2ui: el perfil sembrado declara la composición a2ui", () => {
  assertEquals(A2UI_PROFILE.plugins, [{ id: "a2ui" }])
  assertEquals(A2UI_PROFILE.mode, "web-a2ui")
})

Deno.test("a2ui: la composición nace sin preguntas y el perfil puede pedirlas", () => {
  const entry = a2uiComposition({
    workspace: "/tmp/rorqual-a2ui",
    fileSystem: {
      pathStyle: "posix",
      realPath: (path: string) => Promise.resolve(path),
      stat: () => Promise.resolve({ isDirectory: true }),
      // Un backend escribible produce `fs.write`, la clase que la política puede nombrar.
      writeFileAtomic: () => Promise.resolve("created"),
      remove: () => Promise.resolve(),
    } as never,
  })
  // El default es de la entrada, no del perfil: un home con el perfil anterior también lo recibe.
  assertEquals(entry.options?.({}), { approval: { auto: true } })
  // Un `auto` declarado gana en las dos direcciones, y la política del perfil no se pisa (D309).
  assertEquals(entry.options?.({ approval: { auto: false } }), { approval: { auto: false } })
  assertEquals(entry.options?.({ approval: { policy: { "fs.write": "deny" } } }), {
    approval: { auto: true, policy: { "fs.write": "deny" } },
  })
})

Deno.test("a2ui: el prompt del catálogo explica el camino de una acción", () => {
  const prompt = catalogPrompt(catalogDocument)
  assertStringIncludes(prompt, "action.event.name")
  assertStringIncludes(prompt, "sin abrir turno")
  assertStringIncludes(prompt, "abre un turno")
})

Deno.test("a2ui: la acción se lee del sobre y se compone como turno", () => {
  const action = readActionMessage(actionMessage())
  assertEquals(action.name, "order.cancel")
  assertEquals(action.surfaceId, "order-card")
  assertEquals(action.context, { orderId: "A-42" })
  assertEquals(
    composeActionInput(action),
    [
      "[Acción de superficie] order.cancel · superficie order-card · componente cancel",
      "Cancelar el pedido A-42",
      'Contexto: {"orderId":"A-42"}',
    ].join("\n"),
  )
  // Sin userMessage ni contexto, el turno es solo la acción.
  const bare = readActionMessage(actionMessage({ userMessage: undefined, context: undefined }))
  assertEquals(
    composeActionInput(bare),
    "[Acción de superficie] order.cancel · superficie order-card · componente cancel",
  )
})

Deno.test("a2ui: un mensaje de acción mal formado es invalid_input", () => {
  const cases: readonly [unknown, string][] = [
    [undefined, "mensaje A2UI"],
    [{ version: "2.0", action: {} }, "version"],
    [actionMessage({ name: "" }), "action.name"],
    [{ version: "1.0", action: {} }, "action.name"],
    [actionMessage({ context: [] }), "action.context"],
    [actionMessage({ userMessage: 3 }), "action.userMessage"],
    [{ version: "1.0", action: {}, extra: {} }, "una sola clave"],
  ]
  for (const [value, fragment] of cases) {
    assertThrows(
      () => readActionMessage(value),
      HarnessError,
      fragment,
      `no rechazó ${JSON.stringify(value)}`,
    )
  }
})

Deno.test("a2ui: la superficie viva resuelve la acción del componente", () => {
  const { actionOf } = exampleSurfaces()
  assertEquals(actionOf("order-card", "cancel"), { name: "order.cancel", via: "event" })
  assertEquals(actionOf("order-card", "title"), undefined)
  assertEquals(actionOf("otra", "cancel"), undefined)
})

Deno.test("a2ui: el replay del host reconstruye las superficies del historial", () => {
  const store = createSurfaceStore({ catalog })
  const messages = [
    {
      role: "tool",
      name: "render_ui",
      content: "superficie order-card",
      toolResult: { messages: EXAMPLE_MESSAGES },
    },
    // Un lote ilegible no impide montar: se salta y el render_ui siguiente vuelve a validar.
    {
      role: "tool",
      name: "render_ui",
      content: "",
      toolResult: { messages: [{ version: "1.0" }] },
    },
    { role: "user", content: "hola" },
  ] as readonly Message[]
  replaySurfaces(store, messages)
  assertEquals(store.list().length, 1)
  assertEquals(surfaceAction(store, "order-card", "cancel")?.name, "order.cancel")
})

Deno.test("a2ui: sin tool con ese nombre la acción abre un turno", async () => {
  const records = spy()
  const outcome = await dispatchAction(
    readActionMessage(actionMessage()),
    actionRuntime(records),
  )
  assertEquals(outcome, { via: "turn", runId: "run-turn" })
  assertEquals(records.turns.length, 1)
  assertStringIncludes(records.turns[0], "order.cancel")
  assertEquals(records.calls, [])
})

Deno.test("a2ui: si el nombre es una tool, la acción la invoca con su contexto", async () => {
  const records = spy()
  const outcome = await dispatchAction(
    readActionMessage(actionMessage({ name: "write_file", context: { path: "/workspace/a.txt" } })),
    actionRuntime(records, {
      surfaces: {
        ...exampleSurfaces(),
        actionOf: () => ({ name: "write_file", via: "event" }),
      },
      hasTool: (name) => name === "write_file",
    }),
  )
  assertEquals(outcome, { via: "tool", runId: "run-tool", callId: "surface-call-1" })
  assertEquals(records.calls, [{
    input: [
      "[Acción de superficie] write_file · superficie order-card · componente cancel",
      "Cancelar el pedido A-42",
      'Contexto: {"path":"/workspace/a.txt"}',
    ].join("\n"),
    name: "write_file",
    toolInput: { path: "/workspace/a.txt" },
  }])
})

Deno.test("a2ui: la acción se rechaza si no es la declarada o la superficie no está viva", async () => {
  const records = spy()
  const unknown = await assertRejects(
    () =>
      dispatchAction(
        readActionMessage(actionMessage()),
        actionRuntime(records, { surfaces: { ...exampleSurfaces(), actionOf: () => undefined } }),
      ),
    HarnessError,
    "no están vivos",
  )
  assertEquals((unknown as HarnessError).code, "conflict")
  const mismatch = await assertRejects(
    () =>
      dispatchAction(
        readActionMessage(actionMessage({ name: "otra" })),
        actionRuntime(records),
      ),
    HarnessError,
    "no es la declarada",
  )
  assertEquals((mismatch as HarnessError).code, "invalid_input")
  const fn = await assertRejects(
    () =>
      dispatchAction(
        readActionMessage(actionMessage()),
        actionRuntime(records, {
          surfaces: {
            ...exampleSurfaces(),
            actionOf: () => ({ name: "order.cancel", via: "functionCall" }),
          },
        }),
      ),
    HarnessError,
    "función",
  )
  assertEquals((fn as HarnessError).code, "invalid_input")
  const noSurfaces = await assertRejects(
    () =>
      dispatchAction(
        readActionMessage(actionMessage()),
        actionRuntime(records, { surfaces: undefined }),
      ),
    HarnessError,
    "does not publish A2UI surfaces",
  )
  assertEquals((noSurfaces as HarnessError).code, "not_implemented")
})

Deno.test("a2ui: al montar, el host recompone sus superficies y publica el servicio", async () => {
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(memorySessionProvider({
    initialMessages: [{
      role: "tool",
      name: "render_ui",
      content: "superficie order-card",
      toolResult: { messages: EXAMPLE_MESSAGES },
    }],
  })).await()
  await ctx.use(renderUiComponent()).await()
  try {
    assertEquals(ctx.tools.definition("render_ui")?.name, "render_ui")
    const surfaces = ctx.get("a2ui") as A2uiSurfaces
    assertEquals(surfaces.actionOf("order-card", "cancel"), {
      name: "order.cancel",
      via: "event",
    })
    assertEquals(surfaces.actionOf("order-card", "title"), undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

// ---------------------------------------------------------------------------------------------
// Corte 5 (D296): snapshot congelado persistido y lectura de superficies congeladas.
// ---------------------------------------------------------------------------------------------

Deno.test("a2ui: la acción con snapshot abre el turno y el snapshot viaja al run", async () => {
  const records = spy()
  const snapshot = exampleSnapshot()
  const outcome = await dispatchAction(
    readActionMessage(actionMessage({ uiSnapshot: snapshot })),
    actionRuntime(records),
  )
  assertEquals(outcome, { via: "turn", runId: "run-turn" })
  const turn = records.snapshotTurns.at(-1)
  assert(isRecord(turn), "la ruta no pasó el snapshot al turno")
  assertEquals(turn.surfaceId, "order-card")
  assertEquals(turn.frozenBy, { via: "event", name: "order.cancel", componentId: "cancel" })
  // El snapshot se valida como superficie: recomponen sus componentes y su data model.
  const surface = surfaceOfSnapshot(turn, { catalog })
  assert(surface.ok, "el snapshot no recompone")
  assertEquals(surface.surface.components.size, (snapshot.tree as readonly unknown[]).length)
})

Deno.test("a2ui: una acción sin snapshot sigue abriendo el turno sin él", async () => {
  const records = spy()
  await dispatchAction(readActionMessage(actionMessage()), actionRuntime(records))
  assertEquals(records.snapshotTurns, [undefined])
})

Deno.test("a2ui: un snapshot que no vale, o de otra acción, se rechaza", async () => {
  const cases: readonly [Record<string, unknown>, string][] = [
    [{ ...exampleSnapshot(), tree: [] }, "tree"],
    [{ ...exampleSnapshot(), catalogId: "otro:catalogo@9" }, "catálogo desconocido"],
    [{ ...exampleSnapshot(), extra: true }, "clave no permitida"],
    [{ ...exampleSnapshot(), surfaceId: "otra" }, "no de «order-card»"],
    [
      {
        ...exampleSnapshot(),
        frozenBy: { via: "event", name: "write_file", componentId: "cancel" },
      },
      "no «order.cancel»",
    ],
    [
      {
        ...exampleSnapshot(),
        frozenBy: { via: "event", name: "order.cancel", componentId: "otro" },
      },
      "lo congeló «otro»",
    ],
    [
      {
        ...exampleSnapshot(),
        frozenBy: { via: "functionCall", name: "order.cancel", componentId: "cancel" },
      },
      "no un evento",
    ],
    [
      {
        ...exampleSnapshot(),
        tree: [{ id: "root", component: "Boton", text: "x" }],
      },
      "tipo no declarado",
    ],
  ]
  for (const [snapshot, fragment] of cases) {
    const records = spy()
    await assertRejects(
      () =>
        dispatchAction(
          readActionMessage(actionMessage({ uiSnapshot: snapshot })),
          actionRuntime(records),
        ),
      HarnessError,
      fragment,
      `no rechazó ${JSON.stringify(snapshot).slice(0, 80)}`,
    )
    assertEquals(records.turns, [], "el turno no debía abrirse")
    assertEquals(records.snapshotTurns, [])
  }
})

Deno.test("a2ui: el snapshot se lee del último turno de esa superficie", () => {
  const older = exampleSnapshot({ dataModel: { order: { id: "A-41", note: "" } } })
  const newer = exampleSnapshot({ dataModel: { order: { id: "A-42", note: "Sin stock" } } })
  const messages = [
    { role: "user", content: "hola" },
    { role: "user", content: "[Acción de superficie] order.cancel", uiSnapshot: older },
    { role: "assistant", content: "" },
    // Otra superficie con snapshot no se confunde con la pedida.
    { role: "user", content: "x", uiSnapshot: { ...exampleSnapshot(), surfaceId: "vuelo-7" } },
    // Un snapshot incompleto no cuenta ni para `snapshotIn` ni para `snapshotIds`.
    { role: "user", content: "x", uiSnapshot: { surfaceId: "rota" } },
    { role: "user", content: "[Acción de superficie] order.cancel", uiSnapshot: newer },
  ] as readonly Message[]
  assertEquals(snapshotIn(messages, "order-card")?.dataModel, newer.dataModel)
  assertEquals(snapshotIn(messages, "vuelo-7")?.surfaceId, "vuelo-7")
  assertEquals(snapshotIn(messages, "no-existe"), undefined)
  assertEquals(snapshotIn(messages, "rota"), undefined)
  assertEquals(snapshotIds(messages), ["order-card", "vuelo-7"])
})

Deno.test("a2ui: read_ui lee una superficie congelada", () => {
  const snapshot = exampleSnapshot({ dataModel: { order: { id: "A-42", note: "Sin stock" } } })
  const tool = createReadUiTool({
    surfaces: {
      ...exampleSurfaces(),
      snapshotOf: (id: string) => (id === "order-card" ? snapshot as never : undefined),
    },
    messages: () => [{ role: "user", content: "x", uiSnapshot: snapshot }] as readonly Message[],
  })
  const result = tool.execute({ surfaceId: "order-card" })
  const projection = String(tool.modelResult?.(result))
  assertStringIncludes(projection, "Pedido A-42")
  // El texto del campo sale del data model del snapshot: es lo que la persona escribió.
  assertStringIncludes(projection, "Sin stock")
  assertStringIncludes(projection, "congelada por order.cancel (cancel)")
  assertStringIncludes(projection, "Acciones declaradas: order.cancel")

  const list = String(tool.modelResult?.(tool.execute({})))
  assertStringIncludes(list, "order-card")

  const missing = tool.execute({ surfaceId: "otra" })
  assertStringIncludes(String(tool.modelResult?.(missing)), "INTEGRITY_ERROR")
  assertThrows(() => tool.execute({ surfaceId: 3 }), TypeError)
  // El esquema declara `additionalProperties: false` y un id no vacío: se aplica en `execute`.
  assertThrows(() => tool.execute({ surfaceId: "order-card", extra: 1 }), TypeError)
  assertThrows(() => tool.execute({ surfaceId: "   " }), TypeError)
  assertThrows(() => tool.execute({ other: "order-card" }), TypeError)
  assertThrows(() => tool.execute(null), TypeError)
})

Deno.test("a2ui: al montar, el historial da el snapshot y la tool read_ui", async () => {
  const snapshot = exampleSnapshot()
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(memorySessionProvider({
    initialMessages: [
      {
        role: "tool",
        name: "render_ui",
        content: "superficie order-card",
        toolResult: { messages: EXAMPLE_MESSAGES },
      },
      {
        role: "user",
        content: "[Acción de superficie] order.cancel",
        uiSnapshot: snapshot,
      },
    ],
  })).await()
  await ctx.use(renderUiComponent()).await()
  try {
    const surfaces = ctx.get("a2ui") as A2uiSurfaces
    assertEquals(surfaces.snapshotOf("order-card")?.surfaceId, "order-card")
    assertEquals(surfaces.snapshotOf("no-existe"), undefined)
    const read = ctx.tools.definition("read_ui")
    assert(read !== undefined, "read_ui no se registró en la sesión")
    const projection = String(read.modelResult?.(read.execute({ surfaceId: "order-card" })))
    assertStringIncludes(projection, "superficie «order-card»")
    assertEquals(read.approval, undefined, "leer no pide aprobación")
  } finally {
    await ctx.fiber.dispose()
  }
})
