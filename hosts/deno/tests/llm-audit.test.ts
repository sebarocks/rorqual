/**
 * Auditoría del transporte en el host (D280, D303).
 *
 * La línea que describe cada petición es diagnóstico, no salida normal: solo se conecta cuando el
 * arranque pide `--verbose`, y este test fija el interruptor y el formato.
 */
import { assert, assertEquals } from "@std/assert"
import { llmAudit } from "../../shared/llm-audit.ts"

Deno.test("auditoría del transporte: sin --verbose no hay sumidero", () => {
  assertEquals(llmAudit(false), undefined)
})

Deno.test("auditoría del transporte: con --verbose la línea lleva ruta, origen, modelo y estado", () => {
  const lines: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => {
    lines.push(args.map((value) => String(value)).join(" "))
  }
  try {
    const sink = llmAudit(true)
    assert(sink !== undefined)
    sink({
      route: "google",
      origin: "https://generativelanguage.googleapis.com",
      model: "gemini-4-hydrogen",
      status: 200,
    })
    sink({ route: "google", origin: "https://generativelanguage.googleapis.com", status: "error" })
  } finally {
    console.error = original
  }
  assertEquals(lines, [
    "llm: ruta=google origen=https://generativelanguage.googleapis.com modelo=gemini-4-hydrogen estado=200",
    "llm: ruta=google origen=https://generativelanguage.googleapis.com estado=error",
  ])
})
