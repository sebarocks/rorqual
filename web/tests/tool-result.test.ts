/**
 * Pruebas puras del resumen de resultados de tool (M22.4).
 *
 * El cliente pliega el cuerpo del resultado y deja a la vista solo este resumen, así que lo que se
 * prueba aquí es lo único que el lector ve sin desplegar: líneas, bytes, código de salida y fallo.
 * La tarjeta de `app.js` y los estilos no se prueban: la suite no tiene DOM.
 */
import { assert, assertEquals } from "@std/assert"
import { describeToolResult } from "../basic/lib/tool-result.js"

Deno.test("tool-result: un texto plano se resume en líneas y bytes", () => {
  assertEquals(describeToolResult("read_file", "hola\nmundo\n"), {
    failed: false,
    summary: "2 líneas · 11 B",
  })
})

Deno.test("tool-result: una sola línea no cuenta el salto final", () => {
  assertEquals(describeToolResult("list_dir", "a.txt"), {
    failed: false,
    summary: "1 línea · 5 B",
  })
  assertEquals(describeToolResult("list_dir", "a.txt\n"), {
    failed: false,
    summary: "1 línea · 6 B",
  })
})

Deno.test("tool-result: un resultado vacío lo dice", () => {
  assertEquals(describeToolResult("http_fetch", ""), { failed: false, summary: "sin contenido" })
})

Deno.test("tool-result: una tool sin formato propio se resume por tamaño", () => {
  assertEquals(describeToolResult("calculate", "2"), { failed: false, summary: "1 línea · 1 B" })
})

Deno.test("tool-result: la salida de run_command se resume con el código de salida", () => {
  assertEquals(describeToolResult("run_command", '{"code":0,"stdout":"a\\nb\\n","stderr":""}'), {
    failed: false,
    summary: "exit 0 · 2 líneas",
  })
})

Deno.test("tool-result: run_command falla si el código no es cero", () => {
  assertEquals(describeToolResult("run_command", '{"code":1,"stdout":"a\\n","stderr":"boom\\n"}'), {
    failed: true,
    summary: "exit 1 · 2 líneas",
  })
})

Deno.test("tool-result: run_command sin salida y truncado", () => {
  assertEquals(describeToolResult("run_command", '{"code":0,"stdout":"","stderr":""}'), {
    failed: false,
    summary: "exit 0 · sin salida",
  })
  assertEquals(
    describeToolResult("run_command", '{"code":0,"stdout":"x\\n","stderr":"","truncated":true}'),
    { failed: false, summary: "exit 0 · 1 línea · truncated" },
  )
})

Deno.test("tool-result: una salida que no es la del contrato cae en el resumen por tamaño", () => {
  assertEquals(describeToolResult("run_command", '{"code":"0","stdout":"x"}'), {
    failed: false,
    summary: "1 línea · 25 B",
  })
})

Deno.test("tool-result: una escritura se resume con la operación, las líneas y los bytes", () => {
  assertEquals(
    describeToolResult(
      "write_file",
      '{"operation":"create","bytes":11,"after":"hola\\nmundo\\n"}',
    ),
    { failed: false, summary: "created · 2 líneas · 11 B" },
  )
  // Sin `after` solo queda el tamaño: el resumen no inventa líneas.
  assertEquals(describeToolResult("write_file", '{"operation":"update","bytes":2048}'), {
    failed: false,
    summary: "updated · 2 KiB",
  })
  assertEquals(
    describeToolResult(
      "edit_file",
      '{"operation":"update","bytes":30,"after":"a\\nb\\nc\\n","replacements":1}',
    ),
    { failed: false, summary: "updated · 3 líneas · 30 B" },
  )
})

Deno.test("tool-result: el sobre de error de una tool se marca como fallo", () => {
  assertEquals(
    describeToolResult("run_command", '{"error":"Command timed out after 30000 ms: git"}'),
    {
      failed: true,
      summary: "failed · Command timed out after 30000 ms: git",
    },
  )
})

Deno.test("tool-result: un error largo se recorta y una traza queda en una línea", () => {
  const long = describeToolResult("read_file", JSON.stringify({ error: "x".repeat(200) }))
  assertEquals(long.failed, true)
  assert(long.summary.startsWith("failed · "))
  assert(long.summary.endsWith("…"))
  assertEquals(long.summary.length, "failed · ".length + 160 + 1)

  assertEquals(describeToolResult("write_file", '{"error":"a\\nb\\nc"}'), {
    failed: true,
    summary: "failed · a b c",
  })
})

Deno.test("tool-result: un archivo JSON con más claves no es un fallo", () => {
  assertEquals(describeToolResult("read_file", '{"error":"e","path":"a"}'), {
    failed: false,
    summary: "1 línea · 24 B",
  })
  // Tampoco lo es un texto que empieza por `{` y no es JSON.
  assertEquals(describeToolResult("read_file", "{ no soy json"), {
    failed: false,
    summary: "1 línea · 13 B",
  })
})

Deno.test("tool-result: un resultado enorme no se intenta leer como error", () => {
  const text = JSON.stringify({ error: "x".repeat(5000) })
  const result = describeToolResult("read_file", text)
  assertEquals(result.failed, false)
  assert(result.summary.startsWith("1 línea · "))
})
