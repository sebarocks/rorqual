/**
 * Trayectoria del shell `web-a2ui`: derivación pura del log de la sesión.
 *
 * La trayectoria no tiene almacén propio y no debe inventar lo que el log no guarda: estas pruebas
 * fijan los turnos, la pareja llamada/resultado, los rechazos del catálogo, la acción de una
 * superficie y el filtro de lo que falló.
 */
import { assert, assertEquals } from "@std/assert"
import {
  contextValue,
  deriveTrajectory,
  filterTrajectory,
  formatDuration,
  groupByTurn,
  parseActionContent,
  TRAJECTORY_FILTERS,
  trajectoryJson,
  trajectoryText,
} from "../a2ui/lib/trajectory.js"

const messages = [
  { role: "system", content: "prompt", sections: {} },
  { role: "user", content: "Muéstrame el pedido A-42" },
  {
    role: "assistant",
    content: "Lo dibujo.",
    usage: { input: 120, output: 40 },
    toolCalls: [{ id: "c-1", name: "render_ui", input: { messages: [] } }],
  },
  {
    role: "tool",
    content: "superficie s-42 · 3 componentes",
    name: "render_ui",
    toolCallId: "c-1",
    toolResult: {
      messages: [
        {
          version: "1.0",
          createSurface: { surfaceId: "s-42", components: [{ id: "root", component: "Text" }] },
        },
      ],
    },
  },
  { role: "user", content: "¿Y el total?" },
]

Deno.test("trayectoria: los turnos empiezan en el mensaje del usuario y saltan el prompt", () => {
  const { items, counts } = deriveTrajectory({ messages })
  assertEquals(items.map((item) => item.turn), [1, 1, 1, 1, 1, 2])
  assertEquals(items.map((item) => item.filter), [
    "chat",
    "events",
    "chat",
    "tools",
    "ui",
    "chat",
  ])
  assertEquals(counts.all, 6)
  assertEquals(counts.chat, 3)
  assertEquals(counts.tools, 1)
  assertEquals(counts.ui, 1)
  assertEquals(counts.events, 1)
  assertEquals(groupByTurn(items).map((group) => group.turn), [1, 2])
  assertEquals(groupByTurn(items).map((group) => group.items.length), [5, 1])
})

Deno.test("trayectoria: la llamada y su resultado se ven por separado y con su duración", () => {
  const { items } = deriveTrajectory({
    messages,
    durations: new Map([["c-1", 1234]]),
  })
  const call = items.find((item) => item.kind === "call")
  const result = items.find((item) => item.title === "render_ui")
  assert(call !== undefined)
  assertEquals(call.filter, "tools")
  assertEquals(call.title, "→ render_ui")
  assert(result !== undefined)
  assertEquals(result.durationMs, 1234)
  assertEquals(trajectoryText([result]).includes("1.2 s"), true)
})

Deno.test("trayectoria: un rechazo del catálogo se ve con código, path y en el filtro de errores", () => {
  const rejected = {
    role: "tool",
    content: "El tipo «Boton» no está en el catálogo.",
    name: "render_ui",
    toolResult: {
      error: {
        code: "VALIDATION_FAILED",
        path: "/components/3/component",
        message: "El tipo «Boton» no está en el catálogo.",
      },
    },
  }
  const { items } = deriveTrajectory({ messages: [{ role: "user", content: "x" }, rejected] })
  const item = items.at(-1)
  assert(item !== undefined)
  assertEquals(item.failed, true)
  assertEquals(item.filter, "ui")
  assertEquals(item.title, "render_ui rechazado · VALIDATION_FAILED")
  assertEquals(item.detail, "/components/3/component · El tipo «Boton» no está en el catálogo.")
  assertEquals(filterTrajectory(items, "errors").length, 1)
})

Deno.test("trayectoria: la acción de una superficie se reconstruye del texto y del snapshot", () => {
  const action = {
    role: "user",
    content:
      'Acción de superficie «order.cancel»\nCancelar el pedido A-42\nContexto: {"orderId":"A-42"}',
    uiSnapshot: {
      surfaceId: "s-42",
      catalogId: "rorqual.dev:a2ui-kit@1",
      components: [],
      dataModel: {},
      frozenBy: { via: "event", name: "order.cancel", componentId: "cancel" },
    },
  }
  const { items } = deriveTrajectory({ messages: [action] })
  const item = items[0]
  assert(item !== undefined)
  assertEquals(item.kind, "action")
  assertEquals(item.title, "Acción de superficie · order.cancel")
  assertEquals(item.detail, "Cancelar el pedido A-42 · contexto: orderId=A-42 · superficie s-42")
})

Deno.test("trayectoria: el parser del turno compuesto conserva el mensaje multilínea", () => {
  const parsed = parseActionContent(
    'Acción «x»\nprimera línea\nsegunda línea\nContexto: {"a":1,"b":[2]}',
  )
  assertEquals(parsed.userMessage, "primera línea\nsegunda línea")
  assertEquals(parsed.context, { a: 1, b: [2] })
  assertEquals(parseActionContent("sin cabecera").context, {})
})

Deno.test("trayectoria: los filtros cuentan lo que la barra muestra", () => {
  const { items, counts } = deriveTrajectory({
    messages,
    approvals: [{ id: "a-1", kind: "tool", summary: "write_file" }],
    events: [
      { kind: "action", title: "order.cancel · enviando" },
      { kind: "error", title: "fallo de transporte" },
    ],
  })
  assertEquals(counts.all, 9)
  assertEquals(counts.events, 4)
  assertEquals(counts.errors, 1)
  assertEquals(filterTrajectory(items, "events").length, 4)
  assertEquals(filterTrajectory(items, "errors").map((item) => item.kind), ["error"])
  assertEquals(TRAJECTORY_FILTERS.map((filter) => filter.id), [
    "all",
    "chat",
    "tools",
    "ui",
    "errors",
    "events",
  ])
})

Deno.test("trayectoria: el texto y el volcado crudo son estables", () => {
  const text = trajectoryText([
    {
      filter: "tools",
      kind: "tool",
      turn: 2,
      title: "← read_file · resultado",
      detail: "12 líneas",
    },
  ])
  assertEquals(text, "[turno 2] ← read_file · resultado · 12 líneas")
  const json = JSON.parse(trajectoryJson({ messages, approvals: [] }))
  assertEquals(json.messages.length, messages.length)
  assertEquals(json.approvals, [])
  assertEquals(formatDuration(12), "12 ms")
  assertEquals(formatDuration(2500), "2.5 s")
  assertEquals(contextValue({ a: 1 }), '{"a":1}')
})
