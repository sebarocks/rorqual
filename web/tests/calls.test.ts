/**
 * Tarjeta de una llamada de tool del chat `web-a2ui`: la fila cerrada y su cuerpo.
 *
 * La tarjeta es una sola —la abre la llamada y la rellena el resultado—, así que lo único que se
 * decide aquí es qué se ve sin abrir (el resumen de los argumentos) y qué se ve al abrir (la entrada
 * formateada). El resumen no puede inventar: si el argumento principal no es texto, cae al JSON.
 */
import { assertEquals } from "@std/assert"
import { actionSummary, callSummary, formatInput, renderUiSummary } from "../a2ui/lib/calls.js"

Deno.test("llamada: el resumen de la fila cerrada es el argumento que la persona reconoce", () => {
  assertEquals(callSummary("run_command", { command: "ls -la" }), "ls -la")
  assertEquals(
    callSummary("read_file", { path: "dev-docs/a2ui/prototipo.md" }),
    "dev-docs/a2ui/prototipo.md",
  )
  assertEquals(callSummary("read_ui", { surfaceId: "s-order" }), "s-order")
  assertEquals(callSummary("grep", { pattern: "toolCall", path: "web" }), "toolCall")
})

Deno.test("llamada: un resumen de varias líneas se aplana y se recorta", () => {
  const summary = callSummary("run_command", { command: `git log\n${"x".repeat(200)}` })
  assertEquals(summary.startsWith("git log "), true)
  assertEquals(summary.includes("\n"), false)
  assertEquals(summary.endsWith("…"), true)
  assertEquals(summary.length, 96)
})

Deno.test("llamada: sin argumento principal el resumen es el JSON compacto", () => {
  assertEquals(callSummary("add", { a: 2, b: 3 }), '{"a":2,"b":3}')
  assertEquals(callSummary("noop", {}), "{}")
  assertEquals(callSummary("noop", undefined), "")
  assertEquals(callSummary("noop", null), "")
  assertEquals(callSummary("noop", "texto suelto"), "texto suelto")
})

Deno.test("llamada: render_ui resume la operación y el surfaceId en una línea (D323)", () => {
  assertEquals(
    callSummary("render_ui", {
      messages: [{ version: "1.0", createSurface: { surfaceId: "ahogado" } }],
    }),
    "crear ahogado",
  )
  assertEquals(
    renderUiSummary({
      messages: [
        { version: "1.0", updateDataModel: { surfaceId: "ahogado", path: "/x", value: 1 } },
        { version: "1.0", updateComponents: { surfaceId: "ahogado", components: [] } },
      ],
    }),
    "actualizar datos ahogado · actualizar ahogado",
  )
  assertEquals(
    renderUiSummary({
      messages: [{ version: "1.0", deleteSurface: { surfaceId: "ahogado" } }],
    }),
    "eliminar ahogado",
  )
  assertEquals(callSummary("render_ui", { messages: [{ version: "1.0" }] }), "")
})

Deno.test("acción: actionSummary resume acción, mensaje y contexto en una línea truncada (D323)", () => {
  assertEquals(
    actionSummary({
      name: "ahogado.guess",
      userMessage: "Pruebo la letra E",
      entries: [["letra", "E"]],
    }),
    "ahogado.guess · Pruebo la letra E · letra=E",
  )
  const long = actionSummary({
    name: "order.cancel",
    userMessage: `Motivo:\n${"x".repeat(120)}`,
    entries: [["orderId", "A-42"]],
  })
  assertEquals(long.includes("\n"), false)
  assertEquals(long.endsWith("…"), true)
  assertEquals(long.length, 96)
})

Deno.test("llamada: la entrada abierta va formateada y con tope", () => {
  assertEquals(formatInput({ command: "ls -la" }), '{\n  "command": "ls -la"\n}')
  assertEquals(formatInput("ls -la"), "ls -la")
  assertEquals(formatInput(undefined), "")
  const long = formatInput({ text: "x".repeat(6000) })
  assertEquals(long.endsWith("…"), true)
  assertEquals(long.length, 6000)
})
