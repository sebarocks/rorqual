/**
 * Pruebas de la tarjeta de plan en el cliente web (B.3).
 *
 * El panel es una tarjeta de decisión: el plan completo no se vuelca, pero la huella, el diff y
 * todos los nodos con poder sobre el proceso tienen que estar a la vista (D202).
 */
import { assertEquals } from "@std/assert"
import { formatApprovalDetails, formatPlanDetails } from "../ui/lib/approval.js"

const plan = {
  fingerprint: "a".repeat(64),
  nodes: [
    { id: "notes", hash: "aaaaaaaaaaaaaaaa", mount: "session" },
    { id: "telegram", hash: "bbbbbbbbbbbbbbbb", mount: "mode" },
  ],
}

Deno.test("approval: un plan se pinta con huella, diff y nodos con poder", () => {
  const text = formatPlanDetails({
    plan,
    diff: { added: ["telegram"], removed: [], changed: [] },
    privilege: "process",
    effect: "runs in the process tree",
  })
  assertEquals(text.includes(`plan ${"a".repeat(64)} (2 nodos)`), true)
  assertEquals(text.includes("diff: +telegram"), true)
  assertEquals(text.includes("poder: telegram@bbbbbbbbbbbbbbbb (mode)"), true)
  assertEquals(text.includes("1 nodo(s) de sesión"), true)
  assertEquals(text.includes("privilegio: process"), true)
  assertEquals(text.includes("efecto: runs in the process tree"), true)
  // Los nodos de sesión no se enumeran uno por uno, pero tampoco desaparecen del recuento.
  assertEquals(text.includes("poder: notes"), false)
})

Deno.test("approval: sin plan el detalle sigue siendo el genérico", () => {
  assertEquals(formatPlanDetails({ action: "install" }), "")
  assertEquals(formatApprovalDetails({ action: "install" }), '{"action":"install"}')
})

Deno.test("approval: un plan irresoluble se pinta sin plan (C4)", () => {
  const text = formatPlanDetails({
    planError: "plugin needs http but no node provides it",
    capabilitySummary: "network: none (unverified) · fs: false (unverified)",
    surface: "consumes is declared intent, not a limit",
  })
  assertEquals(text.includes("plan no resoluble: plugin needs http"), true)
  assertEquals(text.includes("capacidades: network: none (unverified)"), true)
  assertEquals(text.includes("superficie: consumes is declared intent"), true)
  // El formato se usa para el detalle de la tarjeta, no solo cuando hay plan.
  assertEquals(text.includes('{"'), false)
})

Deno.test("approval: las capacidades y la superficie no se pierden al recortar (A-lite)", () => {
  const text = formatPlanDetails({
    plan,
    capabilitySummary: "network: direct (verified)",
    surface: "consumes is declared intent, not a limit",
    effect: "x".repeat(500),
  }, 400)
  assertEquals(text.includes("capacidades: network: direct (verified)"), true)
  assertEquals(text.includes("superficie: consumes is declared intent"), true)
  assertEquals(text.includes("caracteres más"), true)
})

Deno.test("approval: el resumen de plan se acota", () => {
  const text = formatPlanDetails(
    { plan: { fingerprint: "b".repeat(64), nodes: [] }, effect: "x".repeat(80) },
    40,
  )
  assertEquals(text.length > 40, true)
  assertEquals(text.includes("caracteres más"), true)
})

Deno.test("approval: muestra needs en lenguaje natural, superficie y diff de código (D333)", () => {
  const text = formatPlanDetails({
    plan,
    needs: "Lee archivos del workspace para contar líneas; no usa red.",
    surface: "runs in-process without a sandbox",
    sourceDiff: "- const v = 1\n+ const v = 2",
  }, 800)
  assertEquals(
    text.includes("necesita: Lee archivos del workspace para contar líneas; no usa red."),
    true,
  )
  assertEquals(text.includes("superficie: runs in-process without a sandbox"), true)
  assertEquals(text.includes("cambios:\n- const v = 1\n+ const v = 2"), true)
})
